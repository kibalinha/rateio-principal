import { describe, it, expect } from 'vitest';
import {
  calculateCompositeMeterConsumption,
  calculateMovingAverage,
  calculateYoYVariationPct,
  computeReconciliationBalance
} from './apportionment-engine.service';
import { AuditLogService } from './audit-log.service';
import { VariationConfigService } from './variation-config.service';
import { detectDecimalTypoSuggestion } from './bill-audit.helpers';
import { buildExecutiveClosingSummary } from './closing-summary.helpers';
import {
  buildCompactPreAuditPayloadRows,
  buildJustificationDraft
} from './ai-pre-audit.service';
import { checkRateLimit } from '../../api/ai.js';
import { BillTableRow } from '../components/bill-subcomponents.types';

function makeRow(overrides: Partial<BillTableRow> & { storeId: string }): BillTableRow {
  return {
    luc: 'L-201',
    contrato: 'C-201',
    storeName: 'Loja Exemplo SA',
    meterNumber: 'M-201',
    active: true,
    consumption: 150,
    rawConsumption: 150,
    gasFactor: 1,
    isGasDistributed: false,
    cost: 300,
    originalCost: 300,
    excludedFromBill: false,
    hiddenFromTech: false,
    prevReading: 1000,
    prevConsumption: 100,
    prevCost: 200,
    prevReadingMonth: '2026-10',
    currentReading: 1150,
    constant: 1,
    adjustment: 1,
    adjustmentAdd: 0,
    fcm: 1,
    fluxoCost: 0,
    variation: 50,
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
    anomalyConfirmed: false,
    isRollover: false,
    alertSeverity: 'none',
    validationAlert: { hasAlert: false } as any,
    readingDiff: 150,
    ...overrides
  };
}

describe('Excellence audit upgrades', () => {
  it('computes reconciliation balance and residual cents accurately', () => {
    const exact = computeReconciliationBalance({
      totalBill: 1000,
      tenantsCost: 700,
      acCost: 100,
      commonAreaCost: 200
    });
    expect(exact.isBalanced).toBe(true);
    expect(exact.diffCents).toBe(0);
    expect(exact.needsAdjustmentLine).toBe(false);

    const cents = computeReconciliationBalance({
      totalBill: 1000.03,
      tenantsCost: 700,
      acCost: 100,
      commonAreaCost: 200
    });
    expect(cents.isBalanced).toBe(true);
    expect(cents.diffCents).toBe(3);
    expect(cents.needsAdjustmentLine).toBe(true);
    expect(cents.suggestedAdminAdjustment).toBe(0.03);
  });

  it('calculates composite consumption for mid-month meter swap', () => {
    const result = calculateCompositeMeterConsumption({
      prevReading: 1000,
      oldMeterFinalReading: 1040,
      newMeterInitialReading: 10,
      newMeterCurrentReading: 70,
      oldConstant: 2,
      newConstant: 1
    });
    expect(result.oldSegmentConsumption).toBe(80);
    expect(result.newSegmentConsumption).toBe(60);
    expect(result.totalConsumption).toBe(140);
  });

  it('counts new meter consumption when installed at zero (newMeterInitialReading: 0)', () => {
    const result = calculateCompositeMeterConsumption({
      prevReading: 1000,
      oldMeterFinalReading: 1040,
      newMeterInitialReading: 0,
      newMeterCurrentReading: 55,
      oldConstant: 2,
      newConstant: 1.5
    });
    expect(result.oldSegmentDiff).toBe(40);
    expect(result.newSegmentDiff).toBe(55);
    expect(result.oldSegmentConsumption).toBe(80);
    expect(result.newSegmentConsumption).toBe(82.5);
    expect(result.totalConsumption).toBe(162.5);
  });

  it('calculates moving average and YoY variation', () => {
    expect(calculateMovingAverage([100, 120, 140, 160], 3)).toBe(140);
    expect(calculateMovingAverage([], 3)).toBeNull();
    expect(calculateYoYVariationPct(150, 100)).toBe(50);
    expect(calculateYoYVariationPct(150, 0)).toBeNull();
  });

  it('detects 10x extra digit and missing digit typo suggestions', () => {
    const extraDigit = detectDecimalTypoSuggestion({
      currentReading: 11000,
      prevReading: 1000,
      avgConsumption: 100
    });
    expect(extraDigit?.factor).toBe('divide_10');
    expect(extraDigit?.suggestedReading).toBe(1100);

    const missingDigit = detectDecimalTypoSuggestion({
      currentReading: 110,
      prevReading: 1000,
      avgConsumption: 100
    });
    expect(missingDigit?.factor).toBe('multiply_10');
    expect(missingDigit?.suggestedReading).toBe(1100);

    expect(detectDecimalTypoSuggestion({
      currentReading: 1110,
      prevReading: 1000,
      avgConsumption: 100
    })).toBeNull();
  });

  it('records immutable audit log entries and filters by month/store', () => {
    const service = new AuditLogService();
    const entry = service.record({
      actor: 'ana@shopping.com',
      action: 'reading_change',
      utilityType: 'agua',
      month: '2026-11',
      storeId: 's-9',
      luc: 'L-9',
      field: 'reading',
      previousValue: 100,
      newValue: 150
    });
    expect(Object.isFrozen(entry)).toBe(true);
    expect(service.getByMonth('agua', '2026-11').some(e => e.id === entry.id)).toBe(true);
    expect(service.getByStore('s-9').some(e => e.id === entry.id)).toBe(true);
  });

  it('persists and clamps per-utility variation thresholds', () => {
    const cfg = new VariationConfigService();
    expect(cfg.setThreshold('agua', 25)).toBe(25);
    expect(cfg.getThreshold('agua')).toBe(25);
    expect(cfg.setThreshold('gas', 999)).toBe(200);
    expect(cfg.setThreshold('luz', 1)).toBe(5);
  });

  it('minimizes commercial data sent to external AI and builds justification drafts', () => {
    const row = makeRow({ storeId: 's-1', luc: 'L-201', storeName: 'Loja Confidencial LTDA' });
    const compact = buildCompactPreAuditPayloadRows([row]);
    expect(compact[0]).not.toHaveProperty('storeName');
    expect(compact[0].luc).toBe('L-201');

    const draft = buildJustificationDraft(row, 'agua', '2026-11');
    expect(draft).toContain('L-201');
    expect(draft).toContain('+50.0%');
    expect(draft).toContain('sem foto registrada');
  });

  it('builds executive closing summary with reconciliation and top deviations', () => {
    const summary = buildExecutiveClosingSummary({
      utilityType: 'luz',
      month: '2026-11',
      thresholdPct: 30,
      minCostImpact: 0,
      totalBillAmount: 1000.02,
      totalDistributedCost: 700,
      airConditioningCost: 100,
      commonAreaCost: 200,
      rows: [makeRow({ storeId: 's-1' })]
    });
    expect(summary).toContain('RESUMO DE FECHAMENTO');
    expect(summary).toContain('L-201');
    expect(summary).toContain('Sem foto: 1');
  });

  it('enforces sliding-window rate limit in api/ai.js', () => {
    const client = `test-client-${Date.now()}`;
    expect(checkRateLimit(client, 2, 1000).allowed).toBe(true);
    expect(checkRateLimit(client, 2, 2000).allowed).toBe(true);
    const blocked = checkRateLimit(client, 2, 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    // After 60s window expires, allowed again
    expect(checkRateLimit(client, 2, 65000).allowed).toBe(true);
  });
});
