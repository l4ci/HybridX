// Run: node sim.test.mjs
import assert from 'node:assert/strict';
import { createSim, step, shift, rpmOf, selectGear, GEAR_TOP, NEUTRAL, REVERSE_GEAR } from './sim.js';

const DT = 0.02;
const run = (sim, pedal, seconds) => { for (let t = 0; t < seconds; t += DT) step(sim, pedal, DT); return sim.v; };
const timeTo = (sim, pedal, cond, max = 30) => { let t = 0; while (!cond(sim) && t < max) { step(sim, pedal, DT); t += DT; } return t; };

// 1st gear: full gas reaches the gear's top speed, and the limiter holds it there.
{ const s = createSim(); run(s, 1, 5); assert.ok(Math.abs(s.v - GEAR_TOP[0]) < 0.01, `1st gear top ${s.v}`); assert.ok(s.limiter); }

// Manual: shifting up through all gears reaches near full speed; auto does it alone.
{ const s = createSim(); for (let g = 1; g < 5; g++) { run(s, 1, 4); assert.ok(shift(s, +1)); } run(s, 1, 40);
  assert.ok(s.v > 0.9, `manual top ${s.v}`); }
// Scale physics (1:50, speed 1 = 324 km/h at scale): a real GT3 car's times on the gauge.
const KMH = 324;
{ const s = createSim(); s.auto = true;
  const t100 = timeTo(s, 1, (x) => x.v * KMH >= 100), t200 = t100 + timeTo(s, 1, (x) => x.v * KMH >= 200);
  console.log(`auto: 0-100 km/h ${t100.toFixed(1)} s, 0-200 ${t200.toFixed(1)} s`);
  assert.ok(t100 > 2.8 && t100 < 4.5, `0-100 ${t100}`); assert.ok(t200 > 7 && t200 < 11, `0-200 ${t200}`);
  run(s, 1, 60); assert.equal(s.gear, 5); assert.ok(s.v * KMH > 285, `top ${s.v * KMH}`); }

// Off the gas the car rolls out: not stopped after 1 s, stopped within 12 s.
{ const s = createSim(); s.auto = true; timeTo(s, 1, (x) => x.v > 0.8);
  const v0 = s.v; run(s, 0, 1); assert.ok(s.v > v0 * 0.9, `coast 1s ${s.v}`);
  const t = timeTo(s, 0, (x) => x.v <= 0.005, 120); console.log(`coast: ${v0.toFixed(2)} -> 0 in ${(t + 1).toFixed(1)} s`); assert.ok(t > 20 && t < 60); }

// Full brake stops much faster than coasting.
{ const s = createSim(); s.auto = true; timeTo(s, 1, (x) => x.v > 0.8);
  const t = timeTo(s, -1, (x) => x.v <= 0.005); console.log(`full brake: 0.8 -> 0 in ${t.toFixed(2)} s`); assert.ok(t > 3.5 && t < 6.5); }   // about 1.3 g
// A light pedal brakes gently: clearly slower than full, clearly faster than rolling out.
{ const s = createSim(); s.auto = true; timeTo(s, 1, (x) => x.v > 0.8);
  const t = timeTo(s, -0.4, (x) => x.v <= 0.005); console.log(`40% brake: 0.8 -> 0 in ${t.toFixed(2)} s`); assert.ok(t > 8 && t < 30); }   // about 0.2 g: between full brake and coasting

// Hold the brake at standstill: reverse engages, speed goes negative, never beyond -0.5.
{ const s = createSim(); run(s, -1, 0.3); assert.equal(s.reverse, false); run(s, -1, 10);
  assert.ok(s.reverse); assert.ok(s.v < -0.25 && s.v >= -0.5, `reverse ${s.v}`);
  // Gas in reverse brakes back to 0 and leaves reverse.
  run(s, 1, 3); assert.equal(s.reverse, false); assert.equal(s.v >= 0, true); }

// A downshift that would over-rev is refused; a safe one is allowed.
{ const s = createSim(); s.gear = 3; run(s, 1, 10); assert.equal(shift(s, -1), false); assert.equal(s.gear, 3);
  timeTo(s, -1, (x) => x.v < GEAR_TOP[1] * 0.98); assert.ok(shift(s, -1)); }

// No drive during the shift pause.
{ const s = createSim(); run(s, 1, 2); shift(s, +1); const v = s.v; step(s, 1, DT); assert.ok(s.v <= v); }

// rpm stays in range.
{ const s = createSim(); s.auto = true; for (let i = 0; i < 2000; i++) { step(s, Math.sin(i / 50), DT); assert.ok(rpmOf(s) <= 1.03); } }

// ---- H-pattern stick ----
// Neutral: gas revs the engine, the car does not move.
{ const s = createSim(); s.stick = true; assert.ok(selectGear(s, NEUTRAL)); run(s, 1, 1);
  assert.equal(s.v, 0); assert.ok(rpmOf(s) > 0.9, `free rev ${rpmOf(s)}`); run(s, 0, 1); assert.ok(rpmOf(s) < 0.2); }
// Neutral while moving: rolls out longer than in gear (no engine braking).
{ const a = createSim(), b = createSim(); a.stick = b.stick = true;
  for (const s of [a, b]) { run(s, 1, 4); }              // 1st gear, at the limiter
  selectGear(a, NEUTRAL); run(a, 0, 1.5); run(b, 0, 1.5);
  assert.ok(a.v > b.v + 0.02, `N ${a.v} vs gear ${b.v}`); }
// R only from (near) standstill; then gas drives backwards and R stays engaged at 0.
{ const s = createSim(); s.stick = true; run(s, 1, 1); assert.equal(selectGear(s, REVERSE_GEAR), false);
  run(s, -1, 4); assert.ok(selectGear(s, REVERSE_GEAR)); run(s, 1, 3);
  assert.ok(s.v < -0.08 && s.v >= -0.5, `R gas ${s.v}`);
  assert.equal(selectGear(s, 1), false);                  // still rolling backwards: refused
  run(s, -1, 4); assert.equal(s.v, 0); assert.ok(s.reverse); assert.equal(s.gear, REVERSE_GEAR);
  assert.ok(selectGear(s, 1)); run(s, 1, 2); assert.ok(s.v > 0.1); }
// With the stick, holding the brake at standstill does NOT engage reverse.
{ const s = createSim(); s.stick = true; run(s, -1, 2); assert.equal(s.reverse, false); assert.equal(s.v, 0); }
// Stick over-rev protection, and paddles from N engage 1st.
{ const s = createSim(); s.stick = true; selectGear(s, 3); run(s, 1, 8); assert.equal(selectGear(s, 1), false);
  const n = createSim(); selectGear(n, NEUTRAL); assert.ok(shift(n, +1)); assert.equal(n.gear, 1); }

// Realism "boosted": the same car on a time scale of 2. Every acceleration doubles: half the times,
// same top speed. Control timings (shift pause, reverse hold) are not physics and stay the same.
{ const a = createSim(), b = createSim(); a.auto = b.auto = true; b.boost = 2;
  const ta = timeTo(a, 1, (x) => x.v * KMH >= 100), tb = timeTo(b, 1, (x) => x.v * KMH >= 100);
  console.log(`boost x2: 0-100 km/h ${tb.toFixed(1)} s (scale ${ta.toFixed(1)} s)`);
  assert.ok(tb < ta * 0.62 && tb > ta * 0.4, `boost ${tb} vs ${ta}`);
  run(a, 1, 60); run(b, 1, 60); assert.ok(Math.abs(a.v - b.v) < 0.01, `same top ${a.v} ${b.v}`);
  const ba = timeTo(a, -1, (x) => x.v <= 0.005), bb = timeTo(b, -1, (x) => x.v <= 0.005);
  assert.ok(bb < ba * 0.62, `boost brake ${bb} vs ${ba}`);
  const r = createSim(); r.boost = 2; run(r, -1, 0.3); assert.equal(r.reverse, false); }   // reverse hold unchanged

console.log('all sim tests passed');
