import { describe, it, expect } from 'vitest';
import {
  buildStoreAlertsMap,
  buildStoreChartData,
  buildStoreDiagnostic,
  calculateStoreReportMetrics,
  computeAvailablePeriods,
  doesStoreUseUtility,
  extractReadingConsumption,
  filterReportStores,
  formatMonthLabel,
  getShortMonthName,
  getUtilityColorBg,
  getUtilityColorText,
  getUtilityLabel,
  getUtilityUnit,
  resolveStoreReadingForMonth
} from './store-report.helpers';
import { BillData, MeterPhotoRecord, Store, StoreReading } from '../models';

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    id: 'store-1',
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

function makeReading(overrides: Partial<StoreReading> = {}): StoreReading {
  return {
    reading: 100,
    constant: 1,
    adjustment: 1,
    calculatedConsumption: 100,
    ...overrides
  };
}

function makeBill(overrides: Partial<BillData> = {}): BillData {
  return {
    costItems: [{ id: 'c1', description: 'Fatura', value: 1000 }],
    consumptionInput: 1000,
    acInput: 0,
    readings: {},
    lastUpdated: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

describe('store-report.helpers', () => {
  describe('formatting and utility helpers', () => {
    it('formats short and full month labels in pt-BR', () => {
      expect(getShortMonthName('2026-01')).toBe('Jan');
      expect(getShortMonthName('2026-12')).toBe('Dez');
      expect(getShortMonthName('invalid')).toBe('invalid');

      expect(formatMonthLabel('2026-03')).toBe('Mar / 2026');
      expect(formatMonthLabel('invalid')).toBe('invalid');
    });

    it('returns utility labels, units, and colors', () => {
      expect(getUtilityLabel('luz')).toBe('Energia/Luz');
      expect(getUtilityLabel('agua')).toBe('Água');
      expect(getUtilityLabel('gas')).toBe('Gás');

      expect(getUtilityUnit('luz')).toBe('kWh');
      expect(getUtilityUnit('agua')).toBe('m³');
      expect(getUtilityUnit('gas')).toBe('m³');

      expect(getUtilityColorBg('luz')).toBe('bg-amber-500');
      expect(getUtilityColorBg('agua')).toBe('bg-blue-500');
      expect(getUtilityColorBg('gas')).toBe('bg-red-500');

      expect(getUtilityColorText('luz')).toBe('text-amber-600');
      expect(getUtilityColorText('agua')).toBe('text-blue-600');
      expect(getUtilityColorText('gas')).toBe('text-red-600');
    });

    it('checks whether store uses selected utility', () => {
      const store = makeStore({ usesLuz: true, usesAgua: false, usesGas: true });
      expect(doesStoreUseUtility(null, 'luz')).toBe(false);
      expect(doesStoreUseUtility(store, 'luz')).toBe(true);
      expect(doesStoreUseUtility(store, 'agua')).toBe(false);
      expect(doesStoreUseUtility(store, 'gas')).toBe(true);
    });
  });

  describe('computeAvailablePeriods', () => {
    it('derives periods strictly from monthlyLists when present for utility', () => {
      const allData: Record<string, BillData> = {
        'luz_2026-01': makeBill(),
        'luz_2026-02': makeBill(),
        'agua_2026-05': makeBill()
      };
      const monthlyLists: Record<string, string[]> = {
        'luz_2026-02': ['store-1'],
        'luz_2026-03': [],
        'agua_2026-05': ['store-1']
      };

      expect(computeAvailablePeriods(allData, monthlyLists, 'luz')).toEqual(['2026-02']);
      expect(computeAvailablePeriods(allData, monthlyLists, 'agua')).toEqual(['2026-05']);
    });

    it('falls back to allData keys when no monthlyLists exist for utility and to current month if empty', () => {
      const allData: Record<string, BillData> = {
        'gas_2026-04': makeBill(),
        'gas_2026-02': makeBill()
      };
      expect(computeAvailablePeriods(allData, {}, 'gas')).toEqual(['2026-02', '2026-04']);

      const fixedNow = new Date(2026, 10, 15); // Nov 2026
      expect(computeAvailablePeriods({}, {}, 'gas', fixedNow)).toEqual(['2026-11']);
    });
  });

  describe('resolveStoreReadingForMonth & extractReadingConsumption', () => {
    it('enforces monthly list membership when monthlyLists exist for utility', () => {
      const s1 = makeStore({ id: 's1' });
      const s2 = makeStore({ id: 's2', luc: '102', contrato: 'C-102', name: 'Beta' });
      const allData = {
        'agua_2026-10': makeBill({
          readings: { s1: makeReading({ calculatedConsumption: 25 }), s2: makeReading({ calculatedConsumption: 40 }) }
        })
      };
      const monthlyLists = { 'agua_2026-10': ['s1'] };

      expect(extractReadingConsumption(
        resolveStoreReadingForMonth('agua', '2026-10', s1, allData, monthlyLists, true, [s1, s2])
      )).toBe(25);

      expect(
        resolveStoreReadingForMonth('agua', '2026-10', s2, allData, monthlyLists, true, [s1, s2])
      ).toBeUndefined();
    });

    it('matches legacy store IDs by LUC + contrato when no monthlyLists exist', () => {
      const legacyStore = makeStore({ id: 'old-uuid', luc: '0101', contrato: '9988', name: 'Alpha' });
      const newStore = makeStore({ id: 'new-uuid', luc: '101', contrato: '9988', name: 'Alpha' });
      const allData = {
        'luz_2026-01': makeBill({
          readings: { 'old-uuid': makeReading({ calculatedConsumption: 120 }) }
        })
      };

      const resolved = resolveStoreReadingForMonth('luz', '2026-01', newStore, allData, {}, false, [legacyStore, newStore]);
      expect(extractReadingConsumption(resolved)).toBe(120);
    });

    it('filters out empty readings with no recorded activity', () => {
      const s1 = makeStore({ id: 's1' });
      const allData = {
        'luz_2026-01': makeBill({
          readings: { s1: makeReading({ reading: 0, calculatedConsumption: 0, cost: 0 }) }
        })
      };

      expect(resolveStoreReadingForMonth('luz', '2026-01', s1, allData, {}, false, [s1])).toBeUndefined();
    });
  });

  describe('filterReportStores', () => {
    const sActive = makeStore({ id: 's1', name: 'Madeiro', luc: '1020', contrato: '444', active: true, usesLuz: true, usesGas: false });
    const sInactive = makeStore({ id: 's2', name: 'Fechada', luc: '1021', contrato: '445', active: false, usesLuz: true, usesGas: true });
    const sAlert = makeStore({ id: 's3', name: 'Outback', luc: '1022', contrato: '446', active: true, usesLuz: false, usesGas: true });
    const stores = [sActive, sInactive, sAlert];
    const alertMap = {
      s3: { hasAlert: true, severity: 'critical' as const, badgeText: '🚨 +50%', diffAvgPct: 50, momPct: 50, latestConsumption: 150, avgConsumption: 100 }
    };

    it('filters by status, utility, and search query', () => {
      expect(filterReportStores({ stores, statusFilter: 'active', alertMap, onlyWithUtility: false, utility: 'luz', searchQuery: '' }).map(s => s.id)).toEqual(['s1', 's3']);
      expect(filterReportStores({ stores, statusFilter: 'inactive', alertMap, onlyWithUtility: false, utility: 'luz', searchQuery: '' }).map(s => s.id)).toEqual(['s2']);
      expect(filterReportStores({ stores, statusFilter: 'alert', alertMap, onlyWithUtility: false, utility: 'luz', searchQuery: '' }).map(s => s.id)).toEqual(['s3']);
      expect(filterReportStores({ stores, statusFilter: 'all', alertMap, onlyWithUtility: true, utility: 'gas', searchQuery: '' }).map(s => s.id)).toEqual(['s2', 's3']);
      expect(filterReportStores({ stores, statusFilter: 'all', alertMap, onlyWithUtility: false, utility: 'luz', searchQuery: '444' }).map(s => s.id)).toEqual(['s1']);
    });
  });

  describe('buildStoreAlertsMap, buildStoreChartData, metrics & diagnostic', () => {
    it('detects critical consumption spike and builds chart data, metrics, and diagnostic', () => {
      const store = makeStore({ id: 's1', usesAgua: true });
      const photo: MeterPhotoRecord = {
        id: 'p1',
        storeId: 's1',
        luc: '101',
        storeName: 'Loja Alpha',
        type: 'agua',
        month: '2026-03',
        photoDataUrl: 'data:image/jpeg;base64,abc',
        timestamp: '2026-03-31T10:00:00Z'
      };

      const allData: Record<string, BillData> = {
        'agua_2026-01': makeBill({
          consumptionInput: 1000,
          costItems: [{ id: '1', description: 'Água', value: 2000 }],
          readings: { s1: makeReading({ calculatedConsumption: 100 }) }
        }),
        'agua_2026-02': makeBill({
          consumptionInput: 1000,
          costItems: [{ id: '1', description: 'Água', value: 2000 }],
          readings: { s1: makeReading({ calculatedConsumption: 100 }) }
        }),
        'agua_2026-03': makeBill({
          consumptionInput: 1000,
          costItems: [{ id: '1', description: 'Água', value: 2000 }],
          readings: { s1: makeReading({ calculatedConsumption: 300, cost: 600 }) }
        })
      };
      const monthlyLists = {
        'agua_2026-01': ['s1'],
        'agua_2026-02': ['s1'],
        'agua_2026-03': ['s1']
      };
      const allPeriods = ['2026-01', '2026-02', '2026-03'];

      const alertsMap = buildStoreAlertsMap({
        stores: [store],
        allData,
        monthlyLists,
        utility: 'agua',
        allPeriods,
        startPeriod: '2026-01',
        endPeriod: '2026-03'
      });

      expect(alertsMap['s1'].hasAlert).toBe(true);
      expect(alertsMap['s1'].severity).toBe('critical');
      expect(alertsMap['s1'].latestConsumption).toBe(300);

      const chartData = buildStoreChartData({
        store,
        utility: 'agua',
        startPeriod: '2026-01',
        endPeriod: '2026-03',
        allData,
        monthlyLists,
        allStores: [store],
        allPeriods,
        reportPhotos: { '2026-03': photo }
      });

      expect(chartData).toHaveLength(3);
      expect(chartData[0].cost).toBeCloseTo(200, 2); // 100 * (2000/1000)
      expect(chartData[2].cost).toBe(600);
      expect(chartData[2].photo).toEqual(photo);
      expect(chartData[2].alertLevel).toBe('critical');
      expect(chartData[2].momDiffPct).toBeCloseTo(200, 1);

      const metrics = calculateStoreReportMetrics(chartData);
      expect(metrics.totalConsumption).toBe(500);
      expect(metrics.totalCost).toBe(1000);
      expect(metrics.avgConsumption).toBeCloseTo(500 / 3, 4);

      const diag = buildStoreDiagnostic(chartData, metrics.avgConsumption, 'agua');
      expect(diag).not.toBeNull();
      expect(diag?.hasAlert).toBe(true);
      expect(diag?.severity).toBe('critical');
      expect(diag?.recommendation).toContain('hidráulica');
    });

    it('handles luz BSS inputs and excludedFromBill stores', () => {
      const store = makeStore({ id: 's1', usesLuz: true });
      const allData: Record<string, BillData> = {
        'luz_2026-01': makeBill({
          consumptionInput: { bss1: 250, bss2: 250, bss3: 250, bss4: 250 },
          costItems: [{ id: '1', description: 'Luz', value: 1000 }],
          readings: { s1: makeReading({ calculatedConsumption: 100, excludedFromBill: true, cost: 500 }) }
        })
      };

      const chartData = buildStoreChartData({
        store,
        utility: 'luz',
        startPeriod: '2026-01',
        endPeriod: '2026-01',
        allData,
        monthlyLists: {},
        allStores: [store],
        allPeriods: ['2026-01'],
        reportPhotos: {}
      });

      expect(chartData).toHaveLength(1);
      expect(chartData[0].unitPrice).toBe(1);
      expect(chartData[0].cost).toBe(0);
      expect(chartData[0].pctBill).toBe(0);
    });

    it('inclui fluxoCost e adjustmentAdd no fallback de custo do Gás e protege contra NaN', () => {
      const store = makeStore({ id: 's1', usesGas: true });
      const allData: Record<string, BillData> = {
        'gas_2026-01': makeBill({
          consumptionInput: 100,
          costItems: [{ id: '1', name: 'Gás', value: 1000 }],
          readings: {
            s1: makeReading({
              calculatedConsumption: 20,
              fluxoCost: 15.5,
              adjustmentAdd: 2.25
            })
          }
        })
      };

      const chartData = buildStoreChartData({
        store,
        utility: 'gas',
        startPeriod: '2026-01',
        endPeriod: '2026-01',
        allData,
        monthlyLists: {},
        allStores: [store],
        allPeriods: ['2026-01'],
        reportPhotos: {}
      });

      expect(chartData).toHaveLength(1);
      expect(chartData[0].unitPrice).toBe(10);
      expect(chartData[0].cost).toBe(217.75);
    });

    it('calcula movingAvg3m com janela móvel dos 3 meses anteriores', () => {
      const store = makeStore({ id: 's1', usesAgua: true });
      const consumptions = [100, 200, 300, 400, 500];
      const periods = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05'];
      const allData: Record<string, BillData> = {};
      const monthlyLists: Record<string, string[]> = {};

      periods.forEach((p, idx) => {
        allData[`agua_${p}`] = makeBill({
          readings: { s1: makeReading({ calculatedConsumption: consumptions[idx] }) }
        });
        monthlyLists[`agua_${p}`] = ['s1'];
      });

      const chartData = buildStoreChartData({
        store,
        utility: 'agua',
        startPeriod: '2026-01',
        endPeriod: '2026-05',
        allData,
        monthlyLists,
        allStores: [store],
        allPeriods: periods,
        reportPhotos: {}
      });

      expect(chartData.map(d => d.movingAvg3m)).toEqual([
        null,
        100,
        150,
        200,
        300
      ]);
    });

    it('calcula yoyDiffPct usando o mesmo mês do ano anterior mesmo fora do filtro startPeriod..endPeriod', () => {
      const store = makeStore({ id: 's1', usesAgua: true });
      const allData: Record<string, BillData> = {
        'agua_2025-03': makeBill({
          readings: { s1: makeReading({ calculatedConsumption: 200 }) }
        }),
        'agua_2025-04': makeBill({
          readings: { s1: makeReading({ reading: 50, calculatedConsumption: 0 }) }
        }),
        'agua_2026-03': makeBill({
          readings: { s1: makeReading({ calculatedConsumption: 250 }) }
        }),
        'agua_2026-04': makeBill({
          readings: { s1: makeReading({ calculatedConsumption: 180 }) }
        }),
        'agua_2026-05': makeBill({
          readings: { s1: makeReading({ calculatedConsumption: 300 }) }
        })
      };
      const monthlyLists: Record<string, string[]> = {
        'agua_2025-03': ['s1'],
        'agua_2025-04': ['s1'],
        'agua_2026-03': ['s1'],
        'agua_2026-04': ['s1'],
        'agua_2026-05': ['s1']
      };
      const allPeriods = ['2025-03', '2025-04', '2026-03', '2026-04', '2026-05'];

      const chartData = buildStoreChartData({
        store,
        utility: 'agua',
        startPeriod: '2026-03',
        endPeriod: '2026-05',
        allData,
        monthlyLists,
        allStores: [store],
        allPeriods,
        reportPhotos: {}
      });

      expect(chartData).toHaveLength(3);
      // 2026-03 vs 2025-03 (fora do filtro): (250 - 200) / 200 * 100 = +25%
      expect(chartData[0].yoyDiffPct).toBeCloseTo(25, 4);
      // 2026-04 vs 2025-04 com consumo 0: null
      expect(chartData[1].yoyDiffPct).toBeNull();
      // 2026-05 sem 2025-05: null
      expect(chartData[2].yoyDiffPct).toBeNull();
    });

    it('retorna yoyDiffPct null quando monthlyLists do tipo existe e a loja não pertence ao mês do ano anterior', () => {
      const store = makeStore({ id: 's1', usesAgua: true });
      const allData: Record<string, BillData> = {
        'agua_2025-03': makeBill({
          readings: { s1: makeReading({ calculatedConsumption: 200 }) }
        }),
        'agua_2026-03': makeBill({
          readings: { s1: makeReading({ calculatedConsumption: 260 }) }
        })
      };
      const monthlyLists: Record<string, string[]> = {
        'agua_2025-03': ['other-store'],
        'agua_2026-03': ['s1']
      };

      const chartData = buildStoreChartData({
        store,
        utility: 'agua',
        startPeriod: '2026-03',
        endPeriod: '2026-03',
        allData,
        monthlyLists,
        allStores: [store],
        allPeriods: ['2025-03', '2026-03'],
        reportPhotos: {}
      });

      expect(chartData).toHaveLength(1);
      expect(chartData[0].yoyDiffPct).toBeNull();
    });
  });
});
