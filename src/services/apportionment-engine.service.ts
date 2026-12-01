import { Injectable } from '@angular/core';
import { UtilityType, AlertSeverity } from '../models';

export interface StoreConsumptionParams {
  utilityType: UtilityType;
  currentReading: number;
  prevReading: number;
  constant?: number;
  adjustment?: number;
  virtual?: number | null;
  adjustmentAdd?: number;
  fcm?: number;
  isRollover?: boolean;
  gasFactor?: number;
  isGasAuto?: boolean;
}

export interface StoreConsumptionResult {
  diff: number;
  rawConsumption: number;
  consumption: number;
  isVirtual: boolean;
}

export interface CommonAreaResult {
  consumption: number;
  cost: number;
  consumptionPct: number;
  costPct: number;
  isOverMetered?: boolean;
  overMeteringConsumption?: number;
  overMeteringCost?: number;
}

export interface RateioSummaryResult {
  unitPrice: number;
  totalConcessionariaBill: number;
  totalConcessionariaConsumption: number;
  tenantsConsumption: number;
  tenantsCost: number;
  acConsumption: number;
  acCost: number;
  commonAreaConsumption: number;
  commonAreaCost: number;
  gasFactor: number;
}

/**
 * Funções puras de cálculo matemático de rateio (desacopladas do Angular para fácil testabilidade)
 */

/**
 * Arredonda valores monetários para 2 casas decimais (centavos), evitando -0 e NaN/Infinity.
 */
export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Converte string numérica no padrão pt-BR (ex: "994.683", "1.114.768,50", "56,89") para number.
 * Trata ponto seguido de 3 dígitos (ex: "994.683", "56.890") ou múltiplos pontos como separador de milhar.
 */
export function parsePtBrNumber(
  raw: string | number | null | undefined,
  options?: { preferDecimalDot?: boolean }
): number {
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;

  const cleaned = String(raw).trim().replace(/[^\d.,-]/g, '');
  if (!cleaned || cleaned === '-') return 0;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  let normalized = cleaned;
  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      // Padrão pt-BR: 1.234,56
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // Padrão en-US (ex: Excel raw:false): 1,234.56
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.');
  } else if (hasDot) {
    const parts = cleaned.split('.');
    const firstPartDigits = parts[0].replace('-', '');
    if (options?.preferDecimalDot && parts.length === 2) {
      normalized = cleaned;
    } else if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && firstPartDigits !== '' && firstPartDigits !== '0')) {
      // Múltiplos pontos (ex: 1.114.768) ou ponto único seguido de exatamente 3 dígitos (ex: 994.683, 56.890, exceto 0.xxx e .xxx)
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const parsed = parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Formata número para exibição em input pt-BR (ex: 994683 -> "994.683", 1234.5 -> "1.234,5").
 */
export function formatPtBrInput(value: number | null | undefined, maxDecimals: number = 4): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return '0';
  return num.toLocaleString('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
}

export function calculateUnitPrice(totalBillAmount: number, totalConsumption: number): number {
  if (!Number.isFinite(totalBillAmount) || !Number.isFinite(totalConsumption) || totalConsumption <= 0 || totalBillAmount <= 0) {
    return 0;
  }
  return totalBillAmount / totalConsumption;
}

export function calculateReadingDifference(
  currentReading: number,
  prevReading: number,
  isRollover: boolean = false,
  meterCapacity?: number
): number {
  const curr = Number(currentReading);
  const prev = Number(prevReading);

  // Regra de 1ª Leitura / Mês-Base: sem leitura anterior válida (> 0), o ponteiro acumulado do medidor
  // serve apenas como referência inicial para o próximo mês e nunca deve ser cobrado como consumo.
  // Leituras inválidas (NaN/Infinity/negativas) também retornam 0.
  if (!Number.isFinite(curr) || !Number.isFinite(prev) || prev <= 0 || curr < 0) {
    return 0;
  }

  if (isRollover && curr < prev && prev > 0) {
    const digitsCount = Math.max(3, Math.floor(Math.abs(prev)).toString().length);
    const digitsBase =
      meterCapacity && Number.isFinite(meterCapacity) && meterCapacity > prev
        ? meterCapacity
        : Math.pow(10, digitsCount);
    return Math.max(0, (digitsBase - prev) + curr);
  }

  const diff = curr - prev;
  return diff < 0 ? 0 : diff;
}

/**
 * Identifica registros históricos antigos em que a leitura inteira do relógio (odômetro)
 * foi gravada por engano como consumo mensal (sem leitura anterior e sem override virtual).
 */
export function isLikelyOdometerAsConsumption(
  reading: number,
  consumption: number,
  constant: number = 1,
  adjustment: number = 1,
  fcm: number = 1,
  hasVirtual: boolean = false
): boolean {
  if (hasVirtual) return false;
  const rd = Number(reading) || 0;
  const cons = Number(consumption) || 0;
  if (rd <= 50 || cons <= 0) return false;
  const c = constant > 0 ? constant : 1;
  const adj = adjustment > 0 ? adjustment : 1;
  const mfcm = fcm > 0 ? fcm : 1;
  const expectedFullOdometer = rd * c * adj * mfcm;
  return Math.abs(cons - expectedFullOdometer) <= Math.max(0.05, expectedFullOdometer * 0.002);
}

export function calculateGasFactor(
  gasConcessionaria: number, 
  totalRawGas: number, 
  isGasAuto: boolean = true
): number {
  if (
    isGasAuto &&
    Number.isFinite(gasConcessionaria) &&
    Number.isFinite(totalRawGas) &&
    gasConcessionaria > 0 &&
    totalRawGas > 0
  ) {
    return gasConcessionaria / totalRawGas;
  }
  return 1.0;
}

export function calculateStoreConsumption(params: StoreConsumptionParams): StoreConsumptionResult {
  const {
    utilityType,
    currentReading,
    prevReading,
    isRollover = false,
    gasFactor = 1.0,
    isGasAuto = false
  } = params;

  const constNum = Number(params.constant);
  const constant = (Number.isFinite(constNum) && constNum > 0) ? constNum : 1.0;

  const adjNum = Number(params.adjustment);
  const fcmNum = Number(params.fcm);

  let adjustment: number;
  let fcm: number;

  if (utilityType === 'gas') {
    adjustment = (Number.isFinite(adjNum) && adjNum > 0) ? adjNum : 1.347;
    fcm = (Number.isFinite(fcmNum) && fcmNum > 0) ? fcmNum : 1.0727;
  } else {
    adjustment = (Number.isFinite(adjNum) && adjNum > 0) ? adjNum : 1.0;
    fcm = 1.0;
  }

  const rawVirtual = params.virtual;
  const virtualNum = Number(rawVirtual);
  const hasVirtual =
    rawVirtual !== undefined &&
    rawVirtual !== null &&
    String(rawVirtual).trim() !== '' &&
    Number.isFinite(virtualNum);

  let diff = 0;
  let rawConsumption = 0;

  if (hasVirtual) {
    rawConsumption = Math.max(0, virtualNum);
  } else {
    diff = calculateReadingDifference(currentReading, prevReading, isRollover);

    if (utilityType === 'gas') {
      const initial = diff * adjustment;
      rawConsumption = initial * fcm;
    } else {
      rawConsumption = diff * constant * adjustment;
    }
  }

  let consumption = rawConsumption;
  if (utilityType === 'gas' && isGasAuto && Number.isFinite(gasFactor) && gasFactor > 0) {
    consumption = rawConsumption * gasFactor;
  }

  return {
    diff,
    rawConsumption,
    consumption,
    isVirtual: hasVirtual
  };
}

export function calculateStoreCost(consumption: number, unitPrice: number, additionalCost: number = 0): number {
  const safeCons = Number.isFinite(consumption) && consumption > 0 ? consumption : 0;
  const safePrice = Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : 0;
  const safeAdd = Number.isFinite(additionalCost) ? additionalCost : 0;
  const base = safeCons * safePrice;
  return base + safeAdd;
}

export function calculateAirConditioningCost(acConsumption: number, unitPrice: number): number {
  if (!Number.isFinite(acConsumption) || !Number.isFinite(unitPrice) || acConsumption <= 0 || unitPrice <= 0) {
    return 0;
  }
  return acConsumption * unitPrice;
}

export function calculateCommonArea(
  totalConcessionariaConsumption: number,
  totalConcessionariaBill: number,
  tenantsConsumption: number,
  tenantsCost: number,
  acConsumption: number = 0,
  acCost: number = 0,
  isGasProportional: boolean = false
): CommonAreaResult {
  if (isGasProportional) {
    return {
      consumption: 0,
      cost: 0,
      consumptionPct: 0,
      costPct: 0,
      isOverMetered: false,
      overMeteringConsumption: 0,
      overMeteringCost: 0
    };
  }

  const safeTotalCons = Number.isFinite(totalConcessionariaConsumption) ? totalConcessionariaConsumption : 0;
  const safeTotalBill = Number.isFinite(totalConcessionariaBill) ? totalConcessionariaBill : 0;
  const safeTenantsCons = Number.isFinite(tenantsConsumption) ? tenantsConsumption : 0;
  const safeTenantsCost = Number.isFinite(tenantsCost) ? tenantsCost : 0;
  const safeAcCons = Number.isFinite(acConsumption) ? acConsumption : 0;
  const safeAcCost = Number.isFinite(acCost) ? acCost : 0;

  const remainingConsumption = safeTotalCons - safeTenantsCons - safeAcCons;
  const remainingCost = safeTotalBill - safeTenantsCost - safeAcCost;

  const safeConsumption = Math.max(0, Number(remainingConsumption.toFixed(4)));
  const safeCost = Math.max(0, Number(remainingCost.toFixed(2)));

  const overMeteringConsumption = remainingConsumption < -0.0001
    ? Number(Math.abs(remainingConsumption).toFixed(4))
    : 0;
  const overMeteringCost = remainingCost < -0.01
    ? Number(Math.abs(remainingCost).toFixed(2))
    : 0;
  const isOverMetered = overMeteringConsumption > 0 || overMeteringCost > 0;

  const consumptionPct = safeTotalCons > 0 
    ? Number(((safeConsumption / safeTotalCons) * 100).toFixed(2)) 
    : 0;
  const costPct = safeTotalBill > 0 
    ? Number(((safeCost / safeTotalBill) * 100).toFixed(2)) 
    : 0;

  return {
    consumption: safeConsumption,
    cost: safeCost,
    consumptionPct,
    costPct,
    isOverMetered,
    overMeteringConsumption,
    overMeteringCost
  };
}

export function calculateVariationPct(current: number, baseline: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(baseline) || baseline <= 0) return null;
  return ((current - baseline) / baseline) * 100;
}

export function evaluateAlertSeverity(diffAvgPct: number, momPct: number | null): AlertSeverity {
  if (diffAvgPct >= 40 || (momPct !== null && momPct >= 50)) {
    return 'critical';
  }
  if (diffAvgPct >= 20 || (momPct !== null && momPct >= 30)) {
    return 'warning';
  }
  return 'normal';
}

@Injectable({
  providedIn: 'root'
})
export class ApportionmentEngineService {
  calculateUnitPrice = calculateUnitPrice;
  calculateReadingDifference = calculateReadingDifference;
  calculateGasFactor = calculateGasFactor;
  calculateStoreConsumption = calculateStoreConsumption;
  calculateStoreCost = calculateStoreCost;
  calculateAirConditioningCost = calculateAirConditioningCost;
  calculateCommonArea = calculateCommonArea;
  calculateVariationPct = calculateVariationPct;
  evaluateAlertSeverity = evaluateAlertSeverity;

  /**
   * Consolidação geral do rateio de um mês
   */
  calculateFullRateio(
    totalBill: number,
    totalConsumption: number,
    tenantsConsumption: number,
    acConsumption: number,
    utilityType: UtilityType,
    isGasAuto: boolean
  ): RateioSummaryResult {
    const unitPrice = calculateUnitPrice(totalBill, totalConsumption);
    const tenantsCost = roundCurrency(
      Number.isFinite(tenantsConsumption) && tenantsConsumption > 0 ? tenantsConsumption * unitPrice : 0
    );
    const acCost = roundCurrency(calculateAirConditioningCost(acConsumption, unitPrice));
    const isGasProportional = utilityType === 'gas' && isGasAuto;

    const commonArea = calculateCommonArea(
      totalConsumption,
      totalBill,
      tenantsConsumption,
      tenantsCost,
      acConsumption,
      acCost,
      isGasProportional
    );

    return {
      unitPrice,
      totalConcessionariaBill: totalBill,
      totalConcessionariaConsumption: totalConsumption,
      tenantsConsumption,
      tenantsCost,
      acConsumption,
      acCost,
      commonAreaConsumption: commonArea.consumption,
      commonAreaCost: commonArea.cost,
      gasFactor: isGasProportional ? calculateGasFactor(totalConsumption, tenantsConsumption, true) : 1.0
    };
  }
}
