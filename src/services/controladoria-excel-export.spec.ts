import { describe, it, expect } from 'vitest';
import { ControladoriaExcelExportService } from './controladoria-excel-export.service';
import {
  buildReconciliationNote,
  colIndexToLetter,
  colLettersFromRef,
  energiaMonthBaseCol,
  extractBillCostBreakdown,
  gasMonthBaseCol,
  hasEnergiaBillData,
  indexStoresByUniqueLuc,
  monthBaseCol,
  normalizeStoreReading
} from './controladoria-sheet.helpers';
import { BillData, Store } from '../models';

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    id: 's1',
    luc: '101',
    contrato: 'C-101',
    name: 'Loja Alpha',
    active: true,
    usesLuz: true,
    usesAgua: true,
    usesGas: false,
    ...overrides
  };
}

function makeBill(overrides: Partial<BillData> = {}): BillData {
  return {
    costItems: [{ id: '1', name: 'Conta Concessionária', value: 1000 }],
    consumptionInput: 100,
    acInput: 0,
    readings: {},
    lastUpdated: '2026-11-01T00:00:00Z',
    ...overrides
  };
}

describe('controladoria-excel-export.service & sheet helpers', () => {
  it('calcula conciliação exata e resíduo de centavos via computeReconciliationBalance', () => {
    const service = new ControladoriaExcelExportService();
    expect(service.getLastReconciliations()).toEqual([]);

    const exact = service.computeMonthReconciliation({
      totalBill: 1500,
      tenantsCost: 1000,
      acCost: 200,
      commonAreaCost: 300
    });
    expect(exact.isBalanced).toBe(true);
    expect(exact.diffCents).toBe(0);
    expect(exact.needsAdjustmentLine).toBe(false);
    expect(buildReconciliationNote(exact)).toContain('Conciliação exata');

    const positiveResidual = service.computeMonthReconciliation({
      totalBill: 1500.03,
      tenantsCost: 1000,
      acCost: 200,
      commonAreaCost: 300
    });
    expect(positiveResidual.isBalanced).toBe(true);
    expect(positiveResidual.diffCents).toBe(3);
    expect(positiveResidual.needsAdjustmentLine).toBe(true);
    expect(positiveResidual.suggestedAdminAdjustment).toBe(0.03);
    expect(buildReconciliationNote(positiveResidual)).toBe(
      'Ajuste de Arredondamento (Administração): R$ 0,03 (3 centavo(s))'
    );

    const negativeResidual = service.computeMonthReconciliation({
      totalBill: 1499.98,
      tenantsCost: 1000,
      acCost: 200,
      commonAreaCost: 300
    });
    expect(negativeResidual.diffCents).toBe(-2);
    expect(negativeResidual.needsAdjustmentLine).toBe(true);
    expect(buildReconciliationNote(negativeResidual)).toBe(
      'Ajuste de Arredondamento (Administração): -R$ 0,02 (-2 centavo(s))'
    );
  });

  it('converte índices e referências de coluna corretamente para Água, Energia e Gás', () => {
    expect(colIndexToLetter(0)).toBe('A');
    expect(colIndexToLetter(monthBaseCol(0))).toBe('E');
    expect(colIndexToLetter(monthBaseCol(11))).toBe('CZ');
    expect(colIndexToLetter(energiaMonthBaseCol(11))).toBe('DK');
    expect(colIndexToLetter(gasMonthBaseCol(11))).toBe('EG');

    expect(colLettersFromRef('A21')).toBe(0);
    expect(colLettersFromRef('CZ21')).toBe(monthBaseCol(11));
    expect(colLettersFromRef('EG15')).toBe(gasMonthBaseCol(11));
  });

  it('separa valor da conta, enviro tools e fluxo de caixa corretamente', () => {
    const breakdown = extractBillCostBreakdown(
      makeBill({
        costItems: [
          { id: '1', name: 'Fatura SABESP', value: '1.250,40' as any },
          { id: '2', name: 'Enviro Tools Mensal', value: 120.5 },
          { id: '3', name: 'Recuperação Fluxo de Caixa', value: '89,10' as any }
        ]
      })
    );
    expect(breakdown).toEqual({
      valorConta: 1250.4,
      enviroTools: 120.5,
      fluxoCaixa: 89.1
    });
  });

  it('normaliza leituras, detecta dados de energia e indexa lojas por LUC único', () => {
    expect(normalizeStoreReading(undefined)).toBeNull();
    expect(normalizeStoreReading(321)).toEqual({
      reading: 321,
      constant: 1,
      adjustment: 1,
      calculatedConsumption: 0
    });

    expect(hasEnergiaBillData(undefined)).toBe(false);
    expect(hasEnergiaBillData(makeBill({ costItems: [], consumptionInput: 0, readings: {} }))).toBe(false);
    expect(
      hasEnergiaBillData(makeBill({ costItems: [], consumptionInput: { bss1: 100, bss2: 0, bss3: 0, bss4: 0 } }))
    ).toBe(true);

    const indexed = indexStoresByUniqueLuc([
      makeStore({ id: 'old', luc: 'LUC 101', active: false }),
      makeStore({ id: 'new', luc: 'L-101', active: true }),
      makeStore({ id: 'evt', luc: 'MULTIPLAN HALL', active: true }),
      makeStore({ id: 'sce', luc: 'SCE01', active: true })
    ]);
    expect(indexed.size).toBe(1);
    expect(indexed.get('101')?.id).toBe('new');
  });

  it('resolve dinamicamente mês anterior, mês atual (inclusive virada de ano) e meses presentes em bills', () => {
    const service = new ControladoriaExcelExportService();
    const bills: Record<string, BillData> = {
      'agua_2026-08': makeBill(),
      'agua_2026-09': makeBill(),
      'agua_2026-12': makeBill(),
      'agua_2027-01': makeBill()
    };

    expect(service.resolveMonthsToExport(2026, bills, 'agua_', '2026-09')).toEqual([7, 8, 11]);
    expect(service.resolveMonthsToExport(2026, bills, 'agua_', '2027-01')).toEqual([7, 8, 11]);
    expect(service.resolveMonthsToExport(2027, bills, 'agua_', '2027-01')).toEqual([0]);

    // Mês anterior/atual dentro de 2026 mesmo se ainda não houver chave em bills
    expect(service.resolveMonthsToExport(2026, {}, 'gas_', '2026-05')).toEqual([3, 4]);
    // Virada de ano 2026-12 -> 2027-01
    expect(service.resolveMonthsToExport(2026, {}, 'gas_', '2027-01')).toEqual([11]);
    expect(service.resolveMonthsToExport(2027, {}, 'gas_', '2027-01')).toEqual([0]);
  });
});
