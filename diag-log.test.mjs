// Run: node diag-log.test.mjs
import assert from 'node:assert/strict';
import { createDiagLog, KEY, BATT_EVERY_MS, RAW_KEEP, TILE_KEEP, BATT_KEEP, EVENT_KEEP } from './js/diag-log.js';
import { describe } from './protocol.js';

const store = (saved) => { const m = new Map(saved === undefined ? [] : [[KEY, typeof saved === 'string' ? saved : JSON.stringify(saved)]]);
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), m }; };
const clock = (t = 1000) => { const f = () => t; f.set = (v) => { t = v; }; return f; };
const frame = (batt = 150, tile = 0xff) => { const b = new Uint8Array(16); b[9] = 1; b[10] = batt; b[12] = tile; return describe(b); };
const mk = (saved) => { const storage = store(saved), now = clock(); return { storage, now, log: createDiagLog({ storage, now }) }; };

// Raw ring is capped, the total keeps counting.
{ const { log, now } = mk();
  for (let i = 0; i < RAW_KEEP + 5; i++) { now.set(1000 + i); log.ingest(frame()); }
  assert.equal(log.data.raw.length, RAW_KEEP); assert.equal(log.data.total, RAW_KEEP + 5);
  assert.equal(log.data.raw.at(-1).t, RAW_KEEP + 4); }

// A short frame is ignored.
{ const { log } = mk();
  assert.equal(log.ingest({ raw: new Uint8Array(5) }), false); assert.equal(log.data.total, 0); }

// Tiles are logged on change only; 0xff reads as "none".
{ const { log } = mk();
  log.ingest(frame(150, 0xff)); log.ingest(frame(150, 0xff)); log.ingest(frame(150, 0x01)); log.ingest(frame(150, 0x01)); log.ingest(frame(150, 0xff));
  assert.deepEqual(log.data.tileLog.map((e) => [e.code, e.name]), [['0xff', 'none'], ['0x01', describe(frame(150, 0x01).raw).tileName], ['0xff', 'none']]);
  assert.equal(log.data.tilesSeen['0xff'].count, 2); assert.equal(log.data.tilesSeen['0x01'].count, 1); }
{ const { log } = mk();
  for (let i = 0; i < TILE_KEEP + 5; i++) log.ingest(frame(150, i % 2 ? 0x01 : 0x02));
  assert.equal(log.data.tileLog.length, TILE_KEEP); }

// Battery samples every BATT_EVERY_MS, capped.
{ const { log, now } = mk();
  log.ingest(frame(100)); now.set(1000 + BATT_EVERY_MS - 1); log.ingest(frame(101));
  assert.equal(log.data.battLog.length, 1);
  now.set(1000 + BATT_EVERY_MS); log.ingest(frame(102));
  assert.deepEqual(log.data.battLog.map((e) => e.raw), [100, 102]);
  for (let i = 0; i < BATT_KEEP + 5; i++) { now.set(1e6 + i * BATT_EVERY_MS); log.ingest(frame(90)); }
  assert.equal(log.data.battLog.length, BATT_KEEP); }

// Summary.
{ const { log, now } = mk();
  assert.equal(log.summary(), null);
  for (const [i, v] of [160, 140, 150].entries()) { now.set(1000 + i * BATT_EVERY_MS); log.ingest(frame(v)); }
  const s = log.summary();
  assert.deepEqual([s.samples, s.first, s.last, s.min, s.max], [3, 160, 150, 140, 160]); assert.equal(s.lastPct, describe(frame(150).raw).batteryPct); }

// Events carry the newest tile and battery, extra fields, and are capped.
{ const { log, now, storage } = mk();
  assert.deepEqual([log.record('hb', 'drive').tile, log.record('hb', 'drive').battRaw], [null, null]);
  now.set(2500); log.ingest(frame(133, 0x03));
  const ev = log.record('hb', 'stopped after', { ms: 12, cmd: { thr: 5 } });
  assert.deepEqual([ev.t, ev.test, ev.label, ev.ms, ev.tile, ev.battRaw, ev.cmd.thr], [1500, 'hb', 'stopped after', 12, '0x03', 133, 5]);
  assert.equal(JSON.parse(storage.m.get(KEY)).events.length, 3);   // record saves at once
  for (let i = 0; i < EVENT_KEEP + 5; i++) log.record('x', 'y');
  assert.equal(log.data.events.length, EVENT_KEEP); }

// Notes save at once; ingest waits for flush.
{ const { log, storage } = mk();
  log.note('tile', 'saw 0x0a'); assert.equal(JSON.parse(storage.m.get(KEY)).notes.tile, 'saw 0x0a');
  log.ingest(frame()); assert.equal(JSON.parse(storage.m.get(KEY)).total, 0);
  log.flush(); assert.equal(JSON.parse(storage.m.get(KEY)).total, 1);
  storage.m.delete(KEY); log.flush(); assert.equal(storage.m.has(KEY), false); }   // not dirty: no write

// Report shape.
{ const { log, now } = mk();
  log.note('a', 'b'); log.used('0x80', '0x05'); log.used('0x80', '0x05'); log.setDevice('Car'); log.ingest(frame(120, 0x01)); log.record('t', 'l');
  now.set(5000);
  const r = log.report({ userAgent: 'UA', lastFrame: 'aa bb' });
  assert.deepEqual(Object.keys(r), ['generated', 'userAgent', 'device', 'sessionStartedAt', 'sessionMs', 'notificationsReceived', 'notes', 'events',
    'tilesSeen', 'tileLog', 'battery', 'lastRawNotifications', 'commandsUsed']);
  assert.equal(r.generated, new Date(5000).toISOString()); assert.equal(r.sessionMs, 4000); assert.equal(r.notificationsReceived, 1);
  assert.deepEqual(r.notes, { a: 'b' }); assert.equal(r.events.length, 1); assert.equal(r.device, 'Car');
  assert.equal(r.battery.summary.samples, 1); assert.equal(r.battery.log.length, 1); assert.ok(r.battery.scaleGuess);
  assert.deepEqual(r.commandsUsed, { assist: ['0x80'], flags: ['0x05'], lastFrame: 'aa bb' }); }

// Saved data loads back; corrupt or partial data does not throw.
{ const a = mk(); a.log.note('k', 'v'); a.log.ingest(frame(110, 0x01)); a.log.flush();
  const b = createDiagLog({ storage: a.storage, now: a.now });
  assert.equal(b.data.notes.k, 'v'); assert.equal(b.data.total, 1); assert.equal(b.data.tileLog.length, 1); }
for (const bad of ['{not json', 'null', '[]', '42', '{"events":5,"tileLog":"x","battLog":null,"raw":{},"notes":[],"tilesSeen":7,"used":{"assist":1},"total":"n","t0":"x"}']) {
  const { log } = mk(bad);
  const d = log.data;
  assert.ok(Array.isArray(d.events) && Array.isArray(d.tileLog) && Array.isArray(d.battLog) && Array.isArray(d.raw), bad);
  assert.deepEqual([d.notes, d.tilesSeen, d.used, d.total], [{}, {}, { assist: {}, flags: {} }, 0], bad);
  log.ingest(frame()); log.record('a', 'b'); log.summary(); log.report(); }
{ const log = createDiagLog({ storage: { getItem() { throw new Error('x'); }, setItem() {} }, now: clock() });
  assert.equal(log.data.total, 0); }

// Storage that throws on write never throws out.
{ const log = createDiagLog({ storage: { getItem: () => null, setItem() { throw new Error('full'); } }, now: clock() });
  log.ingest(frame()); log.note('a', 'b'); log.record('t', 'l'); log.flush(); log.save(); log.clear();
  assert.equal(log.data.total, 0); }

// Clear empties everything except the device, and the tile starts over.
{ const { log, storage } = mk();
  log.setDevice('Car'); log.note('a', 'b'); log.ingest(frame(100, 0x01)); log.record('t', 'l'); log.used('0x80', '0x05');
  log.clear();
  const d = log.data;
  assert.deepEqual([d.device, d.total, d.events.length, d.tileLog.length, d.battLog.length, d.raw.length, d.notes, d.tilesSeen], ['Car', 0, 0, 0, 0, 0, {}, {}]);
  assert.equal(JSON.parse(storage.m.get(KEY)).total, 0);
  log.ingest(frame(100, 0x01)); assert.equal(log.data.tileLog.length, 1);   // logged again
  assert.equal(log.record('t', 'l').battRaw, 100); }

console.log('diag-log tests passed');
