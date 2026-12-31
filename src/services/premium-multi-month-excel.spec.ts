import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  buildMultiMonthPremiumXlsxBuffer,
  generateMonthRange,
  getBillForMonth
} from './premium-multi-month-excel.helpers';
import { BillData, Store } from '../models';

const STORES: Store[] = [
  { id: 's1', luc: '101', contrato: 'C-101', name: 'Loja Alpha', active: true, usesLuz: true, usesAgua: true, usesGas: true },
  { id: 's2', luc: '102', contrato: 'C-102', name: 'Loja Beta', active: true, usesLuz: true, usesAgua: true, usesGas: false }
];

function makeLuzBill(total: number, bss1: number, r1: number, c1: number, r2: number, c2: number): BillData {
  return {
    costItems: [{ id: '1', name: 'Energia', value: total }],
    consumptionInput: { bss1, bss2: 0, bss3: 0, bss4: 0 },
    acInput: 0,
    readings: {
      s1: { reading: r1, calculatedConsumption: c1, constant: 1, adjustment: 1 },
      s2: { reading: r2, calculatedConsumption: c2, constant: 1, adjustment: 1 }
    },
    lastUpdated: '2026-12-01T00:00:00Z'
  };
}

describe('premium-multi-month-excel.helpers', () => {
  it('gera intervalos de 3, 6, 12 meses e cruza virada de ano corretamente', () => {
    expect(generateMonthRange('2026-12', 3)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(generateMonthRange('2026-12', 6)).toHaveLength(6);
    expect(generateMonthRange('2026-12', 12)[0]).toBe('2026-01');
    expect(generateMonthRange('2027-02', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });

  it('resolve corretamente a chave da fatura por utilidade (luz_YYYY-MM e legado YYYY-MM)', () => {
    const bills: Record<string, BillData> = {
      'luz_2026-12': makeLuzBill(1000, 1000, 100, 50, 200, 50),
      '2026-11': makeLuzBill(900, 900, 90, 45, 180, 45),
      'agua_2026-12': makeLuzBill(500, 100, 10, 5, 20, 5),
      'gas_2026-12': makeLuzBill(300, 50, 10, 5, 20, 5)
    };
    expect(getBillForMonth(bills, 'luz', '2026-12')?.costItems[0].value).toBe(1000);
    expect(getBillForMonth(bills, 'luz', '2026-11')?.costItems[0].value).toBe(900);
    expect(getBillForMonth(bills, 'agua', '2026-12')?.costItems[0].value).toBe(500);
    expect(getBillForMonth(bills, 'gas', '2026-12')?.costItems[0].value).toBe(300);
  });

  it('gera XLSX multi-mês válido com 4 abas, valores reais (não zerados), AutoFilters, Freeze Panes e fórmulas dinâmicas', async () => {
    const bills: Record<string, BillData> = {
      'luz_2026-10': makeLuzBill(1000, 1000, 1000, 400, 2000, 600),
      'luz_2026-11': makeLuzBill(1200, 1200, 1450, 450, 2750, 750),
      'luz_2026-12': makeLuzBill(1500, 1500, 1950, 500, 3750, 1000)
    };

    const buffer = await buildMultiMonthPremiumXlsxBuffer({
      utilityType: 'luz',
      utilityLabel: 'Luz',
      unit: 'kWh',
      months: ['2026-10', '2026-11', '2026-12'],
      bills,
      stores: STORES
    });

    const zip = await JSZip.loadAsync(buffer);
    const summaryXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(summaryXml).toContain('<f>SUM(B4:B6)</f>');
    expect(summaryXml).toContain('<f>AVERAGE(B4:B6)</f>');
    expect(summaryXml).toContain('<f>IFERROR(B4/C4,0)</f>');
    expect(summaryXml).toContain('<v>1000</v>');
    expect(summaryXml).toContain('<v>1200</v>');
    expect(summaryXml).toContain('<v>1500</v>');

    const costMatrixXml = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(costMatrixXml).toContain('<autoFilter ref="A4:I6"/>');
    expect(costMatrixXml).toContain('state="frozen"');
    expect(costMatrixXml).toContain('<f>SUM(D5:F5)</f>');
    expect(costMatrixXml).toContain('<f>AVERAGE(D5:F5)</f>');
    expect(costMatrixXml).toContain('<f>SUM(D5:D6)</f>');
    expect(costMatrixXml).toContain('<v>400</v>');
    expect(costMatrixXml).toContain('<v>600</v>');

    const flatBaseXml = await zip.file('xl/worksheets/sheet4.xml')!.async('string');
    expect(flatBaseXml).toContain('<autoFilter ref="A3:J9"/>');

    const dashXml = await zip.file('xl/worksheets/sheet5.xml')!.async('string');
    expect(dashXml).toContain('<dataValidation type="list"');
    expect(dashXml).toContain('sqref="B4"');
    expect(dashXml).toContain('INDEX(');
    expect(dashXml).toContain('MATCH(');
    expect(dashXml).toContain('<drawing r:id="rId1"/>');

    expect(zip.file('xl/worksheets/_rels/sheet5.xml.rels')).not.toBeNull();
    expect(zip.file('xl/drawings/drawing1.xml')).not.toBeNull();
    expect(zip.file('xl/drawings/_rels/drawing1.xml.rels')).not.toBeNull();

    const chart1Xml = await zip.file('xl/charts/chart1.xml')!.async('string');
    expect(chart1Xml).toContain('Valor Gasto Mês a Mês (R$)');
    expect(chart1Xml).toContain('<c:v>400</c:v>');
    expect(chart1Xml).toContain('<c:v>450</c:v>');
    expect(chart1Xml).toContain('<c:v>500</c:v>');

    const chart2Xml = await zip.file('xl/charts/chart2.xml')!.async('string');
    expect(chart2Xml).toContain('Consumo Mês a Mês (kWh)');

    const contentTypes = await zip.file('[Content_Types].xml')!.async('string');
    expect(contentTypes).toContain('/xl/drawings/drawing1.xml');
    expect(contentTypes).toContain('/xl/charts/chart1.xml');
    expect(contentTypes).toContain('/xl/charts/chart2.xml');

    const wb = XLSX.read(buffer, { type: 'array' });
    expect(wb.SheetNames).toEqual([
      'Resumo Período',
      'Evolução Custo (R$)',
      'Evolução Consumo',
      'Base Detalhada',
      'Dashboard Loja'
    ]);
  });
});
