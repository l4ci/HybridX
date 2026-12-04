// Shared helpers for the HybridX e2e tests.
import { test as base, expect } from '@playwright/test';

// Fake Web Bluetooth: every characteristic write is decoded and pushed onto window.__w.
//   thr   = signed throttle   ((b[6] - 0xdf + 384) % 256) - 128
//   st    = signed steering   b[7] as int8
//   fl    = flags byte        b[14]
//   b     = all 20 bytes
// Also tracks AudioContext instances in window.__ac.
//
// window.__bt controls the fake car:
//   drop()          fire 'gattserverdisconnected' (the car went away)
//   failNext = n    the next n gatt.connect() calls reject
//   connects        gatt.connect() calls so far; requests = requestDevice() calls so far
//   notify(tile, batt)  push a 20-byte telemetry notification (byte 10 battery, byte 12 tile; null = 0xff)
export const FAKE_BLUETOOTH = `
(() => {
  window.__w = [];
  window.__ac = [];
  const AC = window.AudioContext;
  if (AC) window.AudioContext = class extends AC { constructor(...a) { super(...a); window.__ac.push(this); } };
  const bt = window.__bt = { connects: 0, requests: 0, failNext: 0, connected: false, drop: null, notify: null };
  const chars = {};
  const ch = (uuid) => chars[uuid] ??= Object.assign(new EventTarget(), {
    uuid,
    value: null,
    startNotifications: async () => {},
    writeValue: async (x) => {
      const b = new Uint8Array(x.buffer ? x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) : x);
      window.__w.push({
        t: performance.now(),
        thr: ((b[6] - 0xdf + 384) % 256) - 128,
        st: b[7] > 127 ? b[7] - 256 : b[7],
        fl: b[14],
        b: Array.from(b),
      });
    },
  });
  const device = Object.assign(new EventTarget(), { name: 'HYBRID-FAKE' });
  const gone = () => { bt.connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); };
  device.gatt = {
    connect: async () => {
      bt.connects++;
      if (bt.failNext > 0) { bt.failNext--; throw new DOMException('fake connect failure', 'NetworkError'); }
      bt.connected = true;
      return { getPrimaryService: async () => ({ getCharacteristic: async (u) => ch(u) }) };
    },
    disconnect() { if (bt.connected) setTimeout(gone, 0); },   // like the real thing: the event comes after
  };
  bt.drop = gone;
  bt.notify = (tile, batt = 150) => {
    const b = new Uint8Array(20); b[10] = batt; b[12] = tile === null ? 0xff : tile;
    const tx = ch('6e400003-b5a3-f393-e0a9-e50e24dcca9e');
    tx.value = new DataView(b.buffer);
    tx.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  Object.defineProperty(navigator, 'bluetooth', { value: {
    getAvailability: async () => true,
    requestDevice: async () => { bt.requests++; return device; },
  } });
})();
`;

// Seed localStorage 'hybridx.settings' once per context (survives reloads inside the
// same page only if the app saves it back, so we guard with a sessionStorage flag).
// ver:2 is included so the one-time swipe-shifter migration does not override the shifter.
export function settingsScript(settings, { ver = 2 } = {}) {
  const s = ver == null ? settings : { ver, ...settings };
  return `if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem('__seeded', '1'); localStorage.setItem('hybridx.settings', ${JSON.stringify(JSON.stringify(s))}); }`;
}

// Fixture options:
//   settings : object seeded into localStorage (default: clean storage, i.e. app defaults)
//   rawSettings: if true, no ver:2 is added (migration test)
//   fakeBle  : install the fake navigator.bluetooth (default true)
export const test = base.extend({
  settings: [null, { option: true }],
  rawSettings: [false, { option: true }],
  fakeBle: [true, { option: true }],
  errors: async ({}, use) => { const e = []; await use(e); },
  app: async ({ context, page, settings, rawSettings, fakeBle, errors }, use) => {
    if (fakeBle) await context.addInitScript(FAKE_BLUETOOTH);
    if (settings) await context.addInitScript(settingsScript(settings, { ver: rawSettings ? null : 2 }));
    else await context.addInitScript(`if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem('__seeded','1'); localStorage.clear(); }`);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await dismissSplash(page);
    await use(page);
    expect(errors, 'uncaught page errors').toEqual([]);
  },
});
export { expect };

export async function dismissSplash(page) {
  await page.click('#splash');
  await expect(page.locator('#splash')).toBeHidden();
  await page.waitForTimeout(300); // let the layout settle after the splash fades
}

export async function connect(page) {
  await page.click('#connect');
  await expect.poll(() => page.evaluate(() => window.__w.length)).toBeGreaterThan(0);
}

// Fake-car controls (see FAKE_BLUETOOTH)
export const dropLink = (page) => page.evaluate(() => window.__bt.drop());
export const failNextConnects = (page, n) => page.evaluate((k) => { window.__bt.failNext = k; }, n);
export const btStats = (page) => page.evaluate(() => ({ connects: window.__bt.connects, requests: window.__bt.requests }));
export const pushTile = (page, tile) => page.evaluate((t) => window.__bt.notify(t), tile);

export const lastWrite = (page) => page.evaluate(() => window.__w.at(-1));
export const writeCount = (page) => page.evaluate(() => window.__w.length);
export const gearText = (page) => page.locator('#gearText').textContent();
export const speedText = async (page) => Number(await page.locator('#speedText').textContent());

// Poll until the most recent frame satisfies predicate(frame); returns the frame.
export async function waitFrame(page, pred, { timeout = 5000 } = {}) {
  let found;
  await expect.poll(async () => {
    const f = await lastWrite(page);
    if (f && pred(f)) { found = f; return true; }
    return false;
  }, { timeout }).toBe(true);
  return found;
}

// Settings dialog helpers
export async function openConfig(page) { await page.click('#openConfig'); }
export async function closeConfig(page) { await page.click('#closeConfig'); }
export async function configure(page, opts) {
  await openConfig(page);
  for (const [id, val] of Object.entries(opts)) await page.selectOption('#' + id, val);
  await closeConfig(page);
}

// ---- CDP multi-touch -------------------------------------------------------
export async function touchSession(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const sleep = (ms) => page.waitForTimeout(ms);
  return {
    cdp,
    start: (pts) => send('touchStart', pts),   // pass ALL active points (existing + new)
    move: (pts) => send('touchMove', pts),     // pass ALL active points
    // CDP semantics: touchEnd lists the points that are LIFTED. No argument lifts every finger.
    end: (lifted = []) => send('touchEnd', lifted),
    // Move a single point linearly from a to b over `ms` in ~16 ms steps.
    async slide(id, a, b, ms, extra = []) {
      const n = Math.max(1, Math.round(ms / 16));
      for (let i = 1; i <= n; i++) {
        await send('touchMove', [{ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n, id }, ...extra]);
        await sleep(16);
      }
    },
    // Drag one finger through a list of {x,y} points (touchStart at first, touchEnd at the end).
    async drag(id, pts, { end = true, extra = [] } = {}) {
      await send('touchStart', [{ ...pts[0], id }, ...extra]);
      for (const q of pts.slice(1)) await send('touchMove', [{ ...q, id }, ...extra]);
      if (end) await send('touchEnd', extra);
    },
  };
}

// Centre / fractional point of an element's bounding box.
export async function pointIn(page, sel, fx = 0.5, fy = 0.5) {
  const b = await page.locator(sel).boundingBox();
  return { x: b.x + b.width * fx, y: b.y + b.height * fy, box: b };
}

// Fast sideways flick of a single finger: back-to-back moves, no sleeps, so it is well inside
// the app's 250 ms flick window even on a loaded machine. `from`/`to` are x offsets, `at(dx)` builds the point.
export async function flick(T, at, from, to, stepPx = 10) {
  // Steps are small (10 px) because the app only starts a swipe from move events inside its 18 px centre band.
  const steps = Math.max(1, Math.ceil(Math.abs(to - from) / stepPx));
  for (let i = 1; i <= steps; i++) await T.move([at(from + (to - from) * i / steps)]);
}

// Keep a finger "resting" at x with tiny +/-1 px moves. The app only measures rest time from move events.
export async function rest(page, T, at, x, ms = 300) {
  const n = Math.ceil(ms / 20);
  for (let i = 0; i < n; i++) { await T.move([at(x + (i % 2))]); await page.waitForTimeout(16); }
  return x + 1;
}
