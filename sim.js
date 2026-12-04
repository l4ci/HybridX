// Realistic drive mode: a small drivetrain simulation that runs in the page.
// Input: the pedal (-1 brake .. +1 gas). Output: a speed command (-0.5 .. 1) for the car.
// All speeds are normalised: 1 = the car's top forward speed. Pure, no browser APIs.

// Top speed of each gear as a fraction of the car's top speed. rpm = speed / gear top speed.
export const GEAR_TOP = [0.25, 0.42, 0.6, 0.8, 1.0];
export const REVERSE_MAX = 0.5;     // the protocol allows only about half power backwards

const DRIVE = 0.16;                 // drive force scale; divided by gear top speed, so low gears pull harder
const DRAG = 0.04;                  // air drag, * v^2
const ROLL = 0.035;                 // rolling resistance, always on while moving
const ENGINE_BRAKE = 0.11;          // extra slow-down off the gas, * rpm
const BRAKE = 0.25;                 // full brake force, speed units per second (on top of drag and engine braking)
// Brake force grows with the square of the pedal: light pedal = gentle, full pedal = full force.
const brakeForce = (pedal) => BRAKE * pedal * pedal;
const SHIFT_TIME = 0.12;            // no drive while the clutch is open
const REVERSE_HOLD = 0.4;           // hold the brake this long at standstill to engage reverse
const REVERSE_ACCEL = 0.25;
const STOPPED = 0.005;
const AUTO_UP_RPM = 0.9, AUTO_DOWN_RPM = 0.35;

// Torque over rpm (0..1): 40% at idle, peak at 70% rpm, a bit less at the limiter.
export const torque = (rpm) => 1 - 0.6 * ((Math.min(rpm, 1) - 0.7) / 0.7) ** 2;

// Gears: 1..5 forward. With the H-pattern stick (sim.stick) there are also 0 = neutral and
// -1 = reverse gear. Without the stick, reverse is entered by holding the brake at standstill.
// sim.reverse means "in the backwards regime" (speed <= 0) in both models.
export const NEUTRAL = 0, REVERSE_GEAR = -1;
const IDLE_RPM = 0.12;

export function createSim() {
  return { v: 0, gear: 1, shiftLeft: 0, holdBrake: 0, reverse: false, auto: false, stick: false, limiter: false, freeRpm: IDLE_RPM };
}

export function rpmOf(sim) {
  if (sim.gear === NEUTRAL) return sim.freeRpm;              // clutch open: the engine revs freely
  if (sim.reverse) return Math.abs(sim.v) / REVERSE_MAX;
  return Math.abs(sim.v) / GEAR_TOP[sim.gear - 1];
}

// H-pattern stick: select a gear directly (0 = N, -1 = R, 1..5). Returns false if refused:
// R while rolling forward, a forward gear while rolling backwards, or a gear that would over-rev.
export function selectGear(sim, g) {
  if (g === sim.gear) return true;
  if (g === NEUTRAL) { sim.gear = NEUTRAL; return true; }
  if (g === REVERSE_GEAR) {
    if (sim.v > 0.02) return false;
    sim.gear = REVERSE_GEAR; sim.reverse = true; sim.v = Math.min(0, sim.v); sim.shiftLeft = SHIFT_TIME;
    return true;
  }
  if (sim.v < -0.02) return false;
  if (Math.max(0, sim.v) / GEAR_TOP[g - 1] > 1.02) return false;
  sim.reverse = false; sim.v = Math.max(0, sim.v);
  sim.gear = g; sim.shiftLeft = SHIFT_TIME;
  return true;
}

// Paddles / swipe: one gear up or down. Returns true if the shift happened.
// A downshift that would over-rev the engine is refused. From neutral, "up" engages 1st.
export function shift(sim, dir) {
  if (sim.gear === NEUTRAL) return dir > 0 ? selectGear(sim, 1) : false;
  if (sim.reverse || sim.gear === REVERSE_GEAR) return false;
  const g = sim.gear + dir;
  if (g < 1 || g > GEAR_TOP.length) return false;
  if (dir < 0 && Math.abs(sim.v) / GEAR_TOP[g - 1] > 1.02) return false;
  sim.gear = g;
  sim.shiftLeft = SHIFT_TIME;
  return true;
}

export function reset(sim) {
  Object.assign(sim, { v: 0, gear: 1, shiftLeft: 0, holdBrake: 0, reverse: false, limiter: false, freeRpm: IDLE_RPM });
}

// Advance the simulation by dt seconds. pedal: -1..1. Returns the speed command for the car.
export function step(sim, pedal, dt) {
  const gas = Math.max(0, pedal), brake = Math.max(0, -pedal);
  sim.shiftLeft = Math.max(0, sim.shiftLeft - dt);

  // Neutral: the engine revs with the gas, nothing reaches the wheels.
  if (sim.gear === NEUTRAL) {
    sim.freeRpm += (IDLE_RPM + (1 - IDLE_RPM) * gas - sim.freeRpm) * Math.min(1, dt * 5);
    sim.limiter = gas > 0.9 && sim.freeRpm > 0.97;
  }

  if (sim.reverse) {
    let v = sim.v, back, braking;
    if (sim.stick) {
      // R gear: gas drives backwards, brake brakes. In N the car only rolls.
      back = sim.gear === REVERSE_GEAR && sim.shiftLeft === 0 ? gas * REVERSE_ACCEL : 0;
      braking = brakeForce(brake);
    } else {
      // Brake-hold reverse: the roles swap, pulling down drives backwards, pushing up brakes.
      back = brake * REVERSE_ACCEL;
      braking = brakeForce(gas);
    }
    v -= back * dt;
    if (v < 0) v = Math.min(0, v + (braking + ROLL) * dt);   // brake and rolling resistance pull towards 0
    v = Math.max(-REVERSE_MAX, v);
    if (v >= 0) {
      v = 0;
      if (!(sim.stick && sim.gear === REVERSE_GEAR)) { sim.reverse = false; sim.holdBrake = 0; }  // R stays engaged
    }
    sim.v = v;
    if (sim.gear !== NEUTRAL) sim.limiter = false;
    return sim.v;
  }

  if (sim.gear === NEUTRAL) {
    // Rolling in neutral: only drag, rolling resistance and brakes.
    if (sim.v > 0) sim.v = Math.max(0, sim.v - (DRAG * sim.v * sim.v + ROLL + brakeForce(brake)) * dt);
    return sim.v;
  }

  // Standstill + brake held: switch to reverse after a short hold (not with the H-pattern stick).
  if (!sim.stick && sim.v <= STOPPED && brake > 0.2) {
    sim.holdBrake += dt;
    if (sim.holdBrake >= REVERSE_HOLD) { sim.reverse = true; sim.gear = 1; sim.v = 0; return 0; }
  } else {
    sim.holdBrake = 0;
  }

  const top = GEAR_TOP[sim.gear - 1];
  const rpm = sim.v / top;
  sim.freeRpm = Math.max(IDLE_RPM, Math.min(1, rpm));            // so a shift into N starts from here
  // The drive cuts at rpm 1; the flag has a small band so it does not flicker between cut steps.
  sim.limiter = gas > 0.05 && rpm >= 0.99;
  let acc = 0;
  if (sim.shiftLeft === 0 && rpm < 1) acc += gas * torque(rpm) * DRIVE / top;
  if (sim.v > 0) {
    acc -= DRAG * sim.v * sim.v + ROLL;
    if (gas < 0.05) acc -= ENGINE_BRAKE * Math.min(rpm, 1);
    acc -= brakeForce(brake);
  }
  sim.v = Math.min(Math.max(0, sim.v + acc * dt), top * 1.0);

  if (sim.auto && sim.shiftLeft === 0) {
    const r = sim.v / GEAR_TOP[sim.gear - 1];
    if (r > AUTO_UP_RPM && gas > 0.3 && sim.gear < GEAR_TOP.length) shift(sim, +1);
    else if (r < AUTO_DOWN_RPM && sim.gear > 1) shift(sim, -1);
  }
  return sim.v;
}
