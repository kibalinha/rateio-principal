import {
  BillData,
  CostItem,
  Store,
  StoreReading,
  UtilityType
} from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { normalizeLuc } from './store.service';
import { parsePtBrNumber, roundCurrency } from './apportionment-engine.service';
import { createDefaultCostItems, createDefaultReading, isBillRowCompleted } from './bill-table.helpers';

export interface UtilityStatCount {
  total: number;
  completed: number;
}

export interface UtilityStatsSummary {
  luz: UtilityStatCount;
  agua: UtilityStatCount;
  gas: UtilityStatCount;
}

export interface FieldReadingStats {
  total: number;
  read: number;
  pending: number;
  alerts: number;
  progress: number;
}

export interface BillDistributionTotals {
  physicalConsumption: number;
  physicalCost: number;
  distributedConsumption: number;
  distributedCost: number;
  excludedSapCost: number;
  excludedSapCount: number;
}

export function getUtilityUnit(type: UtilityType): string {
  switch (type) {
    case 'luz':
      return 'kWh';
    case 'agua':
    case 'gas':
      return 'm³';
  }
}

export function getUtilityLabel(type: UtilityType): string {
  switch (type) {
    case 'luz':
      return 'Luz';
    case 'agua':
      return 'Água';
    case 'gas':
      return 'Gás';
  }
}

export function shiftYearMonth(currentMonth: string, deltaMonths: number): string {
  const [year, month] = currentMonth.split('-').map(Number);
  const d = new Date(year, month - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function countUtilityReadings(
  stores: Store[],
  activeMap: Map<string, StoreReading> | null,
  savedReadings: Record<string, StoreReading | number>
): UtilityStatCount {
  const completed = stores.filter(s => {
    const r = activeMap ? activeMap.get(s.id) : savedReadings[s.id];
    if (typeof r === 'number') return r > 0;
    return Boolean(
      r &&
        (Number(r.reading) > 0 ||
          (r.virtual !== undefined && r.virtual !== null) ||
          r.isJustified)
    );
  }).length;
  return { total: stores.length, completed };
}

export function resolveActiveStoresForBill(params: {
  type: UtilityType;
  month: string;
  monthStores: Store[];
  allStores: Store[];
  monthlyLists: Record<string, string[]>;
  readingsMap: Map<string, StoreReading> | undefined;
}): Store[] {
  const { type, month, monthStores, allStores, monthlyLists, readingsMap } = params;
  const listKey = `${type}_${month}`;

  if (listKey in monthlyLists && (!monthlyLists[listKey] || monthlyLists[listKey].length === 0)) {
    return [];
  }

  const result = [...monthStores];

  if (readingsMap && readingsMap.size > 0) {
    const allStoresMap = new Map(allStores.map(s => [s.id, s]));
    const monthStoreIds = new Set(result.map(s => s.id));
    const monthStoreLucs = new Set(result.map(s => normalizeLuc(s.luc)).filter(Boolean));

    for (const [storeId, r] of readingsMap.entries()) {
      if (monthStoreIds.has(storeId)) continue;
      const s = allStoresMap.get(storeId);
      const normLuc = s ? normalizeLuc(s.luc) : '';
      if (!s || (normLuc && monthStoreLucs.has(normLuc))) continue;

      const usesUtil = type === 'luz' ? s.usesLuz : type === 'agua' ? s.usesAgua : s.usesGas;
      const isReadOrJustified =
        typeof r === 'object' && r !== null
          ? Number(r.reading) > 0 ||
            Number(r.calculatedConsumption) > 0 ||
            (r.cost !== undefined && Number(r.cost) > 0) ||
            !!r.isJustified
          : typeof r === 'number' && r > 0;

      if (usesUtil && isReadOrJustified) {
        result.push(s);
        monthStoreIds.add(s.id);
        if (normLuc) monthStoreLucs.add(normLuc);
      }
    }
  }

  return result;
}

export function resolveStoresForImportModal(params: {
  type: UtilityType;
  month: string;
  activeStores: Store[];
  allStores: Store[];
  monthlyLists: Record<string, string[]>;
  getStoresForMonth: (type: UtilityType, month: string, includeHidden: boolean) => Store[];
}): Store[] {
  const { type, month, activeStores, allStores, monthlyLists, getStoresForMonth } = params;
  if (activeStores.length > 0) {
    return activeStores;
  }

  const prefix = `${type}_`;
  const priorEntries = Object.entries(monthlyLists)
    .filter(([k, ids]) => k.startsWith(prefix) && Array.isArray(ids) && ids.length > 0)
    .map(([k]) => k.substring(prefix.length))
    .filter(m => /^\d{4}-\d{2}$/.test(m) && m < month)
    .sort()
    .reverse();

  if (priorEntries.length > 0) {
    const priorStores = getStoresForMonth(type, priorEntries[0], false);
    if (priorStores && priorStores.length > 0) {
      return priorStores;
    }
  }

  if (Object.keys(monthlyLists).some(k => k.startsWith(prefix))) {
    return [];
  }

  const allActive = allStores.filter(s => {
    const usesUtil = type === 'luz' ? s.usesLuz : type === 'agua' ? s.usesAgua : s.usesGas;
    return usesUtil && s.active !== false;
  });
  if (allActive.length > 0) {
    return allActive;
  }

  return allStores.filter(s => (type === 'luz' ? s.usesLuz : type === 'agua' ? s.usesAgua : s.usesGas));
}

export function shouldIgnoreOrphanedBill(params: {
  rawExistingData: BillData | null | undefined;
  type: UtilityType;
  month: string;
  monthlyLists: Record<string, string[]>;
  hasMonthlyList: boolean;
  currentStores: Store[];
}): boolean {
  const { rawExistingData, type, month, monthlyLists, hasMonthlyList, currentStores } = params;
  if (!rawExistingData) return false;
  const hasAnyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(`${type}_`));
  if (!hasAnyListsForType || hasMonthlyList) return false;

  const readingKeys = Object.keys(rawExistingData.readings || {});
  const currentStoreIds = new Set(currentStores.map(s => s.id));
  const isPureOrphanedBill = readingKeys.length > 0 && readingKeys.every(id => !currentStoreIds.has(id));
  const listKey = `${type}_${month}`;
  const isExplicitlyCleared = listKey in monthlyLists && (!monthlyLists[listKey] || monthlyLists[listKey].length === 0);

  return isPureOrphanedBill || isExplicitlyCleared;
}

export function normalizeLoadedCostItems(rawCostItems: unknown): CostItem[] {
  if (!Array.isArray(rawCostItems)) return [];
  return rawCostItems.map((item: CostItem) => ({
    ...item,
    value: parsePtBrNumber(item?.value)
  }));
}

export function normalizeLoadedBillReadings(
  rawReadings: Record<string, StoreReading | number> | undefined
): Map<string, StoreReading> {
  const map = new Map<string, StoreReading>();
  if (!rawReadings) return map;

  Object.entries(rawReadings).forEach(([k, v]) => {
    if (typeof v === 'number') {
      map.set(k, { reading: v, constant: 1, virtual: undefined, adjustment: 1, calculatedConsumption: 0 });
    } else {
      const readingObj = { ...(v as StoreReading) };
      if (readingObj.virtual === 0 && readingObj.calculatedConsumption && readingObj.calculatedConsumption > 0) {
        readingObj.virtual = undefined;
      }
      map.set(k, readingObj);
    }
  });

  return map;
}

export function buildReadingsToSave(params: {
  readingsMap: Map<string, StoreReading>;
  tableData: BillTableRow[];
  existingStoreIds: Set<string>;
}): Record<string, StoreReading> {
  const { readingsMap, tableData, existingStoreIds } = params;
  const readingsToSave: Record<string, StoreReading> = {};

  readingsMap.forEach((val, storeId) => {
    if (existingStoreIds.has(storeId)) {
      readingsToSave[storeId] = { ...val };
    }
  });

  tableData.forEach(row => {
    const original = readingsMap.get(row.storeId) || createDefaultReading();
    readingsToSave[row.storeId] = {
      ...original,
      constant: row.constant,
      luc: row.luc,
      contrato: row.contrato,
      storeName: row.storeName,
      rawConsumption: row.rawConsumption,
      gasFactor: row.gasFactor,
      calculatedConsumption: row.consumption,
      cost: row.cost
    };
  });

  return readingsToSave;
}

export function seedPreviousMonthBaselineReadings(params: {
  type: UtilityType;
  existingPrevBill: BillData | null | undefined;
  prevBaselineToSeed: Array<{ storeId: string; prevReading: number }>;
  storesById: Map<string, Store>;
}): { prevBillToSave: BillData; seededBaselineCount: number } {
  const { type, existingPrevBill, prevBaselineToSeed, storesById } = params;
  const prevReadingsObj: Record<string, StoreReading | number> = existingPrevBill?.readings
    ? { ...existingPrevBill.readings }
    : {};

  let seededBaselineCount = 0;
  for (const seed of prevBaselineToSeed) {
    const existingEntry = prevReadingsObj[seed.storeId];
    const existingVal =
      typeof existingEntry === 'number'
        ? existingEntry
        : existingEntry && typeof existingEntry === 'object'
          ? Number(existingEntry.reading || 0)
          : 0;

    if (existingVal <= 0) {
      const st = storesById.get(seed.storeId);
      prevReadingsObj[seed.storeId] = {
        reading: seed.prevReading,
        constant: 1,
        adjustment: 1,
        calculatedConsumption: 0,
        luc: st?.luc,
        contrato: st?.contrato,
        storeName: st?.name
      };
      seededBaselineCount++;
    }
  }

  const prevBillToSave: BillData = existingPrevBill
    ? {
        ...existingPrevBill,
        readings: prevReadingsObj,
        lastUpdated: new Date().toISOString()
      }
    : {
        costItems: createDefaultCostItems(type),
        consumptionInput: type === 'luz' ? { bss1: 0, bss2: 0, bss3: 0, bss4: 0 } : 0,
        acInput: 0,
        readings: prevReadingsObj,
        lastUpdated: new Date().toISOString(),
        gasAutoDistribute: type === 'gas' ? true : undefined
      };

  return { prevBillToSave, seededBaselineCount };
}

export function computeFieldReadingStats(rows: BillTableRow[]): FieldReadingStats {
  const total = rows.length;
  const read = rows.filter(r => isBillRowCompleted(r)).length;
  const pending = total - read;
  const alerts = rows.filter(r => r.validationAlert?.hasAlert && !r.anomalyConfirmed && r.isRead).length;
  const progress = total > 0 ? Math.round((read / total) * 100) : 0;
  return { total, read, pending, alerts, progress };
}

export function computeBillDistributionTotals(rows: BillTableRow[]): BillDistributionTotals {
  let physicalConsumption = 0;
  let physicalCost = 0;
  let distributedConsumption = 0;
  let distributedCost = 0;
  let excludedSapCost = 0;
  let excludedSapCount = 0;

  for (const item of rows) {
    const safeCons = Number.isFinite(item.consumption) ? item.consumption : 0;
    const rawOrig = item.originalCost !== undefined ? item.originalCost : item.cost;
    const origCost = Number.isFinite(rawOrig) ? rawOrig : 0;
    const safeCost = Number.isFinite(item.cost) ? item.cost : 0;

    physicalConsumption += safeCons;
    physicalCost += origCost;

    if (item.excludedFromBill) {
      excludedSapCost += origCost;
      excludedSapCount += 1;
    } else {
      distributedConsumption += safeCons;
      distributedCost += safeCost;
    }
  }

  return {
    physicalConsumption,
    physicalCost: roundCurrency(physicalCost),
    distributedConsumption,
    distributedCost: roundCurrency(distributedCost),
    excludedSapCost: roundCurrency(excludedSapCost),
    excludedSapCount
  };
}
