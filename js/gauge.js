// ---- Gauge: 270° sweep, 0 at bottom left. Shows scale speed: full throttle = cfg.topSpeed km/h ----
import { rpmOf, NEUTRAL, REVERSE_GEAR } from '../sim.js';
import { cfg } from './settings.js';
import { $, state, sim, outThrottle } from './state.js';

const G = { cx: 100, cy: 100, r: 86, from: 135, to: 405 };
const polar = (deg, r) => [G.cx + r * Math.cos((deg * Math.PI) / 180), G.cy + r * Math.sin((deg * Math.PI) / 180)];
const gaugeMax = () => (cfg.unit === 'mph' ? Math.ceil((cfg.topSpeed * 0.6214) / 20) * 20 : cfg.topSpeed);

export function buildGauge() {
  const max = gaugeMax(), label = max % 50 === 0 ? 50 : 40;
  let svg = '';
  for (let v = 0; v <= max; v += 10) {
    const a = G.from + ((G.to - G.from) * v) / max, major = v % label === 0;
    const [x1, y1] = polar(a, G.r), [x2, y2] = polar(a, G.r - (major ? 10 : 5));
    svg += `<line class="tick${major ? ' major' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    if (major) { const [tx, ty] = polar(a, G.r - 21); svg += `<text class="num" x="${tx}" y="${ty}">${v}</text>`; }
  }
  $('ticks').innerHTML = svg;
  $('unitText').textContent = cfg.unit === 'mph' ? 'MPH' : 'KM/H';
}

function arcPath(frac, r) {
  const a = G.from + (G.to - G.from) * Math.min(1, frac);
  const [x1, y1] = polar(G.from, r), [x2, y2] = polar(a, r);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${a - G.from > 180 ? 1 : 0} 1 ${x2} ${y2}`;
}

// Drawn once per screen frame. Needle and rpm ring are smoothed over TIME (not per tick), so
// irregular timers do not make them jump. The number has hysteresis: thumb jitter of a pixel
// or two must not make the digits flicker.
const NEEDLE_TAU = 0.15, RPM_TAU = 0.08, DIGIT_STEP = 3;
let shownSpeed = 0, shownRpm = 0, shownDigits = 0, rpmHot = false, lastFrame = performance.now();
function renderGauge(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
  const k = (tau) => 1 - Math.exp(-dt / tau);
  const frac = Math.min(1, Math.abs(outThrottle()));
  shownSpeed += (frac - shownSpeed) * k(NEEDLE_TAU);
  const [x, y] = polar(G.from + (G.to - G.from) * shownSpeed, G.r - 14);
  $('needle').setAttribute('x2', x.toFixed(1)); $('needle').setAttribute('y2', y.toFixed(1));
  const target = Math.round(shownSpeed * gaugeMax());
  if (frac === 0 && target === 0) shownDigits = 0;
  else if (Math.abs(target - shownDigits) >= DIGIT_STEP) shownDigits = target;
  $('speedText').textContent = shownDigits;
  if (cfg.mode === 'real') {
    const rpm = state.engineOn ? Math.min(1, rpmOf(sim)) : 0;
    shownRpm += (rpm - shownRpm) * k(RPM_TAU);
    $('gearText').textContent = sim.gear === NEUTRAL ? 'N' : sim.reverse || sim.gear === REVERSE_GEAR ? 'R' : String(sim.gear);
    $('rpmArc').setAttribute('d', state.engineOn ? arcPath(Math.max(0.06, shownRpm), 95) : '');
    // red above 90%, back to green below 85%: no blinking at the edge
    rpmHot = sim.limiter || shownRpm > (rpmHot ? 0.85 : 0.9);
    $('rpmArc').classList.toggle('hot', rpmHot);
  }
}

export function startGauge() {
  (function frame(now) { renderGauge(now); requestAnimationFrame(frame); })(performance.now());
}

export function flashGear(ok) {
  const g = $('gearText');
  g.classList.remove('refused', 'shifted');
  g.classList.add(ok ? 'shifted' : 'refused');
  clearTimeout(flashGear.t); flashGear.t = setTimeout(() => g.classList.remove('refused', 'shifted'), 250);
}
