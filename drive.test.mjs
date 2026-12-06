// Run: node drive.test.mjs
import assert from 'node:assert/strict';
import { createDrive } from './js/drive.js';
import { createGearbox } from './js/gearbox.js';
import { LIGHT_BRAKE, stepOf } from './protocol.js';

const REAL = { mode: 'real', gearbox: 'auto', lights: true, blink: false, track: true };
const ARCADE = { ...REAL, mode: 'arcade' };
// drive.setCfg sets sim.auto / sim.stick / sim.boost from the cfg; the gearbox only reads them.
const mk = (cfg, extra = {}) => {
  const c = { ...cfg, ...extra }, d = createDrive({ cfg: c, now: () => 0 });
  d.gearbox = createGearbox({ sim: d.sim, cfg: c, feedback: { shifted() {} } });
  return d;
};
const steerByte = (f) => (f.bytes[7] > 127 ? f.bytes[7] - 256 : f.bytes[7]);
const stepByte = (f) => ((f.bytes[6] - 0xdf + 384) % 256) - 128;
const brakeLight = (f) => (f.bytes[14] & LIGHT_BRAKE) !== 0;
// Get a realistic car up to speed with the gas, then hand back the drive with the thumb still down.
const rolling = (d, hand, secs = 3) => { hand.pedal(1); for (let i = 0; i < secs * 50; i++) d.tick(0.02); return d.frame().out; };

// Realistic with Track off: the steering stays where the thumb left it. Arcade: it centres.
{ const d = mk({ ...REAL, track: false }), h = d.hand('touch'); h.wheel(0.6); h.wheel(null); assert.equal(d.tick(0.02).steer, 0.6);
  const a = mk(ARCADE), g = a.hand('touch'); g.wheel(0.6); assert.equal(a.tick(0.02).steer, 0.6); g.wheel(null); assert.equal(a.tick(0.02).steer, 0);
  assert.equal(steerByte(a.frame()), 0); assert.equal(steerByte(d.frame()), Math.round(0.6 * 127)); }

// Realistic with Track on: the steering centres on release, because any held steer value fights the
// car's lane assist (real-car test). Switching Track on while a steer is held centres it too.
{ const d = mk(REAL), h = d.hand('touch'); h.wheel(0.6); h.wheel(null); assert.equal(d.tick(0.02).steer, 0);
  const f = mk({ ...REAL, track: false }), g = f.hand('touch'); g.wheel(0.5); g.wheel(null);
  assert.equal(f.tick(0.02).steer, 0.5); f.setCfg(REAL); assert.equal(f.tick(0.02).steer, 0); }

// Keyboard key-up centres, also in realistic mode: arrow keys are full lock or nothing.
{ const d = mk(REAL), kb = d.hand('keys'); kb.wheel(1); assert.equal(d.tick(0.02).steer, 1);
  kb.wheel(0); kb.wheel(null);                                     // what the keyboard adapter does on key-up
  assert.equal(d.tick(0.02).steer, 0);
  // The released keyboard no longer blocks another hand that lets go: touch holds its steering (Track off).
  d.setCfg({ ...REAL, track: false });
  const t = d.hand('touch'); t.wheel(0.4); t.wheel(null); assert.equal(d.tick(0.02).steer, 0.4); }

// Gamepad release is a lift, not a hard stop: the car rolls out (regression, 6843cca).
{ const d = mk(REAL), pad = d.hand('pad'); const v = rolling(d, pad);
  assert.ok(v > 0.1, `speed ${v}`);
  pad.wheel(0); pad.pedal(0); pad.off();                           // what the gamepad adapter does on release
  const f = d.tick(0.5); assert.ok(f.out > 0 && f.out < v, `rolls out ${f.out} < ${v}`); assert.ok(d.sim.v > 0); }

// Gas held, pedal(null), tick(1): output still positive and falling, the sim is not reset.
{ const d = mk(REAL), h = d.hand('touch'); const v = rolling(d, h);
  h.pedal(null); const f = d.tick(1); assert.ok(f.out > 0 && f.out < v, `${f.out} < ${v}`); assert.ok(f.out > 0.5 * v); }

// Arcade: pedal(null) drops the throttle at once.
{ const d = mk(ARCADE), h = d.hand('touch'); h.pedal(0.8); assert.equal(d.tick(0.02).out, 0.8); h.pedal(null); assert.equal(d.tick(0.02).out, 0); }

// Gas lock: link lost with a thumb down -> output 0 until a lift, then the gas works again.
for (const cfg of [REAL, ARCADE]) {
  const d = mk(cfg), h = d.hand('touch'); h.pedal(0.9); d.tick(0.02);
  d.linkLost(); d.linkBack();
  assert.equal(d.tick(0.02).out, 0); assert.equal(d.frame().gasLocked, true);
  h.pedal(0.9); for (let i = 0; i < 25; i++) d.tick(0.02);          // thumb jitters: still locked
  assert.equal(d.frame().out, 0); assert.equal(d.frame().pedal, 0.9);
  h.pedal(null); assert.equal(d.frame().gasLocked, false);
  h.pedal(0.9); for (let i = 0; i < 25; i++) d.tick(0.02);
  assert.ok(d.frame().out > 0, `${cfg.mode} gas works after the lift`);
  // pedal(0) is a lift too
  d.linkLost(); h.pedal(0.9); d.linkBack(); assert.equal(d.frame().gasLocked, true); h.pedal(0); assert.equal(d.frame().gasLocked, false);
}
// Link back with a thumb that was put down during the outage also locks; no thumb, no lock.
{ const d = mk(ARCADE), h = d.hand('touch'); d.linkLost(); d.linkBack(); assert.equal(d.frame().gasLocked, false);
  h.pedal(1); d.linkBack(); assert.equal(d.frame().gasLocked, true); assert.equal(d.tick(0.02).out, 0); }
// An unrelated hand that never touched the gas does not lift the lock; halt does not either.
{ const d = mk(ARCADE), h = d.hand('touch'); h.pedal(1); d.linkLost(); h.pedal(1); d.hand('pad').wheel(0.3); assert.equal(d.frame().gasLocked, true);
  d.halt('menu'); assert.equal(d.frame().gasLocked, true); h.pedal(1); assert.equal(d.tick(0.02).out, 0); }

// halt('blur'): output 0, sim reset, controls zero.
{ const d = mk(REAL), h = d.hand('touch'); rolling(d, h); h.wheel(0.5);
  d.halt('blur'); const f = d.tick(0.02); assert.equal(f.out, 0); assert.equal(d.sim.v, 0); assert.equal(f.steer, 0); assert.equal(f.pedal, 0); assert.equal(f.gear, 1); }

// Arbitration: highest priority first, then the newest. Tilt (-1) yields to the keyboard and comes back.
{ const d = mk(REAL), tilt = d.hand('tilt', { priority: -1 }), kb = d.hand('keys');
  tilt.wheel(0.3); assert.equal(d.frame().steer, 0.3);
  kb.wheel(-1); tilt.wheel(0.5); assert.equal(d.frame().steer, -1, 'tilt does not override a held key');
  kb.wheel(0); kb.wheel(null); assert.equal(d.frame().steer, 0.5, 'tilt steers again after the key is gone');
  const a = d.hand('a'), b = d.hand('b'); a.wheel(0.1); b.wheel(0.2); assert.equal(d.frame().steer, 0.2); a.wheel(0.3); assert.equal(d.frame().steer, 0.3);
  assert.strictEqual(d.hand('a'), a, 'one hand per name');
  a.off(); b.off(); assert.equal(d.frame().steer, 0.5); }

// Engine off: brakes work, no reverse from standstill, no creep, all lights off.
{ const d = mk(REAL), h = d.hand('touch'); const v = rolling(d, h);
  h.pedal(null); d.engine(false);
  assert.equal(d.frame().bytes[14] & 0x07, 0, 'lights off');
  h.pedal(1); const coast = d.tick(0.5).out; assert.ok(coast < v, 'gas does nothing with the engine off');
  h.pedal(-1); let f = d.tick(0.1); const braked = f.out; for (let i = 0; i < 400 && d.frame().out > 0; i++) f = d.tick(0.02);
  assert.ok(braked < coast, 'brakes work'); assert.equal(f.out, 0);
  for (let i = 0; i < 200; i++) f = d.tick(0.02);                   // brake held at standstill: no reverse
  assert.equal(f.out, 0); assert.equal(d.sim.reverse, false);
  h.pedal(0); h.pedal(1); for (let i = 0; i < 50; i++) f = d.tick(0.02); assert.equal(f.out, 0, 'no creep, no gas');
  const a = mk(ARCADE), p = a.hand('touch'); p.pedal(1); a.engine(false); assert.equal(a.tick(0.02).out, 0);
  a.engine(true); assert.equal(a.tick(0.02).out, 1); }

// Brake light: arcade = no gas; realistic = braking or standing still.
{ const a = mk(ARCADE), p = a.hand('touch'); assert.ok(brakeLight(a.frame())); p.pedal(0.5); assert.ok(!brakeLight(a.frame())); p.pedal(0); assert.ok(brakeLight(a.frame()));
  const d = mk(REAL), h = d.hand('touch'); assert.ok(brakeLight(d.frame()), 'standing still');
  rolling(d, h); assert.ok(!brakeLight(d.frame())); h.pedal(-0.5); assert.ok(brakeLight(d.frame()));
  h.pedal(null); assert.ok(!brakeLight(d.tick(0.02)), 'rolling, off the brake'); }

// 'bytes' fires exactly when the bytes change.
{ const d = mk(ARCADE); let n = 0; d.on('bytes', () => n++);
  const h = d.hand('touch');
  h.pedal(0.5); assert.equal(n, 1);
  h.pedal(0.5); d.tick(0.02); assert.equal(n, 1, 'same bytes, no event');
  h.pedal(0.5 + 0.1 / 127); assert.equal(n, 1, 'same step, no event');   // below one byte step
  h.wheel(0.5); assert.equal(n, 2);
  d.engine(false); assert.equal(n, 3);
  d.engine(false); assert.equal(n, 3);
  d.setCfg({ ...ARCADE, lights: false }); assert.equal(n, 3, 'engine off: lights are off anyway');
  d.engine(true); assert.equal(n, 4);
  assert.equal(stepByte(d.frame()), stepOf(0.5));
  // Realistic: the bytes follow the sim, so only ticks that change the step fire.
  const r = mk(REAL); let m = 0; r.on('bytes', () => m++); const g = r.hand('touch');
  g.pedal(1); const before = m;   // the sim has not moved yet: same bytes
  r.tick(0.0001); assert.equal(m, before, 'no step change'); for (let i = 0; i < 20; i++) r.tick(0.02); assert.ok(m > before); }

// 'controls' fires after every hand report, off, halt and setCfg; on() returns the unsubscribe.
{ const d = mk(ARCADE), h = d.hand('touch'); let n = 0, b = 0;
  const off = d.on('controls', () => n++); d.on('bytes', () => b++);
  h.pedal(0.5); assert.equal(n, 1); h.pedal(0.5); assert.equal(n, 2, 'also when nothing changed');
  h.wheel(0.3); assert.equal(n, 3); h.off(); assert.equal(n, 4);
  d.halt('test'); assert.equal(n, 5); d.setCfg(); assert.equal(n, 6);
  d.tick(0.02); assert.equal(n, 6, 'a tick is not a report');
  assert.ok(b > 0 && b < n, 'bytes only on a change');
  off(); h.pedal(1); assert.equal(n, 6, 'unsubscribed');
  assert.throws(() => d.on('nope', () => {}), /unknown drive event/); }
// The view sees the new steer inside the event.
{ const d = mk(ARCADE), h = d.hand('touch'); let seen = null; d.on('controls', () => { seen = d.frame().steer; });
  h.wheel(0.5); assert.equal(seen, 0.5); }

// packet() is the frame bytes the car gets now.
{ const d = mk(ARCADE), h = d.hand('touch'); h.pedal(1); h.wheel(-1); assert.deepEqual([...d.packet()], [...d.frame().bytes]); assert.equal(stepByte({ bytes: d.packet() }), stepOf(1)); }

// Frame fields for display and sound: arcade has a hidden gearbox, realistic reads the sim.
{ const d = mk(ARCADE), h = d.hand('touch'); h.pedal(1); let f; for (let i = 0; i < 100; i++) f = d.tick(0.02);
  assert.ok(f.rpm > 0 && f.load === 1); assert.equal(f.limiter, false);
  const r = mk(REAL, { gearbox: 'manual' }), g = r.hand('touch'); g.pedal(1); f = r.tick(0.02); assert.equal(f.gear, 1); assert.equal(f.load, 1);
  assert.ok(r.gearbox.shift(+1)); assert.equal(r.tick(0.02).load, 0, 'clutch open during the shift'); assert.equal(r.frame().gear, 2); }

console.log('drive tests passed');
