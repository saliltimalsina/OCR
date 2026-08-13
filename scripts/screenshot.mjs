/**
 * Screenshot a page at an exact CSS viewport width via CDP.
 * `--window-size` is not reliably honoured by headless Chrome for captures — it
 * renders at a default width and crops, which silently fakes an overflow bug.
 */
const [, , url, widthArg, heightArg, out, mobileArg] = process.argv;
const width = Number(widthArg);
const height = Number(heightArg);
const mobile = mobileArg !== 'desktop';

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

await send('Emulation.setDeviceMetricsOverride', {
  width, height, deviceScaleFactor: 2, mobile,
});
await send('Page.enable');
await send('Page.navigate', { url });
await new Promise((r) => setTimeout(r, 3000));

const { result } = await send('Runtime.evaluate', {
  expression: `JSON.stringify({
    vw: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight
  })`,
  returnByValue: true,
});
console.log(`${out}: ${result.value}`);

const shot = await send('Page.captureScreenshot', {
  format: 'png',
  captureBeyondViewport: true,
});
await (await import('node:fs/promises')).writeFile(out, Buffer.from(shot.data, 'base64'));

ws.close();
process.exit(0);
