import { describe, expect, it } from 'vitest';
import { categorise, categoryFromItems, isExcludedCategory, rememberedCategory } from './categorise';
import type { BillItem, Category } from './types';

const item = (name: string, amount: number, category: Category | null): BillItem => ({
  name, guessedName: null, qty: null, rate: null, amount, category,
});

describe('the category ladder', () => {
  it('puts the user above everything', () => {
    const decision = categorise({
      typed: 'health',
      sellerName: 'Nepal Telecom',
      suggested: 'groceries',
    });
    expect(decision).toEqual({ category: 'health', source: 'typed' });
  });

  it('lets the merchant rule exclude a bill', () => {
    const decision = categorise({ sellerName: 'Nepal Telecom' });
    expect(decision.source).toBe('merchant-rule');
    expect(isExcludedCategory(decision.category)).toBe(true);
  });

  it('remembers what this shop was called last time', () => {
    const decision = categorise({
      sellerPan: '300142084',
      history: [
        { sellerPan: '300142084', category: 'groceries' },
        { sellerPan: '999999999', category: 'health' },
      ],
    });
    expect(decision).toEqual({ category: 'groceries', source: 'remembered' });
  });

  it('falls back to the model only when nothing local knows better', () => {
    expect(categorise({ suggested: 'shopping' })).toEqual({
      category: 'shopping', source: 'model',
    });
  });

  it('returns nothing rather than guessing', () => {
    expect(categorise({})).toEqual({ category: null, source: 'none' });
  });
});

describe('only the merchant rule may disqualify a bill', () => {
  /**
   * The Rule C exclusions block enrollment outright, so a guessed one costs someone a prize
   * they were entitled to. Every soft rung is filtered.
   */
  it('ignores an excluded category coming from the model', () => {
    expect(categorise({ suggested: 'excludedTelecom' as Category }).category).toBeNull();
  });

  it('ignores an excluded category coming from memory', () => {
    const decision = categorise({
      sellerPan: '300142084',
      history: [{ sellerPan: '300142084', category: 'excludedElectricity' }],
    });
    expect(decision.category).toBeNull();
  });

  it('ignores an excluded category coming from items', () => {
    expect(categoryFromItems([item('DATA PACK', 500, 'excludedTelecom' as Category)])).toBeNull();
  });

  it('still lets the user set one deliberately', () => {
    expect(categorise({ typed: 'excludedElectricity' }).category).toBe('excludedElectricity');
  });
});

describe('items vote by money, not by row count', () => {
  it('lets one expensive item outweigh two cheap ones', () => {
    // A real supermarket basket: two snacks and a hair product. Counting rows calls this
    // food; counting rupees calls it shopping, which is what it is.
    expect(categoryFromItems([
      item('CATHY ROLL', 100, 'food'),
      item('WAI WAI', 100, 'food'),
      item('STREAX PRO', 606, 'shopping'),
    ])).toBe('shopping');
  });

  it('ignores discount lines when voting', () => {
    expect(categoryFromItems([
      item('GODREJ EXPE', 228, 'shopping'),
      item('Discount', 5000, 'food'),
    ])).toBe('shopping');
  });

  it('has no opinion without categorised items', () => {
    expect(categoryFromItems([item('GODREJ EXPE', 228, null)])).toBeNull();
    expect(rememberedCategory(null, [])).toBeNull();
  });
});
