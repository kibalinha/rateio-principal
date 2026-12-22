import jsPDF from 'jspdf';
import { Store, MonthlyChartItem, StoreVoucherData, PackageZipOptions } from '../models';
import { computeReconciliationBalance } from './apportionment-engine.service';

export function buildAuditManifestText(
  options: PackageZipOptions,
  photosFolderName: string,
  attachedPhotosCount: number
): string {
  const photosRecord = options.photos || {};
  const issueDate = new Date().toLocaleString('pt-BR');
  const storesAuditList = options.tableData
    .map(s => {
      const luc = (s.luc || '').padEnd(10);
      const name = (s.storeName || '').substring(0, 28).padEnd(30);
      const reading = (s.currentReading || 0).toString().padStart(10);
      const consumption = (s.consumption || 0).toFixed(2).padStart(12);
      const cost = `R$ ${(s.cost || 0).toFixed(2)}`.padStart(14);
      const hasPhoto = photosRecord[s.storeId]?.photoDataUrl ? 'SIM (Foto anexa)' : 'NÃO';
      return `${luc} | ${name} | ${reading} | ${consumption} | ${cost} | ${hasPhoto}`;
    })
    .join('\n');

  const costsSummary = options.costItems
    .map(c => {
      return ` - ${c.name.padEnd(35)}: R$ ${c.value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    })
    .join('\n');

  const zipBalance = computeReconciliationBalance({
    totalBill: options.totalBill || 0,
    tenantsCost: options.totalDistributedCost || 0,
    acCost: options.airConditioningCost || 0,
    commonAreaCost: options.commonAreaCost || 0
  });
  const adminAdjustmentLine = zipBalance.needsAdjustmentLine
    ? `\nAjuste de Arredondamento (Administração): R$ ${zipBalance.suggestedAdminAdjustment.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : '';

  return `================================================================================
                    PACOTE DE AUDITORIA E FECHAMENTO DE RATEIO
================================================================================
Shopping / Empreendimento : Rateio Principal
Insumo / Utilidade        : ${options.utilityLabel} (${options.unit})
Mês de Competência        : ${options.month}
Data e Hora de Geração    : ${issueDate}

1. RESUMO GERAL DA FATURA DA CONCESSIONÁRIA:
--------------------------------------------------------------------------------
Valor Total da Fatura     : R$ ${options.totalBill.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
Consumo Faturado (Total)  : ${options.totalConsumption.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${options.unit}
Tarifa Unitária Rateada   : R$ ${options.unitPrice.toLocaleString('pt-BR', { minimumFractionDigits: 6, maximumFractionDigits: 6 })} / ${options.unit}
Consumo Total das Lojas   : ${options.totalStoreConsumption.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${options.unit}
Valor Total Rateado Lojas : R$ ${options.totalDistributedCost.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
Custo Ar Condicionado     : R$ ${(options.airConditioningCost || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
Custo Áreas Comuns        : R$ ${(options.commonAreaCost || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
Diferença Residual        : R$ ${zipBalance.diffAmount.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${adminAdjustmentLine}

2. DISCRIMINAÇÃO DOS ITENS DE CUSTO DA CONCESSIONÁRIA:
--------------------------------------------------------------------------------
${costsSummary}

3. CONFERÊNCIA DE LOJAS & AUDITORIA FOTOGRÁFICA (${options.tableData.length} LOJAS):
--------------------------------------------------------------------------------
Total de Lojas Rateadas   : ${options.tableData.length}
Total de Fotos Anexadas   : ${attachedPhotosCount}
Pasta de Armazenamento    : ${photosFolderName}/

LUC        | Nome da Loja                   | Leitura    | Consumo (${options.unit}) | Valor Total    | Foto Auditada
--------------------------------------------------------------------------------
${storesAuditList}
--------------------------------------------------------------------------------
Total Geral Distribuído: R$ ${options.totalDistributedCost.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}

================================================================================
Pacote gerado eletronicamente para arquivamento financeiro, contábil e auditoria.
Todas as fotos foram conferidas pelo leiturista e processadas via OCR/inspeção visual.
================================================================================
`;
}

export function svgElementToPngDataUrl(svgElement: SVGElement): Promise<string> {
  return new Promise((resolve) => {
    try {
      const svgString = new XMLSerializer().serializeToString(svgElement);
      const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const blobURL = URL.createObjectURL(svgBlob);
      const img = new Image();

      img.onload = () => {
        const canvas = document.createElement('canvas');
        const width = svgElement.clientWidth || 600;
        const height = svgElement.clientHeight || 300;
        canvas.width = width * 2;
        canvas.height = height * 2;

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.scale(2, 2);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const png = canvas.toDataURL('image/png');
          URL.revokeObjectURL(blobURL);
          resolve(png);
        } else {
          URL.revokeObjectURL(blobURL);
          resolve('');
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(blobURL);
        resolve('');
      };

      img.src = blobURL;
    } catch {
      resolve('');
    }
  });
}

export async function renderStoreReportPdf(
  store: Store,
  utilityLabel: string,
  unit: string,
  startPeriod: string,
  endPeriod: string,
  chartData: MonthlyChartItem[],
  metrics: { totalConsumption: number; totalCost: number; avgConsumption: number; avgCost: number },
  diagnostic: any,
  consumptionSvgEl?: SVGElement
): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 16;

  // Header Background Accent Bar
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 24, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('RELATÓRIO INDIVIDUAL DE CONSUMO E RATEIO', margin, 11);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text('Shopping Center — Gestão & Auditoria de Utilidades', margin, 17);

  const nowStr = new Date().toLocaleString('pt-BR');
  doc.setFontSize(7.5);
  doc.text(`Emissão: ${nowStr}`, pageWidth - margin, 17, { align: 'right' });

  y = 30;

  // 1. Store Details Card
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 24, 2, 2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(store.name, margin + 4, y + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`LUC: ${store.luc}`, margin + 4, y + 14);
  doc.text(`Contrato: ${store.contrato || 'N/A'}`, margin + 35, y + 14);
  doc.text(`Status: ${store.active === false ? 'Inativa' : 'Ativa'}`, margin + 75, y + 14);
  doc.text(`Insumo: ${utilityLabel}`, margin + 4, y + 20);
  doc.text(`Período: ${startPeriod} a ${endPeriod}`, margin + 35, y + 20);

  y += 28;

  // 2. Metrics Summary (4 Box Columns)
  const boxWidth = (pageWidth - margin * 2 - 9) / 4;
  const boxHeight = 16;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, boxWidth, boxHeight, 1.5, 1.5, 'FD');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text('CONSUMO TOTAL', margin + 3, y + 4.5);
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`${metrics.totalConsumption.toFixed(1)} ${unit}`, margin + 3, y + 11.5);

  const b2x = margin + boxWidth + 3;
  doc.roundedRect(b2x, y, boxWidth, boxHeight, 1.5, 1.5, 'FD');
  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text('MÉDIA HISTÓRICA', b2x + 3, y + 4.5);
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`${metrics.avgConsumption.toFixed(1)} ${unit}`, b2x + 3, y + 11.5);

  const b3x = b2x + boxWidth + 3;
  doc.roundedRect(b3x, y, boxWidth, boxHeight, 1.5, 1.5, 'FD');
  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text('VALOR TOTAL (R$)', b3x + 3, y + 4.5);
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(16, 185, 129);
  doc.text(`R$ ${metrics.totalCost.toFixed(2)}`, b3x + 3, y + 11.5);

  const b4x = b3x + boxWidth + 3;
  doc.roundedRect(b4x, y, boxWidth, boxHeight, 1.5, 1.5, 'FD');
  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text('MÉDIA MENSAL (R$)', b4x + 3, y + 4.5);
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`R$ ${metrics.avgCost.toFixed(2)}`, b4x + 3, y + 11.5);

  y += boxHeight + 4;

  // 3. Diagnostic & Alerts Banner
  if (diagnostic) {
    if (diagnostic.hasAlert) {
      doc.setFillColor(255, 241, 242);
      doc.setDrawColor(254, 205, 211);
      doc.roundedRect(margin, y, pageWidth - margin * 2, 16, 1.5, 1.5, 'FD');
      doc.setTextColor(190, 18, 60);
      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'bold');
      doc.text(`DIAGNÓSTICO: ${diagnostic.title}`, margin + 4, y + 5.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(136, 19, 55);
      const recLines = doc.splitTextToSize(`Recomendação: ${diagnostic.recommendation}`, pageWidth - margin * 2 - 8);
      doc.text(recLines, margin + 4, y + 10.5);
      y += 19;
    } else {
      doc.setFillColor(240, 253, 244);
      doc.setDrawColor(187, 247, 208);
      doc.roundedRect(margin, y, pageWidth - margin * 2, 10, 1.5, 1.5, 'FD');
      doc.setTextColor(21, 128, 61);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.text('DIAGNÓSTICO: Consumo estável e dentro da média histórica.', margin + 4, y + 6);
      y += 13;
    }
  }

  // 4. Embedded Charts (SVG -> PNG)
  if (consumptionSvgEl) {
    try {
      const consumptionImg = await svgElementToPngDataUrl(consumptionSvgEl);
      if (consumptionImg) {
        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 41, 59);
        doc.text(`Gráfico de Consumo (${unit})`, margin, y);
        y += 3;

        const chartW = pageWidth - margin * 2;
        const chartH = 46;
        doc.addImage(consumptionImg, 'PNG', margin, y, chartW, chartH);
        y += chartH + 5;
      }
    } catch (err) {
      console.warn('Could not render consumption chart to PDF', err);
    }
  }

  // 5. Monthly Details Table
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text('Detalhamento Mensal de Consumo e Faturamento', margin, y);
  y += 4;

  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, pageWidth - margin * 2, 6, 'F');
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(51, 65, 85);

  const colX = [
    margin + 2,
    margin + 34,
    margin + 62,
    margin + 90,
    margin + 118,
    margin + 144,
    pageWidth - margin - 2
  ];

  doc.text('Mês', colX[0], y + 4.2);
  doc.text(`Consumo (${unit})`, colX[1], y + 4.2);
  doc.text('Desvio Média', colX[2], y + 4.2);
  doc.text('Var. MoM', colX[3], y + 4.2);
  doc.text('Preço Unit.', colX[4], y + 4.2);
  doc.text('Valor Pago (R$)', colX[5], y + 4.2);
  doc.text('% Fatura', colX[6], y + 4.2, { align: 'right' });

  y += 6.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);

  for (let i = 0; i < chartData.length; i++) {
    if (y > 275) {
      doc.addPage();
      y = 15;
    }

    const item = chartData[i];

    if (item.alertLevel === 'critical') {
      doc.setFillColor(255, 241, 242);
      doc.rect(margin, y - 0.5, pageWidth - margin * 2, 5.5, 'F');
    } else if (item.alertLevel === 'warning') {
      doc.setFillColor(254, 243, 199);
      doc.rect(margin, y - 0.5, pageWidth - margin * 2, 5.5, 'F');
    } else if (i % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y - 0.5, pageWidth - margin * 2, 5.5, 'F');
    }

    doc.setTextColor(30, 41, 59);
    doc.text(item.monthLabel, colX[0], y + 3.5);
    doc.text(item.consumption.toFixed(1), colX[1], y + 3.5);

    const diffSign = item.diffFromAvgPct >= 0 ? '+' : '';
    doc.text(`${diffSign}${item.diffFromAvgPct.toFixed(0)}%`, colX[2], y + 3.5);

    const momText = item.momDiffPct !== null ? `${item.momDiffPct >= 0 ? '+' : ''}${item.momDiffPct.toFixed(0)}%` : '—';
    doc.text(momText, colX[3], y + 3.5);

    doc.text(`R$ ${item.unitPrice.toFixed(4)}`, colX[4], y + 3.5);
    doc.text(`R$ ${item.cost.toFixed(2)}`, colX[5], y + 3.5);
    doc.text(`${item.pctBill.toFixed(1)}%`, colX[6], y + 3.5, { align: 'right' });

    y += 5.5;
  }

  if (y > 272) {
    doc.addPage();
    y = 15;
  }
  doc.setFillColor(226, 232, 240);
  doc.rect(margin, y, pageWidth - margin * 2, 6, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('TOTAL / MÉDIA', colX[0], y + 4.2);
  doc.text(metrics.totalConsumption.toFixed(1), colX[1], y + 4.2);
  doc.text('—', colX[2], y + 4.2);
  doc.text('—', colX[3], y + 4.2);
  doc.text('—', colX[4], y + 4.2);
  doc.text(`R$ ${metrics.totalCost.toFixed(2)}`, colX[5], y + 4.2);
  doc.text('—', colX[6], y + 4.2, { align: 'right' });

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('Este documento foi gerado pelo Sistema de Gestão e Rateio de Utilidades para prestação de contas com o lojista.', margin, 287);

  const safeStore = store.name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `Relatorio_${safeStore}_${utilityLabel}_${startPeriod}_a_${endPeriod}.pdf`;
  doc.save(fileName);
}

export function renderStoreVoucherPdf(data: StoreVoucherData): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 14;

  const bgHeader = data.utilityType === 'luz' ? [13, 148, 136] : data.utilityType === 'agua' ? [37, 99, 235] : [225, 29, 72];
  doc.setFillColor(bgHeader[0], bgHeader[1], bgHeader[2]);
  doc.rect(0, 0, pageWidth, 24, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('COMPROVANTE INDIVIDUAL DE MEDIÇÃO & RATEIO', margin, 11);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Shopping Center • ${data.utilityLabel.toUpperCase()} • Referência: ${data.monthLabel || data.month}`, margin, 17);

  const nowStr = data.issueDate || new Date().toLocaleString('pt-BR');
  doc.setFontSize(7.5);
  doc.text(`Emissão: ${nowStr}`, pageWidth - margin, 17, { align: 'right' });

  y = 30;

  // 1. Dados da Loja
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 22, 2, 2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(data.storeName, margin + 4, y + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Espaço (LUC): ${data.luc}`, margin + 4, y + 14);
  doc.text(`Contrato: ${data.contrato || 'Não informado'}`, margin + 50, y + 14);
  doc.text(`Insumo: ${data.utilityLabel}`, margin + 100, y + 14);
  doc.text(`Mês de Vigência: ${data.monthLabel || data.month}`, margin + 145, y + 14);

  y += 27;

  // 2. Quadro de Apuração
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, pageWidth - margin * 2, 7, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  doc.text('MEMÓRIA DE CÁLCULO E VALORES APURADOS', margin + 3, y + 5);

  y += 9;

  const rowH = 7;
  const items: [string, string][] = [
    ['Leitura Anterior no Relógio', `${data.prevReading.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 4 })} ${data.unit}`],
    ['Leitura Atual Coletada em Campo', `${data.currentReading.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 4 })} ${data.unit}`],
    ['Diferença Bruta de Mostrador', `${data.readingDiff >= 0 ? '+' : ''}${data.readingDiff.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 4 })} ${data.unit}`],
    ['Fator Multiplicador / Constante', `${data.constant} (Ajuste: ${data.adjustment})`],
    ['Consumo Total Faturado', `${data.consumption.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${data.unit}`],
    ['Tarifa Unitária Rateada', `R$ ${data.unitPrice.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} por ${data.unit}`]
  ];

  if (data.utilityType === 'gas' && data.gasFactor && Math.abs(data.gasFactor - 1) > 0.0001) {
    if (data.rawConsumption !== undefined) {
      items.push(['Medição Bruta em Campo', `${data.rawConsumption.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 4 })} ${data.unit}`]);
    }
    items.push(['Fator de Fechamento da Fatura', `${data.gasFactor.toFixed(4)}x (100% Rateável)`]);
  }

  if (data.utilityType === 'gas' && data.adjustmentAdd) {
    items.push(['Ajuste Adicional (R$)', `R$ ${data.adjustmentAdd.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`]);
  }
  if (data.utilityType === 'gas' && data.fluxoCost) {
    items.push(['Recuperação de Fluxo (R$)', `R$ ${data.fluxoCost.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`]);
  }

  if (data.variationPct !== undefined && !isNaN(data.variationPct)) {
    items.push(['Variação vs Mês Anterior', `${data.variationPct >= 0 ? '+' : ''}${data.variationPct.toFixed(1)}%`]);
  }

  doc.setFontSize(8);
  items.forEach(([label, val], idx) => {
    if (idx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y - 1, pageWidth - margin * 2, rowH, 'F');
    }
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(label, margin + 3, y + 4);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(val, pageWidth - margin - 3, y + 4, { align: 'right' });
    y += rowH;
  });

  y += 2;
  if (data.excludedFromBill) {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, y, pageWidth - margin * 2, 15, 2, 2, 'FD');
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('COBRANÇA DIRETA (FORA DO SAP):', margin + 5, y + 6);

    doc.setFontSize(13);
    doc.setTextColor(100, 116, 139);
    doc.text('R$ 0,00', pageWidth - margin - 5, y + 6.5, { align: 'right' });

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(180, 83, 9);
    const origCostStr = (data.originalCost || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    doc.text(`* Custo apurado de R$ ${origCostStr} transferido para a Área Comum do condomínio.`, margin + 5, y + 11.5);
  } else {
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(52, 211, 153);
    doc.roundedRect(margin, y, pageWidth - margin * 2, 15, 2, 2, 'FD');
    doc.setTextColor(6, 78, 59);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('TOTAL A COBRAR NO RATEIO:', margin + 5, y + 6);

    doc.setFontSize(13);
    doc.setTextColor(5, 150, 105);
    doc.text(`R$ ${data.totalCost.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, pageWidth - margin - 5, y + 10.5, { align: 'right' });
  }

  y += 20;

  if (data.note) {
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    const noteLines = doc.splitTextToSize(`Observação de Campo: ${data.note}`, pageWidth - margin * 2 - 8);
    const noteBoxH = Math.max(9, noteLines.length * 4.2 + 4);
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(251, 191, 36);
    doc.roundedRect(margin, y, pageWidth - margin * 2, noteBoxH, 1.5, 1.5, 'FD');
    doc.setTextColor(146, 64, 14);
    doc.text(noteLines, margin + 4, y + 5.5);
    y += noteBoxH + 4;
  }

  if (data.photoDataUrl) {
    if (y > 200) {
      doc.addPage();
      y = 16;
    }
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, pageWidth - margin * 2, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text('REGISTRO FOTOGRÁFICO DO MEDIDOR (EVIDÊNCIA AUDITADA)', margin + 3, y + 5);
    y += 9;

    const imgW = 75;
    const imgH = 60;
    const imgX = (pageWidth - imgW) / 2;

    try {
      doc.setDrawColor(203, 213, 225);
      doc.rect(imgX - 1, y - 1, imgW + 2, imgH + 2, 'S');
      const imgFormat = data.photoDataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
      doc.addImage(data.photoDataUrl, imgFormat, imgX, y, imgW, imgH);

      y += imgH + 3;
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      const photoDate = data.photoCapturedAt ? new Date(data.photoCapturedAt).toLocaleString('pt-BR') : 'Data não registrada';
      doc.text(`Foto capturada no local em: ${photoDate} • Registro autenticado`, pageWidth / 2, y + 2, { align: 'center' });
    } catch (e) {
      console.warn('Erro ao inserir foto no voucher PDF:', e);
    }
  }

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  doc.setTextColor(148, 163, 184);
  doc.text('Este comprovante é emitido pela administração do shopping para conferência de leitura e rateio. Dúvidas contatar a equipe técnica.', margin, 287);

  const safeName = data.storeName.replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`Comprovante_${data.luc}_${safeName}_${data.month}.pdf`);
}
