import { Store } from '../../models';
import {
  HiddenFromTechPayload,
  HiddenTechRegistry,
  createEmptyHiddenRegistry,
  isStoreHiddenFromTech,
  normalizeContract,
  normalizeLuc
} from './store-identity';

export const DEFAULT_STORES_STORAGE_KEY = 'shop_rateio_stores_data';
export const DEFAULT_MONTHLY_LISTS_STORAGE_KEY = 'shop_rateio_monthly_store_lists';
export const DEFAULT_HIDDEN_REGISTRY_STORAGE_KEY = 'shop_rateio_hidden_tech_registry_v2';
export const DEFAULT_HISTORY_STORAGE_KEY = 'shop_rateio_history';
export const DEFAULT_CLEAN_SLATE_KEY = 'shop_rateio_clean_slate_20261120_v1';

const UTILITIES: ReadonlyArray<'luz' | 'agua' | 'gas'> = ['luz', 'agua', 'gas'];

export interface RemoteHiddenFromTechLike {
  version?: number;
  byUtility?: {
    luz: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
    agua: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
    gas: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
  };
  hiddenIds: string[];
  hiddenLucs: string[];
}

export function safeSetLocalStorage(
  key: string,
  value: string,
  logError: boolean = false,
  errorMessage?: string
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    if (logError) {
      console.error(errorMessage || `Error saving "${key}" to localStorage`, e);
    } else {
      console.warn(errorMessage || `LocalStorage quota/erro ao gravar "${key}":`, e);
    }
  }
}

export function safeRemoveLocalStorage(key: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch {}
}

export function getHistoryBillsFallback(
  historyKey: string = DEFAULT_HISTORY_STORAGE_KEY
): Record<string, any> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const data = localStorage.getItem(historyKey);
    return data ? JSON.parse(data) : {};
  } catch {
    return {};
  }
}

export function removeHistoryBillKey(
  key: string,
  historyKey: string = DEFAULT_HISTORY_STORAGE_KEY
): void {
  try {
    if (typeof localStorage !== 'undefined') {
      const hist = localStorage.getItem(historyKey);
      if (hist) {
        const parsed = JSON.parse(hist);
        if (parsed && key in parsed) {
          delete parsed[key];
          localStorage.setItem(historyKey, JSON.stringify(parsed));
        }
      }
    }
  } catch {}
}

export function loadInitialStoresFromStorage(
  storageKey: string = DEFAULT_STORES_STORAGE_KEY,
  cleanSlateKey: string = DEFAULT_CLEAN_SLATE_KEY
): Store[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    if (localStorage.getItem(cleanSlateKey) !== 'done') {
      localStorage.removeItem(storageKey);
      return [];
    }
    const stored = localStorage.getItem(storageKey);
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

export function loadInitialMonthlyListsFromStorage(
  listsStorageKey: string = DEFAULT_MONTHLY_LISTS_STORAGE_KEY,
  storesStorageKey: string = DEFAULT_STORES_STORAGE_KEY,
  cleanSlateKey: string = DEFAULT_CLEAN_SLATE_KEY,
  historyKey: string = DEFAULT_HISTORY_STORAGE_KEY,
  currentMonth: string = new Date().toISOString().substring(0, 7)
): Record<string, string[]> {
  if (typeof localStorage === 'undefined') return {};
  try {
    if (localStorage.getItem(cleanSlateKey) !== 'done') {
      localStorage.removeItem(listsStorageKey);
      return {};
    }
    const stored = localStorage.getItem(listsStorageKey);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    }

    // Migração/Inicialização: se não há listas salvas ainda,
    // verifica faturas já salvas no histórico com leituras existentes
    const historyBills = getHistoryBillsFallback(historyKey);
    const initial: Record<string, string[]> = {};
    for (const [key, bill] of Object.entries(historyBills)) {
      if (bill && bill.readings && Object.keys(bill.readings).length > 0) {
        initial[key] = Object.keys(bill.readings);
      }
    }

    // Se ainda não há listas mensais e existem lojas cadastradas,
    // vincula as lojas existentes ao mês corrente para não quebrar a visualização imediata do usuário
    if (Object.keys(initial).length === 0) {
      const currentStores = loadInitialStoresFromStorage(storesStorageKey, cleanSlateKey);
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

export function mergeIndexedDbMonthlyLists(
  current: Record<string, string[]>,
  idbLists: Record<string, string[]>
): Record<string, string[]> {
  const merged: Record<string, string[]> = { ...current };
  for (const [key, list] of Object.entries(idbLists)) {
    if (!merged[key] || (Array.isArray(list) && list.length > merged[key].length)) {
      merged[key] = list;
    }
  }
  return merged;
}

export function stripStoreSyncFlags(stores: Store[]): Store[] {
  return stores.map(s => {
    const { _offlineCreated, _dirtySync, ...rest } = s as any;
    return rest as Store;
  });
}

export function mergeLocalAndRemoteStores(
  local: Store[],
  remoteStores: Store[]
): { mergedStores: Store[]; needsPushToCloud: boolean } {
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

  const mergedStores = pendingLocal.length > 0
    ? [...mergedRemoteStores, ...pendingLocal]
    : mergedRemoteStores;

  return {
    mergedStores,
    needsPushToCloud: pendingLocal.length > 0 || hasLocalDirtyWins
  };
}

function buildHiddenSets(entry: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] }) {
  return {
    ids: new Set(entry.hiddenIds.map(String)),
    lucs: new Set(entry.hiddenLucs.map(normalizeLuc).filter(Boolean)),
    contratos: new Set((entry.hiddenContratos || []).map(normalizeContract).filter(Boolean))
  };
}

function applyUtilityHiddenSetsToStores(
  stores: Store[],
  setsByUtility: Record<'luz' | 'agua' | 'gas', { ids: Set<string>; lucs: Set<string>; contratos: Set<string> }>
): Store[] {
  const { luz, agua, gas } = setsByUtility;
  return stores.map(s => {
    const idStr = String(s.id);
    const normL = s.luc ? normalizeLuc(s.luc) : '';
    const normC = s.contrato ? normalizeContract(s.contrato) : '';
    const matches = (set: { ids: Set<string>; lucs: Set<string>; contratos: Set<string> }) =>
      set.ids.has(idStr) || (!!normL && set.lucs.has(normL)) || (!!normC && set.contratos.has(normC));

    return {
      ...s,
      hiddenFromTechLuz: s.usesLuz ? matches(luz) : undefined,
      hiddenFromTechAgua: s.usesAgua ? matches(agua) : undefined,
      hiddenFromTechGas: s.usesGas ? matches(gas) : undefined,
      hiddenFromTech: undefined
    };
  });
}

export function applyRemoteOrLocalHiddenToStores(
  stores: Store[],
  remoteHidden: RemoteHiddenFromTechLike | null,
  localPayload: HiddenFromTechPayload
): { stores: Store[]; registryToPersist: HiddenTechRegistry | null } {
  if (remoteHidden && remoteHidden.byUtility) {
    const setsByUtility = {
      luz: buildHiddenSets(remoteHidden.byUtility.luz),
      agua: buildHiddenSets(remoteHidden.byUtility.agua),
      gas: buildHiddenSets(remoteHidden.byUtility.gas)
    };
    const registryToPersist: HiddenTechRegistry = {
      luz: { lucs: Array.from(setsByUtility.luz.lucs), contratos: Array.from(setsByUtility.luz.contratos) },
      agua: { lucs: Array.from(setsByUtility.agua.lucs), contratos: Array.from(setsByUtility.agua.contratos) },
      gas: { lucs: Array.from(setsByUtility.gas.lucs), contratos: Array.from(setsByUtility.gas.contratos) }
    };
    return {
      stores: applyUtilityHiddenSetsToStores(stores, setsByUtility),
      registryToPersist
    };
  }

  if (remoteHidden !== null) {
    // Migração transparente do formato v1 legado
    const hiddenIdSet = new Set(remoteHidden.hiddenIds.map(String));
    const hiddenLucSet = new Set(remoteHidden.hiddenLucs.map(normalizeLuc).filter(Boolean));
    const migratedLucs = Array.from(hiddenLucSet);
    const registryToPersist: HiddenTechRegistry = {
      luz: { lucs: [...migratedLucs], contratos: [] },
      agua: { lucs: [...migratedLucs], contratos: [] },
      gas: { lucs: [...migratedLucs], contratos: [] }
    };

    const updatedStores = stores.map(s => {
      const isHidden = hiddenIdSet.has(String(s.id)) || (!!s.luc && hiddenLucSet.has(normalizeLuc(s.luc)));
      return {
        ...s,
        hiddenFromTechLuz: s.usesLuz ? isHidden : undefined,
        hiddenFromTechAgua: s.usesAgua ? isHidden : undefined,
        hiddenFromTechGas: s.usesGas ? isHidden : undefined,
        hiddenFromTech: undefined
      };
    });

    return { stores: updatedStores, registryToPersist };
  }

  const setsByUtility = {
    luz: buildHiddenSets(localPayload.byUtility.luz),
    agua: buildHiddenSets(localPayload.byUtility.agua),
    gas: buildHiddenSets(localPayload.byUtility.gas)
  };
  return {
    stores: applyUtilityHiddenSetsToStores(stores, setsByUtility),
    registryToPersist: null
  };
}

export function normalizeRemoteMonthlyLists(
  remoteLists: Record<string, any>
): Record<string, string[]> {
  const cleanedRemote: Record<string, string[]> = {};
  for (const [key, remoteList] of Object.entries(remoteLists)) {
    if (Array.isArray(remoteList)) {
      cleanedRemote[key] = remoteList;
    }
  }
  return cleanedRemote;
}

export function loadInitialHiddenRegistryFromStorage(
  initialStores: Store[],
  hiddenRegistryKey: string = DEFAULT_HIDDEN_REGISTRY_STORAGE_KEY,
  cleanSlateKey: string = DEFAULT_CLEAN_SLATE_KEY
): HiddenTechRegistry {
  const reg = createEmptyHiddenRegistry();

  if (typeof localStorage !== 'undefined') {
    try {
      if (localStorage.getItem(cleanSlateKey) !== 'done') {
        localStorage.removeItem(hiddenRegistryKey);
      } else {
        const raw = localStorage.getItem(hiddenRegistryKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          for (const u of UTILITIES) {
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
  for (const u of UTILITIES) {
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

export function persistHiddenRegistryToStorage(
  reg: HiddenTechRegistry,
  hiddenRegistryKey: string = DEFAULT_HIDDEN_REGISTRY_STORAGE_KEY
): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(hiddenRegistryKey, JSON.stringify(reg));
    } catch {
      // Ignora erro de quota do localStorage
    }
  }
}

export function computeUpdatedHiddenRegistry(
  curr: HiddenTechRegistry,
  allStores: Store[],
  targetIds: Set<string>,
  hidden: boolean,
  utilities: Array<'luz' | 'agua' | 'gas'>
): HiddenTechRegistry {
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

  return next;
}
