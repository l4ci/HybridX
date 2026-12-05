// Entry point: wires the modules together, runs the main loop, applies the settings.
import { ASSIST_LEVELS } from '../protocol.js';
import { cfg, saveCfg } from './settings.js';
import { $, state, drive, sim, engine, ble } from './state.js';
import { bluetoothProblem } from './ble.js';
import { buildGauge, startGauge } from './gauge.js';
import { render, initTouch, stepWheelReturn, resetTouch } from './input-touch.js';
import { gearbox } from './gearbox-dom.js';
import { keys, initKeyboard, pollGamepad } from './input-devices.js';
import { initHelp } from './help.js';
import { initLapPanel, lapTile } from './lap-panel.js';
import { initTilt, enableTilt, disableTilt, resetCentre } from './tilt.js';

function notice(msg) { $('notice').textContent = msg; $('notice').classList.toggle('show', !!msg); }

// The thumbs are gone: put the controls on screen back to zero.
function resetControls() { keys.clear(); resetTouch(); render(); gearbox.render(); }
// Hard stop (safety): the core also resets the simulation, so the car does not roll on.
function stop(why) { drive.halt(why); resetControls(); }

// ---- Car link ----
const problem = bluetoothProblem();
if (problem) {
  notice(problem);
  $('status').textContent = 'Bluetooth not available';
  $('connect').disabled = true;
} else {
  navigator.bluetooth.getAvailability?.().then((ok) => {
    if (!ok) notice('No Bluetooth adapter is available. Turn Bluetooth on in the device settings, then reload.');
  });
}

const connectLabel = (text) => { $('connect').querySelector('span').textContent = text; };
ble.onStatus = (text) => { $('status').textContent = text; $('status').classList.toggle('reconnecting', ble.status === 'reconnecting'); };
ble.onError = notice;
ble.onConnect = () => connectLabel('Disconnect');
ble.onDisconnect = () => { connectLabel('Connect'); stop('link'); };
// The car dropped the link: zero the controls. A thumb that is still down must lift before the gas works again.
ble.onLinkLost = () => { drive.linkLost(); resetControls(); connectLabel('Cancel'); };
ble.onReconnect = () => drive.linkBack();
ble.onTelemetry = (t) => {
  $('batt').textContent = `${t.batteryPct}%`;
  if (t.tile !== null) $('tile').textContent = t.tileName;
  lapTile(t.tile);
};
$('connect').onclick = async () => {
  if (ble.active || ble.status === 'reconnecting') { stop('user'); return ble.disconnect(); }
  notice('');
  await ble.connect();
};
setInterval(() => { $('rate').textContent = ble.active ? `${ble.sent}↑ ${ble.recv}↓ packets/s` : 'not connected'; ble.sent = ble.recv = 0; }, 1000);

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
initKeyboard(() => stop('user'));
initHelp();
initLapPanel();
initTilt(notice);

// Safety: stop when the tab loses focus.
document.addEventListener('visibilitychange', () => { if (document.hidden) stop('blur'); });
addEventListener('blur', () => stop('blur'));

// ---- Engine on/off ----
$('engineBtn').onclick = () => {
  const on = !drive.frame().engineOn;
  drive.engine(on);
  if (on) { state.engineStartAt = performance.now(); if (cfg.sound) engine.unlock(); }
  $('engineBtn').classList.toggle('on', on);
};

$('openHelp').addEventListener('pointerdown', () => stop('menu'));   // the thumbs leave the controls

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
$('openConfig').onclick = () => { stop('menu'); $('config').classList.add('open'); };
$('closeConfig').onclick = () => $('config').classList.remove('open');
$('config').addEventListener('pointerdown', (e) => { if (e.target === $('config')) $('config').classList.remove('open'); });

function applyCfg() {
  document.body.classList.toggle('real', cfg.mode === 'real');
  document.body.classList.toggle('wheelctl', cfg.controls === 'wheel');
  document.body.classList.toggle('tiltctl', cfg.controls === 'tilt');
  // Tilt: the gas pedal moves from the left pedal pair into the right zone. Same element, same logic.
  const gasHome = cfg.controls === 'tilt' ? $('steerZone') : $('pedals');
  if ($('gasPedal').parentElement !== gasHome) gasHome.append($('gasPedal'));
  if (cfg.controls !== 'tilt') disableTilt();
  document.body.classList.toggle('auto', cfg.gearbox === 'auto');
  drive.setCfg(cfg);
  gearbox.setCfg(cfg);
  document.body.classList.toggle('hstick', sim.stick);
  document.body.classList.toggle('swipeshift', cfg.gearbox === 'manual' && cfg.shifter === 'swipe');
  for (const k of ['lights', 'blink', 'track']) $(k).classList.toggle('on', cfg[k]);
  $('sound').classList.toggle('on', cfg.sound); $('sound').textContent = cfg.sound ? 'On' : 'Off';
  buildGauge();
  gearbox.render();
  saveCfg();
}
const bindSelect = (id, key, parse = String, onChange) => {
  $(id).value = String(cfg[key]);
  $(id).onchange = () => { cfg[key] = parse($(id).value); onChange?.(); applyCfg(); };
};
for (const { label, value } of ASSIST_LEVELS) $('assist').add(new Option(`${label} (0x${value.toString(16)})`, value));
bindSelect('mode', 'mode', String, () => stop('menu'));   // a mode change starts from standstill
bindSelect('gearbox', 'gearbox', String, () => stop('menu'));
bindSelect('realism', 'realism');
bindSelect('shifter', 'shifter', String, () => stop('menu'));
bindSelect('controlsSel', 'controls', String, () => { stop('menu'); if (cfg.controls === 'tilt') enableTilt(); });
bindSelect('tiltDeg', 'tiltDeg', Number);
$('tiltReset').onclick = async () => {
  if (!(await resetCentre())) return;
  $('tiltReset').textContent = 'Centre set';
  setTimeout(() => { $('tiltReset').textContent = 'Reset centre'; }, 1200);
};
bindSelect('unit', 'unit');
bindSelect('topSpeed', 'topSpeed', Number);
bindSelect('assist', 'assist', Number);
for (const k of ['lights', 'blink', 'track']) $(k).onclick = () => { cfg[k] = !cfg[k]; applyCfg(); };
$('sound').onclick = () => { cfg.sound = !cfg.sound; if (cfg.sound) engine.unlock(); applyCfg(); };
applyCfg();

startGauge();
setInterval(loop, LOOP_MS);
window.__hybridxReady = true;   // read by the start watchdog in index.html
