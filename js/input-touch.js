// Touch controls: thumb sliders, steering wheel, pedals, shift paddles. (Tilt steering lives in tilt.js and
// reuses the pedals: the gas pedal moves into the right zone, see applyCfg in main.js.)
import { cfg } from './settings.js';
import { $, drive } from './state.js';
import { steeringHolds } from './drive.js';
import { gearbox } from './gearbox-dom.js';

// One hand for every touch control. What a release means (steering holds or centres) is the drive core's call;
// only the wheel's return animation below needs to know, to look right.
const touch = drive.hand('touch');

const clamp1 = (v) => Math.max(-1, Math.min(1, v));
// Steering geometry, as fractions of the steering track width (each side of centre):
//   |offset| <= STEER_DEAD  -> straight (an easy-to-hit centre)
//   |offset| >= STEER_REACH -> full lock (short travel = quick steering)
// The knob is drawn under the finger (KNOB_TRAVEL), so what you see is where your thumb is.
const STEER_DEAD = 0.04, STEER_REACH = 0.28, KNOB_TRAVEL = 0.4;
const WHEEL_LOCK_DEG = 120;          // wheel rotation at full lock
let steerPos = 0;                    // knob position, -1..1 of KNOB_TRAVEL
let steerFinger = false;             // a finger is on the steering zone
function steerFromOffset(off) {       // off: finger offset / track width
  const a = Math.abs(off);
  return a <= STEER_DEAD ? 0 : Math.sign(off) * Math.min(1, (a - STEER_DEAD) / (STEER_REACH - STEER_DEAD));
}
// Inverse, for keyboard / gamepad / reset: where the knob would be for a given steering value.
const offsetFromSteer = (st) => (st === 0 ? 0 : Math.sign(st) * (STEER_DEAD + Math.abs(st) * (STEER_REACH - STEER_DEAD)));

// Wheel: grab anywhere on the wheel and turn it around its centre. Turning is relative, so
// grabbing does not jerk the wheel. WHEEL_TURN_DEG of rotation = full lock.
const WHEEL_TURN_DEG = 90, WHEEL_DEAD_DEG = 4, WHEEL_RETURN_DEG_PER_S = 540;
let wheelAngle = 0, wheelReturning = false, wheelHold = null;
const angleFromSteer = (st) => (st === 0 ? 0 : Math.sign(st) * (WHEEL_DEAD_DEG + Math.abs(st) * (WHEEL_TURN_DEG - WHEEL_DEAD_DEG)));

// ---- Rendering: knob travel is 40% of the track either side of centre ----
// Reads the values from the drive core; the core pushes new frames to the car itself.
export function render() {
  const { steer, pedal: thumb } = drive.frame();
  // While a finger holds the steering, the knob stays under it; otherwise derive it from the value.
  if (!steerFinger) steerPos = clamp1(offsetFromSteer(steer) / KNOB_TRAVEL);
  $('throttleKnob').style.top = `${50 - thumb * 40}%`;
  $('steerKnob').style.left = `${50 + steerPos * KNOB_TRAVEL * 100}%`;
  // Wheel mode: the wheel is turned by the finger (or derived from keyboard / gamepad steering).
  if (cfg.controls === 'wheel' && !steerFinger && !wheelReturning) wheelAngle = angleFromSteer(steer);
  const rot = cfg.controls === 'wheel' ? wheelAngle : steer * WHEEL_LOCK_DEG;
  $('wheelRot').setAttribute('transform', `rotate(${rot} 100 100)`);
  $('wheelMark').classList.toggle('straight', steer === 0);
  $('tiltDot').style.left = `${50 + steer * 46}%`;
  $('tiltDot').classList.toggle('straight', steer === 0);
}

// ---- Thumb zones: each owns one axis and one finger, springs back to 0 on release ----
function thumbZone(zoneId, trackId, axis) {
  const zone = $(zoneId), track = $(trackId);
  let pointer = null;
  const update = (e) => {
    const r = track.getBoundingClientRect();
    // Throttle: knob sits under the finger. Steering: full lock after STEER_REACH of the track, for quicker response.
    if (axis === 'throttle') {
      touch.pedal(clamp1(-(e.clientY - (r.top + r.height / 2)) / (r.height * 0.4)));
    } else {
      const off = (e.clientX - (r.left + r.width / 2)) / r.width;
      touch.wheel(steerFromOffset(off));
      steerPos = clamp1(off / KNOB_TRAVEL);
    }
    render();
  };
  const release = (e) => {
    if (e.pointerId !== pointer) return;
    pointer = null; zone.classList.remove('active');
    if (axis === 'steer') steerFinger = false;
    if (axis === 'steer') touch.wheel(null); else touch.pedal(null);
    render();
  };
  // The gas thumb also shifts by flicking. Registered first: the flick is read before the gas moves.
  if (axis === 'throttle') gearbox.bindSwipe(zone, { centre: track, accept: () => cfg.controls === 'sliders' });
  zone.addEventListener('pointerdown', (e) => {
    if (pointer !== null || cfg.controls !== 'sliders') return;
    pointer = e.pointerId; zone.setPointerCapture(e.pointerId); zone.classList.add('active');
    if (axis === 'steer') steerFinger = true;
    update(e);
  });
  zone.addEventListener('pointermove', (e) => { if (e.pointerId === pointer) update(e); });
  zone.addEventListener('pointerup', release);
  zone.addEventListener('pointercancel', release);
  zone.addEventListener('lostpointercapture', release);
}

function setSteerFromWheel() {
  const a = Math.abs(wheelAngle);
  touch.wheel(a <= WHEEL_DEAD_DEG ? 0 : Math.sign(wheelAngle) * Math.min(1, (a - WHEEL_DEAD_DEG) / (WHEEL_TURN_DEG - WHEEL_DEAD_DEG)));
  render();
}
function wheelPolar(e) {
  const r = $('wheel').getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  return { a: (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI, d: Math.hypot(e.clientX - cx, e.clientY - cy) / (r.width / 2) };
}
function wheelZone() {
  const zone = $('steerZone');
  zone.addEventListener('pointerdown', (e) => {
    if (cfg.controls !== 'wheel' || wheelHold) return;
    wheelHold = { id: e.pointerId, last: wheelPolar(e).a };
    wheelReturning = false; steerFinger = true;
    zone.setPointerCapture(e.pointerId); zone.classList.add('active');
  });
  zone.addEventListener('pointermove', (e) => {
    if (!wheelHold || e.pointerId !== wheelHold.id) return;
    const { a, d } = wheelPolar(e);
    let da = a - wheelHold.last;
    da = ((da + 540) % 360) - 180;                     // shortest way round
    wheelHold.last = a;
    if (d < 0.2) return;                               // near the hub the angle jumps: ignore
    wheelAngle = Math.max(-WHEEL_TURN_DEG, Math.min(WHEEL_TURN_DEG, wheelAngle + da));
    setSteerFromWheel();
  });
  const release = (e) => {
    if (!wheelHold || e.pointerId !== wheelHold.id) return;
    wheelHold = null; steerFinger = false;
    // Arcade: the wheel turns back by itself and reports on the way. Realistic: the wheel stays put.
    wheelReturning = !steeringHolds(cfg);
    if (!wheelReturning) touch.wheel(null);
    zone.classList.remove('active');
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(ev, release);
}

// Wheel mode: after release the wheel turns back to straight by itself. Called from the main loop.
export function stepWheelReturn(dt) {
  if (!wheelReturning) return;
  const stepDeg = WHEEL_RETURN_DEG_PER_S * dt;
  wheelAngle = Math.abs(wheelAngle) <= stepDeg ? 0 : wheelAngle - Math.sign(wheelAngle) * stepDeg;
  setSteerFromWheel();
  if (wheelAngle === 0) { wheelReturning = false; touch.wheel(null); }
}

// Pedals: touch near the top = light, slide down = more (20% .. 100%). Each pedal owns one finger.
const pedal = { gas: 0, brake: 0 };
function setPedal(key, v) {
  pedal[key] = v;
  $(key + 'Pedal').querySelector('.fill').style.height = `${v === 0 ? 0 : ((v - 0.2) / 0.8) * 100 + 4}%`;
  touch.pedal(pedal.gas || pedal.brake ? pedal.gas - pedal.brake : null);   // null = both thumbs off
  render();
}
function pedals() {
  for (const key of ['gas', 'brake']) {
    const el = $(key + 'Pedal');
    let pid = null;
    gearbox.bindSwipe(el);
    const upd = (e) => {
      const r = el.getBoundingClientRect();
      setPedal(key, 0.2 + 0.8 * Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)));
    };
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (pid !== null) return;
      pid = e.pointerId; el.setPointerCapture(pid); el.classList.add('active'); upd(e);
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === pid) upd(e); });
    const release = (e) => { if (e.pointerId !== pid) return; pid = null; el.classList.remove('active'); setPedal(key, 0); };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, release);
  }
}

// Part of the hard stop: wheel and pedals back to zero (steer / throttle are reset by the caller).
export function resetTouch() {
  wheelAngle = 0; wheelReturning = false;
  for (const k of ['gas', 'brake']) { pedal[k] = 0; $(k + 'Pedal').querySelector('.fill').style.height = '0'; }
}

export function initTouch() {
  thumbZone('throttleZone', 'throttleTrack', 'throttle');
  $('deadzone').style.left = `${(0.5 - STEER_DEAD) * 100}%`; $('deadzone').style.right = `${(0.5 - STEER_DEAD) * 100}%`;
  thumbZone('steerZone', 'steerTrack', 'steer');
  // iOS: block the native gestures (scroll, magnifier, callout) that pointer events alone do not stop.
  for (const id of ['throttleZone', 'steerZone']) $(id).addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  wheelZone();
  pedals();
  // Paddles: pointerdown (not click), and stop the event so the thumb zone does not take the finger.
  for (const [id, dir] of [['shiftUp', +1], ['shiftDown', -1]]) {
    $(id).addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); gearbox.shift(dir, $(id)); });
  }
}
