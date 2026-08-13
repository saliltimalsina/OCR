/**
 * Measure the model reader against bills whose correct values are known.
 *
 * "The OCR is shit" and "the OCR is fine" were both true at different moments and neither
 * was measurable, because every judgement came from one photo scanned by hand. This runs a
 * whole fixture set through the real `/api/extract` route and prints a per-field table, so a
 * prompt change can be shown to help rather than argued about.
 *
 * It paces itself, because the real allowance is not knowable from here. Google stopped
 * publishing per-model free-tier figures — they are per *project* rather than per key, and
 * only visible at aistudio.google.com/rate-limit. What is measurable: `gemini-flash-latest`
 * reports `limit: 20` and then stays shut for the rest of the day even though its own error
 * promises `retry in 58s`, and `gemini-2.0-flash` reports `limit: 0`. So the bench honours
 * `retry-after`, gives up after four attempts, and spaces requests out — hammering a closed
 * window cannot open it, and each failed attempt still counts against the quota.
 *
 *   node scripts/model-bench.mjs [baseUrl]
 *
 * Fixtures live in `scripts/fixtures/bills.json`: an image path plus the values a human read
 * off the paper. Add a bill whenever one reads badly; that is how the set earns its keep.
 */

const BASE = process.argv[2] ?? 'http://localhost:3001';

const { default: fixtures } = await import('./fixtures/bills.json', {
  with: { type: 'json' },
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Compare the way a person would: separators and case are not mistakes. */
const looseEqual = (got, want) => {
  if (want === null || want === undefined) return got === null || got === undefined;
  if (got === null || got === undefined) return false;
  if (typeof want === 'number') return Math.abs(Number(got) - want) < 0.01;
  const norm = (v) => String(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return norm(got) === norm(want);
};

const FIELDS = ['sellerPan', 'billNo', 'billDate', 'total'];

async function readOnce(file) {
  // Fixture paths are repo-relative so the set survives a /tmp wipe — macOS cleared the
  // originals mid-session and every read failed with an empty response that looked exactly
  // like a rate limit.
  const { readFile } = await import('node:fs/promises');
  const bytes = await readFile(new URL(`../${file}`, import.meta.url));
  const form = new FormData();
  form.append('image', new Blob([bytes], { type: 'image/jpeg' }), 'bill.jpg');

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(`${BASE}/api/extract`, { method: 'POST', body: form });
    const body = await response.json().catch(() => ({}));

    if (response.ok) return body;

    if (response.status === 429) {
      // The server passes Google's own figure through; trust it over a guess.
      const seconds = Number(body.retryAfter ?? response.headers.get('retry-after') ?? 30);
      process.stdout.write(` (rate-limited, waiting ${seconds}s)`);
      await wait((seconds + 2) * 1000);
      continue;
    }
    return { error: body.error ?? `http-${response.status}`, detail: body.detail };
  }
  return { error: 'rate-limited-throughout' };
}

let totalChecks = 0;
let passed = 0;
const rows = [];

for (const fixture of fixtures) {
  process.stdout.write(`reading ${fixture.name}`);
  const started = Date.now();
  const result = await readOnce(fixture.image);
  const ms = Date.now() - started;

  if (result.error) {
    console.log(`  ${result.error}`);
    rows.push({ name: fixture.name, error: result.error });
    continue;
  }

  const got = result.fields ?? {};
  const marks = FIELDS.map((field) => {
    const ok = looseEqual(got[field], fixture.expect[field]);
    totalChecks += 1;
    if (ok) passed += 1;
    return { field, ok, got: got[field] ?? null, want: fixture.expect[field] ?? null };
  });

  console.log(`  ${marks.filter((m) => m.ok).length}/${FIELDS.length} in ${ms}ms`);
  for (const mark of marks) {
    const label = `${mark.ok ? '  ok  ' : '  MISS'} ${mark.field.padEnd(10)}`;
    console.log(
      mark.ok
        ? `${label} ${String(mark.got)}`
        : `${label} got ${JSON.stringify(mark.got)}  want ${JSON.stringify(mark.want)}`,
    );
  }
  // Items are scored separately: the sum closing is the claim that matters, because it is what
  // makes the table evidence about the total rather than decoration.
  if (fixture.expect.itemsSum !== undefined) {
    const items = (got.items ?? []).filter((i) => (i.amount ?? 0) > 0);
    const sum = Math.round(items.reduce((t, i) => t + (i.amount ?? 0), 0) * 100) / 100;
    const closes = Math.abs(sum - fixture.expect.itemsSum) < 2;
    totalChecks += 1;
    if (closes) passed += 1;
    console.log(
      `  ${closes ? 'ok  ' : 'MISS'} items      ${(got.items ?? []).length} rows, sum ${sum}` +
      (closes ? ' — adds up to the total' : ` want ${fixture.expect.itemsSum}`),
    );
    for (const i of got.items ?? []) {
      console.log(`         ${String(i.name).padEnd(16)} ${String(i.amount ?? '—').padStart(8)}  ${i.guessedName ?? ''}`);
    }
  }

  if (result.discarded?.length) {
    console.log(`       discarded by the evidence gate: ${result.discarded.join(', ')}`);
  }
  if (got.handwritten) console.log('       model reports handwriting');

  rows.push({ name: fixture.name, marks });

  // Stay inside 20/min with room to spare; a bench that trips the limit measures the limit.
  await wait(3500);
}

console.log(`\n${passed}/${totalChecks} fields correct across ${fixtures.length} bills`);

const brokeDown = rows.filter((r) => r.error);
if (brokeDown.length) {
  console.log(`${brokeDown.length} bill(s) never read: ${brokeDown.map((r) => r.name).join(', ')}`);
}
process.exit(passed === totalChecks ? 0 : 1);
