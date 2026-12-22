import { Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as XLSX from 'xlsx';

import { Store, UtilityType, ExcelImportRowPreview } from '../models';
import { normalizeLuc, normalizeContract, normalizeStoreName } from '../services/store.service';
import { calculateReadingDifference } from '../services/apportionment-engine.service';

export interface ExcelImportStats {
  total: number;
  matched: number;
  willLink: number;
  willCreate: number;
  unmatched: number;
  readyToImport: number;
  withReading: number;
  missingPrevBaselineCount: number;
}

export interface ExcelImportUtilityAccent {
  emoji: string;
  label: string;
  iconBox: string;
  badge: string;
}

export function getExcelImportUtilityAccent(utilityType: UtilityType): ExcelImportUtilityAccent {
  if (utilityType === 'agua') {
    return {
      emoji: '💧',
      label: 'Água',
      iconBox: 'bg-sky-50 dark:bg-sky-950/60 border-sky-200 dark:border-sky-800 text-sky-600 dark:text-sky-400',
      badge: 'bg-sky-50 dark:bg-sky-950/60 border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300'
    };
  }
  if (utilityType === 'gas') {
    return {
      emoji: '🔥',
      label: 'Gás',
      iconBox: 'bg-orange-50 dark:bg-orange-950/60 border-orange-200 dark:border-orange-800 text-orange-600 dark:text-orange-400',
      badge: 'bg-orange-50 dark:bg-orange-950/60 border-orange-200 dark:border-orange-800 text-orange-700 dark:text-orange-300'
    };
  }
  return {
    emoji: '⚡',
    label: 'Energia',
    iconBox: 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-600 dark:text-amber-400',
    badge: 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
  };
}

export function parseExcelNumber(val: any, isFactorField: boolean = false): number {
  if (val === undefined || val === null || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  let str = String(val).trim().replace(/[^\d.,-]/g, '');
  if (!str || str === '-') return 0;
  if (str.includes(',') && str.includes('.')) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(str)) {
    const dotCount = (str.match(/\./g) || []).length;
    const firstPart = str.split('.')[0].replace('-', '');
    // Em campos de fator/ajuste (ex: Ajuste (x) = 1.266, FCM = 1.073), 1 ponto decimal não é separador de milhar
    if (firstPart !== '0' && (!isFactorField || dotCount > 1)) {
      str = str.replace(/\./g, '');
    }
  } else if (str.includes(',')) {
    str = str.replace(',', '.');
  }
  const parsed = parseFloat(str);
  return isNaN(parsed) ? 0 : parsed;
}

export function parseExcelOptionalNumber(val: any): number | undefined {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'number') return isNaN(val) ? undefined : val;
  const rawStr = String(val).trim();
  if (rawStr === '' || rawStr === '-' || rawStr === '—') return undefined;
  let clean = rawStr.replace(/[^\d.,-]/g, '');
  if (!clean || clean === '-') return undefined;
  if (clean.includes(',') && clean.includes('.')) {
    if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
      clean = clean.replace(/\./g, '').replace(',', '.');
    } else {
      clean = clean.replace(/,/g, '');
    }
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(clean)) {
    const firstPart = clean.split('.')[0].replace('-', '');
    if (firstPart !== '0') {
      clean = clean.replace(/\./g, '');
    }
  } else if (clean.includes(',')) {
    clean = clean.replace(',', '.');
  }
  const parsed = parseFloat(clean);
  return isNaN(parsed) ? undefined : parsed;
}

function normalizeMatchKey(s: any): string {
  return String(s || '').toLowerCase().trim().replace(/[^a-z0-9]/gi, '');
}

function findMatchInPool(
  pool: Store[],
  rawLucVal: string,
  rawNameVal: string,
  normLucVal: string,
  normContrVal: string,
  normMeterVal: string,
  normNameVal: string,
  allowFuzzyName: boolean
): Store | undefined {
  if (pool.length === 0) return undefined;
  return (
    (normLucVal && normContrVal
      ? pool.find(s => normalizeLuc(s.luc) === normLucVal && normalizeContract(s.contrato) === normContrVal)
      : undefined) ||
    (normContrVal
      ? pool.find(s => normalizeContract(s.contrato) === normContrVal)
      : undefined) ||
    (normMeterVal
      ? pool.find(s => s.meterNumber && normalizeMatchKey(s.meterNumber) === normMeterVal)
      : undefined) ||
    (normLucVal
      ? pool.find(s => normalizeLuc(s.luc) === normLucVal)
      : undefined) ||
    (normNameVal
      ? pool.find(s => normalizeStoreName(s.name) === normNameVal)
      : undefined) ||
    (allowFuzzyName
      ? pool.find(s => {
          const sContr = s.contrato ? normalizeMatchKey(s.contrato) : '';
          const sMeter = s.meterNumber ? normalizeMatchKey(s.meterNumber) : '';
          const sName = normalizeStoreName(s.name);
          const rawLucKey = normalizeMatchKey(rawLucVal);

          if (rawLucKey) {
            if (sContr && sContr === rawLucKey) return true;
            if (sMeter && sMeter === rawLucKey) return true;
            if (sName && sName === normalizeStoreName(rawLucVal)) return true;
            if (rawLucVal.length >= 3 && s.name && s.name.toLowerCase().includes(rawLucVal.toLowerCase())) return true;
          }
          if (rawNameVal.length >= 3 && s.name && s.name.toLowerCase().includes(rawNameVal.toLowerCase())) return true;
          return false;
        })
      : undefined)
  );
}

export function analyzeExcelImportRows(params: {
  rows: Record<string, any>[];
  mappings: Record<string, string>;
  utilityStores: Store[];
  allCatalogStores: Store[];
  prevReadings: Map<string, { reading: number; consumption: number }>;
  utilityType: UtilityType;
  utilityLabel: string;
  unit: string;
  selectedMonth: string;
  allowAutoCreate: boolean;
}): ExcelImportRowPreview[] {
  const {
    rows,
    mappings,
    utilityStores,
    allCatalogStores,
    prevReadings,
    utilityType: type,
    utilityLabel,
    unit,
    selectedMonth,
    allowAutoCreate
  } = params;

  if (rows.length === 0) return [];

  return rows.map((rawRow, idx) => {
    const rawLucVal = mappings.luc ? String(rawRow[mappings.luc] ?? '').trim() : '';
    const rawNameVal = mappings.storeName ? String(rawRow[mappings.storeName] ?? '').trim() : '';
    const rawContratoVal = mappings.contrato ? String(rawRow[mappings.contrato] ?? '').trim() : '';
    const rawMeterVal = mappings.meterNumber ? String(rawRow[mappings.meterNumber] ?? '').trim() : '';
    const rawReadingVal = mappings.reading ? rawRow[mappings.reading] : '';
    const reading = parseExcelNumber(rawReadingVal);

    const normLucVal = normalizeLuc(rawLucVal);
    const normContrVal = normalizeContract(rawContratoVal);
    const normMeterVal = normalizeMatchKey(rawMeterVal);
    const normNameVal = normalizeStoreName(rawNameVal);

    // Camada 1: Loja já cadastrada nesta utilidade
    const matchedStore = findMatchInPool(
      utilityStores, rawLucVal, rawNameVal, normLucVal, normContrVal, normMeterVal, normNameVal, true
    );

    // Camada 2: Loja já existe no catálogo geral (ex: Luz/Água), pronta para vincular a esta utilidade
    let catalogStore: Store | undefined;
    if (!matchedStore && allCatalogStores.length > 0) {
      const activePool = allCatalogStores.filter(s => s.active !== false);
      catalogStore =
        findMatchInPool(activePool, rawLucVal, rawNameVal, normLucVal, normContrVal, normMeterVal, normNameVal, false) ||
        findMatchInPool(allCatalogStores, rawLucVal, rawNameVal, normLucVal, normContrVal, normMeterVal, normNameVal, false);
    }

    const refStore = matchedStore || catalogStore;

    let prevData = refStore ? prevReadings.get(refStore.id) : null;
    if (!prevData && refStore) {
      const nLuc = normalizeLuc(refStore.luc);
      const nContr = normalizeContract(refStore.contrato);
      const nName = normalizeStoreName(refStore.name);
      if (nLuc && nContr && prevReadings.has(`luc_contrato:${nLuc}_${nContr}`)) {
        prevData = prevReadings.get(`luc_contrato:${nLuc}_${nContr}`)!;
      } else if (nLuc && nName && prevReadings.has(`luc_name:${nLuc}_${nName}`)) {
        prevData = prevReadings.get(`luc_name:${nLuc}_${nName}`)!;
      } else if (nLuc && prevReadings.has(`luc:${nLuc}`)) {
        prevData = prevReadings.get(`luc:${nLuc}`)!;
      } else if (nContr && prevReadings.has(`contrato:${nContr}`)) {
        prevData = prevReadings.get(`contrato:${nContr}`)!;
      } else if (nName && prevReadings.has(`name:${nName}`)) {
        prevData = prevReadings.get(`name:${nName}`)!;
      }
    }
    if (!prevData && normLucVal) {
      const nLuc = normalizeLuc(rawLucVal);
      const nContr = normalizeContract(rawLucVal);
      const nName = normalizeStoreName(rawLucVal);
      if (nLuc && prevReadings.has(`luc:${nLuc}`)) {
        prevData = prevReadings.get(`luc:${nLuc}`)!;
      } else if (nContr && prevReadings.has(`contrato:${nContr}`)) {
        prevData = prevReadings.get(`contrato:${nContr}`)!;
      } else if (nName && prevReadings.has(`name:${nName}`)) {
        prevData = prevReadings.get(`name:${nName}`)!;
      }
    }

    const hasPrevInSystem = Boolean(prevData && prevData.reading > 0);
    const sheetPrevReading = mappings.prevReading ? parseExcelNumber(rawRow[mappings.prevReading]) : 0;
    const prevReading = hasPrevInSystem ? prevData!.reading : sheetPrevReading;
    const diff = calculateReadingDifference(reading, prevReading, false);

    const rawConst = mappings.constant ? parseExcelNumber(rawRow[mappings.constant], false) : 1;
    const constant = rawConst > 0 ? rawConst : 1;
    const rawAdj = mappings.adjustment ? parseExcelNumber(rawRow[mappings.adjustment], true) : 0;
    const adjustment = rawAdj > 0 ? rawAdj : (type === 'gas' ? 1.347 : 1);
    const virtual = mappings.virtual ? parseExcelOptionalNumber(rawRow[mappings.virtual]) : undefined;
    const adjustmentAdd = mappings.adjustmentAdd ? parseExcelNumber(rawRow[mappings.adjustmentAdd], true) : 0;
    const rawFcm = mappings.fcm ? parseExcelNumber(rawRow[mappings.fcm], true) : 0;
    const fcm = rawFcm > 0 ? rawFcm : 1.0727;
    const fluxoCost = mappings.fluxoCost ? parseExcelNumber(rawRow[mappings.fluxoCost], false) : 0;
    const note = mappings.note ? String(rawRow[mappings.note] ?? '').trim() : '';

    const hasActivity =
      reading > 0 ||
      virtual !== undefined ||
      Boolean(note) ||
      fluxoCost > 0 ||
      adjustmentAdd > 0;

    let consumptionPreview = 0;
    if (virtual !== undefined) {
      consumptionPreview = virtual;
    } else if (type === 'gas') {
      consumptionPreview = diff * adjustment * fcm;
    } else {
      consumptionPreview = diff * constant * adjustment;
    }

    if (matchedStore) {
      return {
        rawRow,
        matchedStore,
        storeName: matchedStore.name,
        luc: matchedStore.luc,
        contrato: matchedStore.contrato || rawContratoVal || undefined,
        meterNumber: matchedStore.meterNumber || rawMeterVal || undefined,
        routeOrder: matchedStore.routeOrder,
        reading,
        prevReading,
        sheetPrevReading,
        hasPrevInSystem,
        consumptionPreview,
        constant,
        adjustment,
        virtual,
        adjustmentAdd,
        fcm,
        fluxoCost,
        note,
        hasActivity,
        status: 'matched' as const,
        message: virtual !== undefined
          ? `Consumo Virtual: ${virtual} ${unit}`
          : (reading > 0 ? `Leitura: ${reading} (${consumptionPreview.toFixed(1)} ${unit})` : 'Leitura zerada')
      };
    }

    if (catalogStore && allowAutoCreate) {
      return {
        rawRow,
        catalogStore,
        storeName: catalogStore.name,
        luc: catalogStore.luc,
        contrato: rawContratoVal || catalogStore.contrato || undefined,
        meterNumber: rawMeterVal || catalogStore.meterNumber || undefined,
        routeOrder: catalogStore.routeOrder,
        reading,
        prevReading,
        sheetPrevReading,
        hasPrevInSystem,
        consumptionPreview,
        constant,
        adjustment,
        virtual,
        adjustmentAdd,
        fcm,
        fluxoCost,
        note,
        hasActivity,
        status: 'will_link' as const,
        message: `Loja encontrada no catálogo geral — será vinculada a ${utilityLabel} neste mês`
      };
    }

    const canCreateFromRow = Boolean(rawLucVal || rawContratoVal) && Boolean(rawNameVal || rawLucVal);
    if (canCreateFromRow && allowAutoCreate) {
      return {
        rawRow,
        storeName: rawNameVal || rawLucVal,
        luc: rawLucVal || rawContratoVal,
        contrato: rawContratoVal || undefined,
        meterNumber: rawMeterVal || undefined,
        reading,
        prevReading,
        sheetPrevReading,
        hasPrevInSystem,
        consumptionPreview,
        constant,
        adjustment,
        virtual,
        adjustmentAdd,
        fcm,
        fluxoCost,
        note,
        hasActivity,
        status: 'will_create' as const,
        message: `Nova loja será cadastrada automaticamente em ${utilityLabel} para ${selectedMonth || 'este mês'}`
      };
    }

    return {
      rawRow,
      storeName: rawNameVal || rawLucVal || `Linha ${idx + 1}`,
      luc: rawLucVal || '—',
      contrato: rawContratoVal || undefined,
      reading,
      prevReading: 0,
      sheetPrevReading,
      hasPrevInSystem: false,
      consumptionPreview: 0,
      hasActivity,
      status: 'unmatched' as const,
      message: !allowAutoCreate
        ? 'Auto-cadastro desativado e loja não localizada neste insumo'
        : (rawLucVal ? 'Dados insuficientes para cadastrar loja' : 'Coluna de identificação vazia')
    };
  });
}

export function buildImportPreviewList(
  all: ExcelImportRowPreview[],
  skipEmptyReadings: boolean
): ExcelImportRowPreview[] {
  let list = all;
  if (skipEmptyReadings) {
    const populated = all.filter(r => r.hasActivity);
    if (populated.length > 0) {
      list = populated;
    }
  }

  const rank = (s: ExcelImportRowPreview['status']) =>
    s === 'matched' ? 0 : (s === 'will_link' ? 1 : (s === 'will_create' ? 2 : 3));

  return [...list].sort((a, b) => {
    const ra = rank(a.status);
    const rb = rank(b.status);
    if (ra !== rb) return ra - rb;
    if (a.status !== 'unmatched' && b.status !== 'unmatched') {
      const orderA = a.routeOrder !== undefined && a.routeOrder !== null ? a.routeOrder : 9999;
      const orderB = b.routeOrder !== undefined && b.routeOrder !== null ? b.routeOrder : 9999;
      if (orderA !== orderB) return orderA - orderB;
      return (a.luc || '').localeCompare(b.luc || '', undefined, { numeric: true });
    }
    return 0;
  });
}

export function filterImportPreviewList(
  list: ExcelImportRowPreview[],
  filter: 'all' | 'new_or_link' | 'matched' | 'unmatched',
  search: string
): ExcelImportRowPreview[] {
  let filtered = list;
  if (filter === 'matched') {
    filtered = filtered.filter(r => r.status === 'matched');
  } else if (filter === 'new_or_link') {
    filtered = filtered.filter(r => r.status === 'will_link' || r.status === 'will_create');
  } else if (filter === 'unmatched') {
    filtered = filtered.filter(r => r.status === 'unmatched');
  }

  const q = search.trim().toLowerCase();
  if (q) {
    filtered = filtered.filter(r =>
      (r.luc || '').toLowerCase().includes(q) ||
      (r.storeName || '').toLowerCase().includes(q) ||
      (r.contrato || '').toLowerCase().includes(q)
    );
  }
  return filtered;
}

export function computeImportStats(list: ExcelImportRowPreview[]): ExcelImportStats {
  const total = list.length;
  const matched = list.filter(r => r.status === 'matched').length;
  const willLink = list.filter(r => r.status === 'will_link').length;
  const willCreate = list.filter(r => r.status === 'will_create').length;
  const unmatched = list.filter(r => r.status === 'unmatched').length;
  const readyToImport = matched + willLink + willCreate;
  const withReading = list.filter(r => r.status !== 'unmatched' && r.hasActivity).length;
  const missingPrevBaselineCount = list.filter(
    r => r.status !== 'unmatched' && !r.hasPrevInSystem && (r.sheetPrevReading || 0) > 0
  ).length;

  return {
    total,
    matched,
    willLink,
    willCreate,
    unmatched,
    readyToImport,
    withReading,
    missingPrevBaselineCount
  };
}

export function buildImportTemplateWorkbook(params: {
  utilityType: UtilityType;
  stores: Store[];
  prevReadings: Map<string, { reading: number; consumption: number }>;
  month: string;
  mode: 'route' | 'luc' | 'name';
}): { workbook: XLSX.WorkBook; filename: string } {
  const { utilityType: type, stores, prevReadings, month, mode } = params;

  const sortedStores = [...stores].sort((a, b) => {
    if (mode === 'route') {
      const orderA = a.routeOrder !== undefined && a.routeOrder !== null ? a.routeOrder : 9999;
      const orderB = b.routeOrder !== undefined && b.routeOrder !== null ? b.routeOrder : 9999;
      if (orderA !== orderB) return orderA - orderB;
      return (a.luc || '').localeCompare(b.luc || '', undefined, { numeric: true });
    } else if (mode === 'luc') {
      return (a.luc || '').localeCompare(b.luc || '', undefined, { numeric: true });
    } else {
      return (a.name || '').localeCompare(b.name || '');
    }
  });

  const rows = sortedStores.map(s => {
    const nLuc = normalizeLuc(s.luc);
    const nContr = normalizeContract(s.contrato);
    const nName = normalizeStoreName(s.name);
    const p = prevReadings.get(s.id)
      || (nLuc && nContr ? prevReadings.get(`luc_contrato:${nLuc}_${nContr}`) : undefined)
      || (nLuc && nName ? prevReadings.get(`luc_name:${nLuc}_${nName}`) : undefined)
      || (nLuc ? prevReadings.get(`luc:${nLuc}`) : undefined)
      || (nContr ? prevReadings.get(`contrato:${nContr}`) : undefined)
      || (nName ? prevReadings.get(`name:${nName}`) : undefined)
      || { reading: 0, consumption: 0 };

    return {
      'LUC': s.luc || '',
      'Nome da Loja': s.name || '',
      'Contrato': s.contrato || '',
      'Leitura Anterior': p.reading || 0,
      'Leitura Atual': '',
    };
  });

  if (rows.length === 0) {
    rows.push({
      'LUC': 'LUC-001',
      'Nome da Loja': 'Loja Exemplo',
      'Contrato': '1001',
      'Leitura Anterior': 100,
      'Leitura Atual': '',
    });
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 35 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
  ];

  XLSX.utils.book_append_sheet(wb, ws, `Leituras_${type.toUpperCase()}`);
  return {
    workbook: wb,
    filename: `Planilha_Leituras_${type.toUpperCase()}_${month}.xlsx`
  };
}

@Component({
  selector: 'app-excel-import-preview-table',
  standalone: true,
  imports: [CommonModule, FormsModule, DecimalPipe],
  template: `
    <div class="space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <!-- Filter Pills -->
        <div class="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl text-[11px] font-bold">
          <button type="button"
            (click)="statusFilterChange.emit('all')"
            [class]="statusFilter === 'all' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'"
            class="px-2.5 py-1 rounded-lg transition-all cursor-pointer">
            Todas ({{ totalCount }})
          </button>
          @if (importStats.willCreate + importStats.willLink > 0) {
            <button type="button"
              (click)="statusFilterChange.emit('new_or_link')"
              [class]="statusFilter === 'new_or_link' ? 'bg-white dark:bg-slate-900 text-violet-700 dark:text-violet-300 shadow-2xs' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'"
              class="px-2.5 py-1 rounded-lg transition-all cursor-pointer">
              Novas / Vincular ({{ importStats.willCreate + importStats.willLink }})
            </button>
          }
          @if (importStats.matched > 0) {
            <button type="button"
              (click)="statusFilterChange.emit('matched')"
              [class]="statusFilter === 'matched' ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-2xs' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'"
              class="px-2.5 py-1 rounded-lg transition-all cursor-pointer">
              Cadastradas ({{ importStats.matched }})
            </button>
          }
          @if (importStats.unmatched > 0) {
            <button type="button"
              (click)="statusFilterChange.emit('unmatched')"
              [class]="statusFilter === 'unmatched' ? 'bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 shadow-2xs' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'"
              class="px-2.5 py-1 rounded-lg transition-all cursor-pointer">
              Ignoradas ({{ importStats.unmatched }})
            </button>
          }
        </div>

        <!-- Busca Rápida -->
        <div class="relative w-full sm:w-56">
          <input type="text"
            [ngModel]="searchQuery"
            (ngModelChange)="searchQueryChange.emit($event)"
            placeholder="Filtrar LUC ou loja..."
            class="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-teal-500 outline-none">
          <svg class="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
        </div>
      </div>

      <div class="overflow-x-auto max-h-[320px] rounded-2xl border border-slate-200 dark:border-slate-800 custom-scrollbar">
        <table class="w-full text-left text-xs border-collapse">
          <thead class="bg-slate-50 dark:bg-slate-800/90 text-slate-500 dark:text-slate-400 sticky top-0 text-[10px] uppercase tracking-wider font-bold border-b border-slate-200 dark:border-slate-700 z-10">
            <tr>
              <th class="px-3 py-2.5">Ação</th>
              <th class="px-3 py-2.5">LUC</th>
              <th class="px-3 py-2.5">Loja</th>
              <th class="px-3 py-2.5 text-right">Leit. Ant.</th>
              <th class="px-3 py-2.5 text-right">Leit. Atual</th>
              <th class="px-3 py-2.5 text-right">Consumo Prev.</th>
              <th class="px-3 py-2.5">Parâmetros</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100 dark:divide-slate-800/80 text-[11px]">
            @for (row of rows; track $index) {
              <tr class="transition-colors"
                  [class]="row.status === 'unmatched'
                    ? 'bg-rose-50/40 dark:bg-rose-950/20 text-rose-700 dark:text-rose-300'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'">
                <td class="px-3 py-2 whitespace-nowrap">
                  @if (row.status === 'matched') {
                    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 font-bold text-[10px]">
                      ✓ Pronta
                    </span>
                  } @else if (row.status === 'will_link') {
                    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/80 text-indigo-800 dark:text-indigo-300 font-bold text-[10px]" [title]="row.message">
                      🔗 Vincular
                    </span>
                  } @else if (row.status === 'will_create') {
                    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-100 dark:bg-violet-950/80 text-violet-800 dark:text-violet-300 font-bold text-[10px]" [title]="row.message">
                      ✨ Nova Loja
                    </span>
                  } @else {
                    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-300 font-bold text-[10px]" [title]="row.message">
                      ✕ Ignorada
                    </span>
                  }
                </td>
                <td class="px-3 py-2 font-mono font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                  {{ row.luc }}
                </td>
                <td class="px-3 py-2 font-medium text-slate-800 dark:text-slate-100 max-w-[210px] truncate" [title]="row.storeName">
                  <div>{{ row.storeName }}</div>
                  @if (row.contrato) {
                    <div class="text-[10px] font-mono text-slate-400">Ctr {{ row.contrato }}</div>
                  }
                </td>
                <td class="px-3 py-2 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {{ row.prevReading | number:'1.0-2' }}
                </td>
                <td class="px-3 py-2 text-right font-mono tabular-nums font-bold text-teal-700 dark:text-teal-300 whitespace-nowrap">
                  {{ row.reading | number:'1.0-2' }}
                </td>
                <td class="px-3 py-2 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white whitespace-nowrap">
                  {{ row.consumptionPreview | number:'1.0-2' }} <span class="text-[10px] font-normal text-slate-400">{{ unit }}</span>
                </td>
                <td class="px-3 py-2">
                  <div class="flex items-center gap-1 flex-wrap text-[10px] font-mono">
                    @if (row.virtual !== undefined) {
                      <span class="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300">Virt {{ row.virtual }}</span>
                    }
                    @if (columnMappings.constant && row.constant && row.constant !== 1) {
                      <span class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">TC {{ row.constant }}</span>
                    }
                    @if (columnMappings.adjustment && row.adjustment && row.adjustment !== 1) {
                      <span class="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300">Aj(x) {{ row.adjustment | number:'1.0-3' }}</span>
                    }
                    @if (columnMappings.adjustmentAdd && row.adjustmentAdd && row.adjustmentAdd > 0) {
                      <span class="px-1.5 py-0.5 rounded bg-orange-100 dark:bg-orange-950/70 text-orange-800 dark:text-orange-300">+R$ {{ row.adjustmentAdd | number:'1.2-2' }}</span>
                    }
                    @if (columnMappings.fcm && row.fcm && row.fcm !== 1) {
                      <span class="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300">FCM {{ row.fcm | number:'1.0-4' }}</span>
                    }
                    @if (columnMappings.fluxoCost && row.fluxoCost && row.fluxoCost > 0) {
                      <span class="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300">Fluxo {{ row.fluxoCost | number:'1.2-2' }}</span>
                    }
                    @if (row.note) {
                      <span class="font-sans text-slate-500 truncate max-w-[120px]" [title]="row.note">{{ row.note }}</span>
                    }
                  </div>
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="7" class="p-8 text-center text-slate-400 text-xs">
                  Nenhuma loja encontrada com os filtros atuais.
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `
})
export class ExcelImportPreviewTableComponent {
  @Input() rows: ExcelImportRowPreview[] = [];
  @Input() totalCount = 0;
  @Input({ required: true }) importStats!: ExcelImportStats;
  @Input() unit = '';
  @Input() columnMappings: Record<string, string> = {};
  @Input() statusFilter: 'all' | 'new_or_link' | 'matched' | 'unmatched' = 'all';
  @Input() searchQuery = '';

  @Output() statusFilterChange = new EventEmitter<'all' | 'new_or_link' | 'matched' | 'unmatched'>();
  @Output() searchQueryChange = new EventEmitter<string>();
}
