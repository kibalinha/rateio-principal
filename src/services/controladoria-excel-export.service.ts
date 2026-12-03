import { Injectable } from '@angular/core';
import JSZip from 'jszip';
import { BillData, Store, StoreReading } from '../models';
import { parsePtBrNumber } from './apportionment-engine.service';
import { normalizeLuc } from './apportionment/store-identity';

const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

const FIRST_STORE_ROW = 21;
const LAST_STORE_ROW = 336;
const GAS_FIRST_STORE_ROW = 15;
const GAS_LAST_STORE_ROW = 328;
const GAS_FORMULA_LAST_ROW = 261;
const CENTRO_EVENTOS_NAME = 'CENTRO DE EVENTOS';

export interface ControladoriaExportParams {
  bills: Record<string, BillData>;
  stores: Store[];
  referenceMonth?: string;
}

interface ParsedStoreRow {
  rowNum: number;
  luc: string;
  normLuc: string;
  contrato: string;
  name: string;
}

function colIndexToLetter(index: number): string {
  let col = '';
  let n = index;
  while (n >= 0) {
    col = String.fromCharCode((n % 26) + 65) + col;
    n = Math.floor(n / 26) - 1;
  }
  return col;
}

function monthBaseCol(monthIdx: number): number {
  // Jan=0 -> col 4 ('E'), ..., Nov=10 -> col 94 ('CQ'), Dez=11 -> col 103 ('CZ')
  return 4 + monthIdx * 9;
}

function gasMonthBaseCol(monthIdx: number): number {
  // Jan=0 -> col 4 ('E'), ..., Nov=10 -> col 124 ('DU'), Dez=11 -> col 136 ('EG')
  return 4 + monthIdx * 12;
}

function parseSharedStrings(xmlText: string | null): string[] {
  if (!xmlText) return [];
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const siNodes = Array.from(doc.getElementsByTagName('si'));
  return siNodes.map(si => {
    const tNodes = Array.from(si.getElementsByTagName('t'));
    return tNodes.map(t => t.textContent ?? '').join('');
  });
}

function getCellTextValue(cellEl: Element, sharedStrings: string[]): string {
  const type = cellEl.getAttribute('t');
  if (type === 's') {
    const vEl = cellEl.getElementsByTagName('v')[0];
    const idx = vEl ? parseInt(vEl.textContent ?? '', 10) : -1;
    return idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
  }
  if (type === 'inlineStr') {
    const tNodes = Array.from(cellEl.getElementsByTagName('t'));
    return tNodes.map(t => t.textContent ?? '').join('');
  }
  const vEl = cellEl.getElementsByTagName('v')[0];
  return vEl?.textContent ?? '';
}

function findOrCreateRow(sheetData: Element, doc: Document, rowNum: number): Element {
  const rows = Array.from(sheetData.children);
  for (const row of rows) {
    const r = parseInt(row.getAttribute('r') ?? '0', 10);
    if (r === rowNum) return row;
    if (r > rowNum) {
      const newRow = doc.createElementNS(SPREADSHEET_NS, 'row');
      newRow.setAttribute('r', String(rowNum));
      sheetData.insertBefore(newRow, row);
      return newRow;
    }
  }
  const newRow = doc.createElementNS(SPREADSHEET_NS, 'row');
  newRow.setAttribute('r', String(rowNum));
  sheetData.appendChild(newRow);
  return newRow;
}

function colLettersFromRef(ref: string): number {
  const letters = ref.replace(/\d+$/, '');
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function findOrCreateCell(sheetData: Element, doc: Document, colIndex: number, rowNum: number): Element {
  const rowEl = findOrCreateRow(sheetData, doc, rowNum);
  const ref = `${colIndexToLetter(colIndex)}${rowNum}`;
  const cells = Array.from(rowEl.children);
  for (const cell of cells) {
    const cellRef = cell.getAttribute('r') ?? '';
    if (cellRef === ref) return cell;
    if (colLettersFromRef(cellRef) > colIndex) {
      const newCell = doc.createElementNS(SPREADSHEET_NS, 'c');
      newCell.setAttribute('r', ref);
      rowEl.insertBefore(newCell, cell);
      return newCell;
    }
  }
  const newCell = doc.createElementNS(SPREADSHEET_NS, 'c');
  newCell.setAttribute('r', ref);
  rowEl.appendChild(newCell);
  return newCell;
}

function clearCellContent(cellEl: Element): void {
  cellEl.removeAttribute('t');
  while (cellEl.firstChild) {
    cellEl.removeChild(cellEl.firstChild);
  }
}

function setCellNumber(sheetData: Element, doc: Document, colIndex: number, rowNum: number, value: number): void {
  const cell = findOrCreateCell(sheetData, doc, colIndex, rowNum);
  clearCellContent(cell);
  const v = doc.createElementNS(SPREADSHEET_NS, 'v');
  v.textContent = String(value);
  cell.appendChild(v);
}

function setCellString(sheetData: Element, doc: Document, colIndex: number, rowNum: number, value: string): void {
  const cell = findOrCreateCell(sheetData, doc, colIndex, rowNum);
  clearCellContent(cell);
  cell.setAttribute('t', 'inlineStr');
  const is = doc.createElementNS(SPREADSHEET_NS, 'is');
  const t = doc.createElementNS(SPREADSHEET_NS, 't');
  t.textContent = value;
  is.appendChild(t);
  cell.appendChild(is);
}

function setCellFormula(
  sheetData: Element,
  doc: Document,
  colIndex: number,
  rowNum: number,
  formula: string,
  cachedValue?: number | string | null
): void {
  const cell = findOrCreateCell(sheetData, doc, colIndex, rowNum);
  clearCellContent(cell);
  const f = doc.createElementNS(SPREADSHEET_NS, 'f');
  f.textContent = formula.startsWith('=') ? formula.slice(1) : formula;
  cell.appendChild(f);
  if (cachedValue !== undefined && cachedValue !== null) {
    if (typeof cachedValue === 'string') {
      cell.setAttribute('t', 'str');
    }
    const v = doc.createElementNS(SPREADSHEET_NS, 'v');
    v.textContent = String(cachedValue);
    cell.appendChild(v);
  }
}

function setFormulaCachedValue(
  sheetData: Element,
  doc: Document,
  colIndex: number,
  rowNum: number,
  cachedValue: number | string
): void {
  const cell = findOrCreateCell(sheetData, doc, colIndex, rowNum);
  const fEl = cell.getElementsByTagName('f')[0];
  if (!fEl) return;
  const oldV = cell.getElementsByTagName('v')[0];
  if (oldV) cell.removeChild(oldV);
  if (typeof cachedValue === 'string') {
    cell.setAttribute('t', 'str');
  } else {
    cell.removeAttribute('t');
  }
  const v = doc.createElementNS(SPREADSHEET_NS, 'v');
  v.textContent = String(cachedValue);
  cell.appendChild(v);
}

function clearCachedFormulaValuesInRange(sheetData: Element, minCol: number, maxCol: number, minRow: number, maxRow: number): void {
  const rows = Array.from(sheetData.children);
  for (const row of rows) {
    const r = parseInt(row.getAttribute('r') ?? '0', 10);
    if (r < minRow || r > maxRow) continue;
    for (const cell of Array.from(row.children)) {
      const ref = cell.getAttribute('r') ?? '';
      const c = colLettersFromRef(ref);
      if (c < minCol || c > maxCol) continue;
      if (cell.getElementsByTagName('f').length > 0) {
        const vEl = cell.getElementsByTagName('v')[0];
        if (vEl) cell.removeChild(vEl);
      }
    }
  }
}

function extractBillCostBreakdown(bill: BillData): { valorConta: number; enviroTools: number; fluxoCaixa: number } {
  const items = bill.costItems || [];
  let valorConta = 0;
  let enviroTools = 0;
  let fluxoCaixa = 0;

  for (const item of items) {
    const val = parsePtBrNumber(item?.value);
    const label = (item?.name ?? '').toLowerCase();
    if (label.includes('enviro')) {
      enviroTools += val;
    } else if (label.includes('fluxo')) {
      fluxoCaixa += val;
    } else {
      valorConta += val;
    }
  }

  return {
    valorConta: Number(valorConta.toFixed(2)),
    enviroTools: Number(enviroTools.toFixed(2)),
    fluxoCaixa: Number(fluxoCaixa.toFixed(2))
  };
}

function normalizeStoreReading(raw: StoreReading | number | undefined): StoreReading | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') {
    return {
      reading: raw,
      constant: 1,
      adjustment: 1,
      calculatedConsumption: 0
    };
  }
  return raw;
}

/**
 * Serviço responsável por exportar a "Planilha Controladoria" de Água (.xlsx)
 * preservando 100% da formatação, estilos, fórmulas e histórico do modelo oficial,
 * atualizando os meses preenchidos e criando a aba de 2027 no mesmo padrão.
 */
@Injectable({
  providedIn: 'root'
})
export class ControladoriaExcelExportService {
  private readonly templatePath = 'templates/planilha-controladoria-agua.xlsx';
  private readonly gasTemplatePath = 'templates/planilha-controladoria-gas.xlsx';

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
    const zip = await JSZip.loadAsync(templateBytes);
    const sharedStrings = parseSharedStrings(await zip.file('xl/sharedStrings.xml')?.async('string') ?? null);

    const sheet2026Xml = await zip.file('xl/worksheets/sheet8.xml')?.async('string');
    if (!sheet2026Xml) {
      throw new Error('Aba "2026" não encontrada no modelo da Planilha Controladoria.');
    }

    const doc2026 = new DOMParser().parseFromString(sheet2026Xml, 'application/xml');
    const parsedRows = this.extractRowsMetadata(doc2026, sharedStrings, FIRST_STORE_ROW, LAST_STORE_ROW);
    const storesByNormLuc = this.indexStoresByUniqueLuc(params.stores);

    // 1. Atualiza cadastro (Contrato / Nome Fantasia) e Nov/Dez 2026 na aba 2026
    this.updateStoreMetadata(doc2026, parsedRows, storesByNormLuc);
    this.applyMonthsToSheet(doc2026, parsedRows, storesByNormLuc, params.bills, 2026, [10, 11]);

    // 2. Cria a aba 2027 clonando a estrutura e estilos da aba 2026
    const doc2027 = new DOMParser().parseFromString(sheet2026Xml, 'application/xml');
    this.prepareYear2027Sheet(doc2027, doc2026, parsedRows, storesByNormLuc);
    this.applyMonthsToSheet(
      doc2027,
      parsedRows,
      storesByNormLuc,
      params.bills,
      2027,
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      doc2026
    );

    const serializer = new XMLSerializer();
    zip.file('xl/worksheets/sheet8.xml', serializer.serializeToString(doc2026));
    zip.file('xl/worksheets/sheet11.xml', serializer.serializeToString(doc2027));

    // 3. Registra aba 2027 no workbook, rels, content types e força recálculo ao abrir
    await this.register2027SheetInPackage(zip, 'worksheets/sheet11.xml');

    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  async generateGasWorkbookBuffer(
    templateBytes: ArrayBuffer | Uint8Array,
    params: ControladoriaExportParams
  ): Promise<Uint8Array> {
    const zip = await JSZip.loadAsync(templateBytes);
    const sharedStrings = parseSharedStrings(await zip.file('xl/sharedStrings.xml')?.async('string') ?? null);

    const sheet2026Xml = await zip.file('xl/worksheets/sheet7.xml')?.async('string');
    if (!sheet2026Xml) {
      throw new Error('Aba "2026" não encontrada no modelo da Planilha Controladoria de Gás.');
    }

    const doc2026 = new DOMParser().parseFromString(sheet2026Xml, 'application/xml');
    const allRows = this.extractRowsMetadata(doc2026, sharedStrings, GAS_FIRST_STORE_ROW, GAS_LAST_STORE_ROW);
    const formulaRows = allRows.filter(r => r.rowNum <= GAS_FORMULA_LAST_ROW);
    const storesByNormLuc = this.indexStoresByUniqueLuc(params.stores);

    // 1. Atualiza cadastro e meses preenchidos de 2026 (Nov/Dez) na aba 2026
    this.updateStoreMetadata(doc2026, allRows, storesByNormLuc);
    this.applyGasMonthsToSheet(doc2026, formulaRows, storesByNormLuc, params.bills, 2026, [10, 11]);

    // 2. Cria a aba 2027 clonando a estrutura e estilos da aba 2026
    const doc2027 = new DOMParser().parseFromString(sheet2026Xml, 'application/xml');
    this.prepareGasYear2027Sheet(doc2027, doc2026, allRows, formulaRows, storesByNormLuc);
    this.applyGasMonthsToSheet(
      doc2027,
      formulaRows,
      storesByNormLuc,
      params.bills,
      2027,
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      doc2026
    );

    const serializer = new XMLSerializer();
    zip.file('xl/worksheets/sheet7.xml', serializer.serializeToString(doc2026));
    zip.file('xl/worksheets/sheet9.xml', serializer.serializeToString(doc2027));

    // 3. Registra aba 2027 no workbook, rels, content types e força recálculo ao abrir
    await this.register2027SheetInPackage(zip, 'worksheets/sheet9.xml');

    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  private extractRowsMetadata(
    doc: Document,
    sharedStrings: string[],
    firstRow = FIRST_STORE_ROW,
    lastRow = LAST_STORE_ROW
  ): ParsedStoreRow[] {
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    if (!sheetData) return [];

    const result: ParsedStoreRow[] = [];
    const rowMap = new Map<number, Element>();
    for (const row of Array.from(sheetData.children)) {
      const r = parseInt(row.getAttribute('r') ?? '0', 10);
      if (r >= firstRow && r <= lastRow) {
        rowMap.set(r, row);
      }
    }

    for (let r = firstRow; r <= lastRow; r++) {
      const rowEl = rowMap.get(r);
      let luc = '';
      let contrato = '';
      let name = '';
      if (rowEl) {
        for (const cell of Array.from(rowEl.children)) {
          const ref = cell.getAttribute('r') ?? '';
          const col = colLettersFromRef(ref);
          if (col === 0) luc = getCellTextValue(cell, sharedStrings).trim();
          else if (col === 1) contrato = getCellTextValue(cell, sharedStrings).trim();
          else if (col === 2) name = getCellTextValue(cell, sharedStrings).trim();
        }
      }
      result.push({
        rowNum: r,
        luc,
        normLuc: normalizeLuc(luc),
        contrato,
        name
      });
    }
    return result;
  }

  private indexStoresByUniqueLuc(stores: Store[]): Map<string, Store> {
    const grouped = new Map<string, Store[]>();
    for (const s of stores || []) {
      const k = normalizeLuc(s.luc);
      if (!k) continue;
      if (!grouped.has(k)) grouped.set(k, []);
      grouped.get(k)!.push(s);
    }

    const unique = new Map<string, Store>();
    for (const [k, list] of grouped.entries()) {
      // Ignora LUCs multi-evento (ex: MULTIPLAN HALL) que compartilham a mesma linha na planilha
      if (k === 'MULTIPLANHALL' || k === 'SCE01') continue;
      const active = list.find(x => x.active !== false) || list[0];
      unique.set(k, active);
    }
    return unique;
  }

  private updateStoreMetadata(
    doc: Document,
    rows: ParsedStoreRow[],
    storesByNormLuc: Map<string, Store>
  ): void {
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    if (!sheetData) return;

    for (const row of rows) {
      if (!row.normLuc) continue;
      const store = storesByNormLuc.get(row.normLuc);
      if (!store) continue;

      const cleanContrato = String(store.contrato ?? '').trim().replace(/^0+/, '');
      const currentContrato = row.contrato.replace(/^0+/, '');
      if (cleanContrato && cleanContrato !== currentContrato && /^\d+$/.test(cleanContrato)) {
        setCellNumber(sheetData, doc, 1, row.rowNum, Number(cleanContrato));
      }

      const cleanName = String(store.name ?? '').trim();
      if (
        cleanName &&
        cleanName.toUpperCase() !== row.name.toUpperCase() &&
        row.rowNum !== 110 &&
        row.name.toUpperCase() !== CENTRO_EVENTOS_NAME
      ) {
        setCellString(sheetData, doc, 2, row.rowNum, cleanName);
      }
    }
  }

  private getCellRawValue(doc: Document, colIndex: number, rowNum: number): string | null {
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    if (!sheetData) return null;
    const ref = `${colIndexToLetter(colIndex)}${rowNum}`;
    for (const row of Array.from(sheetData.children)) {
      if (parseInt(row.getAttribute('r') ?? '0', 10) !== rowNum) continue;
      for (const cell of Array.from(row.children)) {
        if (cell.getAttribute('r') === ref) {
          const v = cell.getElementsByTagName('v')[0]?.textContent;
          return v !== undefined && v !== null && v !== '' ? v : null;
        }
      }
    }
    return null;
  }

  private strip2026SheetArtifacts(doc: Document): void {
    // Remove vínculos específicos da aba 2026 (comentários VML, tabela Excel e printerSettings rel)
    for (const tagName of ['legacyDrawing', 'tableParts']) {
      for (const el of Array.from(doc.getElementsByTagName(tagName))) {
        el.parentNode?.removeChild(el);
      }
    }
    const pageSetup = doc.getElementsByTagName('pageSetup')[0];
    if (pageSetup) {
      pageSetup.removeAttribute('r:id');
      pageSetup.removeAttributeNS(REL_NS, 'id');
    }

    // Deixa todos os meses da aba 2027 abertos por padrão (mantendo outlineLevel="1" para recolher com "-")
    for (const colEl of Array.from(doc.getElementsByTagName('col'))) {
      colEl.removeAttribute('hidden');
      colEl.removeAttribute('collapsed');
    }
  }

  private prepareYear2027Sheet(
    doc: Document,
    doc2026: Document,
    rows: ParsedStoreRow[],
    storesByNormLuc: Map<string, Store>
  ): void {
    this.strip2026SheetArtifacts(doc);

    const sheetData = doc.getElementsByTagName('sheetData')[0];
    if (!sheetData) return;

    // Título da aba 2027
    setCellString(sheetData, doc, 0, 1, 'RATEIO ÁGUA 2027');

    // Atualiza cadastro na aba 2027
    this.updateStoreMetadata(doc, rows, storesByNormLuc);

    // Coluna D (Anterior) referencia Dezembro/2026 ('2026'!CZ) e grava valor em cache
    const decReadColIdx = monthBaseCol(11); // CZ
    for (const row of rows) {
      const r = row.rowNum;
      const decRaw = this.getCellRawValue(doc2026, decReadColIdx, r);
      const decNum = decRaw !== null && Number.isFinite(Number(decRaw)) ? Number(decRaw) : '';
      setCellFormula(sheetData, doc, 3, r, `IF('2026'!CZ${r}="","",'2026'!CZ${r})`, decNum);
    }

    // Limpa entradas dos 12 meses e padroniza fórmulas de 2027
    for (let m = 0; m < 12; m++) {
      const base = monthBaseCol(m);
      const totCol = colIndexToLetter(base + 7);
      const consCol = colIndexToLetter(base + 3);
      const readCol = colIndexToLetter(base);
      const virtCol = colIndexToLetter(base + 1);
      const adjCol = colIndexToLetter(base + 2);
      const prevReadCol = m === 0 ? 'D' : colIndexToLetter(monthBaseCol(m - 1));

      // Limpa inputs de cabeçalho (Valor conta, Enviro, Fluxo, Consumo m³, Ar Condicionado m³)
      for (const hdrRow of [2, 3, 4, 6, 16]) {
        const cell = findOrCreateCell(sheetData, doc, base + 7, hdrRow);
        clearCellContent(cell);
      }

      // Garante fórmula dinâmica de Incorridos (lojistas) em R$ (linha 17) e m³ (linha 19)
      setCellFormula(
        sheetData,
        doc,
        base + 7,
        17,
        `SUM(${totCol}${FIRST_STORE_ROW}:${totCol}${LAST_STORE_ROW})-SUMIF($C$${FIRST_STORE_ROW}:$C$${LAST_STORE_ROW},"${CENTRO_EVENTOS_NAME}",${totCol}${FIRST_STORE_ROW}:${totCol}${LAST_STORE_ROW})`
      );
      setCellFormula(
        sheetData,
        doc,
        base + 7,
        19,
        `IFERROR(SUM(${consCol}${FIRST_STORE_ROW}:${consCol}${LAST_STORE_ROW})-SUMIF($C$${FIRST_STORE_ROW}:$C$${LAST_STORE_ROW},"${CENTRO_EVENTOS_NAME}",${consCol}${FIRST_STORE_ROW}:${consCol}${LAST_STORE_ROW}),0)`
      );

      for (const row of rows) {
        const r = row.rowNum;
        // Limpa Leitura, Cons. Virtual, Ajuste
        for (const offset of [0, 1, 2]) {
          const cell = findOrCreateCell(sheetData, doc, base + offset, r);
          clearCellContent(cell);
        }

        // Consumo (sempre limpo quando Leitura estiver vazia)
        setCellFormula(
          sheetData,
          doc,
          base + 3,
          r,
          `IF(${readCol}${r}="","",IF(${virtCol}${r}="",IF(${adjCol}${r}="",${readCol}${r}-${prevReadCol}${r},(${readCol}${r}-${prevReadCol}${r})*${adjCol}${r}),${virtCol}${r}))`
        );

        // Var (%): Janeiro 2027 compara com Dezembro 2026 ('2026'!DG{r}); Fev..Dez compara com mês anterior
        if (m === 0) {
          setCellFormula(
            sheetData,
            doc,
            base + 4,
            r,
            `IF(${totCol}${r}="",0,IF(AND(${totCol}${r}=0,'2026'!DG${r}=0),0,IF('2026'!DG${r}=0,"N.Cons.",${totCol}${r}/'2026'!DG${r}-1)))`
          );
        }
      }

      clearCachedFormulaValuesInRange(sheetData, base, base + 7, 2, LAST_STORE_ROW);
    }
  }

  private getCellNumericValue(doc: Document, colIndex: number, rowNum: number): number {
    const sheetData = doc.getElementsByTagName('sheetData')[0];
    if (!sheetData) return 0;
    const ref = `${colIndexToLetter(colIndex)}${rowNum}`;
    for (const row of Array.from(sheetData.children)) {
      if (parseInt(row.getAttribute('r') ?? '0', 10) !== rowNum) continue;
      for (const cell of Array.from(row.children)) {
        if (cell.getAttribute('r') === ref) {
          const v = cell.getElementsByTagName('v')[0]?.textContent;
          const n = Number(v);
          return Number.isFinite(n) ? n : 0;
        }
      }
    }
    return 0;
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

      // Header inputs
      setCellNumber(sheetData, doc, base + 7, 2, valorConta);
      setCellNumber(sheetData, doc, base + 7, 3, enviroTools);
      setCellNumber(sheetData, doc, base + 7, 4, fluxoCaixa);
      setCellNumber(sheetData, doc, base + 7, 6, totalCons);
      setCellNumber(sheetData, doc, base + 7, 16, acCons);

      // Primeira passada: preenche leituras e calcula consumo + custo base de cada loja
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
          const adj = rCurr.adjustment !== undefined && Number(rCurr.adjustment) !== 1 ? Number(rCurr.adjustment) : null;

          if (reading !== null && (reading > 0 || cons > 0 || virt !== null)) {
            hasReading = true;
            setCellNumber(sheetData, doc, base, row.rowNum, reading);
            if (virt !== null) {
              setCellNumber(sheetData, doc, base + 1, row.rowNum, virt);
              rowCons = virt;
            } else {
              const prevRead = rPrev?.reading !== undefined && rPrev?.reading !== null
                ? Number(rPrev.reading)
                : this.getCellNumericValue(m === 0 && prevYearDoc ? prevYearDoc : doc, m === 0 ? monthBaseCol(11) : monthBaseCol(m - 1), row.rowNum);
              const expectedDiff = (reading - prevRead) * (adj ?? 1);
              if (Math.abs(expectedDiff - cons) > 0.001) {
                setCellNumber(sheetData, doc, base + 1, row.rowNum, cons);
                rowCons = cons;
              } else {
                clearCellContent(virtCell);
                rowCons = expectedDiff;
              }
            }
            if (adj !== null) {
              setCellNumber(sheetData, doc, base + 2, row.rowNum, adj);
            } else {
              clearCellContent(adjCell);
            }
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
          // Linha sem loja correspondente no sistema: lê valor já existente na planilha (ex: Nov preservado)
          const existingRead = readCell.getElementsByTagName('v')[0]?.textContent;
          if (existingRead !== undefined && existingRead !== '') {
            hasReading = true;
            rowCons = this.getCellNumericValue(doc, base + 3, row.rowNum);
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

      // Segunda passada: grava valores em cache de Custo R$, Rec. Fluxo, Custo total R$ e Var (%)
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

        const prevTotRS = this.getCellNumericValue(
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

      // Grava valores em cache do cabeçalho resumo (linhas 5, 7, 9, 10, 11..15, 17..19)
      const incorridosRS = sumTotRS - centroEventosTotRS;
      const commonM3 = totalCons - acCons - incorridosM3;
      setFormulaCachedValue(sheetData, doc, base + 7, 5, custoTotal);
      setFormulaCachedValue(sheetData, doc, base + 7, 7, unitPrice);
      setFormulaCachedValue(sheetData, doc, base + 7, 9, unitPrice);
      setFormulaCachedValue(sheetData, doc, base + 7, 10, sumMedicoes);
      setFormulaCachedValue(sheetData, doc, base + 7, 11, commonM3 * unitPrice);
      setFormulaCachedValue(sheetData, doc, base + 7, 12, totalCons > 0 ? commonM3 / totalCons : 0);
      setFormulaCachedValue(sheetData, doc, base + 7, 13, commonM3);
      setFormulaCachedValue(sheetData, doc, base + 1, 13, custoTotal > 0 ? incorridosRS / custoTotal : 0);
      setFormulaCachedValue(sheetData, doc, base + 7, 14, acCons * unitPrice);
      setFormulaCachedValue(sheetData, doc, base + 7, 15, totalCons > 0 ? acCons / totalCons : 0);
      setFormulaCachedValue(sheetData, doc, base + 7, 17, incorridosRS);
      setFormulaCachedValue(sheetData, doc, base + 7, 18, totalCons > 0 ? incorridosM3 / totalCons : 0);
      setFormulaCachedValue(sheetData, doc, base + 7, 19, incorridosM3);
    }
  }

  private prepareGasYear2027Sheet(
    doc: Document,
    doc2026: Document,
    allRows: ParsedStoreRow[],
    formulaRows: ParsedStoreRow[],
    storesByNormLuc: Map<string, Store>
  ): void {
    this.strip2026SheetArtifacts(doc);

    const sheetData = doc.getElementsByTagName('sheetData')[0];
    if (!sheetData) return;

    setCellString(sheetData, doc, 0, 1, 'RATEIO GÁS 2027');
    this.updateStoreMetadata(doc, allRows, storesByNormLuc);

    // Coluna D (Anterior) referencia Dezembro/2026 ('2026'!EG) e grava valor em cache
    const decReadColIdx = gasMonthBaseCol(11); // EG
    const decReadCol = colIndexToLetter(decReadColIdx);
    const decTotCol = colIndexToLetter(decReadColIdx + 10); // EQ
    for (const row of formulaRows) {
      const r = row.rowNum;
      const decRaw = this.getCellRawValue(doc2026, decReadColIdx, r);
      const decNum = decRaw !== null && Number.isFinite(Number(decRaw)) ? Number(decRaw) : '';
      setCellFormula(sheetData, doc, 3, r, `IF('2026'!${decReadCol}${r}="","",'2026'!${decReadCol}${r})`, decNum);
    }

    // Limpa entradas dos 12 meses e padroniza fórmulas de 2027
    for (let m = 0; m < 12; m++) {
      const base = gasMonthBaseCol(m);
      const readCol = colIndexToLetter(base);
      const virtCol = colIndexToLetter(base + 1);
      const adjMultCol = colIndexToLetter(base + 2);
      const adjAddCol = colIndexToLetter(base + 3);
      const fcmCol = colIndexToLetter(base + 4);
      const consInitCol = colIndexToLetter(base + 5);
      const consFccCol = colIndexToLetter(base + 6);
      const custoCol = colIndexToLetter(base + 8);
      const fluxoCol = colIndexToLetter(base + 9);
      const totCol = colIndexToLetter(base + 10);
      const prevReadCol = m === 0 ? 'D' : colIndexToLetter(gasMonthBaseCol(m - 1));
      const prevTotCol = m === 0 ? `'2026'!${decTotCol}` : colIndexToLetter(gasMonthBaseCol(m - 1) + 10);

      for (const hdrRow of [2, 3, 5, 11]) {
        const cell = findOrCreateCell(sheetData, doc, base + 10, hdrRow);
        clearCellContent(cell);
      }

      setCellFormula(sheetData, doc, base + 10, 4, `${totCol}2+${totCol}3`);
      setCellFormula(sheetData, doc, base + 10, 6, `IFERROR(${totCol}2/${totCol}5,0)`);
      setCellFormula(sheetData, doc, base + 10, 7, `IFERROR(${totCol}3/${totCol}9,0)`);
      setCellFormula(sheetData, doc, base + 10, 8, `${totCol}6+${totCol}7`);
      setCellFormula(sheetData, doc, base + 10, 9, `SUM(${consFccCol}${GAS_FIRST_STORE_ROW}:${consFccCol}${GAS_FORMULA_LAST_ROW})`);
      setCellFormula(sheetData, doc, base + 10, 10, `SUM(${totCol}${GAS_FIRST_STORE_ROW}:${totCol}${GAS_FORMULA_LAST_ROW})`);
      setCellFormula(sheetData, doc, base + 10, 12, `(${totCol}2-${totCol}10)+${totCol}3`);
      setCellFormula(sheetData, doc, base + 10, 13, `${totCol}10-${totCol}11`);

      for (const row of formulaRows) {
        const r = row.rowNum;
        for (const offset of [0, 1, 2, 3]) {
          const cell = findOrCreateCell(sheetData, doc, base + offset, r);
          clearCellContent(cell);
        }

        setCellFormula(
          sheetData,
          doc,
          base + 5,
          r,
          `IF(${readCol}${r}="",0,IF(${virtCol}${r}="",IF(${adjMultCol}${r}="",${readCol}${r}-${prevReadCol}${r},(${readCol}${r}-${prevReadCol}${r})*${adjMultCol}${r}),${virtCol}${r}))`
        );
        setCellFormula(
          sheetData,
          doc,
          base + 6,
          r,
          `IF(${virtCol}${r}=0,${consInitCol}${r}*${fcmCol}${r},${virtCol}${r})`
        );
        setCellFormula(
          sheetData,
          doc,
          base + 7,
          r,
          `IFERROR((${totCol}${r}/${prevTotCol}${r})-1,0)`
        );
        setCellFormula(
          sheetData,
          doc,
          base + 8,
          r,
          `IF(${adjAddCol}${r}=0,IFERROR(${consFccCol}${r}*${totCol}$6,0),IFERROR((${consFccCol}${r}*${totCol}$6)+${adjAddCol}${r},0))`
        );
        setCellFormula(sheetData, doc, base + 9, r, `IFERROR(${totCol}$7*${consFccCol}${r},0)`);
        setCellFormula(sheetData, doc, base + 10, r, `${custoCol}${r}+${fluxoCol}${r}`);
      }

      clearCachedFormulaValuesInRange(sheetData, base, base + 10, 2, GAS_FORMULA_LAST_ROW);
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

      // Header inputs
      setCellNumber(sheetData, doc, base + 10, 2, valorConta);
      setCellNumber(sheetData, doc, base + 10, 3, fluxoCaixa);
      setCellNumber(sheetData, doc, base + 10, 5, totalCons);
      const rescisao = this.getCellNumericValue(doc, base + 10, 11);
      if (rescisao === 0) setCellNumber(sheetData, doc, base + 10, 11, 0);

      const rowState = new Map<number, { consFcc: number; adjAdd: number }>();
      let sumMedicoes = 0;

      // Primeira passada: entradas + Consumo Inicial + Consumo c/ FCC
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
            : (this.getCellNumericValue(doc, base + 4, row.rowNum) || 1);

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
                : this.getCellNumericValue(
                    m === 0 && prevYearDoc ? prevYearDoc : doc,
                    m === 0 ? gasMonthBaseCol(11) : gasMonthBaseCol(m - 1),
                    row.rowNum
                  );
              const diff = reading - prevRead;
              consInit = adjMult !== null ? diff * adjMult : diff;
              consFcc = consInit * fcmVal;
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
            consInit = this.getCellNumericValue(doc, base + 5, row.rowNum);
            consFcc = this.getCellNumericValue(doc, base + 6, row.rowNum);
            adjAddVal = this.getCellNumericValue(doc, base + 3, row.rowNum);
          }
        }

        rowState.set(row.rowNum, { consFcc, adjAdd: adjAddVal });
        sumMedicoes += consFcc;
        setFormulaCachedValue(sheetData, doc, base + 5, row.rowNum, consInit);
        setFormulaCachedValue(sheetData, doc, base + 6, row.rowNum, consFcc);
      }

      const fluxoUnitPrice = sumMedicoes > 0 ? fluxoCaixa / sumMedicoes : 0;
      let sumTotRS = 0;

      // Segunda passada: Custo R$, Rec. Fluxo, Custo total R$ e Var (%)
      for (const row of rows) {
        const st = rowState.get(row.rowNum) ?? { consFcc: 0, adjAdd: 0 };
        const custoRS = st.adjAdd === 0 ? st.consFcc * unitPrice : st.consFcc * unitPrice + st.adjAdd;
        const recFluxo = fluxoUnitPrice * st.consFcc;
        const totRS = custoRS + recFluxo;
        sumTotRS += totRS;

        setFormulaCachedValue(sheetData, doc, base + 8, row.rowNum, custoRS);
        setFormulaCachedValue(sheetData, doc, base + 9, row.rowNum, recFluxo);
        setFormulaCachedValue(sheetData, doc, base + 10, row.rowNum, totRS);

        const prevTotRS = this.getCellNumericValue(
          m === 0 && prevYearDoc ? prevYearDoc : doc,
          m === 0 ? gasMonthBaseCol(11) + 10 : gasMonthBaseCol(m - 1) + 10,
          row.rowNum
        );
        const varPct = prevTotRS === 0 ? 0 : totRS / prevTotRS - 1;
        setFormulaCachedValue(sheetData, doc, base + 7, row.rowNum, varPct);
      }

      // Cabeçalho resumo (linhas 4, 6, 7, 8, 9, 10, 12, 13)
      setFormulaCachedValue(sheetData, doc, base + 10, 4, valorConta + fluxoCaixa);
      setFormulaCachedValue(sheetData, doc, base + 10, 6, unitPrice);
      setFormulaCachedValue(sheetData, doc, base + 10, 7, fluxoUnitPrice);
      setFormulaCachedValue(sheetData, doc, base + 10, 8, unitPrice + fluxoUnitPrice);
      setFormulaCachedValue(sheetData, doc, base + 10, 9, sumMedicoes);
      setFormulaCachedValue(sheetData, doc, base + 10, 10, sumTotRS);
      setFormulaCachedValue(sheetData, doc, base + 10, 12, valorConta - sumTotRS + fluxoCaixa);
      setFormulaCachedValue(sheetData, doc, base + 10, 13, sumTotRS - rescisao);
    }
  }

  private async register2027SheetInPackage(zip: JSZip, targetSheetPath: string): Promise<void> {
    const serializer = new XMLSerializer();

    // 1. xl/_rels/workbook.xml.rels: descobre próximo rId livre e remove calcChain rel
    let nextRId = 'rId18';
    const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
    if (relsXml) {
      const relsDoc = new DOMParser().parseFromString(relsXml, 'application/xml');
      const root = relsDoc.documentElement;
      let maxId = 0;
      for (const el of Array.from(root.children)) {
        const target = el.getAttribute('Target') ?? '';
        if (target === 'calcChain.xml') {
          root.removeChild(el);
          continue;
        }
        const m = /^rId(\d+)$/.exec(el.getAttribute('Id') ?? '');
        if (m) maxId = Math.max(maxId, parseInt(m[1], 10));
      }
      const existingSheetTarget = Array.from(root.children).find(
        el => el.getAttribute('Target') === targetSheetPath
      );
      if (existingSheetTarget) {
        nextRId = existingSheetTarget.getAttribute('Id') || `rId${maxId + 1}`;
      } else {
        nextRId = `rId${maxId + 1}`;
        const relEl = relsDoc.createElementNS(root.namespaceURI || '', 'Relationship');
        relEl.setAttribute('Id', nextRId);
        relEl.setAttribute(
          'Type',
          'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet'
        );
        relEl.setAttribute('Target', targetSheetPath);
        root.appendChild(relEl);
      }
      zip.file('xl/_rels/workbook.xml.rels', serializer.serializeToString(relsDoc));
    }

    // 2. xl/workbook.xml
    const wbXml = await zip.file('xl/workbook.xml')?.async('string');
    if (wbXml) {
      const wbDoc = new DOMParser().parseFromString(wbXml, 'application/xml');
      const sheetsEl = wbDoc.getElementsByTagName('sheets')[0];
      if (sheetsEl) {
        const existing2027 = Array.from(sheetsEl.children).find(s => s.getAttribute('name') === '2027');
        if (!existing2027) {
          let maxSheetId = 0;
          for (const s of Array.from(sheetsEl.children)) {
            maxSheetId = Math.max(maxSheetId, parseInt(s.getAttribute('sheetId') ?? '0', 10));
          }
          const sheetEl = wbDoc.createElementNS(SPREADSHEET_NS, 'sheet');
          sheetEl.setAttribute('name', '2027');
          sheetEl.setAttribute('sheetId', String(maxSheetId + 1));
          sheetEl.setAttributeNS(REL_NS, 'r:id', nextRId);
          const refSheet = Array.from(sheetsEl.children).find(
            s => s.getAttribute('name') === 'Planilha1' || s.getAttribute('name') === 'BASE'
          );
          if (refSheet) sheetsEl.insertBefore(sheetEl, refSheet);
          else sheetsEl.appendChild(sheetEl);
        } else {
          existing2027.setAttributeNS(REL_NS, 'r:id', nextRId);
        }
      }

      // Garante recálculo automático completo ao abrir no Excel
      let calcPr = wbDoc.getElementsByTagName('calcPr')[0];
      if (!calcPr) {
        calcPr = wbDoc.createElementNS(SPREADSHEET_NS, 'calcPr');
        wbDoc.documentElement.appendChild(calcPr);
      }
      calcPr.setAttribute('fullCalcOnLoad', '1');
      zip.file('xl/workbook.xml', serializer.serializeToString(wbDoc));
    }

    // 3. [Content_Types].xml
    const ctXml = await zip.file('[Content_Types].xml')?.async('string');
    if (ctXml) {
      const ctDoc = new DOMParser().parseFromString(ctXml, 'application/xml');
      const root = ctDoc.documentElement;
      for (const el of Array.from(root.children)) {
        if (el.getAttribute('PartName') === '/xl/calcChain.xml') {
          root.removeChild(el);
        }
      }
      const ctPartName = `/xl/${targetSheetPath}`;
      const hasTargetSheet = Array.from(root.children).some(
        el => el.getAttribute('PartName') === ctPartName
      );
      if (!hasTargetSheet) {
        const overrideEl = ctDoc.createElementNS(CONTENT_TYPES_NS, 'Override');
        overrideEl.setAttribute('PartName', ctPartName);
        overrideEl.setAttribute(
          'ContentType',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'
        );
        root.appendChild(overrideEl);
      }
      zip.file('[Content_Types].xml', serializer.serializeToString(ctDoc));
    }

    // Remove calcChain.xml para evitar conflito com fórmulas atualizadas/clonadas
    if (zip.file('xl/calcChain.xml')) {
      zip.remove('xl/calcChain.xml');
    }
  }
}
