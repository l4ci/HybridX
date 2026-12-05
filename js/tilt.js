// ---- Tilt steering: the phone is the steering wheel ----
// The angle is the rotation of the gravity vector inside the screen plane, so tilting towards or
// away from you (pitch) does not steer, and both landscape directions work.
//
// Axis conventions (W3C Device Orientation spec, device frame: x right, y up, z out of the screen in
// natural portrait): accelerationIncludingGravity is what an accelerometer measures, which points UP
// (away from the earth). A phone lying face up reads z = +9.81. Android / Chrome follow the spec.
// iOS / WebKit report the SAME quantity with the opposite sign (face up: z = -9.81). We cannot tell
// the two apart from a single reading, so we use a feature test: only iOS 13+ has
// DeviceMotionEvent.requestPermission, and exactly there the vector is negated. We do not use the
// user agent, because a desktop browser that fakes an iPhone UA still follows the spec.
//
// Screen frame: screen.orientation.angle (or window.orientation) is the angle the device is turned
// counter-clockwise from natural portrait: 0, 90 (top of the phone points left), 180, 270.
// Rotating the vector by that angle gives its x/y in screen coordinates. The wheel angle is then
// atan2(-sx, sy): positive = top edge tilted right = clockwise = steer right.
import { cfg, saveCfg } from './settings.js';
import { $, drive } from './state.js';
import { render } from './input-touch.js';

// Lowest priority: a held key or the gamepad steers instead, and tilt takes over again when they let go.
const tilt = drive.hand('tilt', { priority: -1 });

const TAU_S = 0.06;          // low-pass time constant
const DEAD_DEG = 2;          // dead zone around the centre angle
const FLAT = 0.3;            // in-plane share of gravity below which the phone counts as flat: hold the last value
const WATCH_MS = 1500;       // no motion event after this long: tell the user
export const MSG_NO_DATA = 'No motion sensor data — tilt steering unavailable in this browser.';
export const MSG_DENIED = 'Motion sensor access denied — tilt steering unavailable. Reload the page and allow motion access.';

const RAD = Math.PI / 180;
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const needsPermission = () => typeof window.DeviceMotionEvent?.requestPermission === 'function';
const screenAngle = () => {
  const a = screen.orientation?.angle ?? window.orientation ?? 0;
  return ((a % 360) + 360) % 360;
};

// Wheel angle in degrees from an "up" vector in the device frame, or null when the phone is flat.
function wheelAngle(gx, gy, gz) {
  const a = screenAngle() * RAD, c = Math.cos(a), s = Math.sin(a);
  const sx = c * gx - s * gy, sy = s * gx + c * gy;
  const mag = Math.hypot(gx, gy, gz);
  if (mag < 1e-6 || Math.hypot(sx, sy) / mag < FLAT) return null;
  return Math.atan2(-sx, sy) / RAD;
}

let filt = null, lastSampleT = 0;     // smoothed wheel angle (deg) and when it was updated
let lastMotionT = -Infinity;          // last devicemotion with data
let lastEventT = -Infinity;           // last motion or orientation event with data
let onNotice = () => {}, shown = '';

function sample(angle) {
  lastEventT = performance.now();
  if (shown) clearNotice();
  if (angle === null) return;                          // flat: hold the last value
  const now = lastEventT;
  if (filt === null || now - lastSampleT > 500) filt = angle;
  else filt = wrap(filt + wrap(angle - filt) * (1 - Math.exp(-(now - lastSampleT) / 1000 / TAU_S)));
  lastSampleT = now;
  apply();
}

function onMotion(e) {
  const g = e.accelerationIncludingGravity;
  if (!g || g.x == null || g.y == null || g.z == null) return;
  lastMotionT = performance.now();
  const k = needsPermission() ? -1 : 1;               // see the header: iOS reports the opposite sign
  lastEventT = lastMotionT;
  sample(wheelAngle(k * g.x, k * g.y, k * g.z));
}
// Fallback for browsers with deviceorientation but no usable devicemotion. The gravity (up) vector from
// beta / gamma follows the spec on every platform, so no sign flip here.
function onOrientation(e) {
  if (performance.now() - lastMotionT < 500 || e.beta == null || e.gamma == null) return;
  const b = e.beta * RAD, g = e.gamma * RAD;
  sample(wheelAngle(-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)));
}

// Steering value -1..1 from the smoothed angle, centre and sensitivity.
export function tiltSteer() {
  if (filt === null) return 0;
  const d = wrap(filt - cfg.tiltCentre), a = Math.abs(d), full = Math.max(cfg.tiltDeg, DEAD_DEG + 1);
  return a <= DEAD_DEG ? 0 : Math.sign(d) * Math.min(1, (a - DEAD_DEG) / (full - DEAD_DEG));
}

function apply() {
  if (cfg.controls !== 'tilt' || document.querySelector('.overlay.open')) return;
  const q = Math.round(tiltSteer() * 127) / 127;      // the car takes a byte anyway
  const before = drive.frame().steer;
  tilt.wheel(q);
  if (drive.frame().steer !== before) render();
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
  for (let i = 0; i < 14 && filt === null; i++) await new Promise((r) => setTimeout(r, 50));
  if (filt === null) return unavailable(MSG_NO_DATA);
  cfg.tiltCentre = Math.round(filt * 10) / 10;
  saveCfg();
  apply();
  return true;
}

export function initTilt(notice) {
  onNotice = notice;
  addEventListener('devicemotion', onMotion);
  addEventListener('deviceorientation', onOrientation);
}
