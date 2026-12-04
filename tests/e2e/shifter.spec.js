import { test, expect, connect, lastWrite, gearText, waitFrame, configure, touchSession, pointIn, flick, rest } from './helpers.js';

const MANUAL = { mode: 'real', gearbox: 'manual' };

async function throttle(p) {
  const tz = (await pointIn(p, '#throttleTrack')).box;
  // y at 15% from the top: solid gas. dx moves the thumb sideways from the track centre.
  return (dx = 0, frac = 0.15) => ({ x: tz.x + tz.width / 2 + dx, y: tz.y + tz.height * frac, id: 1 });
}

const displayOf = (p, ids) => p.evaluate((ids) => ids.map((i) => getComputedStyle(document.getElementById(i)).display), ids);

test.describe('H-pattern stick', () => {
  test.use({ settings: { ...MANUAL, shifter: 'stick' } });

  test('shows the stick, not the paddles', async ({ app: p }) => {
    const [hshift, shiftUp] = await displayOf(p, ['hshift', 'shiftUp']);
    expect(hshift).not.toBe('none');
    expect(shiftUp).toBe('none');
  });

  test('1 -> 2 -> N -> R, refused gears, neutral rev, steering hold', async ({ app: p }) => {
    await connect(p);
    const T = await touchSession(p);
    const hb = (await pointIn(p, '#hshift')).box;
    const H = (x, y, id = 5) => ({ x: hb.x + (x / 120) * hb.width, y: hb.y + (y / 120) * hb.height, id });
    const path = (a, b, n = 8) => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
    const drag = async (pts) => {
      await T.start([H(...pts[0])]);
      for (const q of pts.slice(1)) await T.move([H(...q)]);
      await T.end();
    };
    const gas = await throttle(p);
    const tz = (await pointIn(p, '#throttleTrack')).box;
    const brake = { x: tz.x + tz.width / 2, y: tz.y + tz.height * 0.9, id: 1 };

    expect(await gearText(p)).toBe('1');

    // 1 -> 2: straight down the first column
    await drag([...path([25, 24], [25, 60]), ...path([25, 60], [25, 96])]);
    await expect.poll(() => gearText(p)).toBe('2');

    // 2 -> neutral row -> right -> down the last column = reverse (the car is standing still)
    await drag([...path([25, 96], [25, 60]), ...path([25, 60], [95, 60]), ...path([95, 60], [95, 96])]);
    await expect.poll(() => gearText(p)).toBe('R');

    // gas in reverse drives backwards
    await T.start([gas()]);
    const rev = await waitFrame(p, (f) => f.thr < -15, { timeout: 5000 });
    expect(rev.thr).toBeLessThan(-15);
    await T.end();

    // R -> 1 while still rolling backwards is refused: the gear is not engaged (stays out, in N)
    await drag([...path([95, 96], [95, 60]), ...path([95, 60], [25, 60]), ...path([25, 60], [25, 24])]);
    expect(await gearText(p)).not.toBe('1');
    expect(await gearText(p)).toBe('N');

    // brake until stopped, then 1 engages
    await T.start([brake]);
    await waitFrame(p, (f) => f.thr === 0, { timeout: 8000 });
    await T.end();
    await drag(path([25, 40], [25, 24]));
    await expect.poll(() => gearText(p)).toBe('1');

    // neutral: revving does not move the car
    await drag(path([25, 24], [25, 60]));
    await expect.poll(() => gearText(p)).toBe('N');
    await T.start([gas()]);
    await p.waitForTimeout(600);
    expect((await lastWrite(p)).thr).toBe(0);
    await T.end();
    await drag(path([25, 60], [25, 24]));
    await expect.poll(() => gearText(p)).toBe('1');

    // with the stick selected, swiping the gas does NOT shift
    await T.start([gas()]);
    await p.waitForTimeout(800);
    await flick(T, gas, 0, 60);
    await p.waitForTimeout(250);
    expect(await gearText(p)).toBe('1');
    await T.end();

    // realistic mode: steering stays where the thumb left it
    const sb = (await pointIn(p, '#steerTrack')).box;
    const steerPt = { x: sb.x + sb.width * 0.7, y: sb.y + sb.height / 2, id: 7 };
    await T.start([steerPt]);
    await waitFrame(p, (f) => f.st > 40);
    await T.end();
    await p.waitForTimeout(400);
    const held = (await lastWrite(p)).st;
    expect(held).toBeGreaterThan(60);                              // printed 85 for a 70% touch

    // arcade mode: steering centres on release
    await configure(p, { mode: 'arcade' });
    await T.start([steerPt]);
    await waitFrame(p, (f) => f.st > 40);
    await T.end();
    await waitFrame(p, (f) => f.st === 0, { timeout: 3000 });
  });
});

test.describe('swipe shifter', () => {
  for (const shifter of ['paddles', 'stick', 'swipe']) {
    test.describe(`shifter = ${shifter}`, () => {
      test.use({ settings: { ...MANUAL, shifter } });

      test('only the swipe shifter reacts to a flick; slow drift never shifts', async ({ app: p }) => {
        const [hshift, shiftUp] = await displayOf(p, ['hshift', 'shiftUp']);
        expect(hshift !== 'none').toBe(shifter === 'stick');
        expect(shiftUp !== 'none').toBe(shifter === 'paddles');

        const T = await touchSession(p);
        const at = await throttle(p);
        await T.start([at()]);
        await p.waitForTimeout(1500);                              // moving, so 2nd gear is allowed
        expect(await gearText(p)).toBe('1');

        await flick(T, at, 0, 60);                                 // quick flick right = up
        await p.waitForTimeout(250);
        const afterUp = await gearText(p);
        expect(afterUp).toBe(shifter === 'swipe' ? '2' : '1');

        // thumb returns to the centre fast: that is not a downshift
        await flick(T, at, 60, 0);
        await p.waitForTimeout(250);
        expect(await gearText(p)).toBe(afterUp);

        // slow drift (60 px over ~1.2 s): never a shift
        for (let i = 1; i <= 30; i++) { await T.move([at(i * 2)]); await p.waitForTimeout(40); }
        expect(await gearText(p)).toBe(afterUp);
        await T.end();
      });
    });
  }

  test.describe('re-arming and the centre band', () => {
    test.use({ settings: { ...MANUAL, shifter: 'swipe' } });

    test('flick up/down from the centre; overshoot back is no shift; flick from the side is no shift', async ({ app: p }) => {
      const T = await touchSession(p);
      const at = await throttle(p);
      const P = (dx) => at(dx, 0.45);                              // light gas, car moves but stays in range
      await T.start([P(0)]);
      await p.waitForTimeout(1500);
      await rest(p, T, P, 0, 200);

      await flick(T, P, 0, 50);                                    // 1 -> 2
      await p.waitForTimeout(250);
      await expect.poll(() => gearText(p)).toBe('2');

      await flick(T, P, 50, -22);                                  // fast return and overshoot: disarmed, no shift
      await p.waitForTimeout(250);
      expect(await gearText(p)).toBe('2');

      await flick(T, P, -22, 0);
      await rest(p, T, P, 0, 300);                                 // rests in the centre band: re-armed
      await flick(T, P, 0, 50);                                    // 2 -> 3 (may be refused if the engine is too slow, so only check it did not drop)
      await p.waitForTimeout(250);
      expect(['2', '3']).toContain(await gearText(p));
      const g = await gearText(p);

      await flick(T, P, 50, 0);
      await rest(p, T, P, 0, 300);
      await flick(T, P, 0, -50);                                   // flick left = down one gear
      await p.waitForTimeout(250);
      expect(Number(await gearText(p))).toBe(Number(g) - 1);
      const g2 = await gearText(p);

      // park the thumb off-centre, outside the band, then flick from there: no shift
      for (let i = 1; i <= 25; i++) { await T.move([P(i * 1.2)]); await p.waitForTimeout(16); }
      await rest(p, T, P, 30, 300);
      await flick(T, P, 30, 80);
      await p.waitForTimeout(250);
      expect(await gearText(p)).toBe(g2);
      await T.end();
    });

    test('a thumb resting perfectly still in the centre re-arms; a sparse fast flick still shifts', async ({ app: p }) => {
      const T = await touchSession(p);
      const at = await throttle(p);
      const P = (dx) => at(dx, 0.45);
      await T.start([P(0)]);
      await p.waitForTimeout(1200);
      await flick(T, P, 0, 50);                                    // 1 -> 2, disarms
      await expect.poll(() => gearText(p)).toBe('2');
      await T.move([P(0)]);                                        // back to the centre in one jump
      await p.waitForTimeout(300);                                 // perfectly still: no events at all
      await T.move([P(40)]); await T.move([P(55)]);                // first sample already outside the band
      await expect.poll(() => gearText(p)).toBe('3');
      await T.end();
    });
  });

  test.describe('settings migration (stored settings without ver)', () => {
    test.use({ settings: { mode: 'real', gearbox: 'manual', shifter: 'paddles' }, rawSettings: true });

    test('an old save is moved to the swipe shifter once and stamped ver 2', async ({ app: p }) => {
      expect(await p.$eval('#shifter', (e) => e.value)).toBe('swipe');
      expect(await p.$eval('#shiftUp', (e) => getComputedStyle(e).display)).toBe('none');
      const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('hybridx.settings')));
      expect(saved.ver).toBe(2);
      expect(saved.shifter).toBe('swipe');

      // the migration is one-time: a later user choice of paddles sticks across a reload
      await configure(p, { shifter: 'paddles' });
      await p.reload();
      await p.click('#splash');
      expect(await p.$eval('#shifter', (e) => e.value)).toBe('paddles');
    });
  });
});

test.describe('swipe hint', () => {
  const visibleHints = (p) => p.$$eval('.swipehint', (els) => els.filter((e) => getComputedStyle(e).display !== 'none' && e.offsetParent).map((e) => e.parentElement.id));

  for (const controls of ['sliders', 'wheel']) {
    test.describe(`controls = ${controls}`, () => {
      test.describe('swipe shifter', () => {
        test.use({ settings: { ...MANUAL, shifter: 'swipe', controls } });
        test('hints show on the gas control(s)', async ({ app: p }) => {
          const vis = await visibleHints(p);
          if (controls === 'sliders') expect(vis).toEqual(['throttleKnob']);
          else expect(vis.sort()).toEqual(['brakePedal', 'gasPedal']);
        });
      });
      test.describe('paddles', () => {
        test.use({ settings: { ...MANUAL, shifter: 'paddles', controls } });
        test('no hint', async ({ app: p }) => {
          expect(await visibleHints(p)).toEqual([]);
        });
      });
    });
  }

  test.describe('flash classes', () => {
    test.use({ settings: { ...MANUAL, shifter: 'swipe' } });

    test('arrows pop on a shift and flag a refused one', async ({ app: p }) => {
      const arrows = () => p.$$eval('#throttleKnob .swipehint b', (bs) => bs.map((b) => b.className));
      expect(await arrows()).toEqual(['', '']);                    // [down/left, up/right]

      await p.keyboard.press('e');                                 // keyboard upshift
      await expect.poll(async () => (await arrows())[1]).toContain('pop');
      await expect.poll(() => gearText(p)).toBe('2');            // gear text catches up on the next frame

      await p.waitForTimeout(200);
      await p.keyboard.press('q');                                 // downshift 2 -> 1
      await expect.poll(async () => (await arrows())[0]).toContain('pop');
      await expect.poll(() => gearText(p)).toBe('1');

      await p.waitForTimeout(200);
      await p.keyboard.press('q');                                 // already in 1st: refused
      await expect.poll(async () => (await arrows())[0]).toContain('nope');
      expect(await gearText(p)).toBe('1');
    });
  });
});
