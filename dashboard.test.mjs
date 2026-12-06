// Run: node dashboard.test.mjs
import assert from 'node:assert/strict';
import { createDashboard } from './js/dashboard.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
let t = 0;
const mk = () => { t = 10000; return createDashboard({ now: () => t }); };
const F = (o = {}) => ({ out: 0, rpm: 0, load: 0, limiter: false, engineOn: true, ...o });
const G = { max: 100, real: true };

// Needle: smoothed over time, the same after one 100 ms step as after five 20 ms steps.
{ const a = mk(), b = mk();
  const x = a.gauge(F({ out: 1 }), 0.1, G).needle;
  let y; for (let i = 0; i < 5; i++) y = b.gauge(F({ out: 1 }), 0.02, G).needle;
  near(x, 1 - Math.exp(-0.1 / 0.15)); near(x, y); }
// Backwards speed shows as speed; above full scale is clamped.
{ const d = mk(); assert.ok(d.gauge(F({ out: -0.5 }), 0.1, G).needle > 0); near(d.gauge(F({ out: 5 }), 100, G).needle, 1, 1e-6); }

// Digits: hysteresis of 3 units.
{ const d = mk(); d.gauge(F({ out: 0.5 }), 100, G);           // settles at 50
  assert.equal(d.gauge(F({ out: 0.5 }), 100, G).digits, 50);
  assert.equal(d.gauge(F({ out: 0.52 }), 100, G).digits, 50, '2 away: stays');
  assert.equal(d.gauge(F({ out: 0.48 }), 100, G).digits, 50, '2 away below: stays');
  assert.equal(d.gauge(F({ out: 0.53 }), 100, G).digits, 53, '3 away: moves');
  assert.equal(d.gauge(F({ out: 0.51 }), 100, G).digits, 53, 'back by 2: stays'); }
// Digits drop to 0 only when the output is 0 and the needle is home.
{ const d = mk(); d.gauge(F({ out: 0.02 }), 100, G);
  assert.equal(d.gauge(F({ out: 0.02 }), 100, G).digits, 0, '2 is below the step');
  d.gauge(F({ out: 0.5 }), 100, G);
  let r = d.gauge(F({ out: 0 }), 0.01, G); assert.ok(r.digits > 0, 'needle still falling');
  for (let i = 0; i < 100; i++) r = d.gauge(F({ out: 0 }), 0.1, G); assert.equal(r.digits, 0); }
// Digits follow max (unit).
{ const d = mk(); assert.equal(d.gauge(F({ out: 0.5 }), 100, { max: 160, real: true }).digits, 80); }

// RPM ring: smoothed, zero with the engine off.
{ const d = mk(); const r = d.gauge(F({ rpm: 0.5 }), 0.08, G); near(r.rpm, 0.5 * (1 - Math.exp(-1)));
  for (let i = 0; i < 50; i++) d.gauge(F({ rpm: 0.5 }), 0.1, G);
  assert.ok(d.gauge(F({ rpm: 0.5, engineOn: false }), 100, G).rpm < 1e-6);
  near(d.gauge(F({ rpm: 3 }), 100, G).rpm, 1, 1e-6); }
// Hot: on above 90%, off below 85%, no blinking between; the limiter forces it.
{ const d = mk(), at = (rpm) => { d.gauge(F({ rpm }), 100, G); return d.gauge(F({ rpm }), 100, G).hot; };
  assert.equal(at(0.88), false); assert.equal(at(0.91), true); assert.equal(at(0.88), true, 'between 85 and 90: stays hot');
  assert.equal(at(0.84), false); assert.equal(at(0.88), false, 'and stays off');
  assert.equal(d.gauge(F({ rpm: 0.1, limiter: true }), 0.001, G).hot, true); }
// Arcade: the rpm ring does not change.
{ const d = mk(); d.gauge(F({ rpm: 1 }), 100, G); const r = d.gauge(F({ rpm: 0 }), 100, { max: 100, real: false });
  near(r.rpm, 1, 1e-6); assert.equal(r.hot, true, 'frozen'); }

// Sound: the frame as it is, once the flare has settled.
{ const d = mk(); assert.deepEqual(d.sound(F({ rpm: 0.3, load: 0.4 })), { rpm: 0.3, load: 0.4 }, 'no start yet'); }
// Flare: a rev at the start that decays to nothing in 900 ms.
{ const d = mk(); d.engineStarted();
  let s = d.sound(F()); near(s.rpm, 0.52); near(s.load, 0.5);
  t += 450; s = d.sound(F()); near(s.rpm, 0.12 + 0.2); near(s.load, 0.25);
  t += 450; s = d.sound(F()); near(s.rpm, 0.12); near(s.load, 0);
  t += 5000; s = d.sound(F()); near(s.rpm, 0.12);
  assert.deepEqual(d.sound(F({ rpm: 0.9, load: 1 })), { rpm: 0.9, load: 1 }, 'the car wins when it is higher');
  d.engineStarted(); s = d.sound(F({ rpm: 0.5 })); near(s.rpm, 0.52, 1e-9); }

console.log('dashboard tests passed');
