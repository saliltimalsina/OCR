import { describe, expect, it } from 'vitest';
import { extractCouponNumbers, parseWinners, WinnersParseError } from './parse';

/**
 * Shaped after the real published results: two draw blocks, coupon numbers in
 * Devanagari, BS dates for the eligible period, publish date and claim deadline.
 * Replace with saved real markup once a page has been captured.
 */
const samplePage = `
<html><body>
  <h1>करदाता प्रोत्साहन उपहार कार्यक्रम</h1>
  <section>
    <h2>बम्पर पुरस्कार</h2>
    <p>योग्य कारोबार मितिहरू: वि.सं. २०८३ श्रावण १ देखि वि.सं. २०८३ श्रावण १५</p>
    <p>प्रकाशित वि.सं. २०८३ श्रावण २२, ०९:२७</p>
    <p>दाबी गर्ने अन्तिम समय वि.सं. २०८३ भाद्र ६, ०९:२७</p>
    <p>आर्थिक वर्ष २०८३-८४</p>
    <table><tr><td>१</td><td>००७३१५२५४४९३</td></tr></table>
  </section>
  <section>
    <h2>दैनिक पुरस्कार</h2>
    <p>योग्य कारोबार मितिहरू: वि.सं. २०८३ श्रावण १ देखि वि.सं. २०८३ श्रावण १५</p>
    <p>प्रकाशित वि.सं. २०८३ श्रावण २२, ०९:२६</p>
    <p>दाबी गर्ने अन्तिम समय वि.सं. २०८३ भाद्र ६, ०९:२६</p>
    <p>आर्थिक वर्ष २०८३-८४</p>
    <table>
      <tr><td>१</td><td>००७७५५५९०६७०</td></tr>
      <tr><td>२</td><td>००२९२८८१७८११</td></tr>
      <tr><td>३</td><td>००३०६६७७९५८९</td></tr>
    </table>
  </section>
</body></html>
`;

describe('extractCouponNumbers', () => {
  it('reads Devanagari coupon numbers as ASCII', () => {
    expect(extractCouponNumbers('००७३१५२५४४९३')).toEqual(['007315254493']);
  });

  it('reads ASCII coupon numbers, as printed on the generated coupon', () => {
    expect(extractCouponNumbers('023862257927')).toEqual(['023862257927']);
  });

  it('deduplicates', () => {
    expect(extractCouponNumbers('००७३१५२५४४९३ 007315254493')).toEqual(['007315254493']);
  });

  it('ignores a 12-digit window inside a longer number', () => {
    expect(extractCouponNumbers('1234567890123456')).toEqual([]);
  });

  it('ignores shorter numbers like PANs and phone numbers', () => {
    expect(extractCouponNumbers('PAN 136692342 Phone 9840171882')).toEqual([]);
  });
});

describe('parseWinners', () => {
  it('finds every winning coupon across all draws', () => {
    const { allWinners } = parseWinners(samplePage);
    expect(allWinners).toContain('007315254493');
    expect(allWinners).toContain('002928817811');
    expect(allWinners).toHaveLength(4);
  });

  it('splits the page into draw blocks by category', () => {
    const { draws } = parseWinners(samplePage);
    expect(draws.map((d) => d.category)).toEqual(['bumper', 'daily']);
  });

  it('keeps each draw’s winners with that draw', () => {
    const { draws } = parseWinners(samplePage);
    expect(draws[0].winners).toEqual(['007315254493']);
    expect(draws[1].winners).toHaveLength(3);
  });

  it('reads the fiscal year', () => {
    expect(parseWinners(samplePage).draws[0].fiscalYear).toBe('2083-84');
  });

  it('reads the BS dates in published order', () => {
    const [bumper] = parseWinners(samplePage).draws;
    expect(bumper.periodFrom).toContain('श्रावण');
    expect(bumper.publishedAtBs).toContain('श्रावण');
    expect(bumper.claimByBs).toContain('भाद्र');
  });

  it('reads a Devanagari year, not just an ASCII one', () => {
    // Regression: a `२०\d{2}` pattern never fires, because \d is ASCII-only — so
    // every date silently came back null on the real markup.
    const page =
      '<html><body>' + 'x'.repeat(300) +
      ' प्रकाशित वि.सं. २०८३ श्रावण २२ ००७३१५२५४४९३ </body></html>';
    expect(parseWinners(page).draws[0].periodFrom).toBe('२०८३ श्रावण २२');
  });

  it('gives each draw a stable id across re-fetches', () => {
    const first = parseWinners(samplePage).draws.map((d) => d.id);
    const second = parseWinners(samplePage).draws.map((d) => d.id);
    expect(first).toEqual(second);
    expect(new Set(first).size).toBe(first.length);
  });

  it('throws rather than reporting an empty list', () => {
    // A silent empty result would render as "you didn't win", which is the worst
    // possible way for a broken parser to fail.
    const noCoupons = samplePage.replace(/[०-९]{12}/g, 'XXXX');
    expect(() => parseWinners(noCoupons)).toThrow(WinnersParseError);
  });

  it('throws on a truncated response', () => {
    expect(() => parseWinners('<html></html>')).toThrow(WinnersParseError);
  });

  it('still recovers the winners list when block structure is unrecognised', () => {
    const flat = '<html><body>' + 'x'.repeat(300) + ' ००७३१५२५४४९३ ००२९२८८१७८११ </body></html>';
    const { draws, allWinners } = parseWinners(flat);
    expect(allWinners).toHaveLength(2);
    expect(draws).toHaveLength(1);
    expect(draws[0].category).toBe('unknown');
  });
});
