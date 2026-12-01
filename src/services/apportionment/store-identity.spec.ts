import { describe, it, expect } from 'vitest';
import { Store } from '../../models';
import {
  normalizeLuc,
  normalizeContract,
  normalizeStoreName,
  isStoreActiveInMonth,
  isStoreHiddenFromTech,
  createEmptyHiddenRegistry,
  setStoreHiddenForUtility,
  generateUUID,
  isSameStoreIdentity,
  shouldInheritHiddenFromTechPure,
  buildHiddenFromTechPayloadPure
} from './store-identity';

function makeStore(overrides: Partial<Store> = {}): Store {
  return {
    id: 's1',
    luc: 'L-101',
    contrato: '0010423',
    name: 'Zara Moda Ltda',
    active: true,
    usesLuz: true,
    usesAgua: false,
    usesGas: false,
    ...overrides
  };
}

describe('store-identity pure functions', () => {
  it('normalizeLuc normalizes prefixes, accents, and punctuation', () => {
    expect(normalizeLuc('L-101')).toBe('101');
    expect(normalizeLuc('LUC 101')).toBe('101');
    expect(normalizeLuc('DEPÓSITO 12A')).toBe('deposito12a');
    expect(normalizeLuc(null)).toBe('');
  });

  it('normalizeContract strips punctuation and leading zeros', () => {
    expect(normalizeContract('0010.423-9')).toBe('104239');
    expect(normalizeContract(undefined)).toBe('');
  });

  it('normalizeStoreName removes accents and corporate suffixes', () => {
    expect(normalizeStoreName('Café & Sabor Comércio Ltda')).toBe('cafe sabor');
    expect(normalizeStoreName('Loja Zara S/A')).toBe('zara');
  });

  it('isStoreActiveInMonth respects explicit list, active flag, and future deactivatedAt', () => {
    expect(isStoreActiveInMonth(makeStore({ active: false }), '2026-10', true)).toBe(true);
    expect(isStoreActiveInMonth(makeStore({ active: true }), '2026-10', false)).toBe(true);
    expect(isStoreActiveInMonth(makeStore({ active: false, deactivatedAt: '2026-11' }), '2026-10', false)).toBe(true);
    expect(isStoreActiveInMonth(makeStore({ active: false, deactivatedAt: '2026-10' }), '2026-10', false)).toBe(false);
  });

  it('isStoreHiddenFromTech isolates utilities and falls back to legacy hiddenFromTech', () => {
    const store = makeStore({ hiddenFromTechLuz: true, hiddenFromTechAgua: false, hiddenFromTech: true });
    expect(isStoreHiddenFromTech(store, 'luz')).toBe(true);
    expect(isStoreHiddenFromTech(store, 'agua')).toBe(false);
    expect(isStoreHiddenFromTech(store, 'gas')).toBe(true);
    expect(isStoreHiddenFromTech(null, 'luz')).toBe(false);
  });

  it('createEmptyHiddenRegistry returns empty sets for all 3 utilities', () => {
    expect(createEmptyHiddenRegistry()).toEqual({
      luz: { lucs: [], contratos: [] },
      agua: { lucs: [], contratos: [] },
      gas: { lucs: [], contratos: [] }
    });
  });

  it('setStoreHiddenForUtility updates only target utility and clears legacy global flag', () => {
    const base = makeStore({ hiddenFromTech: true });
    const updated = setStoreHiddenForUtility(base, false, 'agua');
    expect(updated.hiddenFromTech).toBeUndefined();
    expect(updated.hiddenFromTechLuz).toBe(true);
    expect(updated.hiddenFromTechAgua).toBe(false);
    expect(updated.hiddenFromTechGas).toBe(true);

    const allHidden = setStoreHiddenForUtility(makeStore(), true);
    expect(allHidden.hiddenFromTech).toBe(true);
    expect(allHidden.hiddenFromTechLuz).toBe(true);
    expect(allHidden.hiddenFromTechAgua).toBe(true);
    expect(allHidden.hiddenFromTechGas).toBe(true);
  });

  it('generateUUID returns non-empty unique identifiers', () => {
    const a = generateUUID();
    const b = generateUUID();
    expect(a.length).toBeGreaterThan(8);
    expect(a).not.toBe(b);
  });

  it('isSameStoreIdentity matches by contract or normalized name and rejects blank identity', () => {
    const existing = makeStore({ contrato: '0010423', name: 'Zara Moda Ltda' });
    expect(isSameStoreIdentity(existing, '10423', 'outra coisa')).toBe(true);
    expect(isSameStoreIdentity(existing, '99999', 'zara moda')).toBe(true);
    expect(isSameStoreIdentity(existing, '99999', 'burger king')).toBe(false);
    expect(isSameStoreIdentity(existing, '', '')).toBe(false);
  });

  it('shouldInheritHiddenFromTechPure checks registry and existing utility stores', () => {
    const reg = createEmptyHiddenRegistry();
    reg.luz.contratos.push('10423');
    expect(shouldInheritHiddenFromTechPure('luz', 'L-999', '0010423', [], reg)).toBe(true);
    expect(shouldInheritHiddenFromTechPure('agua', 'L-999', '0010423', [], reg)).toBe(false);

    const hiddenStore = makeStore({ usesAgua: true, hiddenFromTechAgua: true });
    expect(shouldInheritHiddenFromTechPure('agua', 'L-101', '99999', [hiddenStore], createEmptyHiddenRegistry())).toBe(true);
  });

  it('buildHiddenFromTechPayloadPure builds v2 payload per utility', () => {
    const reg = createEmptyHiddenRegistry();
    reg.gas.lucs.push('202');
    const stores = [
      makeStore({ id: '1', luc: 'L-101', contrato: '0010423', usesLuz: true, hiddenFromTechLuz: true }),
      makeStore({ id: '2', luc: 'L-101', contrato: '0099999', usesLuz: true, hiddenFromTechLuz: false })
    ];
    const payload = buildHiddenFromTechPayloadPure(stores, reg);
    expect(payload.version).toBe(2);
    expect(payload.byUtility.luz.hiddenIds).toEqual(['1']);
    expect(payload.byUtility.luz.hiddenContratos).toEqual(['10423']);
    // L-101 has a visible sibling in luz, so luc '101' is not globally hidden
    expect(payload.byUtility.luz.hiddenLucs).toEqual([]);
    expect(payload.byUtility.gas.hiddenLucs).toEqual(['202']);
  });
});
