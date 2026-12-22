import { describe, expect, it } from 'vitest';
import { InteractiveHtmlExportService } from './interactive-html-export.service';
import { BillExportSnapshot } from './bill-export.facade';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { BillData, UtilityType } from '../models';

function makeRow(overrides: Partial<BillTableRow>): BillTableRow {
  return {
    storeId: 's1',
    luc: '1001',
    contrato: '20001',
    storeName: 'LOJA TESTE',
    meterNumber: 'M-1',
    active: true,
    consumption: 100,
    rawConsumption: 100,
    gasFactor: 1,
    isGasDistributed: false,
    cost: 500,
    originalCost: 500,
    excludedFromBill: false,
    hiddenFromTech: false,
    prevReading: 1000,
    prevConsumption: 80,
    prevCost: 400,
    prevReadingMonth: '2026-10',
    currentReading: 1100,
    constant: 1,
    adjustment: 1,
    adjustmentAdd: 0,
    fcm: 1,
    fluxoCost: 0,
    variation: 25,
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
    isAtypicalJump: false,
    hasSuspiciousAlert: false,
    hasBlockedAlert: false,
    hasWarningAlert: false,
    alertBadges: [],
    ...overrides
  } as BillTableRow;
}

function makeSnapshot(utilityType: UtilityType, month = '2026-11'): BillExportSnapshot {
  return {
    utilityType,
    month,
    unitPrice: 5,
    totalBill: 1000,
    totalConsumption: 200,
    totalDistributedCost: 500,
    totalStoreConsumption: 100,
    airConditioningConsumption: utilityType === 'luz' ? 40 : 0,
    airConditioningCost: utilityType === 'luz' ? 200 : 0,
    commonAreaConsumption: utilityType === 'luz' ? 60 : 100,
    commonAreaCost: utilityType === 'luz' ? 300 : 500,
    costItems: [
      { id: '1', name: 'Fatura Principal', value: 800 },
      { id: '2', name: 'Taxa Extra', value: 200 }
    ],
    consumptionInput: utilityType === 'luz'
      ? { bss1: 200, bss2: 0, bss3: 0, bss4: 0 }
      : 200,
    tableData: [
      makeRow({ storeId: 's1', luc: '1001', storeName: 'LOJA A', consumption: 100, prevConsumption: 80, cost: 500, prevCost: 400 })
    ]
  };
}

describe('InteractiveHtmlExportService', () => {
  const service = new InteractiveHtmlExportService();

  const bills: Record<string, BillData> = {
    '2026-10': {
      month: '2026-10',
      costItems: [{ id: '1', name: 'Fatura Principal', value: 750 }],
      consumptionInput: { bss1: 180, bss2: 0, bss3: 0, bss4: 0 },
      acInput: 30,
      readings: {},
      lastUpdated: '2026-10-31T00:00:00.000Z'
    }
  };

  it('gera HTML comparativo completo para Elétrica, Água e Gás', () => {
    for (const type of ['luz', 'agua', 'gas'] as const) {
      const html = service.buildComparisonHtml({
        snapshot: makeSnapshot(type, '2026-11'),
        bills
      });

      expect(html).toContain('<!DOCTYPE html>');
      expect(html).toContain('Novembro/2026');
      expect(html).toContain('Outubro/2026');
      expect(html).toContain('Fatura Principal');
      expect(html).toContain('LOJA A');
      expect(html).toContain(type === 'luz' ? 'kWh' : 'm³');
    }
  });

  it('escapa payloads HTML/script em nomes de loja e itens de custo (anti-XSS)', () => {
    const snap = makeSnapshot('agua', '2027-01');
    snap.costItems = [{ id: 'x', name: '</script><script>alert(1)</script>', value: 100 }];
    snap.tableData = [makeRow({ storeName: '<img src=x onerror=alert(2)>' })];

    const html = service.buildComparisonHtml({ snapshot: snap, bills: {} });
    expect(html).toContain('Janeiro/2027');
    expect(html).toContain('Dezembro/2026');
    expect(html).not.toContain('</script><script>alert(1)</script>');
    expect(html).toContain('\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e');
  });

  it('exibe ajuste de arredondamento da administração quando há resíduo e selo R$ 0,00 quando exato', () => {
    const exactSnap = makeSnapshot('luz', '2026-11');
    const exactHtml = service.buildComparisonHtml({ snapshot: exactSnap, bills });
    expect(exactHtml).toContain('Conciliação Exata');
    expect(exactHtml).toContain('R$ 0,00');
    expect(exactHtml).not.toContain('Ajuste de Arredondamento (Administração)');

    const residualSnap = makeSnapshot('luz', '2026-11');
    residualSnap.commonAreaCost = 299.98;
    const residualHtml = service.buildComparisonHtml({ snapshot: residualSnap, bills });
    expect(residualHtml).toContain('Ajuste de Arredondamento (Administração)');
    expect(residualHtml).toContain('R$ 0,02');
    expect(residualHtml).toContain('2 centavo(s)');
    expect(residualHtml).toContain('"diffCents":2');
  });
});
