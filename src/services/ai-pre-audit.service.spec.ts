import { describe, it, expect } from 'vitest';
import { BillTableRow } from '../components/bill-subcomponents.types';
import {
  buildLocalPreAuditFallback,
  parseAiPreAuditJson
} from './ai-pre-audit.service';
import {
  filterAndSortBillRows,
  isBillRowHighVariation,
  isBillRowUnjustified,
  isHighVariation
} from './bill-table.helpers';

function makeRow(overrides: Partial<BillTableRow> & { storeId: string }): BillTableRow {
  return {
    luc: 'L-100',
    contrato: '100',
    storeName: 'Loja Teste',
    meterNumber: 'M-1',
    active: true,
    consumption: 150,
    rawConsumption: 150,
    gasFactor: 1,
    isGasDistributed: false,
    cost: 150,
    originalCost: 150,
    excludedFromBill: false,
    hiddenFromTech: false,
    prevReading: 100,
    prevConsumption: 100,
    prevCost: 100,
    prevReadingMonth: '2026-10',
    currentReading: 250,
    constant: 1,
    adjustment: 1,
    adjustmentAdd: 0,
    fcm: 1,
    fluxoCost: 0,
    variation: 50,
    note: '',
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
    alertSeverity: 'none',
    validationAlert: {
      hasAlert: false,
      type: 'none',
      severity: 'none',
      title: '',
      message: '',
      badgeLabel: '',
      avgConsumption: 0,
      prevConsumption: 100,
      currentConsumption: 150
    } as any,
    readingDiff: 150,
    ...overrides
  };
}

describe('isHighVariation & combined filter', () => {
  it('respeita limite percentual e piso mínimo em R$', () => {
    expect(isHighVariation(30)).toBe(false);
    expect(isHighVariation(-30)).toBe(false);
    expect(isHighVariation(30.1)).toBe(true);
    expect(isHighVariation(-30.1)).toBe(true);

    // Piso em R$: |cost - prevCost| = 40 < 50 -> falso
    expect(isHighVariation(50, { minCostImpact: 50, cost: 140, prevCost: 100 })).toBe(false);
    // |cost - prevCost| = 50 >= 50 -> verdadeiro
    expect(isHighVariation(50, { minCostImpact: 50, cost: 150, prevCost: 100 })).toBe(true);
    // Limite customizado de 20%
    expect(isHighVariation(25, { thresholdPct: 20 })).toBe(true);
    expect(isHighVariation(15, { thresholdPct: 20 })).toBe(false);
  });

  it('combina piso em R$ e filtro Sem justificativa', () => {
    const rows: BillTableRow[] = [
      makeRow({ storeId: 's1', variation: 50, cost: 130, prevCost: 100, note: '' }), // Δ R$ 30
      makeRow({ storeId: 's2', variation: 80, cost: 260, prevCost: 100, note: '' }), // Δ R$ 160, sem justificativa
      makeRow({ storeId: 's3', variation: -60, cost: 40, prevCost: 180, note: 'Reforma agendada' }), // Δ R$ 140, com nota
      makeRow({ storeId: 's4', variation: 10, cost: 200, prevCost: 100, note: '' }) // <= 30%
    ];

    expect(isBillRowHighVariation(rows[0], { minCostImpact: 50 })).toBe(false);
    expect(isBillRowHighVariation(rows[1], { minCostImpact: 50 })).toBe(true);
    expect(isBillRowUnjustified(rows[2])).toBe(false);

    const filtered = filterAndSortBillRows({
      rows,
      statusFilter: 'high_variation',
      searchQuery: '',
      sortBy: 'luc',
      sortDirection: 'asc',
      highVariationThresholdPct: 30,
      highVariationMinCostImpact: 50,
      highVariationOnlyUnjustified: true
    });

    expect(filtered.map(r => r.storeId)).toEqual(['s2']);
  });
});

describe('AiPreAuditService helpers', () => {
  it('classifica lojas corretamente no fallback local e prioriza risco alto', () => {
    const rows: BillTableRow[] = [
      makeRow({ storeId: 'justified', luc: 'L-1', variation: 90, cost: 300, prevCost: 100, isJustified: true }),
      makeRow({ storeId: 'typo', luc: 'L-2', variation: 650, cost: 750, prevCost: 100, isHugeTypoJump: true, hasPhoto: false }),
      makeRow({ storeId: 'drop', luc: 'L-3', variation: -75, cost: 50, prevCost: 200, hasPhoto: true })
    ];

    const result = buildLocalPreAuditFallback({
      utilityType: 'agua',
      month: '2026-11',
      thresholdPct: 30,
      minCostImpact: 0,
      rows
    });

    expect(result.source).toBe('local_fallback');
    expect(result.items[0].storeId).toBe('typo');
    expect(result.items[0].category).toBe('typo');
    expect(result.items[0].priority).toBe('high');
    expect(result.items.find(i => i.storeId === 'justified')?.category).toBe('justified');
    expect(result.items.find(i => i.storeId === 'drop')?.category).toBe('drop_or_rollover');
  });

  it('faz parse seguro de JSON da IA mesmo dentro de bloco markdown e completa lojas faltantes', () => {
    const rows: BillTableRow[] = [
      makeRow({ storeId: 's1', luc: 'L-1', variation: 65, cost: 265, prevCost: 100 }),
      makeRow({ storeId: 's2', luc: 'L-2', variation: -55, cost: 45, prevCost: 100 })
    ];

    const raw = '```json\n{"summary":"2 lojas críticas","items":[{"storeId":"s1","category":"leak_or_surge","priority":"high","diagnosis":"Possível vazamento","suggestedAction":"Inspecionar registro"}]}\n```';
    const parsed = parseAiPreAuditJson(raw, {
      utilityType: 'agua',
      month: '2026-11',
      thresholdPct: 30,
      minCostImpact: 0,
      rows
    });

    expect(parsed).not.toBeNull();
    expect(parsed!.source).toBe('ai');
    expect(parsed!.summary).toBe('2 lojas críticas');
    expect(parsed!.items).toHaveLength(2);
    expect(parsed!.items[0].storeId).toBe('s1');
    expect(parsed!.items[0].category).toBe('leak_or_surge');
    expect(parsed!.items[1].storeId).toBe('s2');
  });
});
