// ---- Keyboard: arrows / WASD, Space = stop, Q / E = shift. Gamepad: left stick steer, RT gas, LT brake, LB / RB shift ----
import { $, drive } from './state.js';
import { render } from './input-touch.js';
import { gearbox } from './gearbox-dom.js';

const kb = drive.hand('keys'), pad = drive.hand('pad');
// Arrow keys and a gamepad stick are centred when let go, also in realistic mode: say 0, then let go.
const centre = (hand) => { hand.wheel(0); hand.wheel(null); };

export const keys = new Set();   // held directions; the hard stop clears it
const KEYMAP = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
function keyState(dir) {
  if (dir === 'up' || dir === 'down') {
    if (keys.has('up') || keys.has('down')) kb.pedal((keys.has('up') ? 1 : 0) - (keys.has('down') ? 1 : 0)); else kb.pedal(null);
  } else if (keys.has('left') || keys.has('right')) kb.wheel((keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0));
  else centre(kb);
  render();
}

let padWasActive = false, padSteering = false;
let padHeld = false;   // after a hard stop the pad must be let go before it drives again
const padShift = { lb: false, rb: false };
// A hard stop clears the hands, but a polled trigger that is still pulled would report again 20 ms later.
export const holdPad = () => { padHeld = true; };
const release = () => { if (padWasActive) { centre(pad); pad.off(); render(); } padWasActive = padSteering = false; };
// Polled from the main loop.
export function pollGamepad() {
  const gp = [...(navigator.getGamepads?.() ?? [])].find(Boolean);
  if (!gp) return release();
  const dz = (v) => (Math.abs(v) < 0.08 ? 0 : v);
  const steer = dz(gp.axes[0] ?? 0);
  const throttle = (gp.buttons[7]?.value ?? 0) - (gp.buttons[6]?.value ?? 0);
  const lb = !!gp.buttons[4]?.pressed, rb = !!gp.buttons[5]?.pressed;
  const active = steer !== 0 || Math.abs(throttle) > 0.02;
  if (!active) padHeld = false;
  // A menu is open, or the pad is held after a stop: the pad does nothing (the stop already cleared it).
  if (padHeld || document.querySelector('.overlay.open')) { padWasActive = padSteering = false; padShift.lb = lb; padShift.rb = rb; return; }
  if (rb && !padShift.rb) gearbox.shift(+1, $('shiftUp'));
  if (lb && !padShift.lb) gearbox.shift(-1, $('shiftDown'));
  padShift.lb = lb; padShift.rb = rb;
  // Letting go is a lift, not a hard stop: in realistic mode the car rolls out. The stick springs
  // back to the centre by itself, so steer 0 is where the driver's hand is.
  if (!active) return release();
  // A centred stick lets go of the wheel, so tilt steering keeps working while the trigger is held.
  if (steer !== 0) { pad.wheel(steer); padSteering = true; }
  else if (padSteering) { centre(pad); padSteering = false; }
  pad.pedal(throttle);
  padWasActive = true;
  render();
}

export function initKeyboard(stop) {
  addEventListener('keydown', (e) => {
    if ($('config').classList.contains('open')) return;
    if (e.code === 'Space') { e.preventDefault(); stop(); return; }
    if (e.code === 'KeyE' && !e.repeat) return gearbox.shift(+1, $('shiftUp'));
    if (e.code === 'KeyQ' && !e.repeat) return gearbox.shift(-1, $('shiftDown'));
    const d = KEYMAP[e.code];
    if (d) { e.preventDefault(); keys.add(d); keyState(d); }
  });
  addEventListener('keyup', (e) => { const d = KEYMAP[e.code]; if (d) { keys.delete(d); keyState(d); } });
}
