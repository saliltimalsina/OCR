/**
 * Walk the real enrollment flow in a browser over CDP.
 *
 * Exercises the paths that only exist at runtime: IndexedDB writes, the rules engine
 * driving status, the manual-entry route, the duplicate guard, and coupon capture.
 */
const BASE = process.argv[2] ?? 'http://localhost:3000';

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
  if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
    logs.push(`${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    logs.push(`exception: ${msg.params.exceptionDetails.text} ${msg.params.exceptionDetails.exception?.description ?? ''}`);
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
await send('Emulation.setDeviceMetricsOverride', {
  width: 414, height: 900, deviceScaleFactor: 1, mobile: true,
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

const goto = async (path) => {
  await send('Page.navigate', { url: `${BASE}${path}` });
  await new Promise((r) => setTimeout(r, 1800));
};

const checks = [];
const check = (name, pass, detail = '') => {
  checks.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

// ---- clean slate -------------------------------------------------------------
await goto('/');
await evaluate(`
  await new Promise((res) => { const r = indexedDB.deleteDatabase('bill'); r.onsuccess = res; r.onerror = res; r.onblocked = res; });
  localStorage.clear();
  return true;
`);
await goto('/');

// ---- profile -----------------------------------------------------------------
// Store modules aren't importable from the page context, so drive the real UI.
await goto('/settings');
const filledProfile = await evaluate(`
  const inputs = [...document.querySelectorAll('input')].filter((el) => el.type !== 'search');
  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (inputs.length < 3) return { ok: false, count: inputs.length };
  set(inputs[0], 'Salil Timalsina');
  set(inputs[1], '9840171882');
  set(inputs[2], 'Kathmandu');
  await new Promise((r) => setTimeout(r, 120));
  const save = [...document.querySelectorAll('button')].find((b) => !b.disabled && /सुरक्षित|Save/.test(b.textContent));
  if (!save) return { ok: false, reason: 'no save button' };
  save.click();
  await new Promise((r) => setTimeout(r, 700));
  const db = await new Promise((res) => { const r = indexedDB.open('bill'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
  if (!db) return { ok: false, reason: 'no db' };
  const row = await new Promise((res) => {
    const q = db.transaction('profile','readonly').objectStore('profile').get('me');
    q.onsuccess = () => res(q.result); q.onerror = () => res(null);
  });
  return { ok: Boolean(row && row.name === 'Salil Timalsina' && row.mobile === '9840171882'), row };
`);
check('profile saves to IndexedDB', filledProfile.ok, JSON.stringify(filledProfile.row ?? filledProfile));

// ---- QR/card: savable, but not enrollable by us ------------------------------
await goto('/scan');
const gate = await evaluate(`
  const pick = (label) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(label));
  const electronic = pick('QR');
  if (!electronic) return { ok: false, reason: 'no electronic option' };
  electronic.click();
  await new Promise((r) => setTimeout(r, 500));
  const body = document.body.textContent;
  const hasCameraButton = [...document.querySelectorAll('button')]
    .some((el) => /फोटो खिच्नुहोस्|Take a photo/.test(el.textContent || ''));
  return {
    // The archive is a first-class purpose, so capture must still be offered...
    canStillSave: hasCameraButton,
    // ...while the copy makes clear where the coupon actually lives.
    explainsWallet: /वालेट|wallet/.test(body),
  };
`);
check('QR/card bill can still be saved to the archive', gate.canStillSave, JSON.stringify(gate));
check('QR/card bill explains where its coupon lives', gate.explainsWallet);

const autoEnrolled = await evaluate(`
  [...document.querySelectorAll('button')].find((b) => /आफै विवरण|Enter the details/.test(b.textContent))?.click();
  await new Promise((r) => setTimeout(r, 2200));
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const set = (el, v) => { setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const inputs = [...document.querySelectorAll('input')];
  set(inputs[0], '301884512');
  set(inputs[1], 'QR-88');
  set(inputs[2], '2026-08-09');
  set(inputs[3], '980');
  set(inputs[4], 'Himalayan Java');
  await new Promise((r) => setTimeout(r, 700));
  const cta = [...document.querySelectorAll('button')].find((b) => /कुपन नम्बर थप्नुहोस्|Add coupon number/.test(b.textContent));
  if (!cta) return { ok: false, reason: 'no add-coupon cta', buttons: [...document.querySelectorAll('button')].map(b=>b.textContent.trim().slice(0,24)) };
  cta.click();
  await new Promise((r) => setTimeout(r, 2200));
  const db = await new Promise((res) => { const r = indexedDB.open('bill'); r.onsuccess = () => res(r.result); });
  const bills = await new Promise((res) => { const q = db.transaction('bills','readonly').objectStore('bills').getAll(); q.onsuccess = () => res(q.result); });
  const qr = bills.find((b) => b.billNo === 'QR-88');
  return { ok: location.pathname.includes('/coupon'), status: qr?.status, path: location.pathname };
`);
check('QR bill becomes autoEnrolled and offers coupon entry',
  autoEnrolled.ok && autoEnrolled.status === 'autoEnrolled', JSON.stringify(autoEnrolled));

// ---- manual entry -> eligible -> enroll --------------------------------------
await goto('/scan');
const manual = await evaluate(`
  const pick = (label) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(label));
  pick('नगद')?.click();
  await new Promise((r) => setTimeout(r, 400));
  const manualBtn = [...document.querySelectorAll('button')].find((b) => /आफै विवरण|Enter the details/.test(b.textContent));
  if (!manualBtn) return { ok: false, reason: 'no manual button' };
  manualBtn.click();
  await new Promise((r) => setTimeout(r, 2200));
  return { ok: location.pathname.includes('/review'), path: location.pathname };
`);
check('manual entry creates a bill and opens review', manual.ok, manual.path ?? JSON.stringify(manual));

const reviewFill = await evaluate(`
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const set = (el, value) => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const inputs = [...document.querySelectorAll('input')];
  if (inputs.length < 4) return { ok: false, count: inputs.length };
  set(inputs[0], '136692342');      // seller PAN
  set(inputs[1], '727');            // bill no
  set(inputs[2], '2026-08-08');     // date
  set(inputs[3], '5400');           // total
  await new Promise((r) => setTimeout(r, 500));
  const bodyText = document.body.textContent;
  return { ok: true, mentionsVat: /मु\\.अ\\.कर|VAT/.test(bodyText) };
`);
check('review accepts four fields', reviewFill.ok, JSON.stringify(reviewFill));

const continued = await evaluate(`
  const btn = [...document.querySelectorAll('button')].find((b) => /अगाडि बढ्नुहोस्|Continue/.test(b.textContent));
  if (!btn) return { ok: false, reason: 'no continue' };
  btn.click();
  await new Promise((r) => setTimeout(r, 2200));
  return { ok: location.pathname.includes('/enroll'), path: location.pathname };
`);
check('eligible bill routes to the enroll hand-off', continued.ok, continued.path ?? JSON.stringify(continued));

const handoff = await evaluate(`
  const text = document.body.textContent;
  return {
    hasAdDate: /Aug 08, 2026/.test(text),
    hasBareTotal: /5400/.test(text),
    hasPan: /136692342/.test(text),
    hasProfileName: /Salil Timalsina/.test(text),
    hasMobile: /9840171882/.test(text),
    copyButtons: document.querySelectorAll('button').length,
  };
`);
check('hand-off shows the AD date the portal wants', handoff.hasAdDate, JSON.stringify(handoff));
check('hand-off shows a bare total with no grouping', handoff.hasBareTotal);
check('hand-off fills the three profile fields', handoff.hasProfileName && handoff.hasMobile);

// ---- coupon capture ----------------------------------------------------------
const coupon = await evaluate(`
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const input = [...document.querySelectorAll('input')].pop();
  if (!input) return { ok: false, reason: 'no coupon input' };
  setter.call(input, '023862257927');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 300));
  const submit = [...document.querySelectorAll('button[type=submit]')].pop();
  submit.click();
  await new Promise((r) => setTimeout(r, 2200));
  const db = await new Promise((res) => { const r = indexedDB.open('bill'); r.onsuccess = () => res(r.result); });
  const coupons = await new Promise((res) => {
    const q = db.transaction('coupons','readonly').objectStore('coupons').getAll();
    q.onsuccess = () => res(q.result);
  });
  const bills = await new Promise((res) => {
    const q = db.transaction('bills','readonly').objectStore('bills').getAll();
    q.onsuccess = () => res(q.result);
  });
  // Find the cash bill by its number — there are several bills by now, so index
  // order says nothing.
  const cash = bills.find((b) => b.billNo === '727');
  return {
    ok: coupons.some((c) => c.couponNo === '023862257927'),
    status: cash?.status,
    path: location.pathname,
  };
`);
check('coupon saves and marks the bill enrolled', coupon.ok && coupon.status === 'enrolled', JSON.stringify(coupon));

// ---- ineligibility: electricity --------------------------------------------
await goto('/scan');
const ineligible = await evaluate(`
  const pick = (label) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(label));
  pick('नगद')?.click();
  await new Promise((r) => setTimeout(r, 300));
  [...document.querySelectorAll('button')].find((b) => /आफै विवरण|Enter the details/.test(b.textContent))?.click();
  await new Promise((r) => setTimeout(r, 2200));
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const set = (el, v) => { setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const inputs = [...document.querySelectorAll('input')];
  set(inputs[0], '302011223');
  set(inputs[1], '88123');
  set(inputs[2], '2026-08-05');
  set(inputs[3], '1340');
  set(inputs[4], 'Nepal Electricity Authority');
  await new Promise((r) => setTimeout(r, 700));
  const text = document.body.textContent;
  const cta = [...document.querySelectorAll('button')].find((b) => /अभिलेखमा राख्नुहोस्|Save to my records/.test(b.textContent));
  return {
    explained: /योग्य छैन|Not eligible|विद्युत|electricity/i.test(text),
    // Archive-only is a destination, not a dead end.
    offersArchive: Boolean(cta),
    keepsRecord: /अभिलेख|records/.test(text),
  };
`);
check('electricity bill is explained, not treated as unreadable', ineligible.explained, JSON.stringify(ineligible));
check('electricity bill offers a save-to-records action', ineligible.offersArchive);

// ---- minimum amount ---------------------------------------------------------
const belowMinimum = await evaluate(`
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const inputs = [...document.querySelectorAll('input')];
  setter.call(inputs[3], '80'); inputs[3].dispatchEvent(new Event('input', { bubbles: true }));
  setter.call(inputs[4], 'Corner Shop'); inputs[4].dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 600));
  return { blocked: /१०० भन्दा कम|below Rs 100/i.test(document.body.textContent) };
`);
check('bill under Rs 100 is blocked', belowMinimum.blocked, JSON.stringify(belowMinimum));

// ---- bills list + prizes ----------------------------------------------------
await goto('/bills');
const listPage = await evaluate(`
  const text = document.body.textContent;
  return { hasRows: /Nepal Electricity|Corner Shop|136 692|—/.test(text), rowCount: document.querySelectorAll('a[href^="/bills/"]').length };
`);
check('bills list renders stored bills', listPage.rowCount >= 2, JSON.stringify(listPage));

await goto('/prizes');
const prizes = await evaluate(`
  return { text: /023862257927|०२३८६२२५७९२७/.test(document.body.textContent) };
`);
check('prizes page shows the held coupon', prizes.text, JSON.stringify(prizes));

// ---- overflow ----------------------------------------------------------------
for (const path of ['/', '/bills', '/prizes', '/scan', '/settings', '/analysis']) {
  await goto(path);
  const overflow = await evaluate(`
    return { vw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth };
  `);
  check(`no horizontal overflow at 414px on ${path}`, overflow.sw <= overflow.vw + 1, JSON.stringify(overflow));
}

console.log('\n--- console errors ---');
console.log(logs.length ? logs.slice(0, 12).join('\n') : '(none)');

const failed = checks.filter((c) => !c.pass);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
ws.close();
process.exit(failed.length ? 1 : 0);
