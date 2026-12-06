// Run: node steer-model.test.mjs
import assert from 'node:assert/strict';
import { clamp1, steerFromOffset, offsetFromSteer, angleFromSteer, steerFromAngle, turnWheel, wheelReturnStep,
         STEER_DEAD, STEER_REACH, WHEEL_DEAD_DEG, WHEEL_TURN_DEG, WHEEL_RETURN_DEG_PER_S } from './js/steer-model.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

assert.deepEqual([clamp1(2), clamp1(-2), clamp1(0.3)], [1, -1, 0.3]);

// Slider: dead zone, reach, sign.
assert.equal(steerFromOffset(0), 0); assert.equal(steerFromOffset(STEER_DEAD), 0); assert.equal(steerFromOffset(-STEER_DEAD), 0);
near(steerFromOffset(STEER_REACH), 1); near(steerFromOffset(-STEER_REACH), -1); near(steerFromOffset(0.9), 1);
near(steerFromOffset((STEER_DEAD + STEER_REACH) / 2), 0.5); near(steerFromOffset(-(STEER_DEAD + STEER_REACH) / 2), -0.5);
// The inverse: offsetFromSteer undoes steerFromOffset outside the dead zone.
assert.equal(offsetFromSteer(0), 0); near(offsetFromSteer(1), STEER_REACH); near(offsetFromSteer(-1), -STEER_REACH);
for (const st of [-1, -0.6, -0.01, 0.2, 0.75, 1]) near(steerFromOffset(offsetFromSteer(st)), st);

// Wheel: dead zone, full lock, sign, inverse.
assert.equal(angleFromSteer(0), 0); near(angleFromSteer(1), WHEEL_TURN_DEG); near(angleFromSteer(-1), -WHEEL_TURN_DEG);
assert.equal(steerFromAngle(0), 0); assert.equal(steerFromAngle(WHEEL_DEAD_DEG), 0); assert.equal(steerFromAngle(-WHEEL_DEAD_DEG), 0);
near(steerFromAngle(WHEEL_TURN_DEG), 1); near(steerFromAngle(-WHEEL_TURN_DEG), -1);
near(steerFromAngle((WHEEL_DEAD_DEG + WHEEL_TURN_DEG) / 2), 0.5);
for (const st of [-1, -0.4, 0.3, 1]) near(steerFromAngle(angleFromSteer(st)), st);

// Turning: relative, shortest way round, limited to full lock.
near(turnWheel(0, 10, 25), 15); near(turnWheel(20, 25, 10), 5);
near(turnWheel(0, 170, -170), 20, 1e-9);            // across +-180: 20 degrees, not -340
near(turnWheel(0, -170, 170), -20, 1e-9);
assert.equal(turnWheel(80, 0, 60), WHEEL_TURN_DEG); assert.equal(turnWheel(-80, 0, -60), -WHEEL_TURN_DEG);

// Return to straight: steps of RETURN_DEG_PER_S * dt, lands on exactly 0, either side.
near(wheelReturnStep(60, 0.1), 60 - WHEEL_RETURN_DEG_PER_S * 0.1); near(wheelReturnStep(-60, 0.1), -60 + WHEEL_RETURN_DEG_PER_S * 0.1);
assert.equal(wheelReturnStep(20, 0.1), 0); assert.equal(wheelReturnStep(-20, 0.1), 0); assert.equal(wheelReturnStep(0, 0.1), 0);
{ let a = WHEEL_TURN_DEG, n = 0; while (a !== 0 && n++ < 100) a = wheelReturnStep(a, 0.02); assert.equal(a, 0); assert.ok(n <= Math.ceil(WHEEL_TURN_DEG / (WHEEL_RETURN_DEG_PER_S * 0.02)) + 1); }

console.log('steer-model tests passed');
