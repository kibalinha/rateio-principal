import { Injectable } from '@angular/core';
import JSZip from 'jszip';
import { BillData, Store } from '../models';
import {
  ReconciliationBalanceResult,
  computeReconciliationBalance,
  parsePtBrNumber
} from './apportionment-engine.service';
import {
  CENTRO_EVENTOS_NAME,
  ControladoriaReconciliationEntry,
  ENERGIA_FIRST_STORE_ROW,
  ENERGIA_LAST_STORE_ROW,
  FIRST_STORE_ROW,
  GAS_FIRST_STORE_ROW,
  GAS_FORMULA_LAST_ROW,
  GAS_LAST_STORE_ROW,
  LAST_STORE_ROW,
  ParsedStoreRow,
  buildReconciliationNote,
  clearCellContent,
  colIndexToLetter,
  energiaMonthBaseCol,
  extractBillCostBreakdown,
  extractRowsMetadata,
  findOrCreateCell,
  findOrCreateRow,
  gasMonthBaseCol,
  getCellNumericValue,
  hasEnergiaBillData,
  indexStoresByUniqueLuc,
  monthBaseCol,
  normalizeStoreReading,
  parseSharedStrings,
  prepareEnergiaYear2027Sheet,
  prepareGasYear2027Sheet,
  prepareYear2027Sheet,
  register2027SheetInPackage,
  setCellFormula,
  setCellNumber,
  setCellString,
  setFormulaCachedValue,
  updateStoreMetadata
} from './controladoria-sheet.helpers';

export type { ControladoriaReconciliationEntry };

export interface ControladoriaExportParams {
  bills: Record<string, BillData>;
  stores: Store[];
  referenceMonth?: string;
}

/**
 * Serviço responsável por exportar as Planilhas Controladoria (Água, Gás e Energia .xlsx)
 * preservando 100% da formatação, estilos, fórmulas e histórico do modelo oficial,
 * atualizando os meses preenchidos, conciliando resíduos de centavos e criando a aba de 2027.
 */
@Injectable({
  providedIn: 'root'
})
export class ControladoriaExcelExportService {
  private readonly templatePath = 'templates/planilha-controladoria-agua.xlsx';
  private readonly gasTemplatePath = 'templates/planilha-controladoria-gas.xlsx';
  private readonly energiaTemplatePath = 'templates/planilha-controladoria-energia.xlsx';

  private lastReconciliations: ControladoriaReconciliationEntry[] = [];

  getLastReconciliations(): readonly ControladoriaReconciliationEntry[] {
    return this.lastReconciliations;
  }

  /**
   * Calcula o balanço de conciliação e eventual ajuste de centavos da administração
   * usando `computeReconciliationBalance` do motor de rateio.
   */
  computeMonthReconciliation(params: {
    totalBill: number;
    tenantsCost: number;
    acCost?: number;
    commonAreaCost: number;
    tolerance?: number;
  }): ReconciliationBalanceResult {
    return computeReconciliationBalance(params);
  }

  async exportControladoriaAgua(params: ControladoriaExportParams): Promise<boolean> {
    const suffix = params.referenceMonth ? `_${params.referenceMonth}` : '';
    return this.downloadWorkbook(
      this.templatePath,
      `Planilha_Controladoria_Agua${suffix}.xlsx`,
      bytes => this.generateWorkbookBuffer(bytes, params)
    );
  }

  async exportControladoriaGas(params: ControladoriaExportParams): Promise<boolean> {
    const suffix = params.referenceMonth ? `_${params.referenceMonth}` : '';
    return this.downloadWorkbook(
      this.gasTemplatePath,
      `Planilha_Controladoria_Gas${suffix}.xlsx`,
      bytes => this.generateGasWorkbookBuffer(bytes, params)
    );
  }

  async exportControladoriaEnergia(params: ControladoriaExportParams): Promise<boolean> {
    const suffix = params.referenceMonth ? `_${params.referenceMonth}` : '';
    return this.downloadWorkbook(
      this.energiaTemplatePath,
      `Planilha_Controladoria_Energia${suffix}.xlsx`,
      bytes => this.generateEnergiaWorkbookBuffer(bytes, params)
    );
  }

  private async downloadWorkbook(
    templatePath: string,
    fileName: string,
    generator: (templateBytes: ArrayBuffer) => Promise<Uint8Array>
  ): Promise<boolean> {
    if (typeof fetch !== 'function' || typeof document === 'undefined') {
      throw new Error('Exportação da Planilha Controladoria disponível apenas no navegador.');
    }

    const response = await fetch(templatePath);
    if (!response.ok) {
      throw new Error(`Não foi possível carregar o modelo da Planilha Controladoria (${response.status}).`);
    }

    const templateBytes = await response.arrayBuffer();
    const outBytes = await generator(templateBytes);

    const blob = new Blob([new Uint8Array(outBytes)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    return true;
  }

  async generateWorkbookBuffer(
    templateBytes: ArrayBuffer | Uint8Array,
    params: ControladoriaExportParams
  ): Promise<Uint8Array> {
    this.lastReconciliations = [];
    const zip = await JSZip.loadAsync(templateBytes);
    const sharedStrings = parseSharedStrings(await zip.file('xl/sharedStrings.xml')?.async('string') ?? null);

    const sheet2026Xml = await zip.file('xl/worksheets/sheet8.xml')?.async('string');
    if (!sheet2026Xml) {
      throw new Error('Aba "2026" não encontrada no modelo da Planilha Controladoria.');
    }

    const doc2026 = new DOMParser().parseFromString(sheet2026Xml, 'application/xml');
    const parsedRows = extractRowsMetadata(doc2026, sharedStrings, FIRST_STORE_ROW, LAST_STORE_ROW);
    const storesByNormLuc = indexStoresByUniqueLuc(params.stores);

    updateStoreMetadata(doc2026, parsedRows, storesByNormLuc);
    const aguaMonths2026 = this.resolveMonthsToExport(2026, params.bills, 'agua_', params.referenceMonth);
    this.applyMonthsToSheet(doc2026, parsedRows, storesByNormLuc, params.bills, 2026, aguaMonths2026);

    const doc2027 = new DOMParser().parseFromString(sheet2026Xml, 'application/xml');
    prepareYear2027Sheet(doc2027, doc2026, parsedRows, storesByNormLuc);
    const aguaMonths2027 = this.resolveMonthsToExport(2027, params.bills, 'agua_', params.referenceMonth);
    this.applyMonthsToSheet(
      doc2027,
      parsedRows,
      storesByNormLuc,
      params.bills,
      2027,
      aguaMonths2027,
      doc2026
    );

    const serializer = new XMLSerializer();
    zip.file('xl/worksheets/sheet8.xml', serializer.serializeToString(doc2026));
    zip.file('xl/worksheets/sheet11.xml', serializer.serializeToString(doc2027));

    await register2027SheetInPackage(zip, 'worksheets/sheet11.xml');
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  async generateGasWorkbookBuffer(
    templateBytes: ArrayBuffer | Uint8Array,
    params: ControladoriaExportParams
  ): Promise<Uint8Array> {
    this.lastReconciliations = [];
    const zip = await JSZip.loadAsync(templateBytes);
    const sharedStrings = parseSharedStrings(await zip.file('xl/sharedStrings.xml')?.async('string') ?? null);

    const sheet2026Xml = await zip.file('xl/worksheets/sheet7.xml')?.async('string');
    if (!sheet2026Xml) {
      throw new Error('Aba "2026" não encontrada no modelo da Planilha Controladoria de Gás.');
    }

    const doc2026 = new DOMParser().parseFromString(sheet2026Xml, 'application/xml');
    const allRows = extractRowsMetadata(doc2026, sharedStrings, GAS_FIRST_STORE_ROW, GAS_LAST_STORE_ROW);
    const formulaRows = allRows.filter(r => r.rowNum <= GAS_FORMULA_LAST_ROW);
    const storesByNormLuc = indexStoresByUniqueLuc(params.stores);

    updateStoreMetadata(doc2026, allRows, storesByNormLuc);
    const gasMonths2026 = this.resolveMonthsToExport(2026, params.bills, 'gas_', params.referenceMonth);
    this.applyGasMonthsToSheet(doc2026, formulaRows, storesByNormLuc, params.bills, 2026, gasMonths2026);

    const doc2027 = new DOMParser().parseFromString(sheet2026Xml, 'application/xml');
    prepareGasYear2027Sheet(doc2027, doc2026, allRows, formulaRows, storesByNormLuc);
    const gasMonths2027 = this.resolveMonthsToExport(2027, params.bills, 'gas_', params.referenceMonth);
    this.applyGasMonthsToSheet(
      doc2027,
      formulaRows,
      storesByNormLuc,
      params.bills,
      2027,
      gasMonths2027,
      doc2026
    );

    const serializer = new XMLSerializer();
    zip.file('xl/worksheets/sheet7.xml', serializer.serializeToString(doc2026));
    zip.file('xl/worksheets/sheet9.xml', serializer.serializeToString(doc2027));

    await register2027SheetInPackage(zip, 'worksheets/sheet9.xml');
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  async generateEnergiaWorkbookBuffer(
    templateBytes: ArrayBuffer | Uint8Array,
    params: ControladoriaExportParams
  ): Promise<Uint8Array> {
    this.lastReconciliations = [];
    const zip = await JSZip.loadAsync(templateBytes);
    const sharedStrings = parseSharedStrings(await zip.file('xl/sharedStrings.xml')?.async('string') ?? null);

    const sheet2026Path = 'xl/worksheets/sheet7.xml';
    const xml2026 = await zip.file(sheet2026Path)?.async('string');
    if (!xml2026) {
      throw new Error('Aba 2026 não encontrada no modelo de Energia da Controladoria.');
    }

    const parser = new DOMParser();
    const doc2026 = parser.parseFromString(xml2026, 'application/xml');
    const doc2027 = parser.parseFromString(xml2026, 'application/xml');

    const rows = extractRowsMetadata(
      doc2026,
      sharedStrings,
      ENERGIA_FIRST_STORE_ROW,
      ENERGIA_LAST_STORE_ROW
    );
    const storesByNormLuc = indexStoresByUniqueLuc(params.stores);

    updateStoreMetadata(doc2026, rows, storesByNormLuc);
    this.applyEnergiaMonthsToSheet(doc2026, 2026, rows, params.bills, storesByNormLuc);

    prepareEnergiaYear2027Sheet(doc2027, doc2026, rows, storesByNormLuc);
    this.applyEnergiaMonthsToSheet(doc2027, 2027, rows, params.bills, storesByNormLuc, doc2026);

    const serializer = new XMLSerializer();
    zip.file(sheet2026Path, serializer.serializeToString(doc2026));

    let maxSheetIdx = 0;
    for (const name of Object.keys(zip.files)) {
      const m = /^xl\/worksheets\/sheet(\d+)\.xml$/.exec(name);
      if (m) maxSheetIdx = Math.max(maxSheetIdx, parseInt(m[1], 10));
    }
    const newSheetName = `sheet${maxSheetIdx + 1}.xml`;
    zip.file(`xl/worksheets/${newSheetName}`, serializer.serializeToString(doc2027));

    await register2027SheetInPackage(zip, `worksheets/${newSheetName}`);

    return zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });
  }

  /**
   * Determina os índices de mês (0..11) que devem ser gravados para um ano específico.
   * Garante inclusão do mês anterior e do mês de referência (inclusive em virada de ano),
   * além de qualquer outro mês presente em `bills` para aquele ano/prefixo.
   */
  resolveMonthsToExport(
    year: number,
    bills: Record<string, BillData>,
    prefix: 'agua_' | 'gas_' | '',
    referenceMonth?: string
  ): number[] {
    const months = new Set<number>();

    // Inclui todos os meses que possuem fatura registrada neste ano
    const yearPrefix = `${prefix}${year}-`;
    for (const key of Object.keys(bills || {})) {
      if (!key.startsWith(yearPrefix)) continue;
      const mStr = key.slice(yearPrefix.length);
      if (/^\d{2}$/.test(mStr)) {
        const idx = parseInt(mStr, 10) - 1;
        if (idx >= 0 && idx <= 11 && bills[key]) {
          months.add(idx);
        }
      }
    }

    // Garante explicitamente mês de referência e mês anterior quando informados
    if (referenceMonth && /^\d{4}-\d{2}$/.test(referenceMonth)) {
      const [refY, refM] = referenceMonth.split('-').map(n => parseInt(n, 10));
      if (refY === year && refM >= 1 && refM <= 12) {
        months.add(refM - 1);
      }
      const prevDate = new Date(refY, refM - 2, 1);
      if (prevDate.getFullYear() === year) {
        months.add(prevDate.getMonth());
      }
    }

    return Array.from(months).sort((a, b) => a - b);
  }

  private recordReconciliationNote(
    sheetData: Element,
    doc: Document,
    utility: 'agua' | 'gas' | 'luz',
    period: string,
    colIndex: number,
    noteRow: number,
    balance: ReconciliationBalanceResult
  ): void {
    this.lastReconciliations.push({ utility, period, balance });
    if (balance.needsAdjustmentLine) {
      setCellString(sheetData, doc, colIndex, noteRow, buildReconciliationNote(balance));
    }
  }

  private applyMonthsToSheet(
    doc: Document,
    rows: ParsedStoreRow[],
    storesByNormLuc: Map<string, Store>,
    bills: Record<string, BillData>,
    year: number,
    monthIndices: number[],
    prevYearDoc?: Document
  ): void {
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    if (!sheetData) return;

    for (const m of monthIndices) {
      const monthStr = `${year}-${String(m + 1).padStart(2, '0')}`;
      const bill = bills[`agua_${monthStr}`];
      if (!bill) continue;

      const prevMonthDate = new Date(year, m - 1, 1);
      const prevMonthStr = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
      const prevBill = bills[`agua_${prevMonthStr}`];

      const base = monthBaseCol(m);
      const { valorConta, enviroTools, fluxoCaixa } = extractBillCostBreakdown(bill);
      const totalCons = parsePtBrNumber(bill.consumptionInput);
      const acCons = parsePtBrNumber(bill.acInput);
      const custoTotal = valorConta + enviroTools + fluxoCaixa;
      const unitPrice = totalCons > 0 ? custoTotal / totalCons : 0;

      setCellNumber(sheetData, doc, base + 7, 2, valorConta);
      setCellNumber(sheetData, doc, base + 7, 3, enviroTools);
      setCellNumber(sheetData, doc, base + 7, 4, fluxoCaixa);
      setCellNumber(sheetData, doc, base + 7, 6, totalCons);
      setCellNumber(sheetData, doc, base + 7, 16, acCons);

      const rowConsMap = new Map<number, number>();
      let sumMedicoes = 0;
      let centroEventosM3 = 0;

      for (const row of rows) {
        const isCentroEventos = row.rowNum === 110 || row.name.toUpperCase() === CENTRO_EVENTOS_NAME;
        const store = row.normLuc ? storesByNormLuc.get(row.normLuc) : undefined;
        const rCurr = store ? normalizeStoreReading(bill.readings?.[store.id]) : null;
        const rPrev = store && prevBill ? normalizeStoreReading(prevBill.readings?.[store.id]) : null;

        const readCell = findOrCreateCell(sheetData, doc, base, row.rowNum);
        const virtCell = findOrCreateCell(sheetData, doc, base + 1, row.rowNum);
        const adjCell = findOrCreateCell(sheetData, doc, base + 2, row.rowNum);

        let rowCons = 0;
        let hasReading = false;

        if (rCurr) {
          const cons = Number(rCurr.calculatedConsumption ?? 0);
          const reading = rCurr.reading !== undefined && rCurr.reading !== null ? Number(rCurr.reading) : null;
          const virt = rCurr.virtual !== undefined && rCurr.virtual !== null ? Number(rCurr.virtual) : null;
          const adj = rCurr.adjustment !== undefined && Number(rCurr.adjustment) !== 1 && Number(rCurr.adjustment) !== 0 ? Number(rCurr.adjustment) : null;

          if (reading !== null && (reading > 0 || cons > 0 || virt !== null)) {
            hasReading = true;
            setCellNumber(sheetData, doc, base, row.rowNum, reading);
            if (virt !== null) {
              setCellNumber(sheetData, doc, base + 1, row.rowNum, virt);
              rowCons = virt;
            } else {
              const prevRead = rPrev?.reading !== undefined && rPrev?.reading !== null
                ? Number(rPrev.reading)
                : getCellNumericValue(m === 0 && prevYearDoc ? prevYearDoc : doc, m === 0 ? monthBaseCol(11) : monthBaseCol(m - 1), row.rowNum);
              const expectedDiff = (reading - prevRead) * (adj ?? 1);
              if (Math.abs(expectedDiff - cons) > 0.001) {
                setCellNumber(sheetData, doc, base + 1, row.rowNum, cons);
                rowCons = cons;
              } else {
                clearCellContent(virtCell);
                rowCons = expectedDiff;
              }
            }
            if (adj !== null) setCellNumber(sheetData, doc, base + 2, row.rowNum, adj);
            else clearCellContent(adjCell);
          } else {
            clearCellContent(readCell);
            clearCellContent(virtCell);
            clearCellContent(adjCell);
          }
        } else if (store) {
          clearCellContent(readCell);
          clearCellContent(virtCell);
          clearCellContent(adjCell);
        } else {
          const existingRead = readCell.getElementsByTagName('v')[0]?.textContent;
          if (existingRead !== undefined && existingRead !== '') {
            hasReading = true;
            rowCons = getCellNumericValue(doc, base + 3, row.rowNum);
          }
        }

        if (hasReading) {
          rowConsMap.set(row.rowNum, rowCons);
          sumMedicoes += rowCons;
          if (isCentroEventos) centroEventosM3 += rowCons;
          setFormulaCachedValue(sheetData, doc, base + 3, row.rowNum, rowCons);
        } else {
          setFormulaCachedValue(sheetData, doc, base + 3, row.rowNum, '');
        }
      }

      const incorridosM3 = sumMedicoes - centroEventosM3;
      let sumTotRS = 0;
      let centroEventosTotRS = 0;

      for (const row of rows) {
        const isCentroEventos = row.rowNum === 110 || row.name.toUpperCase() === CENTRO_EVENTOS_NAME;
        const rowCons = rowConsMap.get(row.rowNum) ?? 0;
        const custoRS = Math.round(rowCons * unitPrice * 100) / 100;
        const recFluxo = incorridosM3 > 0 ? (fluxoCaixa / incorridosM3) * rowCons : 0;
        const totRS = custoRS + recFluxo;

        sumTotRS += totRS;
        if (isCentroEventos) centroEventosTotRS += totRS;

        setFormulaCachedValue(sheetData, doc, base + 5, row.rowNum, custoRS);
        setFormulaCachedValue(sheetData, doc, base + 6, row.rowNum, recFluxo);
        setFormulaCachedValue(sheetData, doc, base + 7, row.rowNum, totRS);

        const prevTotRS = getCellNumericValue(
          m === 0 && prevYearDoc ? prevYearDoc : doc,
          m === 0 ? monthBaseCol(11) + 7 : monthBaseCol(m - 1) + 7,
          row.rowNum
        );
        if (totRS === 0 && prevTotRS === 0) {
          setFormulaCachedValue(sheetData, doc, base + 4, row.rowNum, 0);
        } else if (prevTotRS === 0) {
          setFormulaCachedValue(sheetData, doc, base + 4, row.rowNum, 'N.Cons.');
        } else {
          setFormulaCachedValue(sheetData, doc, base + 4, row.rowNum, totRS / prevTotRS - 1);
        }
      }

      const incorridosRS = sumTotRS - centroEventosTotRS;
      const commonM3 = totalCons - acCons - incorridosM3;
      const acCost = acCons * unitPrice;
      const commonAreaCost = commonM3 * unitPrice;

      setFormulaCachedValue(sheetData, doc, base + 7, 5, custoTotal);
      setFormulaCachedValue(sheetData, doc, base + 7, 7, unitPrice);
      setFormulaCachedValue(sheetData, doc, base + 7, 9, unitPrice);
      setFormulaCachedValue(sheetData, doc, base + 7, 10, sumMedicoes);
      setFormulaCachedValue(sheetData, doc, base + 7, 11, commonAreaCost);
      setFormulaCachedValue(sheetData, doc, base + 7, 12, totalCons > 0 ? commonM3 / totalCons : 0);
      setFormulaCachedValue(sheetData, doc, base + 7, 13, commonM3);
      setFormulaCachedValue(sheetData, doc, base + 1, 13, custoTotal > 0 ? incorridosRS / custoTotal : 0);
      setFormulaCachedValue(sheetData, doc, base + 7, 14, acCost);
      setFormulaCachedValue(sheetData, doc, base + 7, 15, totalCons > 0 ? acCons / totalCons : 0);
      setFormulaCachedValue(sheetData, doc, base + 7, 17, incorridosRS);
      setFormulaCachedValue(sheetData, doc, base + 7, 18, totalCons > 0 ? incorridosM3 / totalCons : 0);
      setFormulaCachedValue(sheetData, doc, base + 7, 19, incorridosM3);

      const balance = computeReconciliationBalance({
        totalBill: custoTotal,
        tenantsCost: incorridosRS,
        acCost,
        commonAreaCost
      });
      this.recordReconciliationNote(sheetData, doc, 'agua', monthStr, base, LAST_STORE_ROW + 2, balance);
    }
  }

  private applyGasMonthsToSheet(
    doc: Document,
    rows: ParsedStoreRow[],
    storesByNormLuc: Map<string, Store>,
    bills: Record<string, BillData>,
    year: number,
    monthIndices: number[],
    prevYearDoc?: Document
  ): void {
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    if (!sheetData) return;

    for (const m of monthIndices) {
      const monthStr = `${year}-${String(m + 1).padStart(2, '0')}`;
      const bill = bills[`gas_${monthStr}`];
      if (!bill) continue;

      const prevMonthDate = new Date(year, m - 1, 1);
      const prevMonthStr = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
      const prevBill = bills[`gas_${prevMonthStr}`];

      const base = gasMonthBaseCol(m);
      const breakdown = extractBillCostBreakdown(bill);
      const valorConta = Number((breakdown.valorConta + breakdown.enviroTools).toFixed(2));
      const fluxoCaixa = breakdown.fluxoCaixa;
      const totalCons = parsePtBrNumber(bill.consumptionInput);
      const unitPrice = totalCons > 0 ? valorConta / totalCons : 0;

      setCellNumber(sheetData, doc, base + 10, 2, valorConta);
      setCellNumber(sheetData, doc, base + 10, 3, fluxoCaixa);
      setCellNumber(sheetData, doc, base + 10, 5, totalCons);
      const rescisao = getCellNumericValue(doc, base + 10, 11);
      if (rescisao === 0) setCellNumber(sheetData, doc, base + 10, 11, 0);

      const rowState = new Map<number, { consFcc: number; adjAdd: number }>();
      let sumMedicoes = 0;

      for (const row of rows) {
        const store = row.normLuc ? storesByNormLuc.get(row.normLuc) : undefined;
        const rCurr = store ? normalizeStoreReading(bill.readings?.[store.id]) : null;
        const rPrev = store && prevBill ? normalizeStoreReading(prevBill.readings?.[store.id]) : null;

        const readCell = findOrCreateCell(sheetData, doc, base, row.rowNum);
        const virtCell = findOrCreateCell(sheetData, doc, base + 1, row.rowNum);
        const adjMultCell = findOrCreateCell(sheetData, doc, base + 2, row.rowNum);
        const adjAddCell = findOrCreateCell(sheetData, doc, base + 3, row.rowNum);

        let consInit = 0;
        let consFcc = 0;
        let adjAddVal = 0;

        if (rCurr && !rCurr.excludedFromBill) {
          const reading = rCurr.reading !== undefined && rCurr.reading !== null ? Number(rCurr.reading) : null;
          const virt = rCurr.virtual !== undefined && rCurr.virtual !== null && Number(rCurr.virtual) !== 0
            ? Number(rCurr.virtual)
            : null;
          const adjMult = rCurr.adjustment !== undefined && Number(rCurr.adjustment) !== 1 && Number(rCurr.adjustment) !== 0
            ? Number(rCurr.adjustment)
            : null;
          const adjAdd = rCurr.adjustmentAdd !== undefined && Number(rCurr.adjustmentAdd) !== 0
            ? Number(rCurr.adjustmentAdd)
            : null;
          const fcmVal = rCurr.fcm !== undefined && rCurr.fcm !== null && Number(rCurr.fcm) > 0
            ? Number(rCurr.fcm)
            : (getCellNumericValue(doc, base + 4, row.rowNum) || 1);

          setCellNumber(sheetData, doc, base + 4, row.rowNum, fcmVal);

          if (reading !== null && (reading > 0 || virt !== null || Number(rCurr.calculatedConsumption ?? 0) > 0)) {
            setCellNumber(sheetData, doc, base, row.rowNum, reading);
            if (virt !== null) {
              setCellNumber(sheetData, doc, base + 1, row.rowNum, virt);
              consInit = virt;
              consFcc = virt;
            } else {
              clearCellContent(virtCell);
              const prevRead = rPrev?.reading !== undefined && rPrev?.reading !== null
                ? Number(rPrev.reading)
                : getCellNumericValue(
                    m === 0 && prevYearDoc ? prevYearDoc : doc,
                    m === 0 ? gasMonthBaseCol(11) : gasMonthBaseCol(m - 1),
                    row.rowNum
                  );
              if (reading < prevRead && Number(rCurr.calculatedConsumption ?? 0) > 0) {
                const rolloverCons = Number(rCurr.calculatedConsumption);
                setCellNumber(sheetData, doc, base + 1, row.rowNum, rolloverCons);
                consInit = rolloverCons;
                consFcc = rolloverCons * fcmVal;
              } else {
                const diff = reading - prevRead;
                consInit = adjMult !== null ? diff * adjMult : diff;
                consFcc = consInit * fcmVal;
              }
            }
            if (adjMult !== null) setCellNumber(sheetData, doc, base + 2, row.rowNum, adjMult);
            else clearCellContent(adjMultCell);

            if (adjAdd !== null) {
              setCellNumber(sheetData, doc, base + 3, row.rowNum, adjAdd);
              adjAddVal = adjAdd;
            } else {
              clearCellContent(adjAddCell);
            }
          } else {
            clearCellContent(readCell);
            clearCellContent(virtCell);
            clearCellContent(adjMultCell);
            clearCellContent(adjAddCell);
          }
        } else if (store) {
          clearCellContent(readCell);
          clearCellContent(virtCell);
          clearCellContent(adjMultCell);
          clearCellContent(adjAddCell);
        } else {
          const existingRead = readCell.getElementsByTagName('v')[0]?.textContent;
          if (existingRead !== undefined && existingRead !== '') {
            consInit = getCellNumericValue(doc, base + 5, row.rowNum);
            consFcc = getCellNumericValue(doc, base + 6, row.rowNum);
            adjAddVal = getCellNumericValue(doc, base + 3, row.rowNum);
          }
        }

        rowState.set(row.rowNum, { consFcc, adjAdd: adjAddVal });
        sumMedicoes += consFcc;
        setFormulaCachedValue(sheetData, doc, base + 5, row.rowNum, consInit);
        setFormulaCachedValue(sheetData, doc, base + 6, row.rowNum, consFcc);
      }

      const fluxoUnitPrice = sumMedicoes > 0 ? fluxoCaixa / sumMedicoes : 0;
      let sumTotRS = 0;

      for (const row of rows) {
        const st = rowState.get(row.rowNum) ?? { consFcc: 0, adjAdd: 0 };
        const custoRS = st.adjAdd === 0 ? st.consFcc * unitPrice : st.consFcc * unitPrice + st.adjAdd;
        const recFluxo = fluxoUnitPrice * st.consFcc;
        const totRS = custoRS + recFluxo;
        sumTotRS += totRS;

        setFormulaCachedValue(sheetData, doc, base + 8, row.rowNum, custoRS);
        setFormulaCachedValue(sheetData, doc, base + 9, row.rowNum, recFluxo);
        setFormulaCachedValue(sheetData, doc, base + 10, row.rowNum, totRS);

        const prevTotRS = getCellNumericValue(
          m === 0 && prevYearDoc ? prevYearDoc : doc,
          m === 0 ? gasMonthBaseCol(11) + 10 : gasMonthBaseCol(m - 1) + 10,
          row.rowNum
        );
        const varPct = prevTotRS === 0 ? 0 : totRS / prevTotRS - 1;
        setFormulaCachedValue(sheetData, doc, base + 7, row.rowNum, varPct);
      }

      const totalBill = valorConta + fluxoCaixa;
      setFormulaCachedValue(sheetData, doc, base + 10, 4, totalBill);
      setFormulaCachedValue(sheetData, doc, base + 10, 6, unitPrice);
      setFormulaCachedValue(sheetData, doc, base + 10, 7, fluxoUnitPrice);
      setFormulaCachedValue(sheetData, doc, base + 10, 8, unitPrice + fluxoUnitPrice);
      setFormulaCachedValue(sheetData, doc, base + 10, 9, sumMedicoes);
      setFormulaCachedValue(sheetData, doc, base + 10, 10, sumTotRS);
      setFormulaCachedValue(sheetData, doc, base + 10, 12, valorConta - sumTotRS + fluxoCaixa);
      setFormulaCachedValue(sheetData, doc, base + 10, 13, sumTotRS - rescisao);

      const balance = computeReconciliationBalance({
        totalBill,
        tenantsCost: sumTotRS,
        acCost: 0,
        commonAreaCost: 0
      });
      this.recordReconciliationNote(sheetData, doc, 'gas', monthStr, base, GAS_LAST_STORE_ROW + 2, balance);
    }
  }

  private applyEnergiaMonthsToSheet(
    doc: Document,
    year: number,
    rows: ParsedStoreRow[],
    bills: Record<string, BillData>,
    storesByNormLuc: Map<string, Store>,
    prevYearDoc?: Document
  ): void {
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    if (!sheetData) return;

    for (let m = 0; m < 12; m++) {
      const monthKey = `${year}-${String(m + 1).padStart(2, '0')}`;
      const bill = bills[`luz_${monthKey}`] || bills[monthKey];
      if (!hasEnergiaBillData(bill)) continue;

      const base = energiaMonthBaseCol(m);
      const readCol = colIndexToLetter(base);
      const multCol = colIndexToLetter(base + 1);
      const virtCol = colIndexToLetter(base + 2);
      const adjCol = colIndexToLetter(base + 3);
      const consCol = colIndexToLetter(base + 4);
      const custoCol = colIndexToLetter(base + 6);
      const fluxCol = colIndexToLetter(base + 7);
      const totCol = colIndexToLetter(base + 8);
      const prevReadCol = m === 0 ? 'D' : colIndexToLetter(energiaMonthBaseCol(m - 1));
      const prevTotRefPrefix = m === 0 ? `'${year - 1}'!DS` : colIndexToLetter(energiaMonthBaseCol(m - 1) + 8);
      const labelColIdx = m === 0 ? 4 : base - 1;

      const items = bill.costItems ?? [];
      let totalCost = 0;
      for (let i = 0; i < 19; i++) {
        const r = 2 + i;
        if (i < items.length) {
          const val = i === 18 && items.length > 19
            ? items.slice(18).reduce((s, x) => s + Number(x?.value ?? 0), 0)
            : Number(items[i]?.value ?? 0);
          totalCost += val;
          setCellNumber(sheetData, doc, base + 8, r, val);
          if (m > 0 && items[i]?.name) setCellString(sheetData, doc, base - 1, r, items[i].name);
        } else {
          setCellNumber(sheetData, doc, base + 8, r, 0);
          if (m > 0) clearCellContent(findOrCreateCell(sheetData, doc, base - 1, r));
        }
      }
      setCellFormula(sheetData, doc, base + 8, 25, `SUM(${totCol}2:${totCol}20)`, totalCost);

      const ci = bill.consumptionInput;
      const bssVals = [
        Number(ci?.bss1 ?? 0),
        Number(ci?.bss2 ?? 0),
        Number(ci?.bss3 ?? 0),
        Number(ci?.bss4 ?? 0)
      ];
      let totalCons = 0;
      for (let i = 0; i < 4; i++) {
        totalCons += bssVals[i];
        setCellNumber(sheetData, doc, base + 8, 21 + i, bssVals[i]);
      }
      const unitPrice = totalCons > 0 ? totalCost / totalCons : 0;
      setFormulaCachedValue(sheetData, doc, base + 8, 26, totalCons);
      setFormulaCachedValue(sheetData, doc, base + 8, 27, unitPrice);

      const acKwh = Number(bill.acInput ?? 0);
      setCellNumber(sheetData, doc, base + 8, 33, acKwh);
      setCellNumber(sheetData, doc, labelColIdx, 33, acKwh);

      const readings = bill.readings ?? {};
      const prevMonthKey = m > 0 ? `${year}-${String(m).padStart(2, '0')}` : `${year - 1}-12`;
      const prevMonthBill = bills[`luz_${prevMonthKey}`] || bills[prevMonthKey];
      const prevReadings = prevMonthBill?.readings ?? {};
      const rowConsMap = new Map<number, number>();
      let sumLojistasKwh = 0;

      for (const row of rows) {
        const store = row.normLuc ? storesByNormLuc.get(row.normLuc) : undefined;
        const r = row.rowNum;
        const readCell = findOrCreateCell(sheetData, doc, base, r);
        const virtCell = findOrCreateCell(sheetData, doc, base + 2, r);
        const adjCell = findOrCreateCell(sheetData, doc, base + 3, r);

        setCellFormula(
          sheetData,
          doc,
          base + 4,
          r,
          `IF(${readCol}${r}-${prevReadCol}${r}<0,${virtCol}${r},IF(${virtCol}${r}="",IF(${adjCol}${r}="",((${readCol}${r}-${prevReadCol}${r})*${multCol}${r}),((${readCol}${r}-${prevReadCol}${r})*${adjCol}${r})*${multCol}${r}),${virtCol}${r}))`,
          0
        );
        setCellFormula(sheetData, doc, base + 5, r, `IFERROR((${totCol}${r}/${prevTotRefPrefix}${r})-1,0)`, 0);
        setCellFormula(sheetData, doc, base + 6, r, `IFERROR(${consCol}${r}*${totCol}$27,"")`, 0);
        setCellFormula(sheetData, doc, base + 8, r, `IF(${custoCol}${r}+${fluxCol}${r}<0,"",${custoCol}${r}+${fluxCol}${r})`, 0);

        let cons = 0;
        if (store) {
          const rObj = normalizeStoreReading(readings[store.id]);
          const rPrev = normalizeStoreReading(prevReadings[store.id]);
          const mult = Number(rObj?.constant ?? 1) || 1;
          const adjVal = rObj?.adjustment !== undefined && rObj?.adjustment !== null && Number(rObj.adjustment) !== 1 && Number(rObj.adjustment) !== 0
            ? Number(rObj.adjustment)
            : null;
          setCellNumber(sheetData, doc, base + 1, r, mult);
          if (adjVal !== null) setCellNumber(sheetData, doc, base + 3, r, adjVal);
          else clearCellContent(adjCell);

          const fluxVal = Number(rObj?.fluxoCost ?? 0);
          if (fluxVal !== 0) setCellNumber(sheetData, doc, base + 7, r, fluxVal);
          else clearCellContent(findOrCreateCell(sheetData, doc, base + 7, r));

          const hasCurr = rObj?.reading !== undefined && rObj?.reading !== null;
          const hasManual = rObj?.virtual !== undefined && rObj?.virtual !== null;
          const prevRead = rPrev?.reading !== undefined && rPrev?.reading !== null
            ? Number(rPrev.reading)
            : getCellNumericValue(
                m === 0 && prevYearDoc ? prevYearDoc : doc,
                m === 0 && prevYearDoc ? energiaMonthBaseCol(11) : m === 0 ? 3 : energiaMonthBaseCol(m - 1),
                r
              );

          if (hasCurr) {
            const currRead = Number(rObj!.reading);
            setCellNumber(sheetData, doc, base, r, currRead);
            if (hasManual) {
              cons = Number(rObj!.virtual);
              setCellNumber(sheetData, doc, base + 2, r, cons);
            } else if (currRead < prevRead) {
              const digits = Math.max(5, String(Math.floor(prevRead)).length);
              const rawRollover = Math.pow(10, digits) - prevRead + currRead;
              cons = rawRollover >= 0 ? rawRollover * mult * (adjVal ?? 1) : 0;
              setCellNumber(sheetData, doc, base + 2, r, cons);
            } else {
              clearCellContent(virtCell);
              cons = (currRead - prevRead) * mult * (adjVal ?? 1);
            }
          } else if (hasManual) {
            clearCellContent(readCell);
            cons = Number(rObj!.virtual);
            setCellNumber(sheetData, doc, base + 2, r, cons);
          } else {
            clearCellContent(readCell);
            clearCellContent(virtCell);
          }
        } else {
          const existingRead = readCell.getElementsByTagName('v')[0]?.textContent;
          if (existingRead !== undefined && existingRead !== '') {
            cons = getCellNumericValue(doc, base + 4, r);
          }
        }

        rowConsMap.set(r, cons);
        sumLojistasKwh += cons;
        setFormulaCachedValue(sheetData, doc, base + 4, r, cons);
      }

      let sumTotRS = 0;
      for (const row of rows) {
        const r = row.rowNum;
        const cons = rowConsMap.get(r) ?? 0;
        const custoRS = cons * unitPrice;
        const flux = getCellNumericValue(doc, base + 7, r);
        const totRS = custoRS + flux;
        sumTotRS += totRS;

        setFormulaCachedValue(sheetData, doc, base + 6, r, custoRS);
        setFormulaCachedValue(sheetData, doc, base + 8, r, totRS);

        const prevTotRS = getCellNumericValue(
          m === 0 && prevYearDoc ? prevYearDoc : doc,
          m === 0 ? energiaMonthBaseCol(11) + 8 : energiaMonthBaseCol(m - 1) + 8,
          r
        );
        const varPct = prevTotRS === 0 ? 0 : totRS / prevTotRS - 1;
        setFormulaCachedValue(sheetData, doc, base + 5, r, varPct);
      }

      const commonKwh = Math.max(0, totalCons - acKwh - sumLojistasKwh);
      const commonRS = commonKwh * unitPrice;
      const acRS = acKwh * unitPrice;

      setCellFormula(sheetData, doc, base + 7, 28, `${totCol}30*${totCol}27`, commonRS);
      setFormulaCachedValue(sheetData, doc, base + 8, 28, commonRS);
      setCellFormula(sheetData, doc, base + 3, 29, `IFERROR(${totCol}28/${totCol}25,0)`, totalCost > 0 ? commonRS / totalCost : 0);
      setCellFormula(sheetData, doc, base + 3, 30, `IF(${totCol}26-${totCol}33-${totCol}36<0,0,${totCol}26-${totCol}33-${totCol}36)`, commonKwh);
      setFormulaCachedValue(sheetData, doc, base + 8, 30, commonKwh);
      setCellFormula(sheetData, doc, base + 7, 31, `${totCol}33*${totCol}27`, acRS);
      setFormulaCachedValue(sheetData, doc, base + 8, 31, acRS);
      setCellFormula(sheetData, doc, labelColIdx, 32, `IFERROR(${totCol}31/${totCol}25,0)`, totalCost > 0 ? acRS / totalCost : 0);
      setCellFormula(sheetData, doc, base + 7, 34, `SUM(${totCol}${ENERGIA_FIRST_STORE_ROW}:${totCol}${ENERGIA_LAST_STORE_ROW})`, sumTotRS);
      setFormulaCachedValue(sheetData, doc, base + 8, 34, sumTotRS);
      setCellFormula(sheetData, doc, base + 7, 35, `IFERROR(${totCol}34/${totCol}25,0)`, totalCost > 0 ? sumTotRS / totalCost : 0);
      setCellFormula(sheetData, doc, labelColIdx, 36, `IF(SUM(${consCol}${ENERGIA_FIRST_STORE_ROW}:${consCol}${ENERGIA_LAST_STORE_ROW})<0,0,SUM(${consCol}${ENERGIA_FIRST_STORE_ROW}:${consCol}${ENERGIA_LAST_STORE_ROW}))`, sumLojistasKwh);
      setFormulaCachedValue(sheetData, doc, base + 8, 36, sumLojistasKwh);

      const balance = computeReconciliationBalance({
        totalBill: totalCost,
        tenantsCost: sumTotRS,
        acCost: acRS,
        commonAreaCost: commonRS
      });
      this.recordReconciliationNote(sheetData, doc, 'luz', monthKey, base, ENERGIA_LAST_STORE_ROW + 2, balance);
    }
  }
}
