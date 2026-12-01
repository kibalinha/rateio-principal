import { Injectable, OnDestroy, signal, computed, inject } from '@angular/core';
import { IndexedDbService } from './indexed-db.service';
import { SupabaseService } from './supabase.service';

import {
  Store,
  MonthlyImportResult,
  MonthlyImportPreview,
  MonthlyImportRowAction
} from '../models';
import {
  HiddenTechRegistry,
  normalizeLuc,
  normalizeContract,
  normalizeStoreName,
  isStoreActiveInMonth,
  isStoreHiddenFromTech,
  createEmptyHiddenRegistry,
  setStoreHiddenForUtility,
  generateUUID,
  shouldInheritHiddenFromTechPure,
  buildHiddenFromTechPayloadPure
} from './apportionment/store-identity';
import {
  hasAnyMonthlyListForType as hasAnyMonthlyListForTypePure,
  computeMonthlyImportPlanPure
} from './apportionment/monthly-import-plan';

export type { Store, MonthlyImportResult, MonthlyImportPreview, MonthlyImportRowAction };
export {
  normalizeLuc,
  normalizeContract,
  normalizeStoreName,
  isStoreActiveInMonth,
  isStoreHiddenFromTech,
  generateUUID
};


@Injectable({
  providedIn: 'root'
})
export class StoreService implements OnDestroy {
  private readonly STORAGE_KEY = 'shop_rateio_stores_data';
  private readonly MONTHLY_LISTS_STORAGE_KEY = 'shop_rateio_monthly_store_lists';
  private readonly HIDDEN_REGISTRY_STORAGE_KEY = 'shop_rateio_hidden_tech_registry_v2';
  private indexedDb: IndexedDbService = ({} as any);
  private supabase: SupabaseService = ({} as any);

  private defaultStores: Store[] = [
    { id: '1', luc: 'L-101', contrato: '10423', name: 'Zara Moda', active: true, usesLuz: true, usesAgua: true, usesGas: false, routeOrder: 1, meterNumber: 'REL-101' },
    { id: '2', luc: 'L-104', contrato: '10428', name: 'Burger King', active: true, usesLuz: true, usesAgua: true, usesGas: true, routeOrder: 2, meterNumber: 'REL-104' },
    { id: '3', luc: 'L-205', contrato: '20511', name: 'Livraria Leitura', active: true, usesLuz: true, usesAgua: false, usesGas: false, routeOrder: 3, meterNumber: 'REL-205' },
    { id: '4', luc: 'Q-012', contrato: '30114', name: 'Samsung Store', active: true, usesLuz: true, usesAgua: false, usesGas: false, routeOrder: 4, meterNumber: 'REL-012' },
    { id: '5', luc: 'Q-015', contrato: '30118', name: 'Kopenhagen', active: true, usesLuz: true, usesAgua: true, usesGas: false, routeOrder: 5, meterNumber: 'REL-015' },
  ];

  private storesSignal = signal<Store[]>(this.loadInitialStores());
  readonly stores = computed(() => this.storesSignal());

  private monthlyStoreListsSignal = signal<Record<string, string[]>>(this.loadInitialMonthlyLists());
  readonly monthlyStoreLists = computed(() => this.monthlyStoreListsSignal());

  private hiddenRegistrySignal = signal<HiddenTechRegistry>(this.loadInitialHiddenRegistry(this.storesSignal()));

  private isLocalWriteInFlight = false;
  private suppressRealtimeUntilMs = 0;
  private realtimeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingMonthlyListsSync = false;
  private unsubscribeStoresRealtime: (() => void) | null = null;
  private readonly onOnlineHandler = () => {
    this.syncStoresToSupabase().catch(() => {});
    if (this.pendingMonthlyListsSync && typeof this.supabase?.syncMonthlyStoreLists === 'function') {
      this.supabase.syncMonthlyStoreLists(this.monthlyStoreListsSignal())
        .then(ok => {
          if (ok) this.pendingMonthlyListsSync = false;
        })
        .catch(() => {});
    }
  };

  constructor() {
    try {
      this.indexedDb = inject(IndexedDbService);
      this.supabase = inject(SupabaseService);
    } catch {
      // Executando fora do contexto Angular (ex.: testes unitários isolados)
    }

    if (this.indexedDb?.getMonthlyStoreLists) {
      this.indexedDb.getMonthlyStoreLists().then(idbLists => {
        if (idbLists && Object.keys(idbLists).length > 0) {
          this.monthlyStoreListsSignal.update(curr => {
            const merged: Record<string, string[]> = { ...curr };
            for (const [key, list] of Object.entries(idbLists)) {
              if (!merged[key] || (Array.isArray(list) && list.length > merged[key].length)) {
                merged[key] = list;
              }
            }
            return merged;
          });
        }
      }).catch(() => {});
    }

    if (typeof this.supabase?.subscribeToStores === 'function') {
      this.syncWithSupabaseOnStart();
      this.setupRealtimeSync();
    }
  }

  private safeSetLocalStorage(key: string, value: string): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(key, value);
    } catch (e) {
      console.warn(`LocalStorage quota/erro ao gravar "${key}":`, e);
    }
  }

  private safeRemoveLocalStorage(key: string): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.removeItem(key);
    } catch {}
  }

  private setupRealtimeSync() {
    this.unsubscribeStoresRealtime?.();
    const unsub = this.supabase.subscribeToStores(() => {
      if (this.isLocalWriteInFlight || Date.now() < this.suppressRealtimeUntilMs) {
        return;
      }
      if (this.realtimeDebounceTimer) {
        clearTimeout(this.realtimeDebounceTimer);
      }
      this.realtimeDebounceTimer = setTimeout(() => {
        this.realtimeDebounceTimer = null;
        if (this.isLocalWriteInFlight || Date.now() < this.suppressRealtimeUntilMs) {
          return;
        }
        this.refreshStoresFromSupabase().catch(() => {});
      }, 800);
    });
    this.unsubscribeStoresRealtime = typeof unsub === 'function' ? unsub : null;

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onOnlineHandler);
    }
  }

  ngOnDestroy(): void {
    if (this.realtimeDebounceTimer) {
      clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = null;
    }
    try {
      this.unsubscribeStoresRealtime?.();
    } catch {}
    this.unsubscribeStoresRealtime = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onOnlineHandler);
    }
  }

  private readonly CLEAN_SLATE_KEY = 'shop_rateio_clean_slate_20261120_v1';

  async syncStoresToSupabase(): Promise<boolean> {
    const list = this.storesSignal();
    if (list && list.length > 0) {
      this.suppressRealtimeUntilMs = Math.max(this.suppressRealtimeUntilMs, Date.now() + 2000);
      const ok = await this.supabase.syncStores(list);
      if (ok) {
        const cleaned = list.map(s => {
          const { _offlineCreated, _dirtySync, ...rest } = s as any;
          return rest as Store;
        });
        this.storesSignal.set(cleaned);
        this.safeSetLocalStorage(this.STORAGE_KEY, JSON.stringify(cleaned));
        await this.indexedDb?.saveStores?.(cleaned);
      }
      return ok;
    }
    return true;
  }

  async flushSyncToSupabase(): Promise<{ storesOk: boolean; listsOk: boolean; hiddenOk: boolean }> {
    this.isLocalWriteInFlight = true;
    this.suppressRealtimeUntilMs = Date.now() + 4000;
    if (this.realtimeDebounceTimer) {
      clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = null;
    }

    let storesOk = true;
    let listsOk = true;
    let hiddenOk = true;

    try {
      if (typeof this.supabase?.syncStores === 'function') {
        storesOk = await this.syncStoresToSupabase();
      }
      if (typeof this.supabase?.syncMonthlyStoreLists === 'function') {
        listsOk = await this.supabase.syncMonthlyStoreLists(this.monthlyStoreListsSignal());
        this.pendingMonthlyListsSync = !listsOk;
      }
      if (typeof this.supabase?.syncHiddenFromTech === 'function') {
        const payload = this.buildHiddenFromTechPayload(this.storesSignal());
        hiddenOk = await this.supabase.syncHiddenFromTech(payload);
      }
      return { storesOk, listsOk, hiddenOk };
    } finally {
      this.isLocalWriteInFlight = false;
      this.suppressRealtimeUntilMs = Date.now() + 1500;
    }
  }

  async refreshStoresFromSupabase() {
    if (this.isLocalWriteInFlight) return;
    try {
      const remoteStores = await this.supabase.fetchStores();
      if (this.isLocalWriteInFlight) return;
      if (remoteStores !== null) {
        const local = this.storesSignal();
        const localById = new Map<string, Store>(local.map(s => [String(s.id), s]));
        const remoteIds = new Set(remoteStores.map(s => String(s.id)));
        // Preserva apenas lojas criadas no modo offline explicitamente não enviadas ainda
        const pendingLocal = local.filter(s => !remoteIds.has(String(s.id)) && (s as any)._offlineCreated);

        let hasLocalDirtyWins = false;
        const mergedRemoteStores = remoteStores.map(remote => {
          const localMatch = localById.get(String(remote.id));
          if (localMatch && localMatch._dirtySync) {
            const localMs = localMatch.updatedAt ? Date.parse(localMatch.updatedAt) : 0;
            const remoteMs = remote.updatedAt ? Date.parse(remote.updatedAt) : 0;
            if (!remote.updatedAt || localMs >= remoteMs) {
              hasLocalDirtyWins = true;
              return localMatch;
            }
          }
          return remote;
        });

        let finalStores = mergedRemoteStores;
        if (pendingLocal.length > 0) {
          finalStores = [...mergedRemoteStores, ...pendingLocal];
        }
        const needsPushToCloud = pendingLocal.length > 0 || hasLocalDirtyWins;

        // Mescla configuração de lojas ocultas do técnico por utilidade (armazenada em bills/__hidden_from_tech_v1__)
        const localPayload = this.buildHiddenFromTechPayload(local);
        let remoteHidden: Awaited<ReturnType<SupabaseService['fetchHiddenFromTech']>> = null;
        if (typeof this.supabase?.fetchHiddenFromTech === 'function') {
          remoteHidden = await this.supabase.fetchHiddenFromTech();
        }
        if (this.isLocalWriteInFlight) return;

        if (remoteHidden && remoteHidden.byUtility) {
          const luzIds = new Set(remoteHidden.byUtility.luz.hiddenIds.map(String));
          const luzLucs = new Set(remoteHidden.byUtility.luz.hiddenLucs.map(normalizeLuc).filter(Boolean));
          const luzCtrs = new Set((remoteHidden.byUtility.luz.hiddenContratos || []).map(normalizeContract).filter(Boolean));
          const aguaIds = new Set(remoteHidden.byUtility.agua.hiddenIds.map(String));
          const aguaLucs = new Set(remoteHidden.byUtility.agua.hiddenLucs.map(normalizeLuc).filter(Boolean));
          const aguaCtrs = new Set((remoteHidden.byUtility.agua.hiddenContratos || []).map(normalizeContract).filter(Boolean));
          const gasIds = new Set(remoteHidden.byUtility.gas.hiddenIds.map(String));
          const gasLucs = new Set(remoteHidden.byUtility.gas.hiddenLucs.map(normalizeLuc).filter(Boolean));
          const gasCtrs = new Set((remoteHidden.byUtility.gas.hiddenContratos || []).map(normalizeContract).filter(Boolean));

          const syncedReg: HiddenTechRegistry = {
            luz: { lucs: Array.from(luzLucs), contratos: Array.from(luzCtrs) },
            agua: { lucs: Array.from(aguaLucs), contratos: Array.from(aguaCtrs) },
            gas: { lucs: Array.from(gasLucs), contratos: Array.from(gasCtrs) }
          };
          this.hiddenRegistrySignal.set(syncedReg);
          this.persistHiddenRegistry(syncedReg);

          finalStores = finalStores.map(s => {
            const normL = s.luc ? normalizeLuc(s.luc) : '';
            const normC = s.contrato ? normalizeContract(s.contrato) : '';
            return {
              ...s,
              hiddenFromTechLuz: s.usesLuz ? (luzIds.has(String(s.id)) || (!!normL && luzLucs.has(normL)) || (!!normC && luzCtrs.has(normC))) : undefined,
              hiddenFromTechAgua: s.usesAgua ? (aguaIds.has(String(s.id)) || (!!normL && aguaLucs.has(normL)) || (!!normC && aguaCtrs.has(normC))) : undefined,
              hiddenFromTechGas: s.usesGas ? (gasIds.has(String(s.id)) || (!!normL && gasLucs.has(normL)) || (!!normC && gasCtrs.has(normC))) : undefined,
              hiddenFromTech: undefined
            };
          });
        } else if (remoteHidden !== null) {
          // Migração transparente do formato v1 legado
          const hiddenIdSet = new Set(remoteHidden.hiddenIds.map(String));
          const hiddenLucSet = new Set(remoteHidden.hiddenLucs.map(normalizeLuc).filter(Boolean));
          const migratedLucs = Array.from(hiddenLucSet);
          const migratedReg: HiddenTechRegistry = {
            luz: { lucs: [...migratedLucs], contratos: [] },
            agua: { lucs: [...migratedLucs], contratos: [] },
            gas: { lucs: [...migratedLucs], contratos: [] }
          };
          this.hiddenRegistrySignal.set(migratedReg);
          this.persistHiddenRegistry(migratedReg);

          finalStores = finalStores.map(s => {
            const isHidden = hiddenIdSet.has(String(s.id)) || (!!s.luc && hiddenLucSet.has(normalizeLuc(s.luc)));
            return {
              ...s,
              hiddenFromTechLuz: s.usesLuz ? isHidden : undefined,
              hiddenFromTechAgua: s.usesAgua ? isHidden : undefined,
              hiddenFromTechGas: s.usesGas ? isHidden : undefined,
              hiddenFromTech: undefined
            };
          });
        } else {
          const luzIds = new Set(localPayload.byUtility.luz.hiddenIds);
          const luzLucs = new Set(localPayload.byUtility.luz.hiddenLucs);
          const luzCtrs = new Set(localPayload.byUtility.luz.hiddenContratos || []);
          const aguaIds = new Set(localPayload.byUtility.agua.hiddenIds);
          const aguaLucs = new Set(localPayload.byUtility.agua.hiddenLucs);
          const aguaCtrs = new Set(localPayload.byUtility.agua.hiddenContratos || []);
          const gasIds = new Set(localPayload.byUtility.gas.hiddenIds);
          const gasLucs = new Set(localPayload.byUtility.gas.hiddenLucs);
          const gasCtrs = new Set(localPayload.byUtility.gas.hiddenContratos || []);

          finalStores = finalStores.map(s => {
            const normL = s.luc ? normalizeLuc(s.luc) : '';
            const normC = s.contrato ? normalizeContract(s.contrato) : '';
            return {
              ...s,
              hiddenFromTechLuz: s.usesLuz ? (luzIds.has(String(s.id)) || (!!normL && luzLucs.has(normL)) || (!!normC && luzCtrs.has(normC))) : undefined,
              hiddenFromTechAgua: s.usesAgua ? (aguaIds.has(String(s.id)) || (!!normL && aguaLucs.has(normL)) || (!!normC && aguaCtrs.has(normC))) : undefined,
              hiddenFromTechGas: s.usesGas ? (gasIds.has(String(s.id)) || (!!normL && gasLucs.has(normL)) || (!!normC && gasCtrs.has(normC))) : undefined,
              hiddenFromTech: undefined
            };
          });
        }

        this.storesSignal.set(finalStores);
        this.safeSetLocalStorage(this.STORAGE_KEY, JSON.stringify(finalStores));
        await this.indexedDb?.saveStores?.(finalStores);

        if (needsPushToCloud && typeof this.supabase?.syncStores === 'function') {
          this.suppressRealtimeUntilMs = Math.max(this.suppressRealtimeUntilMs, Date.now() + 2000);
          this.supabase.syncStores(finalStores).then(ok => {
            if (ok) {
              const cleaned = finalStores.map(s => {
                const { _offlineCreated, _dirtySync, ...rest } = s as any;
                return rest as Store;
              });
              this.storesSignal.set(cleaned);
              this.safeSetLocalStorage(this.STORAGE_KEY, JSON.stringify(cleaned));
              this.indexedDb?.saveStores?.(cleaned)?.catch?.(() => {});
            }
          }).catch(() => {});
        }

        // Também atualiza listas mensais usando a nuvem como fonte autoritativa (removendo chaves apagadas remotamente)
        // Exceto quando há alterações locais pendentes de sincronização (offline), preservando-as!
        if (typeof this.supabase?.fetchMonthlyStoreLists === 'function') {
          if (this.pendingMonthlyListsSync) {
            const localLists = this.monthlyStoreListsSignal();
            if (typeof this.supabase?.syncMonthlyStoreLists === 'function') {
              this.supabase.syncMonthlyStoreLists(localLists).then(ok => {
                if (ok) this.pendingMonthlyListsSync = false;
              }).catch(() => {});
            }
          } else {
            const remoteLists = await this.supabase.fetchMonthlyStoreLists();
            if (this.isLocalWriteInFlight) return;
            if (remoteLists && typeof remoteLists === 'object') {
              const cleanedRemote: Record<string, string[]> = {};
              for (const [key, remoteList] of Object.entries(remoteLists)) {
                if (Array.isArray(remoteList)) {
                  cleanedRemote[key] = remoteList;
                }
              }
              this.monthlyStoreListsSignal.set(cleanedRemote);
              this.safeSetLocalStorage(this.MONTHLY_LISTS_STORAGE_KEY, JSON.stringify(cleanedRemote));
              this.indexedDb?.saveMonthlyStoreLists?.(cleanedRemote)?.catch?.(() => {});
            }
          }
        }
      }
    } catch (err) {
      console.warn('Sincronização de lojas com Supabase:', err);
    }
  }

  private async syncWithSupabaseOnStart() {
    await this.refreshStoresFromSupabase();
  }

  private loadInitialStores(): Store[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      if (localStorage.getItem(this.CLEAN_SLATE_KEY) !== 'done') {
        localStorage.removeItem(this.STORAGE_KEY);
        return [];
      }
      const stored = localStorage.getItem(this.STORAGE_KEY);
      if (stored !== null) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          // Se o usuário zerou o banco, parsed é [] e retorna []!
          return parsed.map((s: any) => ({
            ...s,
            active: s.active !== undefined ? s.active : true
          }));
        }
      }
    } catch (e) {
      console.error('Error loading stores from localStorage', e);
    }
    return [];
  }

  private loadInitialMonthlyLists(): Record<string, string[]> {
    if (typeof localStorage === 'undefined') return {};
    try {
      if (localStorage.getItem(this.CLEAN_SLATE_KEY) !== 'done') {
        localStorage.removeItem(this.MONTHLY_LISTS_STORAGE_KEY);
        return {};
      }
      const stored = localStorage.getItem(this.MONTHLY_LISTS_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      }

      // Migração/Inicialização: se não há listas salvas ainda,
      // verifica faturas já salvas no histórico com leituras existentes
      const historyBills = this.getHistoryBillsFallback();
      const initial: Record<string, string[]> = {};
      for (const [key, bill] of Object.entries(historyBills)) {
        if (bill && bill.readings && Object.keys(bill.readings).length > 0) {
          initial[key] = Object.keys(bill.readings);
        }
      }

      // Se ainda não há listas mensais e existem lojas cadastradas,
      // vincula as lojas existentes ao mês corrente para não quebrar a visualização imediata do usuário
      if (Object.keys(initial).length === 0) {
        const currentMonth = new Date().toISOString().substring(0, 7);
        const currentStores = this.loadInitialStores();
        if (currentStores.length > 0) {
          initial[`luz_${currentMonth}`] = currentStores.filter(s => s.usesLuz && s.active !== false).map(s => s.id);
          initial[`agua_${currentMonth}`] = currentStores.filter(s => s.usesAgua && s.active !== false).map(s => s.id);
          initial[`gas_${currentMonth}`] = currentStores.filter(s => s.usesGas && s.active !== false).map(s => s.id);
          initial[currentMonth] = currentStores.filter(s => s.active !== false).map(s => s.id);
        }
      }

      return initial;
    } catch (e) {
      console.warn('Erro ao carregar listas mensais de lojas:', e);
      return {};
    }
  }

  private persistMonthlyStoreLists(lists: Record<string, string[]>, syncToCloud: boolean = true) {
    this.safeSetLocalStorage(this.MONTHLY_LISTS_STORAGE_KEY, JSON.stringify(lists));
    this.indexedDb?.saveMonthlyStoreLists?.(lists)?.catch?.(() => {});
    if (syncToCloud) {
      const syncPromise = this.supabase?.syncMonthlyStoreLists?.(lists);
      if (syncPromise && typeof syncPromise.then === 'function') {
        syncPromise
          .then((ok: boolean) => {
            this.pendingMonthlyListsSync = !ok;
          })
          .catch(() => {
            this.pendingMonthlyListsSync = true;
          });
      }
    }
  }

  private getHistoryBillsFallback(): Record<string, any> {
    if (typeof localStorage === 'undefined') return {};
    try {
      const data = localStorage.getItem('shop_rateio_history');
      return data ? JSON.parse(data) : {};
    } catch {
      return {};
    }
  }

  private persistStores(list: Store[], syncToCloud: boolean = true) {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(list));
      } catch (e) {
        console.error('Error saving stores to localStorage', e);
      }
    }
    this.indexedDb?.saveStores?.(list)?.catch?.(() => {});
    if (syncToCloud && list.length > 0) {
      this.suppressRealtimeUntilMs = Math.max(this.suppressRealtimeUntilMs, Date.now() + 2000);
      this.supabase?.syncStores?.(list)?.catch?.(() => {});
    }
  }

  private loadInitialHiddenRegistry(initialStores: Store[]): HiddenTechRegistry {
    const reg = createEmptyHiddenRegistry();

    if (typeof localStorage !== 'undefined') {
      try {
        if (localStorage.getItem(this.CLEAN_SLATE_KEY) !== 'done') {
          localStorage.removeItem(this.HIDDEN_REGISTRY_STORAGE_KEY);
        } else {
          const raw = localStorage.getItem(this.HIDDEN_REGISTRY_STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            for (const u of ['luz', 'agua', 'gas'] as const) {
              if (parsed?.[u]) {
                reg[u].lucs = Array.from(new Set((parsed[u].lucs || []).map(normalizeLuc).filter(Boolean)));
                reg[u].contratos = Array.from(new Set((parsed[u].contratos || []).map(normalizeContract).filter(Boolean)));
              }
            }
          }
        }
      } catch {
        // Ignora falhas de leitura do cache local
      }
    }

    // Semeia também qualquer loja já marcada como Só ADM no catálogo atual
    for (const u of ['luz', 'agua', 'gas'] as const) {
      const usesU = (s: Store) => u === 'luz' ? s.usesLuz : (u === 'agua' ? s.usesAgua : s.usesGas);
      const lucSet = new Set(reg[u].lucs);
      const ctrSet = new Set(reg[u].contratos);

      for (const s of initialStores) {
        if (!usesU(s) || !isStoreHiddenFromTech(s, u)) continue;
        const normC = normalizeContract(s.contrato);
        const normL = normalizeLuc(s.luc);
        if (normC) ctrSet.add(normC);
        if (normL) {
          const hasVisibleSibling = initialStores.some(
            other => usesU(other) && normalizeLuc(other.luc) === normL && !isStoreHiddenFromTech(other, u)
          );
          if (!hasVisibleSibling) lucSet.add(normL);
        }
      }

      reg[u].lucs = Array.from(lucSet);
      reg[u].contratos = Array.from(ctrSet);
    }

    return reg;
  }

  private persistHiddenRegistry(reg: HiddenTechRegistry) {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(this.HIDDEN_REGISTRY_STORAGE_KEY, JSON.stringify(reg));
      } catch {
        // Ignora erro de quota do localStorage
      }
    }
  }

  private ensureHiddenRegistrySignal() {
    if (typeof this.hiddenRegistrySignal !== 'function') {
      const currentStores = typeof this.storesSignal === 'function' ? this.storesSignal() : [];
      this.hiddenRegistrySignal = signal<HiddenTechRegistry>(this.loadInitialHiddenRegistry(currentStores));
    }
    return this.hiddenRegistrySignal;
  }

  private updateHiddenRegistryForStores(
    allStores: Store[],
    targetIds: Set<string>,
    hidden: boolean,
    utilities: Array<'luz' | 'agua' | 'gas'>
  ) {
    this.ensureHiddenRegistrySignal().update(curr => {
      const next: HiddenTechRegistry = {
        luz: { lucs: [...curr.luz.lucs], contratos: [...curr.luz.contratos] },
        agua: { lucs: [...curr.agua.lucs], contratos: [...curr.agua.contratos] },
        gas: { lucs: [...curr.gas.lucs], contratos: [...curr.gas.contratos] }
      };

      for (const u of utilities) {
        const usesU = (s: Store) => u === 'luz' ? s.usesLuz : (u === 'agua' ? s.usesAgua : s.usesGas);
        const lucSet = new Set(next[u].lucs);
        const ctrSet = new Set(next[u].contratos);

        for (const s of allStores) {
          if (!targetIds.has(s.id)) continue;
          const normL = normalizeLuc(s.luc);
          const normC = normalizeContract(s.contrato);

          if (hidden) {
            if (normC) ctrSet.add(normC);
            if (normL) {
              const hasVisibleSibling = allStores.some(
                other => usesU(other) && normalizeLuc(other.luc) === normL && !isStoreHiddenFromTech(other, u)
              );
              if (!hasVisibleSibling) {
                lucSet.add(normL);
              }
            }
          } else {
            if (normC) ctrSet.delete(normC);
            if (normL) lucSet.delete(normL);
          }
        }

        next[u] = {
          lucs: Array.from(lucSet),
          contratos: Array.from(ctrSet)
        };
      }

      this.persistHiddenRegistry(next);
      return next;
    });
  }

  /**
   * Determina se uma loja importada/adicionada em meses futuros deve herdar automaticamente o status "Só ADM"
   * na utilidade especificada (Luz, Água ou Gás), preservando 100% de isolamento entre utilidades e respeitando
   * reversões explícitas para "👁️ Téc.".
   */
  shouldInheritHiddenFromTech(
    type: 'luz' | 'agua' | 'gas',
    luc?: string | null,
    contrato?: string | null,
    storeList: Store[] = typeof this.storesSignal === 'function' ? this.storesSignal() : []
  ): boolean {
    return shouldInheritHiddenFromTechPure(type, luc, contrato, storeList, this.ensureHiddenRegistrySignal()());
  }

  private buildHiddenFromTechPayload(list: Store[]) {
    return buildHiddenFromTechPayloadPure(list, this.ensureHiddenRegistrySignal()());
  }

  private syncHiddenFromTechConfig(list: Store[]) {
    const payload = this.buildHiddenFromTechPayload(list);
    this.supabase?.syncHiddenFromTech?.(payload)?.catch?.(() => {});
  }

  /**
   * Alterna se uma loja fica oculta para o Técnico em Campo (TEC) na utilidade especificada (Luz, Água ou Gás).
   * A loja continua 100% ativa no rateio, cálculos e exportação SAP para ADM, e as demais utilidades não são afetadas.
   */
  toggleHiddenFromTech(id: string, utility?: 'luz' | 'agua' | 'gas') {
    let nextHiddenState = false;
    const targetUtilities: Array<'luz' | 'agua' | 'gas'> = utility ? [utility] : ['luz', 'agua', 'gas'];

    this.storesSignal.update(stores => {
      const updated = stores.map(s => {
        if (s.id !== id) return s;
        const currentlyHidden = utility ? isStoreHiddenFromTech(s, utility) : Boolean(s.hiddenFromTech);
        nextHiddenState = !currentlyHidden;
        return setStoreHiddenForUtility(s, nextHiddenState, utility);
      });
      this.updateHiddenRegistryForStores(updated, new Set([id]), nextHiddenState, targetUtilities);
      this.persistStores(updated);
      this.syncHiddenFromTechConfig(updated);
      return updated;
    });
  }

  /**
   * Define em lote a visibilidade de múltiplas lojas para o Técnico em Campo (TEC) na utilidade especificada.
   */
  setHiddenFromTechBatch(ids: string[], hidden: boolean, utility?: 'luz' | 'agua' | 'gas') {
    if (!ids || ids.length === 0) return;
    const idSet = new Set(ids);
    const targetUtilities: Array<'luz' | 'agua' | 'gas'> = utility ? [utility] : ['luz', 'agua', 'gas'];

    this.storesSignal.update(stores => {
      const updated = stores.map(s =>
        idSet.has(s.id) ? setStoreHiddenForUtility(s, hidden, utility) : s
      );
      this.updateHiddenRegistryForStores(updated, idSet, hidden, targetUtilities);
      this.persistStores(updated);
      this.syncHiddenFromTechConfig(updated);
      return updated;
    });
  }

  /**
   * Zera todas as lojas no app, IndexedDB e no Supabase
   */
  async clearAllStores() {
    this.isLocalWriteInFlight = true;
    this.suppressRealtimeUntilMs = Date.now() + 4000;
    try {
      const emptyReg = createEmptyHiddenRegistry();
      this.storesSignal.set([]);
      this.monthlyStoreListsSignal.set({});
      this.hiddenRegistrySignal.set(emptyReg);
      this.safeSetLocalStorage(this.STORAGE_KEY, JSON.stringify([]));
      this.safeRemoveLocalStorage(this.MONTHLY_LISTS_STORAGE_KEY);
      this.safeRemoveLocalStorage(this.HIDDEN_REGISTRY_STORAGE_KEY);
      await this.indexedDb?.saveStores?.([]);
      await this.indexedDb?.saveMonthlyStoreLists?.({});
      await this.supabase?.clearAllStores?.();
      await this.supabase?.syncMonthlyStoreLists?.({});
      await this.supabase?.syncHiddenFromTech?.(this.buildHiddenFromTechPayload([]));
    } finally {
      this.isLocalWriteInFlight = false;
      this.suppressRealtimeUntilMs = Date.now() + 1500;
    }
  }

  /**
   * Carrega lojas de demonstração / exemplo (caso o usuário queira testar)
   */
  async loadDemoStores() {
    const list = [...this.defaultStores];
    this.storesSignal.set(list);
    this.persistStores(list);
  }

  private hasAnyMonthlyListForType(type: 'luz' | 'agua' | 'gas', lists: Record<string, string[]> = this.monthlyStoreListsSignal()): boolean {
    return hasAnyMonthlyListForTypePure(type, lists);
  }

  /**
   * Verifica se um mês possui lista mensal de lojas importada (respeitando isolamento por utilidade)
   */
  hasMonthlyList(type: 'luz' | 'agua' | 'gas', month: string): boolean {
    const key = `${type}_${month}`;
    const lists = this.monthlyStoreListsSignal();
    if (key in lists) {
      return (lists[key]?.length || 0) > 0;
    }

    // Se esta utilidade já opera por listas mensais explícitas, meses fora da lista estão em branco
    if (this.hasAnyMonthlyListForType(type, lists)) {
      return false;
    }

    // Fallback legado apenas se nenhuma lista por utilidade existir para o mês
    if (lists[month] && lists[month].length > 0 && !lists[`luz_${month}`] && !lists[`agua_${month}`] && !lists[`gas_${month}`]) {
      return true;
    }

    const historyBills = this.getHistoryBillsFallback();
    const bill = historyBills[key];
    if (!bill || !bill.readings) return false;
    const readingIds = Object.keys(bill.readings);
    if (readingIds.length === 0) return false;

    const currentStores = this.storesSignal();
    if (currentStores.length === 0) return true;
    const idSet = new Set(readingIds);
    return currentStores.some(s => {
      if (!idSet.has(s.id)) return false;
      return type === 'luz' ? s.usesLuz : (type === 'agua' ? s.usesAgua : s.usesGas);
    });
  }

  /**
   * Retorna as lojas pertencentes a um mês específico de referência.
   * Se o mês não possuir lista mensal importada e nem histórico válido, retorna vazio ([]).
   */
  getStoresForMonth(type: 'luz' | 'agua' | 'gas', month: string, includeInactive: boolean = true): Store[] {
    const key = `${type}_${month}`;
    const lists = this.monthlyStoreListsSignal();

    // Se esta utilidade e mês possuem lista explícita definida (mesmo que vazia [])
    if (key in lists) {
      const storeIds = lists[key];
      if (!storeIds || storeIds.length === 0) {
        return [];
      }
      const idSet = new Set(storeIds);
      return this.storesSignal().filter(s => {
        if (!idSet.has(s.id)) return false;
        const matchesType = type === 'luz' ? s.usesLuz : (type === 'agua' ? s.usesAgua : s.usesGas);
        if (!matchesType) return false;

        if (!includeInactive) {
          const isActiveInMonth = isStoreActiveInMonth(s, month, false);
          if (!isActiveInMonth) return false;
        }

        return true;
      });
    }

    // Se esta utilidade já possui controle por listas mensais, meses sem lista ficam estritamente vazios ([])
    if (this.hasAnyMonthlyListForType(type, lists)) {
      return [];
    }

    let storeIds: string[] | undefined;
    // Fallback para lista legada caso não exista lista específica desta utilidade
    if (lists[month] && !lists[`luz_${month}`] && !lists[`agua_${month}`] && !lists[`gas_${month}`]) {
      storeIds = lists[month];
    }

    if (!storeIds || storeIds.length === 0) {
      const historyBills = this.getHistoryBillsFallback();
      const bill = historyBills[key];
      if (bill && bill.readings && Object.keys(bill.readings).length > 0) {
        storeIds = Object.keys(bill.readings);
      }
    }

    // Se o mês não tem lista mensal e nem fatura salva, fica em branco ([])
    if (!storeIds || storeIds.length === 0) {
      return [];
    }

    const idSet = new Set(storeIds);
    return this.storesSignal().filter(s => {
      if (!idSet.has(s.id)) return false;
      const matchesType = type === 'luz' ? s.usesLuz : (type === 'agua' ? s.usesAgua : s.usesGas);
      if (!matchesType) return false;

      if (!includeInactive) {
        const isActiveInMonth = isStoreActiveInMonth(s, month, false);
        if (!isActiveInMonth) return false;
      }

      return true;
    });
  }

  /**
   * Retorna os meses (YYYY-MM) que possuem lista mensal importada (ou histórico legado válido)
   */
  getAvailableMonths(type?: 'luz' | 'agua' | 'gas'): string[] {
    const monthsSet = new Set<string>();
    const lists = this.monthlyStoreListsSignal();

    for (const [key, val] of Object.entries(lists)) {
      if (!val || val.length === 0) continue;
      if (type) {
        if (key.startsWith(`${type}_`)) {
          const m = key.substring(type.length + 1);
          if (m && /^\d{4}-\d{2}$/.test(m)) monthsSet.add(m);
        }
      } else {
        const parts = key.split('_');
        const m = parts.length > 1 ? parts[1] : parts[0];
        if (m && /^\d{4}-\d{2}$/.test(m)) monthsSet.add(m);
      }
    }

    // Se a utilidade já opera por listas mensais, não inclui faturas órfãs de meses sem lista
    if (type && this.hasAnyMonthlyListForType(type, lists)) {
      return Array.from(monthsSet).sort().reverse();
    }

    const historyBills = this.getHistoryBillsFallback();
    for (const [k, bill] of Object.entries(historyBills)) {
      if (!bill || !bill.readings || Object.keys(bill.readings).length === 0) continue;
      if (type) {
        if (k in lists && (!lists[k] || lists[k].length === 0)) continue;
        if (k.startsWith(`${type}_`)) {
          const m = k.substring(type.length + 1);
          if (m && /^\d{4}-\d{2}$/.test(m) && this.hasMonthlyList(type, m)) {
            monthsSet.add(m);
          }
        }
      } else {
        if (k in lists && (!lists[k] || lists[k].length === 0)) continue;
        const parts = k.split('_');
        if (parts.length === 2 && (parts[0] === 'luz' || parts[0] === 'agua' || parts[0] === 'gas')) {
          const uType = parts[0] as 'luz' | 'agua' | 'gas';
          const m = parts[1];
          if (!this.hasAnyMonthlyListForType(uType, lists) && /^\d{4}-\d{2}$/.test(m) && this.hasMonthlyList(uType, m)) {
            monthsSet.add(m);
          }
        } else if (parts.length === 1 && /^\d{4}-\d{2}$/.test(parts[0])) {
          monthsSet.add(parts[0]);
        }
      }
    }

    return Array.from(monthsSet).sort().reverse();
  }

  /**
   * Define e persiste a lista de lojas de um mês específico
   */
  setMonthlyStoreList(type: 'luz' | 'agua' | 'gas', month: string, storeIds: string[]) {
    this.monthlyStoreListsSignal.update(current => {
      const updated = {
        ...current,
        [`${type}_${month}`]: storeIds
      };
      this.persistMonthlyStoreLists(updated);
      return updated;
    });
  }

  addStoreToMonth(type: 'luz' | 'agua' | 'gas', month: string, storeId: string) {
    this.monthlyStoreListsSignal.update(current => {
      const key = `${type}_${month}`;
      const existing = current[key] || [];
      if (existing.includes(storeId)) return current;
      const updated = {
        ...current,
        [key]: [...existing, storeId]
      };
      this.persistMonthlyStoreLists(updated);
      return updated;
    });
  }

  /**
   * Garante em lote que lojas importadas de uma planilha existam no cadastro com a
   * utilidade atual ativada (preservando 100% a independência das demais utilidades)
   * e estejam vinculadas à lista mensal de `type_month`.
   */
  ensureStoresForUtilityImport(
    requests: Array<{
      storeId?: string;
      linkExistingStoreId?: string;
      newStore?: { luc: string; name: string; contrato?: string; meterNumber?: string };
    }>,
    type: 'luz' | 'agua' | 'gas',
    month: string
  ): { resolvedIds: string[]; createdCount: number; linkedCount: number } {
    if (!requests || requests.length === 0) {
      return { resolvedIds: [], createdCount: 0, linkedCount: 0 };
    }

    const list = [...this.storesSignal()];
    let storesModified = false;
    let createdCount = 0;
    let linkedCount = 0;
    const resolvedIds: string[] = [];

    const setUtilityFlag = (store: Store): Store => {
      const updated: Store = { ...store };
      if (type === 'luz') updated.usesLuz = true;
      else if (type === 'agua') updated.usesAgua = true;
      else updated.usesGas = true;

      if (updated.active === false) {
        updated.active = true;
        updated.deactivatedAt = undefined;
        updated.deactivationReason = undefined;
      }
      return updated;
    };

    const usesUtility = (store: Store): boolean => {
      return type === 'luz' ? store.usesLuz : (type === 'agua' ? store.usesAgua : store.usesGas);
    };

    let hiddenInherited = false;

    for (const req of requests) {
      // 1. Loja já vinculada ou indicada para vinculação por ID
      const targetId = req.linkExistingStoreId || req.storeId;
      if (targetId) {
        const idx = list.findIndex(s => s.id === targetId);
        if (idx > -1) {
          const existing = list[idx];
          const wasLinked = usesUtility(existing);
          const needsUtilityLink = !wasLinked || existing.active === false;
          if (needsUtilityLink) {
            let updated = setUtilityFlag(existing);
            if (!wasLinked && this.shouldInheritHiddenFromTech(type, updated.luc, updated.contrato, list)) {
              updated = setStoreHiddenForUtility(updated, true, type);
              hiddenInherited = true;
            }
            list[idx] = updated;
            storesModified = true;
            if (req.linkExistingStoreId || !wasLinked) {
              linkedCount++;
            }
          }
          resolvedIds.push(existing.id);
          continue;
        }
      }

      // 2. Loja nova vinda da planilha (com dupla verificação para evitar duplicatas)
      if (req.newStore) {
        const cleanLuc = (req.newStore.luc || '').trim();
        const cleanName = (req.newStore.name || cleanLuc).trim();
        const cleanContrato = (req.newStore.contrato || '').trim();
        const cleanMeter = (req.newStore.meterNumber || '').trim();

        const normLuc = normalizeLuc(cleanLuc);
        const normContr = normalizeContract(cleanContrato);
        const normName = normalizeStoreName(cleanName);

        let existingIdx = -1;
        if (normLuc && normContr) {
          existingIdx = list.findIndex(
            s => normalizeLuc(s.luc) === normLuc && normalizeContract(s.contrato) === normContr
          );
        }
        if (existingIdx === -1 && normContr) {
          existingIdx = list.findIndex(s => normalizeContract(s.contrato) === normContr);
        }
        if (existingIdx === -1 && normLuc) {
          existingIdx = list.findIndex(
            s => normalizeLuc(s.luc) === normLuc && (s.active !== false || normalizeStoreName(s.name) === normName)
          );
        }

        if (existingIdx > -1) {
          const existing = list[existingIdx];
          const wasLinked = usesUtility(existing);
          let updated = setUtilityFlag(existing);
          if (!updated.contrato && cleanContrato) updated.contrato = cleanContrato;
          if (!updated.meterNumber && cleanMeter) updated.meterNumber = cleanMeter;
          if (!wasLinked && this.shouldInheritHiddenFromTech(type, updated.luc, updated.contrato, list)) {
            updated = setStoreHiddenForUtility(updated, true, type);
            hiddenInherited = true;
          }
          list[existingIdx] = updated;
          storesModified = true;
          if (!wasLinked) linkedCount++;
          resolvedIds.push(updated.id);
        } else {
          const inheritHidden = this.shouldInheritHiddenFromTech(type, cleanLuc, cleanContrato, list);
          let newStore: Store = {
            id: generateUUID(),
            luc: cleanLuc || cleanContrato || 'SEM-LUC',
            name: cleanName || cleanLuc || 'Nova Loja',
            contrato: cleanContrato || undefined,
            meterNumber: cleanMeter || undefined,
            active: true,
            usesLuz: type === 'luz',
            usesAgua: type === 'agua',
            usesGas: type === 'gas'
          };
          if (inheritHidden) {
            newStore = setStoreHiddenForUtility(newStore, true, type);
            hiddenInherited = true;
          }
          list.push(newStore);
          storesModified = true;
          createdCount++;
          resolvedIds.push(newStore.id);
        }
        continue;
      }

      resolvedIds.push('');
    }

    if (storesModified) {
      this.storesSignal.set(list);
      this.persistStores(list);
      if (hiddenInherited) {
        this.syncHiddenFromTechConfig(list);
      }
    }

    const validUniqueIds = Array.from(new Set(resolvedIds.filter(Boolean)));
    if (validUniqueIds.length > 0) {
      const key = `${type}_${month}`;
      this.monthlyStoreListsSignal.update(current => {
        const existing = current[key] || [];
        const merged = Array.from(new Set([...existing, ...validUniqueIds]));
        const updated = {
          ...current,
          [key]: merged
        };
        this.persistMonthlyStoreLists(updated);
        return updated;
      });
    }

    return { resolvedIds, createdCount, linkedCount };
  }

  /**
   * Remove todas as lojas da lista mensal de uma utilidade e mês específicos.
   * Não afeta nenhum outro mês, nenhuma outra utilidade e não remove as lojas do catálogo global.
   */
  clearMonthlyStoreList(type: 'luz' | 'agua' | 'gas', month: string) {
    const key = `${type}_${month}`;
    this.monthlyStoreListsSignal.update(current => {
      const updated = {
        ...current,
        [key]: []
      };
      this.persistMonthlyStoreLists(updated);
      return updated;
    });

    try {
      if (typeof localStorage !== 'undefined') {
        const hist = localStorage.getItem('shop_rateio_history');
        if (hist) {
          const parsed = JSON.parse(hist);
          if (parsed && key in parsed) {
            delete parsed[key];
            localStorage.setItem('shop_rateio_history', JSON.stringify(parsed));
          }
        }
      }
    } catch {}
  }

  /**
   * Remove do Catálogo Geral (ou desvincula da utilidade) lojas que não estão em nenhum mês
   * daquela utilidade. Preserva 100% lojas presentes em outros meses ou em outras utilidades.
   */
  async pruneOrphanStores(utilityType?: 'luz' | 'agua' | 'gas'): Promise<{ unlinkedCount: number; deletedCount: number }> {
    const lists = this.monthlyStoreListsSignal();
    const typesToCheck: Array<'luz' | 'agua' | 'gas'> = utilityType ? [utilityType] : ['luz', 'agua', 'gas'];

    const usedInType: Record<'luz' | 'agua' | 'gas', Set<string>> = {
      luz: new Set<string>(),
      agua: new Set<string>(),
      gas: new Set<string>()
    };

    for (const [key, ids] of Object.entries(lists)) {
      if (!Array.isArray(ids) || ids.length === 0) continue;
      for (const t of ['luz', 'agua', 'gas'] as const) {
        if (key.startsWith(`${t}_`)) {
          ids.forEach(id => usedInType[t].add(id));
        }
      }
    }

    let unlinkedCount = 0;
    const deletedIds: string[] = [];
    let modified = false;

    const nextStores: Store[] = [];
    for (const store of this.storesSignal()) {
      let updated = { ...store };
      let changed = false;

      for (const t of typesToCheck) {
        const usesFlag = t === 'luz' ? updated.usesLuz : (t === 'agua' ? updated.usesAgua : updated.usesGas);
        if (usesFlag && !usedInType[t].has(updated.id)) {
          if (t === 'luz') updated.usesLuz = false;
          else if (t === 'agua') updated.usesAgua = false;
          else updated.usesGas = false;
          changed = true;
          unlinkedCount++;
        }
      }

      if (!updated.usesLuz && !updated.usesAgua && !updated.usesGas) {
        deletedIds.push(updated.id);
        modified = true;
        continue;
      }

      if (changed) modified = true;
      nextStores.push(updated);
    }

    if (modified) {
      this.isLocalWriteInFlight = true;
      this.suppressRealtimeUntilMs = Date.now() + 3000;
      try {
        this.storesSignal.set(nextStores);
        this.persistStores(nextStores, false);

        for (const id of deletedIds) {
          await this.indexedDb?.deleteStore?.(id);
          await this.supabase?.deleteStore?.(id);
        }
        if (nextStores.length > 0 && typeof this.supabase?.syncStores === 'function') {
          await this.syncStoresToSupabase();
        }
      } finally {
        this.isLocalWriteInFlight = false;
        this.suppressRealtimeUntilMs = Date.now() + 1500;
      }
    }

    return { unlinkedCount, deletedCount: deletedIds.length };
  }

  /**
   * Zera completamente o Catálogo Geral e todas as listas mensais (local e Supabase).
   */
  async clearAllCatalogStores(): Promise<void> {
    this.isLocalWriteInFlight = true;
    this.suppressRealtimeUntilMs = Date.now() + 4000;
    try {
      const emptyReg = createEmptyHiddenRegistry();
      this.storesSignal.set([]);
      this.persistStores([], false);
      this.monthlyStoreListsSignal.set({});
      this.persistMonthlyStoreLists({}, false);
      this.hiddenRegistrySignal.set(emptyReg);
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(this.HIDDEN_REGISTRY_STORAGE_KEY);
      }

      await this.indexedDb?.saveStores?.([]);
      if (typeof this.supabase?.clearAllStores === 'function') {
        await this.supabase.clearAllStores();
      }
      if (typeof this.supabase?.syncMonthlyStoreLists === 'function') {
        await this.supabase.syncMonthlyStoreLists({});
      }
      if (typeof this.supabase?.syncHiddenFromTech === 'function') {
        await this.supabase.syncHiddenFromTech(this.buildHiddenFromTechPayload([]));
      }
    } finally {
      this.isLocalWriteInFlight = false;
      this.suppressRealtimeUntilMs = Date.now() + 1500;
    }
  }

  // Helper para filtrar lojas por tipo (com opção de incluir inativas)
  storesByType(type: 'luz' | 'agua' | 'gas', includeInactive: boolean = true) {
    return computed(() => {
      return this.storesSignal().filter(s => {
        const matchesType = type === 'luz' ? s.usesLuz : (type === 'agua' ? s.usesAgua : s.usesGas);
        if (!matchesType) return false;
        if (!includeInactive) return s.active !== false;
        return true;
      });
    });
  }

  addStore(store: Omit<Store, 'id'>, referenceMonth?: string) {
    let newStore: Store = { 
      ...store, 
      id: generateUUID(),
      active: store.active !== undefined ? store.active : true,
      _offlineCreated: true as any
    };

    let inheritedAny = false;
    const currentStores = this.storesSignal();
    if (store.usesLuz && store.hiddenFromTechLuz === undefined && store.hiddenFromTech === undefined) {
      if (this.shouldInheritHiddenFromTech('luz', store.luc, store.contrato, currentStores)) {
        newStore = setStoreHiddenForUtility(newStore, true, 'luz');
        inheritedAny = true;
      }
    }
    if (store.usesAgua && store.hiddenFromTechAgua === undefined && store.hiddenFromTech === undefined) {
      if (this.shouldInheritHiddenFromTech('agua', store.luc, store.contrato, currentStores)) {
        newStore = setStoreHiddenForUtility(newStore, true, 'agua');
        inheritedAny = true;
      }
    }
    if (store.usesGas && store.hiddenFromTechGas === undefined && store.hiddenFromTech === undefined) {
      if (this.shouldInheritHiddenFromTech('gas', store.luc, store.contrato, currentStores)) {
        newStore = setStoreHiddenForUtility(newStore, true, 'gas');
        inheritedAny = true;
      }
    }

    this.storesSignal.update(list => {
      const updated = [...list, newStore];
      this.persistStores(updated);
      if (inheritedAny) {
        this.syncHiddenFromTechConfig(updated);
      }
      return updated;
    });

    if (referenceMonth) {
      if (store.usesLuz) this.addStoreToMonth('luz', referenceMonth, newStore.id);
      if (store.usesAgua) this.addStoreToMonth('agua', referenceMonth, newStore.id);
      if (store.usesGas) this.addStoreToMonth('gas', referenceMonth, newStore.id);
    }
  }

  // Alterna o status ativo/inativo de uma loja (com isolamento por utilidade quando utilityType é informado)
  toggleStoreActive(id: string, referenceMonth?: string, reason?: string, utilityType?: 'luz' | 'agua' | 'gas') {
    const targetStore = this.storesSignal().find(s => s.id === id);
    if (!targetStore) return;

    const lists = this.monthlyStoreListsSignal();
    const isCurrentlyActive = (referenceMonth && utilityType)
      ? ((lists[`${utilityType}_${referenceMonth}`]?.includes(id) ?? false) && isStoreActiveInMonth(targetStore, referenceMonth, false))
      : targetStore.active !== false;
    const newStatus = !isCurrentlyActive;

    // Se um utilityType específico e referenceMonth foram informados, preserva a independência entre Luz/Água/Gás
    if (referenceMonth && utilityType) {
      if (newStatus) {
        this.addStoreToMonth(utilityType, referenceMonth, id);
        if (targetStore.active === false) {
          this.storesSignal.update(list => {
            const updated = list.map(s => s.id === id ? { ...s, active: true, deactivatedAt: undefined, deactivationReason: undefined } : s);
            this.persistStores(updated);
            return updated;
          });
        }
      } else {
        this.monthlyStoreListsSignal.update(current => {
          const updated = { ...current };
          const key = `${utilityType}_${referenceMonth}`;
          if (updated[key]) {
            updated[key] = updated[key].filter(sId => sId !== id);
          }
          this.persistMonthlyStoreLists(updated);
          return updated;
        });

        // Só marca globalmente como inativa se não participar mais de nenhuma outra utilidade ativa
        const usesOtherActive =
          (utilityType !== 'luz' && targetStore.usesLuz) ||
          (utilityType !== 'agua' && targetStore.usesAgua) ||
          (utilityType !== 'gas' && targetStore.usesGas);
        if (!usesOtherActive) {
          this.storesSignal.update(list => {
            const updated = list.map(s => s.id === id ? {
              ...s,
              active: false,
              deactivatedAt: referenceMonth,
              deactivationReason: reason || `Inativada em ${utilityType.toUpperCase()} (${referenceMonth})`
            } : s);
            this.persistStores(updated);
            return updated;
          });
        }
      }
      return;
    }

    this.storesSignal.update(list => {
      const updated = list.map(store => {
        if (store.id !== id) return store;
        return {
          ...store,
          active: newStatus,
          deactivatedAt: newStatus ? undefined : (referenceMonth || new Date().toISOString().substring(0, 7)),
          deactivationReason: newStatus ? undefined : (reason || 'Inativada manualmente')
        };
      });
      this.persistStores(updated);
      return updated;
    });

    if (referenceMonth) {
      const store = this.storesSignal().find(s => s.id === id);
      if (store) {
        if (newStatus) {
          // Reativando: inclui na lista mensal do mês de referência
          if (store.usesLuz) this.addStoreToMonth('luz', referenceMonth, store.id);
          if (store.usesAgua) this.addStoreToMonth('agua', referenceMonth, store.id);
          if (store.usesGas) this.addStoreToMonth('gas', referenceMonth, store.id);
        } else {
          // Inativando: remove da lista mensal do mês de referência
          this.monthlyStoreListsSignal.update(current => {
            const updated = { ...current };
            for (const type of ['luz', 'agua', 'gas'] as const) {
              const key = `${type}_${referenceMonth}`;
              if (updated[key]) {
                updated[key] = updated[key].filter(sId => sId !== id);
              }
            }
            this.persistMonthlyStoreLists(updated);
            return updated;
          });
        }
      }
    }
  }

  private computeMonthlyImportPlan(
    currentList: Store[],
    monthlyLists: Record<string, string[]>,
    items: { luc: string; contrato: string; name: string }[],
    type: 'luz' | 'agua' | 'gas',
    referenceMonth: string,
    inactivateMissing: boolean
  ): {
    nextList: Store[];
    monthStoreIds: string[];
    result: MonthlyImportResult;
    preview: MonthlyImportPreview;
  } {
    return computeMonthlyImportPlanPure({
      currentList,
      monthlyLists,
      items,
      type,
      referenceMonth,
      inactivateMissing,
      hiddenRegistry: this.ensureHiddenRegistrySignal()()
    });
  }

  /**
   * Simula exatamente o que processMonthlyStoreImport fará, sem alterar sinais ou persistir dados.
   */
  previewMonthlyStoreImport(
    items: { luc: string; contrato: string; name: string }[],
    type: 'luz' | 'agua' | 'gas',
    referenceMonth: string,
    inactivateMissing: boolean = false
  ): MonthlyImportPreview {
    return this.computeMonthlyImportPlan(
      this.storesSignal(),
      this.monthlyStoreListsSignal(),
      items,
      type,
      referenceMonth,
      inactivateMissing
    ).preview;
  }

  // Processa a importação mensal com independência estrita entre Luz, Água e Gás
  processMonthlyStoreImport(
    items: { luc: string; contrato: string; name: string }[],
    type: 'luz' | 'agua' | 'gas',
    referenceMonth: string,
    inactivateMissing: boolean = false,
    deferCloudSync: boolean = false
  ): MonthlyImportResult {
    const plan = this.computeMonthlyImportPlan(
      this.storesSignal(),
      this.monthlyStoreListsSignal(),
      items,
      type,
      referenceMonth,
      inactivateMissing
    );

    this.storesSignal.set(plan.nextList);
    this.persistStores(plan.nextList, !deferCloudSync);
    if (!deferCloudSync && plan.preview.willBeHiddenFromTech?.some(Boolean)) {
      this.syncHiddenFromTechConfig(plan.nextList);
    }

    // Atualiza EXCLUSIVAMENTE a lista mensal da utilidade `type` no mês `referenceMonth`
    this.monthlyStoreListsSignal.update(current => {
      const updated: Record<string, string[]> = {
        ...current,
        [`${type}_${referenceMonth}`]: plan.monthStoreIds
      };
      this.persistMonthlyStoreLists(updated, !deferCloudSync);
      return updated;
    });

    return plan.result;
  }

  /**
   * Remove/desvincula uma loja APENAS da utilidade selecionada (e opcionalmente apenas de um mês),
   * sem afetar nenhuma das outras utilidades (Luz, Água ou Gás).
   */
  unlinkStoreFromUtility(
    id: string,
    utilityType: 'luz' | 'agua' | 'gas',
    referenceMonth?: string
  ) {
    let stillInAnyMonthOfUtility = false;

    this.monthlyStoreListsSignal.update(current => {
      const updated: Record<string, string[]> = { ...current };
      const prefix = `${utilityType}_`;
      for (const [key, ids] of Object.entries(updated)) {
        if (!key.startsWith(prefix) || !Array.isArray(ids)) continue;
        if (!referenceMonth || key === `${utilityType}_${referenceMonth}`) {
          updated[key] = ids.filter(storeId => storeId !== id);
        }
        if (updated[key].includes(id)) {
          stillInAnyMonthOfUtility = true;
        }
      }
      this.persistMonthlyStoreLists(updated);
      return updated;
    });

    if (!stillInAnyMonthOfUtility) {
      this.storesSignal.update(list => {
        const updated = list.map(s => {
          if (s.id !== id) return s;
          return {
            ...s,
            usesLuz: utilityType === 'luz' ? false : s.usesLuz,
            usesAgua: utilityType === 'agua' ? false : s.usesAgua,
            usesGas: utilityType === 'gas' ? false : s.usesGas
          };
        });
        this.persistStores(updated);
        return updated;
      });
    }
  }

  // Importação Simples (Upsert)
  upsertStoreFromImport(luc: string, contrato: string, name: string, type: 'luz' | 'agua' | 'gas') {
    this.processMonthlyStoreImport(
      [{ luc, contrato, name }],
      type,
      new Date().toISOString().substring(0, 7),
      false
    );
  }

  async removeStore(id: string) {
    this.isLocalWriteInFlight = true;
    this.suppressRealtimeUntilMs = Date.now() + 3000;
    try {
      this.storesSignal.update(list => {
        const updated = list.filter(s => s.id !== id);
        this.persistStores(updated, false);
        return updated;
      });

      let nextLists: Record<string, string[]> = {};
      this.monthlyStoreListsSignal.update(current => {
        const updated: Record<string, string[]> = {};
        for (const [k, ids] of Object.entries(current)) {
          updated[k] = Array.isArray(ids) ? ids.filter(storeId => storeId !== id) : [];
        }
        nextLists = updated;
        this.persistMonthlyStoreLists(updated, false);
        return updated;
      });

      // 1. Exclui individualmente no IndexedDB
      await this.indexedDb?.deleteStore?.(id);

      // 2. Exclui permanentemente no Supabase PostgreSQL e atualiza listas mensais na nuvem
      await this.supabase?.deleteStore?.(id);
      if (typeof this.supabase?.syncMonthlyStoreLists === 'function') {
        await this.supabase.syncMonthlyStoreLists(nextLists);
      }
    } finally {
      this.isLocalWriteInFlight = false;
      this.suppressRealtimeUntilMs = Date.now() + 1500;
    }
  }

  updateStore(updatedStore: Store) {
    const nowIso = new Date().toISOString();
    this.storesSignal.update(list => {
      const updated = list.map(s => {
        if (s.id !== updatedStore.id) return s;
        return {
          ...s,
          ...updatedStore,
          hiddenFromTechLuz: updatedStore.hiddenFromTechLuz !== undefined ? updatedStore.hiddenFromTechLuz : s.hiddenFromTechLuz,
          hiddenFromTechAgua: updatedStore.hiddenFromTechAgua !== undefined ? updatedStore.hiddenFromTechAgua : s.hiddenFromTechAgua,
          hiddenFromTechGas: updatedStore.hiddenFromTechGas !== undefined ? updatedStore.hiddenFromTechGas : s.hiddenFromTechGas,
          hiddenFromTech: updatedStore.hiddenFromTech !== undefined ? updatedStore.hiddenFromTech : s.hiddenFromTech,
          meterNumber: updatedStore.meterNumber !== undefined ? updatedStore.meterNumber : s.meterNumber,
          updatedAt: nowIso,
          _dirtySync: true
        };
      });
      this.persistStores(updated);
      return updated;
    });
  }
}