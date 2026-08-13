import { describe, expect, it } from 'vitest';
import { proveTotal, solveFromCandidates, VAT_RATE } from './vat';

describe('proveTotal', () => {
  it('proves a clean triple', () => {
    // 4000 + 13% = 4520
    const proof = proveTotal({ taxable: 4000, vat: 520, total: 4520 });
    expect(proof.proved).toBe(true);
    expect(proof.deviation).toBeLessThanOrEqual(1);
  });

  it('tolerates rupee rounding, which Nepali bills do constantly', () => {
    const proof = proveTotal({ taxable: 3787, vat: 492, total: 4279 });
    expect(proof.proved).toBe(true);
  });

  it('rejects a triple that does not satisfy the relation', () => {
    const proof = proveTotal({ taxable: 4000, vat: 520, total: 5200 });
    expect(proof.proved).toBe(false);
    expect(proof.note).toMatch(/fails/);
  });

  it('derives the missing member of a pair and still proves it', () => {
    const proof = proveTotal({ taxable: 4000, total: 4520 });
    expect(proof.vat).toBe(520);
    expect(proof.proved).toBe(true);
  });

  it('derives from vat and total', () => {
    const proof = proveTotal({ vat: 520, total: 4520 });
    expect(proof.taxable).toBe(4000);
    expect(proof.proved).toBe(true);
  });

  it('fills a lone total but refuses to claim proof', () => {
    const proof = proveTotal({ total: 5400 });
    expect(proof.total).toBe(5400);
    expect(proof.taxable).toBeCloseTo(5400 / 1.13, 2);
    expect(proof.proved).toBe(false);
    expect(proof.deviation).toBeNull();
  });

  it('reports nothing found when given nothing', () => {
    const proof = proveTotal({});
    expect(proof.proved).toBe(false);
    expect(proof.total).toBeNull();
  });

  it('uses the documented 13% rate', () => {
    expect(VAT_RATE).toBe(0.13);
  });
});

describe('solveFromCandidates', () => {
  it('finds the valid triple among plausible-looking noise', () => {
    // A real receipt yields many numbers: quantities, unit prices, line totals.
    const taxables = [4000, 250, 1200];
    const vats = [520, 32.5, 13];
    const totals = [4520, 4000, 99, 250];

    const proof = solveFromCandidates(taxables, vats, totals);
    expect(proof).not.toBeNull();
    expect(proof!.taxable).toBe(4000);
    expect(proof!.vat).toBe(520);
    expect(proof!.total).toBe(4520);
  });

  it('returns null when no combination satisfies the relation', () => {
    expect(solveFromCandidates([100], [50], [150])).toBeNull();
  });

  it('prefers the larger total when two combinations fit equally well', () => {
    // 100/13/113 and 1000/130/1130 both hold exactly; the grand total is larger.
    const proof = solveFromCandidates([100, 1000], [13, 130], [113, 1130]);
    expect(proof!.total).toBe(1130);
  });

  it('is not fooled by a number that is coincidentally 13% of another', () => {
    // 520 is 13% of 4000, but 9999 is not their sum, so nothing should prove.
    expect(solveFromCandidates([4000], [520], [9999])).toBeNull();
  });
});

describe('a derivation must never become its own evidence', () => {
  /**
   * Regression. A real bill photographed sideways produced a garbage total of 8. The
   * store persisted the *derived* taxable and VAT alongside it, so the next read saw
   * all three values satisfying the ratio by construction and reported "the total is
   * right" about a number nothing had confirmed.
   *
   * The rule: a triple completed from a single value is never proof. Only two or more
   * independently-read amounts make the relation evidence.
   */
  it('reports from-length 1 so callers can refuse to persist the derivation', () => {
    const proof = proveTotal({ total: 8 });
    expect(proof.from).toEqual(['total']);
    expect(proof.proved).toBe(false);
    // The convenience values exist...
    expect(proof.taxable).toBeCloseTo(8 / 1.13, 2);
    // ...but nothing about them is evidence.
    expect(proof.deviation).toBeNull();
  });

  it('would self-confirm if a derivation were fed back in', () => {
    const first = proveTotal({ total: 8 });
    const roundTripped = proveTotal({
      total: first.total,
      taxable: first.taxable,
      vat: first.vat,
    });
    // This is the trap: it passes. Which is exactly why reconcile() must not store
    // taxable/vat when `from.length < 2`.
    expect(roundTripped.proved).toBe(true);
  });

  it('still treats two independently-read amounts as real evidence', () => {
    const proof = proveTotal({ taxable: 4000, total: 4520 });
    expect(proof.from).toHaveLength(2);
    expect(proof.proved).toBe(true);
  });
});
