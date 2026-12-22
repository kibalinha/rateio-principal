import { Injectable } from '@angular/core';
import { BillData, CostItem, UtilityType } from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { BillExportSnapshot } from './bill-export.facade';
import { computeReconciliationBalance } from './apportionment-engine.service';

export interface InteractiveHtmlComparisonParams {
  snapshot: BillExportSnapshot;
  bills: Record<string, BillData>;
}

interface MacroMetrics {
  month: string;
  monthLabel: string;
  totalBill: number;
  totalConsumption: number;
  unitPrice: number;
  totalDistributedCost: number;
  totalStoreConsumption: number;
  airConditioningConsumption: number;
  airConditioningCost: number;
  commonAreaConsumption: number;
  commonAreaCost: number;
  costItems: { name: string; value: number }[];
}

interface CostItemComparisonRow {
  name: string;
  prevValue: number;
  currValue: number;
  diffValue: number;
  diffPct: number | null;
}

interface StoreComparisonRow {
  luc: string;
  contrato: string;
  storeName: string;
  active: boolean;
  prevReading: number;
  currReading: number;
  prevConsumption: number;
  currConsumption: number;
  diffConsumption: number;
  diffConsumptionPct: number | null;
  prevCost: number;
  currCost: number;
  diffCost: number;
  diffCostPct: number | null;
  isRead: boolean;
  isJustified: boolean;
  justificationReason: string;
  hasAlert: boolean;
  alertTags: string[];
}

const MONTH_NAMES_PT_BR = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
] as const;

function getPreviousMonthKey(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return '';
  let y = parseInt(m[1], 10);
  let mo = parseInt(m[2], 10) - 1;
  if (mo < 1) {
    mo = 12;
    y -= 1;
  }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

function formatMonthLabelPt(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return month || 'N/D';
  const idx = parseInt(m[2], 10) - 1;
  return `${MONTH_NAMES_PT_BR[idx] || m[2]}/${m[1]}`;
}

function sumConsumptionInput(utilityType: UtilityType, ci: any): number {
  if (ci === null || ci === undefined) return 0;
  if (typeof ci === 'number') return Number.isFinite(ci) ? ci : 0;
  if (typeof ci === 'string') {
    const parsed = Number(ci.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof ci === 'object') {
    if (utilityType === 'luz') {
      return Number(ci.bss1 ?? 0) + Number(ci.bss2 ?? 0) + Number(ci.bss3 ?? 0) + Number(ci.bss4 ?? 0);
    }
    return Object.values(ci).reduce<number>((acc, v) => acc + (Number(v) || 0), 0);
  }
  return 0;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function calcPctChange(curr: number, prev: number): number | null {
  if (!Number.isFinite(prev) || prev === 0) return curr === 0 ? 0 : null;
  return ((curr - prev) / Math.abs(prev)) * 100;
}

@Injectable({
  providedIn: 'root'
})
export class InteractiveHtmlExportService {
  exportComparisonHtml(params: InteractiveHtmlComparisonParams): boolean {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') {
      throw new Error('Exportação HTML disponível apenas no navegador.');
    }

    const html = this.buildComparisonHtml(params);
    const { utilityType, month } = params.snapshot;
    const prevMonth = getPreviousMonthKey(month);
    const utilSlug = utilityType === 'luz' ? 'Eletrica' : utilityType === 'agua' ? 'Agua' : 'Gas';
    const fileName = `Comparativo_${utilSlug}_${month}_vs_${prevMonth || 'anterior'}.html`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    return true;
  }

  buildComparisonHtml(params: InteractiveHtmlComparisonParams): string {
    const { snapshot, bills } = params;
    const prevMonth = getPreviousMonthKey(snapshot.month);
    const prevBill = prevMonth ? bills[prevMonth] : undefined;

    const currentMacro: MacroMetrics = {
      month: snapshot.month,
      monthLabel: formatMonthLabelPt(snapshot.month),
      totalBill: snapshot.totalBill,
      totalConsumption: snapshot.totalConsumption,
      unitPrice: snapshot.unitPrice,
      totalDistributedCost: snapshot.totalDistributedCost,
      totalStoreConsumption: snapshot.totalStoreConsumption,
      airConditioningConsumption: snapshot.airConditioningConsumption,
      airConditioningCost: snapshot.airConditioningCost,
      commonAreaConsumption: snapshot.commonAreaConsumption,
      commonAreaCost: snapshot.commonAreaCost,
      costItems: (snapshot.costItems ?? []).map(i => ({ name: i.name, value: Number(i.value ?? 0) }))
    };

    const prevStoreConsSum = snapshot.tableData.reduce((s, r) => s + Number(r.prevConsumption ?? 0), 0);
    const prevStoreCostSum = snapshot.tableData.reduce((s, r) => s + Number(r.prevCost ?? 0), 0);

    const prevCostItems = (prevBill?.costItems ?? []).map((i: CostItem) => ({
      name: i.name,
      value: Number(i.value ?? 0)
    }));
    const prevCostItemsSum = prevCostItems.reduce((s, i) => s + i.value, 0);
    const prevTotalBill = prevBill?.manualBill !== undefined && prevBill?.manualBill !== null
      ? Number(prevBill.manualBill)
      : prevCostItemsSum > 0
        ? prevCostItemsSum
        : prevStoreCostSum;

    const prevTotalConsFromBill = prevBill?.manualConsumption !== undefined && prevBill?.manualConsumption !== null
      ? Number(prevBill.manualConsumption)
      : sumConsumptionInput(snapshot.utilityType, prevBill?.consumptionInput);
    const prevTotalCons = prevTotalConsFromBill > 0 ? prevTotalConsFromBill : prevStoreConsSum;
    const prevUnitPrice = prevTotalCons > 0 ? prevTotalBill / prevTotalCons : 0;
    const prevAcCons = Number(prevBill?.acInput ?? 0);
    const prevAcCost = prevAcCons * prevUnitPrice;
    const prevCommonCons = Math.max(0, prevTotalCons - prevAcCons - prevStoreConsSum);
    const prevCommonCost = Math.max(0, prevTotalBill - prevAcCost - prevStoreCostSum);

    const previousMacro: MacroMetrics = {
      month: prevMonth,
      monthLabel: formatMonthLabelPt(prevMonth),
      totalBill: prevTotalBill,
      totalConsumption: prevTotalCons,
      unitPrice: prevUnitPrice,
      totalDistributedCost: prevStoreCostSum,
      totalStoreConsumption: prevStoreConsSum,
      airConditioningConsumption: prevAcCons,
      airConditioningCost: prevAcCost,
      commonAreaConsumption: prevCommonCons,
      commonAreaCost: prevCommonCost,
      costItems: prevCostItems
    };

    const costComparison = this.buildCostItemsComparison(currentMacro.costItems, previousMacro.costItems);
    const storeComparison = this.buildStoreComparison(snapshot.tableData);

    const utilMeta = snapshot.utilityType === 'luz'
      ? { label: 'Energia Elétrica', unit: 'kWh', accent: '#f59e0b', accentSoft: 'rgba(245, 158, 11, 0.16)', badge: '⚡' }
      : snapshot.utilityType === 'agua'
        ? { label: 'Água & Esgoto', unit: 'm³', accent: '#38bdf8', accentSoft: 'rgba(56, 189, 248, 0.16)', badge: '💧' }
        : { label: 'Gás GLP', unit: 'm³', accent: '#fb923c', accentSoft: 'rgba(251, 146, 60, 0.16)', badge: '🔥' };

    const reconciliation = computeReconciliationBalance({
      totalBill: currentMacro.totalBill,
      tenantsCost: currentMacro.totalDistributedCost,
      acCost: currentMacro.airConditioningCost,
      commonAreaCost: currentMacro.commonAreaCost
    });

    const fmtBrlInline = (v: number) =>
      `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const reconciliationBannerHtml = reconciliation.needsAdjustmentLine
      ? `<section class="section reconciliation-banner ${reconciliation.isBalanced ? 'recon-balanced' : 'recon-warn'}" id="reconciliationBanner">
      <div>
        <strong>Ajuste de Arredondamento (Administração): ${escapeHtml(fmtBrlInline(reconciliation.suggestedAdminAdjustment))}</strong>
        <div class="subtitle">
          Resíduo de <strong>${escapeHtml(String(reconciliation.diffCents))} centavo(s)</strong> entre a fatura da concessionária (${escapeHtml(fmtBrlInline(reconciliation.totalBill))}) e o total rateado (${escapeHtml(fmtBrlInline(reconciliation.sumDistributed))}).
        </div>
      </div>
      <span class="pill ${reconciliation.isBalanced ? 'pill-down' : 'pill-warn'}">${reconciliation.isBalanced ? 'Tolerância OK' : 'Revisar Diferença'}</span>
    </section>`
      : `<section class="section reconciliation-banner recon-exact" id="reconciliationBanner">
      <div>
        <strong>Conciliação Exata com a Concessionária</strong>
        <div class="subtitle">
          Fatura (${escapeHtml(fmtBrlInline(reconciliation.totalBill))}) igual ao total rateado (${escapeHtml(fmtBrlInline(reconciliation.sumDistributed))}) — R$ 0,00 de resíduo.
        </div>
      </div>
      <span class="pill pill-down">✓ R$ 0,00</span>
    </section>`;

    const payload = {
      utilityType: snapshot.utilityType,
      utilMeta,
      generatedAt: new Date().toLocaleString('pt-BR'),
      currentMacro,
      previousMacro,
      reconciliation,
      hasPreviousBill: Boolean(prevBill || prevStoreConsSum > 0 || prevStoreCostSum > 0),
      costComparison,
      storeComparison
    };

    const title = `Comparativo ${utilMeta.label} — ${currentMacro.monthLabel} vs ${previousMacro.monthLabel}`;

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b1120;
      --surface: #111827;
      --surface-2: #1e293b;
      --border: #263244;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --accent: ${utilMeta.accent};
      --accent-soft: ${utilMeta.accentSoft};
      --up: #f87171;
      --up-bg: rgba(248, 113, 113, 0.14);
      --down: #34d399;
      --down-bg: rgba(52, 211, 153, 0.14);
      --warn: #fbbf24;
      --warn-bg: rgba(251, 191, 36, 0.14);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      background: radial-gradient(circle at top right, rgba(30, 41, 59, 0.45), transparent 55%), var(--bg);
      color: var(--text);
      line-height: 1.45;
    }
    .container { max-width: 1440px; margin: 0 auto; padding: 24px 20px 60px; }
    .header {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 20px 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, .28);
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-icon {
      width: 44px; height: 44px; border-radius: 12px;
      background: var(--accent-soft); color: var(--accent);
      display: grid; place-items: center; font-size: 22px;
      border: 1px solid rgba(255, 255, 255, .08);
    }
    h1 { margin: 0; font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
    .subtitle { font-size: 13px; color: var(--muted); margin-top: 2px; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn {
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      padding: 8px 14px;
      border-radius: 10px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all .15s;
    }
    .btn:hover { background: #293548; }
    .btn-primary { background: var(--accent); color: #0b1120; border-color: var(--accent); }
    .btn-primary:hover { filter: brightness(1.08); }

    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 14px;
      margin-top: 18px;
    }
    .kpi-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 16px;
      box-shadow: 0 1px 2px rgba(15, 23, 42, .03);
    }
    .kpi-label { font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--muted); letter-spacing: .04em; }
    .kpi-value { font-size: 22px; font-weight: 800; margin-top: 6px; font-variant-numeric: tabular-nums; }
    .kpi-sub { font-size: 12px; color: var(--muted); margin-top: 4px; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .pill {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700;
      font-variant-numeric: tabular-nums; white-space: nowrap;
    }
    .pill-up { background: var(--up-bg); color: var(--up); }
    .pill-down { background: var(--down-bg); color: var(--down); }
    .pill-flat { background: var(--surface-2); color: var(--muted); }
    .pill-warn { background: var(--warn-bg); color: var(--warn); }
    .section.reconciliation-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      padding: 14px 18px;
      font-size: 13px;
    }
    .section.recon-exact, .section.recon-balanced { border-color: rgba(52, 211, 153, 0.35); }
    .section.recon-warn { border-color: rgba(251, 191, 36, 0.45); background: linear-gradient(90deg, rgba(251, 191, 36, 0.08), var(--surface)); }

    .section {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 20px;
      margin-top: 18px;
      box-shadow: 0 1px 2px rgba(15, 23, 42, .03);
    }
    .section-title { font-size: 15px; font-weight: 800; margin: 0 0 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 18px; margin-top: 18px; }
    .two-col .section { margin-top: 0; }

    .bar-row { margin-bottom: 12px; }
    .bar-head { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; margin-bottom: 4px; }
    .bar-track { height: 10px; background: var(--surface-2); border-radius: 999px; overflow: hidden; display: flex; }
    .bar-fill-curr { background: var(--accent); height: 100%; }
    .bar-fill-prev { background: #94a3b8; height: 100%; }

    .controls {
      display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between;
      margin-bottom: 14px;
    }
    .search-box {
      padding: 8px 12px; border: 1px solid var(--border); border-radius: 10px;
      background: var(--bg); color: var(--text);
      font-size: 13px; min-width: 260px; flex: 1; max-width: 380px; outline: none;
    }
    .search-box::placeholder { color: var(--muted); }
    .search-box:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
    .filter-pills { display: flex; flex-wrap: wrap; gap: 6px; }
    .filter-btn {
      border: 1px solid var(--border); background: var(--surface-2); color: var(--muted);
      padding: 6px 11px; border-radius: 999px; font-size: 12px; font-weight: 700; cursor: pointer;
    }
    .filter-btn.active { background: var(--accent); color: #0b1120; border-color: var(--accent); }

    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
    thead th {
      background: var(--surface-2); color: var(--muted); font-weight: 800; text-transform: uppercase;
      font-size: 10.5px; letter-spacing: .04em; padding: 10px 10px; text-align: right;
      border-bottom: 1px solid var(--border); white-space: nowrap; cursor: pointer; user-select: none;
      position: sticky; top: 0;
    }
    thead th.left { text-align: left; }
    thead th:hover { color: var(--text); }
    tbody td { padding: 9px 10px; border-bottom: 1px solid var(--border); text-align: right; white-space: nowrap; }
    tbody td.left { text-align: left; white-space: normal; min-width: 170px; }
    tbody tr:hover { background: rgba(30, 41, 59, 0.55); }
    tfoot td {
      background: var(--surface-2); font-weight: 800; padding: 10px; border-top: 2px solid var(--border);
      text-align: right; white-space: nowrap;
    }
    tfoot td.left { text-align: left; }
    .tag { display: inline-block; padding: 1px 6px; border-radius: 6px; font-size: 10px; font-weight: 700; margin-left: 4px; }

    @media print {
      :root {
        color-scheme: light;
        --bg: #ffffff;
        --surface: #ffffff;
        --surface-2: #f1f5f9;
        --border: #e2e8f0;
        --text: #0f172a;
        --muted: #475569;
      }
      .actions, .controls { display: none !important; }
      body { background: #fff; color: #0f172a; }
      .container { padding: 0; }
      .section, .header, .kpi-card { box-shadow: none; break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="header">
      <div class="brand">
        <div class="brand-icon">${utilMeta.badge}</div>
        <div>
          <h1>Relatório Comparativo Interativo — ${escapeHtml(utilMeta.label)}</h1>
          <div class="subtitle">
            Comparando <strong>${escapeHtml(currentMacro.monthLabel)}</strong> com <strong>${escapeHtml(previousMacro.monthLabel)}</strong> • Gerado em ${escapeHtml(payload.generatedAt)}
          </div>
        </div>
      </div>
      <div class="actions">
        <button class="btn" id="btnExportCsv" type="button">📥 Exportar CSV Filtrado</button>
        <button class="btn btn-primary" onclick="window.print()" type="button">🖨️ Imprimir / PDF</button>
      </div>
    </header>

    <section class="kpi-grid" id="kpiGrid"></section>

    ${reconciliationBannerHtml}

    <div class="two-col">
      <section class="section">
        <h2 class="section-title">Composição do Rateio (${escapeHtml(currentMacro.monthLabel)} vs ${escapeHtml(previousMacro.monthLabel)})</h2>
        <div id="compositionBars"></div>
      </section>
      <section class="section">
        <h2 class="section-title">Maiores Variações de Consumo (Lojas)</h2>
        <div id="topMovers"></div>
      </section>
    </div>

    <section class="section">
      <h2 class="section-title">
        <span>Comparativo de Itens da Fatura (Concessionária / Despesas)</span>
        <span class="subtitle" id="costItemsCount"></span>
      </h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th class="left">Descrição do Item</th>
              <th>${escapeHtml(previousMacro.monthLabel)}</th>
              <th>${escapeHtml(currentMacro.monthLabel)}</th>
              <th>Diferença (R$)</th>
              <th>Variação (%)</th>
            </tr>
          </thead>
          <tbody id="costItemsBody"></tbody>
          <tfoot id="costItemsFoot"></tfoot>
        </table>
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">
        <span>Comparativo Detalhado Loja a Loja</span>
        <span class="subtitle" id="storesCountLabel"></span>
      </h2>
      <div class="controls">
        <input type="search" id="searchInput" class="search-box" placeholder="Buscar por LUC, Contrato ou Nome da Loja..." />
        <div class="filter-pills" id="filterPills">
          <button type="button" class="filter-btn active" data-filter="all">Todas</button>
          <button type="button" class="filter-btn" data-filter="up20">Alta &gt; 20%</button>
          <button type="button" class="filter-btn" data-filter="down20">Queda &gt; 20%</button>
          <button type="button" class="filter-btn" data-filter="alerts">Com Alertas</button>
          <button type="button" class="filter-btn" data-filter="zero">Consumo Zero</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr id="storesHeadRow">
              <th class="left" data-sort="luc">LUC</th>
              <th class="left" data-sort="storeName">Loja / Contrato</th>
              <th data-sort="prevReading">Leit. Ant.</th>
              <th data-sort="currReading">Leit. Atual</th>
              <th data-sort="prevConsumption">Cons. Ant. (${escapeHtml(utilMeta.unit)})</th>
              <th data-sort="currConsumption">Cons. Atual (${escapeHtml(utilMeta.unit)})</th>
              <th data-sort="diffConsumption">Δ Consumo</th>
              <th data-sort="prevCost">Custo Ant.</th>
              <th data-sort="currCost">Custo Atual</th>
              <th data-sort="diffCost">Δ Custo (R$)</th>
              <th data-sort="diffCostPct">Var (%)</th>
            </tr>
          </thead>
          <tbody id="storesBody"></tbody>
          <tfoot id="storesFoot"></tfoot>
        </table>
      </div>
    </section>
  </div>

  <script>
    const DATA = ${safeJsonForScript(payload)};
    const fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
    const fmtNum = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const fmtInt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
    const unit = DATA.utilMeta.unit;

    function esc(s) {
      return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }
    function pctPill(pct, inverseGood = false) {
      if (pct === null || !Number.isFinite(pct)) return '<span class="pill pill-flat">N/D</span>';
      if (Math.abs(pct) < 0.05) return '<span class="pill pill-flat">0,0%</span>';
      const isUp = pct > 0;
      const cls = isUp ? (inverseGood ? 'pill-down' : 'pill-up') : (inverseGood ? 'pill-up' : 'pill-down');
      const arrow = isUp ? '▲' : '▼';
      return '<span class="pill ' + cls + '">' + arrow + ' ' + (isUp ? '+' : '') + fmtNum.format(pct) + '%</span>';
    }
    function pctDiff(curr, prev) {
      if (!prev) return curr === 0 ? 0 : null;
      return ((curr - prev) / Math.abs(prev)) * 100;
    }

    function renderKpis() {
      const c = DATA.currentMacro, p = DATA.previousMacro;
      const cards = [
        { label: 'Fatura Total Concessionária', curr: fmtBRL.format(c.totalBill), prev: fmtBRL.format(p.totalBill), pct: pctDiff(c.totalBill, p.totalBill) },
        { label: 'Consumo Total (' + unit + ')', curr: fmtInt.format(c.totalConsumption) + ' ' + unit, prev: fmtInt.format(p.totalConsumption) + ' ' + unit, pct: pctDiff(c.totalConsumption, p.totalConsumption) },
        { label: 'Tarifa Unitária (R$/' + unit + ')', curr: fmtBRL.format(c.unitPrice), prev: fmtBRL.format(p.unitPrice), pct: pctDiff(c.unitPrice, p.unitPrice) },
        { label: 'Rateado Lojistas (R$)', curr: fmtBRL.format(c.totalDistributedCost), prev: fmtBRL.format(p.totalDistributedCost), pct: pctDiff(c.totalDistributedCost, p.totalDistributedCost) },
        { label: 'Consumo Lojistas (' + unit + ')', curr: fmtInt.format(c.totalStoreConsumption) + ' ' + unit, prev: fmtInt.format(p.totalStoreConsumption) + ' ' + unit, pct: pctDiff(c.totalStoreConsumption, p.totalStoreConsumption) },
        { label: 'Áreas Comuns (R$)', curr: fmtBRL.format(c.commonAreaCost), prev: fmtBRL.format(p.commonAreaCost), pct: pctDiff(c.commonAreaCost, p.commonAreaCost) }
      ];
      document.getElementById('kpiGrid').innerHTML = cards.map(k =>
        '<div class="kpi-card">' +
          '<div class="kpi-label">' + esc(k.label) + '</div>' +
          '<div class="kpi-value">' + esc(k.curr) + '</div>' +
          '<div class="kpi-sub"><span>Ant.: ' + esc(k.prev) + '</span>' + pctPill(k.pct) + '</div>' +
        '</div>'
      ).join('');
    }

    function renderComposition() {
      const c = DATA.currentMacro, p = DATA.previousMacro;
      const maxCost = Math.max(c.totalBill, p.totalBill, 1);
      const rows = [
        { name: 'Lojistas (Incorridos)', curr: c.totalDistributedCost, prev: p.totalDistributedCost },
        { name: 'Áreas Comuns', curr: c.commonAreaCost, prev: p.commonAreaCost }
      ];
      if (c.airConditioningCost > 0 || p.airConditioningCost > 0) {
        rows.push({ name: 'Ar Condicionado', curr: c.airConditioningCost, prev: p.airConditioningCost });
      }
      document.getElementById('compositionBars').innerHTML = rows.map(r => {
        const wCurr = Math.min(100, (r.curr / maxCost) * 100);
        const wPrev = Math.min(100, (r.prev / maxCost) * 100);
        return '<div class="bar-row">' +
          '<div class="bar-head"><span>' + esc(r.name) + '</span><span>' + fmtBRL.format(r.curr) + ' <small style="color:var(--muted)">(Ant: ' + fmtBRL.format(r.prev) + ')</small></span></div>' +
          '<div class="bar-track"><div class="bar-fill-curr" style="width:' + wCurr.toFixed(1) + '%"></div></div>' +
          '<div class="bar-track" style="margin-top:3px;height:6px"><div class="bar-fill-prev" style="width:' + wPrev.toFixed(1) + '%"></div></div>' +
        '</div>';
      }).join('');
    }

    function renderTopMovers() {
      const withDiff = DATA.storeComparison.filter(s => s.diffConsumption !== 0);
      const up = [...withDiff].sort((a,b) => b.diffConsumption - a.diffConsumption).slice(0, 4);
      const down = [...withDiff].sort((a,b) => a.diffConsumption - b.diffConsumption).slice(0, 4);
      const itemHtml = (s) => '<div style="display:flex;justify-content:space-between;align-items:center;padding:5px 0;border-bottom:1px solid var(--border);font-size:12px;">' +
        '<span><strong>' + esc(s.luc) + '</strong> ' + esc(s.storeName) + '</span>' +
        '<span style="display:flex;align-items:center;gap:6px;">' +
          '<span>' + (s.diffConsumption > 0 ? '+' : '') + fmtInt.format(s.diffConsumption) + ' ' + unit + '</span>' +
          pctPill(s.diffConsumptionPct) +
        '</span></div>';
      document.getElementById('topMovers').innerHTML =
        '<div style="font-size:11px;font-weight:800;color:var(--up);margin-bottom:4px;">MAIORES ALTAS</div>' +
        (up.length ? up.map(itemHtml).join('') : '<div class="subtitle">Sem altas registradas.</div>') +
        '<div style="font-size:11px;font-weight:800;color:var(--down);margin:12px 0 4px;">MAIORES QUEDAS</div>' +
        (down.length ? down.map(itemHtml).join('') : '<div class="subtitle">Sem quedas registradas.</div>');
    }

    function renderCostItems() {
      const items = DATA.costComparison;
      document.getElementById('costItemsCount').textContent = items.length + ' item(ns)';
      let sumPrev = 0, sumCurr = 0;
      document.getElementById('costItemsBody').innerHTML = items.length ? items.map(i => {
        sumPrev += i.prevValue; sumCurr += i.currValue;
        return '<tr>' +
          '<td class="left">' + esc(i.name) + '</td>' +
          '<td>' + fmtBRL.format(i.prevValue) + '</td>' +
          '<td><strong>' + fmtBRL.format(i.currValue) + '</strong></td>' +
          '<td>' + (i.diffValue > 0 ? '+' : '') + fmtBRL.format(i.diffValue) + '</td>' +
          '<td>' + pctPill(i.diffPct) + '</td>' +
        '</tr>';
      }).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:16px;">Nenhum item de custo detalhado neste mês.</td></tr>';
      const totDiff = sumCurr - sumPrev;
      document.getElementById('costItemsFoot').innerHTML =
        '<tr><td class="left">TOTAL DOS ITENS</td><td>' + fmtBRL.format(sumPrev) + '</td><td>' + fmtBRL.format(sumCurr) + '</td><td>' + (totDiff > 0 ? '+' : '') + fmtBRL.format(totDiff) + '</td><td>' + pctPill(pctDiff(sumCurr, sumPrev)) + '</td></tr>';
    }

    let activeFilter = 'all';
    let searchTerm = '';
    let sortKey = 'currCost';
    let sortDir = -1;

    function getFilteredStores() {
      const q = searchTerm.trim().toLowerCase();
      return DATA.storeComparison.filter(s => {
        if (q && !(s.luc.toLowerCase().includes(q) || s.storeName.toLowerCase().includes(q) || s.contrato.toLowerCase().includes(q))) {
          return false;
        }
        if (activeFilter === 'up20') return (s.diffConsumptionPct ?? 0) > 20 || (s.diffCostPct ?? 0) > 20;
        if (activeFilter === 'down20') return (s.diffConsumptionPct ?? 0) < -20 || (s.diffCostPct ?? 0) < -20;
        if (activeFilter === 'alerts') return s.hasAlert;
        if (activeFilter === 'zero') return s.currConsumption === 0;
        return true;
      }).sort((a, b) => {
        const va = a[sortKey], vb = b[sortKey];
        if (typeof va === 'string' || typeof vb === 'string') {
          return String(va ?? '').localeCompare(String(vb ?? ''), 'pt-BR') * sortDir;
        }
        return ((Number(va ?? -Infinity) - Number(vb ?? -Infinity)) * sortDir);
      });
    }

    function renderStores() {
      const list = getFilteredStores();
      document.getElementById('storesCountLabel').textContent = list.length + ' de ' + DATA.storeComparison.length + ' loja(s)';
      let sPrevCons = 0, sCurrCons = 0, sPrevCost = 0, sCurrCost = 0;
      document.getElementById('storesBody').innerHTML = list.map(s => {
        sPrevCons += s.prevConsumption; sCurrCons += s.currConsumption;
        sPrevCost += s.prevCost; sCurrCost += s.currCost;
        const tags = s.alertTags.map(t => '<span class="tag pill-warn">' + esc(t) + '</span>').join('');
        return '<tr>' +
          '<td class="left"><strong>' + esc(s.luc) + '</strong></td>' +
          '<td class="left"><div><strong>' + esc(s.storeName) + '</strong>' + tags + '</div><div style="font-size:10.5px;color:var(--muted)">Contrato: ' + esc(s.contrato || '-') + (s.justificationReason ? ' • ' + esc(s.justificationReason) : '') + '</div></td>' +
          '<td>' + fmtInt.format(s.prevReading) + '</td>' +
          '<td>' + fmtInt.format(s.currReading) + '</td>' +
          '<td>' + fmtInt.format(s.prevConsumption) + '</td>' +
          '<td><strong>' + fmtInt.format(s.currConsumption) + '</strong></td>' +
          '<td>' + (s.diffConsumption > 0 ? '+' : '') + fmtInt.format(s.diffConsumption) + '</td>' +
          '<td>' + fmtBRL.format(s.prevCost) + '</td>' +
          '<td><strong>' + fmtBRL.format(s.currCost) + '</strong></td>' +
          '<td>' + (s.diffCost > 0 ? '+' : '') + fmtBRL.format(s.diffCost) + '</td>' +
          '<td>' + pctPill(s.diffCostPct) + '</td>' +
        '</tr>';
      }).join('');
      const dCons = sCurrCons - sPrevCons, dCost = sCurrCost - sPrevCost;
      document.getElementById('storesFoot').innerHTML =
        '<tr>' +
          '<td class="left" colspan="4">TOTAIS DO FILTRO (' + list.length + ' lojas)</td>' +
          '<td>' + fmtInt.format(sPrevCons) + '</td>' +
          '<td>' + fmtInt.format(sCurrCons) + '</td>' +
          '<td>' + (dCons > 0 ? '+' : '') + fmtInt.format(dCons) + '</td>' +
          '<td>' + fmtBRL.format(sPrevCost) + '</td>' +
          '<td>' + fmtBRL.format(sCurrCost) + '</td>' +
          '<td>' + (dCost > 0 ? '+' : '') + fmtBRL.format(dCost) + '</td>' +
          '<td>' + pctPill(pctDiff(sCurrCost, sPrevCost)) + '</td>' +
        '</tr>';
    }

    document.getElementById('searchInput').addEventListener('input', e => {
      searchTerm = e.target.value;
      renderStores();
    });
    document.getElementById('filterPills').addEventListener('click', e => {
      const btn = e.target.closest('button[data-filter]');
      if (!btn) return;
      activeFilter = btn.dataset.filter;
      document.querySelectorAll('#filterPills .filter-btn').forEach(b => b.classList.toggle('active', b === btn));
      renderStores();
    });
    document.getElementById('storesHeadRow').addEventListener('click', e => {
      const th = e.target.closest('th[data-sort]');
      if (!th) return;
      const key = th.dataset.sort;
      if (sortKey === key) sortDir *= -1;
      else { sortKey = key; sortDir = (key === 'luc' || key === 'storeName') ? 1 : -1; }
      renderStores();
    });
    document.getElementById('btnExportCsv').addEventListener('click', () => {
      const list = getFilteredStores();
      const headers = ['LUC','Contrato','Loja','Leitura_Anterior','Leitura_Atual','Consumo_Anterior','Consumo_Atual','Dif_Consumo','Custo_Anterior','Custo_Atual','Dif_Custo','Var_Pct'];
      const lines = [headers.join(';')].concat(list.map(s => [
        s.luc, s.contrato, '"' + s.storeName.replace(/"/g,'""') + '"',
        s.prevReading, s.currReading, s.prevConsumption, s.currConsumption, s.diffConsumption,
        s.prevCost.toFixed(2), s.currCost.toFixed(2), s.diffCost.toFixed(2),
        s.diffCostPct === null ? '' : s.diffCostPct.toFixed(2)
      ].join(';')));
      const blob = new Blob(['\\uFEFF' + lines.join('\\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'comparativo_filtrado_' + DATA.currentMacro.month + '.csv'; a.click();
      URL.revokeObjectURL(url);
    });

    renderKpis();
    renderComposition();
    renderTopMovers();
    renderCostItems();
    renderStores();
  </script>
</body>
</html>`;
  }

  private buildCostItemsComparison(
    currItems: { name: string; value: number }[],
    prevItems: { name: string; value: number }[]
  ): CostItemComparisonRow[] {
    const map = new Map<string, { name: string; prevValue: number; currValue: number }>();
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

    for (const p of prevItems) {
      const k = norm(p.name);
      const ex = map.get(k) ?? { name: p.name.trim(), prevValue: 0, currValue: 0 };
      ex.prevValue += Number(p.value ?? 0);
      map.set(k, ex);
    }
    for (const c of currItems) {
      const k = norm(c.name);
      const ex = map.get(k) ?? { name: c.name.trim(), prevValue: 0, currValue: 0 };
      ex.currValue += Number(c.value ?? 0);
      map.set(k, ex);
    }

    return Array.from(map.values()).map(item => ({
      name: item.name,
      prevValue: item.prevValue,
      currValue: item.currValue,
      diffValue: item.currValue - item.prevValue,
      diffPct: calcPctChange(item.currValue, item.prevValue)
    }));
  }

  private buildStoreComparison(rows: BillTableRow[]): StoreComparisonRow[] {
    return rows.map(r => {
      const prevCons = Number(r.prevConsumption ?? 0);
      const currCons = Number(r.consumption ?? 0);
      const prevCost = Number(r.prevCost ?? 0);
      const currCost = Number(r.cost ?? 0);
      const alertTags: string[] = [];
      if (r.isNegative) alertTags.push('Negativa');
      if (r.isHugeTypoJump) alertTags.push('Salto Bruto');
      if (r.isAtypicalJump) alertTags.push('Atípica');
      if (r.isZeroActive) alertTags.push('Ativa Zerada');
      if (r.isJustified) alertTags.push('Justificada');

      return {
        luc: r.luc,
        contrato: r.contrato ?? '',
        storeName: r.storeName,
        active: r.active,
        prevReading: Number(r.prevReading ?? 0),
        currReading: Number(r.currentReading ?? 0),
        prevConsumption: prevCons,
        currConsumption: currCons,
        diffConsumption: currCons - prevCons,
        diffConsumptionPct: calcPctChange(currCons, prevCons),
        prevCost,
        currCost,
        diffCost: currCost - prevCost,
        diffCostPct: calcPctChange(currCost, prevCost),
        isRead: Boolean(r.isRead),
        isJustified: Boolean(r.isJustified),
        justificationReason: r.justificationReason ?? '',
        hasAlert: Boolean(r.hasSuspiciousAlert || r.isNegative || r.isHugeTypoJump || r.isAtypicalJump || r.isZeroActive),
        alertTags
      };
    });
  }
}
