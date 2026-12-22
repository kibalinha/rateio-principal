import { Store } from '../../models';
import {
  HiddenTechRegistry,
  generateUUID,
  isStoreActiveInMonth,
  normalizeContract,
  normalizeLuc,
  normalizeStoreName,
  setStoreHiddenForUtility,
  shouldInheritHiddenFromTechPure
} from './store-identity';
import { hasAnyMonthlyListForType } from './monthly-import-plan';

export type StoreUtilityType = 'luz' | 'agua' | 'gas';

const UTILITIES: ReadonlyArray<StoreUtilityType> = ['luz', 'agua', 'gas'];

export interface UtilityImportRequest {
  storeId?: string;
  linkExistingStoreId?: string;
  newStore?: { luc: string; name: string; contrato?: string; meterNumber?: string };
}

export interface UtilityImportBatchResult {
  nextStores: Store[];
  storesModified: boolean;
  hiddenInherited: boolean;
  resolvedIds: string[];
  validUniqueIds: string[];
  createdCount: number;
  linkedCount: number;
}

export interface OrphanStoresPlan {
  nextStores: Store[];
  deletedIds: string[];
  unlinkedCount: number;
  modified: boolean;
}

export interface ToggleStoreActivePlan {
  found: boolean;
  nextStores?: Store[];
  storesChanged: boolean;
  nextLists?: Record<string, string[]>;
  listsChanged: boolean;
}

export interface UnlinkStoreFromUtilityPlan {
  nextLists: Record<string, string[]>;
  nextStores: Store[] | null;
  stillInAnyMonthOfUtility: boolean;
}

function storeUsesUtility(store: Store, type: StoreUtilityType): boolean {
  return type === 'luz' ? store.usesLuz : (type === 'agua' ? store.usesAgua : store.usesGas);
}

function filterStoresByIdsAndType(
  stores: Store[],
  storeIds: string[],
  type: StoreUtilityType,
  month: string,
  includeInactive: boolean
): Store[] {
  const idSet = new Set(storeIds);
  return stores.filter(s => {
    if (!idSet.has(s.id)) return false;
    if (!storeUsesUtility(s, type)) return false;
    if (!includeInactive && !isStoreActiveInMonth(s, month, false)) return false;
    return true;
  });
}

export function hasMonthlyListForMonthPure(params: {
  type: StoreUtilityType;
  month: string;
  lists: Record<string, string[]>;
  stores: Store[];
  historyBills: Record<string, any>;
}): boolean {
  const { type, month, lists, stores, historyBills } = params;
  const key = `${type}_${month}`;

  if (key in lists) {
    return (lists[key]?.length || 0) > 0;
  }

  // Se esta utilidade já opera por listas mensais explícitas, meses fora da lista estão em branco
  if (hasAnyMonthlyListForType(type, lists)) {
    return false;
  }

  // Fallback legado apenas se nenhuma lista por utilidade existir para o mês
  if (lists[month] && lists[month].length > 0 && !lists[`luz_${month}`] && !lists[`agua_${month}`] && !lists[`gas_${month}`]) {
    return true;
  }

  const bill = historyBills[key];
  if (!bill || !bill.readings) return false;
  const readingIds = Object.keys(bill.readings);
  if (readingIds.length === 0) return false;

  if (stores.length === 0) return true;
  const idSet = new Set(readingIds);
  return stores.some(s => idSet.has(s.id) && storeUsesUtility(s, type));
}

export function resolveStoresForMonthPure(params: {
  type: StoreUtilityType;
  month: string;
  includeInactive: boolean;
  lists: Record<string, string[]>;
  stores: Store[];
  historyBills: Record<string, any>;
}): Store[] {
  const { type, month, includeInactive, lists, stores, historyBills } = params;
  const key = `${type}_${month}`;

  // Se esta utilidade e mês possuem lista explícita definida (mesmo que vazia [])
  if (key in lists) {
    const storeIds = lists[key];
    if (!storeIds || storeIds.length === 0) {
      return [];
    }
    return filterStoresByIdsAndType(stores, storeIds, type, month, includeInactive);
  }

  // Se esta utilidade já possui controle por listas mensais, meses sem lista ficam estritamente vazios ([])
  if (hasAnyMonthlyListForType(type, lists)) {
    return [];
  }

  let storeIds: string[] | undefined;
  // Fallback para lista legada caso não exista lista específica desta utilidade
  if (lists[month] && !lists[`luz_${month}`] && !lists[`agua_${month}`] && !lists[`gas_${month}`]) {
    storeIds = lists[month];
  }

  if (!storeIds || storeIds.length === 0) {
    const bill = historyBills[key];
    if (bill && bill.readings && Object.keys(bill.readings).length > 0) {
      storeIds = Object.keys(bill.readings);
    }
  }

  // Se o mês não tem lista mensal e nem fatura salva, fica em branco ([])
  if (!storeIds || storeIds.length === 0) {
    return [];
  }

  return filterStoresByIdsAndType(stores, storeIds, type, month, includeInactive);
}

export function computeAvailableMonthsPure(params: {
  type?: StoreUtilityType;
  lists: Record<string, string[]>;
  stores: Store[];
  historyBills: Record<string, any>;
}): string[] {
  const { type, lists, stores, historyBills } = params;
  const monthsSet = new Set<string>();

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
  if (type && hasAnyMonthlyListForType(type, lists)) {
    return Array.from(monthsSet).sort().reverse();
  }

  for (const [k, bill] of Object.entries(historyBills)) {
    if (!bill || !bill.readings || Object.keys(bill.readings).length === 0) continue;
    if (type) {
      if (k in lists && (!lists[k] || lists[k].length === 0)) continue;
      if (k.startsWith(`${type}_`)) {
        const m = k.substring(type.length + 1);
        if (m && /^\d{4}-\d{2}$/.test(m) && hasMonthlyListForMonthPure({ type, month: m, lists, stores, historyBills })) {
          monthsSet.add(m);
        }
      }
    } else {
      if (k in lists && (!lists[k] || lists[k].length === 0)) continue;
      const parts = k.split('_');
      if (parts.length === 2 && (parts[0] === 'luz' || parts[0] === 'agua' || parts[0] === 'gas')) {
        const uType = parts[0] as StoreUtilityType;
        const m = parts[1];
        if (
          !hasAnyMonthlyListForType(uType, lists) &&
          /^\d{4}-\d{2}$/.test(m) &&
          hasMonthlyListForMonthPure({ type: uType, month: m, lists, stores, historyBills })
        ) {
          monthsSet.add(m);
        }
      } else if (parts.length === 1 && /^\d{4}-\d{2}$/.test(parts[0])) {
        monthsSet.add(parts[0]);
      }
    }
  }

  return Array.from(monthsSet).sort().reverse();
}

export function computeUtilityImportBatchPure(params: {
  currentStores: Store[];
  requests: UtilityImportRequest[];
  type: StoreUtilityType;
  hiddenRegistry: HiddenTechRegistry;
}): UtilityImportBatchResult {
  const { currentStores, requests, type, hiddenRegistry } = params;

  if (!requests || requests.length === 0) {
    return {
      nextStores: currentStores,
      storesModified: false,
      hiddenInherited: false,
      resolvedIds: [],
      validUniqueIds: [],
      createdCount: 0,
      linkedCount: 0
    };
  }

  const list = [...currentStores];
  let storesModified = false;
  let createdCount = 0;
  let linkedCount = 0;
  let hiddenInherited = false;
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

  for (const req of requests) {
    // 1. Loja já vinculada ou indicada para vinculação por ID
    const targetId = req.linkExistingStoreId || req.storeId;
    if (targetId) {
      const idx = list.findIndex(s => s.id === targetId);
      if (idx > -1) {
        const existing = list[idx];
        const wasLinked = storeUsesUtility(existing, type);
        const needsUtilityLink = !wasLinked || existing.active === false;
        if (needsUtilityLink) {
          let updated = setUtilityFlag(existing);
          if (!wasLinked && shouldInheritHiddenFromTechPure(type, updated.luc, updated.contrato, list, hiddenRegistry)) {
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
        const wasLinked = storeUsesUtility(existing, type);
        let updated = setUtilityFlag(existing);
        if (!updated.contrato && cleanContrato) updated.contrato = cleanContrato;
        if (!updated.meterNumber && cleanMeter) updated.meterNumber = cleanMeter;
        if (!wasLinked && shouldInheritHiddenFromTechPure(type, updated.luc, updated.contrato, list, hiddenRegistry)) {
          updated = setStoreHiddenForUtility(updated, true, type);
          hiddenInherited = true;
        }
        list[existingIdx] = updated;
        storesModified = true;
        if (!wasLinked) linkedCount++;
        resolvedIds.push(updated.id);
      } else {
        const inheritHidden = shouldInheritHiddenFromTechPure(type, cleanLuc, cleanContrato, list, hiddenRegistry);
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

  return {
    nextStores: list,
    storesModified,
    hiddenInherited,
    resolvedIds,
    validUniqueIds: Array.from(new Set(resolvedIds.filter(Boolean))),
    createdCount,
    linkedCount
  };
}

export function computeOrphanStoresPlanPure(params: {
  stores: Store[];
  lists: Record<string, string[]>;
  utilityType?: StoreUtilityType;
}): OrphanStoresPlan {
  const { stores, lists, utilityType } = params;
  const typesToCheck: ReadonlyArray<StoreUtilityType> = utilityType ? [utilityType] : UTILITIES;

  const usedInType: Record<StoreUtilityType, Set<string>> = {
    luz: new Set<string>(),
    agua: new Set<string>(),
    gas: new Set<string>()
  };

  for (const [key, ids] of Object.entries(lists)) {
    if (!Array.isArray(ids) || ids.length === 0) continue;
    for (const t of UTILITIES) {
      if (key.startsWith(`${t}_`)) {
        ids.forEach(id => usedInType[t].add(id));
      }
    }
  }

  let unlinkedCount = 0;
  const deletedIds: string[] = [];
  let modified = false;
  const nextStores: Store[] = [];

  for (const store of stores) {
    const updated = { ...store };
    let changed = false;

    for (const t of typesToCheck) {
      if (storeUsesUtility(updated, t) && !usedInType[t].has(updated.id)) {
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

  return { nextStores, deletedIds, unlinkedCount, modified };
}

export function applyHiddenInheritanceToNewStorePure(
  store: Omit<Store, 'id'>,
  newStore: Store,
  currentStores: Store[],
  hiddenRegistry: HiddenTechRegistry
): { store: Store; inheritedAny: boolean } {
  let result = newStore;
  let inheritedAny = false;

  for (const u of UTILITIES) {
    const uses = u === 'luz' ? store.usesLuz : (u === 'agua' ? store.usesAgua : store.usesGas);
    const explicitHidden = u === 'luz'
      ? store.hiddenFromTechLuz
      : (u === 'agua' ? store.hiddenFromTechAgua : store.hiddenFromTechGas);
    if (uses && explicitHidden === undefined && store.hiddenFromTech === undefined) {
      if (shouldInheritHiddenFromTechPure(u, store.luc, store.contrato, currentStores, hiddenRegistry)) {
        result = setStoreHiddenForUtility(result, true, u);
        inheritedAny = true;
      }
    }
  }

  return { store: result, inheritedAny };
}

export function computeToggleStoreActivePlanPure(params: {
  stores: Store[];
  lists: Record<string, string[]>;
  id: string;
  referenceMonth?: string;
  reason?: string;
  utilityType?: StoreUtilityType;
  fallbackMonth?: string;
}): ToggleStoreActivePlan {
  const { stores, lists, id, referenceMonth, reason, utilityType, fallbackMonth } = params;
  const targetStore = stores.find(s => s.id === id);
  if (!targetStore) {
    return { found: false, storesChanged: false, listsChanged: false };
  }

  const isCurrentlyActive = (referenceMonth && utilityType)
    ? ((lists[`${utilityType}_${referenceMonth}`]?.includes(id) ?? false) && isStoreActiveInMonth(targetStore, referenceMonth, false))
    : targetStore.active !== false;
  const newStatus = !isCurrentlyActive;

  // Se um utilityType específico e referenceMonth foram informados, preserva a independência entre Luz/Água/Gás
  if (referenceMonth && utilityType) {
    if (newStatus) {
      const key = `${utilityType}_${referenceMonth}`;
      const existing = lists[key] || [];
      const listsChanged = !existing.includes(id);
      const nextLists = listsChanged ? { ...lists, [key]: [...existing, id] } : undefined;
      const storesChanged = targetStore.active === false;
      const nextStores = storesChanged
        ? stores.map(s => s.id === id ? { ...s, active: true, deactivatedAt: undefined, deactivationReason: undefined } : s)
        : undefined;
      return { found: true, nextStores, storesChanged, nextLists, listsChanged };
    }

    const nextLists = { ...lists };
    const key = `${utilityType}_${referenceMonth}`;
    if (nextLists[key]) {
      nextLists[key] = nextLists[key].filter(sId => sId !== id);
    }

    // Só marca globalmente como inativa se não participar mais de nenhuma outra utilidade ativa
    const usesOtherActive =
      (utilityType !== 'luz' && targetStore.usesLuz) ||
      (utilityType !== 'agua' && targetStore.usesAgua) ||
      (utilityType !== 'gas' && targetStore.usesGas);
    const storesChanged = !usesOtherActive;
    const nextStores = storesChanged
      ? stores.map(s => s.id === id ? {
          ...s,
          active: false,
          deactivatedAt: referenceMonth,
          deactivationReason: reason || `Inativada em ${utilityType.toUpperCase()} (${referenceMonth})`
        } : s)
      : undefined;

    return { found: true, nextStores, storesChanged, nextLists, listsChanged: true };
  }

  const deactivatedAt = newStatus ? undefined : (referenceMonth || fallbackMonth || new Date().toISOString().substring(0, 7));
  const nextStores = stores.map(store => {
    if (store.id !== id) return store;
    return {
      ...store,
      active: newStatus,
      deactivatedAt,
      deactivationReason: newStatus ? undefined : (reason || 'Inativada manualmente')
    };
  });

  if (!referenceMonth) {
    return { found: true, nextStores, storesChanged: true, listsChanged: false };
  }

  const updatedStore = nextStores.find(s => s.id === id);
  if (!updatedStore) {
    return { found: true, nextStores, storesChanged: true, listsChanged: false };
  }

  if (newStatus) {
    const nextLists = { ...lists };
    let listsChanged = false;
    for (const u of UTILITIES) {
      if (!storeUsesUtility(updatedStore, u)) continue;
      const key = `${u}_${referenceMonth}`;
      const existing = nextLists[key] || [];
      if (!existing.includes(updatedStore.id)) {
        nextLists[key] = [...existing, updatedStore.id];
        listsChanged = true;
      }
    }
    return { found: true, nextStores, storesChanged: true, nextLists: listsChanged ? nextLists : undefined, listsChanged };
  }

  const nextLists = { ...lists };
  for (const type of UTILITIES) {
    const key = `${type}_${referenceMonth}`;
    if (nextLists[key]) {
      nextLists[key] = nextLists[key].filter(sId => sId !== id);
    }
  }
  return { found: true, nextStores, storesChanged: true, nextLists, listsChanged: true };
}

export function computeUnlinkStoreFromUtilityPlanPure(params: {
  stores: Store[];
  lists: Record<string, string[]>;
  id: string;
  utilityType: StoreUtilityType;
  referenceMonth?: string;
}): UnlinkStoreFromUtilityPlan {
  const { stores, lists, id, utilityType, referenceMonth } = params;
  const nextLists: Record<string, string[]> = { ...lists };
  const prefix = `${utilityType}_`;
  let stillInAnyMonthOfUtility = false;

  for (const [key, ids] of Object.entries(nextLists)) {
    if (!key.startsWith(prefix) || !Array.isArray(ids)) continue;
    if (!referenceMonth || key === `${utilityType}_${referenceMonth}`) {
      nextLists[key] = ids.filter(storeId => storeId !== id);
    }
    if (nextLists[key].includes(id)) {
      stillInAnyMonthOfUtility = true;
    }
  }

  const nextStores = stillInAnyMonthOfUtility
    ? null
    : stores.map(s => {
        if (s.id !== id) return s;
        return {
          ...s,
          usesLuz: utilityType === 'luz' ? false : s.usesLuz,
          usesAgua: utilityType === 'agua' ? false : s.usesAgua,
          usesGas: utilityType === 'gas' ? false : s.usesGas
        };
      });

  return { nextLists, nextStores, stillInAnyMonthOfUtility };
}

export function removeStoreFromMonthlyListsPure(
  lists: Record<string, string[]>,
  id: string
): Record<string, string[]> {
  const updated: Record<string, string[]> = {};
  for (const [k, ids] of Object.entries(lists)) {
    updated[k] = Array.isArray(ids) ? ids.filter(storeId => storeId !== id) : [];
  }
  return updated;
}

export function mergeUpdatedStorePure(
  stores: Store[],
  updatedStore: Store,
  nowIso: string
): Store[] {
  return stores.map(s => {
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
}
