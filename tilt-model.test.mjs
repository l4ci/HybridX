// Run: node tilt-model.test.mjs
import assert from 'node:assert/strict';
import { createTiltModel, wheelAngle, wrap } from './js/tilt-model.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
let t = 0;
const mk = () => { t = 1000; return createTiltModel({ now: () => t }); };
const up = (deg) => ({ x: -Math.sin((deg * Math.PI) / 180) * 9.81, y: Math.cos((deg * Math.PI) / 180) * 9.81, z: 0 });   // portrait, tilted deg clockwise

// ---- wheelAngle: both landscape angles, portrait, upside down ----
near(wheelAngle(0, 9.81, 0, 0), 0);
near(wheelAngle(-5, 9, 0, 0), Math.atan2(5, 9) * 180 / Math.PI);          // top edge to the right: positive
near(wheelAngle(9.81, 0, 0, 90), 0);                                      // landscape left: device +x is up
near(wheelAngle(-9.81, 0, 0, 270), 0);                                    // landscape right
near(wheelAngle(-5, 9, 0, 0), wheelAngle(9, 5, 0, 90));                   // the same tilt reads the same in landscape
near(wheelAngle(-5, 9, 0, 0), wheelAngle(-9, -5, 0, 270));
near(Math.abs(wheelAngle(0, -9.81, 0, 0)), 180);                          // upside down
assert.equal(wheelAngle(0, 0, 9.81, 0), null, 'flat');
assert.equal(wheelAngle(0, 0, 0, 0), null, 'no gravity');
assert.equal(wheelAngle(0.2, 0.2, 9.8, 0), null, 'nearly flat');
near(wheelAngle(3, 3, 9, 0) === null ? 0 : 1, 1);                         // enough in-plane share steers
{ const m = wheelAngle(0, 5, 8, 0); near(m, 0); }                         // pitch does not steer

// ---- iOS sign flip ----
{ const m = mk(), n = createTiltModel({ now: () => t });
  const g = up(30);
  assert.equal(m.motion(g, { screenAngle: 0, ios: false }), 'ok');
  assert.equal(n.motion({ x: -g.x, y: -g.y, z: -g.z }, { screenAngle: 0, ios: true }), 'ok');
  near(m.angle(), 30); near(n.angle(), 30); }
// No data: ignored, the angle stays unset.
{ const m = mk(); assert.equal(m.motion(null, { screenAngle: 0 }), 'ignored'); assert.equal(m.motion({ x: 1, y: null, z: 0 }, { screenAngle: 0 }), 'ignored'); assert.equal(m.angle(), null); }

// ---- flat hold ----
{ const m = mk(); m.motion(up(20), { screenAngle: 0 }); t += 20;
  assert.equal(m.motion({ x: 0, y: 0, z: 9.81 }, { screenAngle: 0 }), 'flat'); near(m.angle(), 20); }

// ---- low-pass and the 500 ms resample ----
{ const m = mk(); m.motion(up(0), { screenAngle: 0 });
  t += 60; m.motion(up(40), { screenAngle: 0 });
  near(m.angle(), 40 * (1 - Math.exp(-1)), 1e-6);                          // one time constant: 63%
  t += 500; m.motion(up(-50), { screenAngle: 0 });
  near(m.angle(), 40 * (1 - Math.exp(-1)) + (-50 - 40 * (1 - Math.exp(-1))) * (1 - Math.exp(-500 / 60)), 1e-6);
  t += 501; m.motion(up(-50), { screenAngle: 0 }); near(m.angle(), -50); }
// Filtering takes the short way round at +-180.
{ const m = mk(); m.motion(up(175), { screenAngle: 0 }); t += 60; m.motion(up(-175), { screenAngle: 0 });
  assert.ok(Math.abs(m.angle()) > 175, 'stays near 180, does not swing through 0'); }
near(wrap(190), -170); near(wrap(-190), 170); near(wrap(180), -180); near(wrap(540), -180); near(wrap(10), 10);

// ---- orientation fallback ----
{ const m = mk();
  // beta 90 (upright portrait), gamma 0: up vector (0, 1, 0)
  assert.equal(m.orientation(90, 0, 0), 'ok'); near(m.angle(), 0);
  assert.equal(m.orientation(null, 0, 0), 'ignored');
  const want = Math.atan2(Math.cos(Math.PI / 3) * Math.sin(Math.PI / 9), Math.sin(Math.PI / 3)) * 180 / Math.PI;   // beta 60, gamma 20
  t += 1000; assert.equal(m.orientation(60, 20, 0), 'ok'); near(m.angle(), want);
  t += 1000; assert.equal(m.orientation(0, 0, 0), 'flat'); near(m.angle(), want); }
// Ignored for 500 ms after a motion event.
{ const m = mk(); m.motion(up(10), { screenAngle: 0 });
  t += 499; assert.equal(m.orientation(60, 20, 0), 'ignored'); near(m.angle(), 10);
  t += 1; assert.equal(m.orientation(60, 20, 0), 'ok'); }
// A flat motion event still counts as motion.
{ const m = mk(); m.motion({ x: 0, y: 0, z: 9.81 }, { screenAngle: 0 }); t += 100; assert.equal(m.orientation(60, 20, 0), 'ignored'); }

// ---- steer: dead zone, tiltDeg scaling, centre, wrap ----
{ const m = mk(), s = (tiltDeg, tiltCentre = 0) => m.steer({ tiltDeg, tiltCentre });
  assert.equal(s(30), 0, 'no angle yet');
  m.motion(up(2), { screenAngle: 0 }); assert.equal(s(30), 0, 'inside the dead zone');
  m.motion(up(0), { screenAngle: 0 }); t += 1000; m.motion(up(17), { screenAngle: 0 });
  near(s(30), 15 / 28);                                                    // (17-2)/(30-2)
  near(s(15), 1); near(s(60), 15 / 58, 1e-9);                              // tiltDeg scales, clamped to 1
  near(s(30, 17), 0); near(s(30, 10), 5 / 28);                             // centre offset
  near(s(30, 40), -(23 - 2) / 28);
  near(s(1), 1, 1e-9);                                                     // tiltDeg below the dead zone is bounded: no divide by 0
  t += 1000; m.motion(up(-17), { screenAngle: 0 }); near(s(30), -15 / 28); }
// Wrap: angle 175 with centre -175 is 10 degrees to the left, not 350.
{ const m = mk(); m.motion(up(175), { screenAngle: 0 }); near(m.steer({ tiltDeg: 30, tiltCentre: -175 }), -8 / 28);
  near(m.steer({ tiltDeg: 30, tiltCentre: 175 }), 0); }

console.log('tilt-model tests passed');
