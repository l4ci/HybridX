// Run: node settings.test.mjs
import assert from 'node:assert/strict';
import { migrate, profile, createSettings, DEFAULTS } from './js/settings.js';
import { createSafety } from './js/safety.js';
import { createDrive } from './js/drive.js';
import { DEFAULT_ASSIST } from './protocol.js';

const KEY = 'hybridx.settings';
const store = (saved) => { const m = new Map(saved === undefined ? [] : [[KEY, JSON.stringify(saved)]]);
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };

// ---- migrate ----
// v1 (no ver): the shifter is forced to swipe, the old assist 0x60 becomes the default, other assists stay.
assert.deepEqual([migrate({ shifter: 'paddles', assist: 0x60 })].map((c) => [c.shifter, c.assist, c.ver])[0], ['swipe', DEFAULT_ASSIST, 3]);
assert.equal(migrate({ assist: 0x40 }).assist, 0x40);
assert.equal(migrate(undefined).ver, 3); assert.equal(migrate({}).mode, DEFAULTS.mode);
// v3 is left alone.
{ const c = migrate({ ver: 3, shifter: 'paddles', assist: 0x60, mode: 'real' });
  assert.deepEqual([c.shifter, c.assist, c.mode], ['paddles', 0x60, 'real']); }
// v2: the shifter is kept, the assist moves.
{ const c = migrate({ ver: 2, shifter: 'stick', assist: 0x60 }); assert.deepEqual([c.shifter, c.assist, c.ver], ['stick', DEFAULT_ASSIST, 3]); }

// ---- createSettings ----
{ const s = store({ mode: 'real', ver: 3 }), st = createSettings({ storage: s }), seen = [];
  assert.equal(st.cfg.mode, 'real'); st.subscribe((c) => seen.push(c.mode));
  st.set('mode', 'arcade'); assert.equal(st.cfg.mode, 'arcade'); assert.deepEqual(seen, ['arcade']);
  assert.equal(JSON.parse(s.m.get(KEY)).mode, 'arcade'); }
// A migration is stored at once, without waiting for the first change.
{ const s = store({ shifter: 'paddles', assist: 0x60 }); createSettings({ storage: s });
  const saved = JSON.parse(s.m.get(KEY)); assert.deepEqual([saved.ver, saved.shifter, saved.assist], [3, 'swipe', DEFAULT_ASSIST]); }
// Broken storage: reads fall back to the defaults, writes are skipped, set still works.
{ const bad = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } }, seen = [];
  const st = createSettings({ storage: bad }); assert.equal(st.cfg.mode, DEFAULTS.mode);
  st.subscribe(() => seen.push(1)); st.set('mode', 'real'); assert.equal(st.cfg.mode, 'real'); assert.equal(seen.length, 1); }
{ const st = createSettings({ storage: { getItem: () => 'not json', setItem() { throw new Error('full'); } } });
  assert.equal(st.cfg.shifter, 'swipe'); st.set('sound', false); assert.equal(st.cfg.sound, false); }
assert.equal(createSettings({ storage: null }).cfg.ver, 3);

// ---- profile ----
const P = (o) => profile({ ...DEFAULTS, ...o });
{ const p = P({ mode: 'arcade', gearbox: 'manual', shifter: 'swipe' });
  assert.deepEqual([p.real, p.manual, p.swipeOn, p.stick, p.auto], [false, false, false, false, false]); }
{ const p = P({ mode: 'real', gearbox: 'manual', shifter: 'swipe' });
  assert.deepEqual([p.real, p.manual, p.swipeOn, p.stick, p.auto], [true, true, true, false, false]); }
{ const p = P({ mode: 'real', gearbox: 'manual', shifter: 'paddles' });
  assert.deepEqual([p.manual, p.swipeOn, p.stick], [true, false, false]); }
{ const p = P({ mode: 'real', gearbox: 'manual', shifter: 'stick' });
  assert.deepEqual([p.manual, p.swipeOn, p.stick, p.auto], [true, false, true, false]); }
{ const p = P({ mode: 'real', gearbox: 'auto', shifter: 'stick' });
  assert.deepEqual([p.manual, p.swipeOn, p.stick, p.auto], [false, false, false, true]); }
// The stick fact follows the settings, not the mode (the body class is gated by .real in the CSS).
assert.equal(P({ mode: 'arcade', gearbox: 'manual', shifter: 'stick' }).stick, true);
assert.deepEqual([P({ realism: 'scale' }).boost, P({ realism: 'boost' }).boost], [1, 2]);
for (const [mode, track, holds] of [['real', false, true], ['real', true, false], ['arcade', false, false], ['arcade', true, false]])
  assert.equal(P({ mode, track }).steeringHolds, holds, `${mode} track=${track}`);
for (const controls of ['sliders', 'wheel', 'tilt'])
  assert.deepEqual([P({ controls }).tilt, P({ controls }).wheel], [controls === 'tilt', controls === 'wheel']);

// ---- drive.setCfg is the one writer of the sim flags ----
{ const d = createDrive({ cfg: { ...DEFAULTS, mode: 'real', gearbox: 'manual', shifter: 'stick', realism: 'boost' }, now: () => 0 });
  assert.deepEqual([d.sim.auto, d.sim.stick, d.sim.boost], [false, true, 2]);
  d.setCfg({ ...DEFAULTS, mode: 'real', gearbox: 'auto' }); assert.deepEqual([d.sim.auto, d.sim.stick, d.sim.boost], [true, false, 1]);
  d.setCfg({ ...DEFAULTS, mode: 'real', gearbox: 'manual', shifter: 'paddles' }); assert.deepEqual([d.sim.auto, d.sim.stick], [false, false]); }

// ---- safety table, against a real drive core ----
const rig = (cfg) => {
  const d = createDrive({ cfg: { ...DEFAULTS, ...cfg }, now: () => 0 }), resets = [];
  const safety = createSafety({ drive: d, resetControls: () => resets.push(1) });
  return { d, safety, resets, hand: d.hand('touch') };
};
// lost: zero at once, reset the controls, and a thumb that stays down must lift before the gas works.
{ const { d, safety, resets, hand } = rig({ mode: 'arcade' });
  hand.pedal(0.8); assert.equal(d.tick(0.02).out, 0.8);
  safety.on('lost'); assert.equal(resets.length, 1); assert.equal(d.tick(0.02).out, 0);
  hand.pedal(0.8); assert.equal(d.frame().out, 0, 'locked while the thumb stays down');
  hand.pedal(0); hand.pedal(0.8); assert.equal(d.frame().out, 0.8, 'lift and press again'); }
// lost with no thumb down does not lock the gas.
{ const { d, safety, hand } = rig({ mode: 'arcade' }); safety.on('lost'); hand.pedal(0.5); assert.equal(d.frame().out, 0.5); }
// restored: a thumb that is down now is locked out; a free pedal is not.
{ const { d, safety, resets, hand } = rig({ mode: 'arcade' });
  safety.on('restored'); hand.pedal(0.6); assert.equal(d.frame().out, 0.6, 'no thumb at restore: no lock'); assert.equal(resets.length, 0);
  safety.on('restored'); assert.equal(d.frame().gasLocked, true); assert.equal(d.tick(0.02).out, 0); }
// user / link / blur / menu: zero the output, reset the sim, reset the controls. Gas lock is not set.
for (const ev of ['user', 'link', 'blur', 'menu']) {
  const { d, safety, resets, hand } = rig({ mode: 'real', gearbox: 'auto' });
  hand.pedal(1); hand.wheel(0.7);
  for (let i = 0; i < 100; i++) d.tick(0.02);
  assert.ok(d.frame().out > 0 && d.sim.v > 0, ev);
  safety.on(ev);
  assert.deepEqual([d.frame().out, d.frame().steer, d.sim.v, d.sim.gear, resets.length], [0, 0, 0, 1, 1], ev);
  assert.equal(d.frame().gasLocked, false, ev); }
// An unknown event does nothing.
{ const { d, safety, resets } = rig({}); safety.on('nope'); assert.equal(resets.length, 0); assert.equal(d.frame().gasLocked, false); }

console.log('settings tests passed');
