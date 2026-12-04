// ---- H-pattern stick ----
// The knob moves only inside the gate: sideways along the neutral row, up / down in a column.
// Reaching the end zone of a column engages that gear; pulling back towards the middle is N.
// A gear that is not possible (over-rev, R while rolling) is refused: the knob stays out of it.
import { selectGear, NEUTRAL, REVERSE_GEAR } from '../sim.js';
import { $, sim } from './state.js';
import { flashGear } from './gauge.js';

const HS = { cols: [25, 60, 95], top: 24, bot: 96, mid: 60, engage: 16 };
const HS_TOP = [1, 3, 5], HS_BOT = [2, 4, REVERSE_GEAR];
const hs = { x: 25, y: 24, pid: null };
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function gearPos(g) {
  const i = HS_TOP.indexOf(g), j = HS_BOT.indexOf(g);
  if (i >= 0) return [HS.cols[i], HS.top];
  if (j >= 0) return [HS.cols[j], HS.bot];
  return [clampN(hs.x, HS.cols[0], HS.cols[2]), HS.mid];
}

export function renderStick() {
  if (hs.pid === null) [hs.x, hs.y] = gearPos(sim.gear);
  $('hsKnob').setAttribute('cx', hs.x); $('hsKnob').setAttribute('cy', hs.y);
  for (const t of document.querySelectorAll('#hshift .gl')) t.classList.toggle('sel', Number(t.dataset.g) === sim.gear);
}

function hsMove(fx, fy) {
  const col = HS.cols.reduce((b, c) => (Math.abs(c - hs.x) < Math.abs(b - hs.x) ? c : b));
  if (Math.abs(hs.y - HS.mid) < 3) {                     // in the neutral row
    if (Math.abs(fy - HS.mid) > 6 && Math.abs(col - hs.x) < 10) { hs.x = col; hs.y = clampN(fy, HS.top, HS.bot); }
    else { hs.x = clampN(fx, HS.cols[0], HS.cols[2]); hs.y = HS.mid; }
  } else {                                               // in a column
    hs.x = col; hs.y = clampN(fy, HS.top, HS.bot);
    if (Math.abs(hs.y - HS.mid) < 3) hs.y = HS.mid;
  }
  const ci = HS.cols.indexOf(hs.x);
  let want = NEUTRAL;
  if (ci >= 0 && hs.y <= HS.top + HS.engage) want = HS_TOP[ci];
  else if (ci >= 0 && hs.y >= HS.bot - HS.engage) want = HS_BOT[ci];
  if (want !== sim.gear) {
    const ok = selectGear(sim, want);
    if (want !== NEUTRAL) flashGear(ok);
    if (!ok) {                                           // blocked: knob stays just outside the gear
      hs.y = want === HS_TOP[ci] ? HS.top + HS.engage + 1 : HS.bot - HS.engage - 1;
      selectGear(sim, NEUTRAL);
    }
  }
  renderStick();
}

export function initHStick() {
  const el = $('hshift');
  const toSvg = (e) => { const r = el.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 120, ((e.clientY - r.top) / r.height) * 120]; };
  el.addEventListener('pointerdown', (e) => {
    if (hs.pid !== null) return;
    hs.pid = e.pointerId; el.setPointerCapture(e.pointerId); hsMove(...toSvg(e));
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === hs.pid) hsMove(...toSvg(e)); });
  const release = (e) => { if (e.pointerId !== hs.pid) return; hs.pid = null; renderStick(); };  // snaps to the gear or to N
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, release);
  el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
}
