// Carrera HYBRID BLE protocol (community reverse-engineered, see README for sources).
// Pure functions, no browser APIs, so Node can test them.

export const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // app -> car (write)
export const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // car -> app (notify)
export const DEVICE_NAME_PREFIX = 'HYBRID';

// The car expects a continuous command stream; the official app sends every ~45 ms.
export const SEND_INTERVAL_MS = 45;

// Byte 14 flags
export const LIGHT_BRAKE = 0x01;
export const LIGHT_HEAD = 0x02;
export const LIGHT_BLINK = 0x04;
export const TRACK_RAIL = 0x20;  // read the plastic track codes, car keeps itself in lane
export const TRACK_FREE = 0x80;  // no track (free driving / printed patterns)

// Byte 10: driving assist. Measured on a real car (2026-12): 0x22 keeps the car in its lane even when
// fast; 0x42 and 0x52 assist less; 0x62 and 0x60 (what the official app sent in the capture) barely do anything.
export const DEFAULT_ASSIST = 0x22;
export const ASSIST_LEVELS = [
  { label: 'High', value: 0x22 },
  { label: 'Medium', value: 0x42 },
  { label: 'Low', value: 0x52 },
  { label: 'Off', value: 0x62 },
  { label: 'Official app (about off)', value: 0x60 },
];

// Throttle byte = 0xDF + delta (mod 256). Forward range is wide; reverse beyond
// about -95 wraps into the forward range, and only -64 is confirmed safe on a real car.
const LIMITS = { reverseDelta: -64, maxDelta: 127, steerMax: 127 };
// Reverse limit in normalized units (1 = full forward). The simulation must stay within it.
export const REVERSE_CAP = -LIMITS.reverseDelta / LIMITS.maxDelta;

export function crc8(bytes) {
  let crc = 0xff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x31) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Raw 20-byte frame from byte values. throttleDelta: byte 6 = 0xDF + delta. steer7 / steer9: signed
// -127..127 for bytes 7 and 9 (the app sends the same value in both; diag.html tests whether they differ).
// assist: byte 10. flags: byte 14. Reverse stays clamped at -64 here too: deeper wraps to full forward.
function rawCommand({ throttleDelta = 0, steer7 = 0, steer9 = steer7, assist = DEFAULT_ASSIST, flags = TRACK_RAIL | LIGHT_HEAD } = {}) {
  const t = (0xdf + clamp(Math.round(throttleDelta), LIMITS.reverseDelta, LIMITS.maxDelta)) & 0xff;
  const s7 = clamp(Math.round(steer7), -LIMITS.steerMax, LIMITS.steerMax) & 0xff;
  const s9 = clamp(Math.round(steer9), -LIMITS.steerMax, LIMITS.steerMax) & 0xff;
  const body = [0xaf, 0, 0, 0, 0, 0, t, s7, 0x80, s9, assist & 0xff, 0x00, 0x01, 0x00, flags & 0xff, 0x04, 0, 0, 0];
  body.push(crc8(body));
  return new Uint8Array(body);
}

// The quantized throttle that goes into byte 6 (as a delta). Equal steps mean equal bytes, so the
// app can send a new frame exactly when the step changes.
export const stepOf = (throttle) => clamp(Math.round(throttle * LIMITS.maxDelta), LIMITS.reverseDelta, LIMITS.maxDelta);

// steer, throttle: -1..1. head, blink, brake, track: booleans; the flag bits stay in here.
// Blink uses the head light bit too (the car blinks the head lights).
export function drive({ steer = 0, throttle = 0, track = true, head = true, blink = false, brake = false, assist = DEFAULT_ASSIST } = {}) {
  const step = stepOf(throttle);
  const steerByte = Math.round(steer * LIMITS.steerMax);
  const flags = (track ? TRACK_RAIL : TRACK_FREE) | (head || blink ? LIGHT_HEAD : 0) | (blink ? LIGHT_BLINK : 0) | (brake ? LIGHT_BRAKE : 0);
  return { bytes: rawCommand({ throttleDelta: step, steer7: steerByte, steer9: steerByte, assist, flags }), step };
}

// Diagnostics path (diag.html). The app never uses this.
export const raw = { command: rawCommand, LIMITS, BATTERY: { empty: 138, full: 155 } }; // battery scale: estimate; sources disagree (111..138)

export const batteryPctOf = (rawByte) =>
  clamp(Math.round(((rawByte - raw.BATTERY.empty) / (raw.BATTERY.full - raw.BATTERY.empty)) * 100), 0, 100);

export const TILE_NAMES = {
  0x01: 'Start/finish', 0x02: 'Straight', 0x03: 'Left curve', 0x04: 'Right curve',
  0x05: 'Hairpin left', 0x06: 'Hairpin right', 0x07: 'Pit lane / long straight',
  0x08: 'Big curve left', 0x09: 'Big curve right', 0x0a: 'Narrow',
  0x0b: 'Small curve left', 0x0c: 'Small curve right',
};
// One text for every tile code, known or not.
export const tileName = (code) => TILE_NAMES[code] ?? `tile 0x${code.toString(16)}`;

// Notification decode. Only the fields with community confidence are named.
export function describe(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const tile = b[12] === 0xff ? null : b[12];
  return {
    batteryRaw: b[10],
    batteryPct: batteryPctOf(b[10]),
    counter: b[9],                 // increments with every notification (byte 11 stays constant)
    tile,
    tileName: tile === null ? null : tileName(tile),
    speedFeedback: b[14], // unverified (0xDF = neutral, per one source)
    finishFlag: (b[15] & 0x08) !== 0,
    raw: b,
  };
}

export const hex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join(' ');
