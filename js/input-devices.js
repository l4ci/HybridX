// ---- Keyboard: arrows / WASD, Space = stop, Q / E = shift. Gamepad: left stick steer, RT gas, LT brake, LB / RB shift ----
import { $, state } from './state.js';
import { render } from './input-touch.js';
import { doShift } from './shift.js';

export const keys = new Set();   // held directions; the hard stop clears it
const KEYMAP = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
function keyState(dir) {
  if (dir === 'up' || dir === 'down') state.throttle = (keys.has('up') ? 1 : 0) - (keys.has('down') ? 1 : 0);
  else state.steer = (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0);
  render();
}

let padWasActive = false;
// True while the keyboard or a gamepad is steering: tilt must not fight it.
export const manualSteering = () => keys.has('left') || keys.has('right') || padWasActive;
const padShift = { lb: false, rb: false };
// Polled from the main loop.
export function pollGamepad() {
  const gp = [...(navigator.getGamepads?.() ?? [])].find(Boolean);
  if (!gp) { padWasActive = false; return; }
  const dz = (v) => (Math.abs(v) < 0.08 ? 0 : v);
  const steer = dz(gp.axes[0] ?? 0);
  const throttle = (gp.buttons[7]?.value ?? 0) - (gp.buttons[6]?.value ?? 0);
  const lb = !!gp.buttons[4]?.pressed, rb = !!gp.buttons[5]?.pressed;
  if (rb && !padShift.rb) doShift(+1, $('shiftUp'));
  if (lb && !padShift.lb) doShift(-1, $('shiftDown'));
  padShift.lb = lb; padShift.rb = rb;
  const active = steer !== 0 || Math.abs(throttle) > 0.02;
  // Letting go is a lift, not a hard stop: in realistic mode the car rolls out. The stick springs
  // back to the centre by itself, so steer 0 is where the driver's hand is.
  if (active || padWasActive) { state.steer = steer; state.throttle = throttle; render(); }
  padWasActive = active;
}

export function initKeyboard(stop) {
  addEventListener('keydown', (e) => {
    if ($('config').classList.contains('open')) return;
    if (e.code === 'Space') { e.preventDefault(); stop(); return; }
    if (e.code === 'KeyE' && !e.repeat) return doShift(+1, $('shiftUp'));
    if (e.code === 'KeyQ' && !e.repeat) return doShift(-1, $('shiftDown'));
    const d = KEYMAP[e.code];
    if (d) { e.preventDefault(); keys.add(d); keyState(d); }
  });
  addEventListener('keyup', (e) => { const d = KEYMAP[e.code]; if (d) { keys.delete(d); keyState(d); } });
}
