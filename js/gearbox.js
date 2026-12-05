// The gearbox: every gear request (paddles, keys, gamepad, swipe, H-stick) goes through here. It owns the
// mode / gearbox / shifter checks, the flick rules, the H-gate geometry and the feedback fan-out.
// The sim stays the authority on which gear is allowed. No DOM at import time: Node can test this file;
// the DOM feedback lives in gearbox-dom.js.
import { shift as simShift, selectGear, NEUTRAL, REVERSE_GEAR } from '../sim.js';

// ---- Swipe to shift (Shifter = swipe): a quick sideways flick of the gas / brake thumb shifts ----
// Right = up, left = down. Rules, so that only a deliberate flick shifts:
// - it must be a FLICK: px within ms (slow sideways drift never shifts);
// - it must START in the centre band of the control (|x| < band, x = distance from the centre);
// - after a shift the swipe is disarmed. It re-arms only when the thumb rests in the centre band
//   for rearmMs. So sliding back from the side to the centre (and a little past it) is no shift.
export function swipeDetector({ now = () => performance.now(), px = 36, ms = 250, band = 18, rearmMs = 120 } = {}) {
  let samples = [], armed = false, inBandSince = null, last = null;
  return {
    down(x) {                                             // touch start: armed if the thumb lands in the centre
      samples = []; inBandSince = null; last = null;
      armed = Math.abs(x) < band;
      if (armed) inBandSince = now();
    },
    move(x) {                                             // +1 (up), -1 (down) or 0
      const t = now(), prev = last;
      last = [t, x];
      if (!armed) {
        // A thumb that rests perfectly still sends no events. So the rest is measured up to the
        // first move: if it leaves the band after a long enough rest, the flick starts at the rest point.
        const rested = inBandSince !== null && t - inBandSince >= rearmMs;
        if (Math.abs(x) >= band) {
          if (!rested || !prev) { inBandSince = null; return 0; }
          armed = true; samples = [[t - 1, prev[1]]];
        } else {
          inBandSince ??= t;
          if (!rested) return 0;
          armed = true; samples = [];
        }
      }
      samples.push([t, x]);
      while (t - samples[0][0] > ms) samples.shift();
      while (samples.length > 1 && Math.abs(samples[0][1]) >= band) samples.shift();  // start must be central
      const dx = x - samples[0][1];
      if (Math.abs(dx) < px) return 0;
      armed = false; inBandSince = null; samples = [];
      return dx > 0 ? +1 : -1;
    },
  };
}

// ---- H-pattern gate, in gate units (0..120) ----
// The knob moves only inside the gate: sideways along the neutral row, up / down in a column.
// Reaching the end zone of a column engages that gear; pulling back towards the middle is N.
// A gear that is not possible (over-rev, R while rolling) is refused: the knob stays out of it.
const HS = { cols: [25, 60, 95], top: 24, bot: 96, mid: 60, engage: 16 };
const HS_TOP = [1, 3, 5], HS_BOT = [2, 4, REVERSE_GEAR];
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function gateModel() {
  let x = 25, y = 24;
  // Where the knob rests for a gear (a released stick snaps to the gear or to N).
  const rest = (sim) => {
    const i = HS_TOP.indexOf(sim.gear), j = HS_BOT.indexOf(sim.gear);
    [x, y] = i >= 0 ? [HS.cols[i], HS.top] : j >= 0 ? [HS.cols[j], HS.bot] : [clampN(x, HS.cols[0], HS.cols[2]), HS.mid];
    return [x, y];
  };
  return {
    knob: () => [x, y],
    rest,
    // The finger is at (fx, fy). gear = the gear asked for (null: no change), ok = the sim took it.
    move(fx, fy, sim) {
      const col = HS.cols.reduce((b, c) => (Math.abs(c - x) < Math.abs(b - x) ? c : b));
      if (Math.abs(y - HS.mid) < 3) {                     // in the neutral row
        if (Math.abs(fy - HS.mid) > 6 && Math.abs(col - x) < 10) { x = col; y = clampN(fy, HS.top, HS.bot); }
        else { x = clampN(fx, HS.cols[0], HS.cols[2]); y = HS.mid; }
      } else {                                            // in a column
        x = col; y = clampN(fy, HS.top, HS.bot);
        if (Math.abs(y - HS.mid) < 3) y = HS.mid;
      }
      const ci = HS.cols.indexOf(x);
      let want = NEUTRAL;
      if (ci >= 0 && y <= HS.top + HS.engage) want = HS_TOP[ci];
      else if (ci >= 0 && y >= HS.bot - HS.engage) want = HS_BOT[ci];
      let ok = true, gear = null;
      if (want !== sim.gear) {
        gear = want;
        ok = selectGear(sim, want);
        if (!ok) {                                        // blocked: knob stays just outside the gear
          y = want === HS_TOP[ci] ? HS.top + HS.engage + 1 : HS.bot - HS.engage - 1;
          selectGear(sim, NEUTRAL);
        }
      }
      return { knob: [x, y], gear, ok };
    },
  };
}

// feedback.shifted({ dir, gear, ok, source, btn }): one call per request. dir is 0 for the gate.
// feedback.stick({ knob, gear }): draw the H-stick.
export function createGearbox({ sim, cfg, now = () => performance.now(), feedback }) {
  const gate = gateModel();
  let held = false;                                       // a finger is on the stick
  const manual = () => cfg.mode === 'real' && cfg.gearbox === 'manual';
  const swipeOn = () => manual() && cfg.shifter === 'swipe';

  function render() { feedback.stick?.({ knob: held ? gate.knob() : gate.rest(sim), gear: sim.gear }); }

  function request(dir, source, btn) {
    if (!manual()) return false;
    const ok = simShift(sim, dir);
    feedback.shifted({ dir, gear: sim.gear, ok, source, btn });
    render();
    return ok;
  }

  // Listeners of one binding, removed together by the unbind function it returns.
  const listeners = () => {
    const list = [];
    return { on(el, ev, fn, opts) { el.addEventListener(ev, fn, opts); list.push(() => el.removeEventListener(ev, fn, opts)); },
             off: () => list.forEach((f) => f()) };
  };
  const RELEASE = ['pointerup', 'pointercancel', 'lostpointercapture'];

  const api = {
    shift: (dir, btn) => request(dir, 'button', btn),     // paddles, keys, gamepad
    render,
    setCfg(c = cfg) {
      cfg = c;
      sim.auto = cfg.gearbox === 'auto';
      sim.stick = cfg.gearbox === 'manual' && cfg.shifter === 'stick';
    },

    // Flick detector on the pointer events of el. The thumb is measured from the centre of `centre`
    // (the control inside el). accept() lets the owner of el refuse a finger, so both agree on who is down.
    bindSwipe(el, { centre = el, accept = () => true } = {}) {
      const det = swipeDetector({ now });
      const L = listeners();
      let pid = null;
      const x = (e) => { const r = centre.getBoundingClientRect(); return e.clientX - (r.left + r.width / 2); };
      const feed = (e) => { if (!swipeOn()) return; const dir = det.move(x(e)); if (dir) request(dir, 'swipe'); };
      L.on(el, 'pointerdown', (e) => {
        if (pid !== null || !accept()) return;
        pid = e.pointerId; det.down(x(e)); feed(e);
      });
      L.on(el, 'pointermove', (e) => { if (e.pointerId === pid) feed(e); });
      for (const ev of RELEASE) L.on(el, ev, (e) => { if (e.pointerId === pid) pid = null; });
      return L.off;
    },

    // The H-stick on the SVG: finger position in, gear and knob out.
    bindGate(svg) {
      const L = listeners();
      let pid = null;
      const toGate = (e) => { const r = svg.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 120, ((e.clientY - r.top) / r.height) * 120]; };
      const move = (e) => {
        const r = gate.move(...toGate(e), sim);
        if (r.gear !== null && r.gear !== NEUTRAL) feedback.shifted({ dir: 0, gear: r.gear, ok: r.ok, source: 'gate' });
        render();
      };
      L.on(svg, 'pointerdown', (e) => {
        if (pid !== null) return;
        pid = e.pointerId; held = true; svg.setPointerCapture(e.pointerId); move(e);
      });
      L.on(svg, 'pointermove', (e) => { if (e.pointerId === pid) move(e); });
      for (const ev of RELEASE) L.on(svg, ev, (e) => { if (e.pointerId !== pid) return; pid = null; held = false; render(); });
      L.on(svg, 'touchstart', (e) => e.preventDefault(), { passive: false });
      return L.off;
    },
  };
  api.setCfg();
  return api;
}
