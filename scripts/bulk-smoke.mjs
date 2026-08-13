/**
 * Prove bulk upload actually reads a batch.
 *
 * The single-bill smoke test cannot catch what breaks here: the loop, the two-pass
 * save-then-read order, and whether every bill in the batch ends up in IndexedDB with fields
 * rather than only the first. A compiling component that saves one of five photos looks
 * completely fine until you count the rows.
 *
 *   node scripts/bulk-smoke.mjs <baseUrl> <image> [image...]
 */
const BASE = process.argv[2] ?? 'http://localhost:3001';
const IMAGES = process.argv.slice(3);

if (IMAGES.length === 0) {
  console.error('usage: node scripts/bulk-smoke.mjs <baseUrl> <image> [image...]');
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
    logs.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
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
// A desktop viewport: bulk upload is the desktop door.
await send('Emulation.setDeviceMetricsOverride', {
  width: 1280, height: 900, deviceScaleFactor: 1, mobile: false,
});

const evaluate = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};

/**
 * Navigate and wait for the load event, not a fixed delay.
 *
 * A freshly created CDP target starts on an opaque origin, and `Runtime.evaluate` against it
 * fails with "access to the Indexed Database API is denied in this context" — which looks
 * exactly like a storage bug in the app. Waiting for the real load event removes the race.
 */
const loaded = () => new Promise((resolve) => {
  const onMessage = (event) => {
    if (JSON.parse(event.data).method === 'Page.loadEventFired') {
      ws.removeEventListener('message', onMessage);
      resolve();
    }
  };
  ws.addEventListener('message', onMessage);
  setTimeout(resolve, 15000);
});

const goto = async (path) => {
  const done = loaded();
  await send('Page.navigate', { url: `${BASE}${path}` });
  await done;
  await new Promise((r) => setTimeout(r, 1200));
};

await goto('/');
await evaluate(`
  await new Promise((res) => {
    const r = indexedDB.deleteDatabase('bill');
    r.onsuccess = res; r.onerror = res; r.onblocked = res;
  });
  return true;
`);

await goto('/scan');
// Choose cash, which is what reveals the capture card and the bulk card.
await evaluate(`
  [...document.querySelectorAll('button')].find((b) => b.textContent.includes('नगद'))?.click();
  await new Promise((r) => setTimeout(r, 500));
  return true;
`);

// The bulk input is the one that takes several files; the camera input does not.
const { root } = await send('DOM.getDocument');
const { nodeIds } = await send('DOM.querySelectorAll', {
  nodeId: root.nodeId,
  selector: 'input[type=file][multiple]',
});

if (!nodeIds?.length) {
  console.error('FAIL  no multiple-file input on /scan — bulk upload is not mounted');
  process.exit(1);
}

await send('DOM.setFileInputFiles', { nodeId: nodeIds[0], files: IMAGES });
console.log(`handed ${IMAGES.length} file(s) to the bulk input; waiting...`);

const deadline = Date.now() + 300_000;
let state = null;

while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 4000));
  state = await evaluate(`
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('bill');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(new Error('no db'));
    });
    if (!db.objectStoreNames.contains('bills')) return { bills: [] };
    const bills = await new Promise((res) => {
      const q = db.transaction('bills', 'readonly').objectStore('bills').getAll();
      q.onsuccess = () => res(q.result);
    });
    return {
      bills: bills.map((b) => ({
        source: b.source,
        fields: [b.sellerPan, b.billNo, b.billDateAd, b.total].filter((v) => v !== null).length,
        hasImage: Boolean(b.imageId),
      })),
      // Rows still showing a spinner mean the batch has not finished.
      stillReading: document.body.textContent.includes('Reading'),
    };
  `);

  const read = state.bills.filter((b) => b.source !== 'manual').length;
  process.stdout.write(`  ${state.bills.length} saved, ${read} read\r`);
  if (state.bills.length >= IMAGES.length && read >= IMAGES.length && !state.stillReading) break;
}
console.log('');

const bills = state?.bills ?? [];
const readCount = bills.filter((b) => b.source !== 'manual').length;
const withFields = bills.filter((b) => b.fields >= 2).length;

const checks = [
  ['every photo was saved', bills.length === IMAGES.length, `${bills.length} of ${IMAGES.length}`],
  ['every bill kept its image', bills.every((b) => b.hasImage), `${bills.filter((b) => b.hasImage).length}`],
  ['every bill was read, not left blank', readCount === IMAGES.length, `${readCount} of ${IMAGES.length}`],
  ['every bill got usable fields', withFields === IMAGES.length, `${withFields} of ${IMAGES.length}`],
];

let failed = 0;
for (const [name, pass, detail] of checks) {
  if (!pass) failed += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${!pass && detail ? ` — ${detail}` : ''}`);
}
console.log(`\n${checks.length - failed}/${checks.length} passed`);
if (logs.length) console.log('\nconsole:\n' + logs.slice(0, 4).join('\n'));

ws.close();
process.exit(failed ? 1 : 0);
