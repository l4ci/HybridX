import { devices } from '@playwright/test';
import { test, expect, connect, lastWrite, waitFrame, touchSession, pointIn } from './helpers.js';

// Fake motion sensor. setTilt(roll, pitch) streams devicemotion events at ~60 Hz. roll = wheel angle in
// degrees (positive = top edge tilted right = clockwise), pitch = tilt towards the user. The vector is built
// the way the spec describes it (reaction to gravity, points up) in the screen frame, then rotated into the
// device frame for the stubbed screen angle. iOS reports the opposite sign: pass ios to negate it.
const SENSOR = `
(() => {
  const st = window.__tilt = { roll: 0, pitch: 0, angle: 0, ios: false, timer: 0, on: false, count: 0 };
  const emit = () => {
    const r = st.roll * Math.PI / 180, p = st.pitch * Math.PI / 180, a = st.angle * Math.PI / 180;
    const sx = -Math.sin(r) * Math.cos(p), sy = Math.cos(r) * Math.cos(p), sz = Math.sin(p);
    const c = Math.cos(a), s = Math.sin(a), k = (st.ios ? -1 : 1) * 9.81;
    const ev = new Event('devicemotion');
    ev.accelerationIncludingGravity = { x: k * (c * sx + s * sy), y: k * (-s * sx + c * sy), z: k * sz };
    ev.interval = 16; st.count++;
    window.dispatchEvent(ev);
  };
  st.start = () => { if (!st.timer) st.timer = setInterval(emit, 16); };
  Object.defineProperty(screen.orientation, 'angle', { get: () => st.angle, configurable: true });
})();
`;
const tilt = (p, o) => p.evaluate((o) => { Object.assign(window.__tilt, o); window.__tilt.start(); }, o);
const steerByte = async (p) => (await lastWrite(p)).st;
const settle = (p) => p.waitForTimeout(450);          // the 60 ms low-pass needs a few time constants

test.beforeEach(async ({ context }) => { await context.addInitScript(SENSOR); });

for (const angle of [90, 270]) {
  test.describe(`tilt steering, screen angle ${angle}`, () => {
    test.use({ settings: { controls: 'tilt', mode: 'arcade' } });

    test('right tilt steers right, left tilt steers left', async ({ app: p }) => {
      await tilt(p, { angle, roll: 0 });
      await connect(p);
      await settle(p);
      await tilt(p, { roll: 12 });
      await waitFrame(p, (f) => f.st > 40);
      await tilt(p, { roll: -40 });
      await waitFrame(p, (f) => f.st === -127);
      await tilt(p, { roll: 40 });
      await waitFrame(p, (f) => f.st === 127);
    });

    test('pitch does not steer', async ({ app: p }) => {
      await tilt(p, { angle, roll: 0 });
      await connect(p);
      for (const pitch of [0, 25, -25, 50]) {
        await tilt(p, { pitch });
        await settle(p);
        expect(await steerByte(p)).toBe(0);
      }
      await tilt(p, { roll: 10, pitch: 0 });
      await settle(p);
      const base = await steerByte(p);
      expect(base).toBeGreaterThan(20);
      await tilt(p, { pitch: 35 });
      await settle(p);
      expect(Math.abs((await steerByte(p)) - base)).toBeLessThanOrEqual(2);
    });
  });
}

test.describe('tilt steering', () => {
  test.use({ settings: { controls: 'tilt', mode: 'arcade' } });

  test.describe('iOS (requestPermission present)', () => {
    test.beforeEach(async ({ context }) => {
      await context.addInitScript(`
        window.DeviceMotionEvent = window.DeviceMotionEvent || class {};
        window.DeviceMotionEvent.requestPermission = async () => { window.__asked = (window.__asked || 0) + 1; return 'granted'; };
        window.__tilt.ios = true;
      `);
    });
    test('permission is requested on the splash tap; sign convention is flipped back', async ({ app: p }) => {
      expect(await p.evaluate(() => window.__asked)).toBeGreaterThan(0);
      await tilt(p, { angle: 90, roll: 30 });
      await connect(p);
      await waitFrame(p, (f) => f.st === 127);
      await tilt(p, { angle: 270, roll: -30 });
      await waitFrame(p, (f) => f.st === -127);
    });
    test('Reset centre works with permission granted', async ({ app: p }) => {
      await tilt(p, { angle: 90, roll: 0 });
      await p.click('#openConfig');
      await p.click('#tiltReset');
      await expect(p.locator('#tiltReset')).toHaveText('Centre set');
    });
  });

  test.describe('iOS, selecting tilt in the settings', () => {
    test.use({ settings: { controls: 'sliders' } });
    test.beforeEach(async ({ context }) => {
      await context.addInitScript(`
        window.DeviceMotionEvent = window.DeviceMotionEvent || class {};
        window.DeviceMotionEvent.requestPermission = async () => { window.__asked = (window.__asked || 0) + 1; return 'granted'; };
      `);
    });
    test('asks for permission from the select change', async ({ app: p }) => {
      expect(await p.evaluate(() => window.__asked || 0)).toBe(0);
      await p.click('#openConfig');
      await p.selectOption('#controlsSel', 'tilt');
      expect(await p.evaluate(() => window.__asked)).toBe(1);
    });
  });

  test.describe('iOS, permission denied', () => {
    test.beforeEach(async ({ context }) => {
      await context.addInitScript(`
        window.DeviceMotionEvent = window.DeviceMotionEvent || class {};
        window.DeviceMotionEvent.requestPermission = async () => 'denied';
      `);
    });
    test('shows a notice and the pedals still work', async ({ app: p }) => {
      await expect(p.locator('#notice')).toContainText('denied');
      await connect(p);
      const T = await touchSession(p);
      const gas = await pointIn(p, '#gasPedal', 0.5, 0.9);
      await T.start([{ x: gas.x, y: gas.y, id: 1 }]);
      await waitFrame(p, (f) => f.thr > 60 && f.st === 0);
      await T.end();
    });
  });

  test('sensitivity scales the steering', async ({ app: p }) => {
    await tilt(p, { angle: 90, roll: 10 });
    await connect(p);
    await settle(p);
    const at = async (deg) => {
      await p.click('#openConfig');
      await p.selectOption('#tiltDeg', String(deg));
      await p.click('#closeConfig');
      await settle(p);
      return steerByte(p);
    };
    const s15 = await at(15), s25 = await at(25), s45 = await at(45);
    expect(s15).toBeGreaterThan(s25);
    expect(s25).toBeGreaterThan(s45);
    expect(s45).toBeGreaterThan(0);
    // 10 deg with 2 deg dead zone: (10-2)/(25-2) of full lock
    expect(Math.abs(s25 - 127 * 8 / 23)).toBeLessThanOrEqual(3);
  });

  test('dead zone: a 1 degree tilt is straight', async ({ app: p }) => {
    await tilt(p, { angle: 90, roll: 1 });
    await connect(p);
    await settle(p);
    expect(await steerByte(p)).toBe(0);
    await tilt(p, { roll: -1.5 });
    await settle(p);
    expect(await steerByte(p)).toBe(0);
    await tilt(p, { roll: 5 });
    await waitFrame(p, (f) => f.st > 0);
  });

  test('Reset centre makes the current tilt straight and is saved', async ({ app: p }) => {
    await tilt(p, { angle: 90, roll: 20 });
    await connect(p);
    await waitFrame(p, (f) => f.st > 80);
    await p.click('#openConfig');
    await p.click('#tiltReset');
    await expect(p.locator('#tiltReset')).toHaveText('Centre set');
    await p.click('#closeConfig');
    await tilt(p, { roll: 20 });
    await waitFrame(p, (f) => f.st === 0);
    await tilt(p, { roll: 32 });
    await waitFrame(p, (f) => f.st > 30);
    expect(await p.evaluate(() => JSON.parse(localStorage.getItem('hybridx.settings')).tiltCentre)).toBeCloseTo(20, 0);
  });

  test('flat phone holds the last steering value', async ({ app: p }) => {
    await tilt(p, { angle: 90, roll: 15 });
    await connect(p);
    await waitFrame(p, (f) => f.st > 50);
    const before = await steerByte(p);
    await tilt(p, { pitch: 88 });          // lying flat
    await settle(p);
    expect(Math.abs((await steerByte(p)) - before)).toBeLessThanOrEqual(2);
  });

  test('pedals give throttle and brake while tilting', async ({ app: p }) => {
    await tilt(p, { angle: 90, roll: 15 });
    await connect(p);
    const T = await touchSession(p);
    const gas = await pointIn(p, '#gasPedal', 0.5, 0.9);
    await T.start([{ x: gas.x, y: gas.y, id: 1 }]);
    const f = await waitFrame(p, (f) => f.thr > 60 && f.st > 20);
    expect(f.thr).toBeGreaterThan(60);
    await T.end();
    await waitFrame(p, (f) => f.thr === 0);
    const brake = await pointIn(p, '#brakePedal', 0.5, 0.9);
    await T.start([{ x: brake.x, y: brake.y, id: 2 }]);
    await waitFrame(p, (f) => f.thr < 0 || f.fl !== undefined);
    await T.end();
  });

  test('keyboard steering overrides tilt while a key is held', async ({ app: p }) => {
    await tilt(p, { angle: 90, roll: 0 });
    await connect(p);
    await p.keyboard.down('ArrowLeft');
    await settle(p);
    expect(await steerByte(p)).toBe(-127);
    await p.keyboard.up('ArrowLeft');
    await tilt(p, { roll: 15 });
    await waitFrame(p, (f) => f.st > 50);
  });

  test('no sensor data shows a notice, pedals still work', async ({ app: p }) => {
    // no events are sent at all
    await expect(p.locator('#notice')).toContainText('No motion sensor data', { timeout: 4000 });
    await connect(p);
    const T = await touchSession(p);
    const gas = await pointIn(p, '#gasPedal', 0.5, 0.9);
    await T.start([{ x: gas.x, y: gas.y, id: 1 }]);
    const f = await waitFrame(p, (f) => f.thr > 60);
    expect(f.st).toBe(0);
    await T.end();
    // data arriving later clears the notice
    await tilt(p, { angle: 90, roll: 0 });
    await expect(p.locator('#notice')).toBeHidden();
  });

});

test.describe('tilt layout', () => {
  test.use({ settings: { controls: 'tilt', mode: 'arcade' } });

  test('brake left, gas right, wheel and sliders hidden, indicator visible, no overflow', async ({ app: p }) => {
    const r = await p.evaluate(() => {
      const box = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
      const vis = (id) => getComputedStyle(document.getElementById(id)).display !== 'none';
      return {
        tz: box('throttleZone'), sz: box('steerZone'), brake: box('brakePedal'), gas: box('gasPedal'), gauge: box('gauge'), bar: box('tiltBar'),
        gasParent: document.getElementById('gasPedal').parentElement.id,
        wheel: vis('wheel'), steerTrack: vis('steerTrack'), throttleTrack: vis('throttleTrack'), bar_: vis('tiltBar'),
        sh: document.documentElement.scrollHeight, vh: innerHeight, sw: document.documentElement.scrollWidth, vw: innerWidth,
      };
    });
    expect(r.gasParent).toBe('steerZone');
    expect(r.wheel || r.steerTrack || r.throttleTrack).toBe(false);
    expect(r.bar_).toBe(true);
    expect(r.brake.x).toBeGreaterThanOrEqual(r.tz.x); expect(r.brake.x + r.brake.w).toBeLessThanOrEqual(r.tz.x + r.tz.w + 1);
    expect(r.gas.x).toBeGreaterThanOrEqual(r.sz.x); expect(r.gas.x + r.gas.w).toBeLessThanOrEqual(r.sz.x + r.sz.w + 1);
    expect(r.brake.w).toBeGreaterThan(r.tz.w * 0.8); expect(r.gas.w).toBeGreaterThan(r.sz.w * 0.8);
    expect(r.gas.x).toBeGreaterThan(r.brake.x);
    expect(r.bar.y).toBeGreaterThanOrEqual(r.gauge.y + r.gauge.h - 1);          // under the gauge, not over it
    expect(r.bar.y + r.bar.h).toBeLessThanOrEqual(r.vh);
    expect(r.sh).toBeLessThanOrEqual(r.vh); expect(r.sw).toBeLessThanOrEqual(r.vw);
  });

  test('switching back to sliders returns the gas pedal and hides tilt items', async ({ app: p }) => {
    await p.click('#openConfig');
    await expect(p.locator('#tiltDeg')).toBeVisible();
    await expect(p.locator('#tiltReset')).toBeVisible();
    await p.selectOption('#controlsSel', 'sliders');
    await expect(p.locator('#tiltDeg')).toBeHidden();
    await expect(p.locator('#tiltReset')).toBeHidden();
    await p.click('#closeConfig');
    expect(await p.evaluate(() => document.getElementById('gasPedal').parentElement.id)).toBe('pedals');
    await expect(p.locator('#tiltBar')).toBeHidden();
    await expect(p.locator('#steerTrack')).toBeVisible();
  });
});

test.describe('tilt layout with paddles (realistic, manual)', () => {
  test.use({ settings: { controls: 'tilt', mode: 'real', gearbox: 'manual', shifter: 'paddles' } });
  test('paddles do not overlap the pedals', async ({ app: p }) => {
    const b = (sel) => p.locator(sel).boundingBox();
    const [up, down, gas, brake] = [await b('#shiftUp'), await b('#shiftDown'), await b('#gasPedal'), await b('#brakePedal')];
    const overlap = (a, c) => a.x < c.x + c.width && c.x < a.x + a.width && a.y < c.y + c.height && c.y < a.y + a.height;
    expect(overlap(up, gas)).toBe(false);
    expect(overlap(down, brake)).toBe(false);
    expect(overlap(up, brake)).toBe(false);
    expect(overlap(down, gas)).toBe(false);
  });
});

// Settings and help pop-ups with the extra tilt rows must still fit.
const sizes = [
  ['iPhone 13 landscape', null],
  ['small 640x300', { device: 'iPhone 13 landscape', viewport: { width: 640, height: 300 } }],
  ['Pixel 7 landscape', null],
];
for (const [name, custom] of sizes) {
  const { defaultBrowserType, ...dev } = devices[custom?.device ?? name];
  for (const mode of ['arcade', 'real']) {
    test.describe(`tilt pop-ups: ${name} [${mode}]`, () => {
      test.use({ ...dev, ...(custom ? { viewport: custom.viewport } : {}), settings: { mode, controls: 'tilt' } });
      test('settings and help cards fit', async ({ app: p }) => {
        const overflow = [];
        const check = async (sel, label) => {
          const r = await p.$eval(sel, (e) => ({ sh: e.scrollHeight, ch: e.clientHeight, sw: e.scrollWidth, cw: e.clientWidth }));
          if (r.sh > r.ch + 1 || r.sw > r.cw + 1) overflow.push(`${label} ${r.sw}x${r.sh} in ${r.cw}x${r.ch}`);
        };
        await p.click('#openConfig');
        await check('#configPanel', 'settings');
        const topics = await p.$$eval('#configPanel [data-help]', (els) => els.filter((e) => e.offsetParent).map((e) => e.dataset.help));
        expect(topics).toContain('tiltDeg');
        expect(topics).toContain('tiltReset');
        for (const topic of topics) {
          await p.click(`[data-help="${topic}"]`);
          await expect(p.locator('#helpCard')).toBeVisible();
          await check('#helpCard', topic);
          await p.click('#closeHelp');
        }
        await p.click('#closeConfig');
        await p.click('#openHelp');
        await check('#helpCard', 'drive help');
        expect(overflow).toEqual([]);
      });
    });
  }
}

test.describe('tilt with a gamepad', () => {
  test.use({ settings: { controls: 'tilt', mode: 'arcade' } });
  test('a centred stick with the trigger held leaves the steering to tilt', async ({ app: p }) => {
    await tilt(p, { angle: 90, roll: 0 });
    await connect(p);
    await settle(p);
    await p.evaluate(() => {
      const b = (v) => ({ value: v, pressed: v > 0.5 });
      window.__pad = { axes: [0, 0], buttons: Array.from({ length: 8 }, (_, i) => b(i === 7 ? 0.8 : 0)) };
      navigator.getGamepads = () => [window.__pad];
    });
    await tilt(p, { roll: 40 });
    await waitFrame(p, (f) => f.st === 127 && f.thr > 20);
    await p.evaluate(() => { window.__pad.axes[0] = -1; });    // the stick steers over tilt
    await waitFrame(p, (f) => f.st === -127);
    await p.evaluate(() => { window.__pad.axes[0] = 0; });     // centred again: tilt is back
    await waitFrame(p, (f) => f.st === 127);
  });
});
