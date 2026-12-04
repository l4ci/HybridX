// ---- Swipe to shift (Shifter = swipe): a quick sideways flick of the gas / brake thumb shifts ----
// Right = up, left = down. Rules, so that only a deliberate flick shifts:
// - it must be a FLICK: SWIPE_PX within SWIPE_MS (slow sideways drift never shifts);
// - it must START in the centre band of the control (|x - centre| < CENTER_BAND);
// - after a shift the swipe is disarmed. It re-arms only when the thumb rests in the centre band
//   for REARM_MS. So sliding back from the side to the centre (and a little past it) is no shift.
import { cfg } from './settings.js';

const SWIPE_PX = 36, SWIPE_MS = 250, CENTER_BAND = 18, REARM_MS = 120;

// onShift(dir): called with +1 (up) or -1 (down).
export function makeSwipe(el, onShift) {
  let samples = [], armed = false, inBandSince = null, last = null;
  const offset = (e) => { const r = el.getBoundingClientRect(); return e.clientX - (r.left + r.width / 2); };
  return {
    reset(e) {                                            // touch start: armed if the thumb lands in the centre
      samples = []; inBandSince = null; last = null;
      armed = Math.abs(offset(e)) < CENTER_BAND;
      if (armed) inBandSince = performance.now();
    },
    feed(e) {
      if (cfg.mode !== 'real' || cfg.gearbox !== 'manual' || cfg.shifter !== 'swipe') return;
      const t = performance.now(), x = offset(e), prev = last;
      last = [t, x];
      if (!armed) {
        // A thumb that rests perfectly still sends no events. So the rest is measured up to the
        // first move: if it leaves the band after a long enough rest, the flick starts at the rest point.
        const rested = inBandSince !== null && t - inBandSince >= REARM_MS;
        if (Math.abs(x) >= CENTER_BAND) {
          if (!rested || !prev) { inBandSince = null; return; }
          armed = true; samples = [[t - 1, prev[1]]];
        } else {
          inBandSince ??= t;
          if (!rested) return;
          armed = true; samples = [];
        }
      }
      samples.push([t, x]);
      while (t - samples[0][0] > SWIPE_MS) samples.shift();
      while (samples.length > 1 && Math.abs(samples[0][1]) >= CENTER_BAND) samples.shift();  // start must be central
      const dx = x - samples[0][1];
      if (Math.abs(dx) >= SWIPE_PX) { onShift(dx > 0 ? +1 : -1); armed = false; inBandSince = null; samples = []; }
    },
  };
}
