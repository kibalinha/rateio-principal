import {
  CostItem,
  MeterPhotoRecord,
  Store,
  StoreReading,
  UtilityType
} from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import {
  ApportionmentEngineService,
  calculateVariationPct,
  parsePtBrNumber,
  roundCurrency
} from './apportionment-engine.service';
import { isStoreHiddenFromTech, normalizeContract, normalizeLuc, normalizeStoreName } from './store.service';
import {
  detectDecimalTypoSuggestion,
  evaluateReadingAnomaly,
  HistoricalStoreStats,
  ZeroConsumptionLearning
} from './bill-audit.helpers';
import {
  isBillRowCompleted,
  isBillRowHighVariation,
  isBillRowUnjustified
} from './bill-checklist.helpers';

export {
  DEFAULT_HIGH_VARIATION_THRESHOLD_PCT,
  isBillRowCompleted,
  isHighVariation,
  isBillRowUnjustified,
  isBillRowHighVariation,
  computeGasDistributionStats,
  computePrevMonthAudit,
  computeClosingChecklist
} from './bill-checklist.helpers';

export type {
  GasDistributionStats,
  PrevMonthAuditSummary,
  ClosingChecklistSummary,
  HighVariationOptions
} from './bill-checklist.helpers';

export type BillStatusFilter = 'all' | 'pending' | 'completed' | 'alert' | 'prev_missing' | 'hidden_tech' | 'only_tech' | 'high_variation';

export interface PreviousReadingEntry {
  reading: number;
  consumption: number;
  cost?: number;
  month?: string;
  constant?: number;
}

export interface BuildBillTableRowsParams {
  stores: Store[];
  utilityType: UtilityType;
  unitPrice: number;
  readingsMap: Map<string, StoreReading>;
  prevReadings: Map<string, PreviousReadingEntry>;
  historicalStats: Map<string, HistoricalStoreStats>;
  zeroLearningMap: Map<string, ZeroConsumptionLearning>;
  meterPhotos: Record<string, MeterPhotoRecord>;
  gasTotalReading: number;
  gasAutoDistribute: boolean;
  apportionmentEngine: Pick<ApportionmentEngineService, 'calculateReadingDifference'>;
}

export function createDefaultCostItems(type: UtilityType): CostItem[] {
  if (type === 'luz') {
    return [
      { id: '1', name: 'Conta CEEE BSS-1 (UC 72207914)', value: 0 },
      { id: '2', name: 'Valor conta CEMIG BSS-1', value: 0 },
      { id: '3', name: 'Valor ENEVA', value: 0 },
      { id: '4', name: 'Contribuição-1 associativa CCEE', value: 0 },
      { id: '5', name: 'Contabilização energia reserva - RES005', value: 0 },
      { id: '6', name: 'Tarifa bancária Bradesco', value: 0 },
      { id: '7', name: 'Diferenças convertidas no rateio (ajustes)', value: 0 },
      { id: '8', name: 'Sumário (liq. Financeira) - SUM001', value: 0 },
      { id: '9', name: 'Automação CAG - Microblau', value: 0 },
      { id: '10', name: 'Valor conta CEEE BSS-2 (UC 68203772)', value: 0 },
      { id: '11', name: 'Valor conta CEMIG BSS-2', value: 0 },
      { id: '12', name: 'Valor conta CEEE BSS-3 (UC 64550214)', value: 0 },
      { id: '13', name: 'Valor conta CEEE BSS-4 (UC 54031443)', value: 0 },
      { id: '14', name: 'Valor Siclo - Consultoria', value: 0 },
      { id: '15', name: 'Valor Agroenergia - Consultoria', value: 0 },
      { id: '16', name: 'Gestão Mercado Livre (Versa)', value: 0 },
      { id: '17', name: 'Fluxo de caixa', value: 0 },
      { id: '18', name: 'Guia judicial', value: 0 }
    ];
  }
  if (type === 'agua') {
    return [
      { id: 'w1', name: 'Valor conta', value: 0 },
      { id: 'w2', name: 'Enviro Tools', value: 0 },
      { id: 'w3', name: 'Fluxo de caixa', value: 0 }
    ];
  }
  return [
    { id: 'g1', name: 'Valor conta', value: 0 },
    { id: 'g2', name: 'Enviro Tools', value: 0 },
    { id: 'g3', name: 'Fluxo de caixa', value: 0 }
  ];
}

export function createDefaultReading(): StoreReading {
  return {
    reading: 0,
    constant: 1,
    virtual: undefined,
    adjustment: 1,
    calculatedConsumption: 0,
    excludedFromBill: false
  };
}

export function getPreviousMonthString(currentMonth: string): string {
  const [year, month] = currentMonth.split('-').map(Number);
  if (!year || !month || isNaN(year) || isNaN(month)) return '';
  const date = new Date(year, month - 2, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function resolvePreviousReading(
  store: Store,
  prevReadings: Map<string, PreviousReadingEntry>
): PreviousReadingEntry {
  const normLuc = store.luc ? normalizeLuc(store.luc) : '';
  const normContrato = store.contrato ? normalizeContract(store.contrato) : '';
  const normName = store.name ? normalizeStoreName(store.name) : '';

  return (
    prevReadings.get(store.id) ||
    (normLuc && normContrato ? prevReadings.get(`luc_contrato:${normLuc}_${normContrato}`) : undefined) ||
    (normLuc && normName ? prevReadings.get(`luc_name:${normLuc}_${normName}`) : undefined) ||
    (normLuc ? prevReadings.get(`luc:${normLuc}`) : undefined) ||
    (normContrato ? prevReadings.get(`contrato:${normContrato}`) : undefined) ||
    (normName ? prevReadings.get(`name:${normName}`) : undefined) ||
    { reading: 0, consumption: 0 }
  );
}

/**
 * Calcula as linhas completas da tabela de rateio, preservando 100% da matemática de
 * consumo, rollover, fator proporcional de gás (100% rateável), auditoria de anomalias e ordenação.
 */
export function buildBillTableRows(params: BuildBillTableRowsParams): BillTableRow[] {
  const {
    stores,
    utilityType: type,
    unitPrice: price,
    readingsMap,
    prevReadings,
    historicalStats: histAvgMap,
    zeroLearningMap,
    meterPhotos,
    gasTotalReading,
    gasAutoDistribute: isGasAuto,
    apportionmentEngine
  } = params;

  const unit = type === 'luz' ? 'kWh' : 'm³';

  const parseOptionalVirtual = (raw: unknown): number | undefined => {
    if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
    const num = Number(raw);
    return Number.isFinite(num) ? Math.max(0, num) : undefined;
  };

  // Se for Gás, pré-calculamos a soma bruta do consumo medido em campo para todas as lojas
  let totalRawGas = 0;
  if (type === 'gas') {
    stores.forEach(s => {
      const d = readingsMap.get(s.id) || createDefaultReading();
      const p = resolvePreviousReading(s, prevReadings);
      const virtualVal = parseOptionalVirtual(d.virtual);

      if (virtualVal !== undefined) {
        totalRawGas += virtualVal;
      } else {
        const diff = apportionmentEngine.calculateReadingDifference(d.reading || 0, p.reading || 0, !!d.isRollover);
        const adjNum = Number(d.adjustment);
        const adj = Number.isFinite(adjNum) && adjNum > 0 ? adjNum : 1.347;
        const fcmNum = Number(d.fcm);
        const mfcm = Number.isFinite(fcmNum) && fcmNum > 0 ? fcmNum : 1.0727;
        totalRawGas += (diff * adj) * mfcm;
      }
    });
  }

  const gasConcessionaria = Number.isFinite(gasTotalReading) && gasTotalReading > 0 ? gasTotalReading : 0;
  const gasFactor =
    type === 'gas' && isGasAuto && gasConcessionaria > 0 && totalRawGas > 0
      ? gasConcessionaria / totalRawGas
      : 1.0;

  return stores
    .map(store => {
      let consumption = 0;
      let rawConsumption = 0;
      let cost = 0;

      let virtual: number | undefined = undefined;
      let adjustment = 1;
      let variation = 0;
      let adjustmentAdd = 0;
      let fcm = 1;
      let fluxoCost = 0;

      const savedReading = readingsMap.get(store.id);
      const data = savedReading || createDefaultReading();
      const prevData = resolvePreviousReading(store, prevReadings);

      const currentReadingNum = Number(data.reading);
      const currentReading = Number.isFinite(currentReadingNum) ? currentReadingNum : 0;
      const prevReadingNum = Number(prevData.reading);
      const prevReading = Number.isFinite(prevReadingNum) ? prevReadingNum : 0;
      const prevConsumption = Number.isFinite(prevData.consumption) ? prevData.consumption : 0;
      const prevCost = Number.isFinite(prevData.cost) ? (prevData.cost || 0) : 0;
      const prevReadingMonth = prevData.month || '';
      const constNum = savedReading !== undefined ? Number(savedReading.constant) : NaN;
      const inheritedConstNum = Number(prevData.constant);
      const constant =
        Number.isFinite(constNum) && constNum > 0
          ? constNum
          : Number.isFinite(inheritedConstNum) && inheritedConstNum > 0
            ? inheritedConstNum
            : 1;

      virtual = parseOptionalVirtual(data.virtual);

      const isConfirmed = !!data.anomalyConfirmed;
      const isRollover = !!data.isRollover;

      if (type === 'gas') {
        const adjNum = Number(data.adjustment);
        adjustment = Number.isFinite(adjNum) && adjNum > 0 ? adjNum : 1.347;
        const adjAddNum = Number(data.adjustmentAdd);
        adjustmentAdd = Number.isFinite(adjAddNum) ? adjAddNum : 0;
        const fcmNum = Number(data.fcm);
        fcm = Number.isFinite(fcmNum) && fcmNum > 0 ? fcmNum : 1.0727;
        const fluxoNum = Number(data.fluxoCost);
        fluxoCost = Number.isFinite(fluxoNum) ? fluxoNum : 0;
      } else {
        const adjNum = Number(data.adjustment);
        adjustment = Number.isFinite(adjNum) && adjNum > 0 ? adjNum : 1;
      }

      const diff = apportionmentEngine.calculateReadingDifference(currentReading, prevReading, isRollover);

      // Medição bruta de campo (com suporte a virada de relógio e override virtual)
      if (virtual !== undefined) {
        rawConsumption = virtual;
      } else if (type === 'gas') {
        const initial = diff * adjustment;
        rawConsumption = initial * fcm;
      } else {
        rawConsumption = diff * constant * adjustment;
      }

      // Distribuição Proporcional Automática no Gás (100% Rateável)
      if (type === 'gas' && isGasAuto && gasConcessionaria > 0 && totalRawGas > 0) {
        consumption = rawConsumption * gasFactor;
      } else {
        consumption = rawConsumption;
      }

      const computedVar = calculateVariationPct(consumption, prevConsumption);
      if (computedVar !== null && Number.isFinite(computedVar)) {
        variation = computedVar;
      }

      const safePrice = Number.isFinite(price) && price > 0 ? price : 0;
      let rawCost = consumption * safePrice;
      if (type === 'gas') {
        rawCost += fluxoCost + adjustmentAdd;
      }
      rawCost = roundCurrency(rawCost);

      const excludedFromBill = !!data.excludedFromBill;
      cost = excludedFromBill ? 0 : rawCost;

      const note = data.note || '';
      const photoRec = meterPhotos[store.id];
      const hasPhoto = !!data.hasPhoto || !!photoRec;
      const photoTimestamp = data.photoTimestamp || photoRec?.capturedAt || '';
      const isRead = currentReading > 0 || (isRollover && prevReading > 0);
      const readingDiff = isRead ? diff : 0;

      const isJustified = !!data.isJustified || (!!note && note.includes('[JUSTIFICADO]'));
      const justificationReason =
        data.justificationReason ||
        (note && note.includes('[JUSTIFICADO]') ? note.replace('[JUSTIFICADO]', '').trim() : '');

      const learnedZero = zeroLearningMap.get(store.id);
      const isFrequentZero = !!learnedZero?.isFrequentZero;
      const consecutiveZeroMonths = learnedZero?.consecutiveZeroMonths || 0;
      const learnedReason = learnedZero?.learnedReason || 'Loja Fechada / Vaga';

      const histData = histAvgMap.get(store.id);
      const histAvg = histData?.avgConsumption || 0;
      const anomalyEval = evaluateReadingAnomaly({
        isRead,
        storeActive: store.active !== false,
        currentReading,
        prevReading,
        consumption,
        prevConsumption: prevData.consumption,
        histAvgConsumption: histAvg,
        prevMonthZero: histData?.prevMonthZero === true,
        isRollover,
        isConfirmed,
        hasVirtualOverride: virtual !== undefined,
        unit
      });

      const decimalTypoSuggestion =
        isRead && !isRollover && virtual === undefined && !isConfirmed
          ? detectDecimalTypoSuggestion({
              currentReading,
              prevReading,
              avgConsumption: histAvg > 0 ? histAvg : prevConsumption,
              constant
            })
          : null;

      return {
        storeId: store.id,
        luc: store.luc,
        contrato: store.contrato || '',
        storeName: store.name,
        routeOrder: store.routeOrder,
        meterNumber: store.meterNumber || '',
        active: store.active !== false,
        consumption,
        rawConsumption,
        gasFactor,
        isGasDistributed:
          type === 'gas' && isGasAuto && gasConcessionaria > 0 && totalRawGas > 0 && Math.abs(gasFactor - 1) > 0.0001,
        cost,
        originalCost: rawCost,
        excludedFromBill,
        hiddenFromTech: isStoreHiddenFromTech(store, type),
        prevReading,
        prevConsumption,
        prevCost,
        prevReadingMonth,
        currentReading,
        constant,
        virtual,
        adjustment,
        adjustmentAdd,
        fcm,
        fluxoCost,
        variation,
        note,
        hasPhoto,
        photoTimestamp,
        isRead,
        isJustified,
        justificationReason,
        isFrequentZero,
        consecutiveZeroMonths,
        learnedReason,
        isNegative: anomalyEval.isNegative,
        isZeroActive: anomalyEval.isZeroActive,
        isHugeTypoJump: anomalyEval.isExtremeJump,
        isAtypicalJump: anomalyEval.is3xJump,
        hasSuspiciousAlert: anomalyEval.hasUnconfirmedAlert,
        anomalyConfirmed: isConfirmed,
        isRollover,
        alertSeverity: anomalyEval.alertSeverity,
        validationAlert: anomalyEval.validationAlert,
        readingDiff,
        decimalTypoSuggestion
      };
    })
    .sort((a, b) => {
      const orderA = a.routeOrder !== undefined && a.routeOrder !== null ? a.routeOrder : 9999;
      const orderB = b.routeOrder !== undefined && b.routeOrder !== null ? b.routeOrder : 9999;
      if (orderA !== orderB) return orderA - orderB;
      return a.luc.localeCompare(b.luc, undefined, { numeric: true });
    });
}

export function filterAndSortBillRows(params: {
  rows: BillTableRow[];
  statusFilter: BillStatusFilter;
  searchQuery: string;
  sortBy: string;
  sortDirection: 'asc' | 'desc';
  highVariationThresholdPct?: number;
  highVariationMinCostImpact?: number;
  highVariationOnlyUnjustified?: boolean;
}): BillTableRow[] {
  let list = params.rows;
  const filter = params.statusFilter;
  const q = params.searchQuery.trim().toLowerCase();
  const sortCol = params.sortBy;
  const sortDir = params.sortDirection;

  if (filter === 'pending') {
    list = list.filter(item => !isBillRowCompleted(item));
  } else if (filter === 'completed') {
    list = list.filter(item => isBillRowCompleted(item));
  } else if (filter === 'alert') {
    list = list.filter(item => item.hasSuspiciousAlert);
  } else if (filter === 'hidden_tech') {
    list = list.filter(item => item.hiddenFromTech);
  } else if (filter === 'only_tech') {
    list = list.filter(item => !item.hiddenFromTech);
  } else if (filter === 'high_variation') {
    list = list.filter(item =>
      isBillRowHighVariation(item, {
        thresholdPct: params.highVariationThresholdPct,
        minCostImpact: params.highVariationMinCostImpact
      })
    );
    if (params.highVariationOnlyUnjustified) {
      list = list.filter(item => isBillRowUnjustified(item));
    }
  } else if (filter === 'prev_missing') {
    list = list.filter(
      item =>
        (item.prevReading > 0 || item.prevConsumption > 0 || (item.prevCost && item.prevCost > 0)) &&
        !isBillRowCompleted(item) &&
        !item.excludedFromBill
    );
  }

  if (q) {
    list = list.filter(
      item =>
        item.storeName.toLowerCase().includes(q) ||
        item.luc.toLowerCase().includes(q) ||
        (item.contrato && item.contrato.toLowerCase().includes(q))
    );
  }

  const sorted = [...list];
  sorted.sort((a, b) => {
    let diff = 0;
    switch (sortCol) {
      case 'route': {
        const orderA = a.routeOrder !== undefined && a.routeOrder !== null ? a.routeOrder : 9999;
        const orderB = b.routeOrder !== undefined && b.routeOrder !== null ? b.routeOrder : 9999;
        diff = orderA - orderB;
        break;
      }
      case 'luc':
        diff = a.luc.localeCompare(b.luc, undefined, { numeric: true });
        break;
      case 'name':
      case 'storeName':
        diff = a.storeName.localeCompare(b.storeName);
        break;
      case 'prevReading':
        diff = (a.prevReading || 0) - (b.prevReading || 0);
        break;
      case 'prevConsumption':
        diff = (a.prevConsumption || 0) - (b.prevConsumption || 0);
        break;
      case 'prevCost':
        diff = (a.prevCost || 0) - (b.prevCost || 0);
        break;
      case 'currentReading':
      case 'reading':
        diff = (a.currentReading || 0) - (b.currentReading || 0);
        break;
      case 'constant':
        diff = (a.constant || 1) - (b.constant || 1);
        break;
      case 'virtual':
        diff = (a.virtual ?? 0) - (b.virtual ?? 0);
        break;
      case 'adjustment':
        diff = (a.adjustment ?? 0) - (b.adjustment ?? 0);
        break;
      case 'adjustmentAdd':
        diff = (a.adjustmentAdd ?? 0) - (b.adjustmentAdd ?? 0);
        break;
      case 'fcm':
        diff = (a.fcm ?? 0) - (b.fcm ?? 0);
        break;
      case 'consumption':
        diff = (a.consumption || 0) - (b.consumption || 0);
        break;
      case 'variation':
        diff = (a.variation || 0) - (b.variation || 0);
        break;
      case 'fluxoCost':
        diff = (a.fluxoCost || 0) - (b.fluxoCost || 0);
        break;
      case 'note':
        diff = (a.note || '').localeCompare(b.note || '');
        break;
      case 'hasPhoto':
      case 'photo':
        diff = (a.hasPhoto ? 1 : 0) - (b.hasPhoto ? 1 : 0);
        break;
      case 'cost':
        diff = (a.cost || 0) - (b.cost || 0);
        break;
      default: {
        const orderA = a.routeOrder !== undefined && a.routeOrder !== null ? a.routeOrder : 9999;
        const orderB = b.routeOrder !== undefined && b.routeOrder !== null ? b.routeOrder : 9999;
        diff = orderA - orderB;
        break;
      }
    }

    if (diff !== 0) {
      return sortDir === 'asc' ? diff : -diff;
    }

    // Tiebreaker determinístico para evitar instabilidade na visualização
    const orderA = a.routeOrder !== undefined && a.routeOrder !== null ? a.routeOrder : 9999;
    const orderB = b.routeOrder !== undefined && b.routeOrder !== null ? b.routeOrder : 9999;
    if (orderA !== orderB) return orderA - orderB;
    return a.luc.localeCompare(b.luc, undefined, { numeric: true });
  });

  return sorted;
}

export function sanitizeReadingFieldValue(
  field: keyof StoreReading,
  value: any,
  utilityType: UtilityType
): any {
  if (field === 'reading') {
    return parsePtBrNumber(value);
  }
  if (field === 'virtual') {
    if (value === null || value === undefined || value === '') {
      return undefined;
    }
    const str = String(value).trim();
    if (str === '' || str === '-' || str === '—') {
      return undefined;
    }
    return parsePtBrNumber(value);
  }
  if (field === 'adjustment') {
    const num = parsePtBrNumber(value);
    return num <= 0 ? (utilityType === 'gas' ? 1.347 : 1) : num;
  }
  if (field === 'fcm') {
    const num = parsePtBrNumber(value);
    return num <= 0 ? 1.0727 : num;
  }
  if (field === 'constant') {
    const num = parsePtBrNumber(value);
    return num <= 0 ? 1 : num;
  }
  if (field === 'adjustmentAdd' || field === 'fluxoCost') {
    return parsePtBrNumber(value);
  }
  return value;
}

/**
 * Aplica colagem multilinha (Excel/Google Sheets) a partir de `startStoreId`,
 * retornando um novo Map de leituras ou `null` caso o texto não seja multilinha/válido.
 */
export function applySpreadsheetPasteToReadings(params: {
  clipboardText: string;
  startStoreId: string;
  field: keyof StoreReading;
  tableData: Pick<BillTableRow, 'storeId'>[];
  currentReadings: Map<string, StoreReading>;
}): Map<string, StoreReading> | null {
  const { clipboardText, startStoreId, field, tableData, currentReadings } = params;
  if (!clipboardText.includes('\n') && !clipboardText.includes('\r')) {
    return null;
  }

  const rawLines = clipboardText.split(/\r?\n/).map(line => line.trim());
  const valList = rawLines.filter((l, i) => l !== '' || i < rawLines.length - 1);
  if (valList.length === 0) return null;

  const startIndex = tableData.findIndex(item => item.storeId === startStoreId);
  if (startIndex === -1) return null;

  const map = new Map(currentReadings);
  valList.forEach((line, i) => {
    const targetIndex = startIndex + i;
    if (targetIndex >= tableData.length) return;

    const targetStoreId = tableData[targetIndex].storeId;
    const currentData = map.get(targetStoreId) || createDefaultReading();

    const cellStr = line.split('\t')[0]?.trim() || '';
    if (field === 'virtual' && (cellStr === '' || cellStr === '-' || cellStr === '—')) {
      map.set(targetStoreId, { ...currentData, virtual: undefined });
      return;
    }
    if (cellStr === '') return;

    const numVal = parsePtBrNumber(cellStr);
    if (!isNaN(numVal)) {
      map.set(targetStoreId, { ...currentData, [field]: numVal });
    }
  });

  return map;
}
