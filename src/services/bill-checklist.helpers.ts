import { UtilityType } from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import {
  computeReconciliationBalance,
  roundCurrency
} from './apportionment-engine.service';
import { AnomalyType } from './bill-audit.helpers';

export interface GasDistributionStats {
  concessionaria: number;
  rawTotal: number;
  distributedTotal: number;
  diffM3: number;
  diffPct: number;
  factor: number;
  isEnabled: boolean;
  isBalanced: boolean;
  totalBill: number;
  totalDistributedCost: number;
  costDiff: number;
}

export interface PrevMonthAuditSummary {
  totalCount: number;
  pendingCount: number;
  completedCount: number;
  pendingStores: BillTableRow[];
  completedStores: BillTableRow[];
  frequentZeroPending: BillTableRow[];
  isAllDone: boolean;
  hasPreviousData: boolean;
}

export interface ClosingChecklistSummary {
  readings: {
    passed: boolean;
    totalStores: number;
    readStores: number;
    pendingStores: number;
    pendingList: Array<{ id: string; luc: string; name: string; routeOrder?: number }>;
  };
  continuity: {
    passed: boolean;
    totalCount: number;
    completedCount: number;
    pendingCount: number;
    hasPreviousData: boolean;
    pendingStores: BillTableRow[];
    frequentZeroPending: BillTableRow[];
  };
  anomalies: {
    passed: boolean;
    uninspectedCount: number;
    uninspectedList: Array<{
      id: string;
      luc: string;
      name: string;
      type: AnomalyType;
      badge: string;
      currentReading: number;
      prevReading: number;
      consumption: number;
      avgConsumption: number;
    }>;
  };
  reconciliation: {
    passed: boolean;
    billAmount: number;
    totalReconciled: number;
    diffFinancial: number;
    diffAmount: number;
    diffCents: number;
    needsAdjustmentLine: boolean;
    suggestedAdminAdjustment: number;
    isGasAuto: boolean;
    gasConcessionaria: number;
    totalRawGas: number;
    gasDiff: number;
  };
  evidence: {
    passed: boolean;
    required: boolean;
    thresholdPct: number;
    missingCount: number;
    missingList: Array<{ id: string; luc: string; name: string; variation: number; costDiff: number }>;
  };
  lock: {
    passed: boolean;
    lockedAt: string | null;
    lockedBy: string | null;
  };
  canFreeze: boolean;
  allPassed: boolean;
}

export function isBillRowCompleted(item: Pick<BillTableRow, 'isRead' | 'isJustified' | 'virtual'>): boolean {
  return item.isRead || item.isJustified || item.virtual !== undefined;
}

export const DEFAULT_HIGH_VARIATION_THRESHOLD_PCT = 30;

export interface HighVariationOptions {
  /** Limite percentual (padrão: 30 -> fora de -30%..+30%) */
  thresholdPct?: number;
  /** Piso mínimo de impacto financeiro em R$ (|cost - prevCost| >= minCostImpact). Padrão: 0 */
  minCostImpact?: number;
  /** Custo atual da loja em R$ (usado quando minCostImpact > 0) */
  cost?: number;
  /** Custo do mês anterior em R$ (usado quando minCostImpact > 0) */
  prevCost?: number;
}

export function isHighVariation(variation: number, options?: HighVariationOptions): boolean {
  const threshold = options?.thresholdPct ?? DEFAULT_HIGH_VARIATION_THRESHOLD_PCT;
  if (!Number.isFinite(variation)) return false;
  if (variation <= threshold && variation >= -threshold) return false;

  const minCostImpact = options?.minCostImpact ?? 0;
  if (minCostImpact > 0) {
    const cost = Number.isFinite(options?.cost) ? Number(options?.cost) : 0;
    const prevCost = Number.isFinite(options?.prevCost) ? Number(options?.prevCost) : 0;
    return Math.abs(cost - prevCost) >= minCostImpact;
  }

  return true;
}

export function isBillRowUnjustified(
  item: Pick<BillTableRow, 'isJustified' | 'note' | 'anomalyConfirmed'>
): boolean {
  return !item.isJustified && !item.anomalyConfirmed && !(item.note && item.note.trim().length > 0);
}

export function isBillRowHighVariation(
  item: Pick<BillTableRow, 'variation' | 'cost' | 'prevCost'>,
  options?: { thresholdPct?: number; minCostImpact?: number }
): boolean {
  return isHighVariation(item.variation, {
    thresholdPct: options?.thresholdPct,
    minCostImpact: options?.minCostImpact,
    cost: item.cost,
    prevCost: item.prevCost
  });
}

export function computeGasDistributionStats(params: {
  utilityType: UtilityType;
  gasTotalReading: number;
  gasAutoDistribute: boolean;
  tableData: BillTableRow[];
  totalBillAmount: number;
  totalDistributedCost: number;
}): GasDistributionStats | null {
  if (params.utilityType !== 'gas') return null;

  const concessionaria = Number.isFinite(params.gasTotalReading) ? params.gasTotalReading : 0;
  const rawTotal = params.tableData.reduce(
    (acc, item) => {
      const val = item.rawConsumption !== undefined ? item.rawConsumption : item.consumption;
      return acc + (Number.isFinite(val) ? val : 0);
    },
    0
  );
  const distributedTotal = params.tableData.reduce(
    (acc, item) => acc + (Number.isFinite(item.consumption) ? item.consumption : 0),
    0
  );
  const diffM3 = concessionaria - rawTotal;
  const diffPct = rawTotal > 0 ? ((concessionaria - rawTotal) / rawTotal) * 100 : 0;
  const factor = concessionaria > 0 && rawTotal > 0 ? concessionaria / rawTotal : 1.0;
  const totalBill = Number.isFinite(params.totalBillAmount) ? params.totalBillAmount : 0;
  const distributedCost = Number.isFinite(params.totalDistributedCost) ? params.totalDistributedCost : 0;
  const costDiff = roundCurrency(totalBill - distributedCost);

  return {
    concessionaria,
    rawTotal,
    distributedTotal,
    diffM3,
    diffPct,
    factor,
    isEnabled: params.gasAutoDistribute,
    isBalanced: Math.abs(concessionaria - distributedTotal) < 0.01 && concessionaria > 0,
    totalBill,
    totalDistributedCost: distributedCost,
    costDiff
  };
}

export function computePrevMonthAudit(fieldTableData: BillTableRow[]): PrevMonthAuditSummary {
  const measuredLastMonth = fieldTableData.filter(
    item =>
      (item.prevReading > 0 || item.prevConsumption > 0 || (item.prevCost && item.prevCost > 0)) &&
      !item.excludedFromBill
  );

  const pendingStores = measuredLastMonth.filter(item => !isBillRowCompleted(item));
  const completedStores = measuredLastMonth.filter(item => isBillRowCompleted(item));

  const sortByRoute = (a: BillTableRow, b: BillTableRow) => {
    const orderA = a.routeOrder !== undefined && a.routeOrder !== null ? a.routeOrder : 9999;
    const orderB = b.routeOrder !== undefined && b.routeOrder !== null ? b.routeOrder : 9999;
    if (orderA !== orderB) return orderA - orderB;
    return (a.luc || '').localeCompare(b.luc || '', undefined, { numeric: true });
  };
  pendingStores.sort(sortByRoute);
  completedStores.sort(sortByRoute);

  const frequentZeroPending = pendingStores.filter(item => item.isFrequentZero);
  const totalCount = measuredLastMonth.length;
  const pendingCount = pendingStores.length;
  const completedCount = completedStores.length;
  const isAllDone = totalCount > 0 && pendingCount === 0;

  return {
    totalCount,
    pendingCount,
    completedCount,
    pendingStores,
    completedStores,
    frequentZeroPending,
    isAllDone,
    hasPreviousData: totalCount > 0
  };
}

export function computeClosingChecklist(params: {
  tableData: BillTableRow[];
  prevAudit: PrevMonthAuditSummary;
  totalBillAmount: number;
  totalDistributedCost: number;
  airConditioningCost: number;
  commonAreaCost: number;
  gasTotalReading: number;
  gasAutoDistribute: boolean;
  isLocked: boolean;
  lockedAt: string | null;
  lockedBy: string | null;
  highVariationThresholdPct?: number;
  highVariationMinCostImpact?: number;
  requireEvidenceForHighVariation?: boolean;
}): ClosingChecklistSummary {
  const list = params.tableData;
  const totalStores = list.length;
  const readStores = list.filter(item => isBillRowCompleted(item)).length;
  const pendingStores = totalStores - readStores;
  const isComplete = totalStores > 0 && pendingStores === 0;

  const uninspectedAnomalies = list.filter(
    item => item.validationAlert.hasAlert && !item.anomalyConfirmed && item.isRead
  );
  const hasZeroAnomalies = uninspectedAnomalies.length === 0;

  const prevAudit = params.prevAudit;
  const prevMonthPending = prevAudit.pendingCount;
  const isContinuityComplete = prevAudit.hasPreviousData ? prevMonthPending === 0 : true;

  const billAmount = Number.isFinite(params.totalBillAmount) ? params.totalBillAmount : 0;
  const distributed = Number.isFinite(params.totalDistributedCost) ? params.totalDistributedCost : 0;
  const acCost = Number.isFinite(params.airConditioningCost) ? params.airConditioningCost : 0;
  const commonArea = Number.isFinite(params.commonAreaCost) ? params.commonAreaCost : 0;
  const reconciliationBalance = computeReconciliationBalance({
    totalBill: billAmount,
    tenantsCost: distributed,
    acCost,
    commonAreaCost: commonArea
  });
  const totalReconciled = reconciliationBalance.sumDistributed;
  const diffFinancial = roundCurrency(Math.abs(reconciliationBalance.diffAmount));
  const isReconciled = billAmount > 0 ? diffFinancial <= 0.5 : true;

  const thresholdPct = params.highVariationThresholdPct ?? DEFAULT_HIGH_VARIATION_THRESHOLD_PCT;
  const minCostImpact = params.highVariationMinCostImpact ?? 0;
  const requireEvidence = Boolean(params.requireEvidenceForHighVariation);
  const missingEvidenceRows = list.filter(
    item =>
      isBillRowHighVariation(item, { thresholdPct, minCostImpact }) &&
      !item.hasPhoto &&
      isBillRowUnjustified(item)
  );
  const evidencePassed = requireEvidence ? missingEvidenceRows.length === 0 : true;

  const gasConcessionaria = Number.isFinite(params.gasTotalReading) ? params.gasTotalReading : 0;
  const isGasAuto = params.gasAutoDistribute;
  const totalRawGas = list.reduce((acc, row) => acc + (Number.isFinite(row.rawConsumption) ? row.rawConsumption : 0), 0);
  const gasDiff = Math.abs(gasConcessionaria - totalRawGas);

  const isLocked = params.isLocked;
  const canFreeze = isComplete && hasZeroAnomalies && isContinuityComplete && evidencePassed;
  const allPassed = isComplete && hasZeroAnomalies && isContinuityComplete && isReconciled && isLocked && evidencePassed;

  return {
    readings: {
      passed: isComplete,
      totalStores,
      readStores,
      pendingStores,
      pendingList: list
        .filter(i => !isBillRowCompleted(i))
        .map(i => ({ id: i.storeId, luc: i.luc, name: i.storeName, routeOrder: i.routeOrder }))
    },
    continuity: {
      passed: isContinuityComplete,
      totalCount: prevAudit.totalCount,
      completedCount: prevAudit.completedCount,
      pendingCount: prevMonthPending,
      hasPreviousData: prevAudit.hasPreviousData,
      pendingStores: prevAudit.pendingStores,
      frequentZeroPending: prevAudit.frequentZeroPending
    },
    anomalies: {
      passed: hasZeroAnomalies,
      uninspectedCount: uninspectedAnomalies.length,
      uninspectedList: uninspectedAnomalies.map(i => ({
        id: i.storeId,
        luc: i.luc,
        name: i.storeName,
        type: i.validationAlert.type,
        badge: i.validationAlert.badgeLabel,
        currentReading: i.currentReading,
        prevReading: i.prevReading,
        consumption: i.consumption,
        avgConsumption: i.validationAlert.avgConsumption
      }))
    },
    reconciliation: {
      passed: isReconciled,
      billAmount,
      totalReconciled,
      diffFinancial,
      diffAmount: reconciliationBalance.diffAmount,
      diffCents: reconciliationBalance.diffCents,
      needsAdjustmentLine: reconciliationBalance.needsAdjustmentLine,
      suggestedAdminAdjustment: reconciliationBalance.suggestedAdminAdjustment,
      isGasAuto,
      gasConcessionaria,
      totalRawGas,
      gasDiff
    },
    evidence: {
      passed: evidencePassed,
      required: requireEvidence,
      thresholdPct,
      missingCount: missingEvidenceRows.length,
      missingList: missingEvidenceRows.map(i => ({
        id: i.storeId,
        luc: i.luc,
        name: i.storeName,
        variation: i.variation,
        costDiff: roundCurrency((i.cost || 0) - (i.prevCost || 0))
      }))
    },
    lock: {
      passed: isLocked,
      lockedAt: params.lockedAt,
      lockedBy: params.lockedBy
    },
    canFreeze,
    allPassed
  };
}
