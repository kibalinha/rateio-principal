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
import {
  DEFAULT_STORES_STORAGE_KEY,
  DEFAULT_MONTHLY_LISTS_STORAGE_KEY,
  DEFAULT_HIDDEN_REGISTRY_STORAGE_KEY,
  DEFAULT_CLEAN_SLATE_KEY,
  safeSetLocalStorage,
  safeRemoveLocalStorage,
  getHistoryBillsFallback,
  removeHistoryBillKey,
  loadInitialStoresFromStorage,
  loadInitialMonthlyListsFromStorage,
  mergeIndexedDbMonthlyLists,
  stripStoreSyncFlags,
  mergeLocalAndRemoteStores,
  applyRemoteOrLocalHiddenToStores,
  normalizeRemoteMonthlyLists,
  loadInitialHiddenRegistryFromStorage,
  persistHiddenRegistryToStorage,
  computeUpdatedHiddenRegistry
} from './apportionment/store-storage.helpers';
import {
  StoreUtilityType,
  UtilityImportRequest,
  hasMonthlyListForMonthPure,
  resolveStoresForMonthPure,
  computeAvailableMonthsPure,
  computeUtilityImportBatchPure,
  computeOrphanStoresPlanPure,
  applyHiddenInheritanceToNewStorePure,
  computeToggleStoreActivePlanPure,
  computeUnlinkStoreFromUtilityPlanPure,
  removeStoreFromMonthlyListsPure,
  mergeUpdatedStorePure
} from './apportionment/store-catalog.helpers';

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
  private readonly STORAGE_KEY = DEFAULT_STORES_STORAGE_KEY;
  private readonly MONTHLY_LISTS_STORAGE_KEY = DEFAULT_MONTHLY_LISTS_STORAGE_KEY;
  private readonly HIDDEN_REGISTRY_STORAGE_KEY = DEFAULT_HIDDEN_REGISTRY_STORAGE_KEY;
  private readonly CLEAN_SLATE_KEY = DEFAULT_CLEAN_SLATE_KEY;
  private indexedDb: IndexedDbService = ({} as any);
  private supabase: SupabaseService = ({} as any);

  private defaultStores: Store[] = [
    { id: '1', luc: 'L-101', contrato: '10423', name: 'Zara Moda', active: true, usesLuz: true, usesAgua: true, usesGas: false, routeOrder: 1, meterNumber: 'REL-101' },
    { id: '2', luc: 'L-104', contrato: '10428', name: 'Burger King', active: true, usesLuz: true, usesAgua: true, usesGas: true, routeOrder: 2, meterNumber: 'REL-104' },
    { id: '3', luc: 'L-205', contrato: '20511', name: 'Livraria Leitura', active: true, usesLuz: true, usesAgua: false, usesGas: false, routeOrder: 3, meterNumber: 'REL-205' },
    { id: '4', luc: 'Q-012', contrato: '30114', name: 'Samsung Store', active: true, usesLuz: true, usesAgua: false, usesGas: false, routeOrder: 4, meterNumber: 'REL-012' },
    { id: '5', luc: 'Q-015', contrato: '30118', name: 'Kopenhagen', active: true, usesLuz: true, usesAgua: true, usesGas: false, routeOrder: 5, meterNumber: 'REL-015' },
  ];

  private storesSignal = signal<Store[]>(loadInitialStoresFromStorage(this.STORAGE_KEY, this.CLEAN_SLATE_KEY));
  readonly stores = computed(() => this.storesSignal());

  private monthlyStoreListsSignal = signal<Record<string, string[]>>(
    loadInitialMonthlyListsFromStorage(this.MONTHLY_LISTS_STORAGE_KEY, this.STORAGE_KEY, this.CLEAN_SLATE_KEY)
  );
  readonly monthlyStoreLists = computed(() => this.monthlyStoreListsSignal());

  private hiddenRegistrySignal = signal<HiddenTechRegistry>(
    loadInitialHiddenRegistryFromStorage(this.storesSignal(), this.HIDDEN_REGISTRY_STORAGE_KEY, this.CLEAN_SLATE_KEY)
  );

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
          this.monthlyStoreListsSignal.update(curr => mergeIndexedDbMonthlyLists(curr, idbLists));
        }
      }).catch(() => {});
    }

    if (typeof this.supabase?.subscribeToStores === 'function') {
      this.syncWithSupabaseOnStart();
      this.setupRealtimeSync();
    }
  }

  private async runWithLocalWriteGuard<T>(suppressMs: number, fn: () => Promise<T>): Promise<T> {
    this.isLocalWriteInFlight = true;
    this.suppressRealtimeUntilMs = Date.now() + suppressMs;
    try {
      return await fn();
    } finally {
      this.isLocalWriteInFlight = false;
      this.suppressRealtimeUntilMs = Date.now() + 1500;
    }
  }

  private setupRealtimeSync() {
    this.unsubscribeStoresRealtime?.();
    const unsub = this.supabase.subscribeToStores(() => {
      if (this.isLocalWriteInFlight || Date.now() < this.suppressRealtimeUntilMs) return;
      if (this.realtimeDebounceTimer) clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = setTimeout(() => {
        this.realtimeDebounceTimer = null;
        if (this.isLocalWriteInFlight || Date.now() < this.suppressRealtimeUntilMs) return;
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

  async syncStoresToSupabase(): Promise<boolean> {
    const list = this.storesSignal();
    if (!list || list.length === 0) return true;

    this.suppressRealtimeUntilMs = Math.max(this.suppressRealtimeUntilMs, Date.now() + 2000);
    const ok = await this.supabase.syncStores(list);
    if (ok) {
      const cleaned = stripStoreSyncFlags(list);
      this.storesSignal.set(cleaned);
      safeSetLocalStorage(this.STORAGE_KEY, JSON.stringify(cleaned));
      await this.indexedDb?.saveStores?.(cleaned);
    }
    return ok;
  }

  async flushSyncToSupabase(): Promise<{ storesOk: boolean; listsOk: boolean; hiddenOk: boolean }> {
    if (this.realtimeDebounceTimer) {
      clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = null;
    }

    return this.runWithLocalWriteGuard(4000, async () => {
      let storesOk = true;
      let listsOk = true;
      let hiddenOk = true;

      if (typeof this.supabase?.syncStores === 'function') {
        storesOk = await this.syncStoresToSupabase();
      }
      if (typeof this.supabase?.syncMonthlyStoreLists === 'function') {
        listsOk = await this.supabase.syncMonthlyStoreLists(this.monthlyStoreListsSignal());
        this.pendingMonthlyListsSync = !listsOk;
      }
      if (typeof this.supabase?.syncHiddenFromTech === 'function') {
        hiddenOk = await this.supabase.syncHiddenFromTech(this.buildHiddenFromTechPayload(this.storesSignal()));
      }
      return { storesOk, listsOk, hiddenOk };
    });
  }

  async refreshStoresFromSupabase() {
    if (this.isLocalWriteInFlight) return;
    try {
      const remoteStores = await this.supabase.fetchStores();
      if (this.isLocalWriteInFlight || remoteStores === null) return;

      const local = this.storesSignal();
      const { mergedStores, needsPushToCloud } = mergeLocalAndRemoteStores(local, remoteStores);
      const localPayload = this.buildHiddenFromTechPayload(local);

      let remoteHidden: Awaited<ReturnType<SupabaseService['fetchHiddenFromTech']>> = null;
      if (typeof this.supabase?.fetchHiddenFromTech === 'function') {
        remoteHidden = await this.supabase.fetchHiddenFromTech();
      }
      if (this.isLocalWriteInFlight) return;

      const hiddenMerged = applyRemoteOrLocalHiddenToStores(mergedStores, remoteHidden, localPayload);
      if (hiddenMerged.registryToPersist) {
        this.hiddenRegistrySignal.set(hiddenMerged.registryToPersist);
        persistHiddenRegistryToStorage(hiddenMerged.registryToPersist, this.HIDDEN_REGISTRY_STORAGE_KEY);
      }

      const finalStores = hiddenMerged.stores;
      this.storesSignal.set(finalStores);
      safeSetLocalStorage(this.STORAGE_KEY, JSON.stringify(finalStores));
      await this.indexedDb?.saveStores?.(finalStores);

      if (needsPushToCloud && typeof this.supabase?.syncStores === 'function') {
        this.suppressRealtimeUntilMs = Math.max(this.suppressRealtimeUntilMs, Date.now() + 2000);
        this.supabase.syncStores(finalStores).then(ok => {
          if (ok) {
            const cleaned = stripStoreSyncFlags(finalStores);
            this.storesSignal.set(cleaned);
            safeSetLocalStorage(this.STORAGE_KEY, JSON.stringify(cleaned));
            this.indexedDb?.saveStores?.(cleaned)?.catch?.(() => {});
          }
        }).catch(() => {});
      }

      if (typeof this.supabase?.fetchMonthlyStoreLists !== 'function') return;

      // Atualiza listas mensais usando a nuvem como fonte autoritativa, preservando alterações locais offline pendentes
      if (this.pendingMonthlyListsSync) {
        if (typeof this.supabase?.syncMonthlyStoreLists === 'function') {
          this.supabase.syncMonthlyStoreLists(this.monthlyStoreListsSignal()).then(ok => {
            if (ok) this.pendingMonthlyListsSync = false;
          }).catch(() => {});
        }
        return;
      }

      const remoteLists = await this.supabase.fetchMonthlyStoreLists();
      if (this.isLocalWriteInFlight) return;
      if (remoteLists && typeof remoteLists === 'object') {
        const cleanedRemote = normalizeRemoteMonthlyLists(remoteLists);
        this.monthlyStoreListsSignal.set(cleanedRemote);
        safeSetLocalStorage(this.MONTHLY_LISTS_STORAGE_KEY, JSON.stringify(cleanedRemote));
        this.indexedDb?.saveMonthlyStoreLists?.(cleanedRemote)?.catch?.(() => {});
      }
    } catch (err) {
      console.warn('Sincronização de lojas com Supabase:', err);
    }
  }

  private async syncWithSupabaseOnStart() {
    await this.refreshStoresFromSupabase();
  }

  private persistMonthlyStoreLists(lists: Record<string, string[]>, syncToCloud: boolean = true) {
    safeSetLocalStorage(this.MONTHLY_LISTS_STORAGE_KEY, JSON.stringify(lists));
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

  private persistStores(list: Store[], syncToCloud: boolean = true) {
    safeSetLocalStorage(this.STORAGE_KEY, JSON.stringify(list), true, 'Error saving stores to localStorage');
    this.indexedDb?.saveStores?.(list)?.catch?.(() => {});
    if (syncToCloud && list.length > 0) {
      this.suppressRealtimeUntilMs = Math.max(this.suppressRealtimeUntilMs, Date.now() + 2000);
      this.supabase?.syncStores?.(list)?.catch?.(() => {});
    }
  }

  private ensureHiddenRegistrySignal() {
    if (typeof this.hiddenRegistrySignal !== 'function') {
      const currentStores = typeof this.storesSignal === 'function' ? this.storesSignal() : [];
      this.hiddenRegistrySignal = signal<HiddenTechRegistry>(
        loadInitialHiddenRegistryFromStorage(currentStores, this.HIDDEN_REGISTRY_STORAGE_KEY, this.CLEAN_SLATE_KEY)
      );
    }
    return this.hiddenRegistrySignal;
  }

  private updateHiddenRegistryForStores(
    allStores: Store[],
    targetIds: Set<string>,
    hidden: boolean,
    utilities: StoreUtilityType[]
  ) {
    this.ensureHiddenRegistrySignal().update(curr => {
      const next = computeUpdatedHiddenRegistry(curr, allStores, targetIds, hidden, utilities);
      persistHiddenRegistryToStorage(next, this.HIDDEN_REGISTRY_STORAGE_KEY);
      return next;
    });
  }

  /**
   * Determina se uma loja importada/adicionada em meses futuros deve herdar automaticamente o status "Só ADM"
   * na utilidade especificada (Luz, Água ou Gás), preservando 100% de isolamento entre utilidades e respeitando
   * reversões explícitas para "👁️ Téc.".
   */
  shouldInheritHiddenFromTech(
    type: StoreUtilityType,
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
    this.supabase?.syncHiddenFromTech?.(this.buildHiddenFromTechPayload(list))?.catch?.(() => {});
  }

  /**
   * Alterna se uma loja fica oculta para o Técnico em Campo (TEC) na utilidade especificada (Luz, Água ou Gás).
   * A loja continua 100% ativa no rateio, cálculos e exportação SAP para ADM, e as demais utilidades não são afetadas.
   */
  toggleHiddenFromTech(id: string, utility?: StoreUtilityType) {
    let nextHiddenState = false;
    const targetUtilities: StoreUtilityType[] = utility ? [utility] : ['luz', 'agua', 'gas'];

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
  setHiddenFromTechBatch(ids: string[], hidden: boolean, utility?: StoreUtilityType) {
    if (!ids || ids.length === 0) return;
    const idSet = new Set(ids);
    const targetUtilities: StoreUtilityType[] = utility ? [utility] : ['luz', 'agua', 'gas'];

    this.storesSignal.update(stores => {
      const updated = stores.map(s => (idSet.has(s.id) ? setStoreHiddenForUtility(s, hidden, utility) : s));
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
    await this.runWithLocalWriteGuard(4000, async () => {
      this.storesSignal.set([]);
      this.monthlyStoreListsSignal.set({});
      this.hiddenRegistrySignal.set(createEmptyHiddenRegistry());
      safeSetLocalStorage(this.STORAGE_KEY, JSON.stringify([]));
      safeRemoveLocalStorage(this.MONTHLY_LISTS_STORAGE_KEY);
      safeRemoveLocalStorage(this.HIDDEN_REGISTRY_STORAGE_KEY);
      await this.indexedDb?.saveStores?.([]);
      await this.indexedDb?.saveMonthlyStoreLists?.({});
      await this.supabase?.clearAllStores?.();
      await this.supabase?.syncMonthlyStoreLists?.({});
      await this.supabase?.syncHiddenFromTech?.(this.buildHiddenFromTechPayload([]));
    });
  }

  /**
   * Carrega lojas de demonstração / exemplo (caso o usuário queira testar)
   */
  async loadDemoStores() {
    const list = [...this.defaultStores];
    this.storesSignal.set(list);
    this.persistStores(list);
  }

  private hasAnyMonthlyListForType(type: StoreUtilityType, lists: Record<string, string[]> = this.monthlyStoreListsSignal()): boolean {
    return hasAnyMonthlyListForTypePure(type, lists);
  }

  /**
   * Verifica se um mês possui lista mensal de lojas importada (respeitando isolamento por utilidade)
   */
  hasMonthlyList(type: StoreUtilityType, month: string): boolean {
    return hasMonthlyListForMonthPure({
      type,
      month,
      lists: this.monthlyStoreListsSignal(),
      stores: this.storesSignal(),
      historyBills: getHistoryBillsFallback()
    });
  }

  /**
   * Retorna as lojas pertencentes a um mês específico de referência.
   * Se o mês não possuir lista mensal importada e nem histórico válido, retorna vazio ([]).
   */
  getStoresForMonth(type: StoreUtilityType, month: string, includeInactive: boolean = true): Store[] {
    return resolveStoresForMonthPure({
      type,
      month,
      includeInactive,
      lists: this.monthlyStoreListsSignal(),
      stores: this.storesSignal(),
      historyBills: getHistoryBillsFallback()
    });
  }

  /**
   * Retorna os meses (YYYY-MM) que possuem lista mensal importada (ou histórico legado válido)
   */
  getAvailableMonths(type?: StoreUtilityType): string[] {
    return computeAvailableMonthsPure({
      type,
      lists: this.monthlyStoreListsSignal(),
      stores: this.storesSignal(),
      historyBills: getHistoryBillsFallback()
    });
  }

  /**
   * Define e persiste a lista de lojas de um mês específico
   */
  setMonthlyStoreList(type: StoreUtilityType, month: string, storeIds: string[]) {
    this.monthlyStoreListsSignal.update(current => {
      const updated = { ...current, [`${type}_${month}`]: storeIds };
      this.persistMonthlyStoreLists(updated);
      return updated;
    });
  }

  addStoreToMonth(type: StoreUtilityType, month: string, storeId: string) {
    this.monthlyStoreListsSignal.update(current => {
      const key = `${type}_${month}`;
      const existing = current[key] || [];
      if (existing.includes(storeId)) return current;
      const updated = { ...current, [key]: [...existing, storeId] };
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
    requests: UtilityImportRequest[],
    type: StoreUtilityType,
    month: string
  ): { resolvedIds: string[]; createdCount: number; linkedCount: number } {
    const batch = computeUtilityImportBatchPure({
      currentStores: this.storesSignal(),
      requests,
      type,
      hiddenRegistry: this.ensureHiddenRegistrySignal()()
    });

    if (batch.storesModified) {
      this.storesSignal.set(batch.nextStores);
      this.persistStores(batch.nextStores);
      if (batch.hiddenInherited) {
        this.syncHiddenFromTechConfig(batch.nextStores);
      }
    }

    if (batch.validUniqueIds.length > 0) {
      const key = `${type}_${month}`;
      this.monthlyStoreListsSignal.update(current => {
        const existing = current[key] || [];
        const updated = { ...current, [key]: Array.from(new Set([...existing, ...batch.validUniqueIds])) };
        this.persistMonthlyStoreLists(updated);
        return updated;
      });
    }

    return {
      resolvedIds: batch.resolvedIds,
      createdCount: batch.createdCount,
      linkedCount: batch.linkedCount
    };
  }

  /**
   * Remove todas as lojas da lista mensal de uma utilidade e mês específicos.
   * Não afeta nenhum outro mês, nenhuma outra utilidade e não remove as lojas do catálogo global.
   */
  clearMonthlyStoreList(type: StoreUtilityType, month: string) {
    const key = `${type}_${month}`;
    this.monthlyStoreListsSignal.update(current => {
      const updated = { ...current, [key]: [] };
      this.persistMonthlyStoreLists(updated);
      return updated;
    });
    removeHistoryBillKey(key);
  }

  /**
   * Remove do Catálogo Geral (ou desvincula da utilidade) lojas que não estão em nenhum mês
   * daquela utilidade. Preserva 100% lojas presentes em outros meses ou em outras utilidades.
   */
  async pruneOrphanStores(utilityType?: StoreUtilityType): Promise<{ unlinkedCount: number; deletedCount: number }> {
    const plan = computeOrphanStoresPlanPure({
      stores: this.storesSignal(),
      lists: this.monthlyStoreListsSignal(),
      utilityType
    });

    if (plan.modified) {
      await this.runWithLocalWriteGuard(3000, async () => {
        this.storesSignal.set(plan.nextStores);
        this.persistStores(plan.nextStores, false);
        for (const id of plan.deletedIds) {
          await this.indexedDb?.deleteStore?.(id);
          await this.supabase?.deleteStore?.(id);
        }
        if (plan.nextStores.length > 0 && typeof this.supabase?.syncStores === 'function') {
          await this.syncStoresToSupabase();
        }
      });
    }

    return { unlinkedCount: plan.unlinkedCount, deletedCount: plan.deletedIds.length };
  }

  /**
   * Zera completamente o Catálogo Geral e todas as listas mensais (local e Supabase).
   */
  async clearAllCatalogStores(): Promise<void> {
    await this.runWithLocalWriteGuard(4000, async () => {
      this.storesSignal.set([]);
      this.persistStores([], false);
      this.monthlyStoreListsSignal.set({});
      this.persistMonthlyStoreLists({}, false);
      this.hiddenRegistrySignal.set(createEmptyHiddenRegistry());
      safeRemoveLocalStorage(this.HIDDEN_REGISTRY_STORAGE_KEY);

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
    });
  }

  // Helper para filtrar lojas por tipo (com opção de incluir inativas)
  storesByType(type: StoreUtilityType, includeInactive: boolean = true) {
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
    const baseStore: Store = {
      ...store,
      id: generateUUID(),
      active: store.active !== undefined ? store.active : true,
      _offlineCreated: true as any
    };
    const { store: newStore, inheritedAny } = applyHiddenInheritanceToNewStorePure(
      store,
      baseStore,
      this.storesSignal(),
      this.ensureHiddenRegistrySignal()()
    );

    this.storesSignal.update(list => {
      const updated = [...list, newStore];
      this.persistStores(updated);
      if (inheritedAny) this.syncHiddenFromTechConfig(updated);
      return updated;
    });

    if (referenceMonth) {
      if (store.usesLuz) this.addStoreToMonth('luz', referenceMonth, newStore.id);
      if (store.usesAgua) this.addStoreToMonth('agua', referenceMonth, newStore.id);
      if (store.usesGas) this.addStoreToMonth('gas', referenceMonth, newStore.id);
    }
  }

  // Alterna o status ativo/inativo de uma loja (com isolamento por utilidade quando utilityType é informado)
  toggleStoreActive(id: string, referenceMonth?: string, reason?: string, utilityType?: StoreUtilityType) {
    const plan = computeToggleStoreActivePlanPure({
      stores: this.storesSignal(),
      lists: this.monthlyStoreListsSignal(),
      id,
      referenceMonth,
      reason,
      utilityType
    });
    if (!plan.found) return;

    if (plan.storesChanged && plan.nextStores) {
      this.storesSignal.update(() => {
        this.persistStores(plan.nextStores!);
        return plan.nextStores!;
      });
    }
    if (plan.listsChanged && plan.nextLists) {
      this.monthlyStoreListsSignal.update(() => {
        this.persistMonthlyStoreLists(plan.nextLists!);
        return plan.nextLists!;
      });
    }
  }

  private computeMonthlyImportPlan(
    currentList: Store[],
    monthlyLists: Record<string, string[]>,
    items: { luc: string; contrato: string; name: string }[],
    type: StoreUtilityType,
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
    type: StoreUtilityType,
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
    type: StoreUtilityType,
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
    utilityType: StoreUtilityType,
    referenceMonth?: string
  ) {
    const plan = computeUnlinkStoreFromUtilityPlanPure({
      stores: this.storesSignal(),
      lists: this.monthlyStoreListsSignal(),
      id,
      utilityType,
      referenceMonth
    });

    this.monthlyStoreListsSignal.update(() => {
      this.persistMonthlyStoreLists(plan.nextLists);
      return plan.nextLists;
    });

    if (plan.nextStores) {
      this.storesSignal.update(() => {
        this.persistStores(plan.nextStores!);
        return plan.nextStores!;
      });
    }
  }

  // Importação Simples (Upsert)
  upsertStoreFromImport(luc: string, contrato: string, name: string, type: StoreUtilityType) {
    this.processMonthlyStoreImport(
      [{ luc, contrato, name }],
      type,
      new Date().toISOString().substring(0, 7),
      false
    );
  }

  async removeStore(id: string) {
    await this.runWithLocalWriteGuard(3000, async () => {
      this.storesSignal.update(list => {
        const updated = list.filter(s => s.id !== id);
        this.persistStores(updated, false);
        return updated;
      });

      let nextLists: Record<string, string[]> = {};
      this.monthlyStoreListsSignal.update(current => {
        nextLists = removeStoreFromMonthlyListsPure(current, id);
        this.persistMonthlyStoreLists(nextLists, false);
        return nextLists;
      });

      await this.indexedDb?.deleteStore?.(id);
      await this.supabase?.deleteStore?.(id);
      if (typeof this.supabase?.syncMonthlyStoreLists === 'function') {
        await this.supabase.syncMonthlyStoreLists(nextLists);
      }
    });
  }

  updateStore(updatedStore: Store) {
    const nowIso = new Date().toISOString();
    this.storesSignal.update(list => {
      const updated = mergeUpdatedStorePure(list, updatedStore, nowIso);
      this.persistStores(updated);
      return updated;
    });
  }
}