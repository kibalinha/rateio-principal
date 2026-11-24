import {
  Store,
  MonthlyImportResult,
  MonthlyImportPreview
} from '../../models';
import { normalizeContractAndNameOrder } from '../store-import.helpers';
import {
  HiddenTechRegistry,
  generateUUID,
  isSameStoreIdentity,
  isStoreHiddenFromTech,
  normalizeContract,
  normalizeLuc,
  normalizeStoreName,
  setStoreHiddenForUtility,
  shouldInheritHiddenFromTechPure
} from './store-identity';

export function hasAnyMonthlyListForType(
  type: 'luz' | 'agua' | 'gas',
  lists: Record<string, string[]>
): boolean {
  const prefix = `${type}_`;
  return Object.keys(lists).some(k => k.startsWith(prefix));
}

export interface MonthlyImportPlanParams {
  currentList: Store[];
  monthlyLists: Record<string, string[]>;
  items: { luc: string; contrato: string; name: string }[];
  type: 'luz' | 'agua' | 'gas';
  referenceMonth: string;
  inactivateMissing: boolean;
  hiddenRegistry: HiddenTechRegistry;
}

export interface MonthlyImportPlanOutput {
  nextList: Store[];
  monthStoreIds: string[];
  result: MonthlyImportResult;
  preview: MonthlyImportPreview;
}

/**
 * Calcula o plano completo de importação mensal de lojas (mantidas, reativadas, substituições, novas,
 * duplicatas e ausentes) de forma 100% pura e isolada por utilidade (Luz, Água ou Gás).
 */
export function computeMonthlyImportPlanPure(params: MonthlyImportPlanParams): MonthlyImportPlanOutput {
  const {
    currentList,
    monthlyLists,
    items,
    type,
    referenceMonth,
    inactivateMissing,
    hiddenRegistry
  } = params;

  const usesThisUtil = (s: Store): boolean =>
    type === 'luz' ? s.usesLuz : (type === 'agua' ? s.usesAgua : s.usesGas);
  const usesOtherUtil = (s: Store): boolean =>
    (type !== 'luz' && s.usesLuz) ||
    (type !== 'agua' && s.usesAgua) ||
    (type !== 'gas' && s.usesGas);

  // Encontra a lista mensal mais recente desta utilidade (<= referenceMonth) e todo o histórico desta utilidade
  // para garantir 100% de independência entre Luz, Água e Gás (nunca usar cadastro de outra utilidade como "mantida").
  const hasMonthlyListsForType = hasAnyMonthlyListForType(type, monthlyLists);
  let latestPriorListIds: Set<string> | null = null;
  const historicalUtilityIds = new Set<string>();
  const priorMonthsForType = Object.entries(monthlyLists)
    .filter(([k, ids]) => k.startsWith(`${type}_`) && Array.isArray(ids) && ids.length > 0)
    .map(([k, ids]) => ({ month: k.substring(type.length + 1), ids }))
    .filter(entry => /^\d{4}-\d{2}$/.test(entry.month) && entry.month <= referenceMonth)
    .sort((a, b) => b.month.localeCompare(a.month));
  if (priorMonthsForType.length > 0) {
    latestPriorListIds = new Set(priorMonthsForType[0].ids);
    for (const entry of priorMonthsForType) {
      entry.ids.forEach(id => historicalUtilityIds.add(id));
    }
  } else if (hasMonthlyListsForType) {
    latestPriorListIds = new Set<string>();
  }

  const isActiveInThisUtility = (s: Store): boolean =>
    s.active !== false &&
    usesThisUtil(s) &&
    (latestPriorListIds === null ? true : latestPriorListIds.has(s.id));

  const wasPreviouslyInThisUtility = (s: Store): boolean =>
    !isActiveInThisUtility(s) &&
    usesThisUtil(s) &&
    (latestPriorListIds === null ? s.active === false : historicalUtilityIds.has(s.id));

  const isPresentInFutureMonthOfType = (storeId: string): boolean => {
    for (const [key, ids] of Object.entries(monthlyLists)) {
      if (!key.startsWith(`${type}_`) || !Array.isArray(ids)) continue;
      const m = key.substring(type.length + 1);
      if (m > referenceMonth && ids.includes(storeId)) {
        return true;
      }
    }
    return false;
  };

  let list = currentList.map(s => ({ ...s }));
  const processedStoreIds = new Set<string>();
  const monthStoreIds: string[] = [];

  const result: MonthlyImportResult = {
    maintainedCount: 0,
    newCount: 0,
    reactivatedCount: 0,
    duplicateRowsIgnored: 0,
    replacements: [],
    inactivatedMissing: []
  };

  const preview: MonthlyImportPreview = {
    maintained: [],
    reactivated: [],
    replacements: [],
    brandNew: [],
    duplicateRows: [],
    missingStores: [],
    rowActions: [],
    willBeHiddenFromTech: []
  };

  interface PreparedItem {
    idx: number;
    cleanLuc: string;
    cleanContrato: string;
    cleanName: string;
    normLuc: string;
    normContrato: string;
    normName: string;
    isDuplicate: boolean;
  }

  const preparedItems: PreparedItem[] = [];
  const seenBatchKeys = new Set<string>();

  items.forEach((item, idx) => {
    const cleanLuc = (item.luc || '').trim();
    const normalizedPair = normalizeContractAndNameOrder(item.contrato, item.name);
    const cleanContrato = normalizedPair.contrato;
    const cleanName = normalizedPair.name;

    if (!cleanLuc) {
      preview.rowActions[idx] = 'duplicate';
      preview.willBeHiddenFromTech![idx] = false;
      return;
    }

    const normLuc = normalizeLuc(cleanLuc);
    const normContrato = normalizeContract(cleanContrato);
    const normName = normalizeStoreName(cleanName);
    const dedupKey = normContrato ? `${normLuc}|ctr:${normContrato}` : `${normLuc}|name:${normName}`;

    if (seenBatchKeys.has(dedupKey)) {
      result.duplicateRowsIgnored = (result.duplicateRowsIgnored || 0) + 1;
      preview.duplicateRows.push({ luc: cleanLuc, contrato: cleanContrato, name: cleanName });
      preview.rowActions[idx] = 'duplicate';
      preview.willBeHiddenFromTech![idx] = false;
      preparedItems.push({
        idx, cleanLuc, cleanContrato, cleanName, normLuc, normContrato, normName, isDuplicate: true
      });
      return;
    }

    seenBatchKeys.add(dedupKey);
    preparedItems.push({
      idx, cleanLuc, cleanContrato, cleanName, normLuc, normContrato, normName, isDuplicate: false
    });
  });

  // Pré-calcula quais lojas ativas DESTA UTILIDADE já existentes pertencem ao lote (evita que eventos simultâneos no mesmo LUC se substituam)
  const matchedActiveIdsInBatch = new Set<string>();
  for (const p of preparedItems) {
    if (p.isDuplicate) continue;
    const activeMatch = list.find(s =>
      isActiveInThisUtility(s) &&
      !matchedActiveIdsInBatch.has(s.id) &&
      normalizeLuc(s.luc) === p.normLuc &&
      isSameStoreIdentity(s, p.normContrato, p.normName)
    );
    if (activeMatch) {
      matchedActiveIdsInBatch.add(activeMatch.id);
    }
  }

  const findDisplacedActiveIndexForUtility = (normLuc: string): number => {
    return list.findIndex(s =>
      isActiveInThisUtility(s) &&
      !matchedActiveIdsInBatch.has(s.id) &&
      !processedStoreIds.has(s.id) &&
      normalizeLuc(s.luc) === normLuc
    );
  };

  const getExplicitUtilityHidden = (s: Store): boolean | undefined => {
    if (type === 'luz') return s.hiddenFromTechLuz;
    if (type === 'agua') return s.hiddenFromTechAgua;
    return s.hiddenFromTechGas;
  };

  for (const p of preparedItems) {
    if (p.isDuplicate) continue;
    const rowPayload = { luc: p.cleanLuc, contrato: p.cleanContrato, name: p.cleanName };

    // 1. Procura loja ativa existente DESTA MESMA UTILIDADE compatível (mesmo LUC + mesmo contrato ou mesmo lojista)
    const existingActiveIndex = list.findIndex(s =>
      isActiveInThisUtility(s) &&
      !processedStoreIds.has(s.id) &&
      normalizeLuc(s.luc) === p.normLuc &&
      isSameStoreIdentity(s, p.normContrato, p.normName)
    );

    if (existingActiveIndex > -1) {
      const existingStore = list[existingActiveIndex];
      let updatedStore: Store = { ...existingStore };
      if (!usesOtherUtil(existingStore)) {
        if (p.cleanName) updatedStore.name = p.cleanName;
        if (p.cleanContrato) updatedStore.contrato = p.cleanContrato;
      } else {
        if (!updatedStore.contrato && p.cleanContrato) updatedStore.contrato = p.cleanContrato;
      }
      if (type === 'luz') updatedStore.usesLuz = true;
      if (type === 'agua') updatedStore.usesAgua = true;
      if (type === 'gas') updatedStore.usesGas = true;

      const explicitState = getExplicitUtilityHidden(existingStore);
      if (explicitState === undefined && existingStore.hiddenFromTech === undefined) {
        if (shouldInheritHiddenFromTechPure(type, p.cleanLuc, p.cleanContrato, list, hiddenRegistry)) {
          updatedStore = setStoreHiddenForUtility(updatedStore, true, type);
        }
      }

      list[existingActiveIndex] = updatedStore;
      processedStoreIds.add(updatedStore.id);
      monthStoreIds.push(updatedStore.id);
      result.maintainedCount++;
      preview.maintained.push(rowPayload);
      preview.rowActions[p.idx] = 'maintained';
      preview.willBeHiddenFromTech![p.idx] = isStoreHiddenFromTech(updatedStore, type);

      // Unifica apenas clones duplicados idênticos exclusivos desta utilidade no mesmo LUC
      for (let k = 0; k < list.length; k++) {
        if (
          k !== existingActiveIndex &&
          list[k].active !== false &&
          usesThisUtil(list[k]) &&
          !usesOtherUtil(list[k]) &&
          !matchedActiveIdsInBatch.has(list[k].id) &&
          !processedStoreIds.has(list[k].id) &&
          normalizeLuc(list[k].luc) === p.normLuc &&
          isSameStoreIdentity(list[k], p.normContrato, p.normName)
        ) {
          list[k] = {
            ...list[k],
            active: false,
            deactivatedAt: referenceMonth,
            deactivationReason: `Registro duplicado unificado com loja principal (${updatedStore.id})`
          };
        }
      }
      continue;
    }

    // 2. Procura loja inativa/ausente DESTA MESMA UTILIDADE com mesmo LUC + mesma identidade
    const existingInactiveIndex = list.findIndex(s =>
      wasPreviouslyInThisUtility(s) &&
      !processedStoreIds.has(s.id) &&
      normalizeLuc(s.luc) === p.normLuc &&
      isSameStoreIdentity(s, p.normContrato, p.normName)
    );

    // Verifica se existe alguma loja ativa NESTA MESMA UTILIDADE no mesmo LUC que não está no lote
    const displacedActiveIndex = findDisplacedActiveIndexForUtility(p.normLuc);

    if (existingInactiveIndex > -1) {
      const prevInactive = list[existingInactiveIndex];
      const displacedStore = displacedActiveIndex > -1 ? list[displacedActiveIndex] : null;
      const explicitPrev = getExplicitUtilityHidden(prevInactive);
      const shouldInheritFromMemory = shouldInheritHiddenFromTechPure(type, p.cleanLuc, p.cleanContrato, list, hiddenRegistry);

      const inheritedHiddenInThisUtil =
        explicitPrev === false && !shouldInheritFromMemory
          ? false
          : (isStoreHiddenFromTech(prevInactive, type) ||
             (displacedStore ? isStoreHiddenFromTech(displacedStore, type) : false) ||
             shouldInheritFromMemory);
      let reactivatedStore: Store = {
        ...prevInactive,
        luc: p.cleanLuc,
        active: true,
        name: usesOtherUtil(prevInactive) ? prevInactive.name : (p.cleanName || prevInactive.name),
        contrato: usesOtherUtil(prevInactive) ? (prevInactive.contrato || p.cleanContrato) : (p.cleanContrato || prevInactive.contrato),
        deactivatedAt: undefined,
        deactivationReason: undefined,
        routeOrder: prevInactive.routeOrder ?? displacedStore?.routeOrder
      };
      reactivatedStore = setStoreHiddenForUtility(reactivatedStore, inheritedHiddenInThisUtil, type);
      if (prevInactive.hiddenFromTech && !usesOtherUtil(prevInactive) && inheritedHiddenInThisUtil) {
        reactivatedStore.hiddenFromTech = true;
      }
      // Habilita APENAS a utilidade que está sendo importada (independência entre Água, Gás e Luz)
      if (type === 'luz') reactivatedStore.usesLuz = true;
      if (type === 'agua') reactivatedStore.usesAgua = true;
      if (type === 'gas') reactivatedStore.usesGas = true;

      list[existingInactiveIndex] = reactivatedStore;
      processedStoreIds.add(reactivatedStore.id);
      monthStoreIds.push(reactivatedStore.id);
      preview.willBeHiddenFromTech![p.idx] = isStoreHiddenFromTech(reactivatedStore, type);

      if (displacedStore && displacedActiveIndex > -1) {
        // Só inativa globalmente se a loja antiga NÃO participar de outras utilidades e não estiver em mês futuro
        if (!usesOtherUtil(displacedStore) && !isPresentInFutureMonthOfType(displacedStore.id)) {
          list[displacedActiveIndex] = {
            ...displacedStore,
            active: false,
            deactivatedAt: referenceMonth,
            deactivationReason: `Substituída em ${type.toUpperCase()} por ${p.cleanName} (Contrato ${p.cleanContrato || 'S/N'})`
          };
        }
        result.replacements.push({
          luc: p.cleanLuc,
          oldName: displacedStore.name,
          oldContrato: displacedStore.contrato,
          newName: p.cleanName,
          newContrato: p.cleanContrato
        });
        preview.replacements.push({
          luc: p.cleanLuc,
          oldStore: displacedStore,
          newName: p.cleanName,
          newContrato: p.cleanContrato,
          reactivatedStore
        });
        preview.rowActions[p.idx] = 'replacement';
      } else {
        result.maintainedCount++;
        result.reactivatedCount = (result.reactivatedCount || 0) + 1;
        preview.reactivated.push({ row: rowPayload, existingStore: reactivatedStore });
        preview.rowActions[p.idx] = 'reactivated';
      }
      continue;
    }

    // 3. Não existia nesta utilidade -> Substituição nesta utilidade OU Nova loja nesta utilidade
    if (displacedActiveIndex > -1) {
      const existingStore = list[displacedActiveIndex];
      // Independência estrita: se a loja antiga ainda participa de outras utilidades (Luz/Água/Gás),
      // ela NÃO é inativada globalmente — apenas sai da lista mensal desta utilidade!
      if (!usesOtherUtil(existingStore) && !isPresentInFutureMonthOfType(existingStore.id)) {
        list[displacedActiveIndex] = {
          ...existingStore,
          active: false,
          deactivatedAt: referenceMonth,
          deactivationReason: `Substituída em ${type.toUpperCase()} por ${p.cleanName} (Contrato ${p.cleanContrato || 'S/N'})`
        };
      }

      const wasOldHiddenInThisUtil =
        isStoreHiddenFromTech(existingStore, type) ||
        shouldInheritHiddenFromTechPure(type, p.cleanLuc, p.cleanContrato, list, hiddenRegistry);
      // Nova loja nasce habilitada APENAS na utilidade atual (não contamina Luz/Água/Gás)
      let newStore: Store = {
        id: generateUUID(),
        luc: p.cleanLuc,
        contrato: p.cleanContrato,
        name: p.cleanName,
        routeOrder: existingStore.routeOrder,
        active: true,
        usesLuz: type === 'luz',
        usesAgua: type === 'agua',
        usesGas: type === 'gas',
        _offlineCreated: true as any
      };
      newStore = setStoreHiddenForUtility(newStore, wasOldHiddenInThisUtil, type);
      list.push(newStore);
      processedStoreIds.add(newStore.id);
      monthStoreIds.push(newStore.id);
      preview.willBeHiddenFromTech![p.idx] = isStoreHiddenFromTech(newStore, type);

      result.replacements.push({
        luc: p.cleanLuc,
        oldName: existingStore.name,
        oldContrato: existingStore.contrato,
        newName: p.cleanName,
        newContrato: p.cleanContrato
      });
      preview.replacements.push({
        luc: p.cleanLuc,
        oldStore: existingStore,
        newName: p.cleanName,
        newContrato: p.cleanContrato
      });
      preview.rowActions[p.idx] = 'replacement';
    } else {
      // Nova loja para esta utilidade! Se já houver registro idêntico ativo em outra utilidade,
      // habilita a flag desta utilidade sem duplicar o ID no relatório, mas contabiliza 100% como NOVA nesta utilidade.
      const crossUtilityIdx = list.findIndex(s =>
        s.active !== false &&
        !isActiveInThisUtility(s) &&
        !processedStoreIds.has(s.id) &&
        normalizeLuc(s.luc) === p.normLuc &&
        isSameStoreIdentity(s, p.normContrato, p.normName)
      );

      const inheritHidden = shouldInheritHiddenFromTechPure(type, p.cleanLuc, p.cleanContrato, list, hiddenRegistry);

      if (crossUtilityIdx > -1) {
        const crossStore = list[crossUtilityIdx];
        let linkedStore: Store = { ...crossStore };
        if (!linkedStore.contrato && p.cleanContrato) linkedStore.contrato = p.cleanContrato;
        if (type === 'luz') linkedStore.usesLuz = true;
        if (type === 'agua') linkedStore.usesAgua = true;
        if (type === 'gas') linkedStore.usesGas = true;
        linkedStore = setStoreHiddenForUtility(linkedStore, inheritHidden, type);

        list[crossUtilityIdx] = linkedStore;
        processedStoreIds.add(linkedStore.id);
        monthStoreIds.push(linkedStore.id);
      } else {
        let newStore: Store = {
          id: generateUUID(),
          luc: p.cleanLuc,
          contrato: p.cleanContrato,
          name: p.cleanName,
          active: true,
          usesLuz: type === 'luz',
          usesAgua: type === 'agua',
          usesGas: type === 'gas',
          _offlineCreated: true as any
        };
        newStore = setStoreHiddenForUtility(newStore, inheritHidden, type);
        if (inheritHidden) {
          // Preserva compatibilidade com leitores legados quando exclusiva desta utilidade
          if (list.some(s => usesThisUtil(s) && normalizeLuc(s.luc) === p.normLuc && s.hiddenFromTech === true)) {
            newStore.hiddenFromTech = true;
          }
        }
        list.push(newStore);
        processedStoreIds.add(newStore.id);
        monthStoreIds.push(newStore.id);
      }

      result.newCount++;
      preview.brandNew.push(rowPayload);
      preview.rowActions[p.idx] = 'new';
      preview.willBeHiddenFromTech![p.idx] = inheritHidden;
    }
  }

  // 4. Lojas ausentes na planilha deste mês (isoladas estritamente na utilidade `type` e protegendo meses futuros)
  if (inactivateMissing) {
    list = list.map(store => {
      if (isActiveInThisUtility(store) && !processedStoreIds.has(store.id)) {
        const otherActive = usesOtherUtil(store);

        result.inactivatedMissing.push({
          luc: store.luc,
          name: store.name,
          contrato: store.contrato
        });

        const isPresentInFutureMonth = isPresentInFutureMonthOfType(store.id);
        const willInactivateGlobally = !otherActive && !isPresentInFutureMonth;
        preview.missingStores.push({
          store,
          willInactivateGlobally,
          protectedByFutureMonth: isPresentInFutureMonth
        });

        if (!willInactivateGlobally) {
          return store;
        }

        return {
          ...store,
          active: false,
          deactivatedAt: referenceMonth,
          deactivationReason: `Não constava na planilha mensal de ${type.toUpperCase()} (${referenceMonth})`
        };
      }
      return store;
    });
  }

  return {
    nextList: list,
    monthStoreIds,
    result,
    preview
  };
}
