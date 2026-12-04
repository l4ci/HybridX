import { test, expect, connect, dropLink, pushTile } from './helpers.js';

const txt = (p, id) => p.locator('#' + id);
const DASH = '-:--.-';

test.describe('lap timer', () => {
  test('counts laps from start/finish tiles, debounces, and resets on tap', async ({ app: p }) => {
    await connect(p);
    await expect(txt(p, 'lapNo')).toHaveText('LAP –');
    await expect(txt(p, 'lapNow')).toHaveText(DASH);

    await pushTile(p, 0x02);                                                 // a normal piece: nothing
    await expect(txt(p, 'lapNo')).toHaveText('LAP –');
    await pushTile(p, 0x01);                                                 // first crossing starts lap 1
    await expect(txt(p, 'lapNo')).toHaveText('LAP 1');
    await expect(txt(p, 'lapNow')).not.toHaveText(DASH);
    const t0 = await txt(p, 'lapNow').textContent();
    await expect.poll(() => txt(p, 'lapNow').textContent()).not.toBe(t0);   // the clock ticks without telemetry

    await pushTile(p, 0x01);                                                 // still on the tile: no count
    await pushTile(p, 0x02); await pushTile(p, 0x01);                        // crossing again, but < 3 s: debounced
    await expect(txt(p, 'lapNo')).toHaveText('LAP 1');
    await expect(txt(p, 'lapLast')).toHaveText(DASH);

    await p.waitForTimeout(3100);
    await pushTile(p, 0x02); await pushTile(p, 0x01);
    await expect(txt(p, 'lapNo')).toHaveText('LAP 2');
    await expect(txt(p, 'lapLast')).not.toHaveText(DASH);
    expect(await txt(p, 'lapBest').textContent()).toBe(await txt(p, 'lapLast').textContent());

    await p.waitForTimeout(3100);
    await pushTile(p, null); await pushTile(p, 0x0a);                        // the other code counts too
    await expect(txt(p, 'lapNo')).toHaveText('LAP 3');

    await p.click('#laps');                                                  // tap = reset
    await expect(txt(p, 'lapNo')).toHaveText('LAP –');
    for (const id of ['lapNow', 'lapLast', 'lapBest']) await expect(txt(p, id)).toHaveText(DASH);
    await expect(p.locator('#laps')).toHaveClass(/flash-reset/);
  });

  test('laps survive a reconnect', async ({ app: p }) => {
    await connect(p);
    await pushTile(p, 0x01);
    await expect(txt(p, 'lapNo')).toHaveText('LAP 1');
    await dropLink(p);
    await expect(p.locator('#status')).toHaveText('HYBRID-FAKE');
    await expect(txt(p, 'lapNo')).toHaveText('LAP 1');
    await expect(txt(p, 'lapNow')).not.toHaveText(DASH);
  });
});
