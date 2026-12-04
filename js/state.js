// Shared singletons: the live control state, the simulation, the sound engine and the car link.
// Every module imports these instead of passing them around.
import { LIGHT_HEAD, LIGHT_BRAKE, LIGHT_BLINK, TRACK_RAIL, TRACK_FREE, buildCommand } from '../protocol.js';
import { createSim } from '../sim.js';
import { EngineSound } from '../engine-sound.js';
import { cfg } from './settings.js';
import { Ble } from './ble.js';

export const $ = (id) => document.getElementById(id);

// throttle = the pedal (thumb position). In realistic mode the car gets the simulated speed (simOut) instead.
// Gas lock: after the link drops, a thumb may still be on the gas. Once the car is back it must not
// jump away, so the output stays 0 until an input writes throttle <= 0 (a lift). Every input path
// writes state.throttle, so the setter below sees them all; the hard stop zeroes it without clearing the lock.
let throttle = 0;
export const state = { steer: 0, engineOn: true, simOut: 0, gasLock: false,
                       engineStartAt: -1e9,     // for the rev flare when the engine starts
                       get throttle() { return throttle; },
                       set throttle(v) { throttle = v; if (v <= 0) this.gasLock = false; } };
export const sim = createSim();
export const engine = new EngineSound();

function flags() {
  let f = cfg.track ? TRACK_RAIL : TRACK_FREE;
  if (!state.engineOn) return f;      // engine off: all lights off
  if (cfg.lights) f |= LIGHT_HEAD;
  if (cfg.blink) f |= LIGHT_HEAD | LIGHT_BLINK;
  // Brake light: arcade = no gas; realistic = braking or standing still.
  const braking = cfg.mode === 'real' ? pedal() < -0.05 || Math.abs(state.simOut) < 0.01 : pedal() <= 0;
  if (braking) f |= LIGHT_BRAKE;
  return f;
}
// What the pedal counts for: 0 while the gas lock holds.
export const pedal = () => (state.gasLock ? 0 : state.throttle);
// Engine off: arcade stops at once; realistic rolls out (see main loop).
export const outThrottle = () => (cfg.mode === 'real' ? state.simOut : state.engineOn ? pedal() : 0);
const currentPacket = () => buildCommand(state.steer, outThrottle(), flags(), cfg.assist);

export const ble = new Ble({ getPacket: currentPacket });
