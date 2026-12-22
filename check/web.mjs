// Plays the signature moment in a real browser: let the controls out, herd the Time slider
// through the gate with the pointer, then drag it to midnight and look at the sky.
//
//   CHROME=/path/to/chrome node check/web.mjs http://localhost:8080 [pictures-dir]
//
// Needs nothing but Node 22 or later. Places come from the page's accessibility mirror, and
// the colour from a screenshot. Set SIZE=390x844 for a phone, EXTRA for more Chrome flags.
// Between pictures WebGL draws nothing, so a machine without a GPU keeps up with the play.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, pictures] = process.argv.slice(2);
const [W, H] = (process.env.SIZE ?? '1240x800').split('x').map(Number);
if (!url || !process.env.CHROME) throw new Error('usage: CHROME=… node check/web.mjs URL [pictures-dir]');
if (pictures) await mkdir(pictures, { recursive: true });

const profile = await mkdtemp(join(tmpdir(), 'good-fences-'));
const chrome = spawn(process.env.CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${W},${H}`,
  '--hide-scrollbars', '--no-first-run', ...(process.env.EXTRA ?? '').split(' ').filter(Boolean), 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const errors = [];
let failed = false;
let socket;
try {
  const endpoint = await new Promise((done, fail) => {
    let said = '';
    chrome.stderr.on('data', (chunk) => {
      said += chunk;
      const at = said.match(/ws:\/\/\S+/);
      if (at) done(at[0]);
    });
    chrome.on('exit', () => fail(new Error(`Chrome stopped: ${said}`)));
  });
  const { host } = new URL(endpoint);
  const page = (await (await fetch(`http://${host}/json`)).json()).find((t) => t.type === 'page');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done) => socket.addEventListener('open', done, { once: true }));
  let next = 0;
  const waiting = new Map();
  socket.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      waiting.get(m.id)(m);
      waiting.delete(m.id);
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(m.params.args.map((a) => a.description ?? a.value).join(' '));
    }
  });
  const send = (method, params = {}) => new Promise((done, fail) => {
    waiting.set(++next, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
    socket.send(JSON.stringify({ id: next, method, params }));
  });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const mouse = { x: W - 30, y: H - 30 };
  const pointer = (type, x, y, held = false) => {
    Object.assign(mouse, { x, y });
    const button = type === 'mouseMoved' && !held ? 'none' : 'left';
    return send('Input.dispatchMouseEvent', { type, x, y, button, buttons: held ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  };
  const click = async (x, y) => {
    await pointer('mouseMoved', x, y);
    await pointer('mousePressed', x, y, true);
    await wait(60);
    await pointer('mouseReleased', x, y);
  };
  // The middle and size of what a screen reader finds under `role` and `name`.
  const find = (role, name) => run(`(() => {
    for (const e of document.querySelectorAll('#a11y-root [role="${role}"]')) {
      if ((e.getAttribute('aria-label') ?? '').startsWith(${JSON.stringify(name)})) {
        const r = e.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, now: e.getAttribute('aria-valuenow') };
      }
    }
    return null;
  })()`);
  // Waits until `n` more frames have been shown.
  const frames = (n) => run(`new Promise((done) => { let n = ${n}; const f = () => (n-- ? requestAnimationFrame(f) : done()); f(); })`);
  const shoot = async (name, needed = false) => {
    if (!pictures && !needed) return '';
    await run('window.skipDrawing = false');
    await frames(2);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await run('window.skipDrawing = true');
    if (pictures) await writeFile(join(pictures, `${name}.png`), Buffer.from(data, 'base64'));
    return data;
  };
  // Brightness, 0 to 255, near the top of the window and clear of the clouds.
  const sky = async (name) => {
    const data = await shoot(name, true);
    return run(`(async () => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,${data}')).blob());
      const c = new OffscreenCanvas(1, 1).getContext('2d');
      c.drawImage(image, -Math.round(image.width / 2), -4);
      const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
      return Math.round((r + g + b) / 3);
    })()`);
  };
  const expect = (what, ok) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
    if (!ok) throw new Error(what);
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    for (const name of ['drawArrays', 'drawArraysInstanced']) {
      const draw = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...args) { if (!window.skipDrawing) draw.apply(this, args); };
    }` });
  await send('Page.navigate', { url });
  let keep = null;
  for (let i = 0; i < 100 && !keep && !errors.length; i++) {
    await wait(100);
    keep = await find('checkbox', 'Keep controls').catch(() => null);
  }
  expect('the preferences window opens', keep);
  await wait(300);
  await shoot('web-1-office');
  const before = await find('slider', 'Time');
  await click(keep.x, keep.y);
  await wait(4500);
  const day = await sky('web-2-out');
  const out = await find('slider', 'Time');
  expect('unticking the box lets the Time slider out', out && Math.hypot(out.x - before.x, out.y - before.y) > 60);

  // The gate is where the app puts it: in the right edge, or under a phone's window.
  const box = await find('group', 'Preferences');
  const tall = W < 760;
  const gate = tall
    ? { x: box.x, y: box.y + box.h / 2 }
    : { x: box.x + box.w / 2, y: Math.min(Math.max(H * 0.75, box.y - box.h / 2 + 90), box.y + box.h / 2 - 84) };
  let home = null;
  const began = performance.now();
  while (performance.now() - began < 30000) {
    const c = await find('slider', 'Time');
    if (c.y < box.y - box.h / 2 + 110 && Math.abs(c.x - box.x) < box.w / 2) {
      home = c;
      break;
    }
    const far = Math.max(Math.hypot(c.x - gate.x, c.y - gate.y), 1);
    const [hx, hy] = [(c.x - gate.x) / far, (c.y - gate.y) / far];
    let [tx, ty] = [c.x + hx * (c.w / 2 + 50), c.y + hy * 80];
    const side = (mouse.x - c.x) * hx + (mouse.y - c.y) * hy;
    if (!tall && side < 0) {
      const bend = (mouse.x - c.x) * -hy + (mouse.y - c.y) * hx < 0 ? -1 : 1;
      [tx, ty] = [c.x - hy * bend * 230, c.y + hx * bend * 170];
    }
    const [dx, dy] = [tx - mouse.x, ty - mouse.y];
    const d = Math.max(Math.hypot(dx, dy), 1);
    const hop = Math.min(d, 16);
    await pointer('mouseMoved',
      Math.min(Math.max(mouse.x + dx / d * hop, 2), W - 2),
      Math.min(Math.max(mouse.y + dy / d * hop, 2), H - 2));
    await wait(12);
  }
  if (!home) await shoot('web-3-lost');
  expect('the pointer herds it home through the gate', home);
  await wait(700);
  await shoot('web-3-home');

  const s = await find('slider', 'Time');
  expect('it still says three in the afternoon', Math.round(Number(s.now)) === 15);
  await pointer('mouseMoved', s.x + s.w * 0.1, s.y);
  await pointer('mousePressed', s.x + s.w * 0.1, s.y, true);
  for (let i = 1; i <= 12; i++) {
    await pointer('mouseMoved', s.x + s.w * (0.1 - 0.7 * i / 12), s.y, true);
    await wait(20);
  }
  await pointer('mouseReleased', s.x - s.w * 0.6, s.y);
  await wait(500);
  const night = await sky('web-4-night');
  expect(`dragging it to midnight turns the sky from ${day} to ${night}`, day > 200 && night < 60);

  const stats = await find('button', 'Stats');
  await click(stats.x, stats.y);
  await wait(2500);
  await shoot('web-5-stats');
  console.log(`     ${await run(`[...document.querySelectorAll('#a11y-root *')].filter((e) => !e.children.length).map((e) => e.textContent).filter(Boolean).join(' | ')`)}`);
  expect('nothing was logged as an error', errors.length === 0);
} catch (err) {
  failed = true;
  console.error(String(err?.message ?? err));
  for (const e of errors) console.error(e);
} finally {
  socket?.close();
  const gone = new Promise((done) => chrome.on('exit', done));
  if (chrome.exitCode === null) {
    chrome.kill();
    await gone;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exitCode = failed ? 1 : 0;
