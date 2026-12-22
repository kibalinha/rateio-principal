import { UtilityType } from '../models';
import { parsePtBrNumber } from './apportionment-engine.service';

export interface ParsedSheetGrid {
  name: string;
  grid: unknown[][];
}

export interface DetectedMonthBlock {
  id: string;                 // 'anterior' | '01'..'12'
  label: string;              // 'Novembro', 'Outubro', 'Anterior'...
  monthNumber: number | null; // 1..12 ou null para 'Anterior'
  year: number | null;
  startCol: number;
  endCol: number;
  hasReadings: boolean;
  readingsCount: number;
}

const MONTH_PATTERNS: Array<{ monthNumber: number; label: string; regex: RegExp }> = [
  { monthNumber: 1, label: 'Janeiro', regex: /^(janeiro|jan)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 2, label: 'Fevereiro', regex: /^(fevereiro|fev|feb)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 3, label: 'Março', regex: /^(marco|mar)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 4, label: 'Abril', regex: /^(abril|abr|apr)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 5, label: 'Maio', regex: /^(maio|mai|may)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 6, label: 'Junho', regex: /^(junho|jun)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 7, label: 'Julho', regex: /^(julho|jul)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 8, label: 'Agosto', regex: /^(agosto|ago|aug)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 9, label: 'Setembro', regex: /^(setembro|set|sep)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 10, label: 'Outubro', regex: /^(outubro|out|oct)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 11, label: 'Novembro', regex: /^(novembro|nov)(\s*[/\-]\s*\d{2,4})?$/i },
  { monthNumber: 12, label: 'Dezembro', regex: /^(dezembro|dez|dec)(\s*[/\-]\s*\d{2,4})?$/i }
];

const NOISE_ROW_PREFIXES = [
  'total',
  'subtotal',
  'total geral',
  'soma',
  'area comum',
  'areas comuns',
  'ar condicionado',
  'incorridos',
  'valor sap',
  'custo total',
  'consumo total',
  'valor do kwh',
  'valor do m3',
  'resumo',
  'media',
  'total recuperado'
];

export function normalizeHeaderText(val: unknown): string {
  return String(val ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Remove sufixos numéricos automáticos que o Excel cria em Tabelas Estruturadas
 * quando colunas têm nomes repetidos (ex: "LUC2" -> "luc", "Leitura86" -> "leitura",
 * "Ajuste88" -> "ajuste", "Cons. Virtual87" -> "cons. virtual", "Rec. Fluxo92" -> "rec. fluxo").
 */
export function stripExcelAutoNumberSuffix(normHeader: string): string {
  // Não altera cabeçalhos sintéticos ("coluna 1"), "bss-1"/"bss1" nem a unidade "m3"
  if (/^(coluna\s+\d+|bss[\s-]*\d+)$/i.test(normHeader) || /\bm3$/i.test(normHeader)) {
    return normHeader;
  }
  return normHeader.replace(/([a-z)%$])\d+$/i, '$1').trim();
}

export function parseCellNumber(val: unknown): number | null {
  if (val === undefined || val === null) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const str = String(val).trim();
  if (
    !str ||
    str === '-' ||
    str === '—' ||
    str === 'N/A' ||
    str === '#DIV/0!' ||
    str === '#VALUE!' ||
    str === '#REF!' ||
    str === '#N/A' ||
    str === '#NAME?' ||
    str === '#NUM!' ||
    str === '#NULL!'
  ) {
    return null;
  }
  if (/^[+-]?\d+(?:\.\d+)?e[+-]?\d+$/i.test(str)) {
    const sci = Number(str);
    return Number.isFinite(sci) ? sci : null;
  }
  // Rejeita textos alfanuméricos não numéricos (ex: "LOJA 2", "1001/1002", "2026-11", "BSS-1")
  if (!/^(?:R\$\s*)?[+-]?\s*\d[\d.,]*\s*(?:%|kWh|m³|m3)?$/i.test(str)) {
    return null;
  }
  const parsed = parsePtBrNumber(str);
  return Number.isFinite(parsed) ? parsed : null;
}

export function detectUtilityFromText(text: string): UtilityType | null {
  const n = normalizeHeaderText(text);
  if (!n) return null;
  if (/\b(energia|eletric|luz|kwh|ceee|cemig|subestacao|bss-?1)\b/.test(n)) return 'luz';
  if (/\b(agua|hidrometro|saneamento|dmae|esgoto)\b/.test(n)) return 'agua';
  if (/\b(gas|glp|sulgas|comgas|fcm)\b/.test(n)) return 'gas';
  return null;
}

export function chooseBestSheetIndex(
  sheets: ParsedSheetGrid[],
  utilityType?: UtilityType,
  selectedMonth?: string
): number {
  if (!sheets || sheets.length <= 1) return 0;

  const targetYear = selectedMonth ? Number(selectedMonth.split('-')[0]) : null;
  let bestIdx = 0;
  let bestScore = -999;

  sheets.forEach((sheet, idx) => {
    let score = 0;
    const sheetUtil = detectUtilityFromText(sheet.name);
    if (utilityType && sheetUtil === utilityType) score += 60;
    else if (utilityType && sheetUtil && sheetUtil !== utilityType) score -= 40;

    const topText = (sheet.grid || [])
      .slice(0, 3)
      .flat()
      .map(c => String(c ?? ''))
      .join(' ');
    const topUtil = detectUtilityFromText(topText);
    if (utilityType && topUtil === utilityType) score += 30;
    else if (utilityType && topUtil && topUtil !== utilityType) score -= 20;

    // Penaliza abas-modelo com "XXXX" e favorece abas com o ano do mês selecionado
    const combinedTitle = `${sheet.name} ${topText}`;
    if (/\bxxxx\b/i.test(combinedTitle)) score -= 25;
    if (targetYear && combinedTitle.includes(String(targetYear))) score += 25;

    const headerRow = findHeaderRowIndex(sheet.grid || []);
    if (headerRow >= 0) {
      score += 20;
      const blocks = detectMonthBlocks(sheet.grid || [], headerRow);
      const monthsWithData = blocks.filter(b => b.monthNumber !== null && b.hasReadings).length;
      if (monthsWithData > 0) score += 15 + Math.min(monthsWithData, 12);
    }

    const nonEmptyRows = (sheet.grid || []).filter(r => r.some(c => String(c ?? '').trim() !== '')).length;
    if (nonEmptyRows >= 5) score += 5;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });

  return bestIdx;
}

export function classifyHeaderCell(cellText: string): string | null {
  const nh = stripExcelAutoNumberSuffix(normalizeHeaderText(cellText));
  if (!nh || nh.length > 60) return null;

  if (nh === 'luc' || nh === 'suc' || /\bluc\b/.test(nh) || nh.includes('unidade') || nh === 'box' || nh === 'espaco' || nh === 'ponto') {
    return 'luc';
  }
  if (nh.includes('contrato') || nh === 'contr' || nh.startsWith('contr.') || nh === 'n contrato') {
    return 'contrato';
  }
  if (
    nh.includes('nome fantasia') ||
    nh.includes('nome da loja') ||
    nh.includes('razao social') ||
    nh.includes('lojista') ||
    nh.includes('locatario') ||
    nh === 'fantasia' ||
    nh === 'loja' ||
    nh === 'descricao' ||
    (nh.includes('nome') && !nh.includes('medidor'))
  ) {
    return 'storeName';
  }
  if (
    (nh.includes('medidor') || nh.includes('hidrometro') || nh.includes('relogio') || nh.includes('serie') || nh.includes('patrimonio')) &&
    !nh.includes('const')
  ) {
    return 'meterNumber';
  }
  if (nh.includes('leitura anterior') || nh.includes('leit. ant') || nh.includes('leit ant') || nh === 'anterior' || nh === 'mes anterior') {
    return 'prevReading';
  }
  if (
    !nh.includes('anterior') &&
    !nh.includes('ant') &&
    (nh.includes('leitura atual') ||
      nh.includes('preencher') ||
      nh.includes('medicao atual') ||
      nh.includes('valor medido') ||
      nh === 'leitura' ||
      nh.includes('leitura') ||
      nh === 'ponteiro' ||
      nh === 'atual')
  ) {
    return 'reading';
  }
  if (nh.includes('const.') || nh.includes('constante') || nh === 'const' || nh === 'tc' || nh === 'fator tc') {
    return 'constant';
  }
  if (nh.includes('virtual') || nh.includes('cons. virtual')) {
    return 'virtual';
  }
  if (nh.includes('aj(+)') || nh.includes('ajuste (+)') || nh.includes('ajuste(+)') || nh.includes('ajuste add') || nh.includes('adicional')) {
    return 'adjustmentAdd';
  }
  if (nh === 'ajuste' || nh.includes('ajuste (x)') || nh.includes('ajuste(x)') || nh === 'aj(x)' || nh.includes('fator ajuste')) {
    return 'adjustment';
  }
  if (nh.includes('fcm') || nh.includes('fator correcao')) {
    return 'fcm';
  }
  if (nh.includes('rec. fluxo') || nh.includes('fluxo') || nh.includes('custo fluxo')) {
    return 'fluxoCost';
  }
  if (
    nh === 'consumo' ||
    nh.includes('consumo kwh') ||
    nh.includes('consumo m3') ||
    nh === 'consumo (kwh)' ||
    nh === 'consumo (m3)' ||
    nh.includes('consumo inicial') ||
    nh.includes('consumo c/')
  ) {
    return 'consumption';
  }
  if (nh.includes('custo') || nh === 'var (%)' || nh === 'var%') {
    return 'metric';
  }
  if (nh.includes('obs') || nh.includes('observacao') || nh.includes('nota') || nh.includes('comentario') || nh.includes('justificativa')) {
    return 'note';
  }

  return null;
}

export function findHeaderRowIndex(grid: unknown[][]): number {
  if (!grid || grid.length === 0) return -1;

  const limit = Math.min(grid.length, 85);
  let bestRow = -1;
  let bestScore = 0;

  for (let r = 0; r < limit; r++) {
    const row = grid[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    const categories = new Set<string>();
    let textCells = 0;
    let numericCells = 0;
    let totalHeaderHits = 0;

    for (let c = 0; c < row.length; c++) {
      const raw = row[c];
      const str = String(raw ?? '').trim();
      if (!str) continue;

      if (typeof raw === 'number' || /^[\d.,+\-%R$\s]+$/.test(str)) {
        numericCells++;
      } else {
        textCells++;
      }

      const role = classifyHeaderCell(str);
      if (role) {
        categories.add(role);
        totalHeaderHits++;
      }
    }

    if (categories.size < 2) continue;
    if (numericCells > textCells && categories.size < 3) continue;

    const hasId = categories.has('luc') || categories.has('contrato') || categories.has('storeName') || categories.has('meterNumber');
    const hasReading = categories.has('reading') || categories.has('prevReading') || categories.has('virtual');

    if (!hasId) continue;

    let score = categories.size * 10 + Math.min(totalHeaderHits, 30);
    if (categories.has('luc')) score += 12;
    if (categories.has('contrato')) score += 8;
    if (categories.has('storeName')) score += 10;
    if (hasReading) score += 10;

    if (score > bestScore) {
      bestScore = score;
      bestRow = r;
    }
  }

  return bestRow;
}

function parseMonthBannerCell(val: unknown): { id: string; label: string; monthNumber: number | null; year: number | null } | null {
  const raw = String(val ?? '').trim();
  if (!raw || raw.length > 30) return null;
  const norm = normalizeHeaderText(raw);

  if (norm === 'anterior' || norm === 'mes anterior' || norm === 'base anterior') {
    return { id: 'anterior', label: 'Anterior', monthNumber: null, year: null };
  }

  // Formato MM/YYYY ou YYYY-MM
  const isoMatch = norm.match(/^(\d{4})[-/](\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    if (m >= 1 && m <= 12) {
      const mInfo = MONTH_PATTERNS[m - 1];
      return { id: String(m).padStart(2, '0'), label: `${mInfo.label}/${y}`, monthNumber: m, year: y };
    }
  }
  const brMatch = norm.match(/^(\d{1,2})[-/](\d{2,4})$/);
  if (brMatch) {
    const m = Number(brMatch[1]);
    let y = Number(brMatch[2]);
    if (y < 100) y += 2000;
    if (m >= 1 && m <= 12 && y >= 2000 && y <= 2100) {
      const mInfo = MONTH_PATTERNS[m - 1];
      return { id: String(m).padStart(2, '0'), label: `${mInfo.label}/${y}`, monthNumber: m, year: y };
    }
  }

  for (const mp of MONTH_PATTERNS) {
    if (mp.regex.test(norm)) {
      const yearMatch = norm.match(/(\d{2,4})$/);
      let year: number | null = null;
      if (yearMatch) {
        year = Number(yearMatch[1]);
        if (year < 100) year += 2000;
      }
      return {
        id: String(mp.monthNumber).padStart(2, '0'),
        label: mp.label,
        monthNumber: mp.monthNumber,
        year
      };
    }
  }

  return null;
}

export function detectYearFromTopRows(grid: unknown[][], headerRowIndex: number): number | null {
  const limit = Math.min(grid.length, Math.max(headerRowIndex, 5));
  for (let r = 0; r < limit; r++) {
    const row = grid[r] || [];
    for (let c = 0; c < Math.min(row.length, 6); c++) {
      const m = String(row[c] ?? '').match(/\b(20\d{2})\b/);
      if (m) return Number(m[1]);
    }
  }
  return null;
}

export function detectMonthBlocks(grid: unknown[][], headerRowIndex: number): DetectedMonthBlock[] {
  if (headerRowIndex <= 0) return [];

  const maxCols = grid.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);
  const detectedYear = detectYearFromTopRows(grid, headerRowIndex);

  let bestBannerRow = -1;
  let bestMatches: Array<{ col: number; info: { id: string; label: string; monthNumber: number | null; year: number | null } }> = [];

  for (let r = 0; r < headerRowIndex; r++) {
    const row = grid[r] || [];
    const matches: Array<{ col: number; info: { id: string; label: string; monthNumber: number | null; year: number | null } }> = [];
    for (let c = 0; c < row.length; c++) {
      const info = parseMonthBannerCell(row[c]);
      if (info) {
        matches.push({ col: c, info });
      }
    }
    const realMonthCount = matches.filter(m => m.info.monthNumber !== null).length;
    if (realMonthCount >= 2 && matches.length > bestMatches.length) {
      bestMatches = matches;
      bestBannerRow = r;
    }
  }

  if (bestBannerRow < 0 || bestMatches.length < 2) return [];

  const headerRow = grid[headerRowIndex] || [];
  const dataRows = grid.slice(headerRowIndex + 1);

  return bestMatches.map((m, idx) => {
    const startCol = m.col;
    const endCol = idx + 1 < bestMatches.length ? bestMatches[idx + 1].col - 1 : maxCols - 1;

    // Descobre colunas de leitura / virtual dentro deste bloco para contar registros preenchidos
    let readingCol = -1;
    let virtualCol = -1;
    for (let c = startCol; c <= endCol; c++) {
      const role = classifyHeaderCell(String(headerRow[c] ?? ''));
      if (readingCol < 0 && role === 'reading') readingCol = c;
      if (virtualCol < 0 && role === 'virtual') virtualCol = c;
    }

    let readingsCount = 0;
    if (readingCol >= 0 || virtualCol >= 0) {
      for (const row of dataRows) {
        if (!Array.isArray(row)) continue;
        const rd = readingCol >= 0 ? parseCellNumber(row[readingCol]) : null;
        const vt = virtualCol >= 0 ? parseCellNumber(row[virtualCol]) : null;
        if ((rd !== null && rd > 0) || (vt !== null && vt > 0)) {
          readingsCount++;
        }
      }
    }

    return {
      id: m.info.id,
      label: m.info.label,
      monthNumber: m.info.monthNumber,
      year: m.info.year ?? detectedYear,
      startCol,
      endCol,
      hasReadings: readingsCount > 0,
      readingsCount
    };
  });
}

export function isNoiseRowValues(values: string[]): boolean {
  const nonEmpty = values.map(v => v.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return true;

  const firstNorm = normalizeHeaderText(nonEmpty[0]);
  const secondNorm = nonEmpty[1] ? normalizeHeaderText(nonEmpty[1]) : '';
  const thirdNorm = nonEmpty[2] ? normalizeHeaderText(nonEmpty[2]) : '';

  for (const prefix of NOISE_ROW_PREFIXES) {
    if (
      firstNorm === prefix ||
      firstNorm.startsWith(`${prefix} `) ||
      secondNorm === prefix ||
      thirdNorm === prefix
    ) {
      return true;
    }
  }

  // Linha de cabeçalho repetida no meio da tabela
  if (
    (firstNorm === 'luc' || firstNorm === 'suc') &&
    (secondNorm.includes('contrato') || thirdNorm.includes('nome') || secondNorm.includes('loja'))
  ) {
    return true;
  }

  return false;
}
