import { devices } from '@playwright/test';
import { test, expect, touchSession, pointIn } from './helpers.js';

const knobs = (p) => p.evaluate(() => ({
  throttle: document.getElementById('throttleKnob').style.top,
  steer: document.getElementById('steerKnob').style.left,
}));

test.describe('landscape layout and two-thumb input', () => {
  test('fits the viewport without scrolling and shows no rotate hint', async ({ app: p }) => {
    const lay = await p.evaluate(() => ({
      vw: innerWidth, vh: innerHeight,
      sh: document.documentElement.scrollHeight, sw: document.documentElement.scrollWidth,
      rotate: getComputedStyle(document.getElementById('rotate')).display,
      barH: document.querySelector('.bar').offsetHeight,
    }));
    expect(lay.sh).toBeLessThanOrEqual(lay.vh);
    expect(lay.sw).toBeLessThanOrEqual(lay.vw);
    expect(lay.rotate).toBe('none');
    expect(lay.barH).toBeLessThanOrEqual(40);
  });

  test('throttle and steering work at the same time, independently', async ({ app: p }) => {
    const tz = (await pointIn(p, '#throttleTrack')).box;
    const sz = (await pointIn(p, '#steerTrack')).box;
    const T = await touchSession(p);
    const gas = { x: tz.x + tz.width / 2, y: tz.y + tz.height * 0.1, id: 1 };       // near the top: full gas
    const steer = { x: sz.x + sz.width * 0.3, y: sz.y + sz.height / 2, id: 2 };     // left of centre

    await T.start([gas]);
    await T.start([gas, steer]);
    expect(await knobs(p)).toEqual({ throttle: '10%', steer: '30%' });

    await T.move([gas, { ...steer, x: sz.x + sz.width * 0.9 }]);
    expect(await knobs(p)).toEqual({ throttle: '10%', steer: '90%' });

    // lift the gas finger only: throttle returns to centre, the steering finger keeps its grip
    await T.end([gas]);
    expect(await knobs(p)).toEqual({ throttle: '50%', steer: '90%' });

    await T.end();
    expect(await knobs(p)).toEqual({ throttle: '50%', steer: '50%' });
  });
});

// Settings and help pop-ups must fit without inner scrolling or clipping at every supported viewport.
const sizes = [
  ['iPhone 13 landscape', null],
  ['iPhone 13 with Bluefy bar', { device: 'iPhone 13 landscape', viewport: { width: 750, height: 300 } }],
  ['iPhone SE landscape', null],
  ['Pixel 7 landscape', null],
  ['small 640x300', { device: 'iPhone 13 landscape', viewport: { width: 640, height: 300 } }],
];

for (const [name, custom] of sizes) {
  const { defaultBrowserType, ...dev } = devices[custom?.device ?? name];
  for (const mode of ['arcade', 'real']) {
    test.describe(`pop-ups: ${name} [${mode}]`, () => {
      test.use({ ...dev, ...(custom ? { viewport: custom.viewport } : {}), settings: { mode, controls: 'wheel' } });

      test('settings and help cards fit', async ({ app: p }) => {
        const overflow = [];
        const check = async (sel, label) => {
          const r = await p.$eval(sel, (e) => ({ sh: e.scrollHeight, ch: e.clientHeight, sw: e.scrollWidth, cw: e.clientWidth }));
          if (r.sh > r.ch + 1 || r.sw > r.cw + 1) overflow.push(`${label} ${r.sw}x${r.sh} in ${r.cw}x${r.ch}`);
        };
        const vp = p.viewportSize();
        if (custom) expect(vp).toEqual(custom.viewport);

        await p.click('#openConfig');
        await expect(p.locator('#configPanel')).toBeVisible();
        await check('#configPanel', 'settings');

        const topics = await p.$$eval('#configPanel [data-help]', (els) => els.filter((e) => e.offsetParent).map((e) => e.dataset.help));
        expect(topics.length).toBeGreaterThanOrEqual(mode === 'real' ? 9 : 7);
        for (const topic of topics) {
          await p.click(`[data-help="${topic}"]`);
          await expect(p.locator('#helpCard')).toBeVisible();
          await check('#helpCard', topic);
          await p.click('#closeHelp');
        }

        await p.click('#closeConfig');
        await p.click('#openHelp');
        await expect(p.locator('#helpCard')).toBeVisible();
        await check('#helpCard', 'drive help');
        expect(overflow).toEqual([]);
      });
    });
  }
}

test('settings link to the source on GitHub opens in a new tab', async ({ page }) => {
  await page.goto('/');
  await page.click('#splash'); await page.click('#openConfig');
  const a = page.locator('#configPanel a[href="https://github.com/l4ci/HybridX"]');
  await expect(a).toBeVisible();
  await expect(a).toHaveAttribute('target', '_blank');
});

test('start watchdog: a broken module shows the error and a reload button on the splash', async ({ page }) => {
  await page.route('**/js/gauge.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'export const nothing = 1;' }));  // stale module: missing exports
  await page.goto('/');
  await page.click('#splash');
  await expect(page.locator('#bootError')).toBeVisible();
  await expect(page.locator('#bootError pre')).not.toBeEmpty();
});

test('start watchdog stays hidden when the app starts', async ({ page }) => {
  await page.goto('/');
  await page.click('#splash');
  await page.waitForTimeout(600);
  await expect(page.locator('#bootError')).toBeHidden();
});
