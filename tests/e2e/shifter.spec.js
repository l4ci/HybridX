import { test, expect, connect, gearText, waitFrame, configure, touchSession, pointIn, flick } from './helpers.js';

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

  test('smoke: 1 -> 2 -> N -> R through the real gate, gas in R reverses', async ({ app: p }) => {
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
  });
});

test.describe('swipe shifter', () => {
  for (const shifter of ['paddles', 'stick', 'swipe']) {
    test.describe(`shifter = ${shifter}`, () => {
      test.use({ settings: { ...MANUAL, shifter } });

      test('smoke: only the swipe shifter reacts to a flick', async ({ app: p }) => {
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
        await T.end();
      });
    });
  }

  test.describe('paddles', () => {
    test.use({ settings: { ...MANUAL, shifter: 'paddles' } });

    test('smoke: the up paddle shifts', async ({ app: p }) => {
      await p.dispatchEvent('#shiftUp', 'pointerdown');
      await expect.poll(() => gearText(p)).toBe('2');
    });
  });

  test.describe('settings migration (stored settings without ver)', () => {
    test.use({ settings: { mode: 'real', gearbox: 'manual', shifter: 'paddles', assist: 0x60 }, rawSettings: true });

    test('an old save gets the swipe shifter and the High assist once and is stamped ver 3', async ({ app: p }) => {
      expect(await p.$eval('#shifter', (e) => e.value)).toBe('swipe');
      expect(await p.$eval('#shiftUp', (e) => getComputedStyle(e).display)).toBe('none');
      const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('hybridx.settings')));
      expect(saved.ver).toBe(3);
      expect(saved.shifter).toBe('swipe');
      expect(saved.assist).toBe(0x22);                             // the old default 0x60 barely assists
      expect(await p.$eval('#assist', (e) => e.value)).toBe(String(0x22));

      // the migration is one-time: a later user choice of paddles sticks across a reload
      await configure(p, { shifter: 'paddles', assist: String(0x60) });
      await p.reload();
      await p.click('#splash');
      expect(await p.$eval('#shifter', (e) => e.value)).toBe('paddles');
      expect(await p.$eval('#assist', (e) => e.value)).toBe(String(0x60));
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
