// ---- Gauge: 270° sweep, 0 at bottom left. Shows scale speed: full throttle = cfg.topSpeed km/h ----
import { NEUTRAL, REVERSE_GEAR } from '../sim.js';
import { cfg } from './settings.js';
import { $, drive } from './state.js';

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

// Drawn once per screen frame; the smoothing is in dashboard.js.
let lastFrame = performance.now();
function renderGauge(now, dash) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
  const f = drive.frame(), real = cfg.mode === 'real';
  const d = dash.gauge(f, dt, { max: gaugeMax(), real });
  const [x, y] = polar(G.from + (G.to - G.from) * d.needle, G.r - 14);
  $('needle').setAttribute('x2', x.toFixed(1)); $('needle').setAttribute('y2', y.toFixed(1));
  $('speedText').textContent = d.digits;
  if (real) {
    $('gearText').textContent = f.gear === NEUTRAL ? 'N' : f.gear === REVERSE_GEAR ? 'R' : String(f.gear);
    $('rpmArc').setAttribute('d', f.engineOn ? arcPath(Math.max(0.06, d.rpm), 95) : '');
    $('rpmArc').classList.toggle('hot', d.hot);
  }
}

export function startGauge(dash) {
  (function frame(now) { renderGauge(now, dash); requestAnimationFrame(frame); })(performance.now());
}

export function flashGear(ok) {
  const g = $('gearText');
  g.classList.remove('refused', 'shifted');
  g.classList.add(ok ? 'shifted' : 'refused');
  clearTimeout(flashGear.t); flashGear.t = setTimeout(() => g.classList.remove('refused', 'shifted'), 250);
}
