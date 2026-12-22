import { describe, it, expect } from 'vitest';
import { ApportionmentEngineService } from './apportionment-engine.service';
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
});
