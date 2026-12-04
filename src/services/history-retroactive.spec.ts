import { describe, it, expect, beforeEach, vi } from 'vitest';
import { HistoryService } from './history.service';
import { BillData } from '../models';

describe('HistoryService - Busca Retroativa da Última Leitura Válida', () => {
  let service: HistoryService;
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

    const mockIndexedDb: any = {
      clientSessionId: 'test-session',
      saveBill: vi.fn().mockResolvedValue(undefined),
    };

    const mockSupabase: any = {
      subscribeToBills: vi.fn(),
      fetchAllBills: vi.fn().mockResolvedValue(null),
      syncBill: vi.fn().mockResolvedValue(true)
    };

    service = new HistoryService();
    (service as any).indexedDb = mockIndexedDb;
    (service as any).supabase = mockSupabase;
  });

  it('deve buscar a última leitura válida de Janeiro (171) quando a loja foi desativada em Fev e Mar e reabilitada em Abril', () => {
    // 1. Em Janeiro de 2026 (2026-01), a loja Adcos teve leitura 171 e consumo 1
    const billJan: BillData = {
      costItems: [],
      consumptionInput: 100,
      acInput: 0,
      lastUpdated: '2026-01-31T20:00:00.000Z',
      readings: {
        'adcos-id': {
          reading: 171,
          constant: 1,
          adjustment: 1,
          calculatedConsumption: 1
        }
      }
    };
    service.saveBill('agua', '2026-01', billJan);

    // 2. Em Fevereiro (2026-02) e Março (2026-03), a loja foi desativada e não teve leituras
    // (Fatura de março existe para outras lojas, mas adcos não está ou está com 0)
    const billMar: BillData = {
      costItems: [],
      consumptionInput: 80,
      acInput: 0,
      lastUpdated: '2026-03-31T20:00:00.000Z',
      readings: {
        'outra-loja': {
          reading: 50,
          constant: 1,
          adjustment: 1,
          calculatedConsumption: 5
        }
      }
    };
    service.saveBill('agua', '2026-03', billMar);

    // 3. Em Abril de 2026 (2026-04), a loja Adcos é reabilitada
    // Chamamos getLastValidReadings para 'agua' em '2026-04'
    const validReadings = service.getLastValidReadings('agua', '2026-04');

    // 4. Deve encontrar a leitura 171 vinda de Janeiro/2026 (não 0!)
    const adcosPrev = validReadings.get('adcos-id');
    expect(adcosPrev).toBeDefined();
    expect(adcosPrev!.reading).toBe(171);
    expect(adcosPrev!.consumption).toBe(1);
    expect(adcosPrev!.month).toBe('2026-01');

    // 5. Verificação matemática: se em Abril o usuário digita leitura 172:
    const currentReadingApril = 172;
    const diff = currentReadingApril - adcosPrev!.reading;
    expect(diff).toBe(1); // 172 - 171 = 1 m³ (e NÃO 172 m³ de valor absoluto!)
  });

  it('deve usar o mês mais recente disponível quando a leitura de Fevereiro estava preenchida com 171', () => {
    // Janeiro: 170
    service.saveBill('agua', '2026-01', {
      costItems: [], consumptionInput: 0, acInput: 0, lastUpdated: '',
      readings: { 'adcos-id': { reading: 170, constant: 1, adjustment: 1, calculatedConsumption: 1 } }
    });

    // Fevereiro: 171 (consumo 1)
    service.saveBill('agua', '2026-02', {
      costItems: [], consumptionInput: 0, acInput: 0, lastUpdated: '',
      readings: { 'adcos-id': { reading: 171, constant: 1, adjustment: 1, calculatedConsumption: 1 } }
    });

    // Março: sem adcos (desativada)
    service.saveBill('agua', '2026-03', {
      costItems: [], consumptionInput: 0, acInput: 0, lastUpdated: '',
      readings: {}
    });

    // Em Abril: busca retroativa deve pegar Fevereiro (171), que é o mês mais recente com leitura > 0
    const validReadings = service.getLastValidReadings('agua', '2026-04');
    const adcosPrev = validReadings.get('adcos-id');
    expect(adcosPrev).toBeDefined();
    expect(adcosPrev!.reading).toBe(171);
    expect(adcosPrev!.month).toBe('2026-02');
  });

  it('deve retornar leitura 0 para uma loja nova que nunca teve leituras no histórico', () => {
    service.saveBill('luz', '2026-01', {
      costItems: [], consumptionInput: 0, acInput: 0, lastUpdated: '',
      readings: { 'loja-antiga': 500 }
    });

    const validReadings = service.getLastValidReadings('luz', '2026-04');
    const novaLoja = validReadings.get('loja-nova-sem-historico');
    expect(novaLoja).toBeUndefined(); // Loja nova não tem histórico registrado
  });

  it('deve respeitar a separação por tipo (água, luz e gás não misturam leituras)', () => {
    service.saveBill('luz', '2026-01', {
      costItems: [], consumptionInput: 0, acInput: 0, lastUpdated: '',
      readings: { 'loja-mista': { reading: 9999, constant: 1, adjustment: 1, calculatedConsumption: 10 } }
    });
    service.saveBill('agua', '2026-01', {
      costItems: [], consumptionInput: 0, acInput: 0, lastUpdated: '',
      readings: { 'loja-mista': { reading: 150, constant: 1, adjustment: 1, calculatedConsumption: 2 } }
    });

    const aguaReadings = service.getLastValidReadings('agua', '2026-04');
    expect(aguaReadings.get('loja-mista')?.reading).toBe(150);

    const luzReadings = service.getLastValidReadings('luz', '2026-04');
    expect(luzReadings.get('loja-mista')?.reading).toBe(9999);
  });

  it('deve retornar o custo salvo ou calcular retroativamente o valor pago anterior (cost)', () => {
    // Fatura de 2026-01 com duas lojas:
    // 1. Loja com cost explicitamente gravado na leitura (ex: 250.75)
    // 2. Loja legada sem campo cost gravado (mas com totalBill = 1000 e totalConsumption = 100 => tarifa 10; consumo 15 => cost 150)
    service.saveBill('gas', '2026-01', {
      costItems: [{ description: 'Fatura Gás', value: 1000 }],
      consumptionInput: 100,
      acInput: 0,
      lastUpdated: '2026-01-31T20:00:00.000Z',
      readings: {
        'loja-com-cost': {
          reading: 200,
          calculatedConsumption: 20,
          cost: 250.75
        },
        'loja-legada': {
          reading: 150,
          calculatedConsumption: 15
        }
      }
    });

    const validReadings = service.getLastValidReadings('gas', '2026-02');
    
    const lojaComCost = validReadings.get('loja-com-cost');
    expect(lojaComCost).toBeDefined();
    expect(lojaComCost!.cost).toBe(250.75);

    const lojaLegada = validReadings.get('loja-legada');
    expect(lojaLegada).toBeDefined();
    expect(lojaLegada!.cost).toBe(150);
  });

  it('deve preservar a leitura do relógio mas zerar consumo/custo anterior quando o mês-base gravou o odômetro inteiro como consumo', () => {
    service.saveBill('luz', '2026-10', {
      costItems: [],
      consumptionInput: { bss1: 0, bss2: 0, bss3: 0, bss4: 0 },
      acInput: 0,
      lastUpdated: '2026-10-31T20:00:00.000Z',
      readings: {
        'tramontina': {
          reading: 666669,
          constant: 1,
          adjustment: 1,
          rawConsumption: 666669,
          calculatedConsumption: 666669,
          cost: 0
        },
        'brooksfield': {
          reading: 1286,
          constant: 1000,
          adjustment: 1,
          rawConsumption: 1286000,
          calculatedConsumption: 1286000,
          cost: 0
        },
        'sephora': {
          reading: 157438,
          constant: 1,
          adjustment: 1,
          virtual: 1633,
          rawConsumption: 1633,
          calculatedConsumption: 1633,
          cost: 0
        }
      }
    });

    const prevReadings = service.getLastValidReadings('luz', '2026-11');

    // Ponteiro preservado para calcular (670743 - 666669 = 4074), mas consumo anterior zerado (mês-base)
    expect(prevReadings.get('tramontina')).toEqual({
      reading: 666669,
      consumption: 0,
      cost: 0,
      month: '2026-10',
      constant: 1
    });
    expect(prevReadings.get('brooksfield')).toEqual({
      reading: 1286,
      consumption: 0,
      cost: 0,
      month: '2026-10',
      constant: 1000
    });
    // Sephora tinha consumo virtual explícito (1633): deve ser mantido
    expect(prevReadings.get('sephora')).toEqual({
      reading: 157438,
      consumption: 1633,
      cost: 0,
      month: '2026-10',
      constant: 1
    });
  });

  it('deve propagar a constante do medidor configurada em dezembro para meses seguintes mesmo se leitura foi zero', () => {
    service.saveBill('luz', '2026-11', {
      costItems: [],
      consumptionInput: { bss1: 0, bss2: 0, bss3: 0, bss4: 0 },
      acInput: 0,
      lastUpdated: '2026-11-30T20:00:00.000Z',
      readings: {
        'centro-eventos': { reading: 500, constant: 1, adjustment: 1, calculatedConsumption: 10 },
        'mcdonalds': { reading: 80000, constant: 60, adjustment: 1, calculatedConsumption: 1200 }
      }
    });

    // Em dezembro, Centro de Eventos ficou sem leitura (0), mas já teve constante 1000 ajustada
    service.saveBill('luz', '2026-12', {
      costItems: [],
      consumptionInput: { bss1: 0, bss2: 0, bss3: 0, bss4: 0 },
      acInput: 0,
      lastUpdated: '2026-12-04T15:00:00.000Z',
      readings: {
        'centro-eventos': { reading: 0, constant: 1000, adjustment: 1, calculatedConsumption: 0 },
        'mcdonalds': { reading: 81767, constant: 60, adjustment: 1, calculatedConsumption: 106020 }
      }
    });

    const janPrev = service.getLastValidReadings('luz', '2027-01');
    expect(janPrev.get('mcdonalds')?.constant).toBe(60);
    expect(janPrev.get('mcdonalds')?.reading).toBe(81767);
    expect(janPrev.get('centro-eventos')?.constant).toBe(1000);
    expect(janPrev.get('centro-eventos')?.reading).toBe(500);
  });
});

