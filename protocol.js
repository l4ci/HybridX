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

// Byte 10: driving assist. 0x60 is what the official app sent in the capture; the four levels
// come from a second community source and their effect on the car is not yet measured.
export const ASSIST_LEVELS = [
  { label: 'Default', value: 0x60 },
  { label: 'High', value: 0x22 },
  { label: 'Medium', value: 0x42 },
  { label: 'Low', value: 0x52 },
  { label: 'Off', value: 0x62 },
];

// Throttle byte = 0xDF + delta (mod 256). Forward range is wide; reverse beyond
// about -95 wraps into the forward range, and only -64 is confirmed safe on a real car.
const MAX_REVERSE_DELTA = -64;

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
export function buildRawCommand({ throttleDelta = 0, steer7 = 0, steer9 = steer7, assist = 0x60, flags = TRACK_RAIL | LIGHT_HEAD } = {}) {
  const t = (0xdf + clamp(Math.round(throttleDelta), MAX_REVERSE_DELTA, 127)) & 0xff;
  const s7 = clamp(Math.round(steer7), -127, 127) & 0xff;
  const s9 = clamp(Math.round(steer9), -127, 127) & 0xff;
  const body = [0xaf, 0, 0, 0, 0, 0, t, s7, 0x80, s9, assist & 0xff, 0x00, 0x01, 0x00, flags & 0xff, 0x04, 0, 0, 0];
  body.push(crc8(body));
  return new Uint8Array(body);
}

// steer, throttle: -1..1. flags: byte-14 bit mask. assist: byte 10.
export function buildCommand(steer, throttle, flags = TRACK_RAIL | LIGHT_HEAD, assist = 0x60) {
  const steerDelta = Math.round(steer * 127);
  return buildRawCommand({ throttleDelta: Math.round(throttle * 127), steer7: steerDelta, steer9: steerDelta, assist, flags });
}

// Notification decode. Only the fields with community confidence are named.
const BATTERY_EMPTY = 138, BATTERY_FULL = 155; // estimate; sources disagree (111..138)
export function parseTelemetry(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return {
    batteryRaw: b[10],
    batteryPct: clamp(Math.round(((b[10] - BATTERY_EMPTY) / (BATTERY_FULL - BATTERY_EMPTY)) * 100), 0, 100),
    counter: b[11],
    tile: b[12] === 0xff ? null : b[12],
    speedFeedback: b[14], // unverified (0xDF = neutral, per one source)
    finishFlag: (b[15] & 0x08) !== 0,
  };
}

export const TILE_NAMES = {
  0x01: 'Start/finish', 0x02: 'Straight', 0x03: 'Left curve', 0x04: 'Right curve',
  0x05: 'Hairpin left', 0x06: 'Hairpin right', 0x07: 'Pit lane / long straight',
  0x08: 'Big curve left', 0x09: 'Big curve right', 0x0a: 'Narrow / start-finish',
  0x0b: 'Small curve left', 0x0c: 'Small curve right',
};

export const hex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join(' ');
