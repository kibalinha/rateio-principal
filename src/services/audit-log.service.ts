import { Injectable, inject, signal } from '@angular/core';
import { UtilityType } from '../models';
import { SupabaseService } from './supabase.service';

export type AuditLogAction =
  | 'reading_change'
  | 'justify'
  | 'anomaly_confirm'
  | 'exclude_toggle'
  | 'hide_tech_toggle'
  | 'threshold_change'
  | 'evidence_rule_change'
  | 'analyst_review'
  | 'manager_approve'
  | 'freeze_month'
  | 'unfreeze_month'
  | 'approval_reset'
  | 'meter_swap';

export interface AuditLogEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly actor: string;
  readonly action: AuditLogAction;
  readonly utilityType: UtilityType;
  readonly month: string;
  readonly storeId?: string;
  readonly luc?: string;
  readonly field?: string;
  readonly previousValue?: unknown;
  readonly newValue?: unknown;
  readonly reason?: string;
}

const AUDIT_LOG_STORAGE_KEY = 'rateio_audit_log_v1';
const MAX_AUDIT_ENTRIES = 500;

function makeAuditId(): string {
  return `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function compareTimestampAsc(a: AuditLogEntry, b: AuditLogEntry): number {
  const ta = Date.parse(a.timestamp);
  const tb = Date.parse(b.timestamp);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
    return ta - tb;
  }
  return a.timestamp.localeCompare(b.timestamp);
}

function toRemotePayload(entry: AuditLogEntry): Record<string, unknown> {
  return {
    id: entry.id,
    timestamp: entry.timestamp,
    actor: entry.actor,
    action: entry.action,
    utility_type: entry.utilityType,
    month: entry.month,
    store_id: entry.storeId ?? null,
    luc: entry.luc ?? null,
    field: entry.field ?? null,
    previous_value: entry.previousValue !== undefined ? entry.previousValue : null,
    new_value: entry.newValue !== undefined ? entry.newValue : null,
    reason: entry.reason ?? null
  };
}

function fromRemoteRow(raw: unknown): AuditLogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = typeof row['id'] === 'string' && row['id'].trim() ? row['id'] : null;
  const timestamp = typeof row['timestamp'] === 'string' && row['timestamp'].trim() ? row['timestamp'] : null;
  const actor = typeof row['actor'] === 'string' ? row['actor'] : null;
  const action = typeof row['action'] === 'string' ? (row['action'] as AuditLogAction) : null;
  const rawUtility = row['utility_type'] ?? row['utilityType'];
  const utilityType = rawUtility === 'luz' || rawUtility === 'agua' || rawUtility === 'gas' ? rawUtility : null;
  const month = typeof row['month'] === 'string' ? row['month'] : null;

  if (!id || !timestamp || actor === null || !action || !utilityType || !month) {
    return null;
  }

  const entry: Record<string, unknown> = {
    id,
    timestamp,
    actor,
    action,
    utilityType,
    month
  };

  const storeId = row['store_id'] ?? row['storeId'];
  if (typeof storeId === 'string') entry['storeId'] = storeId;

  if (typeof row['luc'] === 'string') entry['luc'] = row['luc'];
  if (typeof row['field'] === 'string') entry['field'] = row['field'];

  const prevVal = 'previous_value' in row ? row['previous_value'] : row['previousValue'];
  if (prevVal !== null && prevVal !== undefined) entry['previousValue'] = prevVal;

  const newVal = 'new_value' in row ? row['new_value'] : row['newValue'];
  if (newVal !== null && newVal !== undefined) entry['newValue'] = newVal;

  if (typeof row['reason'] === 'string') entry['reason'] = row['reason'];

  return Object.freeze(entry as unknown as AuditLogEntry);
}

@Injectable({
  providedIn: 'root'
})
export class AuditLogService {
  private supabase: SupabaseService | null = (() => {
    try {
      return inject(SupabaseService);
    } catch {
      return null;
    }
  })();

  private readonly _entries = signal<readonly AuditLogEntry[]>(this.loadInitial());
  readonly entries = this._entries.asReadonly();
  readonly isSyncing = signal<boolean>(false);

  private loadInitial(): readonly AuditLogEntry[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(AUDIT_LOG_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? Object.freeze(parsed.slice(-MAX_AUDIT_ENTRIES).map(item => Object.freeze({ ...item })))
        : [];
    } catch {
      return [];
    }
  }

  private persist(entries: readonly AuditLogEntry[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(AUDIT_LOG_STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // Ignora erro de quota sem quebrar fluxo operacional
    }
  }

  record(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    const immutableEntry: AuditLogEntry = Object.freeze({
      ...entry,
      id: makeAuditId(),
      timestamp: new Date().toISOString()
    });
    const next = Object.freeze([...this._entries(), immutableEntry].slice(-MAX_AUDIT_ENTRIES));
    this._entries.set(next);
    this.persist(next);

    if (this.supabase) {
      Promise.resolve(this.supabase.insertAuditLog(toRemotePayload(immutableEntry))).catch(() => false);
    }

    return immutableEntry;
  }

  async syncFromCloud(utilityType?: UtilityType, month?: string): Promise<boolean> {
    if (!this.supabase) return false;
    this.isSyncing.set(true);
    try {
      const rows = await this.supabase.fetchAuditLogs(utilityType, month);
      if (!rows) return false;

      const mergedMap = new Map<string, AuditLogEntry>();
      for (const existing of this._entries()) {
        mergedMap.set(existing.id, existing);
      }
      for (const raw of rows) {
        const mapped = fromRemoteRow(raw);
        if (mapped && !mergedMap.has(mapped.id)) {
          mergedMap.set(mapped.id, mapped);
        }
      }

      const merged = Object.freeze(
        Array.from(mergedMap.values())
          .sort(compareTimestampAsc)
          .slice(-MAX_AUDIT_ENTRIES)
      );
      this._entries.set(merged);
      this.persist(merged);
      return true;
    } catch {
      return false;
    } finally {
      this.isSyncing.set(false);
    }
  }

  getByMonth(utilityType: UtilityType, month: string): readonly AuditLogEntry[] {
    return this._entries().filter(e => e.utilityType === utilityType && e.month === month);
  }

  getByStore(storeId: string): readonly AuditLogEntry[] {
    return this._entries().filter(e => e.storeId === storeId);
  }
}
