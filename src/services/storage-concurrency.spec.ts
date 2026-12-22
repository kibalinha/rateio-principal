import { describe, it, expect, beforeEach, vi } from 'vitest';
import { BillData, StorageQuotaInfo } from '../models';
import { HistoryService, mergeBillData } from './history.service';
import { SupabaseService } from './supabase.service';
import { StoreService } from './store.service';
import fs from 'node:fs';
import vm from 'node:vm';

describe('Storage Quota & Optimistic Concurrency Control (Passo D)', () => {
  describe('Storage Quota Monitoring & Formatting', () => {
    const formatBytes = (bytes: number): string => {
      if (bytes === 0) return '0 B';
      const k = 1024;
      const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    };

    const calculateQuota = (usage: number, quota: number): StorageQuotaInfo => {
      const percentUsed = quota > 0 ? Math.round((usage / quota) * 1000) / 10 : 0;
      return {
        usageBytes: usage,
        quotaBytes: quota,
        usageFormatted: formatBytes(usage),
        quotaFormatted: formatBytes(quota),
        percentUsed,
        isWarning: percentUsed >= 80,
        isCritical: percentUsed >= 95,
        persisted: true
      };
    };

    it('deve formatar bytes corretamente em KB, MB e GB', () => {
      expect(formatBytes(0)).toBe('0 B');
      expect(formatBytes(1024)).toBe('1 KB');
      expect(formatBytes(1048576 * 15.5)).toBe('15.5 MB');
      expect(formatBytes(1073741824 * 2.5)).toBe('2.5 GB');
    });

    it('deve classificar estado normal quando cota utilizada for inferior a 80%', () => {
      const quota = calculateQuota(100 * 1024 * 1024, 1024 * 1024 * 1024); // 100MB de 1GB (~9.8%)
      expect(quota.percentUsed).toBeLessThan(80);
      expect(quota.isWarning).toBe(false);
      expect(quota.isCritical).toBe(false);
    });

    it('deve disparar alerta de warning quando cota estiver entre 80% e 94.9%', () => {
      const quota = calculateQuota(850 * 1024 * 1024, 1000 * 1024 * 1024); // 85%
      expect(quota.percentUsed).toBe(85);
      expect(quota.isWarning).toBe(true);
      expect(quota.isCritical).toBe(false);
    });

    it('deve disparar alerta crítico quando cota exceder 95%', () => {
      const quota = calculateQuota(970 * 1024 * 1024, 1000 * 1024 * 1024); // 97%
      expect(quota.percentUsed).toBe(97);
      expect(quota.isWarning).toBe(true);
      expect(quota.isCritical).toBe(true);
    });
  });

  describe('Optimistic Concurrency Control (OCC)', () => {
    it('deve inicializar e incrementar versao sequencialmente', () => {
      let currentVersion = 0;
      const saveVersion = (curr: number) => curr + 1;

      currentVersion = saveVersion(currentVersion);
      expect(currentVersion).toBe(1);

      currentVersion = saveVersion(currentVersion);
      expect(currentVersion).toBe(2);
    });

    it('deve detectar conflito quando versao gravada for menor que a versao do banco vinda de outro cliente', () => {
      const localSessionId = 'session-operator-A';
      const remoteSessionId = 'session-operator-B';

      const existingRecord: BillData = {
        costItems: [],
        consumptionInput: 1000,
        acInput: 0,
        readings: {},
        lastUpdated: new Date().toISOString(),
        version: 5,
        clientSessionId: remoteSessionId,
        lastModifiedMs: 1000
      };

      const incomingBill: BillData = {
        costItems: [],
        consumptionInput: 1050,
        acInput: 0,
        readings: {},
        lastUpdated: new Date().toISOString(),
        version: 4, // Stale version!
        clientSessionId: localSessionId,
        lastModifiedMs: 950
      };

      // Conflict detection logic
      const isConflict = (
        incomingBill.version !== undefined &&
        incomingBill.version < (existingRecord.version || 0) &&
        existingRecord.clientSessionId !== incomingBill.clientSessionId
      );

      expect(isConflict).toBe(true);

      // Resolution: advance version above highest known
      const resolvedVersion = Math.max(existingRecord.version || 0, incomingBill.version || 0) + 1;
      expect(resolvedVersion).toBe(6);
    });

    it('deve permitir atualizacoes sucessivas da mesma sessao sem falso positivo de conflito', () => {
      const sameSessionId = 'session-operator-A';

      const existingRecord: BillData = {
        costItems: [],
        consumptionInput: 1000,
        acInput: 0,
        readings: {},
        lastUpdated: new Date().toISOString(),
        version: 2,
        clientSessionId: sameSessionId,
        lastModifiedMs: 1000
      };

      const incomingBill: BillData = {
        costItems: [],
        consumptionInput: 1050,
        acInput: 0,
        readings: {},
        lastUpdated: new Date().toISOString(),
        version: 2,
        clientSessionId: sameSessionId,
        lastModifiedMs: 1200
      };

      const isConflict = (
        incomingBill.version !== undefined &&
        incomingBill.version < (existingRecord.version || 0) &&
        existingRecord.clientSessionId !== incomingBill.clientSessionId
      );

      expect(isConflict).toBe(false);
      const nextVersion = Math.max(existingRecord.version || 0, incomingBill.version || 0) + 1;
      expect(nextVersion).toBe(3);
    });
  });

  describe('Merge por Loja (readings[storeId]) em refreshBillsFromSupabase', () => {
    it('deve preservar leituras preenchidas de lojas diferentes editadas simultaneamente por dois dispositivos', () => {
      const localBill: BillData = {
        costItems: [],
        consumptionInput: 500,
        acInput: 0,
        lastUpdated: '2026-11-18T10:00:00.000Z',
        version: 2,
        lastModifiedMs: 1000,
        readings: {
          'loja-1': { reading: 120, constant: 1, adjustment: 1, calculatedConsumption: 20, updatedAtMs: 1000 },
          'loja-2': { reading: 0, constant: 1, adjustment: 1, calculatedConsumption: 0 }
        }
      };

      const remoteBill: BillData = {
        costItems: [],
        consumptionInput: 500,
        acInput: 0,
        lastUpdated: '2026-11-18T10:05:00.000Z',
        version: 3, // Remoto tem versão maior
        lastModifiedMs: 2000,
        readings: {
          'loja-1': { reading: 0, constant: 1, adjustment: 1, calculatedConsumption: 0 },
          'loja-2': { reading: 340, constant: 1, adjustment: 1, calculatedConsumption: 40, updatedAtMs: 2000 }
        }
      };

      const { merged, shouldSyncRemote } = mergeBillData(localBill, remoteBill);

      expect((merged.readings['loja-1'] as any).reading).toBe(120);
      expect((merged.readings['loja-2'] as any).reading).toBe(340);
      expect(shouldSyncRemote).toBe(true);
    });

    it('deve resolver conflito na mesma loja usando updatedAtMs mais recente', () => {
      const localBill: BillData = {
        costItems: [],
        consumptionInput: 500,
        acInput: 0,
        lastUpdated: '2026-11-18T10:00:00.000Z',
        version: 2,
        lastModifiedMs: 1000,
        readings: {
          'loja-1': { reading: 185, constant: 1, adjustment: 1, calculatedConsumption: 35, updatedAtMs: 2500 }
        }
      };

      const remoteBill: BillData = {
        costItems: [],
        consumptionInput: 500,
        acInput: 0,
        lastUpdated: '2026-11-18T10:05:00.000Z',
        version: 3,
        lastModifiedMs: 2000,
        readings: {
          'loja-1': { reading: 150, constant: 1, adjustment: 1, calculatedConsumption: 10, updatedAtMs: 1800 }
        }
      };

      const { merged, shouldSyncRemote } = mergeBillData(localBill, remoteBill);

      expect((merged.readings['loja-1'] as any).reading).toBe(185);
      expect((merged.readings['loja-1'] as any).updatedAtMs).toBe(2500);
      expect(shouldSyncRemote).toBe(true);
    });

    it('deve usar fallback de versão da fatura quando updatedAtMs estiver ausente em ambas as leituras', () => {
      const localBill: BillData = {
        costItems: [],
        consumptionInput: 500,
        acInput: 0,
        lastUpdated: '2026-11-18T10:00:00.000Z',
        version: 2,
        lastModifiedMs: 1000,
        readings: {
          'loja-1': { reading: 110, constant: 1, adjustment: 1, calculatedConsumption: 10 }
        }
      };

      const remoteBill: BillData = {
        costItems: [],
        consumptionInput: 500,
        acInput: 0,
        lastUpdated: '2026-11-18T10:05:00.000Z',
        version: 4,
        lastModifiedMs: 2000,
        readings: {
          'loja-1': { reading: 130, constant: 1, adjustment: 1, calculatedConsumption: 30 }
        }
      };

      const { merged, shouldSyncRemote } = mergeBillData(localBill, remoteBill);

      expect((merged.readings['loja-1'] as any).reading).toBe(130);
      expect(shouldSyncRemote).toBe(false);
    });

    it('nunca deve deixar leitura zerada apenas com hasPhoto (celular desatualizado) sobrescrever leitura numérica já processada', () => {
      const staleMobileBill: BillData = {
        costItems: [],
        consumptionInput: { bss1: 0, bss2: 0, bss3: 0, bss4: 0 },
        acInput: 0,
        lastUpdated: '2026-12-04T17:07:52.752Z',
        version: 796, // Celular com versão e timestamp mais novos
        lastModifiedMs: 1796404072752,
        readings: {
          'live-1097': {
            reading: 0,
            constant: 1,
            adjustment: 1,
            calculatedConsumption: 0,
            hasPhoto: true,
            photoTimestamp: '2026-12-04T03:31:09.964Z',
            updatedAtMs: 1796404072752
          }
        }
      };

      const desktopOcrBill: BillData = {
        costItems: [],
        consumptionInput: { bss1: 0, bss2: 0, bss3: 0, bss4: 0 },
        acInput: 0,
        lastUpdated: '2026-12-04T15:41:05.180Z',
        version: 795,
        lastModifiedMs: 1796398865180,
        readings: {
          'live-1097': {
            reading: 619053,
            constant: 1,
            adjustment: 1,
            calculatedConsumption: 1022,
            hasPhoto: false,
            updatedAtMs: 1796398865180
          }
        }
      };

      const { merged } = mergeBillData(staleMobileBill, desktopOcrBill);
      const mergedLive = merged.readings['live-1097'] as any;
      expect(mergedLive.reading).toBe(619053);
      expect(mergedLive.hasPhoto).toBe(true);
      expect(mergedLive.photoTimestamp).toBe('2026-12-04T03:31:09.964Z');
    });

    it('deve aguardar refresh da nuvem em andamento antes de enviar saveBill ao Supabase para evitar sobrescrita cega', async () => {
      const storageMap = new Map<string, string>();
      (globalThis as any).localStorage = {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
        clear: () => storageMap.clear(),
        get length() { return storageMap.size; },
        key: (i: number) => Array.from(storageMap.keys())[i] ?? null
      };

      let resolveRemoteFetch!: (val: Record<string, BillData>) => void;
      const remoteFetchPromise = new Promise<Record<string, BillData>>(resolve => {
        resolveRemoteFetch = resolve;
      });
      const syncBillMock = vi.fn().mockResolvedValue(true);

      const service = new HistoryService();
      (service as any).indexedDb = { clientSessionId: 'mobile-1', saveBill: vi.fn().mockResolvedValue(undefined) };
      (service as any).supabase = {
        subscribeToBills: vi.fn(),
        fetchAllBills: vi.fn().mockReturnValue(remoteFetchPromise),
        syncBill: syncBillMock
      };

      // Dispara refresh inicial (como ao abrir no celular)
      const refreshPromise = service.refreshBillsFromSupabase();

      // Antes de o refresh terminar, salva cache antigo com leitura zerada + hasPhoto
      service.saveBill('luz', '2026-12', {
        costItems: [],
        consumptionInput: { bss1: 0, bss2: 0, bss3: 0, bss4: 0 },
        acInput: 0,
        lastUpdated: '2026-12-04T17:07:52.000Z',
        version: 10,
        readings: {
          'live-1097': { reading: 0, constant: 1, adjustment: 1, calculatedConsumption: 0, hasPhoto: true }
        }
      });

      expect(syncBillMock).not.toHaveBeenCalled();

      // Nuvem responde com a leitura real 619053
      resolveRemoteFetch({
        'luz_2026-12': {
          costItems: [],
          consumptionInput: { bss1: 0, bss2: 0, bss3: 0, bss4: 0 },
          acInput: 0,
          lastUpdated: '2026-12-04T15:41:05.000Z',
          version: 20,
          lastModifiedMs: 1796398865180,
          readings: {
            'live-1097': { reading: 619053, constant: 1, adjustment: 1, calculatedConsumption: 1022, hasPhoto: true, updatedAtMs: 1796398865180 }
          }
        }
      });

      await refreshPromise;
      await Promise.resolve();
      await Promise.resolve();

      expect(syncBillMock).toHaveBeenCalled();
      const pushedBill = syncBillMock.mock.calls[syncBillMock.mock.calls.length - 1][2] as BillData;
      expect((pushedBill.readings['live-1097'] as any).reading).toBe(619053);
      expect(pushedBill.version).toBeGreaterThan(20);
    });

    it('deve fazer merge por loja em HistoryService.refreshBillsFromSupabase e re-sincronizar leitura local preservada', async () => {
      const storageMap = new Map<string, string>();
      (globalThis as any).localStorage = {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
        clear: () => storageMap.clear(),
        get length() { return storageMap.size; },
        key: (i: number) => Array.from(storageMap.keys())[i] ?? null
      };

      const syncBillMock = vi.fn().mockResolvedValue(true);
      const remoteBill: BillData = {
        costItems: [],
        consumptionInput: 500,
        acInput: 0,
        lastUpdated: '2026-11-18T10:05:00.000Z',
        version: 5,
        lastModifiedMs: 3000,
        readings: {
          'loja-a': { reading: 0, constant: 1, adjustment: 1, calculatedConsumption: 0 },
          'loja-b': { reading: 420, constant: 1, adjustment: 1, calculatedConsumption: 20, updatedAtMs: 3000 }
        }
      };

      const service = new HistoryService();
      (service as any).indexedDb = { clientSessionId: 'dev-a', saveBill: vi.fn().mockResolvedValue(undefined) };
      (service as any).supabase = {
        subscribeToBills: vi.fn(),
        fetchAllBills: vi.fn().mockResolvedValue({ 'agua_2026-11': remoteBill }),
        syncBill: syncBillMock
      };

      service.saveBill('agua', '2026-11', {
        costItems: [],
        consumptionInput: 500,
        acInput: 0,
        lastUpdated: '2026-11-18T10:00:00.000Z',
        version: 1,
        readings: {
          'loja-a': { reading: 215, constant: 1, adjustment: 1, calculatedConsumption: 15 },
          'loja-b': { reading: 0, constant: 1, adjustment: 1, calculatedConsumption: 0 }
        }
      });

      syncBillMock.mockClear();
      await service.refreshBillsFromSupabase();

      const merged = service.getBill('agua', '2026-11');
      expect(merged).not.toBeNull();
      expect((merged!.readings['loja-a'] as any).reading).toBe(215);
      expect((merged!.readings['loja-b'] as any).reading).toBe(420);
      expect(syncBillMock).toHaveBeenCalledTimes(1);
    });

    it('não deve ressuscitar mês apagado do Supabase quando refreshBillsFromSupabase rodar em cache já sincronizado', async () => {
      const storageMap = new Map<string, string>();
      (globalThis as any).localStorage = {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
        clear: () => storageMap.clear(),
        get length() { return storageMap.size; },
        key: (i: number) => Array.from(storageMap.keys())[i] ?? null
      };

      const syncBillMock = vi.fn().mockResolvedValue(true);
      const deleteIdbBillMock = vi.fn().mockResolvedValue(undefined);
      const deleteSupaBillMock = vi.fn().mockResolvedValue(true);

      const service = new HistoryService();
      (service as any).indexedDb = {
        clientSessionId: 'dev-a',
        saveBill: vi.fn().mockResolvedValue(undefined),
        deleteBill: deleteIdbBillMock
      };
      (service as any).supabase = {
        subscribeToBills: vi.fn(),
        fetchAllBills: vi.fn().mockResolvedValue({}), // Mês foi apagado no Supabase!
        syncBill: syncBillMock,
        deleteBill: deleteSupaBillMock
      };

      // Simula mês já sincronizado anteriormente (_pendingSync = false)
      (service as any).billsSignal.set({
        'gas_2026-11': {
          costItems: [],
          consumptionInput: 100,
          acInput: 0,
          lastUpdated: '2026-11-18T10:00:00.000Z',
          version: 3,
          readings: { 's1': { reading: 500, constant: 1, adjustment: 1, calculatedConsumption: 10 } }
        }
      });

      await service.refreshBillsFromSupabase();

      expect(service.getBill('gas', '2026-11')).toBeNull();
      expect(syncBillMock).not.toHaveBeenCalled();
      expect(deleteIdbBillMock).toHaveBeenCalledWith('gas', '2026-11');
    });

    it('clearBillForMonth deve remover definitivamente do estado local, IndexedDB e Supabase', async () => {
      const storageMap = new Map<string, string>();
      (globalThis as any).localStorage = {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
        clear: () => storageMap.clear(),
        get length() { return storageMap.size; },
        key: (i: number) => Array.from(storageMap.keys())[i] ?? null
      };

      const deleteIdbBillMock = vi.fn().mockResolvedValue(undefined);
      const deleteSupaBillMock = vi.fn().mockResolvedValue(true);

      const service = new HistoryService();
      (service as any).indexedDb = {
        clientSessionId: 'dev-a',
        saveBill: vi.fn().mockResolvedValue(undefined),
        deleteBill: deleteIdbBillMock
      };
      (service as any).supabase = {
        subscribeToBills: vi.fn(),
        fetchAllBills: vi.fn().mockResolvedValue(null),
        syncBill: vi.fn().mockResolvedValue(true),
        deleteBill: deleteSupaBillMock
      };

      service.saveBill('agua', '2026-11', {
        costItems: [],
        consumptionInput: 100,
        acInput: 0,
        lastUpdated: '2026-11-18T10:00:00.000Z',
        readings: { 's1': { reading: 100, constant: 1, adjustment: 1, calculatedConsumption: 10 } }
      });

      await service.clearBillForMonth('agua', '2026-11');

      expect(service.getBill('agua', '2026-11')).toBeNull();
      expect(deleteIdbBillMock).toHaveBeenCalledWith('agua', '2026-11');
      expect(deleteSupaBillMock).toHaveBeenCalledWith('agua', '2026-11');
    });

    it('refreshBillsFromSupabase deve tolerar QuotaExceededError no localStorage e coalescer chamadas concorrentes', async () => {
      (globalThis as any).localStorage = {
        getItem: () => null,
        setItem: () => {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        },
        removeItem: () => {},
        clear: () => {},
        length: 0,
        key: () => null
      };

      const fetchAllBillsMock = vi.fn().mockResolvedValue({
        'luz_2026-11': {
          costItems: [],
          consumptionInput: { bss1: 100, bss2: 0, bss3: 0, bss4: 0 },
          acInput: 0,
          lastUpdated: '2026-11-18T10:00:00.000Z',
          version: 2,
          readings: {}
        }
      });

      const service = new HistoryService();
      (service as any).indexedDb = { clientSessionId: 'dev-a', saveBill: vi.fn().mockResolvedValue(undefined) };
      (service as any).supabase = {
        subscribeToBills: vi.fn(),
        fetchAllBills: fetchAllBillsMock,
        syncBill: vi.fn().mockResolvedValue(true)
      };

      await Promise.all([
        service.refreshBillsFromSupabase(),
        service.refreshBillsFromSupabase()
      ]);

      expect(service.getBill('luz', '2026-11')).not.toBeNull();
      expect(fetchAllBillsMock).toHaveBeenCalled();
    });
  });

  describe('SupabaseService - Segurança de Sync e Erros', () => {
    it('fetchMeterPhotos deve retornar null em erro e deleteMeterPhoto deve retornar false quando DB falhar', async () => {
      const svc = Object.create(SupabaseService.prototype) as SupabaseService;
      (svc as any).isTableReady = { set: vi.fn() };
      (svc as any).addLog = vi.fn();
      (svc as any).getClient = () => ({
        from: (table: string) => {
          if (table === 'meter_photos') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    range: async () => ({ data: null, error: { message: 'timeout', code: '500' } })
                  })
                })
              }),
              delete: () => ({
                eq: async () => ({ error: { message: 'RLS error', code: '42501' } })
              })
            };
          }
          return {};
        }
      });

      const photos = await svc.fetchMeterPhotos('luz', '2026-11');
      expect(photos).toBeNull();

      const deleted = await svc.deleteMeterPhoto('luz', '2026-11', 'store-1');
      expect(deleted).toBe(false);
    });

    it('syncOcrFeedback não deve sobrescrever feedbacks existentes se a leitura inicial falhar', async () => {
      const upsertMock = vi.fn().mockResolvedValue({ error: null });
      const svc = Object.create(SupabaseService.prototype) as SupabaseService;
      (svc as any).addLog = vi.fn();
      (svc as any).getClient = () => ({
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: { message: 'network error' } })
            })
          }),
          upsert: upsertMock
        })
      });

      const ok = await svc.syncOcrFeedback({
        id: 'fb-1',
        storeId: 's1',
        storeName: 'Loja 1',
        utilityType: 'luz',
        month: '2026-11',
        ocrValue: 100,
        finalValue: 100,
        wasCorrected: false,
        confidence: 'high',
        provider: 'qwen',
        modelName: 'Qwen',
        confirmedAt: '2026-11-18T10:00:00.000Z'
      });

      expect(ok).toBe(false);
      expect(upsertMock).not.toHaveBeenCalled();
    });
  });

  describe('StoreService - QuotaExceededError e Consistência Offline de Listas Mensais', () => {
    it('deve tolerar QuotaExceededError ao sincronizar lojas e preservar listas mensais pendentes offline', async () => {
      (globalThis as any).localStorage = {
        getItem: () => null,
        setItem: () => {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        },
        removeItem: () => {},
        clear: () => {},
        length: 0,
        key: () => null
      };

      const syncMonthlyMock = vi.fn()
        .mockResolvedValueOnce(false) // Falha offline ao salvar lista local
        .mockResolvedValueOnce(true); // Sucesso ao reenviar durante refresh

      const storeSvc = new StoreService();
      (storeSvc as any).indexedDb = {
        saveStores: vi.fn().mockResolvedValue(undefined),
        saveMonthlyStoreLists: vi.fn().mockResolvedValue(undefined)
      };
      (storeSvc as any).supabase = {
        syncStores: vi.fn().mockResolvedValue(true),
        fetchStores: vi.fn().mockResolvedValue([
          { id: 's1', luc: 'L-101', name: 'Loja 1', active: true, usesLuz: true, usesAgua: false, usesGas: false }
        ]),
        fetchHiddenFromTech: vi.fn().mockResolvedValue(null),
        syncMonthlyStoreLists: syncMonthlyMock,
        fetchMonthlyStoreLists: vi.fn().mockResolvedValue({ 'luz_2026-10': ['s1'] })
      };

      storeSvc.setMonthlyStoreList('luz', '2026-11', ['s1']);
      await Promise.resolve();
      await Promise.resolve();

      await storeSvc.refreshStoresFromSupabase();

      // Lista local pendente ('luz_2026-11') NÃO deve ser sobrescrita pela nuvem desatualizada
      expect(storeSvc.monthlyStoreLists()['luz_2026-11']).toEqual(['s1']);
      expect(syncMonthlyMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('Service Worker (sw.js) - Bypass de API, Supabase e POST', () => {
    it('nunca intercepta /api/*, Supabase REST/Auth/Realtime/Storage ou métodos POST', () => {
      const swSource = fs.readFileSync('sw.js', 'utf8');
      const listeners: Record<string, Function> = {};
      const context: any = {
        self: {
          addEventListener: (name: string, fn: Function) => { listeners[name] = fn; },
          skipWaiting: () => {},
          clients: { claim: async () => {} }
        },
        caches: {
          open: async () => ({ add: async () => {}, put: async () => {} }),
          keys: async () => [],
          delete: async () => true,
          match: async () => undefined
        },
        fetch: vi.fn().mockResolvedValue(new Response('ok', { status: 200 })),
        Response,
        URL,
        console
      };
      context.self.self = context.self;
      vm.runInNewContext(swSource, context);

      const checkBypass = (urlStr: string, method = 'GET') => {
        const respondWith = vi.fn();
        listeners['fetch']({
          request: { url: urlStr, method, mode: 'cors', destination: '', cache: 'default' },
          respondWith
        });
        return !respondWith.mock.calls.length;
      };

      expect(checkBypass('https://app.vercel.app/api/ai', 'POST')).toBe(true);
      expect(checkBypass('https://app.vercel.app/api/health', 'GET')).toBe(true);
      expect(checkBypass('https://xyz.supabase.co/rest/v1/stores', 'GET')).toBe(true);
      expect(checkBypass('https://xyz.supabase.co/auth/v1/token', 'POST')).toBe(true);
      expect(checkBypass('https://custom.domain/realtime/v1/websocket', 'GET')).toBe(true);
      expect(checkBypass('https://app.vercel.app/sw.js', 'GET')).toBe(true);
      expect(checkBypass('https://app.vercel.app/index.html', 'GET')).toBe(false);
    });

    it('retorna Response 503 válido em navegação offline quando não há entrada em cache', async () => {
      const swSource = fs.readFileSync('sw.js', 'utf8');
      const listeners: Record<string, Function> = {};
      const context: any = {
        self: {
          addEventListener: (name: string, fn: Function) => { listeners[name] = fn; },
          skipWaiting: () => {},
          clients: { claim: async () => {} }
        },
        caches: {
          open: async () => ({ add: async () => {}, put: async () => {} }),
          keys: async () => [],
          delete: async () => true,
          match: async () => undefined
        },
        fetch: vi.fn().mockRejectedValue(new Error('Offline')),
        Response,
        URL,
        console
      };
      context.self.self = context.self;
      vm.runInNewContext(swSource, context);

      const respondWith = vi.fn();
      listeners['fetch']({
        request: { url: 'https://app.vercel.app/', method: 'GET', mode: 'navigate', destination: 'document', cache: 'default' },
        respondWith
      });

      expect(respondWith).toHaveBeenCalledTimes(1);
      const res: Response = await respondWith.mock.calls[0][0];
      expect(res).toBeInstanceOf(Response);
      expect(res.status).toBe(503);
    });
  });

  describe('IndexedDbService.syncPendingData - Merge remoto na fila offline (sync_queue)', () => {
    it('deve mesclar fatura remota (Técnico B) com leitura offline da fila (Técnico A) antes de chamar syncBill', async () => {
      const { IndexedDbService } = await import('./indexed-db.service');
      const idb = Object.create(IndexedDbService.prototype) as any;

      const remoteBill: BillData = {
        costItems: [{ id: 'c1', name: 'Energia', value: 50000 }],
        consumptionInput: 1000,
        acInput: 0,
        lastUpdated: '2026-11-30T10:05:00.000Z',
        version: 4,
        lastModifiedMs: 2000,
        readings: {
          'loja-2': { reading: 320, constant: 1, adjustment: 1, calculatedConsumption: 40, updatedAtMs: 2000 }
        }
      };

      const offlineQueuedBill: BillData & { _pendingSync?: boolean } = {
        costItems: [{ id: 'c1', name: 'Energia', value: 45000 }],
        consumptionInput: 1000,
        acInput: 0,
        lastUpdated: '2026-11-30T10:02:00.000Z',
        version: 3,
        lastModifiedMs: 1500,
        _pendingSync: true,
        readings: {
          'loja-1': { reading: 185, constant: 1, adjustment: 1, calculatedConsumption: 35, updatedAtMs: 1500 }
        }
      };

      const fetchBillMock = vi.fn().mockResolvedValue(remoteBill);
      const syncBillMock = vi.fn().mockResolvedValue(true);
      const deleteRecordMock = vi.fn().mockResolvedValue(undefined);
      const putRecordMock = vi.fn().mockResolvedValue(undefined);

      idb.supabase = {
        syncStores: vi.fn().mockResolvedValue(true),
        fetchBill: fetchBillMock,
        syncBill: syncBillMock,
        syncMeterPhoto: vi.fn().mockResolvedValue(true),
        deleteMeterPhoto: vi.fn().mockResolvedValue(true),
      };
      idb.isOnline = () => true;
      idb.syncInFlightPromise = null;
      idb.syncStatus = { set: vi.fn() };
      idb.lastSyncTimestamp = { set: vi.fn() };
      idb.showToast = vi.fn();
      idb.updatePendingCount = vi.fn().mockResolvedValue(undefined);
      idb.getStores = vi.fn().mockResolvedValue([]);
      idb.getAllRecords = vi.fn().mockImplementation(async (store: string) => {
        if (store === 'sync_queue') {
          return [{ id: 1, type: 'luz', month: '2026-11', data: offlineQueuedBill, timestamp: 1500, synced: false }];
        }
        return [];
      });
      idb.deleteRecord = deleteRecordMock;
      idb.putRecord = putRecordMock;

      await idb.syncPendingData();

      expect(fetchBillMock).toHaveBeenCalledWith('luz', '2026-11');
      expect(syncBillMock).toHaveBeenCalledTimes(1);
      const syncedPayload = syncBillMock.mock.calls[0][2];
      // Ambas as leituras (Técnico A offline + Técnico B online) devem ser preservadas sem sobrescrita
      expect(syncedPayload.readings['loja-1'].reading).toBe(185);
      expect(syncedPayload.readings['loja-2'].reading).toBe(320);
      // Versão mais recente dos custos (ADM/Técnico B) também preservada e _pendingSync removido
      expect(syncedPayload.costItems[0].value).toBe(50000);
      expect('_pendingSync' in syncedPayload).toBe(false);
      expect(deleteRecordMock).toHaveBeenCalledWith('sync_queue', 1);
      expect(putRecordMock).toHaveBeenCalledWith('bills', expect.objectContaining({ id: 'luz_2026-11', synced: true }));
    });
  });
});
