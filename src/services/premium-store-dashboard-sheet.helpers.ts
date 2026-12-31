import { Store } from '../models';
import {
  ExtraWorkbookPart,
  SheetRow,
  SheetSpec,
  cFormula,
  cNum,
  cStr,
  colLetter,
  xmlEscape
} from './premium-excel-export.helpers';
import { MonthSummaryData, MultiMonthExcelOptions } from './premium-multi-month-excel.helpers';

const CHART_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
const DRAWING_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawing+xml';

function buildBarChartXml(params: {
  title: string;
  seriesName: string;
  categories: string[];
  values: number[];
  catFormula: string;
  valFormula: string;
  barColorHex: string;
  numFmt: string;
}): string {
  const catPts = params.categories
    .map((label, i) => `<c:pt idx="${i}"><c:v>${xmlEscape(label)}</c:v></c:pt>`)
    .join('');
  const valPts = params.values
    .map((val, i) => `<c:pt idx="${i}"><c:v>${Number.isFinite(val) ? val : 0}</c:v></c:pt>`)
    .join('');
  const count = params.categories.length;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:lang val="pt-BR"/>
  <c:roundedCorners val="1"/>
  <c:chart>
        <c:title>
      <c:tx>
        <c:rich>
          <a:bodyPr/>
          <a:lstStyle/>
          <a:p>
            <a:pPr><a:defRPr b="1" sz="1200"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:defRPr></a:pPr>
            <a:r>
              <a:rPr lang="pt-BR" b="1" sz="1200"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:rPr>
              <a:t>${xmlEscape(params.title)}</a:t>
            </a:r>
            <a:endParaRPr lang="pt-BR" sz="1200"/>
          </a:p>
        </c:rich>
      </c:tx>
      <c:layout/>
      <c:overlay val="0"/>
    </c:title>
    <c:autoTitleDeleted val="0"/>
    <c:plotArea>
      <c:layout/>
      <c:barChart>
        <c:barDir val="col"/>
        <c:grouping val="clustered"/>
        <c:varyColors val="0"/>
        <c:ser>
          <c:idx val="0"/>
          <c:order val="0"/>
          <c:tx><c:v>${xmlEscape(params.seriesName)}</c:v></c:tx>
          <c:spPr>
            <a:solidFill><a:srgbClr val="${params.barColorHex}"/></a:solidFill>
            <a:ln><a:noFill/></a:ln>
          </c:spPr>
          <c:invertIfNegative val="0"/>
          <c:dLbls>
            <c:showLegendKey val="0"/>
            <c:showVal val="0"/>
            <c:showCatName val="0"/>
            <c:showSerName val="0"/>
            <c:showPercent val="0"/>
            <c:showBubbleSize val="0"/>
          </c:dLbls>
          <c:cat>
            <c:strRef>
              <c:f>${xmlEscape(params.catFormula)}</c:f>
              <c:strCache>
                <c:ptCount val="${count}"/>
                ${catPts}
              </c:strCache>
            </c:strRef>
          </c:cat>
          <c:val>
            <c:numRef>
              <c:f>${xmlEscape(params.valFormula)}</c:f>
              <c:numCache>
                <c:formatCode>${xmlEscape(params.numFmt)}</c:formatCode>
                <c:ptCount val="${count}"/>
                ${valPts}
              </c:numCache>
            </c:numRef>
          </c:val>
        </c:ser>
        <c:dLbls>
          <c:showLegendKey val="0"/>
          <c:showVal val="0"/>
          <c:showCatName val="0"/>
          <c:showSerName val="0"/>
          <c:showPercent val="0"/>
          <c:showBubbleSize val="0"/>
        </c:dLbls>
        <c:gapWidth val="85"/>
        <c:axId val="1001"/>
        <c:axId val="1002"/>
      </c:barChart>
      <c:catAx>
        <c:axId val="1001"/>
        <c:scaling><c:orientation val="minMax"/></c:scaling>
        <c:delete val="0"/>
        <c:axPos val="b"/>
        <c:majorTickMark val="none"/>
        <c:minorTickMark val="none"/>
        <c:tickLblPos val="nextTo"/>
        <c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="CBD5E1"/></a:solidFill></a:ln></c:spPr>
        <c:txPr>
          <a:bodyPr/>
          <a:lstStyle/>
          <a:p>
            <a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="475569"/></a:solidFill></a:defRPr></a:pPr>
            <a:endParaRPr lang="pt-BR" sz="900"/>
          </a:p>
        </c:txPr>
        <c:crossAx val="1002"/>
        <c:crosses val="autoZero"/>
        <c:auto val="1"/>
        <c:lblAlgn val="ctr"/>
        <c:lblOffset val="100"/>
        <c:noMultiLvlLbl val="0"/>
      </c:catAx>
      <c:valAx>
        <c:axId val="1002"/>
        <c:scaling><c:orientation val="minMax"/></c:scaling>
        <c:delete val="0"/>
        <c:axPos val="l"/>
        <c:majorGridlines>
          <c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr>
        </c:majorGridlines>
        <c:numFmt formatCode="${xmlEscape(params.numFmt)}" sourceLinked="0"/>
        <c:majorTickMark val="none"/>
        <c:minorTickMark val="none"/>
        <c:tickLblPos val="nextTo"/>
        <c:spPr><a:ln><a:noFill/></a:ln></c:spPr>
        <c:txPr>
          <a:bodyPr/>
          <a:lstStyle/>
          <a:p>
            <a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="475569"/></a:solidFill></a:defRPr></a:pPr>
            <a:endParaRPr lang="pt-BR" sz="900"/>
          </a:p>
        </c:txPr>
        <c:crossAx val="1001"/>
        <c:crosses val="autoZero"/>
        <c:crossBetween val="between"/>
      </c:valAx>
    </c:plotArea>
    <c:legend>
      <c:legendPos val="b"/>
      <c:layout/>
      <c:overlay val="0"/>
    </c:legend>
    <c:plotVisOnly val="1"/>
    <c:dispBlanksAs val="gap"/>
  </c:chart>
  <c:spPr>
    <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
    <a:ln w="9525"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln>
  </c:spPr>
</c:chartSpace>`;
}

function buildDrawingXml(): string {
  const anchor = (relId: string, fromRow: number, toRow: number, id: number, name: string) => `
  <xdr:twoCellAnchor editAs="oneCell">
    <xdr:from>
      <xdr:col>6</xdr:col>
      <xdr:colOff>0</xdr:colOff>
      <xdr:row>${fromRow}</xdr:row>
      <xdr:rowOff>0</xdr:rowOff>
    </xdr:from>
    <xdr:to>
      <xdr:col>14</xdr:col>
      <xdr:colOff>0</xdr:colOff>
      <xdr:row>${toRow}</xdr:row>
      <xdr:rowOff>0</xdr:rowOff>
    </xdr:to>
    <xdr:graphicFrame macro="">
      <xdr:nvGraphicFramePr>
        <xdr:cNvPr id="${id}" name="${xmlEscape(name)}"/>
        <xdr:cNvGraphicFramePr/>
      </xdr:nvGraphicFramePr>
      <xdr:xfrm>
        <a:off x="0" y="0"/>
        <a:ext cx="0" cy="0"/>
      </xdr:xfrm>
      <a:graphic>
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
          <c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${relId}"/>
        </a:graphicData>
      </a:graphic>
    </xdr:graphicFrame>
    <xdr:clientData/>
  </xdr:twoCellAnchor>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  ${anchor('rId1', 3, 17, 2, 'Grafico Valor Mensal')}
  ${anchor('rId2', 18, 32, 3, 'Grafico Consumo Mensal')}
</xdr:wsDr>`;
}

export function buildStoreDashboardSheet(
  options: MultiMonthExcelOptions,
  summaries: MonthSummaryData[],
  orderedStores: Store[],
  sheetNumber: number
): { sheet: SheetSpec; extraParts: ExtraWorkbookPart[] } {
  const defaultStore = orderedStores[0] || null;
  const lastStoreRow = orderedStores.length > 0 ? 4 + orderedStores.length : 5;
  const monthCount = summaries.length;
  const firstDashRow = 9;
  const lastDashRow = monthCount > 0 ? firstDashRow + monthCount - 1 : firstDashRow;
  const totalDashRow = firstDashRow + Math.max(monthCount, 1);
  const avgDashRow = totalDashRow + 1;

  const costValues = summaries.map(s => (defaultStore ? s.storeValues.get(defaultStore.id)?.cost ?? 0 : 0));
  const consValues = summaries.map(s => (defaultStore ? s.storeValues.get(defaultStore.id)?.consumption ?? 0 : 0));
  const totalCost = costValues.reduce((a, b) => a + b, 0);
  const totalCons = consValues.reduce((a, b) => a + b, 0);
  const avgCost = monthCount > 0 ? totalCost / monthCount : 0;
  const avgCons = monthCount > 0 ? totalCons / monthCount : 0;
  const maxCost = costValues.length > 0 ? Math.max(...costValues) : 0;
  const lastCost = monthCount >= 1 ? costValues[monthCount - 1] : 0;
  const prevCost = monthCount >= 2 ? costValues[monthCount - 2] : 0;
  const lastVar = prevCost > 0 ? (lastCost - prevCost) / prevCost : 0;

  const colWidths = [16, 16, 17, 15, 16, 3, 11, 11, 11, 11, 11, 11, 11, 11];
  const emptyChartCols = Array.from({ length: 9 }, () => cStr(''));

  const rows: SheetRow[] = [
    {
      height: 32,
      cells: Array.from({ length: colWidths.length }, (_, i) =>
        i === 0
          ? cStr(`◆ Dashboard por Loja — ${options.utilityLabel.toUpperCase()} (${monthCount} meses)`, 'title')
          : cStr('', 'title')
      )
    },
    {
      height: 19,
      cells: Array.from({ length: colWidths.length }, (_, i) =>
        i === 0
          ? cStr('Selecione qualquer loja na célula B4 (lista suspensa) — KPIs, tabela e os 2 gráficos atualizam automaticamente!', 'subtitle')
          : cStr('', 'subtitle')
      )
    },
    { height: 10, cells: Array.from({ length: colWidths.length }, () => cStr('')) },
    // Linha 4: Seletor de Loja (B4) + LUC/Contrato
    {
      height: 24,
      cells: [
        cStr('ESCOLHER LOJA ▸', 'headerDepois'),
        cStr(defaultStore?.name || '', 'statusJustified'),
        cStr('', 'statusJustified'),
        cFormula(
          orderedStores.length > 0
            ? `IFERROR(INDEX('Evolução Custo (R$)'!$A$5:$A$${lastStoreRow},MATCH($B$4,'Evolução Custo (R$)'!$C$5:$C$${lastStoreRow},0)),"—")`
            : '"—"',
          defaultStore?.luc || '—',
          'textCenter',
          'str'
        ),
        cFormula(
          orderedStores.length > 0
            ? `IFERROR(INDEX('Evolução Custo (R$)'!$B$5:$B$${lastStoreRow},MATCH($B$4,'Evolução Custo (R$)'!$C$5:$C$${lastStoreRow},0)),"—")`
            : '"—"',
          defaultStore?.contrato || '—',
          'textCenter',
          'str'
        ),
        ...emptyChartCols
      ]
    },
    // Linha 5: Labels KPIs linha 1
    {
      height: 18,
      cells: [
        cStr('TOTAL GASTO (R$)', 'kpiLabel'),
        cStr('MÉDIA MENSAL (R$)', 'kpiLabel'),
        cStr(`TOTAL (${options.unit})`, 'kpiLabel'),
        cStr(`MÉDIA (${options.unit})`, 'kpiLabel'),
        cStr('VAR ÚLT.×ANT.', 'kpiLabel'),
        ...emptyChartCols
      ]
    },
    // Linha 6: Valores KPIs linha 1
    {
      height: 26,
      cells: [
        cFormula(`SUM(C${firstDashRow}:C${lastDashRow})`, totalCost, 'kpiBrl'),
        cFormula(`AVERAGE(C${firstDashRow}:C${lastDashRow})`, avgCost, 'kpiBrl'),
        cFormula(`SUM(B${firstDashRow}:B${lastDashRow})`, totalCons, 'kpiValue'),
        cFormula(`AVERAGE(B${firstDashRow}:B${lastDashRow})`, avgCons, 'kpiValue'),
        monthCount >= 2
          ? cFormula(
              `IF(C${lastDashRow - 1}>0,(C${lastDashRow}-C${lastDashRow - 1})/C${lastDashRow - 1},0)`,
              lastVar,
              Math.abs(lastVar) > 0.3 ? 'varAlert' : 'varOk'
            )
          : cNum(0, 'varOk'),
        ...emptyChartCols
      ]
    },
    // Linha 7: Espaço / Maior Mês
    {
      height: 19,
      cells: [
        cStr('MAIOR MÊS (R$)', 'kpiLabel'),
        cFormula(`MAX(C${firstDashRow}:C${lastDashRow})`, maxCost, 'brlDepois'),
        cStr('PERÍODO', 'kpiLabel'),
        cStr(`${options.months[0] || ''} → ${options.months[monthCount - 1] || ''}`, 'textCenter'),
        cStr('', 'textCenter'),
        ...emptyChartCols
      ]
    },
    // Linha 8: Cabeçalho da tabela mensal
    {
      height: 24,
      cells: [
        cStr('Mês', 'headerDark'),
        cStr(`Consumo (${options.unit})`, 'headerAntes'),
        cStr('Valor Gasto (R$)', 'headerDepois'),
        cStr('VAR Mês (%)', 'headerDelta'),
        cStr('Média (R$)', 'headerDelta'),
        ...emptyChartCols
      ]
    }
  ];

  // Linhas 9..: Mês a mês dinâmico (INDEX/MATCH)
  summaries.forEach((s, idx) => {
    const r = firstDashRow + idx;
    const zebra = idx % 2 === 1;
    const monthCol = colLetter(3 + idx);
    const currCost = costValues[idx];
    const currCons = consValues[idx];
    const prevM = idx > 0 ? costValues[idx - 1] : 0;
    const momVar = prevM > 0 ? (currCost - prevM) / prevM : 0;

    rows.push({
      height: 20,
      cells: [
        cStr(s.label, zebra ? 'textCenterZebra' : 'textCenter'),
        orderedStores.length > 0
          ? cFormula(
              `IFERROR(INDEX('Evolução Consumo'!${monthCol}$5:${monthCol}$${lastStoreRow},MATCH($B$4,'Evolução Consumo'!$C$5:$C$${lastStoreRow},0)),0)`,
              currCons,
              'numAntes'
            )
          : cNum(0, 'numAntes'),
        orderedStores.length > 0
          ? cFormula(
              `IFERROR(INDEX('Evolução Custo (R$)'!${monthCol}$5:${monthCol}$${lastStoreRow},MATCH($B$4,'Evolução Custo (R$)'!$C$5:$C$${lastStoreRow},0)),0)`,
              currCost,
              'brlDepois'
            )
          : cNum(0, 'brlDepois'),
        idx === 0
          ? cNum(0, 'varOk')
          : cFormula(
              `IF(C${r - 1}>0,(C${r}-C${r - 1})/C${r - 1},0)`,
              momVar,
              Math.abs(momVar) > 0.3 ? 'varAlert' : 'varOk'
            ),
        cFormula(`$C$${avgDashRow}`, avgCost, zebra ? 'brlZebra' : 'brl'),
        ...emptyChartCols
      ]
    });
  });

  if (monthCount === 0) {
    rows.push({
      height: 20,
      cells: [cStr('—', 'textCenter'), cNum(0, 'num'), cNum(0, 'brl'), cNum(0, 'varOk'), cNum(0, 'brl'), ...emptyChartCols]
    });
  }

  // TOTAL
  rows.push({
    height: 22,
    cells: [
      cStr('TOTAL PERÍODO', 'totalLabel'),
      cFormula(`SUM(B${firstDashRow}:B${lastDashRow})`, totalCons, 'totalNum'),
      cFormula(`SUM(C${firstDashRow}:C${lastDashRow})`, totalCost, 'totalBrl'),
      cStr('—', 'totalLabel'),
      cStr('—', 'totalLabel'),
      ...emptyChartCols
    ]
  });

  // MÉDIA
  rows.push({
    height: 21,
    cells: [
      cStr('MÉDIA MENSAL', 'kpiLabel'),
      cFormula(`AVERAGE(B${firstDashRow}:B${lastDashRow})`, avgCons, 'numAntes'),
      cFormula(`AVERAGE(C${firstDashRow}:C${lastDashRow})`, avgCost, 'brlAntes'),
      cStr('—', 'kpiLabel'),
      cStr('—', 'kpiLabel'),
      ...emptyChartCols
    ]
  });

  const merges = ['A1:N1', 'A2:N2', 'B4:C4', 'D7:E7'];
  const sheet: SheetSpec = {
    name: 'Dashboard Loja',
    colWidths,
    rows,
    merges,
    tabColor: 'FFF59E0B',
    dataValidations:
      orderedStores.length > 0
        ? [
            {
              sqref: 'B4',
              formula1: `'Evolução Custo (R$)'!$C$5:$C$${lastStoreRow}`
            }
          ]
        : undefined,
    drawingRelId: 'rId1'
  };

  const chart1Xml = buildBarChartXml({
    title: 'Valor Gasto Mês a Mês (R$)',
    seriesName: 'Valor Gasto (R$)',
    categories: summaries.map(s => s.label),
    values: costValues,
    catFormula: `'Dashboard Loja'!$A$${firstDashRow}:$A$${lastDashRow}`,
    valFormula: `'Dashboard Loja'!$C$${firstDashRow}:$C$${lastDashRow}`,
    barColorHex: '0F766E',
    numFmt: '"R$ "#,##0.00'
  });

  const chart2Xml = buildBarChartXml({
    title: `Consumo Mês a Mês (${options.unit})`,
    seriesName: `Consumo (${options.unit})`,
    categories: summaries.map(s => s.label),
    values: consValues,
    catFormula: `'Dashboard Loja'!$A$${firstDashRow}:$A$${lastDashRow}`,
    valFormula: `'Dashboard Loja'!$B$${firstDashRow}:$B$${lastDashRow}`,
    barColorHex: '1D4ED8',
    numFmt: '#,##0.00'
  });

  const sheetRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`;

  const drawingRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart2.xml"/>
</Relationships>`;

  const extraParts: ExtraWorkbookPart[] = [
    { path: `xl/worksheets/_rels/sheet${sheetNumber}.xml.rels`, content: sheetRelsXml },
    { path: 'xl/drawings/drawing1.xml', content: buildDrawingXml(), contentType: DRAWING_CONTENT_TYPE },
    { path: 'xl/drawings/_rels/drawing1.xml.rels', content: drawingRelsXml },
    { path: 'xl/charts/chart1.xml', content: chart1Xml, contentType: CHART_CONTENT_TYPE },
    { path: 'xl/charts/chart2.xml', content: chart2Xml, contentType: CHART_CONTENT_TYPE }
  ];

  return { sheet, extraParts };
}
