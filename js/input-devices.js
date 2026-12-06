// ---- Keyboard: arrows / WASD, Space = stop, Q / E = shift. Gamepad: left stick steer, RT gas, LT brake, LB / RB shift ----
import { $, drive } from './state.js';
import { createPadReader } from './gamepad.js';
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
}

const padReader = createPadReader();
// A hard stop clears the hands, but a polled trigger that is still pulled would report again 20 ms later.
export const holdPad = () => padReader.hold();
// Polled from the main loop.
export function pollGamepad() {
  const gp = [...(navigator.getGamepads?.() ?? [])].find(Boolean) ?? null;
  for (const a of padReader.read(gp, { blocked: !!document.querySelector('.overlay.open') })) {
    if (a.type === 'shift') gearbox.shift(a.dir, $(a.dir > 0 ? 'shiftUp' : 'shiftDown'));
    else if (a.type === 'centre') centre(pad);
    else if (a.type === 'off') pad.off();
    else pad[a.type](a.value);
  }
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
