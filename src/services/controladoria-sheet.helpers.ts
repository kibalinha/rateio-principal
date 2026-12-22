import JSZip from 'jszip';
import { BillData, Store, StoreReading } from '../models';
import {
  ReconciliationBalanceResult,
  parsePtBrNumber,
  roundCurrency
} from './apportionment-engine.service';
import { normalizeLuc } from './apportionment/store-identity';

export const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

export const FIRST_STORE_ROW = 21;
export const LAST_STORE_ROW = 336;
export const GAS_FIRST_STORE_ROW = 15;
export const GAS_LAST_STORE_ROW = 328;
export const GAS_FORMULA_LAST_ROW = 261;
export const ENERGIA_FIRST_STORE_ROW = 38;
export const ENERGIA_LAST_STORE_ROW = 351;
export const CENTRO_EVENTOS_NAME = 'CENTRO DE EVENTOS';

export interface ParsedStoreRow {
  rowNum: number;
  luc: string;
  normLuc: string;
  contrato: string;
  name: string;
}

export interface ControladoriaReconciliationEntry {
  utility: 'agua' | 'gas' | 'luz';
  period: string;
  balance: ReconciliationBalanceResult;
}

export function buildReconciliationNote(balance: ReconciliationBalanceResult): string {
  if (!balance.needsAdjustmentLine) {
    return 'Conciliação exata (R$ 0,00 de resíduo)';
  }
  const formatted = Math.abs(balance.suggestedAdminAdjustment).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const sign = balance.suggestedAdminAdjustment < 0 ? '-' : '';
  return `Ajuste de Arredondamento (Administração): ${sign}R$ ${formatted} (${balance.diffCents} centavo(s))`;
}

export function colIndexToLetter(index: number): string {
  let col = '';
  let n = index;
  while (n >= 0) {
    col = String.fromCharCode((n % 26) + 65) + col;
    n = Math.floor(n / 26) - 1;
  }
  return col;
}

export function monthBaseCol(monthIdx: number): number {
  // Jan=0 -> col 4 ('E'), ..., Nov=10 -> col 94 ('CQ'), Dez=11 -> col 103 ('CZ')
  return 4 + monthIdx * 9;
}

export function energiaMonthBaseCol(monthIdx: number): number {
  // Jan=0 -> col 4 ('E'), ..., Nov=10 -> col 104 ('DA'), Dez=11 -> col 114 ('DK')
  return 4 + monthIdx * 10;
}

export function gasMonthBaseCol(monthIdx: number): number {
  // Jan=0 -> col 4 ('E'), ..., Nov=10 -> col 124 ('DU'), Dez=11 -> col 136 ('EG')
  return 4 + monthIdx * 12;
}

export function colLettersFromRef(ref: string): number {
  const letters = ref.replace(/\d+$/, '');
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

export function parseSharedStrings(xmlText: string | null): string[] {
  if (!xmlText) return [];
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const siNodes = Array.from(doc.getElementsByTagName('si'));
  return siNodes.map(si => {
    const tNodes = Array.from(si.getElementsByTagName('t'));
    return tNodes.map(t => t.textContent ?? '').join('');
  });
}

export function getCellTextValue(cellEl: Element, sharedStrings: string[]): string {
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

export function findOrCreateRow(sheetData: Element, doc: Document, rowNum: number): Element {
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

export function findOrCreateCell(sheetData: Element, doc: Document, colIndex: number, rowNum: number): Element {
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

export function clearCellContent(cellEl: Element): void {
  cellEl.removeAttribute('t');
  while (cellEl.firstChild) {
    cellEl.removeChild(cellEl.firstChild);
  }
}

export function setCellNumber(sheetData: Element, doc: Document, colIndex: number, rowNum: number, value: number): void {
  const cell = findOrCreateCell(sheetData, doc, colIndex, rowNum);
  clearCellContent(cell);
  const v = doc.createElementNS(SPREADSHEET_NS, 'v');
  v.textContent = String(value);
  cell.appendChild(v);
}

export function setCellString(sheetData: Element, doc: Document, colIndex: number, rowNum: number, value: string): void {
  const cell = findOrCreateCell(sheetData, doc, colIndex, rowNum);
  clearCellContent(cell);
  cell.setAttribute('t', 'inlineStr');
  const is = doc.createElementNS(SPREADSHEET_NS, 'is');
  const t = doc.createElementNS(SPREADSHEET_NS, 't');
  t.textContent = value;
  is.appendChild(t);
  cell.appendChild(is);
}

export function setCellFormula(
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

export function setFormulaCachedValue(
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

export function clearCachedFormulaValuesInRange(
  sheetData: Element,
  minCol: number,
  maxCol: number,
  minRow: number,
  maxRow: number
): void {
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

export function getCellRawValue(doc: Document, colIndex: number, rowNum: number): string | null {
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

export function getCellNumericValue(doc: Document, colIndex: number, rowNum: number): number {
  const raw = getCellRawValue(doc, colIndex, rowNum);
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export function extractBillCostBreakdown(
  bill: BillData
): { valorConta: number; enviroTools: number; fluxoCaixa: number } {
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
    valorConta: roundCurrency(valorConta),
    enviroTools: roundCurrency(enviroTools),
    fluxoCaixa: roundCurrency(fluxoCaixa)
  };
}

export function normalizeStoreReading(raw: StoreReading | number | undefined): StoreReading | null {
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

export function hasEnergiaBillData(bill: BillData | undefined): boolean {
  if (!bill) return false;
  const costSum = (bill.costItems ?? []).reduce((s, item) => s + Math.abs(Number(item?.value ?? 0)), 0);
  if (costSum > 0) return true;
  const ci = bill.consumptionInput;
  if (ci && (Number(ci.bss1 ?? 0) > 0 || Number(ci.bss2 ?? 0) > 0 || Number(ci.bss3 ?? 0) > 0 || Number(ci.bss4 ?? 0) > 0)) {
    return true;
  }
  if (Number(bill.acInput ?? 0) > 0) return true;
  const readings = bill.readings ?? {};
  return Object.values(readings).some(r => {
    const n = normalizeStoreReading(r);
    return (n?.reading !== undefined && n?.reading !== null) ||
      (n?.virtual !== undefined && n?.virtual !== null);
  });
}

export function extractRowsMetadata(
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

export function indexStoresByUniqueLuc(stores: Store[]): Map<string, Store> {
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
    if (k === 'multiplanhall' || k === 'sce01') continue;
    const active = list.find(x => x.active !== false) || list[0];
    unique.set(k, active);
  }
  return unique;
}

export function updateStoreMetadata(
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

export function strip2026SheetArtifacts(doc: Document): void {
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

export function prepareYear2027Sheet(
  doc: Document,
  doc2026: Document,
  rows: ParsedStoreRow[],
  storesByNormLuc: Map<string, Store>
): void {
  strip2026SheetArtifacts(doc);

  const sheetData = doc.getElementsByTagName('sheetData')[0];
  if (!sheetData) return;

  setCellString(sheetData, doc, 0, 1, 'RATEIO ÁGUA 2027');
  updateStoreMetadata(doc, rows, storesByNormLuc);

  const decReadColIdx = monthBaseCol(11); // CZ
  for (const row of rows) {
    const r = row.rowNum;
    const decRaw = getCellRawValue(doc2026, decReadColIdx, r);
    const decNum = decRaw !== null && Number.isFinite(Number(decRaw)) ? Number(decRaw) : '';
    setCellFormula(sheetData, doc, 3, r, `IF('2026'!CZ${r}="","",'2026'!CZ${r})`, decNum);
  }

  for (let m = 0; m < 12; m++) {
    const base = monthBaseCol(m);
    const totCol = colIndexToLetter(base + 7);
    const consCol = colIndexToLetter(base + 3);
    const readCol = colIndexToLetter(base);
    const virtCol = colIndexToLetter(base + 1);
    const adjCol = colIndexToLetter(base + 2);
    const prevReadCol = m === 0 ? 'D' : colIndexToLetter(monthBaseCol(m - 1));

    for (const hdrRow of [2, 3, 4, 6, 16]) {
      const cell = findOrCreateCell(sheetData, doc, base + 7, hdrRow);
      clearCellContent(cell);
    }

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
      for (const offset of [0, 1, 2]) {
        const cell = findOrCreateCell(sheetData, doc, base + offset, r);
        clearCellContent(cell);
      }

      setCellFormula(
        sheetData,
        doc,
        base + 3,
        r,
        `IF(${readCol}${r}="","",IF(${virtCol}${r}="",IF(${adjCol}${r}="",${readCol}${r}-${prevReadCol}${r},(${readCol}${r}-${prevReadCol}${r})*${adjCol}${r}),${virtCol}${r}))`
      );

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

export function prepareGasYear2027Sheet(
  doc: Document,
  doc2026: Document,
  allRows: ParsedStoreRow[],
  formulaRows: ParsedStoreRow[],
  storesByNormLuc: Map<string, Store>
): void {
  strip2026SheetArtifacts(doc);

  const sheetData = doc.getElementsByTagName('sheetData')[0];
  if (!sheetData) return;

  setCellString(sheetData, doc, 0, 1, 'RATEIO GÁS 2027');
  updateStoreMetadata(doc, allRows, storesByNormLuc);

  const decReadColIdx = gasMonthBaseCol(11); // EG
  const decReadCol = colIndexToLetter(decReadColIdx);
  const decTotCol = colIndexToLetter(decReadColIdx + 10); // EQ
  for (const row of formulaRows) {
    const r = row.rowNum;
    const decRaw = getCellRawValue(doc2026, decReadColIdx, r);
    const decNum = decRaw !== null && Number.isFinite(Number(decRaw)) ? Number(decRaw) : '';
    setCellFormula(sheetData, doc, 3, r, `IF('2026'!${decReadCol}${r}="","",'2026'!${decReadCol}${r})`, decNum);
  }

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

export function prepareEnergiaYear2027Sheet(
  doc: Document,
  doc2026: Document,
  rows: ParsedStoreRow[],
  storesByNormLuc: Map<string, Store>
): void {
  strip2026SheetArtifacts(doc);

  const sheetData = doc.getElementsByTagName('sheetData')[0];
  if (!sheetData) return;

  setCellString(sheetData, doc, 0, 1, 'RATEIO ENERGIA 2027');
  updateStoreMetadata(doc, rows, storesByNormLuc);

  const decReadColIdx = energiaMonthBaseCol(11); // DK
  const decReadCol = colIndexToLetter(decReadColIdx);
  const decTotColIdx = decReadColIdx + 8; // DS

  for (let r = 2; r <= 24; r++) {
    setCellNumber(sheetData, doc, 3, r, getCellNumericValue(doc2026, decTotColIdx, r));
  }
  setCellFormula(sheetData, doc, 3, 25, 'SUM(D2:D20)', getCellNumericValue(doc2026, decTotColIdx, 25));
  setCellFormula(sheetData, doc, 3, 26, 'SUM(D21:D24)', getCellNumericValue(doc2026, decTotColIdx, 26));
  setCellFormula(sheetData, doc, 3, 27, 'IFERROR(D25/D26,0)', getCellNumericValue(doc2026, decTotColIdx, 27));
  setCellNumber(sheetData, doc, 3, 28, getCellNumericValue(doc2026, decTotColIdx - 1, 28) || getCellNumericValue(doc2026, decTotColIdx, 28));
  setCellNumber(sheetData, doc, 3, 30, getCellNumericValue(doc2026, decReadColIdx + 3, 30) || getCellNumericValue(doc2026, decTotColIdx, 30));
  setCellNumber(sheetData, doc, 3, 31, getCellNumericValue(doc2026, decTotColIdx - 1, 31) || getCellNumericValue(doc2026, decTotColIdx, 31));
  setCellNumber(sheetData, doc, 3, 33, getCellNumericValue(doc2026, decTotColIdx, 33) || getCellNumericValue(doc2026, decReadColIdx - 1, 33));
  setCellNumber(sheetData, doc, 3, 34, getCellNumericValue(doc2026, decTotColIdx - 1, 34) || getCellNumericValue(doc2026, decTotColIdx, 34));
  setCellNumber(sheetData, doc, 3, 36, getCellNumericValue(doc2026, decReadColIdx - 1, 36) || getCellNumericValue(doc2026, decTotColIdx, 36));

  for (const row of rows) {
    const decReadVal = getCellNumericValue(doc2026, decReadColIdx, row.rowNum);
    setCellFormula(sheetData, doc, 3, row.rowNum, `'2026'!${decReadCol}${row.rowNum}`, decReadVal);
  }

  for (let m = 0; m < 12; m++) {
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
    const prevTotRefPrefix = m === 0 ? "'2026'!DS" : colIndexToLetter(energiaMonthBaseCol(m - 1) + 8);
    const labelColIdx = m === 0 ? 4 : base - 1;

    for (let r = 2; r <= 24; r++) {
      setCellNumber(sheetData, doc, base + 8, r, 0);
    }
    setCellFormula(sheetData, doc, base + 8, 25, `SUM(${totCol}2:${totCol}20)`, 0);
    setCellNumber(sheetData, doc, base + 8, 33, 0);
    setCellNumber(sheetData, doc, labelColIdx, 33, 0);
    clearCachedFormulaValuesInRange(sheetData, base, base + 8, 25, 36);

    for (const row of rows) {
      const r = row.rowNum;
      const rowEl = findOrCreateRow(sheetData, doc, r);
      clearCellContent(findOrCreateCell(rowEl, doc, base, r));
      clearCellContent(findOrCreateCell(rowEl, doc, base + 2, r));
      clearCellContent(findOrCreateCell(rowEl, doc, base + 3, r));
      clearCellContent(findOrCreateCell(rowEl, doc, base + 7, r));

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
    }
  }
}

export async function register2027SheetInPackage(zip: JSZip, targetSheetPath: string): Promise<void> {
  const serializer = new XMLSerializer();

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

    let calcPr = wbDoc.getElementsByTagName('calcPr')[0];
    if (!calcPr) {
      calcPr = wbDoc.createElementNS(SPREADSHEET_NS, 'calcPr');
      wbDoc.documentElement.appendChild(calcPr);
    }
    calcPr.setAttribute('fullCalcOnLoad', '1');
    zip.file('xl/workbook.xml', serializer.serializeToString(wbDoc));
  }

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

  if (zip.file('xl/calcChain.xml')) {
    zip.remove('xl/calcChain.xml');
  }
}
