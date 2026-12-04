// One shift, from any source (swipe, paddles, keys, gamepad). Manual realistic mode only.
import { shift as simShift } from '../sim.js';
import { cfg } from './settings.js';
import { sim } from './state.js';
import { flashGear } from './gauge.js';
import { renderStick } from './hstick.js';

// Flash the + (up) or − (down) of the swipe hint: bright pop on a shift, red shake when refused.
function flashHint(dir, ok) {
  for (const b of document.querySelectorAll(`.swipehint b:${dir > 0 ? 'last' : 'first'}-child`)) {
    b.classList.remove('pop', 'nope');
    void b.offsetWidth;                                   // restart the animation on quick repeats
    b.classList.add(ok ? 'pop' : 'nope');
    b.onanimationend = () => b.classList.remove('pop', 'nope');
  }
}

export function doShift(dir, btn) {
  if (cfg.mode !== 'real' || cfg.gearbox !== 'manual') return;
  const ok = simShift(sim, dir);
  flashGear(ok);
  flashHint(dir, ok);
  renderStick();
  if (btn) { btn.classList.add('hit'); setTimeout(() => btn.classList.remove('hit'), 120); }
}
