import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { buildPremiumCalculatorXlsxBuffer } from './premium-excel-export.helpers';
import { CalculatorExcelOptions } from '../models';

function makeOptions(overrides: Partial<CalculatorExcelOptions> = {}): CalculatorExcelOptions {
  return {
    utilityType: 'luz',
    utilityLabel: 'Luz',
    unit: 'kWh',
    month: '2026-12',
    totalBill: 2500,
    totalConsumption: 2500,
    unitPrice: 1,
    totalStoreConsumption: 1700,
    totalDistributedCost: 1700,
    airConditioningConsumption: 300,
    airConditioningCost: 300,
    commonAreaConsumption: 500,
    commonAreaCost: 500,
    costItems: [
      { id: 'c1', name: 'Fatura Energia', value: 2200 },
      { id: 'c2', name: 'Demanda & Encargos', value: 300 }
    ],
    tableData: [
      {
        storeId: 's1',
        luc: '101',
        contrato: 'C-101',
        storeName: 'Loja Estável',
        meterNumber: 'M-1',
        active: true,
        consumption: 520,
        rawConsumption: 520,
        gasFactor: 1,
        isGasDistributed: false,
        cost: 520,
        originalCost: 520,
        excludedFromBill: false,
        hiddenFromTech: false,
        prevReading: 1000,
        prevConsumption: 500,
        prevCost: 500,
        prevReadingMonth: '2026-11',
        currentReading: 1520,
        constant: 1,
        adjustment: 1,
        adjustmentAdd: 0,
        fcm: 1,
        fluxoCost: 0,
        variation: 4,
        note: 'Leitura normal',
        hasPhoto: true,
        isRead: true,
        isJustified: false,
        justificationReason: '',
        isFrequentZero: false,
        consecutiveZeroMonths: 0,
        learnedReason: '',
        isNegative: false,
        isZeroActive: false,
        isHugeTypoJump: false,
        isAtypicalJump: false,
        hasSuspiciousAlert: false,
        anomalyConfirmed: false,
        isRollover: false,
        alertSeverity: 'ok',
        validationAlert: { hasAlert: false, severity: 'ok', message: '', badgeLabel: '', reason: '' }
      },
      {
        storeId: 's2',
        luc: '102',
        contrato: 'C-102',
        storeName: 'Loja Salto Alto & Co',
        meterNumber: 'M-2',
        active: true,
        consumption: 1180,
        rawConsumption: 1180,
        gasFactor: 1,
        isGasDistributed: false,
        cost: 1180,
        originalCost: 1180,
        excludedFromBill: false,
        hiddenFromTech: false,
        prevReading: 2000,
        prevConsumption: 700,
        prevCost: 700,
        prevReadingMonth: '2026-11',
        currentReading: 3180,
        constant: 1,
        adjustment: 1,
        adjustmentAdd: 0,
        fcm: 1,
        fluxoCost: 0,
        variation: 68.6,
        note: '',
        hasPhoto: false,
        isRead: true,
        isJustified: false,
        justificationReason: '',
        isFrequentZero: false,
        consecutiveZeroMonths: 0,
        learnedReason: '',
        isNegative: false,
        isZeroActive: false,
        isHugeTypoJump: false,
        isAtypicalJump: true,
        hasSuspiciousAlert: true,
        anomalyConfirmed: false,
        isRollover: false,
        alertSeverity: 'warning',
        validationAlert: {
          hasAlert: true,
          severity: 'warning',
          message: 'Aumento acima de 30%',
          badgeLabel: 'Aumento',
          reason: 'Aumento'
        }
      }
    ],
    ...overrides
  };
}

describe('buildPremiumCalculatorXlsxBuffer', () => {
  it('gera arquivo XLSX válido com 4 abas, AutoFilter, Freeze Panes, estilos Antes x Depois e leitura limpa pelo SheetJS', async () => {
    const buffer = await buildPremiumCalculatorXlsxBuffer(makeOptions());
    expect(buffer.byteLength).toBeGreaterThan(1000);

    const zip = await JSZip.loadAsync(buffer);
    expect(zip.file('xl/styles.xml')).not.toBeNull();
    expect(zip.file('xl/worksheets/sheet1.xml')).not.toBeNull();
    expect(zip.file('xl/worksheets/sheet2.xml')).not.toBeNull();
    expect(zip.file('xl/worksheets/sheet3.xml')).not.toBeNull();
    expect(zip.file('xl/worksheets/sheet4.xml')).not.toBeNull();

    const summaryXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(summaryXml).toContain(`<f>COUNTA(&apos;Rateio Antes x Depois&apos;!A5:A6)</f>`);
    expect(summaryXml).toContain(`<f>&apos;Itens da Fatura&apos;!B5</f>`);
    expect(summaryXml).toContain(`<f>&apos;Rateio Antes x Depois&apos;!F7</f>`);
    expect(summaryXml).toContain(`<f>&apos;Rateio Antes x Depois&apos;!I7</f>`);
    expect(summaryXml).toContain('<f>IFERROR(B6/B7,0)</f>');
    expect(summaryXml).toContain('<f>B10+B11+B12</f>');
    expect(summaryXml).toContain('<f>B6-D12</f>');
    expect(summaryXml).toContain('COUNTIF(');

    const rateioXml = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(rateioXml).toContain('<autoFilter ref="A4:Q6"/>');
    expect(rateioXml).toContain('state="frozen"');
    expect(rateioXml).toContain('MÊS ANTERIOR (ANTES)');
    expect(rateioXml).toContain('MÊS ATUAL (DEPOIS)');
    expect(rateioXml).toContain('s="29"'); // varOk (verde)
    expect(rateioXml).toContain('s="30"'); // varAlert (vermelho)
    expect(rateioXml).toContain('<f>SUM(E5:E6)</f>');
    expect(rateioXml).toContain('<f>SUM(F5:F6)</f>');
    expect(rateioXml).toContain('<f>SUM(H5:H6)</f>');
    expect(rateioXml).toContain('<f>SUM(I5:I6)</f>');
    expect(rateioXml).toContain('<f>H5-E5</f>');
    expect(rateioXml).toContain('<f>I5-F5</f>');

    const costsXml = await zip.file('xl/worksheets/sheet4.xml')!.async('string');
    expect(costsXml).toContain('<f>SUM(B3:B4)</f>');
    expect(costsXml).toContain('<f>IFERROR(B3/$B$5,0)</f>');

    const alertsXml = await zip.file('xl/worksheets/sheet3.xml')!.async('string');
    expect(alertsXml).toContain('<autoFilter ref="A3:J4"/>');
    expect(alertsXml).toContain('Loja Salto Alto &amp; Co');
    expect(alertsXml).not.toContain('Loja Estável');

    const wb = XLSX.read(buffer, { type: 'array' });
    expect(wb.SheetNames).toEqual([
      'Resumo Executivo',
      'Rateio Antes x Depois',
      'Alertas ±30%',
      'Itens da Fatura'
    ]);
  });

  it('suporta Gás com colunas de Ajuste/FCM e Fluxo mantendo AutoFilter válido', async () => {
    const buffer = await buildPremiumCalculatorXlsxBuffer(
      makeOptions({ utilityType: 'gas', utilityLabel: 'Gás', unit: 'm³' })
    );
    const zip = await JSZip.loadAsync(buffer);
    const rateioXml = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(rateioXml).toContain('<autoFilter ref="A4:R6"/>');
    expect(rateioXml).toContain('Ajuste / FCM');
    expect(rateioXml).toContain('Fluxo (R$)');
  });
});
