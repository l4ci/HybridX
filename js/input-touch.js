// Touch controls: thumb sliders, steering wheel, pedals, shift paddles. (Tilt steering lives in tilt.js and
// reuses the pedals: the gas pedal moves into the right zone, see applyCfg in main.js.)
import { cfg, profile } from './settings.js';
import { $, drive } from './state.js';
import { gearbox } from './gearbox-dom.js';
import { clamp1, STEER_DEAD, KNOB_TRAVEL, WHEEL_LOCK_DEG, offsetFromSteer, steerFromOffset, angleFromSteer,
         steerFromAngle, turnWheel, wheelReturnStep } from './steer-model.js';

// One hand for every touch control. What a release means (steering holds or centres) is the drive core's call;
// only the wheel's return animation below needs to know, to look right.
const touch = drive.hand('touch');

let steerPos = 0;                    // knob position, -1..1 of KNOB_TRAVEL
let steerFinger = false;             // a finger is on the steering zone
let wheelAngle = 0, wheelReturning = false, wheelHold = null;

// ---- Rendering: knob travel is 40% of the track either side of centre ----
// Reads the values from the drive core; the core pushes new frames to the car itself. main.js draws it
// after every report (drive 'controls'); the touch handlers call it only where the drawing depends on a
// state the core does not know (the finger on the slider, the wheel angle).
let drawn = '';
export function render() {
  const { steer, pedal: thumb } = drive.frame();
  // While a finger holds the steering, the knob stays under it; otherwise derive it from the value.
  if (!steerFinger) steerPos = clamp1(offsetFromSteer(steer) / KNOB_TRAVEL);
  // Wheel mode: the wheel is turned by the finger (or derived from keyboard / gamepad steering).
  if (cfg.controls === 'wheel' && !steerFinger && !wheelReturning) wheelAngle = angleFromSteer(steer);
  const rot = cfg.controls === 'wheel' ? wheelAngle : steer * WHEEL_LOCK_DEG;
  // Tilt reports about 60 times a second, mostly the same value: write the DOM only on a change.
  const key = `${thumb}|${steerPos}|${rot}|${steer}`;
  if (key === drawn) return;
  drawn = key;
  $('throttleKnob').style.top = `${50 - thumb * 40}%`;
  $('steerKnob').style.left = `${50 + steerPos * KNOB_TRAVEL * 100}%`;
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
      steerPos = clamp1(off / KNOB_TRAVEL);          // before the report: the view redraws on it
      touch.wheel(steerFromOffset(off));
    }
  };
  const release = (e) => {
    if (e.pointerId !== pointer) return;
    pointer = null; zone.classList.remove('active');
    if (axis === 'steer') steerFinger = false;
    if (axis === 'steer') touch.wheel(null); else touch.pedal(null);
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

const setSteerFromWheel = () => touch.wheel(steerFromAngle(wheelAngle));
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
    const from = wheelHold.last;
    wheelHold.last = a;
    if (d < 0.2) return;                               // near the hub the angle jumps: ignore
    wheelAngle = turnWheel(wheelAngle, from, a);
    setSteerFromWheel();
  });
  const release = (e) => {
    if (!wheelHold || e.pointerId !== wheelHold.id) return;
    wheelHold = null; steerFinger = false;
    // Arcade: the wheel turns back by itself and reports on the way. Realistic: the wheel stays put.
    wheelReturning = !profile(cfg).steeringHolds;
    if (!wheelReturning) touch.wheel(null);
    zone.classList.remove('active');
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(ev, release);
}

// Wheel mode: after release the wheel turns back to straight by itself. Called from the main loop.
export function stepWheelReturn(dt) {
  if (!wheelReturning) return;
  wheelAngle = wheelReturnStep(wheelAngle, dt);
  setSteerFromWheel();
  if (wheelAngle === 0) { wheelReturning = false; touch.wheel(null); }
}

// Pedals: touch near the top = light, slide down = more (20% .. 100%). Each pedal owns one finger.
const pedal = { gas: 0, brake: 0 };
function setPedal(key, v) {
  pedal[key] = v;
  $(key + 'Pedal').querySelector('.fill').style.height = `${v === 0 ? 0 : ((v - 0.2) / 0.8) * 100 + 4}%`;
  touch.pedal(pedal.gas || pedal.brake ? pedal.gas - pedal.brake : null);   // null = both thumbs off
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
