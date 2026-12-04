// ---- Settings: one object, saved as JSON ----
export const DEFAULTS = { shifter: 'swipe', controls: 'sliders', mode: 'arcade', gearbox: 'manual', sound: true, unit: 'kmh', topSpeed: 300,
                          lights: true, blink: false, track: true, assist: 0x60 };
const KEY = 'hybridx.settings';

function load() {
  let c;
  try { c = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { c = { ...DEFAULTS }; }
  // v2: swipe became the default shifter. Older saved settings get it once; later choices are kept.
  if (!(c.ver >= 2)) { c.shifter = 'swipe'; c.ver = 2; }
  return c;
}

// Mutated in place by the config menu; every module reads the same object.
export const cfg = load();
export const saveCfg = () => localStorage.setItem(KEY, JSON.stringify(cfg));
