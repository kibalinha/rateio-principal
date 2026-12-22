import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { ApportionmentEngineService } from './apportionment-engine.service';
import { ReportExportService } from './report-export.service';
import {
  applySpreadsheetPasteToReadings,
  buildBillTableRows,
  computeClosingChecklist,
  computeGasDistributionStats,
  computePrevMonthAudit,
  filterAndSortBillRows,
  getPreviousMonthString,
  isHighVariation
} from './bill-table.helpers';
import {
  buildReadingsToSave,
  computeBillDistributionTotals,
  computeFieldReadingStats
} from './bill-calculator.helpers';
import { Store, StoreReading } from '../models';

describe('bill-table.helpers', () => {
  const engine = new ApportionmentEngineService();

  const stores: Store[] = [
    { id: 's1', luc: 'L-101', contrato: '101', name: 'Zara', active: true, usesLuz: true, usesAgua: true, usesGas: true, routeOrder: 1 },
    { id: 's2', luc: 'L-102', contrato: '102', name: 'Burger King', active: true, usesLuz: true, usesAgua: true, usesGas: true, routeOrder: 2 }
  ];

  it('calcula consumo com rollover em energia e zera custo de loja fora do SAP preservando originalCost', () => {
    const readings = new Map<string, StoreReading>([
      ['s1', { reading: 50, constant: 2, adjustment: 1, calculatedConsumption: 0, isRollover: true, anomalyConfirmed: true }],
      ['s2', { reading: 120, constant: 1, adjustment: 1, calculatedConsumption: 0, excludedFromBill: true }]
    ]);

    const prevReadings = new Map([
      ['s1', { reading: 9980, consumption: 100, cost: 100, month: '2026-10' }],
      ['s2', { reading: 100, consumption: 20, cost: 20, month: '2026-10' }]
    ]);

    const rows = buildBillTableRows({
      stores,
      utilityType: 'luz',
      unitPrice: 1.5,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });

    // Rollover de 9980 -> 50 = (10000 - 9980) + 50 = 70; * constant 2 = 140 kWh
    expect(rows[0].consumption).toBe(140);
    expect(rows[0].cost).toBeCloseTo(210, 6);

    // Fora do SAP: cost = 0, originalCost = 20 * 1.5 = 30
    expect(rows[1].consumption).toBe(20);
    expect(rows[1].cost).toBe(0);
    expect(rows[1].originalCost).toBeCloseTo(30, 6);
  });

  it('distribui 100% do volume de gás proporcionalmente entre lojas fechando exatamente com a fatura da concessionária', () => {
    const readings = new Map<string, StoreReading>([
      ['s1', { reading: 110, constant: 1, adjustment: 1.347, fcm: 1.0727, calculatedConsumption: 0 }],
      ['s2', { reading: 230, constant: 1, adjustment: 1.347, fcm: 1.0727, calculatedConsumption: 0 }]
    ]);

    const prevReadings = new Map([
      ['s1', { reading: 100, consumption: 10, month: '2026-10' }],
      ['s2', { reading: 200, consumption: 30, month: '2026-10' }]
    ]);

    const concessionariaM3 = 100;
    const totalBill = 1200;
    const unitPrice = engine.calculateUnitPrice(totalBill, concessionariaM3);

    const rows = buildBillTableRows({
      stores,
      utilityType: 'gas',
      unitPrice,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: concessionariaM3,
      gasAutoDistribute: true,
      apportionmentEngine: engine
    });

    const totalDistributedCons = rows.reduce((acc, r) => acc + r.consumption, 0);
    const totalDistributedCost = rows.reduce((acc, r) => acc + r.cost, 0);

    expect(totalDistributedCons).toBeCloseTo(concessionariaM3, 6);
    expect(totalDistributedCost).toBeCloseTo(totalBill, 6);

    const stats = computeGasDistributionStats({
      utilityType: 'gas',
      gasTotalReading: concessionariaM3,
      gasAutoDistribute: true,
      tableData: rows,
      totalBillAmount: totalBill,
      totalDistributedCost
    });
    expect(stats?.isBalanced).toBe(true);
  });

  it('applySpreadsheetPasteToReadings processa colagem multilinha pt-BR e ignora texto de linha única', () => {
    const base = new Map<string, StoreReading>();
    expect(
      applySpreadsheetPasteToReadings({
        clipboardText: '123,45',
        startStoreId: 's1',
        field: 'reading',
        tableData: [{ storeId: 's1' }, { storeId: 's2' }],
        currentReadings: base
      })
    ).toBeNull();

    const pasted = applySpreadsheetPasteToReadings({
      clipboardText: '1.250,50\tignored\r\n2.400,00\r\n',
      startStoreId: 's1',
      field: 'reading',
      tableData: [{ storeId: 's1' }, { storeId: 's2' }],
      currentReadings: base
    });

    expect(pasted?.get('s1')?.reading).toBe(1250.5);
    expect(pasted?.get('s2')?.reading).toBe(2400);
  });

  it('filterAndSortBillRows e computeClosingChecklist refletem filtros e reconciliação financeira', () => {
    const readings = new Map<string, StoreReading>([
      ['s1', { reading: 150, constant: 1, adjustment: 1, calculatedConsumption: 0 }],
      ['s2', { reading: 0, constant: 1, adjustment: 1, calculatedConsumption: 0 }]
    ]);

    const prevReadings = new Map([
      ['s1', { reading: 100, consumption: 50, cost: 50, month: '2026-10' }],
      ['s2', { reading: 200, consumption: 20, cost: 20, month: '2026-10' }]
    ]);

    const rows = buildBillTableRows({
      stores,
      utilityType: 'agua',
      unitPrice: 10,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });

    const pending = filterAndSortBillRows({
      rows,
      statusFilter: 'pending',
      searchQuery: '',
      sortBy: 'route',
      sortDirection: 'asc'
    });
    expect(pending.map(r => r.storeId)).toEqual(['s2']);

    const prevAudit = computePrevMonthAudit(rows);
    expect(prevAudit.pendingCount).toBe(1);

    const checklist = computeClosingChecklist({
      tableData: rows,
      prevAudit,
      totalBillAmount: 1000,
      totalDistributedCost: 500,
      airConditioningCost: 100,
      commonAreaCost: 400,
      gasTotalReading: 0,
      gasAutoDistribute: false,
      isLocked: false,
      lockedAt: null,
      lockedBy: null
    });

    expect(checklist.reconciliation.passed).toBe(true);
    expect(checklist.readings.pendingStores).toBe(1);
    expect(checklist.canFreeze).toBe(false);
  });

  it('getPreviousMonthString calcula o mês anterior corretamente sem desvio de fuso horário', () => {
    expect(getPreviousMonthString('2026-01')).toBe('2025-12');
    expect(getPreviousMonthString('2026-03')).toBe('2026-02');
    expect(getPreviousMonthString('2026-11')).toBe('2026-10');
  });

  it('usa readingDiff consistente com rollover/1ª leitura, reconhece rollover para 0000 e fecha centavos na Área Comum', () => {
    const unitPrice = engine.calculateUnitPrice(1000, 300); // 3.333333...
    const readings = new Map<string, StoreReading>([
      ['s1', { reading: 0, constant: 1, adjustment: 1, calculatedConsumption: 0, isRollover: true, anomalyConfirmed: true }],
      ['s2', { reading: 10100, constant: 1, adjustment: 1, calculatedConsumption: 0 }]
    ]);
    const prevReadings = new Map([
      ['s1', { reading: 9900, consumption: 90, month: '2026-10' }],
      ['s2', { reading: 10000, consumption: 90, month: '2026-10' }]
    ]);

    const rows = buildBillTableRows({
      stores,
      utilityType: 'agua',
      unitPrice,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });

    // s1: rollover 9900 -> 0000 = 100 m³
    expect(rows[0].isRead).toBe(true);
    expect(rows[0].readingDiff).toBe(100);
    expect(rows[0].cost).toBe(333.33);
    // s2: 10100 - 10000 = 100 m³
    expect(rows[1].readingDiff).toBe(100);
    expect(rows[1].cost).toBe(333.33);

    const totals = computeBillDistributionTotals(rows);
    expect(totals.distributedCost).toBe(666.66);

    const common = engine.calculateCommonArea(300, 1000, totals.distributedConsumption, totals.distributedCost, 0, 0, false);
    expect(common.cost).toBe(333.34);
    expect(Number((totals.distributedCost + common.cost).toFixed(2))).toBe(1000);
  });

  it('considera lojas com Consumo Virtual (mesmo com leitura 0) como concluídas no checklist, auditoria e filtros', () => {
    const readings = new Map<string, StoreReading>([
      ['s1', { reading: 0, constant: 1, adjustment: 1, virtual: 603, calculatedConsumption: 603 }],
      ['s2', { reading: 0, constant: 1, adjustment: 1, virtual: 0, calculatedConsumption: 0 }]
    ]);
    const prevReadings = new Map([
      ['s1', { reading: 100, consumption: 50, month: '2026-10' }],
      ['s2', { reading: 200, consumption: 30, month: '2026-10' }]
    ]);

    const rows = buildBillTableRows({
      stores,
      utilityType: 'luz',
      unitPrice: 1,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });

    expect(rows[0].consumption).toBe(603);
    expect(rows[1].consumption).toBe(0);

    const fieldStats = computeFieldReadingStats(rows);
    expect(fieldStats.read).toBe(2);
    expect(fieldStats.pending).toBe(0);

    const prevAudit = computePrevMonthAudit(rows);
    expect(prevAudit.pendingCount).toBe(0);
    expect(prevAudit.isAllDone).toBe(true);

    const pendingFiltered = filterAndSortBillRows({
      rows,
      statusFilter: 'pending',
      searchQuery: '',
      sortBy: 'route',
      sortDirection: 'asc'
    });
    expect(pendingFiltered).toHaveLength(0);

    const checklist = computeClosingChecklist({
      tableData: rows,
      prevAudit,
      totalBillAmount: 603,
      totalDistributedCost: 603,
      airConditioningCost: 0,
      commonAreaCost: 0,
      gasTotalReading: 0,
      gasAutoDistribute: false,
      isLocked: false,
      lockedAt: null,
      lockedBy: null
    });
    expect(checklist.readings.passed).toBe(true);
    expect(checklist.canFreeze).toBe(true);
  });

  it('trata virtual string vazia de forma consistente no cálculo de gás proporcional', () => {
    const readings = new Map<string, StoreReading>([
      ['s1', { reading: 110, constant: 1, adjustment: 1.347, fcm: 1.0727, virtual: '' as any, calculatedConsumption: 0 }],
      ['s2', { reading: 210, constant: 1, adjustment: 1.347, fcm: 1.0727, calculatedConsumption: 0 }]
    ]);
    const prevReadings = new Map([
      ['s1', { reading: 100, consumption: 10, month: '2026-10' }],
      ['s2', { reading: 200, consumption: 10, month: '2026-10' }]
    ]);

    const rows = buildBillTableRows({
      stores,
      utilityType: 'gas',
      unitPrice: 10,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 100,
      gasAutoDistribute: true,
      apportionmentEngine: engine
    });

    expect(rows[0].virtual).toBeUndefined();
    expect(rows[0].consumption).toBeCloseTo(50, 4);
    expect(rows[1].consumption).toBeCloseTo(50, 4);
  });

  it('herda a constante do medidor do mês anterior em meses novos e preserva ao salvar', () => {
    // Mês novo (ex.: 2027-01) sem leituras salvas ainda para s1 e s2
    const readings = new Map<string, StoreReading>();
    const prevReadings = new Map([
      ['s1', { reading: 1000, consumption: 600, cost: 500, month: '2026-12', constant: 60 }],
      ['s2', { reading: 500, consumption: 1000, cost: 800, month: '2026-12', constant: 1000 }]
    ]);

    const rows = buildBillTableRows({
      stores,
      utilityType: 'luz',
      unitPrice: 1,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });

    expect(rows[0].constant).toBe(60);
    expect(rows[1].constant).toBe(1000);

    // Ao salvar a fatura do novo mês, as constantes herdadas ficam gravadas
    const saved = buildReadingsToSave({
      readingsMap: readings,
      tableData: rows,
      existingStoreIds: new Set(['s1', 's2'])
    });
    expect(saved['s1'].constant).toBe(60);
    expect(saved['s2'].constant).toBe(1000);

    // Se o usuário sobrescrever explicitamente no mês atual (ex.: troca de medidor), prevalece o novo valor
    const overridden = new Map<string, StoreReading>([
      ['s1', { reading: 1010, constant: 40, adjustment: 1, calculatedConsumption: 0 }]
    ]);
    const rowsOverridden = buildBillTableRows({
      stores,
      utilityType: 'luz',
      unitPrice: 1,
      readingsMap: overridden,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });
    expect(rowsOverridden[0].constant).toBe(40);
    expect(rowsOverridden[0].consumption).toBe(400); // (1010 - 1000) * 40
    expect(rowsOverridden[1].constant).toBe(1000);
  });

  it('filtra apenas variações acima de +30% ou abaixo de -30% no filtro high_variation', () => {
    expect(isHighVariation(30)).toBe(false);
    expect(isHighVariation(-30)).toBe(false);
    expect(isHighVariation(0)).toBe(false);
    expect(isHighVariation(30.1)).toBe(true);
    expect(isHighVariation(-30.1)).toBe(true);
    expect(isHighVariation(120)).toBe(true);
    expect(isHighVariation(-80)).toBe(true);

    const rows = buildBillTableRows({
      stores: [
        ...stores,
        { id: 's3', luc: 'L-103', contrato: '103', name: 'Nike', active: true, usesLuz: true, usesAgua: true, usesGas: true, routeOrder: 3 },
        { id: 's4', luc: 'L-104', contrato: '104', name: 'Adidas', active: true, usesLuz: true, usesAgua: true, usesGas: true, routeOrder: 4 }
      ],
      utilityType: 'luz',
      unitPrice: 1,
      readingsMap: new Map<string, StoreReading>([
        ['s1', { reading: 230, constant: 1, adjustment: 1, calculatedConsumption: 0 }], // +30% (excluído)
        ['s2', { reading: 250, constant: 1, adjustment: 1, calculatedConsumption: 0 }], // +50% (incluído)
        ['s3', { reading: 170, constant: 1, adjustment: 1, calculatedConsumption: 0 }], // -30% (excluído)
        ['s4', { reading: 150, constant: 1, adjustment: 1, calculatedConsumption: 0 }]  // -50% (incluído)
      ]),
      prevReadings: new Map([
        ['s1', { reading: 100, consumption: 100, month: '2026-10' }],
        ['s2', { reading: 100, consumption: 100, month: '2026-10' }],
        ['s3', { reading: 100, consumption: 100, month: '2026-10' }],
        ['s4', { reading: 100, consumption: 100, month: '2026-10' }]
      ]),
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });

    const filtered = filterAndSortBillRows({
      rows,
      statusFilter: 'high_variation',
      searchQuery: '',
      sortBy: 'route',
      sortDirection: 'asc'
    });

    expect(filtered.map(r => r.storeId)).toEqual(['s2', 's4']);
  });

  it('preenche decimalTypoSuggestion para leitura 10x maior e retorna null quando confirmada ou normal', () => {
    const prevReadings = new Map([
      ['s1', { reading: 1500, consumption: 10, month: '2026-10' }],
      ['s2', { reading: 1500, consumption: 10, month: '2026-10' }]
    ]);

    const typoReadings = new Map<string, StoreReading>([
      ['s1', { reading: 15100, constant: 1, adjustment: 1, calculatedConsumption: 0 }], // 10x maior (1510 -> 15100)
      ['s2', { reading: 15100, constant: 1, adjustment: 1, calculatedConsumption: 0, anomalyConfirmed: true }]
    ]);

    const rows = buildBillTableRows({
      stores,
      utilityType: 'agua',
      unitPrice: 10,
      readingsMap: typoReadings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });

    expect(rows[0].decimalTypoSuggestion).toEqual(
      expect.objectContaining({
        factor: 'divide_10',
        suggestedReading: 1510,
        suggestedConsumption: 10
      })
    );
    expect(rows[1].decimalTypoSuggestion).toBeNull();

    // Normal reading -> null; virtual override -> null; rollover -> null
    const normalReadings = new Map<string, StoreReading>([
      ['s1', { reading: 1512, constant: 1, adjustment: 1, calculatedConsumption: 0 }],
      ['s2', { reading: 15100, constant: 1, adjustment: 1, virtual: 10, calculatedConsumption: 10 }]
    ]);

    const normalRows = buildBillTableRows({
      stores,
      utilityType: 'agua',
      unitPrice: 10,
      readingsMap: normalReadings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });

    expect(normalRows[0].decimalTypoSuggestion).toBeNull();
    expect(normalRows[1].decimalTypoSuggestion).toBeNull();
  });

  it('preenche diffAmount, diffCents, needsAdjustmentLine e suggestedAdminAdjustment na reconciliação do checklist', () => {
    const readings = new Map<string, StoreReading>([
      ['s1', { reading: 110, constant: 1, adjustment: 1, calculatedConsumption: 0 }],
      ['s2', { reading: 210, constant: 1, adjustment: 1, calculatedConsumption: 0 }]
    ]);
    const prevReadings = new Map([
      ['s1', { reading: 100, consumption: 10, cost: 100, month: '2026-10' }],
      ['s2', { reading: 200, consumption: 10, cost: 100, month: '2026-10' }]
    ]);
    const rows = buildBillTableRows({
      stores,
      utilityType: 'agua',
      unitPrice: 33.333,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });
    const prevAudit = computePrevMonthAudit(rows);

    const withResidual = computeClosingChecklist({
      tableData: rows,
      prevAudit,
      totalBillAmount: 1000,
      totalDistributedCost: 333.33,
      airConditioningCost: 333.33,
      commonAreaCost: 333.32,
      gasTotalReading: 0,
      gasAutoDistribute: false,
      isLocked: false,
      lockedAt: null,
      lockedBy: null
    });

    expect(withResidual.reconciliation.diffAmount).toBe(0.02);
    expect(withResidual.reconciliation.diffCents).toBe(2);
    expect(withResidual.reconciliation.needsAdjustmentLine).toBe(true);
    expect(withResidual.reconciliation.suggestedAdminAdjustment).toBe(0.02);
    expect(withResidual.reconciliation.passed).toBe(true);

    const exact = computeClosingChecklist({
      tableData: rows,
      prevAudit,
      totalBillAmount: 1000,
      totalDistributedCost: 333.33,
      airConditioningCost: 333.33,
      commonAreaCost: 333.34,
      gasTotalReading: 0,
      gasAutoDistribute: false,
      isLocked: false,
      lockedAt: null,
      lockedBy: null
    });

    expect(exact.reconciliation.diffAmount).toBe(0);
    expect(exact.reconciliation.diffCents).toBe(0);
    expect(exact.reconciliation.needsAdjustmentLine).toBe(false);
    expect(exact.reconciliation.suggestedAdminAdjustment).toBe(0);
  });

  it('bloqueia canFreeze quando requireEvidenceForHighVariation é true e há loja com alta variação sem foto nem justificativa', () => {
    const readings = new Map<string, StoreReading>([
      // s1: 100 -> 150 (+50%), sem foto e sem justificativa (costDiff = 50)
      ['s1', { reading: 250, constant: 1, adjustment: 1, calculatedConsumption: 0 }],
      // s2: 100 -> 110 (+10%), variação normal
      ['s2', { reading: 210, constant: 1, adjustment: 1, calculatedConsumption: 0 }]
    ]);
    const prevReadings = new Map([
      ['s1', { reading: 100, consumption: 100, cost: 100, month: '2026-10' }],
      ['s2', { reading: 100, consumption: 100, cost: 100, month: '2026-10' }]
    ]);

    const rowsWithoutEvidence = buildBillTableRows({
      stores,
      utilityType: 'luz',
      unitPrice: 1,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });
    const prevAudit = computePrevMonthAudit(rowsWithoutEvidence);

    // Opcional (false): evidence.passed = true e canFreeze = true, mas missingCount ainda é visível
    const optionalCheck = computeClosingChecklist({
      tableData: rowsWithoutEvidence,
      prevAudit,
      totalBillAmount: 260,
      totalDistributedCost: 260,
      airConditioningCost: 0,
      commonAreaCost: 0,
      gasTotalReading: 0,
      gasAutoDistribute: false,
      isLocked: false,
      lockedAt: null,
      lockedBy: null,
      requireEvidenceForHighVariation: false
    });
    expect(optionalCheck.evidence.required).toBe(false);
    expect(optionalCheck.evidence.missingCount).toBe(1);
    expect(optionalCheck.evidence.missingList[0]).toEqual({
      id: 's1',
      luc: 'L-101',
      name: 'Zara',
      variation: 50,
      costDiff: 50
    });
    expect(optionalCheck.evidence.passed).toBe(true);
    expect(optionalCheck.canFreeze).toBe(true);

    // Obrigatório (true): bloqueia canFreeze e allPassed
    const requiredCheck = computeClosingChecklist({
      tableData: rowsWithoutEvidence,
      prevAudit,
      totalBillAmount: 260,
      totalDistributedCost: 260,
      airConditioningCost: 0,
      commonAreaCost: 0,
      gasTotalReading: 0,
      gasAutoDistribute: false,
      isLocked: true,
      lockedAt: '2026-11-10T10:00:00.000Z',
      lockedBy: 'auditor',
      requireEvidenceForHighVariation: true
    });
    expect(requiredCheck.evidence.required).toBe(true);
    expect(requiredCheck.evidence.missingCount).toBe(1);
    expect(requiredCheck.evidence.passed).toBe(false);
    expect(requiredCheck.canFreeze).toBe(false);
    expect(requiredCheck.allPassed).toBe(false);

    // Com piso de impacto financeiro acima do delta (R$ 50 < R$ 100), não exige evidência
    const minImpactCheck = computeClosingChecklist({
      tableData: rowsWithoutEvidence,
      prevAudit,
      totalBillAmount: 260,
      totalDistributedCost: 260,
      airConditioningCost: 0,
      commonAreaCost: 0,
      gasTotalReading: 0,
      gasAutoDistribute: false,
      isLocked: false,
      lockedAt: null,
      lockedBy: null,
      highVariationThresholdPct: 30,
      highVariationMinCostImpact: 100,
      requireEvidenceForHighVariation: true
    });
    expect(minImpactCheck.evidence.missingCount).toBe(0);
    expect(minImpactCheck.evidence.passed).toBe(true);
    expect(minImpactCheck.canFreeze).toBe(true);

    // Com foto anexada -> libera canFreeze
    const rowsWithPhoto = buildBillTableRows({
      stores,
      utilityType: 'luz',
      unitPrice: 1,
      readingsMap: readings,
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {
        s1: {
          id: 'luz_2026-11_s1',
          type: 'luz',
          month: '2026-11',
          storeId: 's1',
          storeName: 'Zara',
          luc: 'L-101',
          readingValue: 250,
          photoDataUrl: 'data:image/jpeg;base64,OK',
          capturedAt: '2026-11-10T10:00:00.000Z'
        }
      },
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });
    const photoCheck = computeClosingChecklist({
      tableData: rowsWithPhoto,
      prevAudit: computePrevMonthAudit(rowsWithPhoto),
      totalBillAmount: 260,
      totalDistributedCost: 260,
      airConditioningCost: 0,
      commonAreaCost: 0,
      gasTotalReading: 0,
      gasAutoDistribute: false,
      isLocked: false,
      lockedAt: null,
      lockedBy: null,
      requireEvidenceForHighVariation: true
    });
    expect(photoCheck.evidence.missingCount).toBe(0);
    expect(photoCheck.evidence.passed).toBe(true);
    expect(photoCheck.canFreeze).toBe(true);

    // Com justificativa (sem foto) -> libera canFreeze
    const rowsWithJustify = buildBillTableRows({
      stores,
      utilityType: 'luz',
      unitPrice: 1,
      readingsMap: new Map<string, StoreReading>([
        ['s1', { reading: 250, constant: 1, adjustment: 1, calculatedConsumption: 0, isJustified: true, note: 'Aumento sazonal' }],
        ['s2', { reading: 210, constant: 1, adjustment: 1, calculatedConsumption: 0 }]
      ]),
      prevReadings,
      historicalStats: new Map(),
      zeroLearningMap: new Map(),
      meterPhotos: {},
      gasTotalReading: 0,
      gasAutoDistribute: false,
      apportionmentEngine: engine
    });
    const justifyCheck = computeClosingChecklist({
      tableData: rowsWithJustify,
      prevAudit: computePrevMonthAudit(rowsWithJustify),
      totalBillAmount: 260,
      totalDistributedCost: 260,
      airConditioningCost: 0,
      commonAreaCost: 0,
      gasTotalReading: 0,
      gasAutoDistribute: false,
      isLocked: false,
      lockedAt: null,
      lockedBy: null,
      requireEvidenceForHighVariation: true
    });
    expect(justifyCheck.evidence.missingCount).toBe(0);
    expect(justifyCheck.evidence.passed).toBe(true);
    expect(justifyCheck.canFreeze).toBe(true);
  });

  it('adiciona linha de Ajuste de Arredondamento (Administração) no resumo Excel apenas quando há resíduo de centavos', () => {
    const exportService = new ReportExportService();
    const baseOptions = {
      utilityType: 'agua' as const,
      utilityLabel: 'Agua',
      unit: 'm³',
      month: '2026-11',
      unitPrice: 10,
      totalBill: 1000,
      totalConsumption: 100,
      totalDistributedCost: 333.33,
      totalStoreConsumption: 33.333,
      airConditioningConsumption: 33.333,
      airConditioningCost: 333.33,
      commonAreaConsumption: 33.334,
      commonAreaCost: 333.32,
      costItems: [{ id: 'w1', name: 'Valor conta', value: 1000 }],
      consumptionInput: { total: 100 },
      tableData: []
    };

    const wbWithResidual = exportService.buildCalculatorWorkbook(baseOptions);
    const summaryWithResidual = XLSX.utils.sheet_to_json<Record<string, any>>(wbWithResidual.Sheets['Resumo Concessionária']);
    const adjustmentRow = summaryWithResidual.find(r => r['Parâmetro da Fatura'] === 'Ajuste de Arredondamento (Administração)');
    expect(adjustmentRow).toBeDefined();
    expect(adjustmentRow?.['Valor']).toBe(0.02);

    const wbExact = exportService.buildCalculatorWorkbook({
      ...baseOptions,
      commonAreaCost: 333.34
    });
    const summaryExact = XLSX.utils.sheet_to_json<Record<string, any>>(wbExact.Sheets['Resumo Concessionária']);
    const exactAdjustmentRow = summaryExact.find(r => r['Parâmetro da Fatura'] === 'Ajuste de Arredondamento (Administração)');
    expect(exactAdjustmentRow).toBeUndefined();
  });
});
