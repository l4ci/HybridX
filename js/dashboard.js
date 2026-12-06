// What the dashboard shows, as numbers. Pure: no DOM, no audio, the clock is injected.
// gauge(): needle and rpm ring are smoothed over TIME (not per tick), so irregular timers do not make
// them jump. The number has hysteresis: thumb jitter of a pixel or two must not make the digits flicker.
// sound(): the engine sound, with a short rev flare that settles to idle after the engine starts.
const NEEDLE_TAU = 0.15, RPM_TAU = 0.08, DIGIT_STEP = 3, FLARE_MS = 900;

export function createDashboard({ now }) {
  let speed = 0, rpm = 0, digits = 0, hot = false;
  let engineStartAt = -1e9;

  return {
    engineStarted() { engineStartAt = now(); },
    // f: a drive frame, dt: seconds since the last call, max: the gauge's top value in the shown unit,
    // real: realistic mode (the rpm ring is shown, else it keeps its last value).
    // Returns { needle: 0..1, digits, rpm: 0..1, hot }.
    gauge(f, dt, { max, real }) {
      const k = (tau) => 1 - Math.exp(-dt / tau);
      const frac = Math.min(1, Math.abs(f.out));
      speed += (frac - speed) * k(NEEDLE_TAU);
      const target = Math.round(speed * max);
      if (frac === 0 && target === 0) digits = 0;
      else if (Math.abs(target - digits) >= DIGIT_STEP) digits = target;
      if (real) {
        rpm += ((f.engineOn ? Math.min(1, f.rpm) : 0) - rpm) * k(RPM_TAU);
        // red above 90%, back to green below 85%: no blinking at the edge
        hot = f.limiter || rpm > (hot ? 0.85 : 0.9);
      }
      return { needle: speed, digits, rpm, hot };
    },
    // Returns { rpm, load } for the engine sound.
    sound(f) {
      const flare = Math.max(0, 1 - (now() - engineStartAt) / FLARE_MS);
      return { rpm: Math.max(f.rpm, 0.12 + 0.4 * flare), load: Math.max(f.load, 0.5 * flare) };
    },
  };
}
