import { BillData, Store, StoreReading, UtilityType } from '../models';
import { computeReconciliationBalance, parsePtBrNumber } from './apportionment-engine.service';
import { isHighVariation } from './bill-table.helpers';
import {
  SheetCell,
  SheetRow,
  SheetSpec,
  cFormula,
  cNum,
  cStr,
  colLetter,
  packWorkbookSheets
} from './premium-excel-export.helpers';
import { buildStoreDashboardSheet } from './premium-store-dashboard-sheet.helpers';

export interface MultiMonthExcelOptions {
  utilityType: UtilityType;
  utilityLabel: string;
  unit: string;
  months: string[]; // ordenado do mais antigo para o mais recente, ex: ['2026-07', ..., '2026-12']
  bills: Record<string, BillData>;
  stores: Store[];
}

export interface MonthSummaryData {
  month: string;
  label: string;
  hasData: boolean;
  totalBill: number;
  totalConsumption: number;
  unitPrice: number;
  tenantsConsumption: number;
  tenantsCost: number;
  acConsumption: number;
  acCost: number;
  commonConsumption: number;
  commonCost: number;
  readCount: number;
  storeValues: Map<
    string,
    {
      prevReading: number;
      currentReading: number;
      consumption: number;
      cost: number;
      status: string;
      note: string;
      isRead: boolean;
      excludedFromBill: boolean;
      isJustified: boolean;
    }
  >;
}

const SHORT_MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export function generateMonthRange(endMonth: string, count: number): string[] {
  const safeCount = Math.max(1, Math.min(36, Math.floor(count || 1)));
  if (!/^\d{4}-\d{2}$/.test(endMonth)) return [];
  const [y, m] = endMonth.split('-').map(n => parseInt(n, 10));
  const result: string[] = [];
  for (let i = safeCount - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    result.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

export function formatShortMonthLabel(month: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) return month;
  const [y, m] = month.split('-');
  const idx = parseInt(m, 10) - 1;
  return `${SHORT_MONTHS_PT[idx] || m}/${y.slice(2)}`;
}

export function getBillForMonth(
  bills: Record<string, BillData>,
  utilityType: UtilityType,
  month: string
): BillData | undefined {
  if (!bills) return undefined;
  return bills[`${utilityType}_${month}`] || (utilityType === 'luz' ? bills[month] : undefined);
}

function getBillTotalConsumption(bill: BillData | undefined, utilityType: UtilityType): number {
  if (!bill) return 0;
  const ci = bill.consumptionInput;
  if (utilityType === 'luz' && ci && typeof ci === 'object') {
    return (
      parsePtBrNumber(ci.bss1) +
      parsePtBrNumber(ci.bss2) +
      parsePtBrNumber(ci.bss3) +
      parsePtBrNumber(ci.bss4)
    );
  }
  return parsePtBrNumber(ci);
}

function normalizeReading(raw: StoreReading | number | undefined): StoreReading | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') {
    return { reading: raw, constant: 1, adjustment: 1, calculatedConsumption: 0 };
  }
  return raw;
}

function getPrevMonthKey(month: string): string {
  const [y, m] = month.split('-').map(n => parseInt(n, 10));
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function buildMonthSummaries(options: MultiMonthExcelOptions): {
  summaries: MonthSummaryData[];
  orderedStores: Store[];
} {
  const relevantStores = (options.stores || []).filter(s => {
    if (options.utilityType === 'luz') return s.usesLuz !== false;
    if (options.utilityType === 'agua') return s.usesAgua !== false;
    return s.usesGas !== false;
  });

  const storeIdSet = new Set(relevantStores.map(s => s.id));
  const orderedStores = [...relevantStores].sort((a, b) =>
    String(a.luc || '').localeCompare(String(b.luc || ''), 'pt-BR', { numeric: true })
  );

  const summaries: MonthSummaryData[] = options.months.map(month => {
    const bill = getBillForMonth(options.bills, options.utilityType, month);
    const prevBill = getBillForMonth(options.bills, options.utilityType, getPrevMonthKey(month));
    const totalBill = bill
      ? (bill.costItems || []).reduce((sum, item) => sum + parsePtBrNumber(item?.value), 0)
      : 0;
    const totalConsumption = getBillTotalConsumption(bill, options.utilityType);
    const unitPrice = totalConsumption > 0 ? totalBill / totalConsumption : 0;
    const acConsumption = options.utilityType === 'gas' ? 0 : parsePtBrNumber(bill?.acInput);
    const acCost = acConsumption * unitPrice;

    const storeValues: MonthSummaryData['storeValues'] = new Map();
    let tenantsConsumption = 0;
    let tenantsCost = 0;
    let readCount = 0;

    if (bill) {
      for (const store of orderedStores) {
        if (!storeIdSet.has(store.id)) continue;
        const r = normalizeReading(bill.readings?.[store.id]);
        const rPrev = prevBill ? normalizeReading(prevBill.readings?.[store.id]) : null;
        const currentReading = Number(r?.reading ?? 0) || 0;
        const prevReading = Number(rPrev?.reading ?? 0) || 0;
        const hasVirtual = r?.virtual !== undefined && r?.virtual !== null && !isNaN(Number(r.virtual));
        const isJustified = !!r?.isJustified;
        const excludedFromBill = !!r?.excludedFromBill;
        const isRead = currentReading > 0 || !!r?.isRollover || hasVirtual;

        let consumption = 0;
        if (r) {
          if (r.calculatedConsumption !== undefined && r.calculatedConsumption !== null && Number.isFinite(Number(r.calculatedConsumption))) {
            consumption = Math.max(0, Number(r.calculatedConsumption));
          } else if (hasVirtual) {
            consumption = Math.max(0, Number(r.virtual));
          } else if (currentReading > prevReading && prevReading > 0) {
            const mult = Number(r.constant ?? 1) || 1;
            const adj = Number(r.adjustment ?? 1) || 1;
            const fcm = options.utilityType === 'gas' ? Number(r.fcm ?? 1) || 1 : 1;
            consumption = (currentReading - prevReading) * mult * adj * fcm;
          }
        }

        const extraCost =
          (options.utilityType === 'gas' ? Number(r?.fluxoCost ?? 0) || 0 : 0) +
          (options.utilityType === 'gas' ? Number(r?.adjustmentAdd ?? 0) || 0 : 0);
        const rawCost = consumption * unitPrice + extraCost;
        const cost = excludedFromBill ? 0 : rawCost;

        if (!excludedFromBill) {
          tenantsConsumption += consumption;
          tenantsCost += cost;
        }
        if (isRead || isJustified) readCount += 1;

        const status = excludedFromBill
          ? 'Fora do SAP'
          : isJustified
            ? `Justificada (${r?.justificationReason || 'Sem consumo'})`
            : isRead
              ? 'Concluída'
              : 'Pendente';

        storeValues.set(store.id, {
          prevReading,
          currentReading,
          consumption,
          cost,
          status,
          note: r?.note || r?.justificationReason || '',
          isRead,
          excludedFromBill,
          isJustified
        });
      }
    }

    const commonConsumption = Math.max(0, totalConsumption - acConsumption - tenantsConsumption);
    const commonCost = commonConsumption * unitPrice;

    return {
      month,
      label: formatShortMonthLabel(month),
      hasData: !!bill && (totalBill > 0 || totalConsumption > 0 || readCount > 0),
      totalBill,
      totalConsumption,
      unitPrice,
      tenantsConsumption,
      tenantsCost,
      acConsumption,
      acCost,
      commonConsumption,
      commonCost,
      readCount,
      storeValues
    };
  });

  return { summaries, orderedStores };
}

function buildPeriodSummarySheet(
  options: MultiMonthExcelOptions,
  summaries: MonthSummaryData[]
): SheetSpec {
  const colWidths = [13, 17, 17, 14, 17, 16, 16, 17, 15, 16, 14];
  const lastCol = colLetter(colWidths.length - 1);
  const firstDataRow = 4;
  const lastDataRow = summaries.length > 0 ? firstDataRow + summaries.length - 1 : firstDataRow;
  const totalRowNum = 4 + summaries.length;
  const avgRowNum = totalRowNum + 1;

  const rows: SheetRow[] = [
    {
      height: 30,
      cells: Array.from({ length: colWidths.length }, (_, i) =>
        i === 0
          ? cStr(
              `◆ ShopRateio — Relatório Multi-Mês (${options.utilityLabel.toUpperCase()} • ${summaries.length} meses)`,
              'title'
            )
          : cStr('', 'title')
      )
    },
    {
      height: 19,
      cells: Array.from({ length: colWidths.length }, (_, i) =>
        i === 0
          ? cStr(
              `Período: ${options.months[0] || ''} até ${options.months[options.months.length - 1] || ''}  •  Emitido em ${new Date().toLocaleString('pt-BR')}  •  Com fórmulas dinâmicas`,
              'subtitle'
            )
          : cStr('', 'subtitle')
      )
    },
    {
      height: 26,
      cells: [
        cStr('Mês', 'headerDark'),
        cStr('Fatura Total (R$)', 'headerDepois'),
        cStr(`Consumo Conc. (${options.unit})`, 'headerDark'),
        cStr('Tarifa Unit.', 'headerDelta'),
        cStr('Total Lojistas (R$)', 'headerDepois'),
        cStr('Ar-Cond. (R$)', 'headerAntes'),
        cStr('Área Comum (R$)', 'headerAntes'),
        cStr('Total Fechado (R$)', 'headerDelta'),
        cStr('Resíduo (R$)', 'headerDelta'),
        cStr('Lojas Lidas', 'headerStatus'),
        cStr('Status', 'headerStatus')
      ]
    }
  ];

  summaries.forEach((s, idx) => {
    const r = firstDataRow + idx;
    const zebra = idx % 2 === 1;
    const balance = computeReconciliationBalance({
      totalBill: s.totalBill,
      tenantsCost: s.tenantsCost,
      acCost: s.acCost,
      commonAreaCost: s.commonCost
    });
    const statusLabel = !s.hasData ? 'Sem dados' : balance.isBalanced ? '✓ Fechado' : '⚠ Revisar';
    const statusStyle = !s.hasData ? 'statusPending' : balance.isBalanced ? 'kpiOk' : 'kpiAlert';

    rows.push({
      height: 20,
      cells: [
        cStr(s.label, zebra ? 'textCenterZebra' : 'textCenter'),
        cNum(s.totalBill, zebra ? 'brlZebra' : 'brl'),
        cNum(s.totalConsumption, zebra ? 'numZebra' : 'num'),
        cFormula(`IFERROR(B${r}/C${r},0)`, s.unitPrice, zebra ? 'brl4Zebra' : 'brl4'),
        cNum(s.tenantsCost, 'brlDepois'),
        cNum(s.acCost, 'brlAntes'),
        cNum(s.commonCost, 'brlAntes'),
        cFormula(`E${r}+F${r}+G${r}`, balance.sumDistributed, zebra ? 'brlZebra' : 'brl'),
        cFormula(`B${r}-H${r}`, balance.diffAmount, balance.isBalanced ? (zebra ? 'brlZebra' : 'brl') : 'varAlert'),
        cNum(s.readCount, zebra ? 'numZebra' : 'num'),
        cStr(statusLabel, statusStyle)
      ]
    });
  });

  const sumBill = summaries.reduce((a, b) => a + b.totalBill, 0);
  const sumCons = summaries.reduce((a, b) => a + b.totalConsumption, 0);
  const sumTenants = summaries.reduce((a, b) => a + b.tenantsCost, 0);
  const sumAc = summaries.reduce((a, b) => a + b.acCost, 0);
  const sumCommon = summaries.reduce((a, b) => a + b.commonCost, 0);
  const sumClosed = sumTenants + sumAc + sumCommon;
  const sumDiff = sumBill - sumClosed;
  const n = summaries.length || 1;
  const hasAny = summaries.length > 0;

  rows.push({
    height: 22,
    cells: [
      cStr('TOTAL PERÍODO', 'totalLabel'),
      hasAny ? cFormula(`SUM(B${firstDataRow}:B${lastDataRow})`, sumBill, 'totalBrl') : cNum(0, 'totalBrl'),
      hasAny ? cFormula(`SUM(C${firstDataRow}:C${lastDataRow})`, sumCons, 'totalNum') : cNum(0, 'totalNum'),
      cFormula(`IFERROR(B${totalRowNum}/C${totalRowNum},0)`, sumCons > 0 ? sumBill / sumCons : 0, 'totalBrl'),
      hasAny ? cFormula(`SUM(E${firstDataRow}:E${lastDataRow})`, sumTenants, 'totalBrl') : cNum(0, 'totalBrl'),
      hasAny ? cFormula(`SUM(F${firstDataRow}:F${lastDataRow})`, sumAc, 'totalBrl') : cNum(0, 'totalBrl'),
      hasAny ? cFormula(`SUM(G${firstDataRow}:G${lastDataRow})`, sumCommon, 'totalBrl') : cNum(0, 'totalBrl'),
      hasAny ? cFormula(`SUM(H${firstDataRow}:H${lastDataRow})`, sumClosed, 'totalBrl') : cNum(0, 'totalBrl'),
      hasAny ? cFormula(`SUM(I${firstDataRow}:I${lastDataRow})`, sumDiff, 'totalBrl') : cNum(0, 'totalBrl'),
      hasAny ? cFormula(`SUM(J${firstDataRow}:J${lastDataRow})`, summaries.reduce((a, b) => a + b.readCount, 0), 'totalNum') : cNum(0, 'totalNum'),
      cStr('—', 'totalLabel')
    ]
  });

  rows.push({
    height: 21,
    cells: [
      cStr('MÉDIA MENSAL', 'kpiLabel'),
      hasAny ? cFormula(`AVERAGE(B${firstDataRow}:B${lastDataRow})`, sumBill / n, 'brlAntes') : cNum(0, 'brlAntes'),
      hasAny ? cFormula(`AVERAGE(C${firstDataRow}:C${lastDataRow})`, sumCons / n, 'numAntes') : cNum(0, 'numAntes'),
      hasAny ? cFormula(`AVERAGE(D${firstDataRow}:D${lastDataRow})`, summaries.reduce((a, b) => a + b.unitPrice, 0) / n, 'brl4') : cNum(0, 'brl4'),
      hasAny ? cFormula(`AVERAGE(E${firstDataRow}:E${lastDataRow})`, sumTenants / n, 'brlAntes') : cNum(0, 'brlAntes'),
      hasAny ? cFormula(`AVERAGE(F${firstDataRow}:F${lastDataRow})`, sumAc / n, 'brlAntes') : cNum(0, 'brlAntes'),
      hasAny ? cFormula(`AVERAGE(G${firstDataRow}:G${lastDataRow})`, sumCommon / n, 'brlAntes') : cNum(0, 'brlAntes'),
      hasAny ? cFormula(`AVERAGE(H${firstDataRow}:H${lastDataRow})`, sumClosed / n, 'brlAntes') : cNum(0, 'brlAntes'),
      hasAny ? cFormula(`AVERAGE(I${firstDataRow}:I${lastDataRow})`, sumDiff / n, 'brlAntes') : cNum(0, 'brlAntes'),
      hasAny ? cFormula(`AVERAGE(J${firstDataRow}:J${lastDataRow})`, summaries.reduce((a, b) => a + b.readCount, 0) / n, 'numAntes') : cNum(0, 'numAntes'),
      cStr('—', 'kpiLabel')
    ]
  });

  return {
    name: 'Resumo Período',
    colWidths,
    rows,
    merges: [`A1:${lastCol}1`, `A2:${lastCol}2`],
    autoFilter: hasAny ? `A3:${lastCol}${lastDataRow}` : undefined,
    freeze: { ySplit: 3, topLeftCell: 'A4' },
    tabColor: 'FF1D4ED8'
  };
}

function buildEvolutionMatrixSheet(
  options: MultiMonthExcelOptions,
  summaries: MonthSummaryData[],
  orderedStores: Store[],
  mode: 'cost' | 'consumption'
): SheetSpec {
  const isCost = mode === 'cost';
  const monthCount = summaries.length;
  const colWidths = [
    11,
    13,
    28,
    ...summaries.map(() => 14),
    16,
    15,
    13
  ];
  const lastCol = colLetter(colWidths.length - 1);
  const firstMonthColIdx = 3;
  const lastMonthColIdx = 3 + monthCount - 1;
  const firstMonthCol = colLetter(firstMonthColIdx);
  const lastMonthCol = monthCount > 0 ? colLetter(lastMonthColIdx) : firstMonthCol;
  const prevMonthCol = monthCount >= 2 ? colLetter(lastMonthColIdx - 1) : '';
  const totalColIdx = 3 + monthCount;
  const avgColIdx = totalColIdx + 1;
  const varColIdx = totalColIdx + 2;

  const firstDataRow = 5;
  const lastDataRow = orderedStores.length > 0 ? firstDataRow + orderedStores.length - 1 : firstDataRow;
  const totalRowNum = 5 + orderedStores.length;

  const title = isCost
    ? `◆ Evolução de Custo (R$) — ${options.utilityLabel.toUpperCase()} (${monthCount} meses)`
    : `◆ Evolução de Consumo (${options.unit}) — ${options.utilityLabel.toUpperCase()} (${monthCount} meses)`;

  const row1: SheetRow = {
    height: 30,
    cells: Array.from({ length: colWidths.length }, (_, i) => (i === 0 ? cStr(title, 'title') : cStr('', 'title')))
  };
  const row2: SheetRow = {
    height: 18,
    cells: Array.from({ length: colWidths.length }, (_, i) =>
      i === 0
        ? cStr(`Período: ${options.months[0] || ''} a ${options.months[monthCount - 1] || ''}  •  VAR (%) compara o último mês vs. o penúltimo (regra ±30%).`, 'subtitle')
        : cStr('', 'subtitle')
    )
  };

  const groupCells: SheetCell[] = [
    cStr('DADOS DA LOJA', 'sectionDark'),
    cStr('', 'sectionDark'),
    cStr('', 'sectionDark'),
    ...summaries.map((_, i) =>
      cStr(i === 0 ? 'HISTÓRICO MENSAL' : '', isCost ? 'sectionDepois' : 'sectionAntes')
    ),
    cStr('CONSOLIDADO', 'sectionDelta'),
    cStr('', 'sectionDelta'),
    cStr('', 'sectionDelta')
  ];
  const headers: SheetCell[] = [
    cStr('LUC', 'headerDark'),
    cStr('Contrato', 'headerDark'),
    cStr('Nome da Loja', 'headerDark'),
    ...summaries.map(s => cStr(s.label, isCost ? 'headerDepois' : 'headerAntes')),
    cStr(isCost ? 'Total (R$)' : `Total (${options.unit})`, 'headerDelta'),
    cStr(isCost ? 'Média (R$)' : `Média (${options.unit})`, 'headerDelta'),
    cStr('VAR Últ.×Ant.', 'headerDelta')
  ];

  const dataRows: SheetRow[] = orderedStores.map((store, idx) => {
    const rNum = firstDataRow + idx;
    const zebra = idx % 2 === 1;
    const numStyle = isCost ? (zebra ? 'brlZebra' : 'brl') : zebra ? 'numZebra' : 'num';

    const monthValues = summaries.map(s => {
      const sv = s.storeValues.get(store.id);
      return sv ? (isCost ? sv.cost : sv.consumption) : 0;
    });
    const rowSum = monthValues.reduce((a, b) => a + b, 0);
    const rowAvg = monthCount > 0 ? rowSum / monthCount : 0;
    const lastVal = monthCount >= 1 ? monthValues[monthCount - 1] : 0;
    const prevVal = monthCount >= 2 ? monthValues[monthCount - 2] : 0;
    const varRatio = prevVal > 0 ? (lastVal - prevVal) / prevVal : 0;
    const highVar = isHighVariation(varRatio * 100, { thresholdPct: 30 });

    const cells: SheetCell[] = [
      cStr(store.luc, zebra ? 'textCenterZebra' : 'textCenter'),
      cStr(store.contrato || '—', zebra ? 'textCenterZebra' : 'textCenter'),
      cStr(store.name, zebra ? 'textZebra' : 'text'),
      ...monthValues.map(v => cNum(v, numStyle)),
      monthCount > 0
        ? cFormula(`SUM(${firstMonthCol}${rNum}:${lastMonthCol}${rNum})`, rowSum, isCost ? 'brlDepois' : 'numDepois')
        : cNum(0, isCost ? 'brlDepois' : 'numDepois'),
      monthCount > 0
        ? cFormula(`AVERAGE(${firstMonthCol}${rNum}:${lastMonthCol}${rNum})`, rowAvg, isCost ? 'brlAntes' : 'numAntes')
        : cNum(0, isCost ? 'brlAntes' : 'numAntes'),
      monthCount >= 2
        ? cFormula(`IF(${prevMonthCol}${rNum}>0,(${lastMonthCol}${rNum}-${prevMonthCol}${rNum})/${prevMonthCol}${rNum},0)`, varRatio, highVar ? 'varAlert' : 'varOk')
        : cNum(0, 'varOk')
    ];

    return { height: 20, cells };
  });

  const hasStores = orderedStores.length > 0;
  const colSums = summaries.map(s => (isCost ? s.tenantsCost : s.tenantsConsumption));
  const grandTotal = colSums.reduce((a, b) => a + b, 0);
  const grandAvg = monthCount > 0 ? grandTotal / monthCount : 0;
  const totalLast = monthCount >= 1 ? colSums[monthCount - 1] : 0;
  const totalPrev = monthCount >= 2 ? colSums[monthCount - 2] : 0;
  const totalVarRatio = totalPrev > 0 ? (totalLast - totalPrev) / totalPrev : 0;

  const totalCells: SheetCell[] = [
    cStr('TOTAL', 'totalLabel'),
    cStr('—', 'totalLabel'),
    cFormula(
      hasStores ? `COUNTA(A${firstDataRow}:A${lastDataRow})&" Lojas"` : '"0 Lojas"',
      `${orderedStores.length} Lojas`,
      'totalLabel',
      'str'
    ),
    ...summaries.map((_, i) => {
      const col = colLetter(firstMonthColIdx + i);
      return hasStores
        ? cFormula(`SUM(${col}${firstDataRow}:${col}${lastDataRow})`, colSums[i], isCost ? 'totalBrl' : 'totalNum')
        : cNum(0, isCost ? 'totalBrl' : 'totalNum');
    }),
    monthCount > 0
      ? cFormula(`SUM(${firstMonthCol}${totalRowNum}:${lastMonthCol}${totalRowNum})`, grandTotal, isCost ? 'totalBrl' : 'totalNum')
      : cNum(0, isCost ? 'totalBrl' : 'totalNum'),
    monthCount > 0
      ? cFormula(`AVERAGE(${firstMonthCol}${totalRowNum}:${lastMonthCol}${totalRowNum})`, grandAvg, isCost ? 'totalBrl' : 'totalNum')
      : cNum(0, isCost ? 'totalBrl' : 'totalNum'),
    monthCount >= 2
      ? cFormula(`IF(${prevMonthCol}${totalRowNum}>0,(${lastMonthCol}${totalRowNum}-${prevMonthCol}${totalRowNum})/${prevMonthCol}${totalRowNum},0)`, totalVarRatio, Math.abs(totalVarRatio) > 0.3 ? 'varAlert' : 'varOk')
      : cNum(0, 'varOk')
  ];

  const merges = [
    `A1:${lastCol}1`,
    `A2:${lastCol}2`,
    'A3:C3',
    monthCount > 0 ? `${firstMonthCol}3:${lastMonthCol}3` : 'D3:D3',
    `${colLetter(totalColIdx)}3:${colLetter(varColIdx)}3`
  ];

  return {
    name: isCost ? 'Evolução Custo (R$)' : `Evolução Consumo`,
    colWidths,
    rows: [row1, row2, { height: 19, cells: groupCells }, { height: 26, cells: headers }, ...dataRows, { height: 22, cells: totalCells }],
    merges,
    autoFilter: hasStores ? `A4:${lastCol}${lastDataRow}` : undefined,
    freeze: { xSplit: 3, ySplit: 4, topLeftCell: 'D5' },
    tabColor: isCost ? 'FF0F766E' : 'FF1D4ED8'
  };
}

function buildFlatBaseSheet(
  options: MultiMonthExcelOptions,
  summaries: MonthSummaryData[],
  orderedStores: Store[]
): SheetSpec {
  const colWidths = [12, 11, 13, 28, 14, 14, 14, 15, 20, 28];
  const lastCol = colLetter(colWidths.length - 1);

  const rows: SheetRow[] = [
    {
      height: 28,
      cells: Array.from({ length: colWidths.length }, (_, i) =>
        i === 0 ? cStr(`Base Detalhada — ${options.utilityLabel.toUpperCase()} (pronta para Tabela Dinâmica)`, 'title') : cStr('', 'title')
      )
    },
    {
      height: 18,
      cells: Array.from({ length: colWidths.length }, (_, i) =>
        i === 0 ? cStr('Uma linha por (Mês × Loja). Use os filtros abaixo para cruzar qualquer período ou lojista.', 'subtitle') : cStr('', 'subtitle')
      )
    },
    {
      height: 25,
      cells: [
        cStr('Mês', 'headerDark'),
        cStr('LUC', 'headerDark'),
        cStr('Contrato', 'headerDark'),
        cStr('Nome da Loja', 'headerDark'),
        cStr('Leitura Ant.', 'headerAntes'),
        cStr('Leitura Atual', 'headerDepois'),
        cStr(`Consumo (${options.unit})`, 'headerDepois'),
        cStr('Valor (R$)', 'headerDepois'),
        cStr('Status', 'headerStatus'),
        cStr('Observação', 'headerStatus')
      ]
    }
  ];

  let idx = 0;
  for (const s of summaries) {
    if (!s.hasData) continue;
    for (const store of orderedStores) {
      const sv = s.storeValues.get(store.id);
      if (!sv) continue;
      const zebra = idx % 2 === 1;
      idx++;
      const statusStyle = sv.excludedFromBill
        ? 'statusExcluded'
        : sv.isJustified
          ? 'statusJustified'
          : sv.isRead
            ? 'statusOk'
            : 'statusPending';

      rows.push({
        height: 19,
        cells: [
          cStr(s.month, zebra ? 'textCenterZebra' : 'textCenter'),
          cStr(store.luc, zebra ? 'textCenterZebra' : 'textCenter'),
          cStr(store.contrato || '—', zebra ? 'textCenterZebra' : 'textCenter'),
          cStr(store.name, zebra ? 'textZebra' : 'text'),
          cNum(sv.prevReading, 'numAntes'),
          cNum(sv.currentReading, 'numDepois'),
          cNum(sv.consumption, 'numDepois'),
          cNum(sv.cost, 'brlDepois'),
          cStr(sv.status, statusStyle),
          cStr(sv.note, zebra ? 'textZebra' : 'text')
        ]
      });
    }
  }

  return {
    name: 'Base Detalhada',
    colWidths,
    rows,
    merges: [`A1:${lastCol}1`, `A2:${lastCol}2`],
    autoFilter: idx > 0 ? `A3:${lastCol}${3 + idx}` : undefined,
    freeze: { ySplit: 3, topLeftCell: 'A4' },
    tabColor: 'FF4338CA'
  };
}

export async function buildMultiMonthPremiumXlsxBuffer(
  options: MultiMonthExcelOptions
): Promise<Uint8Array> {
  const { summaries, orderedStores } = buildMonthSummaries(options);
  const dashboard = buildStoreDashboardSheet(options, summaries, orderedStores, 5);
  const sheets: SheetSpec[] = [
    buildPeriodSummarySheet(options, summaries),
    buildEvolutionMatrixSheet(options, summaries, orderedStores, 'cost'),
    buildEvolutionMatrixSheet(options, summaries, orderedStores, 'consumption'),
    buildFlatBaseSheet(options, summaries, orderedStores),
    dashboard.sheet
  ];
  return packWorkbookSheets(sheets, dashboard.extraParts);
}
