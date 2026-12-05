// Run: node gearbox.test.mjs
import assert from 'node:assert/strict';
import { swipeDetector, gateModel, createGearbox } from './js/gearbox.js';
import { createSim, NEUTRAL, REVERSE_GEAR } from './sim.js';

// A clock the tests move by hand.
const clock = () => { let t = 0; const now = () => t; now.to = (v) => { t = v; }; return now; };
// Feed [time, x] samples; returns the shifts as [time, dir].
const run = (det, now, pts) => pts.flatMap(([t, x]) => { now.to(t); const d = det.move(x); return d ? [[t, d]] : []; });
const touch = (x, now) => { const det = swipeDetector({ now }); det.down(x); return det; };

// ---- swipeDetector ----
// 40 px in 200 ms from the centre shifts up; to the left it shifts down.
{ const now = clock(); assert.deepEqual(run(touch(0, now), now, [[0, 0], [100, 20], [200, 40]]), [[200, +1]]);
  const n2 = clock(); assert.deepEqual(run(touch(0, n2), n2, [[0, 0], [100, -20], [200, -40]]), [[200, -1]]); }

// The same distance in 300 ms is a drift, not a flick.
{ const now = clock(); assert.deepEqual(run(touch(0, now), now, [[0, 0], [100, 13], [200, 27], [300, 40]]), []); }

// A start 30 px off-centre never shifts, however far or fast the thumb goes.
{ const now = clock(); assert.deepEqual(run(touch(30, now), now, [[0, 30], [50, 70], [100, 110], [150, 150]]), []); }

// After a shift nothing fires until the thumb has rested 120 ms in the band.
{ const now = clock(), det = touch(0, now);
  assert.equal(run(det, now, [[0, 0], [100, 40]]).length, 1);
  assert.deepEqual(run(det, now, [[110, 0], [150, 40], [180, 0], [210, -40]]), [], 'disarmed: no shift');
  assert.deepEqual(run(det, now, [[300, 0], [350, 0], [430, 0]]), [], 'resting re-arms but does not shift');
  assert.deepEqual(run(det, now, [[480, 20], [520, 40]]), [[520, +1]], 're-armed: the next flick shifts'); }

// A thumb that rests perfectly still (no events) still re-arms: the rest counts up to the first move.
{ const now = clock(), det = touch(0, now);
  assert.equal(run(det, now, [[0, 0], [100, 40]]).length, 1);
  assert.deepEqual(run(det, now, [[200, 0]]), []);                 // back to the centre in one jump, then silence
  assert.deepEqual(run(det, now, [[500, 40]]), [[500, +1]], 'sparse fast flick: the first sample is already outside the band'); }
// ...but not when the rest was too short.
{ const now = clock(), det = touch(0, now);
  assert.equal(run(det, now, [[0, 0], [100, 40]]).length, 1);
  assert.deepEqual(run(det, now, [[200, 0], [260, 40]]), []); }

// Back to the centre and a little past it is no shift.
{ const now = clock(), det = touch(0, now);
  assert.equal(run(det, now, [[0, 0], [100, 40]]).length, 1);
  assert.deepEqual(run(det, now, [[130, 0], [160, -22], [190, -40]]), []); }

// A slow drift of 60 px never shifts.
{ const now = clock(), det = touch(0, now);
  assert.deepEqual(run(det, now, Array.from({ length: 31 }, (_, i) => [i * 40, i * 2])), []); }

// ---- gateModel ----
const drag = (g, sim, pts) => pts.map((p) => g.move(...p, sim));
const path = (a, b, n = 8) => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);

// 1 -> N -> 2 -> N -> R at a standstill: every gear engages.
{ const sim = createSim(), g = gateModel(); g.rest(sim);
  drag(g, sim, path([25, 24], [25, 60])); assert.equal(sim.gear, NEUTRAL);
  drag(g, sim, path([25, 60], [25, 96])); assert.equal(sim.gear, 2);
  drag(g, sim, path([25, 96], [25, 60])); assert.equal(sim.gear, NEUTRAL);
  const last = drag(g, sim, [...path([25, 60], [95, 60]), ...path([95, 60], [95, 96])]).pop();
  assert.equal(sim.gear, REVERSE_GEAR); assert.deepEqual(last, { knob: [95, 96], gear: null, ok: true }); }

// While rolling, R is refused: the knob stays outside it and the sim selects N.
{ const sim = createSim(); sim.v = 0.2; sim.gear = 1; const g = gateModel(); g.rest(sim);
  drag(g, sim, path([25, 24], [25, 60])); assert.equal(sim.gear, NEUTRAL);
  drag(g, sim, path([25, 60], [25, 96])); assert.equal(sim.gear, 2, 'a gear that fits the speed engages');
  drag(g, sim, [...path([25, 96], [25, 60]), ...path([25, 60], [95, 60])]);
  const res = drag(g, sim, path([95, 60], [95, 96]));
  const refused = res.find((r) => r.gear === REVERSE_GEAR);
  assert.deepEqual([refused.ok, sim.gear], [false, NEUTRAL]);
  assert.deepEqual(res.at(-1).knob, [95, 96 - 16 - 1], 'the knob stays just outside R'); }

// Over-rev: the top gear of a column is refused at low speed, the knob stays below the engage zone.
{ const sim = createSim(); sim.v = 0.9; sim.gear = 5; const g = gateModel(); g.rest(sim);
  drag(g, sim, path([25, 24], [25, 60])); assert.equal(sim.gear, NEUTRAL);
  const res = drag(g, sim, path([25, 60], [25, 24]));
  assert.ok(res.some((r) => r.gear === 1 && !r.ok)); assert.equal(sim.gear, NEUTRAL);
  assert.deepEqual(res.at(-1).knob, [25, 24 + 16 + 1]); }

// The knob only moves along the gate: in a column, or on the neutral row. Whatever the finger does.
{ const sim = createSim(), g = gateModel(); g.rest(sim);
  let s = 7; const rnd = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let i = 0; i < 2000; i++) {
    const { knob: [x, y] } = g.move(rnd() * 120, rnd() * 120, sim);
    assert.ok(y === 60 ? x >= 25 && x <= 95 : [25, 60, 95].includes(x) && y >= 24 && y <= 96, `off the gate at ${x},${y}`);
  } }

// Released: the knob rests on the engaged gear, or on the neutral row.
{ const sim = createSim(), g = gateModel(); sim.gear = 4; assert.deepEqual(g.rest(sim), [60, 96]);
  sim.gear = NEUTRAL; assert.deepEqual(g.rest(sim), [60, 60]); }

// ---- createGearbox ----
const MANUAL = { mode: 'real', gearbox: 'manual', shifter: 'swipe' };
const mk = (cfg, sim = createSim()) => {
  const seen = [], sticks = [];
  const gb = createGearbox({ sim, cfg: { ...cfg }, feedback: { shifted: (r) => seen.push(r), stick: (s) => sticks.push(s) }, now: clock() });
  return { gb, sim, seen, sticks };
};

// shift: only in realistic manual mode.
for (const cfg of [{ ...MANUAL, mode: 'arcade' }, { ...MANUAL, gearbox: 'auto' }]) {
  const { gb, sim, seen } = mk(cfg); assert.equal(gb.shift(+1), false); assert.equal(sim.gear, 1); assert.deepEqual(seen, []);
}
// A shift reports one result; the button comes along for the hit animation.
{ const { gb, sim, seen, sticks } = mk(MANUAL), btn = {};
  assert.equal(gb.shift(+1, btn), true); assert.equal(sim.gear, 2);
  assert.deepEqual(seen, [{ dir: +1, gear: 2, ok: true, source: 'button', btn }]);
  assert.equal(sticks.length, 1); assert.equal(sticks[0].gear, 2); }
// A refused downshift (1st gear, and over-rev) reports ok: false and leaves the gear.
{ const { gb, sim, seen } = mk(MANUAL);
  assert.equal(gb.shift(-1), false); assert.deepEqual(seen.map((r) => [r.ok, r.gear, r.dir]), [[false, 1, -1]]);
  sim.gear = 3; sim.v = 0.5; assert.equal(gb.shift(-1), false); assert.equal(sim.gear, 3); assert.equal(seen.at(-1).ok, false); }
// setCfg owns sim.auto and sim.stick.
{ const { gb, sim } = mk({ ...MANUAL, shifter: 'stick' }); assert.deepEqual([sim.auto, sim.stick], [false, true]);
  gb.setCfg({ ...MANUAL, gearbox: 'auto' }); assert.deepEqual([sim.auto, sim.stick], [true, false]);
  gb.setCfg({ ...MANUAL, shifter: 'paddles' }); assert.deepEqual([sim.auto, sim.stick], [false, false]); }

// The DOM glue, on fake elements.
const el = (box) => Object.assign(new EventTarget(), { getBoundingClientRect: () => box, setPointerCapture() {} });
const fire = (target, type, p) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, ...p }));
const BOX = { left: 0, top: 0, width: 200, height: 200 };

// bindSwipe: reads x from the centre of the element; only the swipe shifter reacts.
{ const now = clock(), cfg = { ...MANUAL }, sim = createSim(), seen = [];
  const gb = createGearbox({ sim, cfg, now, feedback: { shifted: (r) => seen.push(r) } });
  const e = el(BOX), unbind = gb.bindSwipe(e);
  const flick = (x0, x1) => { fire(e, 'pointerdown', { clientX: x0 }); now.to(now() + 100); fire(e, 'pointermove', { clientX: x1 }); fire(e, 'pointerup', {}); };
  flick(100, 140); assert.deepEqual(seen.map((r) => [r.dir, r.source, r.gear]), [[+1, 'swipe', 2]]);
  now.to(now() + 500); cfg.shifter = 'paddles'; flick(100, 60); assert.equal(seen.length, 1, 'paddles: a flick does nothing');
  cfg.shifter = 'swipe'; now.to(now() + 500); flick(130, 170); assert.equal(seen.length, 1, 'starts off-centre');
  now.to(now() + 500); flick(100, 60); assert.equal(seen.length, 2, 'flick left = down'); assert.equal(sim.gear, 1);
  unbind(); now.to(now() + 500); flick(100, 140); assert.equal(seen.length, 2, 'unbound'); }
// bindSwipe: measures from `centre`, and accept() can refuse a finger.
{ const now = clock(), sim = createSim(), seen = []; let ok = false;
  const gb = createGearbox({ sim, cfg: { ...MANUAL }, now, feedback: { shifted: (r) => seen.push(r) } });
  const zone = el({ ...BOX, width: 400 }), track = el({ left: 300, top: 0, width: 100, height: 100 });
  gb.bindSwipe(zone, { centre: track, accept: () => ok });
  const flick = (x0, x1) => { fire(zone, 'pointerdown', { clientX: x0 }); now.to(now() + 100); fire(zone, 'pointermove', { clientX: x1 }); fire(zone, 'pointerup', {}); };
  flick(350, 390); assert.equal(seen.length, 0, 'not accepted');
  ok = true; now.to(now() + 500); flick(200, 240); assert.equal(seen.length, 0, 'x is measured from the track, not the zone');
  now.to(now() + 500); flick(350, 390); assert.equal(seen.length, 1); }

// bindGate: finger positions in the 120-unit gate; gear changes are reported as source 'gate', N is silent.
{ const sim = createSim(), seen = [], sticks = [];
  const gb = createGearbox({ sim, cfg: { ...MANUAL, shifter: 'stick' }, feedback: { shifted: (r) => seen.push(r), stick: (s) => sticks.push(s) } });
  const svg = el({ left: 0, top: 0, width: 120, height: 120 }); gb.bindGate(svg);
  const at = ([x, y]) => ({ clientX: x, clientY: y });
  fire(svg, 'pointerdown', at([25, 24]));
  for (const p of path([25, 24], [25, 96], 16)) fire(svg, 'pointermove', at(p));
  assert.equal(sim.gear, 2); assert.deepEqual(seen.map((r) => [r.gear, r.ok, r.source, r.dir]), [[2, true, 'gate', 0]]);
  fire(svg, 'pointermove', at([25, 60])); assert.equal(sim.gear, NEUTRAL); assert.equal(seen.length, 1, 'N is not announced');
  fire(svg, 'pointermove', { ...at([25, 60]), pointerId: 2 }); assert.equal(seen.length, 1, 'another finger is ignored');
  fire(svg, 'pointerup', {}); assert.deepEqual(sticks.at(-1), { knob: [25, 60], gear: NEUTRAL }); }

console.log('gearbox tests passed');
