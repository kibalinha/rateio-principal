import { describe, it, expect } from 'vitest';
import { Store } from '../../models';
import { createEmptyHiddenRegistry } from './store-identity';
import {
  hasAnyMonthlyListForType,
  computeMonthlyImportPlanPure
} from './monthly-import-plan';

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    id: 's1',
    luc: 'L-101',
    contrato: '10423',
    name: 'Zara Moda',
    active: true,
    usesLuz: true,
    usesAgua: false,
    usesGas: false,
    ...overrides
  };
}

describe('monthly-import-plan pure functions', () => {
  it('hasAnyMonthlyListForType checks utility-prefixed keys', () => {
    expect(hasAnyMonthlyListForType('luz', { 'luz_2026-10': ['s1'] })).toBe(true);
    expect(hasAnyMonthlyListForType('agua', { 'luz_2026-10': ['s1'] })).toBe(false);
  });

  it('computeMonthlyImportPlanPure maintains existing, ignores duplicates, and adds brand-new stores', () => {
    const s1 = makeStore({ id: 's1', luc: 'L-101', contrato: '10423', name: 'Zara Moda' });
    const plan = computeMonthlyImportPlanPure({
      currentList: [s1],
      monthlyLists: { 'luz_2026-09': ['s1'] },
      items: [
        { luc: 'L-101', contrato: '10423', name: 'Zara Moda' },
        { luc: 'L-101', contrato: '10423', name: 'Zara Moda' },
        { luc: 'L-102', contrato: '20001', name: 'Nike Store' }
      ],
      type: 'luz',
      referenceMonth: '2026-10',
      inactivateMissing: false,
      hiddenRegistry: createEmptyHiddenRegistry()
    });

    expect(plan.result.maintainedCount).toBe(1);
    expect(plan.result.duplicateRowsIgnored).toBe(1);
    expect(plan.result.newCount).toBe(1);
    expect(plan.preview.rowActions).toEqual(['maintained', 'duplicate', 'new']);
    expect(plan.monthStoreIds).toHaveLength(2);
    expect(plan.nextList).toHaveLength(2);
  });

  it('computeMonthlyImportPlanPure handles replacement and protects stores present in future months', () => {
    const oldStore = makeStore({ id: 's1', luc: 'L-101', contrato: '100', name: 'Old Shop', usesLuz: true });
    const missingFuture = makeStore({ id: 's2', luc: 'L-202', contrato: '200', name: 'Future Shop', usesLuz: true });
    const plan = computeMonthlyImportPlanPure({
      currentList: [oldStore, missingFuture],
      monthlyLists: {
        'luz_2026-09': ['s1', 's2'],
        'luz_2026-11': ['s2']
      },
      items: [
        { luc: 'L-101', contrato: '999', name: 'New Tenant' }
      ],
      type: 'luz',
      referenceMonth: '2026-10',
      inactivateMissing: true,
      hiddenRegistry: createEmptyHiddenRegistry()
    });

    expect(plan.result.replacements).toHaveLength(1);
    expect(plan.result.replacements[0].oldName).toBe('Old Shop');
    expect(plan.result.replacements[0].newName).toBe('New Tenant');

    const updatedOld = plan.nextList.find(s => s.id === 's1');
    const updatedFuture = plan.nextList.find(s => s.id === 's2');
    expect(updatedOld?.active).toBe(false);
    expect(updatedFuture?.active).toBe(true);
    expect(plan.preview.missingStores[0].protectedByFutureMonth).toBe(true);
  });

  it('computeMonthlyImportPlanPure reactivates previously inactive store in the same utility', () => {
    const inactive = makeStore({ id: 's1', luc: 'L-101', contrato: '10423', name: 'Zara Moda', active: false, usesLuz: true });
    const plan = computeMonthlyImportPlanPure({
      currentList: [inactive],
      monthlyLists: { 'luz_2026-08': ['s1'] },
      items: [{ luc: 'L-101', contrato: '10423', name: 'Zara Moda' }],
      type: 'luz',
      referenceMonth: '2026-10',
      inactivateMissing: false,
      hiddenRegistry: createEmptyHiddenRegistry()
    });

    expect(plan.result.reactivatedCount).toBe(1);
    expect(plan.preview.rowActions).toEqual(['reactivated']);
    expect(plan.nextList[0].active).toBe(true);
  });
});
