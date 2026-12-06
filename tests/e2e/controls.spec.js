import { test, expect, connect, lastWrite, waitFrame, touchSession, pointIn } from './helpers.js';

test.describe('steering slider (default controls)', () => {
  test('knob, wheel icon and steer byte follow the thumb; releasing centres', async ({ app: p }) => {
    await connect(p);
    const t = (await pointIn(p, '#steerTrack')).box;
    const cx = t.x + t.width / 2, cy = t.y + t.height / 2;
    const T = await touchSession(p);
    const state = async () => ({
      knobX: await p.$eval('#steerKnob', (e) => { const r = e.getBoundingClientRect(); return r.x + r.width / 2; }),
      wheel: Number((await p.$eval('#wheelRot', (e) => e.getAttribute('transform'))).match(/rotate\((-?[\d.]+)/)[1]),
      straight: await p.$eval('#wheelMark', (e) => e.classList.contains('straight')),
    });

    // 20% left of centre: partial left lock
    await T.start([{ x: cx - t.width * 0.2, y: cy, id: 1 }]);
    await waitFrame(p, (f) => f.st < -60);
    const left = await state();
    expect((await lastWrite(p)).st).toBeGreaterThan(-100);          // not yet full lock
    expect(left.knobX).toBeLessThan(cx);
    expect(left.wheel).toBeLessThan(-60);
    expect(left.straight).toBe(false);

    // back to within 3% of centre: dead zone, dead straight
    await T.move([{ x: cx - t.width * 0.03, y: cy, id: 1 }]);
    await waitFrame(p, (f) => f.st === 0);
    const near = await state();
    expect(near.wheel).toBe(0);
    expect(near.straight).toBe(true);

    // 35% right: full lock, clamped at 127 and the wheel icon at 120 degrees
    await T.move([{ x: cx + t.width * 0.35, y: cy, id: 1 }]);
    await waitFrame(p, (f) => f.st === 127);
    const right = await state();
    expect(right.knobX).toBeGreaterThan(cx + t.width * 0.2);
    expect(right.wheel).toBeCloseTo(120, 0);
    expect(right.straight).toBe(false);

    // arcade mode: letting go snaps back to centre
    await T.end();
    await waitFrame(p, (f) => f.st === 0);
    const released = await state();
    expect(released.knobX).toBeCloseTo(cx, 0);
    expect(released.wheel).toBe(0);
    expect(released.straight).toBe(true);
  });
});

test.describe('wheel + pedals controls', () => {
  test.use({ settings: { controls: 'wheel' } });

  test('shows pedals and wheel, hides the sliders', async ({ app: p }) => {
    const display = await p.evaluate(() => Object.fromEntries(['pedals', 'wheel', 'steerTrack', 'throttleTrack']
      .map((i) => [i, getComputedStyle(document.getElementById(i)).display])));
    expect(display.pedals).not.toBe('none');
    expect(display.wheel).not.toBe('none');
    expect(display.steerTrack).toBe('none');
    expect(display.throttleTrack).toBe('none');
  });

  test('gas is progressive, wheel turns and clamps at full lock, brake reverses', async ({ app: p }) => {
    await connect(p);
    const T = await touchSession(p);
    const wb = (await pointIn(p, '#wheel')).box;
    const cx = wb.x + wb.width / 2, cy = wb.y + wb.height / 2, R = wb.width * 0.4;
    const at = (deg, id = 2) => ({ x: cx + R * Math.cos((deg - 90) * Math.PI / 180), y: cy + R * Math.sin((deg - 90) * Math.PI / 180), id });
    const gas = (await pointIn(p, '#gasPedal')).box, brk = (await pointIn(p, '#brakePedal')).box;

    // gas: light at the top of the pedal, hard at the bottom
    const g1 = { x: gas.x + gas.width / 2, y: gas.y + gas.height * 0.05, id: 1 };
    const g2 = { ...g1, y: gas.y + gas.height * 0.95 };
    await T.start([g1]);
    const light = await waitFrame(p, (f) => f.thr > 0);
    expect(light.thr).toBeGreaterThan(5);
    expect(light.thr).toBeLessThan(60);
    await T.move([g2]);
    const hard = await waitFrame(p, (f) => f.thr > 100);
    expect(hard.thr).toBeGreaterThan(light.thr);

    // second finger grabs the wheel at 12 o'clock and turns it 45 degrees right
    await T.start([g2, at(0)]);
    for (let d = 5; d <= 45; d += 5) await T.move([g2, at(d)]);
    const f45 = await waitFrame(p, (f) => f.st > 40);
    expect(f45.st).toBeGreaterThan(50);       // about half lock (printed 61 for 45 degrees)
    expect(f45.st).toBeLessThan(75);
    const rot = Number((await p.$eval('#wheelRot', (e) => e.getAttribute('transform'))).match(/rotate\((-?[\d.]+)/)[1]);
    expect(rot).toBeCloseTo(45, 0);

    // 120 degrees is clamped to full lock
    for (let d = 50; d <= 120; d += 5) await T.move([g2, at(d)]);
    await waitFrame(p, (f) => f.st === 127);

    // lift only the wheel finger: it springs back to straight by itself while the gas stays down
    await T.end([at(120)]);
    await waitFrame(p, (f) => f.st === 0, { timeout: 3000 });
    await expect(p.locator('#wheelMark')).toHaveClass(/straight/);
    expect((await lastWrite(p)).thr).toBeGreaterThan(100);

    await T.end();
    await waitFrame(p, (f) => f.thr === 0);

    // brake pedal: negative throttle byte
    await T.start([{ x: brk.x + brk.width / 2, y: brk.y + brk.height * 0.9, id: 3 }]);
    const b = await waitFrame(p, (f) => f.thr < -20);
    expect(b.thr).toBeLessThan(-40);
    await T.end();

    // sound engine started in the (arcade) wheel mode as well
    const audio = await p.evaluate(() => window.__ac.map((a) => a.state));
    expect(audio).toContain('running');
  });
});

// A fake gamepad the main loop polls: RT = buttons[7], LT = buttons[6], stick = axes[0].
const pad = (p, { rt = 0, lt = 0, x = 0 } = {}) => p.evaluate(({ rt, lt, x }) => {
  const b = (v) => ({ value: v, pressed: v > 0.5 });
  window.__pad = { axes: [x, 0], buttons: Array.from({ length: 8 }, (_, i) => b(i === 7 ? rt : i === 6 ? lt : 0)) };
  navigator.getGamepads = () => [window.__pad];
}, { rt, lt, x });

test.describe('gamepad release', () => {
  test.describe('realistic mode', () => {
    test.use({ settings: { mode: 'real', gearbox: 'auto' } });
    test('letting go of the triggers rolls the car out instead of stopping it dead', async ({ app: p }) => {
      await connect(p);
      await pad(p, { rt: 1 });
      await waitFrame(p, (f) => f.thr > 20, { timeout: 5000 });
      await pad(p);                                              // everything released
      await p.waitForTimeout(300);
      expect((await lastWrite(p)).thr).toBeGreaterThan(10);       // still rolling
    });
  });
  test.describe('arcade mode', () => {
    test('releasing the triggers and stick zeroes gas and steering', async ({ app: p }) => {
      await connect(p);
      await pad(p, { rt: 0.8, x: 0.7 });
      await waitFrame(p, (f) => f.thr > 20 && f.st > 20);
      await pad(p);
      await waitFrame(p, (f) => f.thr === 0 && f.st === 0, { timeout: 2000 });
    });
  });
});

test.describe('gamepad and hard stops', () => {
  test('a held trigger does not drive while the settings are open, and not after them until let go', async ({ app: p }) => {
    await connect(p);
    await pad(p, { rt: 0.8 });
    await waitFrame(p, (f) => f.thr > 20);
    await p.click('#openConfig');
    await waitFrame(p, (f) => f.thr === 0);
    await p.waitForTimeout(200);
    expect((await lastWrite(p)).thr).toBe(0);                  // the trigger is still pulled
    await p.click('#closeConfig');
    await p.waitForTimeout(200);
    expect((await lastWrite(p)).thr).toBe(0);                  // still held after the stop
    await pad(p);
    await p.waitForTimeout(100);
    await pad(p, { rt: 0.8 });
    await waitFrame(p, (f) => f.thr > 20);                     // let go once: it drives again
  });
});

// iOS fires no click while another finger is down, so buttons used while driving react to the pointer.
test.describe('buttons while a thumb holds the gas', () => {
  for (const [id, check] of [
    ['openConfig', (p) => expect(p.locator('#config')).toHaveClass(/open/)],
    ['engineBtn', (p) => expect(p.locator('#engineBtn')).not.toHaveClass(/\bon\b/)],
  ]) {
    test(`#${id} works with a second finger`, async ({ app: p }) => {
      await connect(p);
      const T = await touchSession(p);
      const tz = (await pointIn(p, '#throttleTrack')).box;
      const gas = { x: tz.x + tz.width / 2, y: tz.y + tz.height * 0.2, id: 1 };
      const b = (await pointIn(p, '#' + id)).box;
      const tap = { x: b.x + b.width / 2, y: b.y + b.height / 2, id: 2 };
      await T.start([gas]);
      await waitFrame(p, (f) => f.thr > 0);
      await T.start([gas, tap]);
      await T.end([tap]);
      await check(p);
      await T.end();
    });
  }
});
