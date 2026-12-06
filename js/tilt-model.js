// The maths of tilt steering. Pure: no DOM, no globals, the clock is injected.
//
// Axis conventions (W3C Device Orientation spec, device frame: x right, y up, z out of the screen in
// natural portrait): accelerationIncludingGravity is what an accelerometer measures, which points UP
// (away from the earth). A phone lying face up reads z = +9.81. Android / Chrome follow the spec.
// iOS / WebKit report the SAME quantity with the opposite sign (face up: z = -9.81), so the caller
// passes `ios` and the vector is negated here. (tilt.js picks it with a feature test, not the user agent.)
//
// Screen frame: the screen angle is the angle the device is turned counter-clockwise from natural
// portrait: 0, 90 (top of the phone points left), 180, 270. Rotating the vector by that angle gives its
// x/y in screen coordinates. The wheel angle is then atan2(-sx, sy): positive = top edge tilted right =
// clockwise = steer right.
const TAU_S = 0.06;          // low-pass time constant
export const DEAD_DEG = 2;   // dead zone around the centre angle
const FLAT = 0.3;            // in-plane share of gravity below which the phone counts as flat: hold the last value
const RESAMPLE_MS = 500;     // a gap longer than this restarts the filter at the new angle

const RAD = Math.PI / 180;
export const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

// Wheel angle in degrees from an "up" vector in the device frame, or null when the phone is flat.
export function wheelAngle(gx, gy, gz, screenAngle) {
  const a = screenAngle * RAD, c = Math.cos(a), s = Math.sin(a);
  const sx = c * gx - s * gy, sy = s * gx + c * gy;
  const mag = Math.hypot(gx, gy, gz);
  if (mag < 1e-6 || Math.hypot(sx, sy) / mag < FLAT) return null;
  return Math.atan2(-sx, sy) / RAD;
}

export function createTiltModel({ now }) {
  let filt = null, lastSampleT = 0;     // smoothed wheel angle (deg) and when it was updated
  let lastMotionT = -Infinity;          // last devicemotion with data

  // 'flat': the value is held. 'ok': the filter took the angle.
  function sample(angle) {
    if (angle === null) return 'flat';
    const t = now();
    if (filt === null || t - lastSampleT > RESAMPLE_MS) filt = angle;
    else filt = wrap(filt + wrap(angle - filt) * (1 - Math.exp(-(t - lastSampleT) / 1000 / TAU_S)));
    lastSampleT = t;
    return 'ok';
  }

  return {
    // g: accelerationIncludingGravity. Returns 'ignored' (no data), 'flat' or 'ok'.
    motion(g, { screenAngle, ios }) {
      if (!g || g.x == null || g.y == null || g.z == null) return 'ignored';
      lastMotionT = now();
      const k = ios ? -1 : 1;
      return sample(wheelAngle(k * g.x, k * g.y, k * g.z, screenAngle));
    },
    // Fallback for browsers with deviceorientation but no usable devicemotion. The gravity (up) vector from
    // beta / gamma follows the spec on every platform, so no sign flip here. Ignored while motion events flow.
    orientation(beta, gamma, screenAngle) {
      if (now() - lastMotionT < RESAMPLE_MS || beta == null || gamma == null) return 'ignored';
      const b = beta * RAD, g = gamma * RAD;
      return sample(wheelAngle(-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g), screenAngle));
    },
    // Steering value -1..1 from the smoothed angle, centre and sensitivity.
    steer({ tiltDeg, tiltCentre }) {
      if (filt === null) return 0;
      const d = wrap(filt - tiltCentre), a = Math.abs(d), full = Math.max(tiltDeg, DEAD_DEG + 1);
      return a <= DEAD_DEG ? 0 : Math.sign(d) * Math.min(1, (a - DEAD_DEG) / (full - DEAD_DEG));
    },
    angle: () => filt,
  };
}
