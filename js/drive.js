// The drive core: turns what the thumbs do (hands) into the command frame. Pure: no DOM, no navigator,
// the clock is injected. It owns the controls, the simulation and everything that decides what the car gets:
// arbitration between inputs, what "let go" means, the gas lock, engine off, creep guard, brake light.
import { drive as encode, stepOf } from '../protocol.js';
import { profile } from './settings.js';
import { createSim, step as simStep, reset as simReset, rpmOf, GEAR_TOP, NEUTRAL, REVERSE_GEAR } from '../sim.js';

export function createDrive({ cfg, sim = createSim(), now = () => performance.now() }) {
  const hands = new Map();          // name -> { priority, p, w, at, hand }
  let seq = 0;                      // newest-wins counter for equal priorities
  let steer = 0;                    // what the car gets (held in realistic mode while no thumb steers)
  let gasLock = false;
  let engineOn = true;
  let out = 0;                      // the speed command: sim output (realistic) or the pedal (arcade)
  let sound = { rpm: 0, load: 0 };  // arcade has no gearbox: a hidden one drives the sound only
  let arcadeV = 0, arcadeGear = 0;
  let last = now();
  let cur = null, curKey = '';      // the frame bytes now, and the same as a string for change detection
  const subs = { bytes: new Set(), controls: new Set() };
  const emit = (event) => { for (const fn of [...subs[event]]) fn(); };

  const real = () => profile(cfg).real;

  // Per axis: the highest priority wins, then the newest report. Hands with null are not on that axis.
  function winner(axis) {
    let best = null;
    for (const h of hands.values()) {
      const v = h[axis];
      if (v === null || (best && (h.priority < best.priority || (h.priority === best.priority && h.at[axis] < best.at[axis])))) continue;
      best = h;
    }
    return best && best[axis];
  }
  const thumbPedal = () => winner('p') ?? 0;
  const pedal = () => (gasLock ? 0 : thumbPedal());

  // Steering holds or centres on release, see profile().steeringHolds.
  function resolve() {
    const w = winner('w');
    steer = w ?? (profile(cfg).steeringHolds ? steer : 0);
  }

  // Brake light: arcade = no gas; realistic = braking or standing still. Engine off: all lights off.
  const braking = () => engineOn && (real() ? pedal() < -0.05 || Math.abs(out) < 0.01 : pedal() <= 0);

  // Recompute the frame; tell the owner when the bytes changed.
  function refresh() {
    if (!real()) out = engineOn ? pedal() : 0;     // engine off: arcade stops at once; realistic rolls out (tick)
    cur = encode({ steer, throttle: out, track: cfg.track, head: engineOn && cfg.lights, blink: engineOn && cfg.blink,
                   brake: braking(), assist: cfg.assist }).bytes;
    const key = cur.join();
    if (key === curKey) return;
    curKey = key;
    emit('bytes');
  }

  const lift = () => { if (thumbPedal() <= 0) gasLock = false; };   // pedal 0 or less, or no thumb at all

  function makeHand(priority) {
    const h = { priority, p: null, w: null, at: { p: 0, w: 0 } };
    h.hand = {
      pedal(v) { h.p = v; h.at.p = ++seq; if (v === null || v <= 0) lift(); refresh(); emit('controls'); },
      wheel(v) { h.w = v; h.at.w = ++seq; resolve(); refresh(); emit('controls'); },
      off() { h.p = h.w = null; lift(); resolve(); refresh(); emit('controls'); },
    };
    return h;
  }

  function stepSound(dt) {
    arcadeV += (Math.abs(out) - arcadeV) * Math.min(1, dt * 3);
    let r = arcadeV / GEAR_TOP[arcadeGear];
    if (r > 0.92 && arcadeGear < GEAR_TOP.length - 1) arcadeGear++;
    else if (r < 0.45 && arcadeGear > 0) arcadeGear--;
    r = arcadeV / GEAR_TOP[arcadeGear];
    sound = { rpm: r, load: engineOn ? Math.abs(pedal()) : 0 };
  }

  function frame() {
    const r = real();
    const gear = sim.gear === NEUTRAL ? NEUTRAL : sim.reverse || sim.gear === REVERSE_GEAR ? REVERSE_GEAR : sim.gear;
    const gas = pedal();
    return {
      steer, pedal: thumbPedal(), out, gasLocked: gasLock, engineOn, bytes: cur,
      rpm: r ? rpmOf(sim) : sound.rpm, limiter: r && sim.limiter, gear,
      // The shift pause cuts the load; reverse is driven with the brake side.
      load: r ? (sim.shiftLeft > 0 ? 0 : sim.reverse ? Math.max(0, -gas) : Math.max(0, gas)) : sound.load,
    };
  }

  const api = {
    sim,
    // 'bytes': the frame bytes changed. 'controls': a hand reported, or a halt or setCfg (steer or
    // thumb pedal may have changed). Returns the unsubscribe.
    on(event, fn) {
      if (!subs[event]) throw new Error(`unknown drive event: ${event}`);
      subs[event].add(fn);
      return () => subs[event].delete(fn);
    },
    hand(name, { priority = 0 } = {}) {
      if (!hands.has(name)) hands.set(name, makeHand(priority));
      return hands.get(name).hand;
    },

    // Advance the simulation by dt seconds (default: the time since the last tick, at most 0.1 s).
    tick(dt) {
      const t = now();
      dt ??= Math.min(0.1, (t - last) / 1000);
      last = t;
      if (real()) {
        // Engine off: no gas, brakes still work, and no reverse from standstill.
        const gas = pedal(), p = engineOn ? gas : Math.min(0, gas);
        if (engineOn || sim.v > 0.005 || sim.reverse) out = simStep(sim, p, dt);
        else { sim.v = 0; out = 0; }                   // engine off and (almost) stopped: exactly 0, no creeping
      } else {
        stepSound(dt);
      }
      refresh();
      return frame();
    },
    frame() { return frame(); },                       // the current frame, without advancing
    packet: () => cur,

    // Safety stop: zero the controls, reset the sim. The gas lock stays: zeroing is not a lift.
    halt(_why) {
      for (const h of hands.values()) h.p = h.w = null;
      steer = 0; out = 0; arcadeV = 0; arcadeGear = 0;
      simReset(sim);
      refresh(); emit('controls');
    },
    // The car dropped the link: a thumb that is still on the gas must lift before the gas works again.
    linkLost() { gasLock ||= thumbPedal() > 0; api.halt('link'); },
    linkBack() { if (thumbPedal() > 0) gasLock = true; },
    engine(on) { engineOn = on; refresh(); },
    setCfg(c = cfg) {
      cfg = c;
      const p = profile(cfg);                          // the only writer of these three
      sim.boost = p.boost; sim.auto = p.auto; sim.stick = p.stick;
      resolve(); refresh(); emit('controls');
    },
  };
  api.setCfg();
  return api;
}
