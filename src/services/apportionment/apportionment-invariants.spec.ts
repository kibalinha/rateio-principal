import { describe, it, expect } from 'vitest';
import {
  calculateReadingDifference,
  calculateStoreConsumption,
  calculateStoreCost,
  calculateCommonArea,
  ApportionmentEngineService
} from '../apportionment-engine.service';

describe('Apportionment invariants (rollover & exact utility bill sum)', () => {
  const engine = new ApportionmentEngineService();

  it('handles 4-digit, 5-digit, and 6-digit mechanical meter rollovers', () => {
    expect(calculateReadingDifference(50, 9950, true)).toBe(100);
    expect(calculateReadingDifference(25, 99980, true)).toBe(45);
    expect(calculateReadingDifference(150, 998500, true)).toBe(1650);

    const storeCons = calculateStoreConsumption({
      utilityType: 'agua',
      currentReading: 50,
      prevReading: 9950,
      constant: 2,
      adjustment: 1,
      isRollover: true
    });
    expect(storeCons.diff).toBe(100);
    expect(storeCons.consumption).toBe(200);
  });

  it('guarantees exact utility bill sum with cent residue attributed to administration (common area)', () => {
    // Utility bill with repeating decimal unit price: R$ 1000.00 / 300 m³ = 3.333333...
    const totalBill = 1000.00;
    const totalConsumption = 300;
    const unitPrice = totalBill / totalConsumption;

    const storeA = Number(calculateStoreCost(100, unitPrice).toFixed(2)); // 333.33
    const storeB = Number(calculateStoreCost(100, unitPrice).toFixed(2)); // 333.33
    const tenantsCost = Number((storeA + storeB).toFixed(2)); // 666.66

    const common = calculateCommonArea(
      totalConsumption,
      totalBill,
      200,
      tenantsCost,
      0,
      0,
      false
    );

    // Common area (administration) absorbs the 1-cent rounding residue: 333.34
    expect(common.cost).toBe(333.34);
    expect(Number((tenantsCost + common.cost).toFixed(2))).toBe(totalBill);

    const full = engine.calculateFullRateio(totalBill, totalConsumption, 200, 50, 'luz', false);
    expect(Number((full.tenantsCost + full.acCost + full.commonAreaCost).toFixed(2))).toBe(totalBill);
  });
});
