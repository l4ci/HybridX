// Slider and wheel geometry. Pure: no DOM, no globals.
export const clamp1 = (v) => Math.max(-1, Math.min(1, v));

// Steering geometry, as fractions of the steering track width (each side of centre):
//   |offset| <= STEER_DEAD  -> straight (an easy-to-hit centre)
//   |offset| >= STEER_REACH -> full lock (short travel = quick steering)
// The knob is drawn under the finger (KNOB_TRAVEL), so what you see is where your thumb is.
export const STEER_DEAD = 0.04, STEER_REACH = 0.28, KNOB_TRAVEL = 0.4;
export const WHEEL_LOCK_DEG = 120;   // wheel rotation at full lock for the other controls (display only)

// off: finger offset / track width
export function steerFromOffset(off) {
  const a = Math.abs(off);
  return a <= STEER_DEAD ? 0 : Math.sign(off) * Math.min(1, (a - STEER_DEAD) / (STEER_REACH - STEER_DEAD));
}
// Inverse, for keyboard / gamepad / reset: where the knob would be for a given steering value.
export const offsetFromSteer = (st) => (st === 0 ? 0 : Math.sign(st) * (STEER_DEAD + Math.abs(st) * (STEER_REACH - STEER_DEAD)));

// Wheel: grab anywhere on the wheel and turn it around its centre. Turning is relative, so
// grabbing does not jerk the wheel. WHEEL_TURN_DEG of rotation = full lock.
export const WHEEL_TURN_DEG = 90, WHEEL_DEAD_DEG = 4, WHEEL_RETURN_DEG_PER_S = 540;
export const angleFromSteer = (st) => (st === 0 ? 0 : Math.sign(st) * (WHEEL_DEAD_DEG + Math.abs(st) * (WHEEL_TURN_DEG - WHEEL_DEAD_DEG)));
export function steerFromAngle(angle) {
  const a = Math.abs(angle);
  return a <= WHEEL_DEAD_DEG ? 0 : Math.sign(angle) * Math.min(1, (a - WHEEL_DEAD_DEG) / (WHEEL_TURN_DEG - WHEEL_DEAD_DEG));
}
// The finger moved from angle `from` to `to` (deg) around the hub: turn the wheel by the shortest way, limited to full lock.
export function turnWheel(angle, from, to) {
  const da = (((to - from) + 540) % 360) - 180;
  return Math.max(-WHEEL_TURN_DEG, Math.min(WHEEL_TURN_DEG, angle + da));
}
// One step of the return to straight, dt seconds long.
export function wheelReturnStep(angle, dt) {
  const stepDeg = WHEEL_RETURN_DEG_PER_S * dt;
  return Math.abs(angle) <= stepDeg ? 0 : angle - Math.sign(angle) * stepDeg;
}
