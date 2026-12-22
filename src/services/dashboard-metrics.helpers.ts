import { Store, UtilityType } from '../models';
import { normalizeLuc, normalizeContract, normalizeStoreName } from './store.service';
import {
  calculateAirConditioningCost,
  calculateCommonArea,
  calculateUnitPrice,
  parsePtBrNumber,
  roundCurrency
} from './apportionment-engine.service';

export const DASHBOARD_MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export interface DashboardAnnualMonthDatum {
  monthIndex: number;
  label: string;
  cost: number;
  consumption: number;
  hasData: boolean;
}

export interface DashboardAnnualMetrics {
  totalCost: number;
  totalConsumption: number;
  avgCost: number;
  avgConsumption: number;
  peakMonth: string;
  peakCost: number;
}

export interface DashboardMonthlyMetrics {
  totalBill: number;
  totalConsumption: number;
  unitPrice: number;
  tenantsCost: number;
  commonAreaCost: number;
  commonAreaPct: number;
  acCost: number;
  isOverMetered: boolean;
  overMeteringConsumption: number;
  overMeteringCost: number;
  excludedSapCount: number;
  excludedSapCost: number;
}

export interface DashboardMonthlyTopStore {
  name: string;
  consumption: number;
  cost: number;
}

export interface DashboardAnnualTopStore {
  name: string;
  totalCost: number;
}

export function detectAvailableYears(allData: Record<string, any>, currentYear: number): number[] {
  const years = new Set<number>();
  years.add(currentYear);

  Object.keys(allData).forEach(key => {
    const parts = key.split('_');
    if (parts.length === 2) {
      const year = parseInt(parts[1].split('-')[0], 10);
      if (!isNaN(year)) {
        years.add(year);
      }
    }
  });

  return Array.from(years).sort((a, b) => b - a);
}

export function isMonthRegisteredForUtility(
  type: UtilityType,
  monthKey: string,
  monthlyLists: Record<string, string[]>
): boolean {
  const prefix = `${type}_`;
  const hasAnyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(prefix));
  const listKey = `${type}_${monthKey}`;
  if (listKey in monthlyLists) {
    return Array.isArray(monthlyLists[listKey]) && monthlyLists[listKey].length > 0;
  }
  return !hasAnyListsForType;
}

function getBillTotalCost(bill: any): number {
  return (bill?.costItems || []).reduce((acc: number, item: any) => acc + parsePtBrNumber(item?.value), 0);
}

function getBillTotalConsumption(type: UtilityType, bill: any): number {
  if (type === 'luz') {
    const c = bill?.consumptionInput || {};
    return (
      parsePtBrNumber(c.bss1) +
      parsePtBrNumber(c.bss2) +
      parsePtBrNumber(c.bss3) +
      parsePtBrNumber(c.bss4)
    );
  }
  return parsePtBrNumber(bill?.consumptionInput);
}

function findStoreReadingInBill(
  store: Store,
  readings: Record<string, any>,
  storesPool: Store[],
  hasAnyListsForType: boolean
): any {
  let r: any = readings[store.id];
  if (!r && !hasAnyListsForType) {
    const nLuc = normalizeLuc(store.luc);
    const nContr = normalizeContract(store.contrato);
    const nName = normalizeStoreName(store.name);

    for (const [rid, readVal] of Object.entries(readings)) {
      const rObj = readVal as any;
      if (rObj && typeof rObj === 'object') {
        if (nLuc && normalizeLuc(rObj.luc) === nLuc) { r = rObj; break; }
        if (nContr && normalizeContract(rObj.contrato) === nContr) { r = rObj; break; }
        if (nName && normalizeStoreName(rObj.storeName) === nName) { r = rObj; break; }
      }
      const matchStore = storesPool.find(s => s.id === rid);
      if (matchStore) {
        if (nLuc && normalizeLuc(matchStore.luc) === nLuc) { r = readVal; break; }
        if (nContr && normalizeContract(matchStore.contrato) === nContr) { r = readVal; break; }
        if (nName && normalizeStoreName(matchStore.name) === nName) { r = readVal; break; }
      }
    }
  }
  return r;
}

function extractReadingValues(
  r: any,
  type: UtilityType,
  unitPrice: number
): { cons: number; cost: number } {
  let cons = 0;
  if (r && typeof r === 'object') {
    cons = r.calculatedConsumption ?? r.consumption ?? 0;
  } else if (typeof r === 'number') {
    cons = r;
  }

  let cost = 0;
  if (r && typeof r === 'object' && r.cost !== undefined && r.cost !== null && !isNaN(Number(r.cost))) {
    cost = Number(r.cost);
  } else {
    const extraGas = type === 'gas' && r && typeof r === 'object'
      ? (Number(r.fluxoCost) || 0) + (Number(r.adjustmentAdd) || 0)
      : 0;
    cost = (cons * unitPrice) + extraGas;
  }

  return { cons, cost };
}

export function filterStoresByUtility(allStores: Store[], type: UtilityType): Store[] {
  return allStores.filter(s => {
    if (type === 'luz') return s.usesLuz;
    if (type === 'agua') return s.usesAgua;
    if (type === 'gas') return s.usesGas;
    return false;
  });
}

export function buildAnnualDashboardData(
  year: number,
  type: UtilityType,
  allData: Record<string, any>,
  monthlyLists: Record<string, string[]>,
  monthsList: string[] = DASHBOARD_MONTHS
): DashboardAnnualMonthDatum[] {
  return Array.from({ length: 12 }, (_, i) => {
    const monthStr = (i + 1).toString().padStart(2, '0');
    const monthKey = `${year}-${monthStr}`;
    const bill = allData[`${type}_${monthKey}`];

    if (!bill || !isMonthRegisteredForUtility(type, monthKey, monthlyLists)) {
      return { monthIndex: i, label: monthsList[i], cost: 0, consumption: 0, hasData: false };
    }

    const totalCost = getBillTotalCost(bill);
    const consumption = getBillTotalConsumption(type, bill);

    return {
      monthIndex: i,
      label: monthsList[i],
      cost: totalCost,
      consumption,
      hasData: totalCost > 0 || consumption > 0
    };
  });
}

export function computeAnnualDashboardMetrics(data: DashboardAnnualMonthDatum[]): DashboardAnnualMetrics {
  const totalCost = data.reduce((acc, m) => acc + m.cost, 0);
  const totalConsumption = data.reduce((acc, m) => acc + m.consumption, 0);
  const monthsWithData = data.filter(m => m.hasData).length || 1;
  const peak = data.reduce(
    (prev, current) => (prev.cost > current.cost ? prev : current),
    { label: '-', cost: 0 }
  );

  return {
    totalCost,
    totalConsumption,
    avgCost: totalCost / monthsWithData,
    avgConsumption: totalConsumption / monthsWithData,
    peakMonth: peak.label,
    peakCost: peak.cost
  };
}

export function computeMonthlyDashboardMetrics(params: {
  type: UtilityType;
  monthKey: string;
  bill: any;
  monthlyLists: Record<string, string[]>;
}): DashboardMonthlyMetrics {
  const { type, monthKey, bill, monthlyLists } = params;

  if (!bill || !isMonthRegisteredForUtility(type, monthKey, monthlyLists)) {
    return {
      totalBill: 0,
      totalConsumption: 0,
      unitPrice: 0,
      tenantsCost: 0,
      commonAreaCost: 0,
      commonAreaPct: 0,
      acCost: 0,
      isOverMetered: false,
      overMeteringConsumption: 0,
      overMeteringCost: 0,
      excludedSapCount: 0,
      excludedSapCost: 0
    };
  }

  const totalBill = roundCurrency(getBillTotalCost(bill));
  const totalConsumption = getBillTotalConsumption(type, bill);
  const unitPrice = calculateUnitPrice(totalBill, totalConsumption);
  const acConsumption = type === 'gas' ? 0 : parsePtBrNumber(bill.acInput);
  const acCost = roundCurrency(calculateAirConditioningCost(acConsumption, unitPrice));

  let tenantsConsumption = 0;
  let tenantsCost = 0;
  let excludedSapCount = 0;
  let excludedSapCost = 0;

  if (bill.readings) {
    const hasAnyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(`${type}_`));
    const allowedIds = hasAnyListsForType ? new Set(monthlyLists[`${type}_${monthKey}`] || []) : null;

    Object.entries(bill.readings).forEach(([storeId, r]: [string, any]) => {
      if (allowedIds !== null && !allowedIds.has(storeId)) return;

      let cons = 0;
      if (typeof r === 'number') {
        cons = Number(r) || 0;
      } else if (r && typeof r === 'object') {
        if (r.calculatedConsumption !== undefined) {
          cons = Number(r.calculatedConsumption) || 0;
        } else if (r.consumption !== undefined) {
          cons = Number(r.consumption) || 0;
        }
      }

      const extraGas = type === 'gas' && r && typeof r === 'object'
        ? (Number(r.fluxoCost) || 0) + (Number(r.adjustmentAdd) || 0)
        : 0;

      if (r && typeof r === 'object' && r.excludedFromBill) {
        excludedSapCount += 1;
        const rawOrig = r.originalCost !== undefined && r.originalCost !== null && !isNaN(Number(r.originalCost))
          ? Number(r.originalCost)
          : (cons * unitPrice) + extraGas;
        excludedSapCost += rawOrig;
        return;
      }

      tenantsConsumption += cons;
      if (r && typeof r === 'object' && r.cost !== undefined && r.cost !== null && !isNaN(Number(r.cost))) {
        tenantsCost += Number(r.cost);
      } else {
        tenantsCost += (cons * unitPrice) + extraGas;
      }
    });
  }

  tenantsCost = roundCurrency(tenantsCost);
  excludedSapCost = roundCurrency(excludedSapCost);

  const hasExcludedGasTransfer =
    excludedSapCount > 0 && (excludedSapCost > 0 || tenantsConsumption > 0);
  const isGasProportional = type === 'gas' && bill.gasAutoDistribute !== false && !hasExcludedGasTransfer;

  const commonArea = calculateCommonArea(
    totalConsumption,
    totalBill,
    tenantsConsumption,
    tenantsCost,
    acConsumption,
    acCost,
    isGasProportional
  );

  return {
    totalBill,
    totalConsumption,
    unitPrice,
    tenantsCost,
    commonAreaCost: commonArea.cost,
    commonAreaPct: commonArea.costPct,
    acCost,
    isOverMetered: Boolean(commonArea.isOverMetered),
    overMeteringConsumption: commonArea.overMeteringConsumption || 0,
    overMeteringCost: commonArea.overMeteringCost || 0,
    excludedSapCount,
    excludedSapCost
  };
}

export function computeMonthlyTopStores(params: {
  type: UtilityType;
  monthKey: string;
  bill: any;
  monthlyMetrics: DashboardMonthlyMetrics;
  monthlyLists: Record<string, string[]>;
  stores: Store[];
}): DashboardMonthlyTopStore[] {
  const { type, monthKey, bill, monthlyMetrics, monthlyLists, stores } = params;

  if (monthlyMetrics.totalBill === 0 && monthlyMetrics.tenantsCost === 0) return [];
  if (!isMonthRegisteredForUtility(type, monthKey, monthlyLists)) return [];
  if (!bill || !bill.readings) return [];

  const hasAnyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(`${type}_`));

  return stores
    .map(store => {
      const r = findStoreReadingInBill(store, bill.readings, stores, hasAnyListsForType);
      if (r === undefined) return null;
      if (r && typeof r === 'object' && r.excludedFromBill) return null;

      const { cons, cost } = extractReadingValues(r, type, monthlyMetrics.unitPrice);
      return { name: store.name, consumption: cons, cost };
    })
    .filter((s): s is DashboardMonthlyTopStore => s !== null && s.cost > 0)
    .sort((a, b) => b.cost - a.cost);
}

export function computeAnnualTopStores(params: {
  year: number;
  type: UtilityType;
  allData: Record<string, any>;
  monthlyLists: Record<string, string[]>;
  relevantStores: Store[];
  getStoresForMonth: (monthKey: string) => Store[];
}): DashboardAnnualTopStore[] {
  const { year, type, allData, monthlyLists, relevantStores, getStoresForMonth } = params;
  const hasAnyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(`${type}_`));
  const storeMap = new Map<string, number>();

  relevantStores.forEach(s => storeMap.set(s.name, 0));

  for (let i = 1; i <= 12; i++) {
    const monthKey = `${year}-${i.toString().padStart(2, '0')}`;
    if (!isMonthRegisteredForUtility(type, monthKey, monthlyLists)) continue;

    const bill = allData[`${type}_${monthKey}`];
    if (!bill || !bill.readings) continue;

    const totalBill = getBillTotalCost(bill);
    const totalCons = getBillTotalConsumption(type, bill);
    const price = calculateUnitPrice(totalBill, totalCons);

    const storesForMonth = hasAnyListsForType ? getStoresForMonth(monthKey) : relevantStores;

    storesForMonth.forEach(s => {
      const r = findStoreReadingInBill(s, bill.readings, storesForMonth, hasAnyListsForType);
      if (r === undefined) return;
      if (r && typeof r === 'object' && r.excludedFromBill) return;

      const { cost } = extractReadingValues(r, type, price);
      storeMap.set(s.name, (storeMap.get(s.name) || 0) + cost);
    });
  }

  return Array.from(storeMap.entries())
    .map(([name, totalCost]) => ({ name, totalCost }))
    .filter(s => s.totalCost > 0)
    .sort((a, b) => b.totalCost - a.totalCost)
    .slice(0, 10);
}

export function formatCompactBrlTick(value: number): string {
  const val = Number(value) || 0;
  return val >= 1000
    ? `R$${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k`
    : `R$${val.toFixed(0)}`;
}

export function formatCompactBarValue(cost: number): string {
  if (cost <= 0) return '';
  return cost >= 1000 ? `${(cost / 1000).toFixed(1)}k` : `${cost.toFixed(0)}`;
}

export function formatPieCenterTotal(totalBill: number): string {
  return totalBill >= 1000
    ? `R$ ${(totalBill / 1000).toFixed(1)}k`
    : `R$ ${totalBill.toFixed(0)}`;
}
