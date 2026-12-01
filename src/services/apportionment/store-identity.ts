import { Store } from '../../models';

export interface UtilityHiddenMemory {
  lucs: string[];
  contratos: string[];
}

export type HiddenTechRegistry = Record<'luz' | 'agua' | 'gas', UtilityHiddenMemory>;

export interface HiddenFromTechPayload {
  version: 2;
  byUtility: Record<
    'luz' | 'agua' | 'gas',
    {
      hiddenIds: string[];
      hiddenLucs: string[];
      hiddenContratos: string[];
    }
  >;
}

/**
 * Normaliza o LUC para comparações seguras (remove acentos, ex: 'L-101', 'LUC 101', 'DEPÓSITO 12A' -> '101', 'deposito12a')
 */
export function normalizeLuc(luc?: string | null): string {
  return (luc || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/^luc\s*[-_./]?\s*/i, '')
    .replace(/^l\s*[-_./]\s*/i, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Normaliza o número do contrato para comparações seguras (remove pontuação e zeros à esquerda)
 */
export function normalizeContract(c?: string | null): string {
  return (c || '').replace(/[^a-zA-Z0-9]/g, '').replace(/^0+/, '').toLowerCase();
}

/**
 * Normaliza o nome da loja para comparação fonética/textual (sem acentos, sem sufixos societários comuns)
 */
export function normalizeStoreName(name?: string | null): string {
  return (name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(ltda|eireli|s\/a|sa|me|epp|cia|comercio|loja)\b/gi, '')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Determina se uma loja estava ativa em um determinado mês de referência (YYYY-MM).
 * - Se isExplicitlyInMonthList for true: a loja pertence à lista explícita importada para o mês, logo está ativa nele.
 * - Se store.active !== false: loja atualmente ativa.
 * - Se inativa, mas deactivatedAt > month: a inativação ocorreu apenas em mês futuro; no mês consultado ela estava 100% ativa!
 */
export function isStoreActiveInMonth(store: Store, month: string, isExplicitlyInMonthList: boolean = false): boolean {
  if (isExplicitlyInMonthList) {
    return true;
  }
  if (store.active !== false) {
    return true;
  }
  if (store.deactivatedAt && store.deactivatedAt > month) {
    return true;
  }
  return false;
}

/**
 * Verifica se uma loja está marcada como "Só ADM" (oculta para o Técnico em Campo) em uma utilidade específica.
 * Energia (luz), Água (agua) e Gás (gas) são 100% independentes entre si.
 */
export function isStoreHiddenFromTech(
  store: Store | null | undefined,
  utility: 'luz' | 'agua' | 'gas'
): boolean {
  if (!store) return false;
  if (utility === 'luz' && store.hiddenFromTechLuz !== undefined) {
    return store.hiddenFromTechLuz;
  }
  if (utility === 'agua' && store.hiddenFromTechAgua !== undefined) {
    return store.hiddenFromTechAgua;
  }
  if (utility === 'gas' && store.hiddenFromTechGas !== undefined) {
    return store.hiddenFromTechGas;
  }
  return Boolean(store.hiddenFromTech);
}

export function createEmptyHiddenRegistry(): HiddenTechRegistry {
  return {
    luz: { lucs: [], contratos: [] },
    agua: { lucs: [], contratos: [] },
    gas: { lucs: [], contratos: [] }
  };
}

export function setStoreHiddenForUtility(
  store: Store,
  hidden: boolean,
  utility?: 'luz' | 'agua' | 'gas'
): Store {
  if (!utility) {
    return {
      ...store,
      hiddenFromTech: hidden,
      hiddenFromTechLuz: hidden,
      hiddenFromTechAgua: hidden,
      hiddenFromTechGas: hidden
    };
  }

  const hasLegacyGlobal = store.hiddenFromTech !== undefined;
  const nextLuz = utility === 'luz' ? hidden : (hasLegacyGlobal ? isStoreHiddenFromTech(store, 'luz') : store.hiddenFromTechLuz);
  const nextAgua = utility === 'agua' ? hidden : (hasLegacyGlobal ? isStoreHiddenFromTech(store, 'agua') : store.hiddenFromTechAgua);
  const nextGas = utility === 'gas' ? hidden : (hasLegacyGlobal ? isStoreHiddenFromTech(store, 'gas') : store.hiddenFromTechGas);

  return {
    ...store,
    hiddenFromTechLuz: nextLuz,
    hiddenFromTechAgua: nextAgua,
    hiddenFromTechGas: nextGas,
    hiddenFromTech: undefined
  };
}

/**
 * Gera um UUID seguro com fallback para ambientes sem suporte a crypto.randomUUID (ex: HTTP local ou webviews legadas)
 */
export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 9);
}

/**
 * Compara se uma loja existente possui a mesma identidade contratual/nominal de um item importado.
 */
export function isSameStoreIdentity(existing: Store, normContrato: string, normName: string): boolean {
  if (!normContrato && !normName) return false;
  const existingNormContrato = normalizeContract((existing.contrato || '').trim());
  const existingNormName = normalizeStoreName(existing.name || '');

  const sameContract = !!(normContrato && existingNormContrato && normContrato === existingNormContrato);
  const namesMatch = !!(normName && existingNormName && (
    normName === existingNormName ||
    (normName.length >= 3 && existingNormName.length >= 3 && (
      normName.includes(existingNormName) ||
      existingNormName.includes(normName)
    ))
  ));
  const contractEmptyAndNamesMatch = (!normContrato || !existingNormContrato) &&
    (namesMatch || !normName || !existingNormName);

  return sameContract || contractEmptyAndNamesMatch || namesMatch;
}

/**
 * Determina se uma loja importada/adicionada em meses futuros deve herdar automaticamente o status "Só ADM"
 * na utilidade especificada (Luz, Água ou Gás), preservando 100% de isolamento entre utilidades e respeitando
 * reversões explícitas para "👁️ Téc.".
 */
export function shouldInheritHiddenFromTechPure(
  type: 'luz' | 'agua' | 'gas',
  luc: string | null | undefined,
  contrato: string | null | undefined,
  storeList: Store[],
  reg: HiddenTechRegistry
): boolean {
  const normL = normalizeLuc(luc);
  const normC = normalizeContract(contrato);
  const utilReg = reg[type];

  if (normC && utilReg.contratos.includes(normC)) {
    return true;
  }
  if (normL && utilReg.lucs.includes(normL)) {
    return true;
  }

  const usesU = (s: Store) => type === 'luz' ? s.usesLuz : (type === 'agua' ? s.usesAgua : s.usesGas);
  if (normC && storeList.some(s => usesU(s) && normalizeContract(s.contrato) === normC && isStoreHiddenFromTech(s, type))) {
    return true;
  }
  if (normL) {
    const sameLucStores = storeList.filter(s => usesU(s) && normalizeLuc(s.luc) === normL);
    if (sameLucStores.length > 0 && sameLucStores.every(s => isStoreHiddenFromTech(s, type))) {
      return true;
    }
  }

  return false;
}

/**
 * Monta o payload v2 de lojas ocultas do técnico por utilidade para sincronização em nuvem.
 */
export function buildHiddenFromTechPayloadPure(
  list: Store[],
  reg: HiddenTechRegistry
): HiddenFromTechPayload {
  const collectFor = (u: 'luz' | 'agua' | 'gas') => {
    const usesU = (s: Store) => u === 'luz' ? s.usesLuz : (u === 'agua' ? s.usesAgua : s.usesGas);
    const hiddenStores = list.filter(s => usesU(s) && isStoreHiddenFromTech(s, u));
    const storeLucs = hiddenStores
      .map(s => normalizeLuc(s.luc))
      .filter(normL => {
        if (!normL) return false;
        return !list.some(other => usesU(other) && normalizeLuc(other.luc) === normL && !isStoreHiddenFromTech(other, u));
      });
    const storeContratos = hiddenStores.map(s => normalizeContract(s.contrato)).filter(Boolean);

    return {
      hiddenIds: hiddenStores.map(s => String(s.id)),
      hiddenLucs: Array.from(new Set([...reg[u].lucs, ...storeLucs])),
      hiddenContratos: Array.from(new Set([...reg[u].contratos, ...storeContratos]))
    };
  };

  return {
    version: 2 as const,
    byUtility: {
      luz: collectFor('luz'),
      agua: collectFor('agua'),
      gas: collectFor('gas')
    }
  };
}
