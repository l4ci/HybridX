// ---- Settings: one object, saved as JSON ----
import { DEFAULT_ASSIST } from '../protocol.js';
export const DEFAULTS = { realism: 'scale', shifter: 'swipe', controls: 'sliders', mode: 'arcade', gearbox: 'manual', sound: true, unit: 'kmh', topSpeed: 300,
                          lights: true, blink: false, track: true, assist: DEFAULT_ASSIST,
                          tiltDeg: 25, tiltCentre: 0 };   // tilt steering: degrees for full lock, and the straight-ahead angle
const KEY = 'hybridx.settings';

function load() {
  let c;
  try { c = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { c = { ...DEFAULTS }; }
  // v2: swipe became the default shifter. Older saved settings get it once; later choices are kept.
  if (!(c.ver >= 2)) { c.shifter = 'swipe'; c.ver = 2; }
  // v3: the real-car test showed the old default assist 0x60 barely helps; High (0x22) became the default.
  if (!(c.ver >= 3)) { if (c.assist === 0x60) c.assist = DEFAULT_ASSIST; c.ver = 3; }
  return c;
}

// Mutated in place by the config menu; every module reads the same object.
export const cfg = load();
// Blocked storage (private mode, cookies off) must not stop the app: the settings then last for this visit.
export const saveCfg = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch {} };
