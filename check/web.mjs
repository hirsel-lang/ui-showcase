// Plays the app in a real browser with a real pointer: lets the controls out, follows one into
// a second window and back, herds the Time slider through the gate, drags it to midnight and
// looks at the sky, carries the rest home, and sends the picture. Before that it strikes a clause
// from the Terms, writes its own, agrees and keeps a copy, and empties an Inbox of 100,000.
//
//   CHROME=/path/to/chrome node check/web.mjs http://localhost:8080 [pictures-dir]
//
// Needs nothing but Node 22 or later. Places come from the page's accessibility mirror, and
// the colour from a screenshot. Set SIZE=390x844 for a phone, EXTRA for more Chrome flags.
// While they run, WebGL draws only the pictures, so a machine without a GPU keeps up.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, pictures] = process.argv.slice(2);
// PART=terms plays the Terms, PART=inbox the Inbox, PART=next the two windows, PART=round the
// rest. Without it, all.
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
// Notes how loud each sound is. With `draw` at 0 a frame leaves the canvas as it was, until
// `drawOne` asks for the next.
const watch = `
  window.draw = 1;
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
    const was = window.draw;
    window.draw = 1;
    frame(() => frame(() => { window.draw = was; done(); }));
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
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, now: e.getAttribute('aria-valuenow'), name: e.getAttribute('aria-label') };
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
  // The colours in a part of the window, each as red, green and blue.
  const colours = async (x, y, w, h, name) => {
    const data = await shoot(name, true);
    return run(`(async () => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,${data}')).blob());
      const c = new OffscreenCanvas(${w}, ${h}).getContext('2d');
      c.drawImage(image, -Math.round(${x} * image.width / innerWidth), -Math.round(${y} * image.height / innerHeight));
      const { data } = c.getImageData(0, 0, ${w}, ${h});
      return Array.from({ length: ${w * h} }, (_, i) => [...data.slice(i * 4, i * 4 + 3)]);
    })()`);
  };
  const pixel = async (x, y, name) => (await colours(x, y, 1, 1, name))[0];
  // Brightness, 0 to 255, near the top of the window and clear of the clouds.
  const sky = async (name) => {
    const [r, g, b] = await pixel(W / 2, 4, name);
    return Math.round((r + g + b) / 3);
  };
  // Presses the button that makes a picture, and waits for the download.
  const download = async (button, file) => {
    const asked = performance.now();
    await click(button.x, button.y);
    let png = null;
    while (!png && performance.now() - asked < 60000) {
      await wait(100);
      png = await readFile(join(profile, file)).catch(() => null);
    }
    const took = ((performance.now() - asked) / 1000).toFixed(1);
    if (pictures && png) await writeFile(join(pictures, `web-${file}`), png);
    expect(`${file} is ready ${took} s later`, png?.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630);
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
    keep = await find('button', 'Preferences').catch(() => null);
  }
  expect('the gallery opens', keep);
  [W, H] = await run('[innerWidth, innerHeight]');
  await run('window.draw = 0');
  await wait(1500);
  await shoot('web-0-gallery');
  // Where the browser says one is: the address after the #, and the title.
  const where = () => run('`${location.hash} ${document.title}`');
  const arrives = async (at) => {
    for (let i = 0; i < 40 && (await where()) !== at; i++) await wait(100);
    expect(`that is ${at}`, (await where()) === at);
    // The address changes as one sets off. Getting there takes a little longer.
    await wait(1000);
  };
  const enter = async (name) => {
    const pane = await find('button', name);
    await click(pane.x, pane.y);
    await arrives(`#${name.toLowerCase()} ${name} · Good Fences`);
  };
  const leave = async () => {
    const back = await find('button', 'Back to the gallery');
    await click(back.x, back.y);
    await arrives(' Good Fences');
  };
  const kept = await run('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "r", code: "KeyR", ctrlKey: true, bubbles: true, cancelable: true }))');
  expect('Ctrl+R is left to the browser', kept);

  if (part('terms')) {
    // The Terms lie still once open, so there would be no later frame to draw for a picture.
    await run('window.draw = 1');
    await enter('Terms');
    await wait(1500);
    const text = await find('textbox', 'Terms');
    // The middle of the title bar. Nothing is left there once the paper sags.
    const bar = [W / 2, (await find('heading', 'Terms')).y];
    const desk = await pixel(8, H - 8, 'web-t1-read');
    const paper = await pixel(...bar);
    const four = await find('button', 'Strike out clause 4');
    const clause = await colours(four.x + 40, Math.round(four.y) - 10, 200, 20);
    expect('clause 4 is there to read', clause.filter(([r]) => r < 90).length > 100);
    await click(four.x, four.y);
    await wait(2500);
    const gone = await pixel(...bar, 'web-t2-slack');
    expect(`without clause 4 the window sags: ${paper} turns to ${gone}`, `${paper}` !== `${desk}` && `${gone}` === `${desk}`);

    // One's own terms, typed over all of theirs.
    await click(text.x, text.y);
    const all = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...all });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...all });
    await send('Input.insertText', { text: 'The paper is pink. The window shall remain rectangular. This window is 520 points wide. All letters keep to their lines. There is one Agree button. No sheep may enter.' });
    await wait(4000);
    const [r, g, b] = await pixel(W / 2, (await find('heading', 'Terms')).y, 'web-t3-pink');
    expect(`the paper turns as pink as they say: ${r},${g},${b}`, r > 200 && g < r - 40 && b > g);

    const agree = await find('button', 'Agree');
    await click(agree.x, agree.y);
    let copy = null;
    for (let i = 0; i < 50 && !copy; i++) {
      await wait(100);
      copy = await find('button', 'Keep a copy');
    }
    expect('agreeing stamps it', copy);
    await wait(700);
    await shoot('web-t4-agreed');
    await download(copy, 'terms.png');
    await run('window.draw = 0');
    await leave();

    // Opened by its address, and left from there.
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${url}#terms` });
    let there = null;
    for (let i = 0; i < 100 && !there; i++) {
      await wait(100);
      there = await find('button', 'Strike out clause 4').catch(() => null);
    }
    expect('its address opens it directly', there && (await where()) === '#terms Terms · Good Fences');
    await run('window.draw = 0');
    await leave();
  }

  if (part('inbox')) {
    await enter('Inbox');
    const unread = async () => Number(((await find('heading', 'Inbox')).name.match(/[\d,]+/)?.[0] ?? '0').replace(/,/g, ''));
    const mark = await find('button', 'Mark all as read');
    await click(mark.x, mark.y);
    const all = await find('button', 'Show all');
    await click(all.x, all.y);
    await wait(2500);
    const shown = await run('new Promise((done) => { let n = 0; const from = performance.now(); const f = (now) => (now - from > 2000 ? done(Math.round(n / (now - from) * 1000)) : (n++, requestAnimationFrame(f))); requestAnimationFrame(f); })');
    console.log(`     ${shown} frames a second while they pour`);
    await wait(6500);
    const full = await unread();
    await shoot('web-i1-buried');
    await click(mark.x, mark.y);
    await wait(300);
    expect(`the pile covers the button: ${full} unread`, full > 99900 && (await unread()) > 99000);

    // Digs where the button is until it can be pressed.
    const began = performance.now();
    let letter = null;
    for (let i = 0; !letter && performance.now() - began < 60000; i++) {
      await pointer('mouseMoved', mark.x + 78 * Math.sin(i * 0.19), mark.y - 11 + 34 * Math.sin(i * 0.053));
      await frames(1);
      if (i % 60 === 59) {
        const left = await unread();
        await click(mark.x, mark.y);
        await wait(500);
        if (left - (await unread()) > 5000) letter = left;
      }
    }
    expect(`digging gets down to it, ${letter} still unread`, letter > 50000 && letter < full);
    await shoot('web-i2-lifting');
    let reply = null;
    for (let i = 0; i < 150 && !reply; i++) {
      await wait(100);
      reply = await find('button', 'Reply all');
    }
    await wait(1200);
    await pointer('mouseMoved', reply.x, reply.y);
    await shoot('web-i3-letter');
    expect('then everyone writes', reply && (await unread()) === 1);
    await download(await find('button', 'Send the picture'), 'inbox.png');
    await leave();
  }

  // The browser's own way back and forth.
  await enter('Preferences');
  await run('history.back()');
  await arrives(' Good Fences');
  await run('history.forward()');
  await arrives('#preferences Preferences · Good Fences');
  keep = await find('checkbox', 'Keep controls');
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
    await other.run(`${watch} window.draw = 0;`);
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
    await download(send_it, 'good-fences.png');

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
