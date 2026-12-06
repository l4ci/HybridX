// ---- Tilt steering: the phone is the steering wheel ----
// The angle is the rotation of the gravity vector inside the screen plane, so tilting towards or
// away from you (pitch) does not steer, and both landscape directions work. The maths is in
// tilt-model.js (axis conventions, iOS sign flip, filter); this file has the listeners, the permission
// and the notices.
//
// iOS / WebKit report the gravity vector with the opposite sign of the spec. We cannot tell the two
// apart from a single reading, so we use a feature test: only iOS 13+ has
// DeviceMotionEvent.requestPermission, and exactly there the vector is negated. We do not use the
// user agent, because a desktop browser that fakes an iPhone UA still follows the spec.
//
// Screen frame: screen.orientation.angle (or window.orientation) is the angle the device is turned
// counter-clockwise from natural portrait: 0, 90 (top of the phone points left), 180, 270.
import { cfg, settings } from './settings.js';
import { $, drive } from './state.js';
import { createTiltModel } from './tilt-model.js';

// Lowest priority: a held key or the gamepad steers instead, and tilt takes over again when they let go.
const tilt = drive.hand('tilt', { priority: -1 });

const WATCH_MS = 1500;       // no motion event after this long: tell the user
export const MSG_NO_DATA = 'No motion sensor data — tilt steering unavailable in this browser.';
export const MSG_DENIED = 'Motion sensor access denied — tilt steering unavailable. Reload the page and allow motion access.';

const model = createTiltModel({ now: () => performance.now() });
const needsPermission = () => typeof window.DeviceMotionEvent?.requestPermission === 'function';
const screenAngle = () => {
  const a = screen.orientation?.angle ?? window.orientation ?? 0;
  return ((a % 360) + 360) % 360;
};

let lastEventT = -Infinity;           // last motion or orientation event with data
let onNotice = () => {}, shown = '';

// A motion or orientation result: 'ignored' = no data, 'flat' = held, 'ok' = a new angle.
function took(result) {
  if (result === 'ignored') return;
  lastEventT = performance.now();
  if (shown) clearNotice();
  if (result === 'ok') apply();
}
const onMotion = (e) => took(model.motion(e.accelerationIncludingGravity, { screenAngle: screenAngle(), ios: needsPermission() }));
const onOrientation = (e) => took(model.orientation(e.beta, e.gamma, screenAngle()));

// Steering value -1..1 from the smoothed angle, centre and sensitivity.
export const tiltSteer = () => model.steer(cfg);

function apply() {
  if (cfg.controls !== 'tilt' || document.querySelector('.overlay.open')) return;
  tilt.wheel(Math.round(tiltSteer() * 127) / 127);    // the car takes a byte anyway
}

function unavailable(msg) { shown = msg; onNotice(msg); }
function clearNotice() { if ($('notice').textContent === shown) onNotice(''); shown = ''; }

// iOS asks for motion access once, and only from a user gesture. true = granted or not needed,
// false = denied, null = not asked (no gesture): retry at the next tap.
let access = null;
async function request() {
  if (access === true || !needsPermission()) return (access = true);
  try { access = (await DeviceMotionEvent.requestPermission()) === 'granted'; } catch { access = null; }
  return access;
}

let watchTimer = 0, retryArmed = false;
function watch() {
  clearTimeout(watchTimer);
  const since = performance.now();
  watchTimer = setTimeout(() => { if (cfg.controls === 'tilt' && lastEventT < since) unavailable(MSG_NO_DATA); }, WATCH_MS);
}
function armRetry() {                                  // the next tap is a real gesture
  if (retryArmed) return;
  retryArmed = true;
  const go = () => { retryArmed = false; for (const ev of ['click', 'touchend']) removeEventListener(ev, go, true); if (cfg.controls === 'tilt') enableTilt(); };
  for (const ev of ['click', 'touchend']) addEventListener(ev, go, true);
}

// Call from a user gesture whenever tilt is (or may be) selected: setting, splash tap.
export async function enableTilt() {
  const ok = await request();       // runs synchronously up to requestPermission(): still inside the gesture
  if (ok === false) unavailable(MSG_DENIED);
  else if (ok === null) armRetry();
  else watch();
}
// Called when another control scheme is chosen.
export function disableTilt() { clearTimeout(watchTimer); if (shown) clearNotice(); }

// "Reset centre": the angle the phone has right now becomes straight ahead.
export async function resetCentre() {
  const ok = await request();
  if (ok === false) return unavailable(MSG_DENIED);
  if (ok === null) return armRetry();
  for (let i = 0; i < 14 && model.angle() === null; i++) await new Promise((r) => setTimeout(r, 50));
  if (model.angle() === null) return unavailable(MSG_NO_DATA);
  settings.set('tiltCentre', Math.round(model.angle() * 10) / 10);
  apply();
  return true;
}

export function initTilt(notice) {
  onNotice = notice;
  addEventListener('devicemotion', onMotion);
  addEventListener('deviceorientation', onOrientation);
}
