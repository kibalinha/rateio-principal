import '@angular/compiler';
import { describe, it, expect, beforeEach } from 'vitest';
import { Injector, PLATFORM_ID, runInInjectionContext, ɵChangeDetectionScheduler, ɵEffectScheduler } from '@angular/core';
import { StoreService, isStoreHiddenFromTech } from './store.service';
import { HistoryService } from './history.service';
import { computeHistoricalStats, computeZeroConsumptionLearning } from './bill-audit.helpers';
import { buildBillTableRows } from './bill-table.helpers';
import { ApportionmentEngineService } from './apportionment-engine.service';
import { StoreReportComponent } from '../components/store-report.component';
import { DashboardComponent } from '../components/dashboard.component';
import { ReportExportService } from './report-export.service';
import { IndexedDbService } from './indexed-db.service';
import { ThemeService } from './theme.service';
import { NavigationService } from './navigation.service';

describe('Independência Estrita entre Utilidades (Luz, Água, Gás) e Isolamento de Histórico Mensal', () => {
  let storeService: StoreService;
  let historyService: HistoryService;
  const storageMap = new Map<string, string>();

  beforeEach(() => {
    storageMap.clear();
    const mockLocalStorage = {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, val: string) => storageMap.set(key, String(val)),
      removeItem: (key: string) => storageMap.delete(key),
      clear: () => storageMap.clear(),
      get length() { return storageMap.size; },
      key: (i: number) => Array.from(storageMap.keys())[i] ?? null
    };
    (globalThis as any).localStorage = mockLocalStorage;
    mockLocalStorage.setItem('shop_rateio_clean_slate_20261120_v1', 'done');

    storeService = new StoreService();
    (storeService as any).indexedDb = {
      saveStores: async () => {},
      deleteStore: async () => {},
      saveMonthlyStoreLists: () => {},
      getMeterPhotosForStore: async () => ({})
    };
    (storeService as any).supabase = {
      subscribeToStores: () => {},
      fetchStores: async () => [],
      syncStores: async () => true,
      syncMonthlyStoreLists: async () => true
    };

    historyService = new HistoryService();
    (historyService as any).storeService = storeService;
    (historyService as any).indexedDb = {
      clientSessionId: 'test-session',
      saveBill: async () => {},
      deleteBill: async () => {}
    };
    (historyService as any).supabase = {
      subscribeToBills: () => {},
      fetchAllBills: async () => null,
      syncBill: async () => true,
      deleteBill: async () => true
    };
  });

  it('Cenário 1 (Importação): Energia com 100 -> sobe 300 (100 mantidas, 200 novas); Água com 40 -> sobe mesmas 300 (40 mantidas, 260 novas); Gás com 30 -> sobe mesmas 300 (30 mantidas, 270 novas)', () => {
    const buildRows = (count: number) =>
      Array.from({ length: count }, (_, idx) => {
        const n = idx + 1;
        return {
          luc: `LUC-${String(n).padStart(3, '0')}`,
          contrato: `2000${String(n).padStart(4, '0')}`,
          name: `Loja Shopping ${n}`
        };
      });

    const initialLuz100 = buildRows(100);
    const initialAgua40 = buildRows(40);
    const initialGas30 = buildRows(30);
    const fullSheet300 = buildRows(300);

    // Base inicial cadastrada em Outubro para cada utilidade
    storeService.processMonthlyStoreImport(initialLuz100, 'luz', '2026-10', false);
    storeService.processMonthlyStoreImport(initialAgua40, 'agua', '2026-10', false);
    storeService.processMonthlyStoreImport(initialGas30, 'gas', '2026-10', false);

    expect(storeService.getStoresForMonth('luz', '2026-10', false)).toHaveLength(100);
    expect(storeService.getStoresForMonth('agua', '2026-10', false)).toHaveLength(40);
    expect(storeService.getStoresForMonth('gas', '2026-10', false)).toHaveLength(30);

    // 1. Sobe 300 lojas em Energia (Luz) em Novembro: deve reconhecer 100 mantidas e 200 novas
    const previewLuz = storeService.previewMonthlyStoreImport(fullSheet300, 'luz', '2026-11', false);
    expect(previewLuz.maintained).toHaveLength(100);
    expect(previewLuz.brandNew).toHaveLength(200);

    const resLuz = storeService.processMonthlyStoreImport(fullSheet300, 'luz', '2026-11', false);
    expect(resLuz.maintainedCount).toBe(100);
    expect(resLuz.newCount).toBe(200);

    // 2. Sobe as MESMAS 300 lojas em Água (que só tinha 40 cadastradas!):
    // JAMAIS pode dizer "300 mantidas" olhando para Energia — deve dizer 40 mantidas e 260 novas!
    const previewAgua = storeService.previewMonthlyStoreImport(fullSheet300, 'agua', '2026-11', false);
    expect(previewAgua.maintained).toHaveLength(40);
    expect(previewAgua.brandNew).toHaveLength(260);

    const resAgua = storeService.processMonthlyStoreImport(fullSheet300, 'agua', '2026-11', false);
    expect(resAgua.maintainedCount).toBe(40);
    expect(resAgua.newCount).toBe(260);

    // 3. Sobe as MESMAS 300 lojas em Gás (que só tinha 30 cadastradas!):
    // Deve dizer 30 mantidas e 270 novas!
    const previewGas = storeService.previewMonthlyStoreImport(fullSheet300, 'gas', '2026-11', false);
    expect(previewGas.maintained).toHaveLength(30);
    expect(previewGas.brandNew).toHaveLength(270);

    const resGas = storeService.processMonthlyStoreImport(fullSheet300, 'gas', '2026-11', false);
    expect(resGas.maintainedCount).toBe(30);
    expect(resGas.newCount).toBe(270);
  });

  it('Cenário 2 (Histórico Loja BAH no Gás): BAH só tem Outubro e Novembro no Gás; histórico/relatório/dashboard JAMAIS puxam Julho, Agosto ou Setembro', () => {
    // 1. Simula faturas órfãs antigas (Julho, Agosto, Setembro) no banco com UUID antigo, além de Luz/Água desde Julho
    historyService.saveBill('gas', '2026-07', {
      costItems: [{ id: 'g1', name: 'Valor conta', value: 146591.45 }],
      consumptionInput: 25180.75,
      acInput: 0,
      readings: {
        'old-deleted-bah-uuid': {
          reading: 26000,
          calculatedConsumption: 1579.61,
          cost: 9195.78,
          luc: '2096',
          contrato: '0000020000172',
          storeName: 'BAH'
        }
      },
      lastUpdated: '2026-07-31T12:00:00.000Z'
    });

    historyService.saveBill('gas', '2026-08', {
      costItems: [{ id: 'g1', name: 'Valor conta', value: 122021.02 }],
      consumptionInput: 20620.62,
      acInput: 0,
      readings: {
        'old-deleted-bah-uuid': {
          reading: 26800,
          calculatedConsumption: 700.66,
          cost: 4156.27,
          luc: '2096',
          contrato: '0000020000172',
          storeName: 'BAH'
        }
      },
      lastUpdated: '2026-08-31T12:00:00.000Z'
    });

    historyService.saveBill('gas', '2026-09', {
      costItems: [{ id: 'g1', name: 'Valor conta', value: 148299.17 }],
      consumptionInput: 21550.2132,
      acInput: 0,
      readings: {
        'old-deleted-bah-uuid': {
          reading: 27442,
          calculatedConsumption: 807.18,
          cost: 5558.62,
          luc: '2096',
          contrato: '0000020000172',
          storeName: 'BAH'
        }
      },
      lastUpdated: '2026-09-30T12:00:00.000Z'
    });

    // Água possui Julho normalmente (independente do Gás)
    storeService.processMonthlyStoreImport(
      [{ luc: '2096', contrato: '0000020000172', name: 'BAH' }],
      'agua',
      '2026-07',
      false
    );
    const bahAgua = storeService.getStoresForMonth('agua', '2026-07', false)[0];
    historyService.saveBill('agua', '2026-07', {
      costItems: [{ id: 'w1', name: 'Valor conta', value: 3350.90 }],
      consumptionInput: 210,
      acInput: 0,
      readings: {
        [bahAgua.id]: { reading: 1210, calculatedConsumption: 210, cost: 3350.90, luc: '2096', storeName: 'BAH' }
      },
      lastUpdated: '2026-07-31T12:00:00.000Z'
    });

    // 2. No Gás, BAH só existe cadastrada em Outubro (2026-10) e Novembro (2026-11)
    storeService.processMonthlyStoreImport(
      [{ luc: '2096', contrato: '0000020000172', name: 'BAH' }],
      'gas',
      '2026-10',
      false
    );
    storeService.processMonthlyStoreImport(
      [{ luc: '2096', contrato: '0000020000172', name: 'BAH' }],
      'gas',
      '2026-11',
      false
    );

    const bahGas = storeService.getStoresForMonth('gas', '2026-11', false)[0];
    expect(bahGas).toBeDefined();

    historyService.saveBill('gas', '2026-10', {
      costItems: [{ id: 'g1', name: 'Valor conta', value: 138160.77 }],
      consumptionInput: 21252.96,
      acInput: 0,
      readings: {
        // Simula também resíduo de UUID antigo na mesma fatura (causava 300% no Dashboard)
        'old-deleted-bah-uuid': {
          reading: 28065,
          calculatedConsumption: 805.86,
          cost: 5253.12,
          luc: '2096',
          storeName: 'BAH'
        },
        [bahGas.id]: {
          reading: 28065,
          calculatedConsumption: 805.86,
          cost: 5253.12,
          luc: '2096',
          contrato: '0000020000172',
          storeName: 'BAH'
        }
      },
      lastUpdated: '2026-10-31T12:00:00.000Z'
    });

    historyService.saveBill('gas', '2026-11', {
      costItems: [{ id: 'g1', name: 'Valor conta', value: 136093.69 }],
      consumptionInput: 20907.71,
      acInput: 0,
      readings: {
        [bahGas.id]: {
          reading: 28643,
          calculatedConsumption: 731.87,
          cost: 4764.80,
          luc: '2096',
          contrato: '0000020000172',
          storeName: 'BAH'
        }
      },
      lastUpdated: '2026-11-30T12:00:00.000Z'
    });

    // A) Meses disponíveis no Gás: somente 2026-11 e 2026-10 (nunca 2026-09, 08, 07)
    expect(storeService.getAvailableMonths('gas')).toEqual(['2026-11', '2026-10']);
    expect(storeService.hasMonthlyList('gas', '2026-07')).toBe(false);
    expect(storeService.hasMonthlyList('gas', '2026-08')).toBe(false);
    expect(storeService.hasMonthlyList('gas', '2026-09')).toBe(false);

    // B) Média histórica para auditoria no Gás em Novembro: apenas Outubro (805.86), sem Julho/Agosto/Setembro!
    const stats = computeHistoricalStats({
      allData: historyService.getAllData(),
      type: 'gas',
      currentMonth: '2026-11',
      prevMonth: '2026-10',
      activeStores: [bahGas],
      allStores: storeService.stores(),
      monthlyStoreLists: storeService.monthlyStoreLists()
    });
    expect(stats.get(bahGas.id)?.count).toBe(1);
    expect(stats.get(bahGas.id)?.avgConsumption).toBeCloseTo(805.86, 2);

    const zeroLearn = computeZeroConsumptionLearning({
      allData: historyService.getAllData(),
      type: 'gas',
      currentMonth: '2026-11',
      prevMonth: '2026-10',
      activeStores: [bahGas],
      allStores: storeService.stores(),
      monthlyStoreLists: storeService.monthlyStoreLists()
    });
    expect(zeroLearn.get(bahGas.id)?.totalZeroMonths).toBe(0);

    // C) getLastValidReadings no Gás em Outubro (primeiro mês ativo):
    // Não pode puxar consumo anterior 807.18 nem custo 5558.62 de Setembro (mês sem lista)!
    const prevForOct = historyService.getLastValidReadings('gas', '2026-10').get(bahGas.id);
    if (prevForOct) {
      expect(prevForOct.consumption).toBe(0);
      expect(prevForOct.cost || 0).toBe(0);
    }

    // D) Relatório Individual por Loja (StoreReportComponent) para BAH no Gás:
    const injector = Injector.create({
      providers: [
        { provide: StoreService, useValue: storeService },
        { provide: HistoryService, useValue: historyService },
        { provide: ReportExportService, useValue: {} },
        { provide: IndexedDbService, useValue: { getMeterPhotosForStore: async () => ({}) } },
        { provide: ThemeService, useValue: { isDarkMode: () => false } },
        { provide: NavigationService, useValue: { queryParams: () => ({}) } },
        { provide: PLATFORM_ID, useValue: 'server' },
        { provide: ɵChangeDetectionScheduler, useValue: { notify: () => {} } },
        { provide: ɵEffectScheduler, useValue: { add: () => {}, schedule: () => {}, remove: () => {}, flush: () => {} } }
      ]
    });

    (globalThis as any).ngServerMode = true;
    const reportComp = runInInjectionContext(injector, () => new StoreReportComponent());
    reportComp.selectStore(bahGas.id);
    reportComp.setUtility('gas');
    reportComp.setStartPeriod('2026-05');
    reportComp.setEndPeriod('2026-12');

    const gasChart = reportComp.chartData();
    expect(gasChart.map(d => d.key)).toEqual(['2026-10', '2026-11']);
    expect(reportComp.storeDiagnostic()?.hasAlert).toBe(false);

    // Enquanto isso, em Água (que TEM 2026-07 cadastrado), 2026-07 aparece normalmente!
    reportComp.setUtility('agua');
    reportComp.setStartPeriod('2026-05');
    reportComp.setEndPeriod('2026-12');
    expect(reportComp.chartData().map(d => d.key)).toEqual(['2026-07']);

    // E) Dashboard no Gás: Julho/Agosto/Setembro zerados (sem lista), e Outubro sem duplicar UUID órfão
    const dashComp = runInInjectionContext(injector, () => new DashboardComponent());
    dashComp.setUtility('gas');
    dashComp.selectedYear.set(2026);
    const annualGas = dashComp.annualData();
    expect(annualGas[6].hasData).toBe(false); // Julho (idx 6)
    expect(annualGas[7].hasData).toBe(false); // Agosto (idx 7)
    expect(annualGas[8].hasData).toBe(false); // Setembro (idx 8)
    expect(annualGas[9].hasData).toBe(true);  // Outubro (idx 9)
    expect(annualGas[10].hasData).toBe(true); // Novembro (idx 10)

    dashComp.selectedMonthIndex.set(9); // Outubro
    expect(dashComp.monthlyMetrics().tenantsCost).toBeCloseTo(5253.12, 2);
  });

  it('Cenário 3 (TEC vs Só ADM independente por utilidade): marcar Só ADM na Água vale APENAS para Água (Energia e Gás permanecem visíveis para TEC, inclusive após sync Supabase e reimportação)', async () => {
    let savedCloudHiddenPayload: any = null;
    (storeService as any).supabase = {
      subscribeToStores: () => {},
      fetchStores: async () => storeService.stores().map(s => ({
        id: s.id,
        luc: s.luc,
        contrato: s.contrato,
        name: s.name,
        active: s.active,
        usesLuz: s.usesLuz,
        usesAgua: s.usesAgua,
        usesGas: s.usesGas
      })),
      syncStores: async () => true,
      syncMonthlyStoreLists: async () => true,
      fetchMonthlyStoreLists: async () => storeService.monthlyStoreLists(),
      syncHiddenFromTech: async (payload: any) => {
        savedCloudHiddenPayload = payload;
        return true;
      },
      fetchHiddenFromTech: async () => savedCloudHiddenPayload
    };

    const row = [{ luc: '2096', contrato: '0000020000172', name: 'BAH' }];
    storeService.processMonthlyStoreImport(row, 'luz', '2026-11', false);
    storeService.processMonthlyStoreImport(row, 'agua', '2026-11', false);
    storeService.processMonthlyStoreImport(row, 'gas', '2026-11', false);

    const store = storeService.getStoresForMonth('agua', '2026-11', false)[0];
    expect(store).toBeDefined();

    // 1. Marca "Só ADM" APENAS na Água
    storeService.toggleHiddenFromTech(store.id, 'agua');

    const afterToggle = storeService.stores().find(s => s.id === store.id)!;
    expect(isStoreHiddenFromTech(afterToggle, 'agua')).toBe(true);
    expect(isStoreHiddenFromTech(afterToggle, 'luz')).toBe(false);
    expect(isStoreHiddenFromTech(afterToggle, 'gas')).toBe(false);

    // 2. Verifica na Calculadora (buildBillTableRows) que na Água fica oculta do TEC, mas em Energia e Gás aparece normal para TEC
    const engine = new ApportionmentEngineService();
    const buildFor = (u: 'luz' | 'agua' | 'gas') =>
      buildBillTableRows({
        stores: storeService.getStoresForMonth(u, '2026-11', false),
        utilityType: u,
        unitPrice: 1,
        readingsMap: new Map(),
        prevReadings: new Map(),
        historicalStats: new Map(),
        zeroLearningMap: new Map(),
        meterPhotos: {},
        gasTotalReading: 0,
        gasAutoDistribute: true,
        apportionmentEngine: engine
      });

    expect(buildFor('agua')[0].hiddenFromTech).toBe(true);
    expect(buildFor('luz')[0].hiddenFromTech).toBe(false);
    expect(buildFor('gas')[0].hiddenFromTech).toBe(false);

    // 3. Sincroniza e recarrega do Supabase: Água segue Só ADM e Energia/Gás seguem visíveis para TEC
    await storeService.flushSyncToSupabase();
    await storeService.refreshStoresFromSupabase();

    const afterRefresh = storeService.stores().find(s => s.id === store.id)!;
    expect(isStoreHiddenFromTech(afterRefresh, 'agua')).toBe(true);
    expect(isStoreHiddenFromTech(afterRefresh, 'luz')).toBe(false);
    expect(isStoreHiddenFromTech(afterRefresh, 'gas')).toBe(false);

    // 4. Reimportação no mês seguinte (2026-12) preserva Só ADM na Água sem contaminar Energia
    storeService.processMonthlyStoreImport(row, 'agua', '2026-12', false);
    storeService.processMonthlyStoreImport(row, 'luz', '2026-12', false);

    const decStore = storeService.stores().find(s => s.id === store.id)!;
    expect(isStoreHiddenFromTech(decStore, 'agua')).toBe(true);
    expect(isStoreHiddenFromTech(decStore, 'luz')).toBe(false);

    // 5. Desmarcar Só ADM na Água sincroniza lista vazia corretamente para a nuvem
    storeService.setHiddenFromTechBatch([store.id], false, 'agua');
    await storeService.flushSyncToSupabase();
    await storeService.refreshStoresFromSupabase();

    const afterUnhide = storeService.stores().find(s => s.id === store.id)!;
    expect(isStoreHiddenFromTech(afterUnhide, 'agua')).toBe(false);
  });

  it('Cenário 4 (Herança automática de Só ADM em meses futuros): lojas marcadas Só ADM herdam o status nos meses seguintes (mesma loja, troca de contrato no LUC, retorno após mês vazio/limpeza e importação pela Calculadora), respeitando reversão para Téc.', async () => {
    // 1. Outubro (2026-10): cadastra DEPÓSITO 12A e QUIOSQUE 05 na Água e marca ambas como Só ADM na Água
    storeService.processMonthlyStoreImport(
      [
        { luc: 'DEPÓSITO 12A', contrato: '50001001', name: 'DEPÓSITO LOJA ANTIGA' },
        { luc: 'Q-05', contrato: '50001002', name: 'QUIOSQUE CAFÉ' }
      ],
      'agua',
      '2026-10',
      false
    );

    const octAgua = storeService.getStoresForMonth('agua', '2026-10', false);
    storeService.setHiddenFromTechBatch(octAgua.map(s => s.id), true, 'agua');

    // 2. Novembro (2026-11): Q-05 continua, mas DEPÓSITO 12A sai da lista (e até passa por limpeza de órfãs após apagar Outubro)
    storeService.processMonthlyStoreImport(
      [{ luc: 'Q-05', contrato: '50001002', name: 'QUIOSQUE CAFÉ' }],
      'agua',
      '2026-11',
      true
    );
    expect(isStoreHiddenFromTech(storeService.getStoresForMonth('agua', '2026-11', false)[0], 'agua')).toBe(true);

    // Apaga Outubro e limpa órfãs para provar que a memória Só ADM da Água sobrevive mesmo sem o registro antigo no catálogo
    storeService.clearMonthlyStoreList('agua', '2026-10');
    await storeService.pruneOrphanStores('agua');

    // Enquanto isso, em Dezembro (2026-12), DEPÓSITO 12A entra primeiro em Energia (como Téc. normal) com NOVO contrato/lojista
    storeService.processMonthlyStoreImport(
      [{ luc: 'DEPOSITO 12A', contrato: '50009999', name: 'DEPÓSITO NOVA MARCA' }],
      'luz',
      '2026-12',
      false
    );
    const decLuzDep = storeService.getStoresForMonth('luz', '2026-12', false)[0];
    expect(isStoreHiddenFromTech(decLuzDep, 'luz')).toBe(false);

    // 3. Dezembro (2026-12) na Água: preview já acusa que ambas herdarão Só ADM, e ao importar AMBAS herdam Só ADM na Água automaticamente!
    const decPreview = storeService.previewMonthlyStoreImport(
      [
        { luc: 'DEPOSITO 12A', contrato: '50009999', name: 'DEPÓSITO NOVA MARCA' },
        { luc: 'Q-05', contrato: '50001002', name: 'QUIOSQUE CAFÉ' }
      ],
      'agua',
      '2026-12',
      false
    );
    expect(decPreview.willBeHiddenFromTech).toEqual([true, true]);

    storeService.processMonthlyStoreImport(
      [
        { luc: 'DEPOSITO 12A', contrato: '50009999', name: 'DEPÓSITO NOVA MARCA' },
        { luc: 'Q-05', contrato: '50001002', name: 'QUIOSQUE CAFÉ' }
      ],
      'agua',
      '2026-12',
      false
    );

    const decAgua = storeService.getStoresForMonth('agua', '2026-12', false);
    const decAguaDep = decAgua.find(s => s.luc.includes('12A'))!;
    const decAguaQ05 = decAgua.find(s => s.luc === 'Q-05')!;
    expect(isStoreHiddenFromTech(decAguaDep, 'agua')).toBe(true);
    expect(isStoreHiddenFromTech(decAguaQ05, 'agua')).toBe(true);
    // E na Energia continua 100% visível para o Técnico!
    expect(isStoreHiddenFromTech(decAguaDep, 'luz')).toBe(false);

    // 4. Janeiro (2027-01) via importação direta de planilha na Calculadora (ensureStoresForUtilityImport) com loja nova em LUC lembrado:
    storeService.addStore(
      { luc: 'ADM-SALA-01', contrato: '7001', name: 'SALA ADM', active: true, usesLuz: false, usesAgua: true, usesGas: false },
      '2026-12'
    );
    const salaAdm = storeService.getStoresForMonth('agua', '2026-12', false).find(s => s.luc === 'ADM-SALA-01')!;
    storeService.toggleHiddenFromTech(salaAdm.id, 'agua');
    await storeService.removeStore(salaAdm.id); // Mesmo se recriada do zero no mês seguinte via Excel da Calculadora:

    const ensured = storeService.ensureStoresForUtilityImport(
      [{ newStore: { luc: 'ADM-SALA-01', name: 'SALA ADM RECRIADA', contrato: '7002' } }],
      'agua',
      '2027-01'
    );
    const recreatedSala = storeService.stores().find(s => s.id === ensured.resolvedIds[0])!;
    expect(isStoreHiddenFromTech(recreatedSala, 'agua')).toBe(true);
    expect(isStoreHiddenFromTech(recreatedSala, 'luz')).toBe(false);

    // 5. Se o Admin voltar Q-05 para "👁️ Téc." na Água em Dezembro, em Fevereiro (2027-02) ela permanece "👁️ Téc." (não força Só ADM de volta)
    storeService.toggleHiddenFromTech(decAguaQ05.id, 'agua');
    expect(isStoreHiddenFromTech(storeService.stores().find(s => s.id === decAguaQ05.id), 'agua')).toBe(false);

    storeService.processMonthlyStoreImport(
      [{ luc: 'Q-05', contrato: '50001002', name: 'QUIOSQUE CAFÉ' }],
      'agua',
      '2027-02',
      false
    );
    const febQ05 = storeService.getStoresForMonth('agua', '2027-02', false)[0];
    expect(isStoreHiddenFromTech(febQ05, 'agua')).toBe(false);
  });
});
