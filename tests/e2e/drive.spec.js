import { test, expect, connect, lastWrite, gearText, speedText, waitFrame, configure, touchSession, pointIn } from './helpers.js';
import { LIGHT_BRAKE, LIGHT_HEAD, TRACK_RAIL } from '../../protocol.js';

const IDLE = TRACK_RAIL | LIGHT_HEAD | LIGHT_BRAKE;   // 0x23: car at rest, brake light on
const DRIVING = TRACK_RAIL | LIGHT_HEAD;              // 0x22
const ENGINE_OFF = TRACK_RAIL;                        // 0x20: headlights out

async function gasBrake(p) {
  const tz = (await pointIn(p, '#throttleTrack')).box;
  const x = tz.x + tz.width / 2;
  return {
    gas: (frac = 0.1) => ({ x, y: tz.y + tz.height * frac, id: 1 }),
    brake: { x, y: tz.y + tz.height * 0.9, id: 1 },
  };
}

test.describe('realistic mode', () => {
  test('paddle shift, speed gauge, coasting, mph, and the menu stops the car', async ({ app: p }) => {
    test.setTimeout(90000);
    await connect(p);
    expect(await p.evaluate(() => document.querySelector('.bar').offsetHeight)).toBeLessThanOrEqual(40);
    await configure(p, { mode: 'real', shifter: 'paddles' });
    expect(await gearText(p)).toBe('1');

    const T = await touchSession(p);
    const { gas } = await gasBrake(p);
    await T.start([gas()]);
    await waitFrame(p, (f) => f.thr > 0);
    await p.waitForTimeout(1200);                                  // let the car pick up speed in 1st

    const up = (await pointIn(p, '#shiftUp')).box;
    const pad = { x: up.x + up.width / 2, y: up.y + up.height / 2, id: 2 };
    await T.start([gas(), pad]);
    await T.end([pad]);                                            // tap the upshift paddle while holding gas
    await expect.poll(() => gearText(p)).toBe('2');
    await expect.poll(() => speedText(p), { timeout: 5000 }).toBeGreaterThan(40);
    expect(await p.evaluate(() => window.__ac.map((a) => a.state))).toContain('running');

    // release the gas: the car coasts down smoothly to a stop (no pedal = engine braking)
    await T.end();
    const samples = [];
    for (let i = 0; i < 4; i++) { samples.push((await lastWrite(p)).thr); await p.waitForTimeout(800); }
    expect(samples[0]).toBeGreaterThan(samples[3]);
    for (let i = 1; i < samples.length; i++) expect(samples[i]).toBeLessThanOrEqual(samples[i - 1]);
    await waitFrame(p, (f) => f.thr === 0, { timeout: 40000 });   // scale physics: a long roll-out
    await expect.poll(() => speedText(p), { timeout: 5000 }).toBe(0);

    // gauge scale and unit follow the unit setting
    expect(await p.$eval('#unitText', (e) => e.textContent)).toBe('KM/H');
    expect(await p.$$eval('#ticks text', (t) => t.at(-1).textContent)).toBe('300');
    await configure(p, { unit: 'mph' });
    expect(await p.$eval('#unitText', (e) => e.textContent)).toBe('MPH');
    expect(await p.$$eval('#ticks text', (t) => t.at(-1).textContent)).toBe('200');

    // opening the settings while the thumb is down stops the car
    await T.start([gas()]);
    await waitFrame(p, (f) => f.thr > 0);
    await T.end();
    await p.click('#openConfig');
    await waitFrame(p, (f) => f.thr === 0, { timeout: 3000 });
    await p.click('#closeConfig');
    expect(await p.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(await p.evaluate(() => innerHeight));
  });
});

for (const mode of ['arcade', 'real']) {
  test.describe(`speed gauge, ${mode}`, () => {
    test('stays steady under a jittering thumb (no flicker)', async ({ app: p }) => {
      await connect(p);
      if (mode === 'real') await configure(p, { mode: 'real' });
      const T = await touchSession(p);
      const tz = (await pointIn(p, '#throttleTrack')).box;
      const base = { x: tz.x + tz.width / 2, y: tz.y + tz.height * 0.3 };
      await T.start([{ ...base, id: 1 }]);
      await p.waitForTimeout(mode === 'real' ? 3000 : 500);

      // ±2 px thumb jitter every ~16 ms while we sample the gauge every frame
      let run = true, i = 0;
      const jitter = (async () => {
        while (run) {
          await T.move([{ x: base.x + ((i % 3) - 1) * 2, y: base.y + (((i * 7) % 5) - 2), id: 1 }]);
          i++; await new Promise((r) => setTimeout(r, 16));
        }
      })();
      const speeds = await p.evaluate((ms) => new Promise((res) => {
        const out = []; const t0 = performance.now();
        const f = () => { out.push(+document.getElementById('speedText').textContent); performance.now() - t0 < ms ? requestAnimationFrame(f) : res(out); };
        f();
      }), 1500);
      run = false; await jitter; await T.end();

      let flips = 0;
      for (let k = 2; k < speeds.length; k++) if ((speeds[k] - speeds[k - 1]) * (speeds[k - 1] - speeds[k - 2]) < 0) flips++;
      expect(speeds.length).toBeGreaterThan(30);
      expect(Math.min(...speeds)).toBeGreaterThan(30);               // actually moving
      expect(flips).toBeLessThanOrEqual(2);                          // monotone ramp / hold, not a flickering number
      // realistic: scale physics still accelerate here, so only a smooth ramp is required (flips above)
      if (mode === 'arcade') expect(Math.max(...speeds) - Math.min(...speeds)).toBeLessThan(25);
    });
  });
}

test.describe('engine on/off', () => {
  test('arcade: engine off means no drive and the rail-only flag', async ({ app: p }) => {
    await connect(p);
    expect((await lastWrite(p)).fl).toBe(IDLE);

    const T = await touchSession(p);
    const { gas } = await gasBrake(p);
    await p.click('#engineBtn');                                   // engine off
    await T.start([gas()]);
    const f = await waitFrame(p, (x) => x.fl === ENGINE_OFF);
    expect(f.thr).toBe(0);
    await p.waitForTimeout(300);
    expect((await lastWrite(p)).thr).toBe(0);
    await T.end();

    await p.click('#engineBtn');                                   // engine on again
    await waitFrame(p, (x) => x.fl === IDLE);
  });

  test('realistic: engine off while driving lets the car coast, off stays off, on restores lights', async ({ app: p }) => {
    test.setTimeout(90000);
    await connect(p);
    await configure(p, { mode: 'real' });
    const T = await touchSession(p);
    const { gas, brake } = await gasBrake(p);

    await T.start([gas()]);
    await p.waitForTimeout(2500);
    const driving = await waitFrame(p, (f) => f.thr > 15);
    expect(driving.fl).toBe(DRIVING);

    await p.click('#engineBtn');                                   // engine off, gas still down
    await waitFrame(p, (f) => f.fl === ENGINE_OFF);
    const early = (await lastWrite(p)).thr;
    expect(early).toBeLessThan(driving.thr + 1);                   // no more drive
    await p.waitForTimeout(1500);
    const later = await lastWrite(p);
    expect(later.thr).toBeLessThan(early);                         // still decelerating, gas ignored
    expect(later.fl).toBe(ENGINE_OFF);

    await T.end();
    await waitFrame(p, (f) => f.thr === 0, { timeout: 40000 });    // coasted to a stop (scale physics: slow)

    await T.start([brake]);                                        // holding brake at standstill: no reverse
    await p.waitForTimeout(1000);
    expect((await lastWrite(p)).thr).toBe(0);
    expect(await gearText(p)).toBe('1');
    await T.end();

    await T.start([gas()]);                                        // gas with engine off at standstill: no drive
    await p.waitForTimeout(400);
    expect((await lastWrite(p)).thr).toBe(0);
    await T.end();

    await p.click('#engineBtn');
    await waitFrame(p, (f) => f.fl === IDLE);
  });
});
