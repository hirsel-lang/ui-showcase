// Plays the app in a real browser with a real pointer: lets the controls out, follows one into
// a second window and back, herds the Time slider through the gate, drags it to midnight and
// looks at the sky, carries the rest home, and sends the picture.
//
//   CHROME=/path/to/chrome node check/web.mjs http://localhost:8080 [pictures-dir]
//
// Needs nothing but Node 22 or later. Places come from the page's accessibility mirror, and
// the colour from a screenshot. Set SIZE=390x844 for a phone, EXTRA for more Chrome flags.
// Between pictures WebGL draws nothing, so a machine without a GPU keeps up with the play.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, pictures] = process.argv.slice(2);
// PART=next plays the two windows, PART=round the rest. Without it, both.
const part = (name) => (process.env.PART ?? name) === name;
let [W, H] = (process.env.SIZE ?? '1240x800').split('x').map(Number);
if (!url || !process.env.CHROME) throw new Error('usage: CHROME=… node check/web.mjs URL [pictures-dir]');
if (pictures) await mkdir(pictures, { recursive: true });

const profile = await mkdtemp(join(tmpdir(), 'good-fences-'));
const chrome = spawn(process.env.CHROME, [
  '--headless=new', '--remote-debugging-port=0', '--screen-info={2600x1400}', `--user-data-dir=${profile}`, `--window-size=${W},${H}`,
  '--hide-scrollbars', '--no-first-run', ...(process.env.EXTRA ?? '').split(' ').filter(Boolean), 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
// Notes how loud each sound is. Draws only the frames asked for, as here a processor does it:
// the others leave the canvas as it was.
const watch = `
  window.draw = 0;
  window.heard = [];
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = async function (...args) {
    const sound = await decode.apply(this, args);
    window.heard.push(Math.max(...sound.getChannelData(0).filter((_, i) => i % 7 === 0)));
    return sound;
  };
  for (const name of ['drawArrays', 'drawArraysInstanced', 'drawElements', 'drawElementsInstanced', 'clear', 'clearBufferfv', 'blitFramebuffer']) {
    const real = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...args) { if (window.draw > 0) real.apply(this, args); };
  }
  const frame = window.requestAnimationFrame.bind(window);
  window.drawOne = () => new Promise((done) => frame(() => {
    window.draw = 1;
    frame(() => frame(() => { window.draw = 0; done(); }));
  }));`;
const errors = [];
let failed = false;
const sockets = [];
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
  // A window of the browser: how to ask Chrome about it, and how to run something in it.
  const attach = async (wanted) => {
    let page;
    for (let i = 0; i < 100 && !page; i++) {
      page = (await (await fetch(`http://${host}/json`)).json()).find((t) => t.type === 'page' && wanted(t.url));
      if (!page) await wait(50);
    }
    if (!page) throw new Error('the window did not open');
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    sockets.push(socket);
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
    await send('Runtime.enable');
    return { send, run };
  };
  const { send, run } = await attach(() => true);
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
    await run('drawOne()');
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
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
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} (${(performance.now() / 1000).toFixed(0)} s)`);
    if (!ok) throw new Error(what);
  };

  await send('Page.enable');
  if (W < 760) await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: watch });
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: profile });
  await send('Page.navigate', { url });
  let keep = null;
  for (let i = 0; i < 100 && !keep && !errors.length; i++) {
    await wait(100);
    keep = await find('checkbox', 'Keep controls').catch(() => null);
  }
  expect('the preferences window opens', keep);
  [W, H] = await run('[innerWidth, innerHeight]');
  await wait(300);
  await shoot('web-1-office');
  const before = await find('slider', 'Time');
  await click(keep.x, keep.y);
  await wait(4500);
  const day = await sky('web-2-out');
  const out = await find('slider', 'Time');
  expect('unticking the box lets the Time slider out', out && Math.hypot(out.x - before.x, out.y - before.y) > 60);

  expect('they bleat', (await run('window.heard')).some((peak) => peak > 0.05));

  if (part('next') && W >= 760) {
    const sign = await find('button', 'Next field');
    await click(sign.x, sign.y);
    const other = await attach((at) => at.endsWith('#next'));
    await other.run(`${watch}`);
    // Both windows show everyone who is out. Who stands in which goes by the middle.
    const inside = `[...document.querySelectorAll('#a11y-root [role]')].filter((e) => {
      const r = e.getBoundingClientRect();
      const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
      return ['slider', 'switch', 'textbox', 'radiogroup'].includes(e.getAttribute('role')) && x > 0 && x < innerWidth && y > 0 && y < innerHeight;
    }).map((e) => e.getAttribute('aria-label'))`;
    let over = [];
    for (let i = 0; i < 100 && !over.length; i++) {
      await wait(100);
      const here = await run(inside);
      over = (await other.run(inside)).filter((name) => !here.includes(name));
    }
    if (pictures) {
      await other.run('drawOne()');
      const { data } = await other.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(pictures, 'web-2-next.png'), Buffer.from(data, 'base64'));
      await shoot('web-2-first');
    }
    expect(`${over[0] ?? 'nobody'} jumps out of this window into the next`, over.length);
    const shut = await find('button', 'Shut next field');
    await click(shut.x, shut.y);
    let back = false;
    for (let i = 0; i < 50 && !back; i++) {
      await wait(100);
      back = (await run(inside)).includes(over[0]);
    }
    expect('and jumps back when that one shuts', back);
  }

  if (part('round')) {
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

    // The rest are carried in by the wool, OK last, and then OK is pressed.
    const rest = [['button', 'Decrease Wind'], ['switch', 'Gravity'], ['button', 'Fewer legs'], ['radio', 'Vermilion'], ['radio', 'None'], ['textbox', 'Shepherd'], ['button', 'OK']];
    const indoors = (c) => Math.abs(c.x - box.x) < box.w / 2 && Math.abs(c.y - box.y) < box.h / 2;
    let send_it = null;
    for (let turn = 0; turn < 60 && !send_it; turn++) {
      for (const [role, name] of rest) {
        const c = await find(role, name);
        if (!c) continue;
        if (indoors(c)) {
          if (name === 'OK') await click(c.x, c.y);
          continue;
        }
        const [x, y] = [c.x - c.w / 2 - 8, c.y];
        await pointer('mouseMoved', x, y);
        await pointer('mousePressed', x, y, true);
        await frames(1);
        for (let i = 1; i <= 4; i++) await pointer('mouseMoved', x + (box.x - x) * i / 4, y + (box.y - y) * i / 4, true);
        await frames(1);
        await pointer('mouseReleased', box.x, box.y);
        break;
      }
      await wait(150);
      send_it = await find('button', 'Send the picture');
    }
    await shoot('web-6-done');
    expect('all eight are home', send_it);
    const asked = performance.now();
    await click(send_it.x, send_it.y);
    let png = null;
    while (!png && performance.now() - asked < 60000) {
      await wait(100);
      png = await readFile(join(profile, 'good-fences.png')).catch(() => null);
    }
    const took = ((performance.now() - asked) / 1000).toFixed(1);
    if (pictures && png) await writeFile(join(pictures, 'web-7-card.png'), png);
    expect(`the picture to send is ready ${took} s later`, png?.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630);

    const stats = await find('button', 'Stats');
    await click(stats.x, stats.y);
    await wait(2500);
    await shoot('web-5-stats');
    console.log(`     ${await run(`[...document.querySelectorAll('#a11y-root *')].filter((e) => !e.children.length).map((e) => e.textContent).filter(Boolean).join(' | ')`)}`);
  }
  expect('nothing was logged as an error', errors.length === 0);
} catch (err) {
  failed = true;
  console.error(String(err?.message ?? err));
  for (const e of errors) console.error(e);
} finally {
  for (const socket of sockets) socket.close();
  const gone = new Promise((done) => chrome.on('exit', done));
  if (chrome.exitCode === null) {
    chrome.kill();
    await gone;
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exitCode = failed ? 1 : 0;
