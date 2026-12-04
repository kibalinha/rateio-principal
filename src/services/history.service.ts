import { Injectable, OnDestroy, inject, signal, computed } from '@angular/core';
import { IndexedDbService } from './indexed-db.service';
import { SupabaseService } from './supabase.service';

import { StoreReading, BillData, Store } from '../models';
import { StoreService, normalizeLuc, normalizeContract, normalizeStoreName } from './store.service';
import { parsePtBrNumber, isLikelyOdometerAsConsumption } from './apportionment-engine.service';
import { isPopulatedStoreReading, mergeStoreReadings, mergeBillData } from './bill-merge.helpers';

export type { StoreReading, BillData };
export { isPopulatedStoreReading, mergeStoreReadings, mergeBillData };

type SyncAwareBillData = BillData & { _pendingSync?: boolean };
type LegacyStoreReading = StoreReading & {
  consumption?: number;
  storeLuc?: string;
  name?: string;
};

@Injectable({
  providedIn: 'root'
})
export class HistoryService implements OnDestroy {
  private readonly STORAGE_KEY = 'shop_rateio_history';
  private readonly CLEAN_SLATE_KEY = 'shop_rateio_clean_slate_20261120_v1';
  private unsubscribeBillsRealtime: (() => void) | null = null;
  private refreshInFlightPromise: Promise<void> | null = null;
  private refreshQueued = false;
  private readonly onOnlineHandler = () => {
    this.refreshBillsFromSupabase().catch(() => {});
  };
  readonly indexedDb: IndexedDbService = (() => {
    try {
      return inject(IndexedDbService);
    } catch {
      return {} as IndexedDbService;
    }
  })();
  readonly supabase: SupabaseService = (() => {
    try {
      return inject(SupabaseService);
    } catch {
      return {} as SupabaseService;
    }
  })();
  readonly storeService: StoreService = (() => {
    try {
      return inject(StoreService);
    } catch {
      return {} as StoreService;
    }
  })();

  private getAllStoresFallback(): Store[] {
    try {
      if (this.storeService && typeof this.storeService.stores === 'function') {
        const s = this.storeService.stores();
        if (s && s.length > 0) return s;
      }
    } catch {}
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem('shop_rateio_stores_data');
        if (raw) return JSON.parse(raw);
      } catch {}
    }
    return [];
  }

  private billsSignal = signal<Record<string, BillData>>(this.getStorage());
  readonly bills = computed(() => this.billsSignal());

  constructor() {
    if (typeof this.supabase?.subscribeToBills === 'function') {
      this.syncWithSupabaseOnStart();
      this.setupRealtimeSync();
    }
  }

  private setupRealtimeSync() {
    this.unsubscribeBillsRealtime?.();
    const unsub = this.supabase.subscribeToBills(async () => {
      await this.refreshBillsFromSupabase();
    });
    this.unsubscribeBillsRealtime = typeof unsub === 'function' ? unsub : null;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onOnlineHandler);
    }
  }

  ngOnDestroy(): void {
    try {
      this.unsubscribeBillsRealtime?.();
    } catch {}
    this.unsubscribeBillsRealtime = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onOnlineHandler);
    }
  }

  async refreshBillsFromSupabase(): Promise<void> {
    if (this.refreshInFlightPromise) {
      this.refreshQueued = true;
      return this.refreshInFlightPromise;
    }

    this.refreshInFlightPromise = this.executeRefreshBillsFromSupabase().finally(() => {
      this.refreshInFlightPromise = null;
      if (this.refreshQueued) {
        this.refreshQueued = false;
        void this.refreshBillsFromSupabase();
      }
    });
    return this.refreshInFlightPromise;
  }

  private async executeRefreshBillsFromSupabase(): Promise<void> {
    try {
      const remoteBills = await this.supabase.fetchAllBills();
      if (remoteBills !== null) {
        const local = this.billsSignal();
        const merged: Record<string, BillData> = {};
        for (const [k, v] of Object.entries(remoteBills)) {
          if (!k.startsWith('__')) {
            const { _pendingSync, ...cleanRemote } = ((v || {}) as SyncAwareBillData);
            merged[k] = cleanRemote as BillData;
          }
        }
        for (const [k, v] of Object.entries(local)) {
          if (k.startsWith('__')) continue;
          const remoteItem = merged[k];
          if (remoteItem) {
            const { merged: mergedBill, shouldSyncRemote } = mergeBillData(v, remoteItem);
            const { _pendingSync, ...cleanMerged } = mergedBill as SyncAwareBillData;
            merged[k] = cleanMerged as BillData;
            if (shouldSyncRemote) {
              const [uType, uMonth] = k.split('_');
              if (uType && uMonth) {
                this.supabase.syncBill(uType, uMonth, cleanMerged as BillData).catch(() => {});
              }
            }
          } else if ((v as SyncAwareBillData)?._pendingSync === true) {
            // Existe apenas localmente e ainda não foi sincronizado (criado offline)
            merged[k] = v;
            const [uType, uMonth] = k.split('_');
            if (uType && uMonth) {
              const { _pendingSync, ...cleanLocal } = v as SyncAwareBillData;
              this.supabase.syncBill(uType, uMonth, cleanLocal as BillData).then(ok => {
                if (ok) {
                  this.billsSignal.update(curr => {
                    const cur = curr[k];
                    if (!cur) return curr;
                    const { _pendingSync: _drop, ...rest } = cur as SyncAwareBillData;
                    return { ...curr, [k]: rest as BillData };
                  });
                }
              }).catch(() => {});
            }
          } else {
            // Não existe mais no Supabase e não está pendente offline -> foi apagado na nuvem
            const [uType, uMonth] = k.split('_');
            if (uType && uMonth && typeof this.indexedDb?.deleteBill === 'function') {
              this.indexedDb.deleteBill(uType, uMonth).catch(() => {});
            }
          }
        }

        this.billsSignal.set(merged);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify(merged));
          } catch (quotaErr) {
            console.warn('LocalStorage quota excedida ao espelhar faturas:', quotaErr);
          }
        }
      }
    } catch (err) {
      console.warn('Erro ao atualizar faturas do Supabase:', err);
    }
  }

  private async syncWithSupabaseOnStart() {
    await this.refreshBillsFromSupabase();
  }

  private getStorage(): Record<string, BillData> {
    if (typeof localStorage === 'undefined') return {};
    try {
      if (localStorage.getItem(this.CLEAN_SLATE_KEY) !== 'done') {
        localStorage.removeItem(this.STORAGE_KEY);
        return {};
      }
      const data = localStorage.getItem(this.STORAGE_KEY);
      if (!data) return {};
      const parsed = JSON.parse(data);
      if (!parsed || typeof parsed !== 'object') return {};
      const cleaned: Record<string, BillData> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (!k.startsWith('__')) {
          cleaned[k] = v as BillData;
        }
      }
      return cleaned;
    } catch {
      return {};
    }
  }

  generateKey(type: string, month: string): string {
    return `${type}_${month}`;
  }

  saveBill(type: string, month: string, data: BillData) {
    const key = this.generateKey(type, month);
    const existing = this.billsSignal()[key];
    const nextVersion = Math.max(existing?.version || 0, data.version || 0) + 1;
    const nowMs = Date.now();

    const stampedReadings: Record<string, StoreReading | number> = {};
    for (const [storeId, r] of Object.entries(data.readings || {})) {
      if (r && typeof r === 'object') {
        const prev = existing?.readings?.[storeId];
        if (isPopulatedStoreReading(r)) {
          const changed =
            !prev ||
            typeof prev !== 'object' ||
            prev.reading !== r.reading ||
            prev.virtual !== r.virtual ||
            prev.calculatedConsumption !== r.calculatedConsumption ||
            prev.isJustified !== r.isJustified ||
            prev.note !== r.note;
          // Não carimba updatedAtMs novo apenas por reconciliação visual de hasPhoto em leitura zerada
          const prevTs = prev && typeof prev === 'object' ? prev.updatedAtMs : undefined;
          stampedReadings[storeId] = {
            ...r,
            updatedAtMs: changed ? nowMs : (r.updatedAtMs ?? prevTs ?? nowMs)
          };
        } else {
          stampedReadings[storeId] = r;
        }
      } else {
        stampedReadings[storeId] = r;
      }
    }

    const updated: SyncAwareBillData = {
      ...data,
      readings: stampedReadings,
      version: nextVersion,
      clientSessionId: this.indexedDb.clientSessionId,
      lastModifiedMs: nowMs,
      lastUpdated: new Date(nowMs).toISOString(),
      _pendingSync: true
    };
    
    this.billsSignal.update(curr => ({
      ...curr,
      [key]: updated
    }));
    
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.billsSignal()));
      } catch (e) {
        console.warn('LocalStorage limit reached or full, relying on IndexedDB', e);
      }
    }

    // Persist to IndexedDB and queue for sync if offline
    this.indexedDb.saveBill(type, month, updated).catch(err => {
      console.error('Error saving bill to IndexedDB:', err);
    });

    // Sincroniza em nuvem no Supabase (sem gravar _pendingSync: true no JSON remoto).
    // Se houver refresh da nuvem em andamento (ex.: app recém-aberto no celular), aguarda e
    // mescla antes de enviar para impedir sobrescrita cega com cache local antigo.
    const { _pendingSync: _omitPending, ...cloudPayload } = updated;
    const pushToCloud = async () => {
      let payloadToSync: BillData = cloudPayload as BillData;
      if (this.refreshInFlightPromise) {
        await this.refreshInFlightPromise.catch(() => {});
        const latestAfterRefresh = this.billsSignal()[key];
        if (latestAfterRefresh && latestAfterRefresh !== updated) {
          const { merged } = mergeBillData(payloadToSync, latestAfterRefresh);
          const { _pendingSync: _drop, ...cleanMerged } = merged as SyncAwareBillData;
          payloadToSync = {
            ...cleanMerged,
            version: Math.max(payloadToSync.version || 0, latestAfterRefresh.version || 0) + 1
          };
        }
      }
      return this.supabase.syncBill(type, month, payloadToSync);
    };

    pushToCloud().then(success => {
      if (success) {
        let updatedSignal = false;
        this.billsSignal.update(curr => {
          const current = curr[key] as SyncAwareBillData | undefined;
          if (!current || current.version !== updated.version) return curr;
          updatedSignal = true;
          return {
            ...curr,
            [key]: { ...current, _pendingSync: false }
          };
        });
        if (updatedSignal && typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.billsSignal()));
          } catch {}
        }
      }
    }).catch(err => {
      console.warn('Sincronização do rateio com Supabase falhou ou tabela pendente:', err);
    });
  }

  getBill(type: string, month: string): BillData | null {
    const key = this.generateKey(type, month);
    return this.billsSignal()[key] || null;
  }

  hasBill(type: string, month: string): boolean {
    const key = this.generateKey(type, month);
    return !!this.billsSignal()[key];
  }

  // Método para o Dashboard
  getAllData(): Record<string, BillData> {
    return this.billsSignal();
  }

  async clearBillForMonth(type: string, month: string): Promise<void> {
    const key = this.generateKey(type, month);
    this.billsSignal.update(curr => {
      if (!(key in curr)) return curr;
      const { [key]: _, ...rest } = curr;
      return rest;
    });

    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.billsSignal()));
      } catch {}
    }

    if (typeof this.indexedDb?.deleteBill === 'function') {
      await this.indexedDb.deleteBill(type, month);
    }

    if (typeof this.supabase?.deleteBill === 'function') {
      await this.supabase.deleteBill(type, month);
    }
  }

  removeStoreFromAllBills(storeId: string): void {
    const all = this.billsSignal();
    for (const [key, bill] of Object.entries(all)) {
      if (!bill?.readings || !(storeId in bill.readings)) continue;
      const [uType, uMonth] = key.split('_');
      if (!uType || !uMonth) continue;
      const { [storeId]: _, ...remainingReadings } = bill.readings;
      this.saveBill(uType, uMonth, {
        ...bill,
        readings: remainingReadings
      });
    }
  }

  /**
   * Retorna a última leitura válida (> 0) de cada loja em meses estritamente anteriores a currentMonth.
   * Se uma loja esteve desativada ou sem medição por um ou mais meses, faz a busca retroativa no histórico
   * para encontrar a última medição real gravada no relógio, evitando que ela seja cobrada com valor absoluto.
   */
  getLastValidReadings(type: string, currentMonth: string): Map<string, { reading: number; consumption: number; cost?: number; month: string; constant?: number }> {
    const allData = this.billsSignal();
    const result = new Map<string, { reading: number; consumption: number; cost?: number; month: string; constant?: number }>();

    // Mapeamentos multidimensionais de lojas para permitir busca e fallback por ID, LUC, Contrato e Nome
    const allStores = this.getAllStoresFallback();
    const idToLuc = new Map<string, string>();
    const idToContrato = new Map<string, string>();
    const idToName = new Map<string, string>();
    const lucToIds = new Map<string, string[]>();
    const contratoToIds = new Map<string, string[]>();
    const nameToIds = new Map<string, string[]>();
    const lucContratoToIds = new Map<string, string[]>();

    for (const s of allStores) {
      if (!s.id) continue;
      const normLuc = s.luc ? normalizeLuc(s.luc) : '';
      const normContrato = s.contrato ? normalizeContract(s.contrato) : '';
      const normName = s.name ? normalizeStoreName(s.name) : '';

      if (normLuc) {
        idToLuc.set(s.id, normLuc);
        const existing = lucToIds.get(normLuc) || [];
        existing.push(s.id);
        lucToIds.set(normLuc, existing);
      }
      if (normContrato) {
        idToContrato.set(s.id, normContrato);
        const existing = contratoToIds.get(normContrato) || [];
        existing.push(s.id);
        contratoToIds.set(normContrato, existing);
      }
      if (normName) {
        idToName.set(s.id, normName);
        const existing = nameToIds.get(normName) || [];
        existing.push(s.id);
        nameToIds.set(normName, existing);
      }
      if (normLuc && normContrato) {
        const key = `${normLuc}_${normContrato}`;
        const existing = lucContratoToIds.get(key) || [];
        existing.push(s.id);
        lucContratoToIds.set(key, existing);
      }
    }

    // 1. Identifica todos os meses passados que possuem faturas salvas desta utilidade e que sejam anteriores a currentMonth
    const pastMonths: string[] = [];
    const prefix = `${type}_`;
    for (const key of Object.keys(allData)) {
      if (key.startsWith(prefix)) {
        const m = key.substring(prefix.length);
        if (m && /^\d{4}-\d{2}$/.test(m) && m < currentMonth) {
          pastMonths.push(m);
        }
      }
    }

    // Calcula o mês imediatamente anterior cronológico caso ele ainda não esteja na lista
    let immediatePrev = '';
    const [year, monthNum] = currentMonth.split('-').map(Number);
    if (!isNaN(year) && !isNaN(monthNum)) {
      const prevDate = new Date(year, monthNum - 2, 1);
      immediatePrev = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
      if (!pastMonths.includes(immediatePrev)) {
        pastMonths.push(immediatePrev);
      }
    }

    // Ordena os meses do mais recente para o mais antigo (ex.: 2026-10, 2026-09, 2026-08...)
    pastMonths.sort().reverse();

    const monthlyLists: Record<string, string[]> = typeof this.storeService?.monthlyStoreLists === 'function'
      ? this.storeService.monthlyStoreLists()
      : {};
    const hasAnyMonthlyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(prefix));
    const hasAnyRegisteredPriorMonth = hasAnyMonthlyListsForType && pastMonths.some(pm => {
      const k = `${prefix}${pm}`;
      return Array.isArray(monthlyLists[k]) && monthlyLists[k].length > 0;
    });

    // 2. Itera pelos meses passados mais recentes primeiro
    for (const m of pastMonths) {
      const listKey = `${prefix}${m}`;
      if (listKey in monthlyLists && (!monthlyLists[listKey] || monthlyLists[listKey].length === 0)) {
        continue;
      }

      const isRegisteredMonth =
        !hasAnyMonthlyListsForType ||
        Boolean(Array.isArray(monthlyLists[listKey]) && monthlyLists[listKey].length > 0);

      // Se a utilidade opera com listas mensais e este mês NÃO possui lista cadastrada:
      // ignora completamente meses antigos órfãos (ex.: Julho/Agosto quando Gás só tem Outubro/Novembro).
      // Apenas o mês imediatamente anterior ao primeiro mês cadastrado pode fornecer ponteiro-base (consumo 0, custo 0).
      const isBaselinePointerOnlyMonth = !isRegisteredMonth && m === immediatePrev && !hasAnyRegisteredPriorMonth;
      if (!isRegisteredMonth && !isBaselinePointerOnlyMonth) {
        continue;
      }

      const allowedIdsInMonth =
        hasAnyMonthlyListsForType && isRegisteredMonth
          ? new Set<string>(monthlyLists[listKey] || [])
          : null;

      const bill = allData[listKey];
      if (!bill || !bill.readings || typeof bill.readings !== 'object') continue;

      // Tarifa unitária do mês histórico para cálculo do custo caso não esteja gravado diretamente
      const costItems = Array.isArray(bill.costItems) ? bill.costItems : [];
      const totalBill = costItems.reduce((acc: number, item) => acc + parsePtBrNumber(item?.value), 0);
      let totalConsumption = 0;
      if (type === 'luz') {
        const c = bill.consumptionInput || {};
        totalConsumption = parsePtBrNumber(c.bss1) + parsePtBrNumber(c.bss2) + parsePtBrNumber(c.bss3) + parsePtBrNumber(c.bss4);
      } else {
        totalConsumption = parsePtBrNumber(bill.consumptionInput);
      }
      const unitPrice = totalConsumption > 0 ? (totalBill / totalConsumption) : 0;

      for (const [storeId, r] of Object.entries(bill.readings)) {
        // Se já encontramos uma leitura válida (> 0) em um mês mais recente para esta loja, mantém ela
        const existing = result.get(storeId);
        if (existing && (existing.reading > 0 || existing.consumption > 0)) {
          continue;
        }

        let reading = 0;
        let consumption = 0;
        let cost = 0;
        let recConstant: number | undefined = undefined;
        if (typeof r === 'object' && r !== null) {
          const rec = r as LegacyStoreReading;
          reading = Number(rec.reading) || 0;
          consumption = Number(rec.calculatedConsumption ?? rec.consumption) || 0;
          const rawCons = Number(rec.rawConsumption) || 0;
          const consToCheck = rawCons > 0 ? rawCons : consumption;
          const parsedConst = Number(rec.constant);
          const c = (Number.isFinite(parsedConst) && parsedConst > 0) ? parsedConst : 1;
          if (Number.isFinite(parsedConst) && parsedConst > 0) {
            recConstant = parsedConst;
          }
          const adj = Number(rec.adjustment) || (type === 'gas' ? 1.347 : 1);
          const fcm = type === 'gas' ? (Number(rec.fcm) || 1.0727) : 1;
          const hasVirtual = rec.virtual !== undefined && rec.virtual !== null && String(rec.virtual) !== '';

          if (isBaselinePointerOnlyMonth || isLikelyOdometerAsConsumption(reading, consToCheck, c, adj, fcm, hasVirtual)) {
            // Mês-base não cadastrado na utilidade ou odômetro gravado como consumo:
            // preserva apenas o ponteiro físico (reading) para cálculo de diferença, zerando consumo/custo anterior.
            consumption = 0;
            cost = 0;
          } else if (rec.cost !== undefined && rec.cost !== null && !isNaN(Number(rec.cost))) {
            cost = Number(rec.cost);
          } else {
            const fluxo = Number(rec.fluxoCost) || 0;
            const adjAdd = Number(rec.adjustmentAdd) || 0;
            cost = (consumption * unitPrice) + fluxo + adjAdd;
          }
        } else if (typeof r === 'number') {
          reading = Number(r) || 0;
          consumption = isBaselinePointerOnlyMonth ? 0 : (Number(r) || 0);
          cost = isBaselinePointerOnlyMonth ? 0 : (consumption * unitPrice);
        }

        // Em mês com lista explícita, ignora resíduos de lojas órfãs fora da lista (exceto semente de leitura-base zerada)
        if (allowedIdsInMonth !== null && !allowedIdsInMonth.has(storeId)) {
          if (m === immediatePrev && consumption === 0 && reading > 0) {
            cost = 0;
          } else {
            continue;
          }
        }

        // Recupera metadados salvos na própria leitura ou mapeados pelo ID
        const recObj = (r && typeof r === 'object') ? (r as LegacyStoreReading) : null;
        const storeLuc = recObj ? (recObj.luc || recObj.storeLuc) : undefined;
        const normLuc = storeLuc ? normalizeLuc(storeLuc) : (idToLuc.get(storeId) || '');
        const storeContrato = recObj ? recObj.contrato : undefined;
        const normContrato = storeContrato ? normalizeContract(storeContrato) : (idToContrato.get(storeId) || '');
        const storeName = recObj ? (recObj.storeName || recObj.name) : undefined;
        const normName = storeName ? normalizeStoreName(storeName) : (idToName.get(storeId) || '');

        const inheritedConstant =
          (existing?.constant && existing.constant > 0)
            ? existing.constant
            : recConstant;

        const hasValidData = reading > 0 || consumption > 0 || cost > 0;
        if (hasValidData) {
          const entry = {
            reading,
            consumption,
            cost,
            month: isBaselinePointerOnlyMonth ? '' : m,
            ...(inheritedConstant !== undefined ? { constant: inheritedConstant } : {})
          };
          result.set(storeId, entry);

          if (normLuc) {
            if (!result.has(`luc:${normLuc}`)) {
              result.set(`luc:${normLuc}`, entry);
            }
            const peerIds = lucToIds.get(normLuc) || [];
            for (const peerId of peerIds) {
              const peerExisting = result.get(peerId);
              if (!peerExisting || (peerExisting.reading === 0 && reading > 0)) {
                const peerConstant = (peerExisting?.constant && peerExisting.constant > 0) ? peerExisting.constant : entry.constant;
                result.set(peerId, peerConstant !== undefined ? { ...entry, constant: peerConstant } : entry);
              }
            }
          }
          if (normContrato) {
            if (!result.has(`contrato:${normContrato}`)) {
              result.set(`contrato:${normContrato}`, entry);
            }
            const peerIds = contratoToIds.get(normContrato) || [];
            for (const peerId of peerIds) {
              const peerExisting = result.get(peerId);
              if (!peerExisting || (peerExisting.reading === 0 && reading > 0)) {
                const peerConstant = (peerExisting?.constant && peerExisting.constant > 0) ? peerExisting.constant : entry.constant;
                result.set(peerId, peerConstant !== undefined ? { ...entry, constant: peerConstant } : entry);
              }
            }
          }
          if (normName) {
            if (!result.has(`name:${normName}`)) {
              result.set(`name:${normName}`, entry);
            }
          }
          if (normLuc && normContrato) {
            const key = `luc_contrato:${normLuc}_${normContrato}`;
            if (!result.has(key)) {
              result.set(key, entry);
            }
            const peerIds = lucContratoToIds.get(`${normLuc}_${normContrato}`) || [];
            for (const peerId of peerIds) {
              const peerExisting = result.get(peerId);
              if (!peerExisting || (peerExisting.reading === 0 && reading > 0)) {
                const peerConstant = (peerExisting?.constant && peerExisting.constant > 0) ? peerExisting.constant : entry.constant;
                result.set(peerId, peerConstant !== undefined ? { ...entry, constant: peerConstant } : entry);
              }
            }
          }
          if (normLuc && normName) {
            const key = `luc_name:${normLuc}_${normName}`;
            if (!result.has(key)) {
              result.set(key, entry);
            }
          }
        } else if (!existing) {
          // Registra provisoriamente 0 com o mês mais recente caso nenhum mês anterior tenha leitura,
          // preservando a constante configurada no medidor para herança nos meses seguintes.
          const zeroEntry = {
            reading: 0,
            consumption: 0,
            cost: 0,
            month: m,
            ...(recConstant !== undefined ? { constant: recConstant } : {})
          };
          result.set(storeId, zeroEntry);
          if (recConstant !== undefined && recConstant !== 1) {
            if (normLuc && !result.has(`luc:${normLuc}`)) result.set(`luc:${normLuc}`, zeroEntry);
            if (normContrato && !result.has(`contrato:${normContrato}`)) result.set(`contrato:${normContrato}`, zeroEntry);
            if (normLuc && normContrato && !result.has(`luc_contrato:${normLuc}_${normContrato}`)) {
              result.set(`luc_contrato:${normLuc}_${normContrato}`, zeroEntry);
            }
          }
        }
      }
    }

    // 3. Passagem de reconciliação final para lojas que ainda não tenham leitura associada
    for (const s of allStores) {
      if (!s.id) continue;
      const cur = result.get(s.id);
      if (!cur || cur.reading === 0) {
        const normLuc = s.luc ? normalizeLuc(s.luc) : '';
        const normContrato = s.contrato ? normalizeContract(s.contrato) : '';
        const normName = s.name ? normalizeStoreName(s.name) : '';

        const matchedEntry = 
          (normLuc && normContrato ? result.get(`luc_contrato:${normLuc}_${normContrato}`) : undefined) ||
          (normLuc && normName ? result.get(`luc_name:${normLuc}_${normName}`) : undefined) ||
          (normLuc ? result.get(`luc:${normLuc}`) : undefined) ||
          (normContrato ? result.get(`contrato:${normContrato}`) : undefined) ||
          (normName ? result.get(`name:${normName}`) : undefined);

        if (matchedEntry && (matchedEntry.reading > 0 || matchedEntry.consumption > 0 || (matchedEntry.cost || 0) > 0)) {
          result.set(s.id, matchedEntry);
        }
      }
    }

    return result;
  }
}