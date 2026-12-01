import { describe, it, expect } from 'vitest';
import {
  calculateUnitPrice,
  calculateReadingDifference,
  isLikelyOdometerAsConsumption,
  calculateGasFactor,
  calculateStoreConsumption,
  calculateStoreCost,
  calculateAirConditioningCost,
  calculateCommonArea,
  calculateVariationPct,
  evaluateAlertSeverity,
  parsePtBrNumber,
  formatPtBrInput,
  roundCurrency,
  ApportionmentEngineService
} from './apportionment-engine.service';

describe('ApportionmentEngineService - Cálculos Matemáticos de Rateio', () => {

  describe('1. Tarifa Unitária (calculateUnitPrice)', () => {
    it('deve calcular a tarifa unitária com precisão (R$ / Unidade)', () => {
      const price = calculateUnitPrice(10000, 5000);
      expect(price).toBe(2.0);
    });

    it('deve retornar 0 quando o consumo total for zero (proteção contra divisão por zero)', () => {
      expect(calculateUnitPrice(10000, 0)).toBe(0);
      expect(calculateUnitPrice(0, 5000)).toBe(0);
      expect(calculateUnitPrice(0, 0)).toBe(0);
    });

    it('deve retornar 0 para valores negativos ou inválidos', () => {
      expect(calculateUnitPrice(-1000, 500)).toBe(0);
      expect(calculateUnitPrice(1000, -500)).toBe(0);
    });
  });

  describe('2. Diferença de Leitura & Virada de Medidor (calculateReadingDifference)', () => {
    it('deve calcular a diferença normal entre leitura atual e anterior', () => {
      expect(calculateReadingDifference(1500, 1000)).toBe(500);
      expect(calculateReadingDifference(200, 200)).toBe(0);
    });

    it('não deve gerar consumo negativo se a leitura atual for menor que a anterior (sem rollover)', () => {
      expect(calculateReadingDifference(800, 1000, false)).toBe(0);
    });

    it('deve calcular corretamente a virada física de medidor de 4 dígitos (ex: 9950 -> 0050)', () => {
      // 9950 para 10000 = 50 + 50 da nova leitura = 100
      const diff = calculateReadingDifference(50, 9950, true);
      expect(diff).toBe(100);
    });

    it('deve calcular corretamente a virada de medidor de 5 dígitos (ex: 99980 -> 0020)', () => {
      const diff = calculateReadingDifference(20, 999980 ? 99980 : 0, true);
      expect(diff).toBe(40);
    });

    it('deve calcular corretamente a virada de medidor de 6 dígitos em subestação / grandes lojas (ex: 998500 -> 000150)', () => {
      // 998500 para 1000000 = 1500 + 150 = 1650
      const diff = calculateReadingDifference(150, 998500, true);
      expect(diff).toBe(1650);
    });

    it('deve retornar 0 na 1ª leitura / mês-base (prevReading <= 0) para não cobrar o odômetro inteiro', () => {
      expect(calculateReadingDifference(666669, 0)).toBe(0);
      expect(calculateReadingDifference(782524, 0, true)).toBe(0);
      expect(calculateReadingDifference(1286, -10)).toBe(0);
    });

    it('deve identificar corretamente registros legados de odômetro gravado como consumo (isLikelyOdometerAsConsumption)', () => {
      // Luz (constante 1 e constante 1000)
      expect(isLikelyOdometerAsConsumption(666669, 666669, 1, 1, 1, false)).toBe(true);
      expect(isLikelyOdometerAsConsumption(1286, 1286000, 1000, 1, 1, false)).toBe(true);
      // Gás (fcm 1.0727)
      expect(isLikelyOdometerAsConsumption(85237, 91433.7299, 1, 1, 1.0727, false)).toBe(true);
      // Água
      expect(isLikelyOdometerAsConsumption(18595, 18595, 1, 1, 1, false)).toBe(true);
      // Consumo normal (não é odômetro)
      expect(isLikelyOdometerAsConsumption(670743, 4074, 1, 1, 1, false)).toBe(false);
      // Medidor novo que começou em 5 e foi para 105 (consumo 100 != 105)
      expect(isLikelyOdometerAsConsumption(105, 100, 1, 1, 1, false)).toBe(false);
      // Quando há consumo virtual explícito, nunca classifica como erro de odômetro
      expect(isLikelyOdometerAsConsumption(1633, 1633, 1, 1, 1, true)).toBe(false);
    });
  });

  describe('3. Consumo por Loja e Consumo Virtual (calculateStoreConsumption)', () => {
    it('deve calcular consumo elétrico padrão com constante 1 e ajuste 1', () => {
      const result = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 1500,
        prevReading: 1000,
        constant: 1,
        adjustment: 1
      });
      expect(result.diff).toBe(500);
      expect(result.consumption).toBe(500);
      expect(result.isVirtual).toBe(false);
    });

    it('deve aplicar constante de medição (ex: TC 10x) e multiplicador de ajuste', () => {
      const result = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 110,
        prevReading: 100,
        constant: 10,
        adjustment: 1.05
      });
      // diff = 10 * 10 * 1.05 = 105
      expect(result.consumption).toBeCloseTo(105, 4);
    });

    it('deve respeitar override de Consumo Virtual sobre a leitura de campo', () => {
      const result = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 5000,
        prevReading: 1000,
        virtual: 350
      });
      expect(result.consumption).toBe(350);
      expect(result.rawConsumption).toBe(350);
      expect(result.isVirtual).toBe(true);
    });

    it('deve respeitar Consumo Virtual EXPLICITAMENTE ZERO (regra de negócio de isenção)', () => {
      const result = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 5000,
        prevReading: 1000,
        virtual: 0
      });
      expect(result.consumption).toBe(0);
      expect(result.rawConsumption).toBe(0);
      expect(result.isVirtual).toBe(true);
    });

    it('deve voltar para a leitura normal se Consumo Virtual for undefined ou null', () => {
      const resultNull = calculateStoreConsumption({
        utilityType: 'agua',
        currentReading: 200,
        prevReading: 150,
        virtual: null
      });
      expect(resultNull.consumption).toBe(50);
      expect(resultNull.isVirtual).toBe(false);

      const resultUndefined = calculateStoreConsumption({
        utilityType: 'agua',
        currentReading: 200,
        prevReading: 150,
        virtual: undefined
      });
      expect(resultUndefined.consumption).toBe(50);
      expect(resultUndefined.isVirtual).toBe(false);
    });

    it('deve aplicar fórmulas específicas de Gás (FCM e ajuste volumétrico)', () => {
      const result = calculateStoreConsumption({
        utilityType: 'gas',
        currentReading: 110,
        prevReading: 100,
        adjustment: 1.347,
        adjustmentAdd: 0,
        fcm: 1.0727
      });
      // diff = 10
      // initial = 10 * 1.347 = 13.47
      // raw = 13.47 * 1.0727 = 14.449269
      expect(result.rawConsumption).toBeCloseTo(14.449, 2);
    });

    it('deve usar o fator padrão de Gás (1.347) se adjustment for retirado (null, undefined ou 0) e NÃO zerar o consumo', () => {
      const resultNull = calculateStoreConsumption({
        utilityType: 'gas',
        currentReading: 110,
        prevReading: 100,
        adjustment: null as any
      });
      expect(resultNull.consumption).toBeGreaterThan(0);
      expect(resultNull.rawConsumption).toBeCloseTo(14.449, 2);

      const resultZero = calculateStoreConsumption({
        utilityType: 'gas',
        currentReading: 110,
        prevReading: 100,
        adjustment: 0
      });
      expect(resultZero.consumption).toBeGreaterThan(0);
      expect(resultZero.rawConsumption).toBeCloseTo(14.449, 2);
    });

    it('deve usar o fator padrão de Água/Luz (1.0) se adjustment for retirado (null, undefined ou 0) e NÃO zerar o consumo', () => {
      const resultNull = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 1200,
        prevReading: 1000,
        adjustment: null as any
      });
      expect(resultNull.consumption).toBe(200);

      const resultZero = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 1200,
        prevReading: 1000,
        adjustment: 0
      });
      expect(resultZero.consumption).toBe(200);
    });

    it('não deve inflar o consumo de Gás com adjustmentAdd (AJ+ é em R$, não m³)', () => {
      const result = calculateStoreConsumption({
        utilityType: 'gas',
        currentReading: 110,
        prevReading: 100,
        adjustment: 1.347,
        adjustmentAdd: 50, // R$ 50,00 de ajuste financeiro
        fcm: 1.0727
      });
      // O consumo medido em m³ não deve sofrer alteração pelo valor em R$
      expect(result.rawConsumption).toBeCloseTo(14.449, 2);
    });

    it('deve somar acréscimos em R$ (como AJ+ ou Fluxo) no custo final da loja', () => {
      // 10 m³ a R$ 5,00/m³ + R$ 25,00 de adicional (Aj+ ou Fluxo) = R$ 75,00
      const cost = calculateStoreCost(10, 5, 25);
      expect(cost).toBe(75);
    });

    it('deve retornar consumo 0 na 1ª leitura (prevReading = 0) em Luz, Água e Gás quando não houver Virtual, mas respeitar Virtual se informado', () => {
      const luzBase = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 666669,
        prevReading: 0,
        constant: 1,
        adjustment: 1
      });
      expect(luzBase.diff).toBe(0);
      expect(luzBase.consumption).toBe(0);

      const aguaBase = calculateStoreConsumption({
        utilityType: 'agua',
        currentReading: 18595,
        prevReading: 0
      });
      expect(aguaBase.consumption).toBe(0);

      const gasBase = calculateStoreConsumption({
        utilityType: 'gas',
        currentReading: 85237,
        prevReading: 0,
        adjustment: 1.347,
        fcm: 1.0727
      });
      expect(gasBase.consumption).toBe(0);

      // Se houver consumo virtual (ex: Sephora no 1º mês), deve faturar o virtual normalmente
      const luzVirtual = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 157438,
        prevReading: 0,
        virtual: 1633
      });
      expect(luzVirtual.consumption).toBe(1633);
      expect(luzVirtual.isVirtual).toBe(true);
    });
  });

  describe('4. Rateio Proporcional de Gás (calculateGasFactor)', () => {
    it('deve calcular o fator de rateio do gás proporcional à concessionária', () => {
      // Concessionária: 1000 m³, Medição em campo lojas: 800 m³ -> Fator = 1.25
      const factor = calculateGasFactor(1000, 800, true);
      expect(factor).toBe(1.25);
    });

    it('deve manter fator 1.0 se rateio automático de gás estiver desativado', () => {
      const factor = calculateGasFactor(1000, 800, false);
      expect(factor).toBe(1.0);
    });
  });

  describe('5. Ar-Condicionado e Área Comum (calculateCommonArea)', () => {
    it('deve calcular corretamente a Área Comum deduzindo lojas e ar-condicionado', () => {
      // Total Concessionária: 10.000 kWh, Fatura: R$ 20.000 (R$ 2,00 / kWh)
      // Lojas: 6.000 kWh (R$ 12.000)
      // Ar-condicionado: 2.500 kWh (R$ 5.000)
      // Resíduo Área Comum esperada: 1.500 kWh (15%) e R$ 3.000 (15%)
      const common = calculateCommonArea(
        10000,
        20000,
        6000,
        12000,
        2500,
        5000,
        false
      );

      expect(common.consumption).toBe(1500);
      expect(common.cost).toBe(3000);
      expect(common.consumptionPct).toBe(15.0);
      expect(common.costPct).toBe(15.0);
    });

    it('deve zerar a Área Comum para Gás quando estiver em modo 100% proporcional', () => {
      const common = calculateCommonArea(
        1000,
        5000,
        800,
        4000,
        0,
        0,
        true // isGasProportional
      );

      expect(common.consumption).toBe(0);
      expect(common.cost).toBe(0);
      expect(common.consumptionPct).toBe(0);
      expect(common.costPct).toBe(0);
    });

    it('não deve gerar valores negativos de área comum em caso de sobre-medição e deve sinalizar excedente', () => {
      const common = calculateCommonArea(100, 200, 150, 300, 0, 0, false);
      expect(common.consumption).toBe(0);
      expect(common.cost).toBe(0);
      expect(common.isOverMetered).toBe(true);
      expect(common.overMeteringConsumption).toBe(50);
      expect(common.overMeteringCost).toBe(100);
    });
  });

  describe('6. Detecção de Alertas e Auditoria (evaluateAlertSeverity)', () => {
    it('deve classificar como crítico (🚨) quando desvio da média for >= 40%', () => {
      expect(evaluateAlertSeverity(40, null)).toBe('critical');
      expect(evaluateAlertSeverity(65, 10)).toBe('critical');
    });

    it('deve classificar como crítico (🚨) quando salto MoM for >= 50%', () => {
      expect(evaluateAlertSeverity(10, 50)).toBe('critical');
      expect(evaluateAlertSeverity(5, 75)).toBe('critical');
    });

    it('deve classificar como atenção (⚠️) quando desvio da média for entre 20% e 39.9%', () => {
      expect(evaluateAlertSeverity(20, null)).toBe('warning');
      expect(evaluateAlertSeverity(35, 10)).toBe('warning');
    });

    it('deve classificar como atenção (⚠️) quando salto MoM for entre 30% e 49.9%', () => {
      expect(evaluateAlertSeverity(5, 30)).toBe('warning');
      expect(evaluateAlertSeverity(10, 45)).toBe('warning');
    });

    it('deve classificar como normal quando as variações estiverem abaixo dos limiares', () => {
      expect(evaluateAlertSeverity(15, 20)).toBe('normal');
      expect(evaluateAlertSeverity(0, 0)).toBe('normal');
    });

    it('NÃO deve alertar em variações negativas / quedas de consumo (regra mantendo apenas alertas positivos)', () => {
      expect(evaluateAlertSeverity(-30, null)).toBe('normal');
      expect(evaluateAlertSeverity(-50, -40)).toBe('normal');
      expect(evaluateAlertSeverity(-100, -100)).toBe('normal');
    });
  });

  describe('7. Consolidação Completa (calculateFullRateio)', () => {
    it('deve consolidar um rateio completo de energia com perfeição matemática', () => {
      const engine = new ApportionmentEngineService();
      const summary = engine.calculateFullRateio(
        100000, // R$ 100.000
        50000,  // 50.000 kWh -> Preço Unitário R$ 2,0000
        30000,  // Lojas: 30.000 kWh (R$ 60.000)
        10000,  // AC: 10.000 kWh (R$ 20.000)
        'luz',
        false
      );

      expect(summary.unitPrice).toBe(2.0);
      expect(summary.tenantsCost).toBe(60000);
      expect(summary.acCost).toBe(20000);
      expect(summary.commonAreaConsumption).toBe(10000);
      expect(summary.commonAreaCost).toBe(20000);
      expect(summary.tenantsCost + summary.acCost + summary.commonAreaCost).toBe(100000);
    });

    it('deve consolidar um rateio de Gás 100% proporcional e justo entre todas as lojas', () => {
      const engine = new ApportionmentEngineService();
      // Concessionária: Fatura R$ 12.000,00 e Leitura 1.500 m³ -> Tarifa R$ 8,00 / m³
      const totalBill = 12000;
      const totalConcessionariaM3 = 1500;
      const unitPrice = engine.calculateUnitPrice(totalBill, totalConcessionariaM3);
      expect(unitPrice).toBe(8.0);

      // Três lojas com consumos diferentes medidos em campo:
      // Loja A (Restaurante grande): 600 m³ brutos
      // Loja B (Lanchonete média): 350 m³ brutos
      // Loja C (Cafeteria pequena): 50 m³ brutos
      // Loja D (Loja fechada): 0 m³ brutos
      const rawStoreA = 600;
      const rawStoreB = 350;
      const rawStoreC = 50;
      const rawStoreD = 0;
      const totalRawField = rawStoreA + rawStoreB + rawStoreC + rawStoreD; // 1.000 m³

      // Fator Proporcional da rede: Concessionária (1500) / Campo (1000) = 1.50x (+50%)
      const gasFactor = engine.calculateGasFactor(totalConcessionariaM3, totalRawField, true);
      expect(gasFactor).toBe(1.5);

      // Consumo rateado de cada loja:
      const consA = rawStoreA * gasFactor; // 600 * 1.5 = 900 m³ (60% do total)
      const consB = rawStoreB * gasFactor; // 350 * 1.5 = 525 m³ (35% do total)
      const consC = rawStoreC * gasFactor; // 50 * 1.5 = 75 m³ (5% do total)
      const consD = rawStoreD * gasFactor; // 0 * 1.5 = 0 m³

      // 1. O somatório de m³ rateados deve ser rigorosamente igual ao volume da concessionária
      const totalRateadoM3 = consA + consB + consC + consD;
      expect(totalRateadoM3).toBe(totalConcessionariaM3);

      // 2. Custos calculados
      const costA = engine.calculateStoreCost(consA, unitPrice); // 900 * 8 = R$ 7.200,00
      const costB = engine.calculateStoreCost(consB, unitPrice); // 525 * 8 = R$ 4.200,00
      const costC = engine.calculateStoreCost(consC, unitPrice); // 75 * 8 = R$ 600,00
      const costD = engine.calculateStoreCost(consD, unitPrice); // 0 * 8 = R$ 0,00

      // 3. O somatório dos custos deve fechar rigorosamente em 100% da fatura (R$ 12.000,00)
      const totalDistributedCost = costA + costB + costC + costD;
      expect(totalDistributedCost).toBe(totalBill);

      // 4. Justiça e Equidade:
      // - Cada loja pagou exatamente na proporção do que consumiu em relação ao grupo:
      //   Loja A consumiu 60% do campo (600/1000) e pagou exatamente 60% da fatura (R$ 7.200 / R$ 12.000)
      //   Loja B consumiu 35% do campo (350/1000) e pagou exatamente 35% da fatura (R$ 4.200 / R$ 12.000)
      //   Loja C consumiu 5% do campo (50/1000) e pagou exatamente 5% da fatura (R$ 600 / R$ 12.000)
      // - Loja D (fechada/sem consumo) pagou R$ 0,00, sem ser onerada pela diferença da rede
      expect(costA / totalBill).toBe(rawStoreA / totalRawField);
      expect(costB / totalBill).toBe(rawStoreB / totalRawField);
      expect(costC / totalBill).toBe(rawStoreC / totalRawField);
      expect(costD).toBe(0);

      // 5. Área comum de gás em modo proporcional é 0 (sem resíduo para condomínio)
      const summary = engine.calculateFullRateio(
        totalBill,
        totalConcessionariaM3,
        totalRateadoM3,
        0,
        'gas',
        true
      );
      expect(summary.commonAreaCost).toBe(0);
      expect(summary.commonAreaConsumption).toBe(0);
    });

    it('deve transferir o consumo e custo da loja "Fora do SAP" para a Área Comum fechando 100% da fatura', () => {
      const engine = new ApportionmentEngineService();
      // Fatura de Água da Concessionária: R$ 10.000,00 e 1.000 m³ -> Tarifa R$ 10,00 / m³
      const totalBill = 10000;
      const totalConcessionariaM3 = 1000;
      const unitPrice = engine.calculateUnitPrice(totalBill, totalConcessionariaM3);
      expect(unitPrice).toBe(10.0);

      // Três lojas medidas no shopping:
      // Loja A: 400 m³ (R$ 4.000,00) - No SAP
      // Loja B: 200 m³ (R$ 2.000,00) - Fora do SAP (excludedFromBill = true)
      // Loja C: 150 m³ (R$ 1.500,00) - No SAP
      // Ar Condicionado: 50 m³ (R$ 500,00)
      const storeA = { consumption: 400, cost: 400 * unitPrice, excludedFromBill: false };
      const storeB = { consumption: 200, cost: 0, rawCost: 200 * unitPrice, excludedFromBill: true };
      const storeC = { consumption: 150, cost: 150 * unitPrice, excludedFromBill: false };
      const acConsumption = 50;
      const acCost = acConsumption * unitPrice; // R$ 500,00

      // Total a Faturar no SAP (deduzindo a loja B que está fora do SAP)
      const stores = [storeA, storeB, storeC];
      const totalDistributedConsumption = stores.reduce((acc, s) => acc + (s.excludedFromBill ? 0 : s.consumption), 0);
      const totalDistributedCost = stores.reduce((acc, s) => acc + (s.excludedFromBill ? 0 : s.cost), 0);

      expect(totalDistributedConsumption).toBe(550); // 400 + 150 (loja B excluída do SAP)
      expect(totalDistributedCost).toBe(5500); // R$ 4.000 + R$ 1.500

      // Cálculo de Área Comum considerando apenas as lojas no SAP
      const commonArea = engine.calculateCommonArea(
        totalConcessionariaM3,
        totalBill,
        totalDistributedConsumption,
        totalDistributedCost,
        acConsumption,
        acCost,
        false
      );

      // O consumo da Loja B (200 m³) e o custo da Loja B (R$ 2.000,00) foram integralmente transferidos para a Área Comum!
      // Área comum esperada:
      // Consumo = 1.000 (total) - 550 (lojas SAP) - 50 (AC) = 400 m³ (sendo 200 m³ base comum + 200 m³ da Loja B)
      // Custo = R$ 10.000 - R$ 5.500 - R$ 500 = R$ 4.000,00 (sendo R$ 2.000 base + R$ 2.000 da Loja B)
      expect(commonArea.consumption).toBe(400);
      expect(commonArea.cost).toBe(4000);

      // O somatório de (Lojas SAP + AC + Área Comum) fecha rigorosamente em 100% da fatura da concessionária
      const totalReconciled = totalDistributedCost + acCost + commonArea.cost;
      expect(totalReconciled).toBe(totalBill);
      expect(totalConcessionariaM3 - (totalDistributedConsumption + acConsumption + commonArea.consumption)).toBe(0);
    });
  });

  describe('8. Parse e Formatação Numérica pt-BR (Entrada kWh / Milhar)', () => {
    it('deve interpretar pontos de milhar corretamente (ex: BSS1..BSS4 da fatura de energia)', () => {
      const bss1 = parsePtBrNumber('994.683');
      const bss2 = parsePtBrNumber('56.890');
      const bss3 = parsePtBrNumber('44.316');
      const bss4 = parsePtBrNumber('18.880');

      expect(bss1).toBe(994683);
      expect(bss2).toBe(56890);
      expect(bss3).toBe(44316);
      expect(bss4).toBe(18880);

      const totalKwh = bss1 + bss2 + bss3 + bss4;
      expect(totalKwh).toBe(1114769);

      const unitPrice = calculateUnitPrice(786793.13, totalKwh);
      expect(unitPrice).toBeCloseTo(0.705790, 5);
    });

    it('deve interpretar múltiplos pontos de milhar e vírgula decimal corretamente', () => {
      expect(parsePtBrNumber('1.114.768')).toBe(1114768);
      expect(parsePtBrNumber('786.793,13')).toBe(786793.13);
      expect(parsePtBrNumber('162.000')).toBe(162000);
      expect(parsePtBrNumber('12,34')).toBe(12.34);
      expect(parsePtBrNumber('12.5')).toBe(12.5);
      expect(parsePtBrNumber('12.345', { preferDecimalDot: true })).toBe(12.345);
      expect(parsePtBrNumber('1.347', { preferDecimalDot: true })).toBe(1.347);
      expect(parsePtBrNumber('')).toBe(0);
    });

    it('deve respeitar meterCapacity explícita na virada de medidor fora de potência de 10', () => {
      expect(calculateReadingDifference(20, 9980, true, 10000)).toBe(40);
      expect(calculateReadingDifference(20, 4980, true, 5000)).toBe(40);
    });

    it('deve formatar números para exibição pt-BR no input', () => {
      expect(formatPtBrInput(994683)).toBe('994.683');
      expect(formatPtBrInput(56890)).toBe('56.890');
      expect(formatPtBrInput(0)).toBe('0');
      expect(formatPtBrInput(Infinity)).toBe('0');
      expect(formatPtBrInput(NaN)).toBe('0');
    });
  });

  describe('9. Proteções contra NaN, Infinity, valores negativos e centavos residuais', () => {
    it('roundCurrency arredonda corretamente centavos e protege contra NaN/Infinity/-0', () => {
      expect(roundCurrency(1.005)).toBe(1.01);
      expect(roundCurrency(-0)).toBe(0);
      expect(Object.is(roundCurrency(-0), -0)).toBe(false);
      expect(roundCurrency(NaN)).toBe(0);
      expect(roundCurrency(Infinity)).toBe(0);
    });

    it('protege todas as funções contra Infinity, NaN e leituras negativas com rollover', () => {
      expect(parsePtBrNumber(Infinity)).toBe(0);
      expect(parsePtBrNumber('.500')).toBe(0.5);
      expect(calculateUnitPrice(Infinity, 100)).toBe(0);
      expect(calculateUnitPrice(100, Infinity)).toBe(0);
      expect(calculateGasFactor(Infinity, 100, true)).toBe(1);
      expect(calculateReadingDifference(-50, 9950, true)).toBe(0);
      expect(calculateReadingDifference(0, 9950, true)).toBe(50);
      expect(calculateReadingDifference(Infinity, 100, false)).toBe(0);
      expect(calculateAirConditioningCost(Infinity, 2)).toBe(0);
      expect(calculateStoreCost(Infinity, 2, NaN)).toBe(0);

      const common = calculateCommonArea(NaN, Infinity, 10, 20, 0, 0, false);
      expect(common.consumption).toBe(0);
      expect(common.cost).toBe(0);

      expect(calculateVariationPct(Infinity, 100)).toBeNull();
    });

    it('ignora string vazia em Consumo Virtual e evita consumo negativo em virtual', () => {
      const emptyVirtual = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 1500,
        prevReading: 1000,
        virtual: '' as any
      });
      expect(emptyVirtual.isVirtual).toBe(false);
      expect(emptyVirtual.consumption).toBe(500);

      const negVirtual = calculateStoreConsumption({
        utilityType: 'luz',
        currentReading: 1500,
        prevReading: 1000,
        virtual: -50
      });
      expect(negVirtual.isVirtual).toBe(true);
      expect(negVirtual.consumption).toBe(0);
    });

    it('calculateFullRateio garante soma exata em centavos entre Lojas + AC + Área Comum com dízima', () => {
      const engine = new ApportionmentEngineService();
      const summary = engine.calculateFullRateio(1000, 300, 100, 100, 'luz', false);
      expect(summary.tenantsCost).toBe(333.33);
      expect(summary.acCost).toBe(333.33);
      expect(summary.commonAreaCost).toBe(333.34);
      expect(Number((summary.tenantsCost + summary.acCost + summary.commonAreaCost).toFixed(2))).toBe(1000);
    });
  });

});
