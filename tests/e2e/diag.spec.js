import { test as base, expect } from '@playwright/test';
import { FAKE_BLUETOOTH, lastWrite, writeCount, pushTile } from './helpers.js';

const test = base.extend({
  errors: async ({}, use) => { await use([]); },
  diag: async ({ context, page, errors }, use) => {
    await context.addInitScript(FAKE_BLUETOOTH);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('/diag.html');
    await use(page);
    expect(errors, 'page errors').toEqual([]);
  },
});

const connect = async (p) => {
  await p.click('#connect');
  await expect.poll(() => writeCount(p)).toBeGreaterThan(0);
};
const frameWith = (p, pred) => expect.poll(async () => { const f = await lastWrite(p); return !!f && !!pred(f.b); }).toBe(true);
const setRange = (p, sel, v) => p.$eval(sel, (el, x) => { el.value = x; el.dispatchEvent(new Event('input', { bubbles: true })); }, String(v));
const signed = (b) => (b > 127 ? b - 256 : b);

test('loads without errors and without horizontal overflow (iPhone 13 landscape)', async ({ diag: p }) => {
  expect(p.viewportSize().width).toBeLessThan(900);
  const m = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: innerWidth }));
  expect(m.sw).toBeLessThanOrEqual(m.vw);
  await expect(p.locator('#stop')).toBeVisible();
  await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(p.locator('#stop')).toBeVisible();      // sticky bar
  const m2 = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: innerWidth }));
  expect(m2.sw).toBeLessThanOrEqual(m2.vw);
});

test('no horizontal overflow on narrow and desktop widths', async ({ diag: p }) => {
  for (const [w, h] of [[640, 300], [390, 844], [1440, 900]]) {
    await p.setViewportSize({ width: w, height: h });
    const m = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: innerWidth }));
    expect(m.sw, `${w}x${h}`).toBeLessThanOrEqual(m.vw);
  }
});

test('manual sliders, link toggle, assist and flags change the written frame', async ({ diag: p }) => {
  await connect(p);
  await setRange(p, '#thr', 30);
  await setRange(p, '#s7', -50);                       // linked: byte 9 follows
  await frameWith(p, (b) => b[6] === 0xdf + 30 && b[7] === 206 && b[9] === 206);
  await p.uncheck('#link');
  await setRange(p, '#s9', 80);
  await frameWith(p, (b) => b[7] === 206 && b[9] === 80);
  await setRange(p, '#s7', 10);
  await frameWith(p, (b) => b[7] === 10 && b[9] === 80);
  await p.check('#link');                              // linking again copies byte 7 to byte 9
  await frameWith(p, (b) => b[7] === 10 && b[9] === 10);
  await p.selectOption('#assist', '0x42');
  await frameWith(p, (b) => b[10] === 0x42);
  await p.selectOption('#assist', 'custom');
  await p.fill('#assistHex', '0x7a');
  await frameWith(p, (b) => b[10] === 0x7a);
  await p.check('#f-blink'); await p.check('#f-brake'); await p.check('#f-free'); await p.uncheck('#f-rail'); await p.uncheck('#f-head');
  await frameWith(p, (b) => b[14] === (0x04 | 0x01 | 0x80));
  const f = await lastWrite(p);
  expect(await p.textContent('#preview')).toBe(f.b.map((x) => x.toString(16).padStart(2, '0')).join(' '));
  // reverse stays clamped
  await setRange(p, '#thr', -64);
  await frameWith(p, (b) => b[6] === 0x9f);
});

test('STOP, disconnect and a hidden page zero the throttle', async ({ diag: p }) => {
  await connect(p);
  await setRange(p, '#thr', 40);
  await frameWith(p, (b) => b[6] === ((0xdf + 40) & 0xff));
  await p.click('#stop');
  await frameWith(p, (b) => b[6] === 0xdf);
  expect(await p.inputValue('#thr')).toBe('0');

  await setRange(p, '#thr', 40);
  await frameWith(p, (b) => b[6] === ((0xdf + 40) & 0xff));
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await frameWith(p, (b) => b[6] === 0xdf);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); });

  await setRange(p, '#thr', 40);
  await p.click('#connect');                            // Disconnect
  await expect(p.locator('#connect span')).toHaveText('Connect');
  expect(await p.inputValue('#thr')).toBe('0');
  expect((await lastWrite(p)).b[6]).toBe(0xdf);
});

test('heartbeat pause sends nothing for N seconds, then resumes', async ({ diag: p }) => {
  await connect(p);
  await p.fill('#hbThr', '20');
  await p.click('#hbDrive');
  await frameWith(p, (b) => b[6] === 0xdf + 20);
  await p.click('[data-pause="1"]');
  await expect(p.locator('#hbState')).toContainText('NOT sending');
  const n0 = await writeCount(p);
  await p.waitForTimeout(600);
  expect(await writeCount(p)).toBe(n0);                // nothing sent during the pause
  await expect.poll(() => writeCount(p), { timeout: 4000 }).toBeGreaterThan(n0);
  const w = await p.evaluate(() => window.__w.map((x) => x.t));
  const gaps = w.slice(1).map((t, i) => t - w[i]);
  const big = Math.max(...gaps);
  expect(big).toBeGreaterThan(900);
  expect(big).toBeLessThan(2000);
  // The last frame before the silence still drives: the car must stop from the missing heartbeat,
  // not from a throttle-0 frame sent just before the pause (that made the first real-car run useless).
  const beforeGap = await p.evaluate((i) => window.__w[i].b[6], gaps.indexOf(big));
  expect(beforeGap).toBe(0xdf + 20);
  expect((await lastWrite(p)).b[6]).toBe(0xdf);         // resumes at throttle 0: no surprise restart
  await p.click('#hbStoppedNow');
  const ev = await p.evaluate(() => JSON.parse(localStorage.getItem('hybridx.diag')).events.at(-1));
  expect(ev.label).toBe('stopped after');
  expect(ev.ms).toBeGreaterThan(900);
});

test('pause needs a running car; STOP during a pause resumes sending at zero', async ({ diag: p }) => {
  await connect(p);
  await p.click('[data-pause="10"]');
  await expect(p.locator('[data-rec="hb"]')).toContainText('Drive first');
  await p.click('#hbDrive');
  await p.click('[data-pause="10"]');
  await expect(p.locator('#hbState')).toContainText('NOT sending');
  await p.click('#stop');
  await frameWith(p, (b) => b[6] === 0xdf);
  await expect(p.locator('#hbState')).not.toContainText('NOT sending');
});

test('guided presets set byte 7 and 9 apart, in rail and free mode', async ({ diag: p }) => {
  await connect(p);
  await p.locator('#b79Rows button', { hasText: 'b7=-100 b9=0' }).first().click();
  await frameWith(p, (b) => signed(b[7]) === -100 && b[9] === 0 && (b[14] & 0x20) && !(b[14] & 0x80) && b[6] === 0xdf + 15);
  await p.locator('#b79Rows button', { hasText: 'b7=0 b9=100' }).nth(1).click();
  await frameWith(p, (b) => b[7] === 0 && b[9] === 100 && !(b[14] & 0x20) && (b[14] & 0x80));
  await p.click('[data-b79="changes lane"]');
  await p.locator('#t-assist [data-assist="0x22"]').click();
  await frameWith(p, (b) => b[10] === 0x22 && b[6] === 0xdf + 15);
  await p.fill('[data-note="assist.0x22"]', 'wobbles less');
});

test('tile changes show in the log, highlight and persist; tile mark records the code', async ({ diag: p }) => {
  await connect(p);
  await pushTile(p, 0x03);
  await expect(p.locator('#tileNow')).toContainText('Left curve');
  await pushTile(p, 0x0a);
  await expect(p.locator('#tileLog')).toContainText('0x0a');
  await expect(p.locator('#tileLog')).toContainText('0x03');
  await expect(p.locator('#rawHex .chg')).not.toHaveCount(0);
  await expect(p.locator('#tilesSeen .chip.cur')).toContainText('0x0a');
  await expect(p.locator('#rawHex span').nth(12)).toHaveClass('chg');
  await expect(p.locator('#rawHex span').nth(2)).not.toHaveClass('chg');
  await p.click('#tileMark');
  await expect(p.locator('[data-rec="tile"]')).toContainText('start/finish mark');
  // battery: first sample at once, mark buttons record the raw value
  await expect(p.locator('#battSum')).toContainText('first 150');
  await p.click('#battFull');
  await p.fill('[data-note="tile"]', 'saw 0x0a');
  await p.reload();
  await expect(p.locator('[data-note="tile"]')).toHaveValue('saw 0x0a');
  await expect(p.locator('#tileLog')).toContainText('0x0a');
  await p.click('#clear');
  await p.click('#clear');
  await expect(p.locator('[data-note="tile"]')).toHaveValue('');
  await expect(p.locator('#tileLog')).toHaveText('');
});

test('copy report builds JSON with notes and logs', async ({ diag: p }) => {
  await p.evaluate(() => { window.__clip = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__clip = t; } } }); });
  await connect(p);
  await p.fill('[data-note="hb"]', 'car stopped after 2 s');
  await p.fill('[data-note="general"]', 'red car');
  await pushTile(p, 0x01);
  await p.click('[data-hb="car stopped"]');
  await p.click('#battEmpty');
  await expect(p.locator('#tileLog')).toContainText('0x01');
  await p.click('#copy');
  await expect(p.locator('#copyState')).toContainText('copied');
  const r = JSON.parse(await p.evaluate(() => window.__clip));
  expect(r.notes.hb).toBe('car stopped after 2 s');
  expect(r.notes.general).toBe('red car');
  expect(r.userAgent).toBeTruthy();
  expect(r.device).toBe('HYBRID-FAKE');
  expect(r.tileLog.map((e) => e.code)).toContain('0x01');
  expect(r.battery.log.length).toBeGreaterThan(0);
  expect(r.battery.summary.first).toBe(150);
  expect(r.lastRawNotifications.length).toBeGreaterThan(0);
  expect(r.events.map((e) => e.label)).toEqual(expect.arrayContaining(['car stopped', 'stopped from empty']));
  expect(r.commandsUsed.assist).toContain('0x22');
  expect(r.commandsUsed.flags).toContain('0x22');
});

test('copy report falls back to a textarea when the clipboard is blocked', async ({ diag: p }) => {
  await p.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }));
  await p.fill('[data-note="general"]', 'note x');
  await p.click('#copy');
  await expect(p.locator('#reportText')).toBeVisible();
  expect(JSON.parse(await p.inputValue('#reportText')).notes.general).toBe('note x');
});

test('rolling raw list keeps at most 30 notifications', async ({ diag: p }) => {
  await connect(p);
  for (let i = 0; i < 40; i++) await pushTile(p, i % 5);
  await expect.poll(() => p.evaluate(() => document.getElementById('rawList').textContent.split('\n').length)).toBe(30);
});

test('a touch drag scrolls the page (body must not swallow the scroll)', async ({ diag: p }) => {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Input.synthesizeScrollGesture', { x: 420, y: 250, yDistance: -300, gestureSourceType: 'touch' });
  await expect.poll(() => p.evaluate(() => scrollY)).toBeGreaterThan(100);
});
