// Run: node laps.test.mjs
import assert from 'node:assert/strict';
import { createLaps, onTile, reset, lapTime, formatLap, MIN_LAP_MS } from './js/laps.js';

// Nothing happens off the start/finish piece; the first crossing starts lap 1.
{ const l = createLaps();
  assert.equal(onTile(l, 0x02, 0), null); assert.equal(onTile(l, null, 100), null);
  assert.equal(l.lap, 0); assert.equal(lapTime(l, 500), null);
  assert.equal(onTile(l, 0x01, 1000), 'start');
  assert.equal(l.lap, 1); assert.equal(lapTime(l, 1500), 500); assert.equal(l.last, null); }

// A crossing less than MIN_LAP_MS after the last counted one is ignored; later ones count.
{ const l = createLaps(); onTile(l, 0x01, 0); onTile(l, 0x02, 500);
  assert.equal(onTile(l, 0x01, 1000), null); assert.equal(l.lap, 1); assert.equal(l.last, null);
  onTile(l, 0x02, 2000);
  assert.equal(onTile(l, 0x01, MIN_LAP_MS), 'lap');           // exactly the minimum counts, timed from the first crossing
  assert.equal(l.lap, 2); assert.equal(l.last, MIN_LAP_MS); assert.equal(l.best, MIN_LAP_MS);
  onTile(l, 0x02, 3500);
  assert.equal(onTile(l, 0x01, 4000), null);                  // debounce runs from the last COUNTED crossing
  assert.equal(l.lap, 2); }

// Staying on the tile counts once.
{ const l = createLaps(); onTile(l, 0x01, 0);
  for (let t = 1000; t < 9000; t += 500) assert.equal(onTile(l, 0x01, t), null);
  assert.equal(l.lap, 1); }

// 0x0a is not start/finish: the real-car test saw it elsewhere on the track.
{ const l = createLaps(); onTile(l, 0x01, 0); onTile(l, 0x02, 4000);
  assert.equal(onTile(l, 0x0a, 8000), null); assert.equal(l.lap, 1); }

// Last / best update; 'best' only when an earlier best is beaten.
{ const l = createLaps(); onTile(l, 0x01, 0);
  onTile(l, 0x02, 5000); assert.equal(onTile(l, 0x01, 10000), 'lap');     // 10 s, first finished lap
  assert.equal(l.last, 10000); assert.equal(l.best, 10000);
  onTile(l, 0x02, 15000); assert.equal(onTile(l, 0x01, 22000), 'lap');    // 12 s, slower
  assert.equal(l.last, 12000); assert.equal(l.best, 10000);
  onTile(l, null, 25000); assert.equal(onTile(l, 0x01, 31000), 'best');   // 9 s, null in between counts as "off the line"
  assert.equal(l.last, 9000); assert.equal(l.best, 9000); assert.equal(l.lap, 4); }

// Reset clears everything, and the next crossing starts over.
{ const l = createLaps(); onTile(l, 0x01, 0); onTile(l, 0x02, 4000); onTile(l, 0x01, 8000);
  reset(l);
  assert.deepEqual(l, createLaps());
  assert.equal(onTile(l, 0x01, 9000), 'start'); assert.equal(l.lap, 1); }

assert.equal(formatLap(null), '-:--.-');
assert.equal(formatLap(0), '0:00.0'); assert.equal(formatLap(12450), '0:12.4'); assert.equal(formatLap(71999), '1:11.9');
console.log('laps tests passed');
