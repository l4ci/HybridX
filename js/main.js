// Entry point: wires the modules together, runs the main loop, applies the settings.
import { ASSIST_LEVELS } from '../protocol.js';
import { cfg, settings, profile } from './settings.js';
import { $, state, drive, engine, session } from './state.js';
import { bindCarUi, setNotice } from './car-ui.js';
import { onTap } from './tap.js';
import { buildGauge, startGauge } from './gauge.js';
import { render, initTouch, stepWheelReturn, resetTouch } from './input-touch.js';
import { gearbox } from './gearbox-dom.js';
import { keys, initKeyboard, pollGamepad, holdPad } from './input-devices.js';
import { createSafety } from './safety.js';
import { initHelp } from './help.js';
import { initLapPanel, lapTile } from './lap-panel.js';
import { initTilt, enableTilt, disableTilt, resetCentre } from './tilt.js';

const notice = (msg) => setNotice($('notice'), msg);

// The thumbs are gone: put the controls on screen back to zero.
function resetControls() { keys.clear(); holdPad(); resetTouch(); render(); gearbox.render(); }
const safety = createSafety({ drive, resetControls });

// ---- Car link ----
// The shared UI (button, status line, notice, rate) is in car-ui.js; what an event does is in safety.js.
bindCarUi({
  session, els: { connect: $('connect'), status: $('status'), notice: $('notice'), rate: $('rate') },
  onLinkEvent: (e) => safety.on(e === 'lost' || e === 'restored' || e === 'user' ? e : 'link'),
});
session.on('telemetry', (t) => {
  $('batt').textContent = `${t.batteryPct}%`;
  if (t.tile !== null) $('tile').textContent = t.tileName;
  lapTile(t.tile);
});

// ---- Main loop: simulation, sound, gauge (runs without a car too) ----
const LOOP_MS = 20;
let lastLoop = performance.now();
function loop() {
  pollGamepad();
  const now = performance.now(), dt = Math.min(0.1, (now - lastLoop) / 1000);
  lastLoop = now;
  const f = drive.tick(dt);
  stepWheelReturn(dt);
  $('gasHint').classList.toggle('show', f.gasLocked && f.pedal > 0);
  // Start-up: a short rev flare that settles to idle.
  const flare = Math.max(0, 1 - (now - state.engineStartAt) / 900);
  engine.update({ rpm: Math.max(f.rpm, 0.12 + 0.4 * flare), load: Math.max(f.load, 0.5 * flare), limiter: f.limiter,
                  active: f.engineOn && cfg.sound && !document.hidden });
}

// iOS allows audio only after a user gesture: unlock on the first touch anywhere.
document.addEventListener('pointerdown', () => { if (cfg.sound) engine.unlock(); }, { capture: true });

initTouch();
gearbox.bindGate($('hshift'));
initKeyboard(() => safety.on('user'));
initHelp();
initLapPanel();
initTilt(notice);

// Safety: stop when the tab loses focus.
document.addEventListener('visibilitychange', () => { if (document.hidden) safety.on('blur'); });
addEventListener('blur', () => safety.on('blur'));

// ---- Engine on/off ----
onTap($('engineBtn'), () => {
  const on = !drive.frame().engineOn;
  drive.engine(on);
  if (on) { state.engineStartAt = performance.now(); if (cfg.sound) engine.unlock(); }
  $('engineBtn').classList.toggle('on', on);
});

$('openHelp').addEventListener('pointerdown', () => safety.on('menu'));   // the thumbs leave the controls

// ---- Splash: tap to start. The tap is also the user gesture iOS needs for audio. ----
function startApp() {
  if ($('splash').classList.contains('gone')) return;
  $('splash').classList.add('gone');
  if (cfg.sound) { engine.unlock(); state.engineStartAt = performance.now(); }   // rev on start
  if (cfg.controls === 'tilt') enableTilt();                                      // iOS: motion permission needs this gesture
}
$('splash').addEventListener('pointerdown', startApp);
addEventListener('keydown', (e) => { if (e.code === 'Enter') startApp(); });

// ---- Config menu ----
// Opening the menu stops the car: the thumbs are off the controls while it is open.
onTap($('openConfig'), () => { safety.on('menu'); $('config').classList.add('open'); });
$('closeConfig').onclick = () => $('config').classList.remove('open');
$('config').addEventListener('pointerdown', (e) => { if (e.target === $('config')) $('config').classList.remove('open'); });

function applyCfg() {
  const p = profile(cfg);
  document.body.classList.toggle('real', p.real);
  document.body.classList.toggle('wheelctl', p.wheel);
  document.body.classList.toggle('tiltctl', p.tilt);
  // Tilt: the gas pedal moves from the left pedal pair into the right zone. Same element, same logic.
  const gasHome = p.tilt ? $('steerZone') : $('pedals');
  if ($('gasPedal').parentElement !== gasHome) gasHome.append($('gasPedal'));
  if (!p.tilt) disableTilt();
  document.body.classList.toggle('auto', p.auto);
  drive.setCfg(cfg);
  document.body.classList.toggle('hstick', p.stick);
  document.body.classList.toggle('swipeshift', p.swipeOn);
  for (const k of ['lights', 'blink', 'track']) $(k).classList.toggle('on', cfg[k]);
  $('sound').classList.toggle('on', cfg.sound); $('sound').textContent = cfg.sound ? 'On' : 'Off';
  buildGauge();
  gearbox.render();
}
settings.subscribe(applyCfg);   // every settings.set re-applies, and saves
// stops: the thumbs leave the controls, so the car stops before the change applies.
const bindSelect = (id, key, parse = String, { stops = false, after } = {}) => {
  $(id).value = String(cfg[key]);
  $(id).onchange = () => { if (stops) safety.on('menu'); settings.set(key, parse($(id).value)); after?.(); };
};
for (const { label, value } of ASSIST_LEVELS) $('assist').add(new Option(`${label} (0x${value.toString(16)})`, value));
bindSelect('mode', 'mode', String, { stops: true });   // a mode change starts from standstill
bindSelect('gearbox', 'gearbox', String, { stops: true });
bindSelect('realism', 'realism');
bindSelect('shifter', 'shifter', String, { stops: true });
bindSelect('controlsSel', 'controls', String, { stops: true, after: () => { if (profile(cfg).tilt) enableTilt(); } });
bindSelect('tiltDeg', 'tiltDeg', Number);
$('tiltReset').onclick = async () => {
  if (!(await resetCentre())) return;
  $('tiltReset').textContent = 'Centre set';
  setTimeout(() => { $('tiltReset').textContent = 'Reset centre'; }, 1200);
};
bindSelect('unit', 'unit');
bindSelect('topSpeed', 'topSpeed', Number);
bindSelect('assist', 'assist', Number);
for (const k of ['lights', 'blink', 'track']) $(k).onclick = () => settings.set(k, !cfg[k]);
$('sound').onclick = () => { settings.set('sound', !cfg.sound); if (cfg.sound) engine.unlock(); };
applyCfg();

startGauge();
setInterval(loop, LOOP_MS);
window.__hybridxReady = true;   // read by the start watchdog in index.html
