import JSZip from 'jszip';
import { CalculatorExcelOptions } from '../models';
import { calculateReadingDifference, computeReconciliationBalance } from './apportionment-engine.service';
import { isHighVariation } from './bill-table.helpers';

type CellStyleKey =
  | 'default'
  | 'title'
  | 'subtitle'
  | 'sectionDark'
  | 'sectionAntes'
  | 'sectionDepois'
  | 'sectionDelta'
  | 'sectionStatus'
  | 'headerDark'
  | 'headerAntes'
  | 'headerDepois'
  | 'headerDelta'
  | 'headerStatus'
  | 'text'
  | 'textZebra'
  | 'textCenter'
  | 'textCenterZebra'
  | 'num'
  | 'numZebra'
  | 'numAntes'
  | 'numDepois'
  | 'brl'
  | 'brlZebra'
  | 'brlAntes'
  | 'brlDepois'
  | 'brl4'
  | 'brl4Zebra'
  | 'pct'
  | 'pctZebra'
  | 'varOk'
  | 'varAlert'
  | 'statusOk'
  | 'statusPending'
  | 'statusExcluded'
  | 'statusJustified'
  | 'totalLabel'
  | 'totalNum'
  | 'totalBrl'
  | 'totalPct'
  | 'kpiLabel'
  | 'kpiValue'
  | 'kpiBrl'
  | 'kpiOk'
  | 'kpiAlert';

const STYLE_INDEX: Record<CellStyleKey, number> = {
  default: 0,
  title: 1,
  subtitle: 2,
  sectionDark: 3,
  sectionAntes: 4,
  sectionDepois: 5,
  sectionDelta: 6,
  sectionStatus: 7,
  headerDark: 8,
  headerAntes: 9,
  headerDepois: 10,
  headerDelta: 11,
  headerStatus: 12,
  text: 13,
  textZebra: 14,
  textCenter: 15,
  textCenterZebra: 16,
  num: 17,
  numZebra: 18,
  numAntes: 19,
  numDepois: 20,
  brl: 21,
  brlZebra: 22,
  brlAntes: 23,
  brlDepois: 24,
  brl4: 25,
  brl4Zebra: 26,
  pct: 27,
  pctZebra: 28,
  varOk: 29,
  varAlert: 30,
  statusOk: 31,
  statusPending: 32,
  statusExcluded: 33,
  statusJustified: 34,
  totalLabel: 35,
  totalNum: 36,
  totalBrl: 37,
  totalPct: 38,
  kpiLabel: 39,
  kpiValue: 40,
  kpiBrl: 41,
  kpiOk: 42,
  kpiAlert: 43
};

export interface SheetCell {
  v: string | number | null | undefined;
  s: CellStyleKey;
  t?: 'str' | 'num';
  f?: string;
}

export interface SheetRow {
  cells: SheetCell[];
  height?: number;
}

export interface SheetSpec {
  name: string;
  colWidths: number[];
  rows: SheetRow[];
  merges?: string[];
  autoFilter?: string;
  freeze?: { xSplit?: number; ySplit?: number; topLeftCell: string };
  tabColor?: string;
  dataValidations?: Array<{ sqref: string; formula1: string }>;
  drawingRelId?: string;
}

export interface ExtraWorkbookPart {
  path: string;
  content: string;
  contentType?: string;
}

export function xmlEscape(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function colLetter(index: number): string {
  let n = index;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function cStr(v: string | null | undefined, s: CellStyleKey = 'text'): SheetCell {
  return { v: v ?? '', s, t: 'str' };
}

export function cNum(v: number | null | undefined, s: CellStyleKey = 'num'): SheetCell {
  const num = Number(v);
  return { v: Number.isFinite(num) ? num : 0, s, t: 'num' };
}

export function cFormula(
  formula: string,
  cachedValue: number | string,
  s: CellStyleKey,
  t: 'num' | 'str' = 'num'
): SheetCell {
  const cleanFormula = formula.startsWith('=') ? formula.slice(1) : formula;
  return {
    f: cleanFormula,
    v: t === 'num' ? (Number.isFinite(Number(cachedValue)) ? Number(cachedValue) : 0) : String(cachedValue),
    s,
    t
  };
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="5">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
    <numFmt numFmtId="165" formatCode="&quot;R$ &quot;#,##0.00;-&quot;R$ &quot;#,##0.00;&quot;R$ &quot;0.00"/>
    <numFmt numFmtId="166" formatCode="&quot;R$ &quot;#,##0.0000"/>
    <numFmt numFmtId="167" formatCode="0.00%"/>
    <numFmt numFmtId="168" formatCode="+0.0%;-0.0%;0.0%"/>
  </numFmts>
  <fonts count="13">
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="15"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><i/><sz val="10"/><color rgb="FFCBD5E1"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF166534"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF991B1B"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF166534"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF92400E"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF9A3412"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF475569"/><name val="Calibri"/></font>
    <font><b/><sz val="12"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="19">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF334155"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF4338CA"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF475569"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF0FDFA"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFEDD5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFCCFBF1"/></patternFill></fill>
  </fills>
  <borders count="4">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFE2E8F0"/></left>
      <right style="thin"><color rgb="FFE2E8F0"/></right>
      <top style="thin"><color rgb="FFE2E8F0"/></top>
      <bottom style="thin"><color rgb="FFE2E8F0"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="medium"><color rgb="FF0F172A"/></top>
      <bottom style="double"><color rgb="FF0F172A"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="44">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="10" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="11" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="10" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="10" fillId="11" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="168" fontId="5" fillId="12" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="168" fontId="6" fillId="13" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="7" fillId="12" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="8" fillId="14" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="9" fillId="15" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="8" fillId="17" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="10" fillId="16" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="10" fillId="16" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="10" fillId="16" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="167" fontId="10" fillId="16" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="11" fillId="9" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="12" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="12" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="12" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="13" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

function buildWorksheetXml(sheet: SheetSpec): string {
  const colsXml = sheet.colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');

  const sheetViews = sheet.freeze
    ? `<sheetViews><sheetView workbookViewId="0"><pane${sheet.freeze.xSplit ? ` xSplit="${sheet.freeze.xSplit}"` : ''}${sheet.freeze.ySplit ? ` ySplit="${sheet.freeze.ySplit}"` : ''} topLeftCell="${sheet.freeze.topLeftCell}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  const tabColorXml = sheet.tabColor ? `<tabColor rgb="${sheet.tabColor}"/>` : '';

  const rowsXml = sheet.rows
    .map((row, rIdx) => {
      const rNum = rIdx + 1;
      const htAttr = row.height ? ` ht="${row.height}" customHeight="1"` : '';
      const cellsXml = row.cells
        .map((cell, cIdx) => {
          const ref = `${colLetter(cIdx)}${rNum}`;
          const sAttr = ` s="${STYLE_INDEX[cell.s]}"`;
          if (cell.f) {
            const safeFormula = xmlEscape(cell.f);
            if (cell.t === 'str') {
              const safeVal = xmlEscape(String(cell.v ?? ''));
              return `<c r="${ref}" t="str"${sAttr}><f>${safeFormula}</f><v>${safeVal}</v></c>`;
            }
            const numVal = typeof cell.v === 'number' && Number.isFinite(cell.v) ? cell.v : 0;
            return `<c r="${ref}"${sAttr}><f>${safeFormula}</f><v>${numVal}</v></c>`;
          }
          if (cell.v === null || cell.v === undefined || cell.v === '') {
            return `<c r="${ref}"${sAttr}/>`;
          }
          if (cell.t === 'num' && typeof cell.v === 'number' && Number.isFinite(cell.v)) {
            return `<c r="${ref}"${sAttr}><v>${cell.v}</v></c>`;
          }
          const safe = xmlEscape(String(cell.v));
          return `<c r="${ref}" t="inlineStr"${sAttr}><is><t xml:space="preserve">${safe}</t></is></c>`;
        })
        .join('');
      return `<row r="${rNum}"${htAttr}>${cellsXml}</row>`;
    })
    .join('');

  const autoFilterXml = sheet.autoFilter ? `<autoFilter ref="${sheet.autoFilter}"/>` : '';
  const mergesXml = sheet.merges?.length
    ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
    : '';
  const dataValidationsXml = sheet.dataValidations?.length
    ? `<dataValidations count="${sheet.dataValidations.length}">${sheet.dataValidations
        .map(
          dv =>
            `<dataValidation type="list" allowBlank="0" showInputMessage="1" showErrorMessage="1" sqref="${dv.sqref}"><formula1>${xmlEscape(dv.formula1)}</formula1></dataValidation>`
        )
        .join('')}</dataValidations>`
    : '';
  const drawingXml = sheet.drawingRelId ? `<drawing r:id="${sheet.drawingRelId}"/>` : '';
  const relNsAttr = sheet.drawingRelId
    ? ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"${relNsAttr}>
  <sheetPr>${tabColorXml}<pageSetUpPr fitToPage="1"/></sheetPr>
  ${sheetViews}
  <sheetFormatPr defaultRowHeight="18"/>
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
  ${autoFilterXml}
  ${mergesXml}
  ${dataValidationsXml}
  <pageMargins left="0.35" right="0.35" top="0.45" bottom="0.45" header="0.2" footer="0.2"/>
  <pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/>
  ${drawingXml}
</worksheet>`;
}

function getReadingStatus(row: CalculatorExcelOptions['tableData'][number]): { label: string; style: CellStyleKey } {
  const hasVirtual = row.virtual !== undefined && row.virtual !== null && !isNaN(Number(row.virtual));
  if (row.excludedFromBill) {
    const orig = (row.originalCost !== undefined ? row.originalCost : row.cost) || 0;
    return { label: `Fora do SAP (R$ ${orig.toFixed(2)})`, style: 'statusExcluded' };
  }
  if (row.isJustified) {
    return { label: `Justificada (${row.justificationReason || 'Sem consumo'})`, style: 'statusJustified' };
  }
  if ((row.currentReading || 0) > 0 || row.isRollover || hasVirtual) {
    return { label: 'Concluída', style: 'statusOk' };
  }
  return { label: 'Pendente', style: 'statusPending' };
}

function buildRateioSheet(options: CalculatorExcelOptions): SheetSpec {
  const unit = options.unit;
  const rowsData = options.tableData;
  const totalPrevCons = rowsData.reduce((s, r) => s + (r.prevConsumption || 0), 0);
  const totalPrevCost = rowsData.reduce((s, r) => s + (r.prevCost || 0), 0);
  const totalCurrCons = options.totalStoreConsumption || rowsData.reduce((s, r) => s + (r.consumption || 0), 0);
  const totalCurrCost = options.totalDistributedCost || rowsData.reduce((s, r) => s + (r.cost || 0), 0);
  const totalDeltaCons = totalCurrCons - totalPrevCons;
  const totalDeltaCost = totalCurrCost - totalPrevCost;
  const totalVarRatio = totalPrevCost > 0 ? totalDeltaCost / totalPrevCost : 0;

  const isGas = options.utilityType === 'gas';
  const colWidths = isGas
    ? [11, 13, 28, 13, 14, 15, 13, 14, 15, 12, 11, 13, 15, 12, 15, 11, 22, 26]
    : [11, 13, 28, 13, 14, 15, 13, 14, 15, 12, 13, 15, 12, 15, 11, 22, 26];

  const colCount = colWidths.length;
  const lastCol = colLetter(colCount - 1);

  const row1: SheetRow = {
    height: 30,
    cells: Array.from({ length: colCount }, (_, i) =>
      i === 0
        ? cStr(`◆ ShopRateio — Demonstrativo Comparativo (${options.utilityLabel.toUpperCase()} • ${options.month})`, 'title')
        : cStr('', 'title')
    )
  };
  const row2: SheetRow = {
    height: 19,
    cells: Array.from({ length: colCount }, (_, i) =>
      i === 0
        ? cStr(`Emitido em ${new Date().toLocaleString('pt-BR')}  •  Fatura Total: R$ ${options.totalBill.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}  •  Tarifa Unitária: R$ ${options.unitPrice.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}/${unit}  •  Regra de alerta: fora de ±30%`, 'subtitle')
        : cStr('', 'subtitle')
    )
  };

  // Linha 3: cabeçalho agrupado (Antes x Depois)
  const groupCells: SheetCell[] = [
    cStr('DADOS DA LOJA', 'sectionDark'),
    cStr('', 'sectionDark'),
    cStr('', 'sectionDark'),
    cStr('MÊS ANTERIOR (ANTES)', 'sectionAntes'),
    cStr('', 'sectionAntes'),
    cStr('', 'sectionAntes'),
    cStr('MÊS ATUAL (DEPOIS)', 'sectionDepois'),
    cStr('', 'sectionDepois'),
    cStr('', 'sectionDepois')
  ];
  if (isGas) {
    groupCells.push(
      cStr('PARÂMETROS GÁS', 'sectionDark'),
      cStr('', 'sectionDark'),
      cStr('COMPARATIVO & VARIAÇÃO', 'sectionDelta'),
      cStr('', 'sectionDelta'),
      cStr('', 'sectionDelta'),
      cStr('', 'sectionDelta'),
      cStr('', 'sectionDelta'),
      cStr('AUDITORIA & STATUS', 'sectionStatus'),
      cStr('', 'sectionStatus')
    );
  } else {
    groupCells.push(
      cStr('AVANÇO', 'sectionDark'),
      cStr('COMPARATIVO & VARIAÇÃO', 'sectionDelta'),
      cStr('', 'sectionDelta'),
      cStr('', 'sectionDelta'),
      cStr('', 'sectionDelta'),
      cStr('', 'sectionDelta'),
      cStr('AUDITORIA & STATUS', 'sectionStatus'),
      cStr('', 'sectionStatus')
    );
  }
  const row3: SheetRow = { height: 19, cells: groupCells };

  // Linha 4: cabeçalhos com AutoFilter
  const headers: SheetCell[] = [
    cStr('LUC', 'headerDark'),
    cStr('Contrato', 'headerDark'),
    cStr('Nome da Loja', 'headerDark'),
    cStr('Leitura Ant.', 'headerAntes'),
    cStr(`Consumo Ant. (${unit})`, 'headerAntes'),
    cStr('Valor Ant. (R$)', 'headerAntes'),
    cStr('Leitura Atual', 'headerDepois'),
    cStr(`Consumo Atual (${unit})`, 'headerDepois'),
    cStr('Valor Atual (R$)', 'headerDepois')
  ];
  if (isGas) {
    headers.push(
      cStr('Ajuste / FCM', 'headerDark'),
      cStr('Fluxo (R$)', 'headerDark')
    );
  } else {
    headers.push(cStr('Diferença Leit.', 'headerDark'));
  }
  headers.push(
    cStr(`Δ Consumo (${unit})`, 'headerDelta'),
    cStr('Δ Valor (R$)', 'headerDelta'),
    cStr('VAR (%)', 'headerDelta'),
    cStr('Tarifa (R$)', 'headerDelta'),
    cStr('% Rateio', 'headerDelta'),
    cStr('Status da Leitura', 'headerStatus'),
    cStr('Observação / Justificativa', 'headerStatus')
  );
  const row4: SheetRow = { height: 28, cells: headers };

  const firstDataRow = 5;
  const lastDataRow = rowsData.length > 0 ? firstDataRow + rowsData.length - 1 : firstDataRow;
  const totalRowNum = 5 + rowsData.length;
  const deltaConsCol = isGas ? 'L' : 'K';
  const deltaCostCol = isGas ? 'M' : 'L';
  const varCol = isGas ? 'N' : 'M';
  const pctCol = isGas ? 'P' : 'O';

  const dataRows: SheetRow[] = rowsData.map((row, idx) => {
    const rNum = firstDataRow + idx;
    const zebra = idx % 2 === 1;
    const diff = calculateReadingDifference(row.currentReading || 0, row.prevReading || 0, !!row.isRollover);
    const deltaCons = (row.consumption || 0) - (row.prevConsumption || 0);
    const deltaCost = (row.cost || 0) - (row.prevCost || 0);
    const varRatio = (row.variation || 0) / 100;
    const highVar = isHighVariation(row.variation || 0, { thresholdPct: 30 });
    const pctShare = totalCurrCost > 0 ? (row.cost || 0) / totalCurrCost : 0;
    const status = getReadingStatus(row);
    const obs = row.note || (row.isJustified ? row.justificationReason : '') || '';

    const cells: SheetCell[] = [
      cStr(row.luc, zebra ? 'textCenterZebra' : 'textCenter'),
      cStr(row.contrato || '—', zebra ? 'textCenterZebra' : 'textCenter'),
      cStr(row.storeName, zebra ? 'textZebra' : 'text'),
      cNum(row.prevReading || 0, 'numAntes'),
      cNum(row.prevConsumption || 0, 'numAntes'),
      cNum(row.prevCost || 0, 'brlAntes'),
      cNum(row.currentReading || 0, 'numDepois'),
      cNum(row.consumption || 0, 'numDepois'),
      cNum(row.cost || 0, 'brlDepois')
    ];

    if (isGas) {
      const adj = row.adjustment !== undefined ? row.adjustment : 1.347;
      const fcm = row.fcm || 1.0727;
      cells.push(
        cStr(`${adj} / ${fcm}`, zebra ? 'textCenterZebra' : 'textCenter'),
        cNum(row.fluxoCost || 0, zebra ? 'brlZebra' : 'brl')
      );
    } else {
      cells.push(cNum(diff, zebra ? 'numZebra' : 'num'));
    }

    cells.push(
      cFormula(`H${rNum}-E${rNum}`, deltaCons, zebra ? 'numZebra' : 'num'),
      cFormula(`I${rNum}-F${rNum}`, deltaCost, zebra ? 'brlZebra' : 'brl'),
      cFormula(`IF(F${rNum}>0,(I${rNum}-F${rNum})/F${rNum},0)`, varRatio, highVar ? 'varAlert' : 'varOk'),
      cNum(options.unitPrice || 0, zebra ? 'brl4Zebra' : 'brl4'),
      cFormula(`IFERROR(I${rNum}/$I$${totalRowNum},0)`, pctShare, zebra ? 'pctZebra' : 'pct'),
      cStr(status.label, status.style),
      cStr(obs, zebra ? 'textZebra' : 'text')
    );

    return { height: 20, cells };
  });

  // Linha de TOTAL com fórmulas dinâmicas (SUM / IF)
  const hasData = rowsData.length > 0;
  const totalCells: SheetCell[] = [
    cStr('TOTAL', 'totalLabel'),
    cStr('—', 'totalLabel'),
    cFormula(
      hasData ? `COUNTA(A${firstDataRow}:A${lastDataRow})&" Lojas"` : '"0 Lojas"',
      `${rowsData.length} Lojas`,
      'totalLabel',
      'str'
    ),
    cStr('', 'totalNum'),
    hasData ? cFormula(`SUM(E${firstDataRow}:E${lastDataRow})`, totalPrevCons, 'totalNum') : cNum(0, 'totalNum'),
    hasData ? cFormula(`SUM(F${firstDataRow}:F${lastDataRow})`, totalPrevCost, 'totalBrl') : cNum(0, 'totalBrl'),
    cStr('', 'totalNum'),
    hasData ? cFormula(`SUM(H${firstDataRow}:H${lastDataRow})`, totalCurrCons, 'totalNum') : cNum(0, 'totalNum'),
    hasData ? cFormula(`SUM(I${firstDataRow}:I${lastDataRow})`, totalCurrCost, 'totalBrl') : cNum(0, 'totalBrl')
  ];
  if (isGas) {
    const totalFluxo = rowsData.reduce((s, r) => s + (r.fluxoCost || 0), 0);
    totalCells.push(
      cStr('—', 'totalLabel'),
      hasData ? cFormula(`SUM(K${firstDataRow}:K${lastDataRow})`, totalFluxo, 'totalBrl') : cNum(0, 'totalBrl')
    );
  } else {
    totalCells.push(cStr('', 'totalNum'));
  }
  totalCells.push(
    hasData ? cFormula(`SUM(${deltaConsCol}${firstDataRow}:${deltaConsCol}${lastDataRow})`, totalDeltaCons, 'totalNum') : cNum(0, 'totalNum'),
    hasData ? cFormula(`SUM(${deltaCostCol}${firstDataRow}:${deltaCostCol}${lastDataRow})`, totalDeltaCost, 'totalBrl') : cNum(0, 'totalBrl'),
    cFormula(`IF(F${totalRowNum}>0,(I${totalRowNum}-F${totalRowNum})/F${totalRowNum},0)`, totalVarRatio, Math.abs(totalVarRatio) > 0.3 ? 'varAlert' : 'varOk'),
    cNum(options.unitPrice || 0, 'totalBrl'),
    hasData ? cFormula(`SUM(${pctCol}${firstDataRow}:${pctCol}${lastDataRow})`, totalCurrCost > 0 ? 1 : 0, 'totalPct') : cNum(0, 'totalPct'),
    cStr('—', 'totalLabel'),
    cStr('', 'totalLabel')
  );

  const merges = [
    `A1:${lastCol}1`,
    `A2:${lastCol}2`,
    'A3:C3',
    'D3:F3',
    'G3:I3',
    isGas ? 'J3:K3' : 'J3:J3',
    isGas ? 'L3:P3' : 'K3:O3',
    isGas ? 'Q3:R3' : 'P3:Q3'
  ];

  return {
    name: 'Rateio Antes x Depois',
    colWidths,
    rows: [row1, row2, row3, row4, ...dataRows, { height: 22, cells: totalCells }],
    merges,
    autoFilter: `A4:${lastCol}${4 + dataRows.length}`,
    freeze: { xSplit: 3, ySplit: 4, topLeftCell: 'D5' },
    tabColor: 'FF0F766E'
  };
}

function buildAlertsSheet(options: CalculatorExcelOptions): SheetSpec {
  const unit = options.unit;
  const flagged = options.tableData
    .filter(r => isHighVariation(r.variation || 0, { thresholdPct: 30 }))
    .sort((a, b) => Math.abs((b.cost || 0) - (b.prevCost || 0)) - Math.abs((a.cost || 0) - (a.prevCost || 0)));

  const colWidths = [11, 28, 14, 15, 14, 15, 15, 12, 22, 30];
  const lastCol = colLetter(colWidths.length - 1);

  const rows: SheetRow[] = [
    {
      height: 28,
      cells: Array.from({ length: colWidths.length }, (_, i) =>
        i === 0 ? cStr(`🚨 Lojas com Variação > ±30% ou Alerta — ${options.utilityLabel} (${options.month})`, 'title') : cStr('', 'title')
      )
    },
    {
      height: 18,
      cells: Array.from({ length: colWidths.length }, (_, i) =>
        i === 0 ? cStr(`${flagged.length} loja(s) em destaque, ordenadas pelo maior impacto financeiro (R$).`, 'subtitle') : cStr('', 'subtitle')
      )
    },
    {
      height: 26,
      cells: [
        cStr('LUC', 'headerDark'),
        cStr('Loja', 'headerDark'),
        cStr(`Cons. Ant. (${unit})`, 'headerAntes'),
        cStr('Valor Ant. (R$)', 'headerAntes'),
        cStr(`Cons. Atual (${unit})`, 'headerDepois'),
        cStr('Valor Atual (R$)', 'headerDepois'),
        cStr('Δ Valor (R$)', 'headerDelta'),
        cStr('VAR (%)', 'headerDelta'),
        cStr('Status', 'headerStatus'),
        cStr('Justificativa / Alerta', 'headerStatus')
      ]
    }
  ];

  flagged.forEach((row, idx) => {
    const zebra = idx % 2 === 1;
    const status = getReadingStatus(row);
    const deltaCost = (row.cost || 0) - (row.prevCost || 0);
    const msg = row.justificationReason || row.note || 'Revisar leitura';
    rows.push({
      height: 20,
      cells: [
        cStr(row.luc, zebra ? 'textCenterZebra' : 'textCenter'),
        cStr(row.storeName, zebra ? 'textZebra' : 'text'),
        cNum(row.prevConsumption || 0, 'numAntes'),
        cNum(row.prevCost || 0, 'brlAntes'),
        cNum(row.consumption || 0, 'numDepois'),
        cNum(row.cost || 0, 'brlDepois'),
        cNum(deltaCost, zebra ? 'brlZebra' : 'brl'),
        cNum((row.variation || 0) / 100, isHighVariation(row.variation || 0, { thresholdPct: 30 }) ? 'varAlert' : 'varOk'),
        cStr(status.label, status.style),
        cStr(msg, zebra ? 'textZebra' : 'text')
      ]
    });
  });

  if (flagged.length === 0) {
    rows.push({
      height: 24,
      cells: Array.from({ length: colWidths.length }, (_, i) =>
        i === 0 ? cStr('✓ Nenhuma loja fora da banda ±30% neste mês.', 'statusOk') : cStr('', 'statusOk')
      )
    });
  }

  return {
    name: 'Alertas ±30%',
    colWidths,
    rows,
    merges: [`A1:${lastCol}1`, `A2:${lastCol}2`, ...(flagged.length === 0 ? [`A4:${lastCol}4`] : [])],
    autoFilter: flagged.length > 0 ? `A3:${lastCol}${3 + flagged.length}` : undefined,
    freeze: { ySplit: 3, topLeftCell: 'A4' },
    tabColor: 'FFDC2626'
  };
}

function buildSummarySheet(options: CalculatorExcelOptions): SheetSpec {
  const rowsData = options.tableData;
  const totalCount = rowsData.length;
  const completedCount = rowsData.filter(r => {
    const hasVirtual = r.virtual !== undefined && r.virtual !== null && !isNaN(Number(r.virtual));
    return (r.currentReading || 0) > 0 || !!r.isRollover || hasVirtual || !!r.isJustified;
  }).length;
  const pendingCount = totalCount - completedCount;
  const highVarCount = rowsData.filter(r => isHighVariation(r.variation || 0, { thresholdPct: 30 })).length;
  const excludedCount = rowsData.filter(r => r.excludedFromBill).length;
  const totalPrevCost = rowsData.reduce((s, r) => s + (r.prevCost || 0), 0);

  const reconciliation = computeReconciliationBalance({
    totalBill: options.totalBill || 0,
    tenantsCost: options.totalDistributedCost || 0,
    acCost: options.airConditioningCost || 0,
    commonAreaCost: options.commonAreaCost || 0
  });

  const isGas = options.utilityType === 'gas';
  const hasData = rowsData.length > 0;
  const firstRateioRow = 5;
  const lastRateioRow = hasData ? firstRateioRow + rowsData.length - 1 : firstRateioRow;
  const rateioTotalRow = 5 + rowsData.length;
  const varCol = isGas ? 'N' : 'M';
  const statusCol = isGas ? 'Q' : 'P';
  const hasCostItems = options.costItems.length > 0;
  const costTotalRow = 3 + options.costItems.length;

  const rows: SheetRow[] = [
    {
      height: 32,
      cells: [
        cStr(`◆ ShopRateio — Resumo Executivo (${options.utilityLabel.toUpperCase()} • ${options.month})`, 'title'),
        cStr('', 'title'),
        cStr('', 'title'),
        cStr('', 'title')
      ]
    },
    {
      height: 19,
      cells: [
        cStr(`Gerado em ${new Date().toLocaleString('pt-BR')}  •  Visão consolidada com fórmulas dinâmicas`, 'subtitle'),
        cStr('', 'subtitle'),
        cStr('', 'subtitle'),
        cStr('', 'subtitle')
      ]
    },
    { height: 10, cells: [cStr(''), cStr(''), cStr(''), cStr('')] },
    {
      height: 22,
      cells: [
        cStr('INDICADOR DA FATURA', 'headerDark'),
        cStr('VALOR', 'headerDark'),
        cStr('INDICADOR DE AUDITORIA', 'headerStatus'),
        cStr('QUANTIDADE', 'headerStatus')
      ]
    },
    {
      height: 21,
      cells: [
        cStr('Mês de Referência', 'kpiLabel'),
        cStr(options.month, 'textCenter'),
        cStr('Total de Lojas no Rateio', 'kpiLabel'),
        hasData
          ? cFormula(`COUNTA('Rateio Antes x Depois'!A${firstRateioRow}:A${lastRateioRow})`, totalCount, 'kpiValue')
          : cNum(0, 'kpiValue')
      ]
    },
    {
      height: 21,
      cells: [
        cStr('Valor Total da Fatura', 'kpiLabel'),
        hasCostItems
          ? cFormula(`'Itens da Fatura'!B${costTotalRow}`, options.totalBill || 0, 'kpiBrl')
          : cNum(options.totalBill || 0, 'kpiBrl'),
        cStr('Concluídas / Justificadas', 'kpiLabel'),
        hasData
          ? cFormula(
              `COUNTIF('Rateio Antes x Depois'!${statusCol}${firstRateioRow}:${statusCol}${lastRateioRow},"Concluída")+COUNTIF('Rateio Antes x Depois'!${statusCol}${firstRateioRow}:${statusCol}${lastRateioRow},"Justificada*")`,
              completedCount,
              'kpiValue'
            )
          : cNum(0, 'kpiValue')
      ]
    },
    {
      height: 21,
      cells: [
        cStr(`Consumo Concessionária (${options.unit})`, 'kpiLabel'),
        cNum(options.totalConsumption || 0, 'kpiValue'),
        cStr('Pendentes de Leitura', 'kpiLabel'),
        hasData
          ? cFormula(
              `COUNTIF('Rateio Antes x Depois'!${statusCol}${firstRateioRow}:${statusCol}${lastRateioRow},"Pendente")`,
              pendingCount,
              pendingCount > 0 ? 'kpiAlert' : 'kpiOk'
            )
          : cNum(0, 'kpiOk')
      ]
    },
    {
      height: 21,
      cells: [
        cStr('Preço Unitário Calculado', 'kpiLabel'),
        cFormula(`IFERROR(B6/B7,0)`, options.unitPrice || 0, 'brl4'),
        cStr('Fora da Banda ±30%', 'kpiLabel'),
        hasData
          ? cFormula(
              `COUNTIF('Rateio Antes x Depois'!${varCol}${firstRateioRow}:${varCol}${lastRateioRow},">0.3")+COUNTIF('Rateio Antes x Depois'!${varCol}${firstRateioRow}:${varCol}${lastRateioRow},"<-0.3")`,
              highVarCount,
              highVarCount > 0 ? 'kpiAlert' : 'kpiOk'
            )
          : cNum(0, 'kpiOk')
      ]
    },
    {
      height: 21,
      cells: [
        cStr('Total Lojistas (Mês Anterior)', 'kpiLabel'),
        cFormula(`'Rateio Antes x Depois'!F${rateioTotalRow}`, totalPrevCost, 'brlAntes'),
        cStr('Fora do SAP (Área Comum)', 'kpiLabel'),
        hasData
          ? cFormula(
              `COUNTIF('Rateio Antes x Depois'!${statusCol}${firstRateioRow}:${statusCol}${lastRateioRow},"Fora do SAP*")`,
              excludedCount,
              'kpiValue'
            )
          : cNum(0, 'kpiValue')
      ]
    },
    {
      height: 21,
      cells: [
        cStr('Total Lojistas (Mês Atual)', 'kpiLabel'),
        cFormula(`'Rateio Antes x Depois'!I${rateioTotalRow}`, options.totalDistributedCost || 0, 'brlDepois'),
        cStr('Conciliação da Fatura', 'kpiLabel'),
        cFormula(
          `IF(ABS(D11)<=0.05,"✓ Fechada","⚠ Revisar")`,
          reconciliation.isBalanced ? '✓ Fechada' : '⚠ Revisar',
          reconciliation.isBalanced ? 'kpiOk' : 'kpiAlert',
          'str'
        )
      ]
    },
    {
      height: 21,
      cells: [
        cStr('Ar-Condicionado (R$)', 'kpiLabel'),
        cNum(options.airConditioningCost || 0, 'brl'),
        cStr('Diferença / Resíduo (R$)', 'kpiLabel'),
        cFormula(`B6-D12`, reconciliation.diffAmount, reconciliation.isBalanced ? 'brl' : 'varAlert')
      ]
    },
    {
      height: 21,
      cells: [
        cStr('Áreas Comuns (R$)', 'kpiLabel'),
        cNum(options.commonAreaCost || 0, 'brl'),
        cStr('Total Rateado Fechado (R$)', 'kpiLabel'),
        cFormula(`B10+B11+B12`, reconciliation.sumDistributed, 'kpiBrl')
      ]
    }
  ];

  return {
    name: 'Resumo Executivo',
    colWidths: [34, 22, 30, 18],
    rows,
    merges: ['A1:D1', 'A2:D2'],
    tabColor: 'FF1D4ED8'
  };
}

function buildCostItemsSheet(options: CalculatorExcelOptions): SheetSpec {
  const totalBill = options.totalBill || 0;
  const hasItems = options.costItems.length > 0;
  const firstItemRow = 3;
  const lastItemRow = hasItems ? firstItemRow + options.costItems.length - 1 : firstItemRow;
  const totalRowNum = 3 + options.costItems.length;

  const rows: SheetRow[] = [
    {
      height: 28,
      cells: [
        cStr(`Itens da Fatura — ${options.utilityLabel} (${options.month})`, 'title'),
        cStr('', 'title'),
        cStr('', 'title')
      ]
    },
    {
      height: 24,
      cells: [
        cStr('Item de Despesa', 'headerDark'),
        cStr('Valor (R$)', 'headerDepois'),
        cStr('% da Fatura', 'headerDelta')
      ]
    }
  ];

  options.costItems.forEach((item, idx) => {
    const rNum = firstItemRow + idx;
    const zebra = idx % 2 === 1;
    rows.push({
      height: 20,
      cells: [
        cStr(item.name, zebra ? 'textZebra' : 'text'),
        cNum(item.value || 0, zebra ? 'brlZebra' : 'brl'),
        cFormula(`IFERROR(B${rNum}/$B$${totalRowNum},0)`, totalBill > 0 ? (item.value || 0) / totalBill : 0, zebra ? 'pctZebra' : 'pct')
      ]
    });
  });

  rows.push({
    height: 22,
    cells: [
      cStr('TOTAL DA FATURA', 'totalLabel'),
      hasItems ? cFormula(`SUM(B${firstItemRow}:B${lastItemRow})`, totalBill, 'totalBrl') : cNum(0, 'totalBrl'),
      hasItems ? cFormula(`SUM(C${firstItemRow}:C${lastItemRow})`, totalBill > 0 ? 1 : 0, 'totalPct') : cNum(0, 'totalPct')
    ]
  });

  return {
    name: 'Itens da Fatura',
    colWidths: [42, 20, 16],
    rows,
    merges: ['A1:C1'],
    autoFilter: `A2:C${2 + options.costItems.length}`,
    freeze: { ySplit: 2, topLeftCell: 'A3' },
    tabColor: 'FF4338CA'
  };
}

export async function buildPremiumCalculatorXlsxBuffer(
  options: CalculatorExcelOptions
): Promise<Uint8Array> {
  const sheets: SheetSpec[] = [
    buildSummarySheet(options),
    buildRateioSheet(options),
    buildAlertsSheet(options),
    buildCostItemsSheet(options)
  ];
  return packWorkbookSheets(sheets);
}

export async function packWorkbookSheets(
  sheets: SheetSpec[],
  extraParts: ExtraWorkbookPart[] = []
): Promise<Uint8Array> {
  const zip = new JSZip();

  const contentTypesOverrides = sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .concat(
      extraParts
        .filter(p => !!p.contentType)
        .map(p => `<Override PartName="/${p.path.replace(/^\/+/, '')}" ContentType="${p.contentType}"/>`)
    )
    .join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${contentTypesOverrides}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );

  const sheetsXml = sheets
    .map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetsXml}</sheets>
</workbook>`
  );

  const wbRels = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join('');

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${wbRels}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file('xl/styles.xml', buildStylesXml());

  sheets.forEach((s, i) => {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, buildWorksheetXml(s));
  });

  extraParts.forEach(part => {
    zip.file(part.path.replace(/^\/+/, ''), part.content);
  });

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
