import {
  BillData,
  CostItem,
  LuzConsumptionInput,
  MeterPhotoRecord,
  MonthlyChartItem,
  Store,
  StoreAlertInfo,
  StoreReading,
  StoreStatusFilter,
  UtilityType
} from '../models';
import {
  calculateMovingAverage,
  calculateYoYVariationPct,
  evaluateAlertSeverity,
  parsePtBrNumber,
  roundCurrency
} from './apportionment-engine.service';
import { normalizeContract, normalizeLuc, normalizeStoreName } from './store.service';

export type ReportStoreReading = StoreReading & { consumption?: number };

export interface StoreReportMetrics {
  totalConsumption: number;
  totalCost: number;
  avgConsumption: number;
  avgCost: number;
}

export interface StoreDiagnosticInfo {
  hasAlert: boolean;
  severity: 'critical' | 'warning' | 'normal';
  badgeTitle: string;
  title: string;
  recommendation: string;
  latestMonthLabel: string;
  prevMonthLabel: string;
  latestConsumption: number;
  avgConsumption: number;
  diffAvgPct: number;
  momDiffPct: number | null;
}

export interface BuildStoreAlertsMapParams {
  stores: Store[];
  allData: Record<string, BillData>;
  monthlyLists: Record<string, string[]>;
  utility: UtilityType;
  allPeriods: string[];
  startPeriod: string;
  endPeriod: string;
}

export interface FilterReportStoresParams {
  stores: Store[];
  statusFilter: StoreStatusFilter;
  alertMap: Record<string, StoreAlertInfo>;
  onlyWithUtility: boolean;
  utility: UtilityType;
  searchQuery: string;
}

export interface BuildStoreChartDataParams {
  store: Store | null;
  utility: UtilityType;
  startPeriod: string;
  endPeriod: string;
  allData: Record<string, BillData>;
  monthlyLists: Record<string, string[]>;
  allStores: Store[];
  allPeriods: string[];
  reportPhotos: Record<string, MeterPhotoRecord>;
}

const MONTH_NAMES_PT = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'
] as const;

export function getShortMonthName(yyyyMm: string): string {
  const parts = yyyyMm.split('-');
  if (parts.length !== 2) return yyyyMm;
  const monthIdx = parseInt(parts[1], 10) - 1;
  return MONTH_NAMES_PT[monthIdx] || parts[1];
}

export function formatMonthLabel(yyyyMm: string): string {
  const parts = yyyyMm.split('-');
  if (parts.length !== 2) return yyyyMm;
  const [year, month] = parts;
  const monthIdx = parseInt(month, 10) - 1;
  return `${MONTH_NAMES_PT[monthIdx]} / ${year}`;
}

export function getUtilityLabel(utility: UtilityType): string {
  return utility === 'luz' ? 'Energia/Luz' : utility === 'agua' ? 'Água' : 'Gás';
}

export function getUtilityUnit(utility: UtilityType): string {
  return utility === 'luz' ? 'kWh' : 'm³';
}

export function getUtilityColorBg(utility: UtilityType): string {
  switch (utility) {
    case 'luz': return 'bg-amber-500';
    case 'agua': return 'bg-blue-500';
    case 'gas': return 'bg-red-500';
  }
}

export function getUtilityColorText(utility: UtilityType): string {
  switch (utility) {
    case 'luz': return 'text-amber-600';
    case 'agua': return 'text-blue-600';
    case 'gas': return 'text-red-600';
  }
}

export function doesStoreUseUtility(store: Store | null, utility: UtilityType): boolean {
  if (!store) return false;
  if (utility === 'luz') return store.usesLuz;
  if (utility === 'agua') return store.usesAgua;
  if (utility === 'gas') return store.usesGas;
  return false;
}

export function resolveStoreReadingForMonth(
  utility: UtilityType,
  period: string,
  store: Store,
  allData: Record<string, BillData>,
  monthlyLists: Record<string, string[]>,
  hasAnyMonthlyListsForType: boolean,
  allStores: Store[]
): ReportStoreReading | number | undefined {
  const key = `${utility}_${period}`;
  if (hasAnyMonthlyListsForType) {
    const monthIds = monthlyLists[key];
    if (!Array.isArray(monthIds) || monthIds.length === 0) {
      return undefined;
    }
    if (!monthIds.includes(store.id)) {
      return undefined;
    }
  }

  const bill = allData[key];
  if (!bill || !bill.readings) return undefined;

  let r: ReportStoreReading | number | undefined = bill.readings[store.id] as ReportStoreReading | number | undefined;
  if (r === undefined && !hasAnyMonthlyListsForType && (store.luc || store.contrato || store.name)) {
    const normLuc = store.luc ? normalizeLuc(store.luc) : '';
    const normContrato = store.contrato ? normalizeContract(store.contrato) : '';
    const normName = store.name ? normalizeStoreName(store.name) : '';
    const matchStore = allStores.find(s => s.id !== store.id && bill.readings[s.id] !== undefined && (
      (normLuc && normContrato && s.luc && s.contrato && normalizeLuc(s.luc) === normLuc && normalizeContract(s.contrato) === normContrato) ||
      (normContrato && s.contrato && normalizeContract(s.contrato) === normContrato) ||
      (normLuc && normName && s.luc && s.name && normalizeLuc(s.luc) === normLuc && normalizeStoreName(s.name) === normName)
    ));
    if (matchStore) {
      r = bill.readings[matchStore.id] as ReportStoreReading | number | undefined;
    }
  }

  if (r === undefined || r === null) return undefined;
  if (typeof r === 'number') {
    return r > 0 ? r : undefined;
  }
  if (typeof r === 'object') {
    const hasRecordedActivity =
      Number(r.reading) > 0 ||
      Number(r.calculatedConsumption ?? r.consumption) > 0 ||
      Number(r.cost) > 0 ||
      (r.virtual !== undefined && r.virtual !== null) ||
      Boolean(r.isJustified) ||
      Boolean(r.hasPhoto) ||
      Boolean(r.note && String(r.note).trim().length > 0);
    return hasRecordedActivity ? r : undefined;
  }
  return undefined;
}

export function extractReadingConsumption(reading: ReportStoreReading | number | undefined): number | null {
  if (reading === undefined) return null;
  if (typeof reading === 'object' && reading !== null) {
    return reading.calculatedConsumption ?? reading.consumption ?? 0;
  }
  if (typeof reading === 'number') {
    return reading;
  }
  return null;
}

export function computeAvailablePeriods(
  allData: Record<string, BillData>,
  monthlyLists: Record<string, string[]>,
  utility: UtilityType,
  now: Date = new Date()
): string[] {
  const prefix = `${utility}_`;
  const hasAnyMonthlyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(prefix));
  const monthSet = new Set<string>();

  if (hasAnyMonthlyListsForType) {
    for (const [key, ids] of Object.entries(monthlyLists)) {
      if (!key.startsWith(prefix) || !Array.isArray(ids) || ids.length === 0) continue;
      const m = key.substring(prefix.length);
      if (/^\d{4}-\d{2}$/.test(m)) {
        monthSet.add(m);
      }
    }
  } else {
    Object.keys(allData).forEach(key => {
      if (!key.startsWith(prefix)) return;
      const m = key.substring(prefix.length);
      if (/^\d{4}-\d{2}$/.test(m)) {
        monthSet.add(m);
      }
    });
  }

  if (monthSet.size === 0) {
    const yyyy = now.getFullYear();
    const mm = (now.getMonth() + 1).toString().padStart(2, '0');
    monthSet.add(`${yyyy}-${mm}`);
  }

  return Array.from(monthSet).sort();
}

export function filterReportStores(params: FilterReportStoresParams): Store[] {
  let list = params.stores;

  if (params.statusFilter === 'active') {
    list = list.filter(s => s.active !== false);
  } else if (params.statusFilter === 'inactive') {
    list = list.filter(s => s.active === false);
  } else if (params.statusFilter === 'alert') {
    list = list.filter(s => params.alertMap[s.id]?.hasAlert);
  }

  if (params.onlyWithUtility) {
    list = list.filter(s => {
      if (params.utility === 'luz') return s.usesLuz;
      if (params.utility === 'agua') return s.usesAgua;
      if (params.utility === 'gas') return s.usesGas;
      return true;
    });
  }

  const query = params.searchQuery.trim().toLowerCase();
  if (query) {
    list = list.filter(s =>
      s.name.toLowerCase().includes(query) ||
      s.luc.toLowerCase().includes(query) ||
      (s.contrato && s.contrato.toLowerCase().includes(query))
    );
  }

  return list;
}

export function buildStoreAlertsMap(params: BuildStoreAlertsMapParams): Record<string, StoreAlertInfo> {
  const { stores, allData, monthlyLists, utility, allPeriods, startPeriod, endPeriod } = params;
  const prefix = `${utility}_`;
  const hasAnyMonthlyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(prefix));

  const start = startPeriod || (allPeriods.length > 0 ? allPeriods[0] : '');
  const end = endPeriod || (allPeriods.length > 0 ? allPeriods[allPeriods.length - 1] : '');
  const selectedPeriods = allPeriods.filter(p => (!start || p >= start) && (!end || p <= end));

  const map: Record<string, StoreAlertInfo> = {};

  for (const store of stores) {
    const getStoreConsumption = (p: string): number | null => {
      const r = resolveStoreReadingForMonth(
        utility, p, store, allData, monthlyLists, hasAnyMonthlyListsForType, stores
      );
      return extractReadingConsumption(r);
    };

    const allHistoricalValues: number[] = [];
    for (const p of allPeriods) {
      const c = getStoreConsumption(p);
      if (c !== null && c > 0) {
        allHistoricalValues.push(c);
      }
    }
    const overallAvg = allHistoricalValues.length > 0
      ? allHistoricalValues.reduce((a, b) => a + b, 0) / allHistoricalValues.length
      : 0;

    const windowItems: { period: string; val: number }[] = [];
    for (const p of selectedPeriods) {
      const c = getStoreConsumption(p);
      if (c !== null) {
        windowItems.push({ period: p, val: c });
      }
    }

    if (windowItems.length === 0) {
      map[store.id] = {
        hasAlert: false,
        severity: 'normal',
        badgeText: '',
        diffAvgPct: 0,
        momPct: null,
        latestConsumption: 0,
        avgConsumption: overallAvg
      };
      continue;
    }

    const windowPositive = windowItems.filter(w => w.val > 0).map(w => w.val);
    const windowAvg = windowPositive.length > 0
      ? windowPositive.reduce((a, b) => a + b, 0) / windowPositive.length
      : overallAvg;

    const storeAvg = windowPositive.length >= 2 ? windowAvg : (overallAvg > 0 ? overallAvg : windowAvg);
    const latestItem = windowItems[windowItems.length - 1];

    type AlertEntry = {
      period: string;
      severity: 'critical' | 'warning';
      badgeText: string;
      diffAvgPct: number;
      momPct: number | null;
      val: number;
    };
    const alertsInWindow: AlertEntry[] = [];

    for (let i = 0; i < windowItems.length; i++) {
      const currentItem = windowItems[i];
      const val = currentItem.val;
      const p = currentItem.period;

      const pIdx = allPeriods.indexOf(p);
      const prevPeriodKey = pIdx > 0 ? allPeriods[pIdx - 1] : null;
      const prevVal = prevPeriodKey ? getStoreConsumption(prevPeriodKey) : null;

      if (val <= 0) continue;

      const diffAvgPct = storeAvg > 0 ? ((val - storeAvg) / storeAvg) * 100 : 0;
      const momPct = (prevVal !== null && prevVal > 0) ? ((val - prevVal) / prevVal) * 100 : null;

      const severity = evaluateAlertSeverity(diffAvgPct, momPct);
      if (severity !== 'normal') {
        const monthBadge = severity === 'critical'
          ? (diffAvgPct >= 40 ? `🚨 +${Math.round(diffAvgPct)}% vs Média` : `🚨 Salto +${Math.round(momPct!)}%`)
          : (diffAvgPct >= 20 ? `⚠️ +${Math.round(diffAvgPct)}% Média` : `⚠️ Salto +${Math.round(momPct!)}%`);

        alertsInWindow.push({
          period: p,
          severity,
          badgeText: monthBadge,
          diffAvgPct,
          momPct,
          val
        });
      }
    }

    if (alertsInWindow.length === 0) {
      const lastPIdx = allPeriods.indexOf(latestItem.period);
      const lastPrevKey = lastPIdx > 0 ? allPeriods[lastPIdx - 1] : null;
      const lastPrevVal = lastPrevKey ? getStoreConsumption(lastPrevKey) : null;
      const lastMomPct = (lastPrevVal !== null && lastPrevVal > 0 && latestItem.val > 0)
        ? ((latestItem.val - lastPrevVal) / lastPrevVal) * 100
        : null;
      const lastDiffAvgPct = storeAvg > 0 ? ((latestItem.val - storeAvg) / storeAvg) * 100 : 0;

      map[store.id] = {
        hasAlert: false,
        severity: 'normal',
        badgeText: '',
        diffAvgPct: lastDiffAvgPct,
        momPct: lastMomPct,
        latestConsumption: latestItem.val,
        avgConsumption: storeAvg
      };
    } else {
      const latestMonthAlert = alertsInWindow.find(a => a.period === latestItem.period);
      let featured = latestMonthAlert;
      if (!featured) {
        featured = alertsInWindow.find(a => a.severity === 'critical')
          || alertsInWindow.find(a => a.severity === 'warning')
          || alertsInWindow[alertsInWindow.length - 1];
      }

      let badgeText = featured.badgeText;
      if (featured.period !== latestItem.period && windowItems.length > 1) {
        const shortMonth = getShortMonthName(featured.period);
        badgeText = `${badgeText} (${shortMonth})`;
      }

      map[store.id] = {
        hasAlert: true,
        severity: featured.severity,
        badgeText,
        diffAvgPct: featured.diffAvgPct,
        momPct: featured.momPct,
        latestConsumption: latestItem.val,
        avgConsumption: storeAvg
      };
    }
  }

  return map;
}

export function buildStoreChartData(params: BuildStoreChartDataParams): MonthlyChartItem[] {
  const { store, utility, startPeriod, endPeriod, allData, monthlyLists, allStores, allPeriods, reportPhotos } = params;
  if (!store || !startPeriod || !endPeriod) return [];

  const prefix = `${utility}_`;
  const hasAnyMonthlyListsForType = Object.keys(monthlyLists).some(k => k.startsWith(prefix));
  const periodsInRange = allPeriods.filter(p => p >= startPeriod && p <= endPeriod);

  const rawList = periodsInRange.map((period): (MonthlyChartItem & { hasData: boolean }) => {
    const key = `${utility}_${period}`;
    const bill = allData[key];
    const r = resolveStoreReadingForMonth(
      utility, period, store, allData, monthlyLists, hasAnyMonthlyListsForType, allStores
    );

    if (!bill || r === undefined) {
      return {
        key: period,
        monthLabel: formatMonthLabel(period),
        consumption: 0,
        cost: 0,
        unitPrice: 0,
        totalBill: 0,
        pctBill: 0,
        diffFromAvgPct: 0,
        momDiffPct: null,
        alertLevel: 'normal',
        hasData: false
      };
    }

    const totalBill = (bill.costItems || []).reduce(
      (acc: number, item: CostItem) => acc + parsePtBrNumber(item?.value),
      0
    );

    let totalConsumption = 0;
    if (utility === 'luz') {
      const c = (bill.consumptionInput || {}) as LuzConsumptionInput;
      totalConsumption =
        parsePtBrNumber(c.bss1) +
        parsePtBrNumber(c.bss2) +
        parsePtBrNumber(c.bss3) +
        parsePtBrNumber(c.bss4);
    } else {
      totalConsumption = parsePtBrNumber(bill.consumptionInput as string | number | null | undefined);
    }

    const unitPrice = Number.isFinite(totalConsumption) && Number.isFinite(totalBill) && totalConsumption > 0 && totalBill > 0
      ? totalBill / totalConsumption
      : 0;

    let storeConsumption = 0;
    if (typeof r === 'object') {
      const rawCons = Number(r.calculatedConsumption ?? r.consumption ?? 0);
      storeConsumption = Number.isFinite(rawCons) ? rawCons : 0;
    } else if (typeof r === 'number') {
      storeConsumption = Number.isFinite(r) ? r : 0;
    }

    let storeCost = 0;
    if (typeof r === 'object' && r.excludedFromBill) {
      storeCost = 0;
    } else if (typeof r === 'object' && r.cost !== undefined && r.cost !== null && Number.isFinite(Number(r.cost))) {
      storeCost = Number(r.cost);
    } else {
      const extraGas =
        utility === 'gas' && typeof r === 'object'
          ? (Number(r.fluxoCost) || 0) + (Number(r.adjustmentAdd) || 0)
          : 0;
      storeCost = roundCurrency(storeConsumption * unitPrice + (Number.isFinite(extraGas) ? extraGas : 0));
    }

    const pctBill = totalBill > 0 && Number.isFinite(storeCost) ? (storeCost / totalBill) * 100 : 0;

    return {
      key: period,
      monthLabel: formatMonthLabel(period),
      consumption: storeConsumption,
      cost: storeCost,
      unitPrice,
      totalBill,
      pctBill,
      diffFromAvgPct: 0,
      momDiffPct: null,
      alertLevel: 'normal',
      hasData: true,
      photo: reportPhotos[period] || null
    };
  }).filter(d => d.hasData);

  if (rawList.length === 0) return [];

  const positiveItems = rawList.filter(d => d.consumption > 0);
  const totalCons = positiveItems.reduce((acc, d) => acc + d.consumption, 0);
  const storeAvg = positiveItems.length > 0 ? (totalCons / positiveItems.length) : 0;

  return rawList.map((item, idx) => {
    const diffFromAvgPct = storeAvg > 0 ? ((item.consumption - storeAvg) / storeAvg) * 100 : 0;

    let momDiffPct: number | null = null;
    if (idx > 0 && rawList[idx - 1].consumption > 0) {
      momDiffPct = ((item.consumption - rawList[idx - 1].consumption) / rawList[idx - 1].consumption) * 100;
    }

    const movingAvg3m = idx === 0
      ? null
      : calculateMovingAverage(
          rawList.slice(Math.max(0, idx - 3), idx).map(r => r.consumption),
          3
        );

    let yoyDiffPct: number | null = null;
    const periodParts = item.key.split('-');
    if (periodParts.length === 2 && /^\d{4}$/.test(periodParts[0]) && /^\d{2}$/.test(periodParts[1])) {
      const year = parseInt(periodParts[0], 10);
      const mm = periodParts[1];
      const prevYearPeriod = `${year - 1}-${mm}`;
      const prevYearReading = resolveStoreReadingForMonth(
        utility,
        prevYearPeriod,
        store,
        allData,
        monthlyLists,
        hasAnyMonthlyListsForType,
        allStores
      );
      const prevYearCons = extractReadingConsumption(prevYearReading);
      if (prevYearCons !== null && prevYearCons > 0) {
        yoyDiffPct = calculateYoYVariationPct(item.consumption, prevYearCons);
      }
    }

    let alertLevel: 'critical' | 'warning' | 'normal' = 'normal';
    if (item.consumption > 0) {
      alertLevel = evaluateAlertSeverity(diffFromAvgPct, momDiffPct);
    }

    return {
      ...item,
      diffFromAvgPct,
      momDiffPct,
      movingAvg3m,
      yoyDiffPct,
      alertLevel
    };
  });
}

export function calculateStoreReportMetrics(chartData: MonthlyChartItem[]): StoreReportMetrics {
  const totalConsumption = chartData.reduce((acc, d) => acc + d.consumption, 0);
  const totalCost = chartData.reduce((acc, d) => acc + d.cost, 0);
  const monthsCount = chartData.length || 1;

  return {
    totalConsumption,
    totalCost,
    avgConsumption: totalConsumption / monthsCount,
    avgCost: totalCost / monthsCount
  };
}

export function buildStoreDiagnostic(
  chartData: MonthlyChartItem[],
  avgConsumption: number,
  utility: UtilityType
): StoreDiagnosticInfo | null {
  if (chartData.length === 0) return null;

  const latest = chartData[chartData.length - 1];
  const prev = chartData.length >= 2 ? chartData[chartData.length - 2] : null;

  const alertMonths = chartData.filter(d => d.alertLevel !== 'normal');
  let targetItem = latest;
  let targetPrev = prev;
  if (latest.alertLevel === 'normal' && alertMonths.length > 0) {
    const criticalItem = alertMonths.find(a => a.alertLevel === 'critical');
    const warningItem = alertMonths.find(a => a.alertLevel === 'warning');
    targetItem = criticalItem || warningItem || alertMonths[alertMonths.length - 1];
    const targetIdx = chartData.indexOf(targetItem);
    targetPrev = targetIdx > 0 ? chartData[targetIdx - 1] : null;
  }

  const diffAvgPct = avgConsumption > 0 ? ((targetItem.consumption - avgConsumption) / avgConsumption) * 100 : 0;
  const momDiffPct = targetPrev && targetPrev.consumption > 0
    ? ((targetItem.consumption - targetPrev.consumption) / targetPrev.consumption) * 100
    : null;

  const hasAlert = targetItem.alertLevel !== 'normal';
  const severity = targetItem.alertLevel;

  let badgeTitle = 'Consumo Estável';
  let title = 'Consumo em Conformidade com o Histórico';
  let recommendation = 'Operação em conformidade com o perfil histórico do lojista no shopping.';

  if (severity === 'critical') {
    badgeTitle = 'Alerta Crítico: Sobrecarga';
    title = `Consumo Crítico: ${diffAvgPct > 0 ? '+' : ''}${diffAvgPct.toFixed(1)}% acima da média histórica`;
    if (utility === 'agua') {
      recommendation = 'Forte indício de vazamento contínuo em caixas acopladas, descargas Hydra desreguladas, torneiras abertas no período noturno ou tubulação rompida. Solicitar inspeção hidráulica urgente.';
    } else if (utility === 'luz') {
      recommendation = 'Salto atípico de energia: verificar se compressores/ar condicionado ficaram ligados ininterruptamente, termostatos descalibrados de câmaras frias ou acréscimo de máquinas elétricas sem aviso.';
    } else {
      recommendation = 'Pico perigoso de consumo de gás: vistoriar imediatamente tubulações de abastecimento, reguladores de pressão, chamas-piloto e equipamentos de cocção de alta potência.';
    }
  } else if (severity === 'warning') {
    badgeTitle = 'Atenção: Consumo Elevado';
    title = `Consumo Elevado: ${diffAvgPct > 0 ? '+' : ''}${diffAvgPct.toFixed(1)}% acima da média`;
    if (utility === 'agua') {
      recommendation = 'Aumento relevante de consumo hídrico: conferir possíveis pequenos vazamentos internos ou alteração de rotina de limpeza do lojista.';
    } else if (utility === 'luz') {
      recommendation = 'Consumo elétrico acima do habitual: checar horários de pico, vedação de refrigeradores e iluminação mantida ligada fora do expediente.';
    } else {
      recommendation = 'Aumento de gás acima do padrão: verificar se houve pico sazonal de clientes ou vazamento em válvulas de fechamento.';
    }
  }

  return {
    hasAlert,
    severity,
    badgeTitle,
    title,
    recommendation,
    latestMonthLabel: targetItem.monthLabel,
    prevMonthLabel: targetPrev ? targetPrev.monthLabel : '',
    latestConsumption: targetItem.consumption,
    avgConsumption,
    diffAvgPct,
    momDiffPct
  };
}
