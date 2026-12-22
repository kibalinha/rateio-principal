import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuditLogService } from './audit-log.service';
import { ClosingApprovalService } from './closing-approval.service';
import { VariationConfigService } from './variation-config.service';
import { SupabaseService } from './supabase.service';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    }
  };
}

function createSupabaseServiceStub(fakeClient: any): SupabaseService {
  const initSpy = vi.spyOn(SupabaseService.prototype as any, 'initClient').mockReturnValue(fakeClient);
  const checkSpy = vi.spyOn(SupabaseService.prototype, 'checkConnection').mockResolvedValue({
    connected: true,
    tableReady: true
  });
  try {
    const svc = new SupabaseService();
    (svc as any).client = fakeClient;
    return svc;
  } finally {
    initSpy.mockRestore();
    checkSpy.mockRestore();
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('Supabase multi-user governance persistence', () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true
    });
  });

  describe('SQL migration & SupabaseService schema', () => {
    it('defines idempotent governance tables, indexes, RLS, policies, and Realtime blocks', () => {
      const sqlPath = resolve(process.cwd(), 'supabase/migrations/20261222_governance_audit.sql');
      const sql = readFileSync(sqlPath, 'utf8');
      const svc = createSupabaseServiceStub({ from: vi.fn() });

      for (const content of [sql, svc.schemaSql]) {
        expect(content).toContain('CREATE TABLE IF NOT EXISTS public.rateio_audit_logs');
        expect(content).toContain('CREATE INDEX IF NOT EXISTS idx_rateio_audit_logs_utility_month');
        expect(content).toContain('CREATE INDEX IF NOT EXISTS idx_rateio_audit_logs_store_id');
        expect(content).toContain('CREATE TABLE IF NOT EXISTS public.rateio_closing_approvals');
        expect(content).toContain('CREATE TABLE IF NOT EXISTS public.rateio_variation_configs');
        expect(content).toContain('ALTER TABLE public.rateio_audit_logs ENABLE ROW LEVEL SECURITY;');
        expect(content).toContain('ALTER TABLE public.rateio_closing_approvals ENABLE ROW LEVEL SECURITY;');
        expect(content).toContain('ALTER TABLE public.rateio_variation_configs ENABLE ROW LEVEL SECURITY;');
        expect(content).toContain('DROP POLICY IF EXISTS "Public access for rateio_audit_logs" ON public.rateio_audit_logs;');
        expect(content).toContain('CREATE POLICY "Public select for rateio_audit_logs"');
        expect(content).toContain('ON public.rateio_audit_logs FOR SELECT USING (true);');
        expect(content).toContain('CREATE POLICY "Public insert for rateio_audit_logs"');
        expect(content).toContain('ON public.rateio_audit_logs FOR INSERT WITH CHECK (true);');
        expect(content).not.toMatch(/CREATE POLICY\s+"Public access for rateio_audit_logs"[\s\S]*?FOR ALL/);
        expect(content).not.toMatch(/ON public\.rateio_audit_logs FOR (ALL|UPDATE|DELETE)/);
        expect(content).toContain('EXCEPTION WHEN duplicate_object THEN NULL;');
      }

      // Todos os ALTER PUBLICATION em schemaSql (legados + novos) devem estar dentro de blocos DO $$ idempotentes
      for (const table of [
        'public.stores',
        'public.bills',
        'public.meter_photos',
        'public.rateio_audit_logs',
        'public.rateio_closing_approvals',
        'public.rateio_variation_configs'
      ]) {
        expect(svc.schemaSql).toMatch(
          new RegExp(`DO \\$\\$\\s*BEGIN\\s*ALTER PUBLICATION supabase_realtime ADD TABLE ${table.replace('.', '\\.')};\\s*EXCEPTION WHEN duplicate_object THEN NULL;\\s*END \\$\\$;`)
        );
      }
      const publicationLines = svc.schemaSql.match(/ALTER PUBLICATION supabase_realtime ADD TABLE [^;]+;/g) ?? [];
      expect(publicationLines).toHaveLength(6);
      const nonIdempotentLines = svc.schemaSql
        .split('\n')
        .filter((line, idx, lines) => line.trim().startsWith('ALTER PUBLICATION') && !(lines[idx - 1] || '').trim().startsWith('BEGIN'));
      expect(nonIdempotentLines).toEqual([]);
    });
  });

  describe('SupabaseService governance methods resilience', () => {
    it('queries and mutates governance tables with expected filters and conflict keys', async () => {
      const eqCalls: Array<[string, unknown]> = [];
      const orderCalls: Array<[string, unknown]> = [];
      const upsertCalls: Array<{ table: string; payload: unknown; options: unknown }> = [];
      const deleteEqCalls: Array<[string, unknown]> = [];

      const fakeClient = {
        from: (table: string) => ({
          select: () => {
            const builder: any = {
              order: (col: string, opts: unknown) => {
                orderCalls.push([col, opts]);
                return builder;
              },
              limit: () => builder,
              eq: (col: string, val: unknown) => {
                eqCalls.push([col, val]);
                return builder;
              },
              then: (resolveFn: any) => resolveFn({ data: [{ id: `${table}_1` }], error: null })
            };
            return builder;
          },
          upsert: async (payload: unknown, options: unknown) => {
            upsertCalls.push({ table, payload, options });
            return { error: null };
          },
          delete: () => ({
            eq: async (col: string, val: unknown) => {
              deleteEqCalls.push([col, val]);
              return { error: null };
            }
          })
        })
      };

      const svc = createSupabaseServiceStub(fakeClient);

      expect(await svc.fetchAuditLogs('agua', '2026-12')).toEqual([{ id: 'rateio_audit_logs_1' }]);
      expect(orderCalls).toEqual([['timestamp', { ascending: false }]]);
      expect(eqCalls).toEqual([
        ['utility_type', 'agua'],
        ['month', '2026-12']
      ]);

      expect(await svc.insertAuditLog({ id: 'aud_1' })).toBe(true);
      expect(await svc.fetchClosingApprovals()).toEqual([{ id: 'rateio_closing_approvals_1' }]);
      expect(await svc.upsertClosingApproval({ id: 'agua:2026-12' })).toBe(true);
      expect(await svc.deleteClosingApproval('agua', '2026-12')).toBe(true);
      expect(deleteEqCalls).toEqual([['id', 'agua:2026-12']]);
      expect(await svc.fetchVariationConfigs()).toEqual([{ id: 'rateio_variation_configs_1' }]);
      expect(await svc.upsertVariationConfig({ utility_type: 'luz' })).toBe(true);

      expect(upsertCalls).toEqual([
        { table: 'rateio_audit_logs', payload: { id: 'aud_1' }, options: { onConflict: 'id', ignoreDuplicates: true } },
        { table: 'rateio_closing_approvals', payload: { id: 'agua:2026-12' }, options: { onConflict: 'id' } },
        { table: 'rateio_variation_configs', payload: { utility_type: 'luz' }, options: { onConflict: 'utility_type' } }
      ]);
    });

    it('returns null/false gracefully on PGRST205, 42P01, and network exceptions without flipping isTableReady', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      for (const failure of [
        { mode: 'error', error: { code: 'PGRST205', message: 'Could not find the table' } },
        { mode: 'error', error: { code: '42P01', message: 'relation does not exist' } },
        { mode: 'throw', error: new Error('Failed to fetch') }
      ] as const) {
        const fakeClient = {
          from: () => ({
            select: () => {
              const builder: any = {
                order: () => builder,
                limit: () => builder,
                eq: () => builder,
                then: (resolveFn: any, rejectFn: any) =>
                  failure.mode === 'throw'
                    ? Promise.reject(failure.error).then(resolveFn, rejectFn)
                    : resolveFn({ data: null, error: failure.error })
              };
              return builder;
            },
            upsert: async () => {
              if (failure.mode === 'throw') throw failure.error;
              return { error: failure.error };
            },
            delete: () => ({
              eq: async () => {
                if (failure.mode === 'throw') throw failure.error;
                return { error: failure.error };
              }
            })
          })
        };

        const svc = createSupabaseServiceStub(fakeClient);
        svc.isTableReady.set(true);

        expect(await svc.fetchAuditLogs()).toBeNull();
        expect(await svc.insertAuditLog({ id: 'a' })).toBe(false);
        expect(await svc.fetchClosingApprovals()).toBeNull();
        expect(await svc.upsertClosingApproval({ id: 'agua:2026-12' })).toBe(false);
        expect(await svc.deleteClosingApproval('agua', '2026-12')).toBe(false);
        expect(await svc.fetchVariationConfigs()).toBeNull();
        expect(await svc.upsertVariationConfig({ utility_type: 'luz' })).toBe(false);
        expect(svc.isTableReady()).toBe(true);
      }

      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  describe('AuditLogService', () => {
    it('records meter_swap locally as frozen immutable entries and persists snake_case payload to Supabase', async () => {
      const insertAuditLog = vi.fn().mockResolvedValue(true);
      const svc = new AuditLogService();
      (svc as any).supabase = { insertAuditLog, fetchAuditLogs: vi.fn() };

      const entry = svc.record({
        actor: 'operador@shopping.com',
        action: 'meter_swap',
        utilityType: 'agua',
        month: '2026-12',
        storeId: 'store-42',
        luc: 'L-42',
        field: 'reading',
        previousValue: 1000,
        newValue: 1070,
        reason: 'Troca de hidrômetro'
      });

      await flushMicrotasks();

      expect(Object.isFrozen(entry)).toBe(true);
      expect(Object.isFrozen(svc.entries())).toBe(true);
      expect(svc.getByMonth('agua', '2026-12')).toHaveLength(1);
      expect(insertAuditLog).toHaveBeenCalledTimes(1);
      expect(insertAuditLog).toHaveBeenCalledWith({
        id: entry.id,
        timestamp: entry.timestamp,
        actor: 'operador@shopping.com',
        action: 'meter_swap',
        utility_type: 'agua',
        month: '2026-12',
        store_id: 'store-42',
        luc: 'L-42',
        field: 'reading',
        previous_value: 1000,
        new_value: 1070,
        reason: 'Troca de hidrômetro'
      });

      // Reload from localStorage confirms persistence and immutability
      const reloaded = new AuditLogService();
      expect(reloaded.entries()).toHaveLength(1);
      expect(reloaded.entries()[0].id).toBe(entry.id);
      expect(Object.isFrozen(reloaded.entries()[0])).toBe(true);
    });

    it('syncFromCloud merges remote logs, deduplicates by id, sorts ascending, and caps at 500 entries', async () => {
      const svc = new AuditLogService();
      const localEntry = svc.record({
        actor: 'local@shopping.com',
        action: 'justify',
        utilityType: 'luz',
        month: '2026-12',
        reason: 'Justificativa local'
      });

      const bulkOlder = Array.from({ length: 505 }, (_, i) => ({
        id: `bulk_${i}`,
        timestamp: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString(),
        actor: 'sync@shopping.com',
        action: 'reading_change',
        utility_type: 'luz',
        month: '2026-11',
        store_id: `s-${i}`
      }));

      const fetchAuditLogs = vi.fn().mockResolvedValue([
        // Duplicate of local entry (should not duplicate)
        {
          id: localEntry.id,
          timestamp: localEntry.timestamp,
          actor: 'remote-duplicate@shopping.com',
          action: 'justify',
          utility_type: 'luz',
          month: '2026-12'
        },
        ...bulkOlder,
        {
          id: 'remote_newest',
          timestamp: '2099-01-01T00:00:00.000Z',
          actor: 'gerencia@shopping.com',
          action: 'manager_approve',
          utility_type: 'luz',
          month: '2026-12',
          new_value: 'manager_approved'
        }
      ]);
      (svc as any).supabase = { fetchAuditLogs, insertAuditLog: vi.fn() };

      const ok = await svc.syncFromCloud('luz', '2026-12');
      expect(ok).toBe(true);
      expect(svc.isSyncing()).toBe(false);
      expect(fetchAuditLogs).toHaveBeenCalledWith('luz', '2026-12');
      expect(svc.entries()).toHaveLength(500);

      const ids = svc.entries().map(e => e.id);
      expect(new Set(ids).size).toBe(500);
      expect(ids.filter(id => id === localEntry.id)).toHaveLength(1);
      expect(svc.entries().find(e => e.id === localEntry.id)?.actor).toBe('local@shopping.com');
      expect(svc.entries()[svc.entries().length - 1].id).toBe('remote_newest');
      expect(Object.isFrozen(svc.entries()[svc.entries().length - 1])).toBe(true);
    });

    it('falls back gracefully when Supabase insert rejects or fetchAuditLogs returns null', async () => {
      const svc = new AuditLogService();
      (svc as any).supabase = {
        insertAuditLog: vi.fn().mockRejectedValue(new Error('offline')),
        fetchAuditLogs: vi.fn().mockResolvedValue(null)
      };

      const local = svc.record({
        actor: 'offline@shopping.com',
        action: 'reading_change',
        utilityType: 'gas',
        month: '2026-12',
        previousValue: 10,
        newValue: 20
      });
      await flushMicrotasks();

      expect(svc.entries()).toHaveLength(1);
      expect(svc.entries()[0].id).toBe(local.id);
      expect(await svc.syncFromCloud()).toBe(false);
      expect(svc.isSyncing()).toBe(false);
      expect(svc.entries()).toHaveLength(1);
    });
  });

  describe('ClosingApprovalService', () => {
    it('pushes analyst review, manager approval, and pending tombstone reset to Supabase in snake_case', async () => {
      const upsertClosingApproval = vi.fn().mockResolvedValue(true);
      const deleteClosingApproval = vi.fn().mockResolvedValue(true);
      const svc = new ClosingApprovalService();
      (svc as any).supabase = {
        upsertClosingApproval,
        deleteClosingApproval,
        fetchClosingApprovals: vi.fn()
      };

      svc.markAnalystReviewed('agua', '2026-12', 'analista@shopping.com');
      svc.markManagerApproved('agua', '2026-12', 'gerencia@shopping.com');
      const tombstone = svc.reset('agua', '2026-12');
      await flushMicrotasks();

      expect(tombstone.stage).toBe('pending');
      expect(tombstone.updatedAt).toBeTruthy();
      expect(Object.isFrozen(tombstone)).toBe(true);
      expect(deleteClosingApproval).not.toHaveBeenCalled();
      expect(upsertClosingApproval).toHaveBeenCalledTimes(3);
      expect(upsertClosingApproval.mock.calls[0][0]).toMatchObject({
        id: 'agua:2026-12',
        utility_type: 'agua',
        month: '2026-12',
        stage: 'analyst_reviewed',
        analyst_reviewed_by: 'analista@shopping.com',
        manager_approved_by: null
      });
      expect(upsertClosingApproval.mock.calls[1][0]).toMatchObject({
        id: 'agua:2026-12',
        utility_type: 'agua',
        month: '2026-12',
        stage: 'manager_approved',
        analyst_reviewed_by: 'analista@shopping.com',
        manager_approved_by: 'gerencia@shopping.com'
      });
      expect(upsertClosingApproval.mock.calls[2][0]).toMatchObject({
        id: 'agua:2026-12',
        utility_type: 'agua',
        month: '2026-12',
        stage: 'pending',
        analyst_reviewed_by: null,
        analyst_reviewed_at: null,
        manager_approved_by: null,
        manager_approved_at: null,
        updated_at: tombstone.updatedAt
      });
    });

    it('merges remote approvals preferring newer updated_at and preserving newer local changes', async () => {
      const svc = new ClosingApprovalService();
      const upsertClosingApproval = vi.fn().mockResolvedValue(true);

      // Local newer approval (should survive older remote row)
      const localLuz = svc.markManagerApproved('luz', '2026-12', 'local-gerente@shopping.com');
      // Local older approval (should be replaced by newer remote row)
      const futureIso = '2099-05-01T12:00:00.000Z';
      svc.markAnalystReviewed('agua', '2026-12', 'local-analista@shopping.com');

      const fetchClosingApprovals = vi.fn().mockResolvedValue([
        {
          id: 'luz:2026-12',
          utility_type: 'luz',
          month: '2026-12',
          stage: 'analyst_reviewed',
          analyst_reviewed_by: 'old-remote@shopping.com',
          analyst_reviewed_at: '2020-01-01T00:00:00.000Z',
          updated_at: '2020-01-01T00:00:00.000Z'
        },
        {
          id: 'agua:2026-12',
          utility_type: 'agua',
          month: '2026-12',
          stage: 'manager_approved',
          analyst_reviewed_by: 'remote-analista@shopping.com',
          analyst_reviewed_at: futureIso,
          manager_approved_by: 'remote-gerente@shopping.com',
          manager_approved_at: futureIso,
          updated_at: futureIso
        },
        {
          id: 'gas:2026-12',
          utility_type: 'gas',
          month: '2026-12',
          stage: 'analyst_reviewed',
          analyst_reviewed_by: 'gas-analista@shopping.com',
          analyst_reviewed_at: futureIso,
          updated_at: futureIso
        }
      ]);

      (svc as any).supabase = {
        upsertClosingApproval,
        deleteClosingApproval: vi.fn(),
        fetchClosingApprovals
      };

      expect(await svc.syncFromCloud()).toBe(true);
      expect(svc.get('luz', '2026-12').managerApprovedBy).toBe(localLuz.managerApprovedBy);
      expect(svc.get('agua', '2026-12').stage).toBe('manager_approved');
      expect(svc.get('agua', '2026-12').managerApprovedBy).toBe('remote-gerente@shopping.com');
      expect(svc.get('gas', '2026-12').stage).toBe('analyst_reviewed');
      expect(Object.isFrozen(svc.get('gas', '2026-12'))).toBe(true);

      // Graceful fallback when Supabase returns null
      fetchClosingApprovals.mockResolvedValueOnce(null);
      expect(await svc.syncFromCloud()).toBe(false);
      expect(svc.get('gas', '2026-12').stage).toBe('analyst_reviewed');
    });

    it('converges stale local approvals to pending when remote tombstone has newer updated_at and resists stale remote resurrection', async () => {
      const svc = new ClosingApprovalService();
      svc.markManagerApproved('agua', '2026-12', 'gerente@shopping.com');
      const localReset = svc.reset('luz', '2026-12');

      const newerTombstoneIso = '2099-06-01T12:00:00.000Z';
      const olderApprovalIso = '2020-01-01T00:00:00.000Z';

      const fetchClosingApprovals = vi.fn().mockResolvedValue([
        {
          id: 'agua:2026-12',
          utility_type: 'agua',
          month: '2026-12',
          stage: 'pending',
          analyst_reviewed_by: null,
          analyst_reviewed_at: null,
          manager_approved_by: null,
          manager_approved_at: null,
          updated_at: newerTombstoneIso
        },
        {
          id: 'luz:2026-12',
          utility_type: 'luz',
          month: '2026-12',
          stage: 'manager_approved',
          analyst_reviewed_by: 'stale-a@shopping.com',
          analyst_reviewed_at: olderApprovalIso,
          manager_approved_by: 'stale-g@shopping.com',
          manager_approved_at: olderApprovalIso,
          updated_at: olderApprovalIso
        }
      ]);

      (svc as any).supabase = {
        upsertClosingApproval: vi.fn().mockResolvedValue(true),
        deleteClosingApproval: vi.fn(),
        fetchClosingApprovals
      };

      expect(await svc.syncFromCloud()).toBe(true);
      expect(svc.get('agua', '2026-12')).toMatchObject({
        stage: 'pending',
        analystReviewedBy: null,
        managerApprovedBy: null,
        updatedAt: newerTombstoneIso
      });
      expect(svc.get('luz', '2026-12')).toMatchObject({
        stage: 'pending',
        analystReviewedBy: null,
        managerApprovedBy: null,
        updatedAt: localReset.updatedAt
      });
    });
  });

  describe('VariationConfigService', () => {
    it('upserts threshold and evidence requirement changes to Supabase while keeping backward-compatible API', async () => {
      const upsertVariationConfig = vi.fn().mockResolvedValue(true);
      const svc = new VariationConfigService();
      (svc as any).supabase = {
        upsertVariationConfig,
        fetchVariationConfigs: vi.fn()
      };

      expect(svc.setThreshold('agua', 25, 'gestor@shopping.com')).toBe(25);
      expect(svc.setThreshold('gas', 999)).toBe(200);
      svc.setRequireEvidenceForHighVariation(true, 'gestor@shopping.com');
      await flushMicrotasks();

      expect(upsertVariationConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          utility_type: 'agua',
          threshold_pct: 25,
          require_evidence_for_high_variation: false,
          updated_by: 'gestor@shopping.com'
        })
      );
      expect(upsertVariationConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          utility_type: 'gas',
          threshold_pct: 200,
          updated_by: null
        })
      );
      // 1 (agua) + 1 (gas) + 3 (luz, agua, gas for evidence rule)
      expect(upsertVariationConfig).toHaveBeenCalledTimes(5);
      expect(upsertVariationConfig.mock.calls.slice(2).map(c => c[0].utility_type)).toEqual(['luz', 'agua', 'gas']);
      expect(upsertVariationConfig.mock.calls.slice(2).every(c => c[0].require_evidence_for_high_variation === true)).toBe(true);
    });

    it('syncFromCloud merges remote thresholds and respects latest require_evidence_for_high_variation timestamp', async () => {
      const svc = new VariationConfigService();
      const fetchVariationConfigs = vi.fn().mockResolvedValue([
        {
          utility_type: 'luz',
          threshold_pct: 40,
          require_evidence_for_high_variation: true,
          updated_at: '2026-12-01T10:00:00.000Z'
        },
        {
          utility_type: 'agua',
          threshold_pct: 15,
          require_evidence_for_high_variation: false,
          updated_at: '2026-12-02T10:00:00.000Z'
        },
        {
          utility_type: 'gas',
          threshold_pct: 500, // clamped to 200
          require_evidence_for_high_variation: true,
          updated_at: '2026-12-01T10:00:00.000Z'
        }
      ]);
      (svc as any).supabase = {
        upsertVariationConfig: vi.fn().mockRejectedValue(new Error('network')),
        fetchVariationConfigs
      };

      expect(await svc.syncFromCloud()).toBe(true);
      expect(svc.getThreshold('luz')).toBe(40);
      expect(svc.getThreshold('agua')).toBe(15);
      expect(svc.getThreshold('gas')).toBe(200);
      expect(svc.config().requireEvidenceForHighVariation).toBe(false);

      // Graceful fallback when Supabase returns null
      fetchVariationConfigs.mockResolvedValueOnce(null);
      expect(await svc.syncFromCloud()).toBe(false);
      expect(svc.getThreshold('agua')).toBe(15);

      // Local update still succeeds when upsert rejects
      expect(svc.setThreshold('agua', 18)).toBe(18);
      await flushMicrotasks();
      expect(svc.getThreshold('agua')).toBe(18);
    });
  });

  describe('Wave 6A hardening, Realtime, approval_reset & strict RLS', () => {
    it('syncSystemAiKeys is a safe deprecated no-op returning false without writing to public.bills', async () => {
      const fromSpy = vi.fn();
      const svc = createSupabaseServiceStub({ from: fromSpy });

      expect(await svc.syncSystemAiKeys('gsk_secret', 'AIza_secret')).toBe(false);
      expect(fromSpy).not.toHaveBeenCalled();
    });

    it('subscribeToGovernanceChanges subscribes to all 3 governance tables, forwards table name, unsubscribes cleanly, and handles failures safely', () => {
      const handlers = new Map<string, (payload: { eventType?: string }) => void>();
      const removeChannel = vi.fn();
      const subscribe = vi.fn().mockReturnThis();
      const channelObj = {
        on: vi.fn((_type: string, filter: { table: string }, cb: (payload: { eventType?: string }) => void) => {
          handlers.set(filter.table, cb);
          return channelObj;
        }),
        subscribe
      };
      const channel = vi.fn().mockReturnValue(channelObj);

      const svc = createSupabaseServiceStub({ channel, removeChannel, from: vi.fn() });
      const received: string[] = [];
      const unsubscribe = svc.subscribeToGovernanceChanges(table => received.push(table));

      expect(channel).toHaveBeenCalledTimes(1);
      expect(subscribe).toHaveBeenCalledTimes(1);
      expect(Array.from(handlers.keys())).toEqual([
        'rateio_audit_logs',
        'rateio_closing_approvals',
        'rateio_variation_configs'
      ]);

      handlers.get('rateio_audit_logs')?.({ eventType: 'INSERT' });
      handlers.get('rateio_closing_approvals')?.({ eventType: 'UPDATE' });
      handlers.get('rateio_variation_configs')?.({ eventType: 'UPDATE' });
      expect(received).toEqual([
        'rateio_audit_logs',
        'rateio_closing_approvals',
        'rateio_variation_configs'
      ]);

      unsubscribe();
      expect(removeChannel).toHaveBeenCalledWith(channelObj);

      // Safe fallback when client.channel throws
      const brokenSvc = createSupabaseServiceStub({
        channel: () => {
          throw new Error('Realtime disabled');
        },
        removeChannel: vi.fn(),
        from: vi.fn()
      });
      const noopUnsub = brokenSvc.subscribeToGovernanceChanges(() => {});
      expect(() => noopUnsub()).not.toThrow();
    });

    it('supports approval_reset action in AuditLogService', () => {
      const svc = new AuditLogService();
      const entry = svc.record({
        actor: 'admin@shopping.com',
        action: 'approval_reset',
        utilityType: 'agua',
        month: '2026-12',
        field: 'closingApproval.stage',
        previousValue: 'manager_approved',
        newValue: 'pending',
        reason: 'Reabertura para correção de leitura'
      });

      expect(entry.action).toBe('approval_reset');
      expect(svc.getByMonth('agua', '2026-12').some(e => e.id === entry.id && e.action === 'approval_reset')).toBe(true);
    });

    it('defines optional idempotent strict auth RLS migration keeping rateio_audit_logs append-only', () => {
      const sqlPath = resolve(process.cwd(), 'supabase/migrations/20261222_governance_rls_strict_auth.sql');
      const sql = readFileSync(sqlPath, 'utf8');

      for (const table of [
        'public.rateio_audit_logs',
        'public.rateio_closing_approvals',
        'public.rateio_variation_configs'
      ]) {
        expect(sql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      }

      expect(sql).toContain('DROP POLICY IF EXISTS "Public access for rateio_audit_logs" ON public.rateio_audit_logs;');
      expect(sql).toContain('DROP POLICY IF EXISTS "Public select for rateio_audit_logs" ON public.rateio_audit_logs;');
      expect(sql).toContain('DROP POLICY IF EXISTS "Public insert for rateio_audit_logs" ON public.rateio_audit_logs;');
      expect(sql).toContain('DROP POLICY IF EXISTS "Public access for rateio_closing_approvals" ON public.rateio_closing_approvals;');
      expect(sql).toContain('DROP POLICY IF EXISTS "Public access for rateio_variation_configs" ON public.rateio_variation_configs;');

      expect(sql).toContain('TO authenticated');
      expect(sql).toContain('auth.uid() IS NOT NULL');
      expect(sql).toMatch(/ON public\.rateio_audit_logs\s+FOR SELECT\s+TO authenticated\s+USING \(auth\.uid\(\) IS NOT NULL\);/);
      expect(sql).toMatch(/ON public\.rateio_audit_logs\s+FOR INSERT\s+TO authenticated\s+WITH CHECK \(auth\.uid\(\) IS NOT NULL\);/);
      expect(sql).not.toMatch(/ON public\.rateio_audit_logs\s+FOR (ALL|UPDATE|DELETE)/);
      expect(sql).not.toMatch(/CREATE POLICY[^;]*ON public\.rateio_audit_logs[^;]*FOR (ALL|UPDATE|DELETE)/);
      expect(sql).toMatch(/ON public\.rateio_closing_approvals\s+FOR ALL\s+TO authenticated\s+USING \(auth\.uid\(\) IS NOT NULL\)\s+WITH CHECK \(auth\.uid\(\) IS NOT NULL\);/);
      expect(sql).toMatch(/ON public\.rateio_variation_configs\s+FOR ALL\s+TO authenticated\s+USING \(auth\.uid\(\) IS NOT NULL\)\s+WITH CHECK \(auth\.uid\(\) IS NOT NULL\);/);
    });
  });
});
