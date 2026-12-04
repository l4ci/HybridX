// Run: node test.mjs
import assert from 'node:assert/strict';
import { crc8, buildCommand, parseTelemetry, LIGHT_HEAD, TRACK_FREE } from './protocol.js';

// Idle packet captured from the official app, with its recorded checksum 0x33.
const idle = [0xaf, 0, 0, 0, 0, 0, 0xdf, 0, 0x80, 0, 0x60, 0, 1, 0, 0x82, 4, 0, 0, 0];
assert.equal(crc8(idle), 0x33);
// Light-state captures: byte 14 = 0x80 / 0x83 with recorded CRCs 0xA4 / 0xE0.
assert.equal(crc8(idle.map((v, i) => (i === 14 ? 0x80 : v))), 0xa4);
assert.equal(crc8(idle.map((v, i) => (i === 14 ? 0x83 : v))), 0xe0);

// Our builder reproduces the captured idle frame byte for byte.
assert.deepEqual(Array.from(buildCommand(0, 0, TRACK_FREE | LIGHT_HEAD)), [...idle, 0x33]);

// Throttle/steer encoding.
const full = buildCommand(1, 1);
assert.equal(full[6], (0xdf + 127) & 0xff);
assert.equal(full[7], 127);
assert.equal(full[9], 127);
assert.equal(buildCommand(-1, 0)[7], 0x81);
// Reverse is clamped to the confirmed-safe -64 (0x9F), never the forward-wrapping 0x60.
assert.equal(buildCommand(0, -1)[6], 0x9f);

const t = parseTelemetry(new Uint8Array(20).fill(0).map((_, i) => ({ 10: 155, 12: 0x03 }[i] ?? 0)));
assert.equal(t.batteryPct, 100);
assert.equal(t.tile, 0x03);

// Driving assist lands in byte 10 and the CRC still covers it.
const hi = buildCommand(0, 0, TRACK_FREE | LIGHT_HEAD, 0x22);
assert.equal(hi[10], 0x22);
assert.equal(hi[19], crc8(Array.from(hi.slice(0, 19))));

console.log('all protocol tests passed');
