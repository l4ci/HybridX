import { test, expect, connect, dropLink, failNextConnects, btStats, writeCount, waitFrame, touchSession, pointIn } from './helpers.js';

const status = (p) => p.locator('#status');
const button = (p) => p.locator('#connect span');

test.describe('auto-reconnect', () => {
  test('a dropped link reconnects to the same device without the chooser', async ({ app: p }) => {
    await connect(p);
    expect(await btStats(p)).toEqual({ connects: 1, requests: 1 });

    await dropLink(p);
    await expect(status(p)).toContainText('reconnecting… (attempt 1)');
    await expect(status(p)).toHaveClass(/reconnecting/);
    await expect(button(p)).toHaveText('Cancel');

    await expect(status(p)).toHaveText('HYBRID-FAKE');
    await expect(status(p)).not.toHaveClass(/reconnecting/);
    await expect(button(p)).toHaveText('Disconnect');
    expect(await btStats(p)).toEqual({ connects: 2, requests: 1 });   // connect() again, no requestDevice()

    const n = await writeCount(p);                                    // the heartbeat is back
    await expect.poll(() => writeCount(p)).toBeGreaterThan(n);
  });

  test('failed attempts back off and count up, then it works', async ({ app: p }) => {
    await connect(p);
    await failNextConnects(p, 2);
    await dropLink(p);
    await expect(status(p)).toContainText('attempt 3', { timeout: 4000 });   // 0.5 s + 1 s
    await expect(status(p)).toHaveText('HYBRID-FAKE', { timeout: 5000 });    // + 2 s
    expect((await btStats(p)).connects).toBe(4);                             // 1 first + 2 failed + 1 good
  });

  test('Disconnect while reconnecting stops the retries', async ({ app: p }) => {
    await connect(p);
    await failNextConnects(p, 1000);
    await dropLink(p);
    await expect(status(p)).toContainText('attempt 2', { timeout: 3000 });
    await expect(button(p)).toHaveText('Cancel');
    await p.click('#connect');
    await expect(status(p)).toHaveText('disconnected');
    await expect(button(p)).toHaveText('Connect');
    const { connects } = await btStats(p);
    await p.waitForTimeout(2500);                                            // a live loop would retry within 2 s
    expect((await btStats(p)).connects).toBe(connects);
    await expect(status(p)).toHaveText('disconnected');
  });

  test('gas lock: a thumb held through the drop gives 0 until lifted and pressed again', async ({ app: p }) => {
    await connect(p);
    const tz = (await pointIn(p, '#throttleTrack')).box;
    const at = (frac) => ({ x: tz.x + tz.width / 2, y: tz.y + tz.height * frac, id: 1 });
    const T = await touchSession(p);
    await T.start([at(0.1)]);
    await waitFrame(p, (f) => f.thr > 0);

    await dropLink(p);
    await waitFrame(p, () => true);
    await expect(status(p)).toContainText('reconnecting');
    // A real thumb jitters: keep nudging it all the way through the reconnect.
    for (let i = 0; i < 40 && (await status(p).textContent()) !== 'HYBRID-FAKE'; i++) { await T.move([at(0.1 + (i % 2) * 0.01)]); await p.waitForTimeout(50); }
    await expect(status(p)).toHaveText('HYBRID-FAKE');
    const n = await writeCount(p);
    for (let i = 0; i < 20; i++) { await T.move([at(0.1 + (i % 2) * 0.01)]); await p.waitForTimeout(25); }
    await expect(p.locator('#gasHint')).toBeVisible();
    const after = await p.evaluate((k) => window.__w.slice(k), n);
    expect(after.length).toBeGreaterThan(3);
    expect(after.every((f) => f.thr === 0)).toBe(true);

    await T.end();                                                           // lift
    await expect(p.locator('#gasHint')).toBeHidden();
    await T.start([at(0.1)]);                                                // press again
    await waitFrame(p, (f) => f.thr > 0);
    await T.end();
  });

  test('gas lock: also holds for the keyboard', async ({ app: p }) => {
    await connect(p);
    await p.keyboard.down('ArrowUp');
    await waitFrame(p, (f) => f.thr > 0);
    await dropLink(p);
    await expect(status(p)).toHaveText('HYBRID-FAKE');
    const n = await writeCount(p);
    await p.keyboard.down('ArrowUp');                                        // key repeat while still held
    await p.waitForTimeout(400);
    expect((await p.evaluate((k) => window.__w.slice(k), n)).every((f) => f.thr === 0)).toBe(true);
    await p.keyboard.up('ArrowUp');
    await p.keyboard.down('ArrowUp');
    await waitFrame(p, (f) => f.thr > 0);
    await p.keyboard.up('ArrowUp');
  });
});
