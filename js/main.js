// Entry point: wires the modules together, runs the main loop, applies the settings.
import { ASSIST_LEVELS, TILE_NAMES } from '../protocol.js';
import { step as simStep, reset as simReset, rpmOf, GEAR_TOP } from '../sim.js';
import { cfg, saveCfg } from './settings.js';
import { $, state, sim, engine, ble, outThrottle, pedal } from './state.js';
import { bluetoothProblem } from './ble.js';
import { buildGauge, startGauge } from './gauge.js';
import { render, initTouch, stepWheelReturn, resetTouch } from './input-touch.js';
import { initHStick, renderStick } from './hstick.js';
import { keys, initKeyboard, pollGamepad } from './input-devices.js';
import { initHelp } from './help.js';
import { initLapPanel, lapTile } from './lap-panel.js';
import { initTilt, enableTilt, disableTilt, resetCentre } from './tilt.js';

function notice(msg) { $('notice').textContent = msg; $('notice').classList.toggle('show', !!msg); }

// Hard stop (safety): also resets the simulation, so the car does not roll on.
function stop() {
  const lock = state.gasLock;
  state.steer = 0; state.throttle = 0; state.gasLock = lock;   // zeroing is not a lift: the gas lock stays
  keys.clear(); simReset(sim); state.simOut = 0;
  resetTouch();
  render(); renderStick();
}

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
ble.onDisconnect = () => { connectLabel('Connect'); stop(); };
// The car dropped the link: zero the controls. A thumb that is still down must lift before the gas works again.
ble.onLinkLost = () => { state.gasLock ||= state.throttle > 0; stop(); connectLabel('Cancel'); };
ble.onReconnect = () => { if (state.throttle > 0) state.gasLock = true; };
ble.onTelemetry = (t) => {
  $('batt').textContent = `${t.batteryPct}%`;
  if (t.tile !== null) $('tile').textContent = TILE_NAMES[t.tile] ?? `tile 0x${t.tile.toString(16)}`;
  lapTile(t.tile);
};
$('connect').onclick = async () => {
  if (ble.active || ble.status === 'reconnecting') { stop(); return ble.disconnect(); }
  notice('');
  await ble.connect();
};
setInterval(() => { $('rate').textContent = ble.active ? `${ble.sent}↑ ${ble.recv}↓ packets/s` : 'not connected'; ble.sent = ble.recv = 0; }, 1000);

// ---- Main loop: simulation, sound, gauge (runs without a car too) ----
const LOOP_MS = 20;
let lastLoop = performance.now(), lastSentStep = 0;
function loop() {
  pollGamepad(stop);
  const now = performance.now(), dt = Math.min(0.1, (now - lastLoop) / 1000);
  lastLoop = now;
  if (cfg.mode === 'real') {
    // Engine off: no gas, brakes still work, and no reverse from standstill.
    const gas = pedal(), p = state.engineOn ? gas : Math.min(0, gas);
    if (state.engineOn || sim.v > 0.005 || sim.reverse) state.simOut = simStep(sim, p, dt);
    else { sim.v = 0; state.simOut = 0; }     // engine off and (almost) stopped: exactly 0, no creeping
    // Send only when the command byte changes; the heartbeat covers the rest.
    const stepNow = Math.round(state.simOut * 127);
    if (stepNow !== lastSentStep) { lastSentStep = stepNow; ble.pump(); }
  }
  stepWheelReturn(dt);
  $('gasHint').classList.toggle('show', state.gasLock && state.throttle > 0);

  let rpm, load, limiter = false;
  if (cfg.mode === 'real') {
    rpm = rpmOf(sim); limiter = sim.limiter;
    load = sim.shiftLeft > 0 ? 0 : sim.reverse ? Math.max(0, -pedal()) : Math.max(0, pedal());
  } else {
    ({ rpm, load } = arcadeSound(dt));
  }
  // Start-up: a short rev flare that settles to idle.
  const flare = Math.max(0, 1 - (now - state.engineStartAt) / 900);
  engine.update({ rpm: Math.max(rpm, 0.12 + 0.4 * flare), load: Math.max(load, 0.5 * flare), limiter,
                  active: state.engineOn && cfg.sound && !document.hidden });
}

// Arcade has no gearbox. For the sound only, a hidden automatic gearbox follows a smoothed speed
// (the car smooths the speed too), with hysteresis so it does not hunt between two gears.
let arcadeV = 0, arcadeGear = 0;
function arcadeSound(dt) {
  arcadeV += (Math.abs(outThrottle()) - arcadeV) * Math.min(1, dt * 3);
  let r = arcadeV / GEAR_TOP[arcadeGear];
  if (r > 0.92 && arcadeGear < GEAR_TOP.length - 1) arcadeGear++;
  else if (r < 0.45 && arcadeGear > 0) arcadeGear--;
  r = arcadeV / GEAR_TOP[arcadeGear];
  return { rpm: r, load: state.engineOn ? Math.abs(pedal()) : 0 };
}

// iOS allows audio only after a user gesture: unlock on the first touch anywhere.
document.addEventListener('pointerdown', () => { if (cfg.sound) engine.unlock(); }, { capture: true });

initTouch();
initHStick();
initKeyboard(stop);
initHelp();
initLapPanel();
initTilt(notice);

// Safety: stop when the tab loses focus.
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
addEventListener('blur', stop);

// ---- Engine on/off ----
$('engineBtn').onclick = () => {
  state.engineOn = !state.engineOn;
  if (state.engineOn) { state.engineStartAt = performance.now(); if (cfg.sound) engine.unlock(); }
  $('engineBtn').classList.toggle('on', state.engineOn);
  ble.pump();
};

$('openHelp').addEventListener('pointerdown', () => stop());   // the thumbs leave the controls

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
$('openConfig').onclick = () => { stop(); $('config').classList.add('open'); };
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
  sim.auto = cfg.gearbox === 'auto';
  sim.boost = cfg.realism === 'boost' ? 2 : 1;
  sim.stick = cfg.gearbox === 'manual' && cfg.shifter === 'stick';
  document.body.classList.toggle('hstick', sim.stick);
  document.body.classList.toggle('swipeshift', cfg.gearbox === 'manual' && cfg.shifter === 'swipe');
  for (const k of ['lights', 'blink', 'track']) $(k).classList.toggle('on', cfg[k]);
  $('sound').classList.toggle('on', cfg.sound); $('sound').textContent = cfg.sound ? 'On' : 'Off';
  buildGauge();
  renderStick();
  saveCfg();
  ble.pump();
}
const bindSelect = (id, key, parse = String, onChange) => {
  $(id).value = String(cfg[key]);
  $(id).onchange = () => { cfg[key] = parse($(id).value); onChange?.(); applyCfg(); };
};
for (const { label, value } of ASSIST_LEVELS) $('assist').add(new Option(`${label} (0x${value.toString(16)})`, value));
bindSelect('mode', 'mode', String, () => stop());   // a mode change starts from standstill
bindSelect('gearbox', 'gearbox', String, () => stop());
bindSelect('realism', 'realism');
bindSelect('shifter', 'shifter', String, () => stop());
bindSelect('controlsSel', 'controls', String, () => { stop(); if (cfg.controls === 'tilt') enableTilt(); });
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
