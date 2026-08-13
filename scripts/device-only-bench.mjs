/**
 * Measure the on-device engines alone, with the vision model taken out of the loop.
 *
 * The point is to size the dependency honestly. "How much of the OCR is Gemini" cannot be
 * answered by inspecting the code — both readers run on every bill — only by removing one and
 * counting what survives. That number decides how bad an outage, a quota wall, or a decision
 * to drop the model would actually be.
 *
 * It calls the same `readBill` the app calls, in the same browser, on the same fixtures. The
 * server route is never touched.
 *
 *   node scripts/device-only-bench.mjs [baseUrl]
 */
const BASE = process.argv[2] ?? 'http://localhost:3001';

const { default: fixtures } = await import('./fixtures/bills.json', { with: { type: 'json' } });
const { readFile } = await import('node:fs/promises');

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const target = list.find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);

let id = 0;
const pending = new Map();
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });

ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
});

await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable');
await send('Page.enable');

const evaluate = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};


const FIELD_COUNT = 4;
let passed = 0;
let checks = 0;

for (const fixture of fixtures) {
  const bytes = await readFile(new URL(`../${fixture.image}`, import.meta.url));
  const base64 = Buffer.from(bytes).toString('base64');

  process.stdout.write(`${fixture.name}`);
  const started = Date.now();

  /**
   * A fresh page per bill.
   *
   * The bench appends rows, so a run reusing the page sees the previous bill's results
   * immediately, satisfies any "is there output yet" test, and reports a number belonging to
   * the wrong image in a fraction of the real time. The first version of this script did
   * exactly that and claimed eight engine runs in six seconds.
   */
  await send('Page.navigate', { url: `${BASE}/debug/ocr` });
  await new Promise((r) => setTimeout(r, 2500));

  const got = await evaluate(`
    // Driven through the debug bench's own file input rather than by importing readBill:
    // chunk ids are not stable, and the bench already runs exactly the engines in question.
    const bin = Uint8Array.from(atob('${base64}'), (c) => c.charCodeAt(0));
    const file = new File([bin], 'bill.jpg', { type: 'image/jpeg' });
    const input = document.querySelector('input[type=file]');
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));

    /**
     * Settle on a stable row count rather than on the presence of output.
     *
     * Engine runs land one at a time over tens of seconds, so "some rows exist" is true long
     * before the bench has finished. Waiting for the count to stop changing for several
     * consecutive seconds is what actually marks the end.
     */
    let previous = -1;
    let stableFor = 0;
    for (let i = 0; i < 240; i += 1) {
      await new Promise((r) => setTimeout(r, 1000));
      const count = (document.body.textContent ?? '').match(/fields/g)?.length ?? 0;
      if (count === previous && count > 0) stableFor += 1;
      else stableFor = 0;
      previous = count;
      if (stableFor >= 6) break;
    }
    return document.body.innerText;
  `);

  const ms = Date.now() - started;
  // The bench prints one line per engine/orientation; keep the best field count it reports.
  const counts = [...String(got).matchAll(/(\d)\/4 fields/g)].map((m) => Number(m[1]));
  const best = counts.length ? Math.max(...counts) : 0;

  console.log(`  best ${best}/4 across ${counts.length} attempts in ${(ms / 1000).toFixed(0)}s`);
  checks += FIELD_COUNT;
  passed += best;
}

console.log(`\n~${passed}/${checks} fields with the model removed`);
ws.close();
process.exit(0);
