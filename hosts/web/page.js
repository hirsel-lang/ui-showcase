// The page round the app: opens it, plays what it wants heard, opens the window next door and
// carries what the two windows tell each other.
import * as sdk from './sdk/index.js';
import { mountHirselApp } from './ui/ui_host_web/web/host.js';
import { unwrapOutcome } from './ui/ui_host_web/web/outcome.js';

const note = document.getElementById('note');
const names = { webgpu: 'WebGPU', webgl2: 'WebGL2' };
const home = `${location.origin}${location.pathname}`;
// The first window, seen from the one next door.
const first = location.hash === '#next' ? window.opener : null;
let next = null;
let backend = '';
let web;
let limits;
const call = (name, ...values) => unwrapOutcome(name, web[name](...values, limits));

// ---- sound -----------------------------------------------------------------------

let ear = null;
let mouth;
const listen = () => {
  if (!ear) {
    ear = new AudioContext();
    mouth = ear.createDynamicsCompressor();
    mouth.connect(ear.destination);
  }
  ear.resume();
};
// A page may only make a sound once it has been touched.
for (const touch of ['pointerdown', 'keydown']) addEventListener(touch, listen, true);

async function play(wav) {
  if (!ear) return;
  const source = ear.createBufferSource();
  source.buffer = await ear.decodeAudioData(wav.slice().buffer);
  source.connect(mouth);
  source.start();
}

// ---- the window next door ----------------------------------------------------------

// Where the page itself starts on the screen. Only the pointer knows for certain; without it,
// a window has its borders at the sides and the rest of what it adds on top.
let edge = null;
addEventListener('pointermove', (e) => {
  edge = { x: e.screenX - e.clientX - screenX, y: e.screenY - e.clientY - screenY };
}, true);
const place = () => ({
  x: screenX + (edge?.x ?? (outerWidth - innerWidth) / 2),
  y: screenY + (edge?.y ?? outerHeight - innerHeight - (outerWidth - innerWidth) / 2),
  w: innerWidth,
  h: innerHeight,
});

function openNext(w, h) {
  const me = place();
  const room = { l: screen.availLeft ?? 0, t: screen.availTop ?? 0 };
  const left = Math.min(screenX + outerWidth + 8, room.l + screen.availWidth - w);
  const top = Math.max(me.y + me.h - h - 60, room.t);
  next = window.open(`${home}${location.search}#next`, 'next-field',
    `popup,left=${Math.round(left)},top=${Math.round(top)},width=${w},height=${h}`);
  if (!next) call('refused');
}

function shutNext() {
  next?.close();
  next = null;
  call('alone');
}

function beside(at) {
  const me = place();
  let [x, y] = [at.x - me.x, at.y - me.y];
  // Some desktops tell no window where it is. Then the other one is to the right.
  if (Math.abs(x) < 2 && Math.abs(y) < 2) [x, y] = [me.w + 24, me.h - at.h];
  call('beside', { x, y, w: at.w, h: at.h });
}

addEventListener('message', ({ origin, source, data }) => {
  if (origin !== location.origin || !source || !web) return;
  if (first && source === first) {
    call('follow', data);
  } else if (source === next) {
    beside(data.at);
    for (const hand of data.hands) call('told', hand);
  }
});
addEventListener('pagehide', () => next?.close());
// The app stops here, and the other window may still have something to say.
addEventListener('beforeunload', () => { web = null; });

// ---- the address -------------------------------------------------------------------

// Each showcase has its own, and the browser's Back leaves one the way the button does.
const named = () => ['preferences', 'terms', 'inbox'].find((name) => location.hash === `#${name}`) ?? '';
let shown = '';
let wanted = null;
let schedule = () => {};
addEventListener('popstate', () => {
  if (first || !web) return;
  wanted = named();
  schedule();
});

function follow() {
  const at = call('at');
  if (wanted !== null) {
    // Someone still on the way in or out has to arrive first.
    if (at !== wanted) {
      call('visit', wanted);
      return schedule();
    }
    [shown, wanted] = [at, null];
  }
  if (at === shown) return;
  shown = at;
  if (!at && history.state?.inside) return history.back();
  history.pushState(at ? { inside: true } : null, '', `${location.pathname}${location.search}${at && `#${at}`}`);
}

// ---- the picture ---------------------------------------------------------------------

async function give(png, words, name) {
  const file = new File([png], name, { type: 'image/png' });
  const text = `${words} ${home}`;
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
      return 'Off it goes.';
    } catch (err) {
      if (err.name === 'AbortError') return 'Kept to yourself, then.';
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  try {
    await navigator.clipboard.writeText(text);
    return 'Downloaded. What to say with it is on the clipboard.';
  } catch {
    return `Downloaded as ${name}.`;
  }
}

// ---- the app ---------------------------------------------------------------------------

function answer(ask) {
  switch (ask.tag) {
    case 'OpenNext': return openNext(...ask.values);
    case 'ShutNext': return shutNext();
    case 'Play': return void play(ask.value);
    case 'Give': return void give(...ask.values).then((what) => call('sent', what));
  }
}

mountHirselApp({
  canvas: document.getElementById('canvas'),
  a11yRoot: document.getElementById('a11y-root'),
  imeInput: document.getElementById('ime-input'),
  sdkModule: sdk,
  wasmUrl: './sdk/compute.wasm',
  shaderBaseUrl: './ui/ui_host_web/web/shaders',
  fonts: ['./fonts/Geist-Regular.ttf', './fonts/Geist-SemiBold.ttf', './fonts/Geist-Black.ttf'],
  setup(entries, given) {
    [web, limits] = [entries, given];
    const step = web.step.bind(web);
    web.step = (events, now, lim) => {
      const began = performance.now();
      const frame = step(events, now, lim);
      if (frame.tag === 'Returned') call('spent', performance.now() - began);
      return frame;
    };
    call('drawn_with', names[backend.toLowerCase()] ?? backend);
    if (first) {
      call('become_next');
    } else {
      call('start_at', named());
      shown = call('at');
    }
    // A phone has one window at a time.
    const windows = !matchMedia('(pointer: coarse)').matches;
    return web.can(windows && !first, 'AudioContext' in window && !first, home.replace(/^https?:\/\/|\/$/g, ''), limits);
  },
  afterStep() {
    const asks = call('asks');
    if (first) {
      if (first.closed) return window.close();
      const hands = asks.filter((ask) => ask.tag === 'Tell').map((ask) => ask.value);
      return first.postMessage({ at: place(), hands }, location.origin);
    }
    follow();
    asks.forEach(answer);
    if (next?.closed) shutNext();
    if (!next) return;
    const world = call('world');
    if (world.tag === 'Some') next.postMessage(world.value, location.origin);
  },
  onStatus(message) {
    backend = message.match(/^Loading WASM \((.*)\)/)?.[1] ?? backend;
    if (message.includes(' quads ')) note.hidden = true;
  },
}).then((app) => {
  schedule = app.schedule;
}).catch((err) => {
  console.error(err);
  note.hidden = false;
  note.textContent = `The page could not start: ${err?.message ?? err}`;
});
