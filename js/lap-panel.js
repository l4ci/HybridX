// Lap timer strip above the gauge. The logic is in laps.js; this is the DOM, the clock and the flashes.
// Laps survive a reconnect. Only a tap on the strip (or a page reload) clears them.
import { createLaps, onTile, reset, lapTime, formatLap } from './laps.js';
import { $ } from './state.js';
import { onTap } from './tap.js';

const laps = createLaps();
const shown = {};   // last text per element: skip DOM writes when nothing changed

function setText(id, text) { if (shown[id] !== text) { shown[id] = text; $(id).textContent = text; } }

function render(now = performance.now()) {
  setText('lapNo', `LAP ${laps.lap || '–'}`);
  setText('lapNow', formatLap(lapTime(laps, now)));
  setText('lapLast', formatLap(laps.last));
  setText('lapBest', formatLap(laps.best));
}

// Restart the CSS animation: drop the class, force a reflow, add it again.
function flash(cls) {
  const el = $('laps');
  el.classList.remove('flash-reset', 'flash-best'); void el.offsetWidth; el.classList.add(cls);
}

// Called for every telemetry packet.
export function lapTile(tile) {
  const ev = onTile(laps, tile, performance.now());
  if (!ev) return;
  render();
  if (ev === 'best') flash('flash-best');
}

export function initLapPanel() {
  onTap($('laps'), () => { reset(laps); render(); flash('flash-reset'); });
  setInterval(render, 100);   // the running lap time ticks between telemetry packets
  render();
}
