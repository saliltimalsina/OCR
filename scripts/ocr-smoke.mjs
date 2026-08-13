/**
 * Prove the OCR path actually runs.
 *
 * The e2e suite exercises manual entry, which never touches Tesseract. This drives
 * the real pipeline instead: a receipt image goes into the file input, and we check
 * that prepareImage → createBillFromCapture → recognise → extractFields →
 * applyExtraction lands the four fields in IndexedDB.
 *
 *   node scripts/ocr-smoke.mjs <baseUrl> <absolute path to a receipt image>
 */
const BASE = process.argv[2] ?? 'http://localhost:3000';
const IMAGE = process.argv[3];

if (!IMAGE) {
  console.error('usage: node scripts/ocr-smoke.mjs <baseUrl> <imagePath>');
  process.exit(2);
}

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

const logs = [];
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.method === 'Runtime.exceptionThrown') {
    logs.push(`exception: ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`);
  }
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
await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: 414, height: 900, deviceScaleFactor: 1, mobile: true,
});

const evaluate = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  }
  return result.value;
};

const goto = async (path) => {
  await send('Page.navigate', { url: `${BASE}${path}` });
  await new Promise((r) => setTimeout(r, 2000));
};

// Fresh database so the assertions can't pass on leftovers.
await goto('/');
await evaluate(`
  await new Promise((res) => {
    const r = indexedDB.deleteDatabase('bill');
    r.onsuccess = res; r.onerror = res; r.onblocked = res;
  });
  return true;
`);

await goto('/scan');
await evaluate(`
  [...document.querySelectorAll('button')].find((b) => b.textContent.includes('नगद'))?.click();
  await new Promise((r) => setTimeout(r, 400));
  return true;
`);

// Hand the hidden file input a real file, the way the OS camera would.
const { root } = await send('DOM.getDocument');
const { nodeId } = await send('DOM.querySelector', {
  nodeId: root.nodeId,
  selector: 'input[type=file]',
});
if (!nodeId) {
  console.error('FAIL  no file input on /scan — the capture affordance is missing');
  process.exit(1);
}
await send('DOM.setFileInputFiles', { nodeId, files: [IMAGE] });
console.log('image handed to the file input; waiting for the pipeline...');

// Tesseract downloads its wasm and traineddata on first run, so allow real time.
const deadline = Date.now() + 180_000;
let outcome = null;

while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 3000));
  outcome = await evaluate(`
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('bill');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(new Error('no db'));
    });
    if (!db.objectStoreNames.contains('bills')) return { stage: 'no-store' };
    const bills = await new Promise((res) => {
      const q = db.transaction('bills', 'readonly').objectStore('bills').getAll();
      q.onsuccess = () => res(q.result);
    });
    if (bills.length === 0) return { stage: 'no-bill' };
    const bill = bills[0];
    return {
      // Either reader is a completed read now: the model runs first when configured, and
      // Tesseract is the fallback for offline, no-key, and rate-limited.
      stage: bill.source === 'ocr' || bill.source === 'vlm' ? 'read' : 'saved',
      source: bill.source,
      status: bill.status,
      sellerPan: bill.sellerPan,
      billNo: bill.billNo,
      billDateAd: bill.billDateAd,
      total: bill.total,
      taxable: bill.taxable,
      vat: bill.vat,
      boxes: Object.keys(bill.boxes ?? {}),
      onReview: location.pathname.includes('/review'),
    };
  `);
  if (outcome?.stage === 'read') break;
  process.stdout.write('.');
}
console.log('');

if (!outcome || outcome.stage !== 'read') {
  console.error(`FAIL  OCR never completed. Last state: ${JSON.stringify(outcome)}`);
  if (logs.length) console.error(logs.slice(0, 5).join('\n'));
  process.exit(1);
}

/**
 * Expectations come from the fixture set, keyed by image path.
 *
 * They used to be hardcoded to one synthetic receipt, so running any other bill printed a
 * wall of FAIL lines that meant nothing — and a harness that cries wolf on every real bill
 * is worse than no harness, because the one genuine regression is indistinguishable from the
 * noise. Anything not in the fixture set is reported rather than judged.
 */
const { default: fixtures } = await import('./fixtures/bills.json', { with: { type: 'json' } });
// IMAGE is an absolute path (the browser needs one); fixtures are repo-relative.
const fixture = fixtures.find((f) => IMAGE.endsWith(f.image.replace(/^.*\//, '/')));
const expected = fixture?.expect ?? {
  // The synthetic receipt, still the default so `receipt.png` keeps its assertions.
  sellerPan: '136692342', billNo: '727', total: 4520, taxable: 4000, vat: 520,
  billDate: '2026-08-08',
};
const date = outcome.billDateAd ? new Date(outcome.billDateAd) : null;

/** A bill number read by two different pipelines may differ in punctuation, not in content. */
const looseEqual = (got, want) => {
  if (want === undefined || want === null) return true;
  const norm = (v) => String(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return norm(got) === norm(want);
};

/** The fixture date is as printed — possibly Bikram Sambat — so compare on the day only. */
const expectedDay = (() => {
  if (!expected.billDate) return null;
  const ascii = String(expected.billDate);
  const dmy = ascii.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  const ymd = ascii.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const [y, m, d] = ymd
    ? [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])]
    : dmy ? [Number(dmy[3]), Number(dmy[2]), Number(dmy[1])] : [0, 0, 0];
  if (!y) return null;
  if (y >= 2070 && y <= 2099) return { bs: true, y, m, d };
  return { bs: false, y, m, d };
})();

const checks = [
  ['photo was saved before reading', outcome.status !== undefined],
  ['landed on the review screen', outcome.onReview],
  ['fields were machine-read, not typed', outcome.source !== 'manual', outcome.source],
  ['seller PAN', looseEqual(outcome.sellerPan, expected.sellerPan), `${outcome.sellerPan} vs ${expected.sellerPan}`],
  ['bill number', looseEqual(outcome.billNo, expected.billNo), `${outcome.billNo} vs ${expected.billNo}`],
  [
    'bill date',
    // A Bikram Sambat fixture is checked as "did it resolve to a real AD date at all",
    // because the conversion itself is unit-tested against the lookup table.
    expectedDay === null
      ? date !== null
      : expectedDay.bs
        ? date !== null && !Number.isNaN(date.getTime())
        : date?.getFullYear() === expectedDay.y &&
          date?.getMonth() === expectedDay.m - 1 &&
          date?.getDate() === expectedDay.d,
    `${date} (bill says ${expected.billDate ?? 'unknown'})`,
  ],
  ['total', Math.abs((outcome.total ?? -1) - expected.total) < 0.01, `${outcome.total} vs ${expected.total}`],
  [
    '13% relation resolved the amounts',
    // Only meaningful on a bill that prints a VAT breakdown. An abbreviated tax invoice
    // does not, and demanding it there is demanding the pipeline invent numbers.
    expected.taxable === undefined
      ? true
      : outcome.taxable === expected.taxable && outcome.vat === expected.vat,
    `${outcome.taxable}/${outcome.vat}`,
  ],
  ['crop boxes recorded for the fields', outcome.boxes.length >= 3, outcome.boxes.join(',')],
];

let failed = 0;
for (const [name, pass, detail] of checks) {
  if (!pass) failed += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail && !pass ? ` — ${detail}` : ''}`);
}

console.log(`\n${checks.length - failed}/${checks.length} passed`);
if (logs.length) console.log('\nconsole:\n' + logs.slice(0, 5).join('\n'));

ws.close();
process.exit(failed ? 1 : 0);
