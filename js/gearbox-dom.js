// The gearbox on the page: what a shift looks like (gear flash, swipe hint, H-stick knob, button hit).
import { cfg } from './settings.js';
import { $, drive } from './state.js';
import { flashGear } from './gauge.js';
import { createGearbox } from './gearbox.js';

// Flash the + (up) or − (down) of the swipe hint: bright pop on a shift, red shake when refused.
function flashHint(dir, ok) {
  for (const b of document.querySelectorAll(`.swipehint b:${dir > 0 ? 'last' : 'first'}-child`)) {
    b.classList.remove('pop', 'nope');
    void b.offsetWidth;                                   // restart the animation on quick repeats
    b.classList.add(ok ? 'pop' : 'nope');
    b.onanimationend = () => b.classList.remove('pop', 'nope');
  }
}

export const domFeedback = {
  shifted({ dir, ok, btn }) {
    flashGear(ok);
    if (dir) flashHint(dir, ok);
    if (btn) { btn.classList.add('hit'); setTimeout(() => btn.classList.remove('hit'), 120); }
  },
  stick({ knob: [x, y], gear }) {
    $('hsKnob').setAttribute('cx', x); $('hsKnob').setAttribute('cy', y);
    for (const t of document.querySelectorAll('#hshift .gl')) t.classList.toggle('sel', Number(t.dataset.g) === gear);
  },
};

export const gearbox = createGearbox({ sim: drive.sim, cfg, feedback: domFeedback });
