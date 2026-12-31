import { Injectable } from '@angular/core';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { Store, MonthlyChartItem, StoreVoucherData, CalculatorExcelOptions, PackageZipOptions } from '../models';
import { calculateReadingDifference, computeReconciliationBalance } from './apportionment-engine.service';
import {
  buildAuditManifestText,
  renderStoreReportPdf,
  renderStoreVoucherPdf
} from './report-voucher-pdf.helpers';
import { buildPremiumCalculatorXlsxBuffer } from './premium-excel-export.helpers';
import {
  MultiMonthExcelOptions,
  buildMultiMonthPremiumXlsxBuffer
} from './premium-multi-month-excel.helpers';

export type { StoreVoucherData, CalculatorExcelOptions, PackageZipOptions, MultiMonthExcelOptions };

@Injectable({
  providedIn: 'root'
})
export class ReportExportService {
  // --- EXCEL EXPORT (.XLSX) ---
  exportToExcel(
    store: Store,
    utilityLabel: string,
    unit: string,
    startPeriod: string,
    endPeriod: string,
    chartData: MonthlyChartItem[],
    metrics: { totalConsumption: number; totalCost: number; avgConsumption: number; avgCost: number },
    diagnostic: any
  ) {
    const wb = XLSX.utils.book_new();

    const detailsRows = chartData.map(item => ({
      'Mês': item.monthLabel,
      [`Consumo (${unit})`]: Number(item.consumption.toFixed(2)),
      'Desvio da Média (%)': Number(item.diffFromAvgPct.toFixed(1)),
      'Variação MoM (%)': item.momDiffPct !== null ? Number(item.momDiffPct.toFixed(1)) : '—',
      'Preço Unitário (R$)': Number(item.unitPrice.toFixed(4)),
      'Valor Faturado (R$)': Number(item.cost.toFixed(2)),
      'Diagnóstico':
        item.alertLevel === 'critical'
          ? 'Salto Crítico'
          : item.alertLevel === 'warning'
            ? 'Acima da Média'
            : 'Padrão Normal',
      '% Fatura Geral': Number(item.pctBill.toFixed(1))
    }));

    detailsRows.push({
      'Mês': 'TOTAL ACUMULADO',
      [`Consumo (${unit})`]: Number(metrics.totalConsumption.toFixed(2)),
      'Desvio da Média (%)': 0,
      'Variação MoM (%)': '—',
      'Preço Unitário (R$)': metrics.totalConsumption > 0 ? Number((metrics.totalCost / metrics.totalConsumption).toFixed(4)) : 0,
      'Valor Faturado (R$)': Number(metrics.totalCost.toFixed(2)),
      'Diagnóstico': '—',
      '% Fatura Geral': 0
    });

    const wsDetails = XLSX.utils.json_to_sheet(detailsRows);

    const summaryRows = [
      { 'Propriedade': 'Loja', 'Valor': store.name },
      { 'Propriedade': 'Código LUC', 'Valor': store.luc },
      { 'Propriedade': 'Número do Contrato', 'Valor': store.contrato || 'Não informado' },
      { 'Propriedade': 'Status da Loja', 'Valor': store.active === false ? 'Inativa' : 'Ativa' },
      { 'Propriedade': 'Insumo / Utilidade', 'Valor': utilityLabel },
      { 'Propriedade': 'Período Inicial', 'Valor': startPeriod },
      { 'Propriedade': 'Período Final', 'Valor': endPeriod },
      { 'Propriedade': `Consumo Total Acumulado (${unit})`, 'Valor': metrics.totalConsumption.toFixed(2) },
      { 'Propriedade': `Média Mensal de Consumo (${unit})`, 'Valor': metrics.avgConsumption.toFixed(2) },
      { 'Propriedade': 'Valor Total Faturado (R$)', 'Valor': metrics.totalCost.toFixed(2) },
      { 'Propriedade': 'Gasto Médio Mensal (R$)', 'Valor': metrics.avgCost.toFixed(2) },
      { 'Propriedade': 'Status do Diagnóstico', 'Valor': diagnostic?.title || 'Normal' },
      { 'Propriedade': 'Recomendação Operacional', 'Valor': diagnostic?.recommendation || 'Em conformidade' },
      { 'Propriedade': 'Data de Geração', 'Valor': new Date().toLocaleString('pt-BR') }
    ];

    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);

    XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo do Lojista');
    XLSX.utils.book_append_sheet(wb, wsDetails, 'Detalhamento Mensal');

    const safeStore = store.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const fileName = `Relatorio_${safeStore}_${utilityLabel}_${startPeriod}_a_${endPeriod}.xlsx`;
    XLSX.writeFile(wb, fileName);
  }

  // --- CALCULATOR EXCEL EXPORT (RATEIO MENSAL COMPLETO) ---
  buildCalculatorWorkbook(options: CalculatorExcelOptions): XLSX.WorkBook {
    const wb = XLSX.utils.book_new();

    const storesRows = options.tableData.map(row => {
      const diff = calculateReadingDifference(row.currentReading || 0, row.prevReading || 0, !!row.isRollover);
      const item: Record<string, any> = {
        'LUC': row.luc,
        'Contrato': row.contrato || '—',
        'Nome da Loja': row.storeName,
        'Leitura Anterior': row.prevReading || 0,
        [`Consumo Mês Anterior (${options.unit})`]: Number((row.prevConsumption || 0).toFixed(4)),
        'Leitura Atual': row.currentReading || 0,
        'Diferença': diff
      };

      if (options.utilityType === 'luz') {
        item['Constante'] = row.constant || 1;
        item['Ajuste'] = row.adjustment !== undefined ? row.adjustment : 1;
      } else if (options.utilityType === 'agua') {
        item['Ajuste'] = row.adjustment !== undefined ? row.adjustment : 1;
      } else if (options.utilityType === 'gas') {
        item['Ajuste (x)'] = row.adjustment !== undefined ? row.adjustment : 1.347;
        item['Ajuste Adic. (R$)'] = Number((row.adjustmentAdd || 0).toFixed(2));
        item['FCM'] = row.fcm || 1.0727;
        if (row.rawConsumption !== undefined && Math.abs((row.gasFactor || 1) - 1) > 0.0001) {
          item['Medição Campo (m³)'] = Number((row.rawConsumption || 0).toFixed(4));
          item['Fator Rateio (x)'] = Number((row.gasFactor || 1).toFixed(4));
        }
      }

      if (row.virtual !== undefined && row.virtual !== null && !isNaN(Number(row.virtual))) {
        item['Consumo Virtual'] = Number(row.virtual);
      }

      item[`Consumo Calculado (${options.unit})`] = Number((row.consumption || 0).toFixed(4));
      item['Variação vs Mês Anterior (%)'] = row.variation ? Number(row.variation.toFixed(1)) : 0;
      item['Preço Unitário (R$)'] = Number(options.unitPrice.toFixed(4));

      if (options.utilityType === 'gas' && row.fluxoCost) {
        item['Custo Fluxo (R$)'] = Number(row.fluxoCost.toFixed(2));
      }

      item['Valor Mês Anterior (R$)'] = Number((row.prevCost || 0).toFixed(2));
      item['Valor a Pagar (R$)'] = Number((row.cost || 0).toFixed(2));
      item['% no Rateio'] =
        options.totalDistributedCost > 0
          ? Number(((row.cost / options.totalDistributedCost) * 100).toFixed(2))
          : 0;

      const hasVirtual = row.virtual !== undefined && row.virtual !== null && !isNaN(Number(row.virtual));
      if (row.excludedFromBill) {
        const origCost = (row.originalCost !== undefined ? row.originalCost : row.cost) || 0;
        item['Status da Leitura'] = `Fora do SAP (R$ ${origCost.toFixed(2)} p/ Área Comum)`;
      } else if (row.isJustified) {
        item['Status da Leitura'] = `Justificada (${row.justificationReason || 'Sem consumo'})`;
      } else {
        item['Status da Leitura'] = (row.currentReading || 0) > 0 || row.isRollover || hasVirtual ? 'Concluída' : 'Pendente';
      }
      item['Observação de Campo'] = row.note || '';

      return item;
    });

    const hasAnyVirtual = options.tableData.some(
      r => r.virtual !== undefined && r.virtual !== null && !isNaN(Number(r.virtual))
    );
    const hasAnyFluxo = options.utilityType === 'gas' && options.tableData.some(r => !!r.fluxoCost);
    const totalsRow: Record<string, any> = {
      'LUC': 'TOTAL',
      'Contrato': '—',
      'Nome da Loja': `${options.tableData.length} Lojas Rateadas`,
      'Leitura Anterior': '',
      [`Consumo Mês Anterior (${options.unit})`]: Number(
        options.tableData.reduce((acc, r) => acc + (r.prevConsumption || 0), 0).toFixed(4)
      ),
      'Leitura Atual': '',
      'Diferença': ''
    };
    if (options.utilityType === 'luz') {
      totalsRow['Constante'] = '';
      totalsRow['Ajuste'] = '';
    } else if (options.utilityType === 'agua') {
      totalsRow['Ajuste'] = '';
    } else if (options.utilityType === 'gas') {
      totalsRow['Ajuste (x)'] = '';
      totalsRow['Ajuste Adic. (R$)'] = Number(
        options.tableData.reduce((acc, r) => acc + (r.adjustmentAdd || 0), 0).toFixed(2)
      );
      totalsRow['FCM'] = '';
      if (options.tableData.some(r => r.rawConsumption !== undefined && Math.abs((r.gasFactor || 1) - 1) > 0.0001)) {
        totalsRow['Medição Campo (m³)'] = Number(
          options.tableData
            .reduce((acc, r) => acc + (r.rawConsumption !== undefined ? r.rawConsumption : r.consumption || 0), 0)
            .toFixed(4)
        );
        totalsRow['Fator Rateio (x)'] = '—';
      }
    }
    if (hasAnyVirtual) {
      totalsRow['Consumo Virtual'] = Number(
        options.tableData
          .reduce(
            (acc, r) =>
              acc + (r.virtual !== undefined && r.virtual !== null && !isNaN(Number(r.virtual)) ? Number(r.virtual) : 0),
            0
          )
          .toFixed(4)
      );
    }
    totalsRow[`Consumo Calculado (${options.unit})`] = Number(options.totalStoreConsumption.toFixed(4));
    totalsRow['Variação vs Mês Anterior (%)'] = '';
    totalsRow['Preço Unitário (R$)'] = Number(options.unitPrice.toFixed(4));
    if (hasAnyFluxo) {
      totalsRow['Custo Fluxo (R$)'] = Number(
        options.tableData.reduce((acc, r) => acc + (r.fluxoCost || 0), 0).toFixed(2)
      );
    }
    totalsRow['Valor Mês Anterior (R$)'] = Number(
      options.tableData.reduce((acc, r) => acc + (r.prevCost || 0), 0).toFixed(2)
    );
    totalsRow['Valor a Pagar (R$)'] = Number(options.totalDistributedCost.toFixed(2));
    totalsRow['% no Rateio'] = options.totalDistributedCost > 0 ? 100 : 0;
    totalsRow['Status da Leitura'] = '—';
    totalsRow['Observação de Campo'] = '';

    storesRows.push(totalsRow);

    const wsStores = XLSX.utils.json_to_sheet(storesRows);
    const totalColsCount = Object.keys(storesRows[0] || {}).length;
    if (totalColsCount > 0 && storesRows.length > 1) {
      const lastColLetter = XLSX.utils.encode_col(totalColsCount - 1);
      wsStores['!autofilter'] = { ref: `A1:${lastColLetter}${storesRows.length - 1}` };
    }
    wsStores['!cols'] = [
      { wch: 12 },
      { wch: 14 },
      { wch: 30 },
      { wch: 16 },
      { wch: 16 },
      { wch: 14 },
      { wch: 12 },
      { wch: 12 },
      { wch: 18 },
      { wch: 16 },
      { wch: 16 },
      { wch: 18 },
      { wch: 12 },
      { wch: 16 },
      { wch: 25 }
    ];

    const summaryRows: { 'Parâmetro da Fatura': string; 'Valor': any }[] = [
      { 'Parâmetro da Fatura': 'Mês de Referência', 'Valor': options.month },
      { 'Parâmetro da Fatura': 'Tipo de Utilidade', 'Valor': options.utilityLabel },
      { 'Parâmetro da Fatura': `Consumo da Concessionária (${options.unit})`, 'Valor': options.totalConsumption },
      { 'Parâmetro da Fatura': 'Valor Total da Fatura (R$)', 'Valor': Number(options.totalBill.toFixed(2)) },
      { 'Parâmetro da Fatura': 'Preço Unitário Calculado (R$)', 'Valor': Number(options.unitPrice.toFixed(4)) },
      { 'Parâmetro da Fatura': `Consumo Total Rateado Lojas (${options.unit})`, 'Valor': Number(options.totalStoreConsumption.toFixed(4)) },
      { 'Parâmetro da Fatura': 'Valor Total Rateado Lojas (R$)', 'Valor': Number(options.totalDistributedCost.toFixed(2)) }
    ];

    if (options.utilityType !== 'gas') {
      summaryRows.push(
        { 'Parâmetro da Fatura': `Consumo Ar Condicionado (${options.unit})`, 'Valor': Number((options.airConditioningConsumption || 0).toFixed(4)) },
        { 'Parâmetro da Fatura': 'Custo Ar Condicionado (R$)', 'Valor': Number((options.airConditioningCost || 0).toFixed(2)) }
      );
    }

    const reconciliationBalance = computeReconciliationBalance({
      totalBill: options.totalBill || 0,
      tenantsCost: options.totalDistributedCost || 0,
      acCost: options.airConditioningCost || 0,
      commonAreaCost: options.commonAreaCost || 0
    });

    summaryRows.push(
      { 'Parâmetro da Fatura': `Consumo Áreas Comuns (${options.unit})`, 'Valor': Number((options.commonAreaConsumption || 0).toFixed(4)) },
      { 'Parâmetro da Fatura': 'Custo Áreas Comuns (R$)', 'Valor': Number((options.commonAreaCost || 0).toFixed(2)) },
      { 'Parâmetro da Fatura': 'Total Rateado Fechado (R$)', 'Valor': reconciliationBalance.sumDistributed },
      { 'Parâmetro da Fatura': 'Diferença de Rateio (R$)', 'Valor': reconciliationBalance.diffAmount }
    );

    if (reconciliationBalance.needsAdjustmentLine) {
      summaryRows.push({
        'Parâmetro da Fatura': 'Ajuste de Arredondamento (Administração)',
        'Valor': reconciliationBalance.suggestedAdminAdjustment
      });
    }

    summaryRows.push({ 'Parâmetro da Fatura': 'Data de Exportação', 'Valor': new Date().toLocaleString('pt-BR') });

    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);

    const costRows = options.costItems.map(item => ({
      'Item de Despesa': item.name,
      'Valor (R$)': Number(item.value.toFixed(2)),
      '% da Fatura': options.totalBill > 0 ? Number(((item.value / options.totalBill) * 100).toFixed(1)) : 0
    }));
    costRows.push({
      'Item de Despesa': 'TOTAL DA FATURA',
      'Valor (R$)': Number(options.totalBill.toFixed(2)),
      '% da Fatura': 100
    });

    const wsCosts = XLSX.utils.json_to_sheet(costRows);

    XLSX.utils.book_append_sheet(wb, wsStores, 'Rateio das Lojas');
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo Concessionária');
    XLSX.utils.book_append_sheet(wb, wsCosts, 'Itens da Fatura');

    return wb;
  }

  exportCalculatorToExcel(options: CalculatorExcelOptions) {
    const fileName = `Rateio_${options.utilityLabel}_${options.month}.xlsx`;
    void buildPremiumCalculatorXlsxBuffer(options)
      .then(buffer => {
        const blob = new Blob([new Uint8Array(buffer)], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      })
      .catch(err => {
        console.warn('[Excel Premium] Fallback para exportação padrão:', err);
        const wb = this.buildCalculatorWorkbook(options);
        XLSX.writeFile(wb, fileName);
      });
  }

  async exportMultiMonthToExcel(options: MultiMonthExcelOptions): Promise<boolean> {
    if (!options.months || options.months.length === 0) return false;
    const buffer = await buildMultiMonthPremiumXlsxBuffer(options);
    const first = options.months[0];
    const last = options.months[options.months.length - 1];
    const fileName = `Rateio_${options.utilityLabel}_${first}_a_${last}_${options.months.length}m.xlsx`;
    const blob = new Blob([new Uint8Array(buffer)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return true;
  }

  // --- COMPLETE ZIP PACKAGE EXPORT (PLANILHA + FOTOS + MANIFESTO) ---
  async exportCompletePackageZip(options: PackageZipOptions): Promise<{ totalPhotos: number; fileName: string }> {
    const zip = new JSZip();

    const excelBuffer = await buildPremiumCalculatorXlsxBuffer(options);
    const excelName = `Planilha_Rateio_${options.utilityLabel}_${options.month}.xlsx`;
    zip.file(excelName, excelBuffer);

    const photosFolderName = `Fotos_Medidores_${options.utilityLabel}_${options.month}`;
    const photosFolder = zip.folder(photosFolderName);
    let attachedPhotosCount = 0;

    for (const [, photo] of Object.entries(options.photos || {})) {
      if (!photo || !photo.photoDataUrl) continue;

      const safeLuc = (photo.luc || 'SEM_LUC').replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeStoreName = (photo.storeName || 'Loja').replace(/[^a-zA-Z0-9_-]/g, '_');
      const datePart = photo.capturedAt ? photo.capturedAt.split('T')[0] : options.month;
      const photoFileName = `${safeLuc}_${safeStoreName}_${datePart}.jpg`;

      try {
        if (photo.photoDataUrl.startsWith('data:image/')) {
          const commaIdx = photo.photoDataUrl.indexOf(',');
          if (commaIdx !== -1) {
            photosFolder?.file(photoFileName, photo.photoDataUrl.substring(commaIdx + 1), { base64: true });
            attachedPhotosCount++;
          }
        } else if (photo.photoDataUrl.startsWith('http://') || photo.photoDataUrl.startsWith('https://')) {
          const resp = await fetch(photo.photoDataUrl);
          if (resp.ok) {
            photosFolder?.file(photoFileName, await resp.arrayBuffer());
            attachedPhotosCount++;
          }
        }
      } catch (err) {
        console.warn(`[ZIP Export] Não foi possível incluir foto da loja ${photo.storeName}:`, err);
      }
    }

    const manifestText = buildAuditManifestText(options, photosFolderName, attachedPhotosCount);
    zip.file('Resumo_Auditoria_Rateio.txt', manifestText);

    const zipBlob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });

    const zipFileName = `Pacote_Rateio_${options.utilityLabel}_${options.month}.zip`;
    const downloadUrl = URL.createObjectURL(zipBlob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = zipFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(downloadUrl);

    return { totalPhotos: attachedPhotosCount, fileName: zipFileName };
  }

  // --- PDF EXPORT (.PDF) ---
  async exportToPdf(
    store: Store,
    utilityLabel: string,
    unit: string,
    startPeriod: string,
    endPeriod: string,
    chartData: MonthlyChartItem[],
    metrics: { totalConsumption: number; totalCost: number; avgConsumption: number; avgCost: number },
    diagnostic: any,
    consumptionSvgEl?: SVGElement,
    _costSvgEl?: SVGElement
  ): Promise<void> {
    return renderStoreReportPdf(
      store,
      utilityLabel,
      unit,
      startPeriod,
      endPeriod,
      chartData,
      metrics,
      diagnostic,
      consumptionSvgEl
    );
  }

  // --- COMPROVANTE INDIVIDUAL DO LOJISTA COM FOTO (ESPELHO EM PDF) ---
  exportStoreVoucherPdf(data: StoreVoucherData): void {
    renderStoreVoucherPdf(data);
  }
}
