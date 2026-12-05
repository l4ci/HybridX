// Run: node session.test.mjs
// The car session against a fake car and a fake clock: no Bluetooth, no waiting.
import assert from 'node:assert/strict';
import { createCarSession } from './js/car-session.js';
import { bindCarUi } from './js/car-ui.js';
import { fakeCar, fakeClock } from './tests/fake-car.js';

// A session with a car; `value` is what getPacket() returns next, `log` collects every event.
function mk(carOpts = {}) {
  const clock = fakeClock(), car = fakeCar({ clock, ...carOpts });
  const box = { value: 0, calls: 0 };
  const session = createCarSession({ transport: car.transport, clock, getPacket: () => { box.calls++; return new Uint8Array([box.value]); } });
  const log = [];
  for (const e of ['state', 'telemetry', 'raw', 'lost', 'restored', 'closed', 'error', 'writeFailed', 'rate']) session.on(e, (x) => log.push([e, x]));
  const count = (e) => log.filter(([n]) => n === e).length;
  return { clock, car, session, box, log, count };
}
const frame = (batt = 150, tile = 3) => { const b = new Uint8Array(20); b[10] = batt; b[12] = tile; return b; };

// Retries at 0.5, 1, 2, 4, 4 s on the same link, no chooser.
{ const { clock, car, session } = mk();
  await session.connect(); assert.equal(session.state, 'connected');
  car.failNextConnects(4); car.dropLink();
  assert.equal(session.state, 'reconnecting');
  for (const [ms, expected] of [[499, 1], [1, 2], [999, 2], [1, 3], [1999, 3], [1, 4], [3999, 4], [1, 5], [3999, 5]]) {
    await clock.advance(ms); assert.equal(car.stats().opens, expected, `opens ${expected} at +${ms}`);
  }
  assert.equal(session.state, 'reconnecting');
  await clock.advance(1);                                           // the fifth attempt, 4 s after the fourth, works
  assert.equal(session.state, 'connected');
  assert.equal(car.stats().opens, 6); assert.equal(car.stats().requests, 1); }

// Status events carry the attempt number; lost fires once, restored once, after the connected state.
{ const { clock, car, session, log } = mk();
  await session.connect(); log.length = 0;
  car.failNextConnects(2); car.dropLink(); await clock.advance(3500);
  assert.deepEqual(log.filter(([e]) => e === 'state').map(([, x]) => `${x.state}:${x.attempt}`), ['reconnecting:1', 'reconnecting:2', 'reconnecting:3', 'connected:0']);
  assert.deepEqual(log.filter(([e]) => e !== 'state' && e !== 'rate').map(([e]) => e), ['lost', 'restored']);
  assert.ok(log.findIndex(([e]) => e === 'lost') < log.findIndex(([e]) => e === 'state'), 'lost comes before the first state event'); }

// Cancel during a running attempt stops everything.
{ const { clock, car, session, count } = mk();
  await session.connect(); car.openMs = 300; car.dropLink();
  await clock.advance(600);                                          // attempt 1 started at 500 and is still opening
  assert.equal(car.stats().opens, 2);
  await session.disconnect();
  assert.equal(session.state, 'idle'); assert.equal(count('closed'), 1);
  await clock.advance(20000);
  assert.equal(car.stats().opens, 2, 'no further attempt'); assert.equal(session.state, 'idle'); assert.equal(clock.timers(), 0, 'no timer left'); }

// Cancel between two attempts.
{ const { clock, car, session } = mk();
  await session.connect(); car.failNextConnects(99); car.dropLink(); await clock.advance(600);
  await session.disconnect(); await clock.advance(20000);
  assert.equal(car.stats().opens, 2); assert.equal(session.state, 'idle'); }

// The link closes in the middle of open(): the attempt fails and is retried; at the first connect it is an error.
{ const { clock, car, session, count } = mk();
  await session.connect(); car.dropLink(); car.closeDuringNextOpen();
  await clock.advance(500); assert.equal(session.state, 'reconnecting', 'that attempt failed');
  await clock.advance(1000); assert.equal(session.state, 'connected');
  const f = mk(); f.car.closeDuringNextOpen(); await f.session.connect();
  assert.equal(f.session.state, 'idle'); assert.equal(f.count('error'), 1); assert.equal(count('error'), 0); }

// Telemetry is not doubled: not after a reconnect and not after a second connect().
{ const { clock, car, session, count } = mk();
  await session.connect(); car.emit(frame()); assert.equal(count('telemetry'), 1);
  car.dropLink(); await clock.advance(500); assert.equal(session.state, 'connected');
  car.emit(frame(100, 5)); assert.equal(count('telemetry'), 2); assert.equal(count('raw'), 2);
  assert.equal(car.stats().dataFns, 1);
  await session.disconnect(); assert.equal(car.stats().dataFns, 0, 'detached when the link is gone');
  await session.connect(); car.emit(frame()); assert.equal(count('telemetry'), 3); assert.equal(car.stats().dataFns, 1); }

// Telemetry is parsed, raw is a copy of the bytes.
{ const { car, session, log } = mk();
  await session.connect(); car.emit(frame(150, 3));
  const t = log.find(([e]) => e === 'telemetry')[1];
  assert.equal(t.tile, 3); assert.equal(t.batteryRaw, 150);
  assert.equal(log.find(([e]) => e === 'raw')[1][10], 150); }

// The heartbeat: one packet every 45 ms while connected, nothing before.
{ const { clock, car, session } = mk();
  await session.connect(); await clock.advance(44); assert.equal(car.writes.length, 0);
  await clock.advance(1); assert.equal(car.writes.length, 1);
  await clock.advance(450); assert.equal(car.writes.length, 11);
  await session.disconnect(); const n = car.writes.length;
  await clock.advance(1000); assert.equal(car.writes.length, n, 'no heartbeat after the link is gone'); }

// Input pumps go out at once, at most one write in flight, 25 ms apart, newest value wins and an old one is never replayed.
{ const { clock, car, session, box } = mk({});
  await session.connect(); car.writeMs = 10;
  await clock.advance(1020);                                         // the last heartbeat was at 990: the gap is over
  const base = car.writes.length;
  box.value = 1; session.pump(); await clock.advance(0);
  assert.equal(car.writes.length, base + 1, 'sent at once');
  box.value = 2; session.pump(); box.value = 3; session.pump(); box.value = 4; session.pump();   // all during the write and the gap
  assert.equal(car.writes.length, base + 1);
  await clock.advance(24); assert.equal(car.writes.length, base + 1, 'still inside the 25 ms gap');
  await clock.advance(1);
  assert.equal(car.writes.length, base + 2); assert.equal(car.writes.at(-1)[0], 4, 'the newest value, 2 and 3 are dropped');
  await clock.advance(200);
  assert.ok(car.writes.slice(base).every((w) => w[0] === 1 || w[0] === 4), 'nothing but 1 and 4 went out');
  assert.equal(car.stats().maxInFlight, 1); }

// pump() before the link is up does nothing; getPacket is only asked when a write really starts.
{ const { car, session, box } = mk();
  session.pump(); assert.equal(box.calls, 0);
  await session.connect(); session.pump(); await Promise.resolve();
  assert.equal(car.writes.length, 1); assert.equal(box.calls, 1); }

// pause() sends nothing at all, not even the heartbeat; resume() sends at once.
{ const { clock, car, session } = mk();
  await session.connect(); await clock.advance(100);
  session.pause(); assert.equal(session.paused, true);
  const n = car.writes.length;
  session.pump(); await clock.advance(1000);
  assert.equal(car.writes.length, n, 'silent while paused');
  session.resume(); await clock.advance(0);
  assert.equal(car.writes.length, n + 1); assert.equal(session.paused, false);
  await clock.advance(45); assert.equal(car.writes.length, n + 2, 'heartbeat is back'); }

// A write error is reported and does not stop the pump.
{ const { clock, car, session, count } = mk();
  await session.connect(); car.failNextWrites(1);
  await clock.advance(45); assert.equal(count('writeFailed'), 1); assert.equal(car.writes.length, 0);
  await clock.advance(45); assert.equal(count('writeFailed'), 1); assert.equal(car.writes.length, 1); }

// Closing the chooser is not an error; a real failure is, with its message.
{ const { car, session, count, log } = mk();
  car.cancelNextChooser(); await session.connect();
  assert.equal(session.state, 'idle'); assert.equal(count('error'), 0);
  car.failNextConnects(1); await session.connect();
  assert.equal(session.state, 'idle'); assert.deepEqual(log.filter(([e]) => e === 'error'), [['error', 'Connect failed: fake connect failure']]);
  await session.connect(); assert.equal(session.state, 'connected', 'can try again'); }

// Disconnect while connected: one last packet, then the link closes and the session announces it.
{ const { car, session, count, box } = mk();
  await session.connect(); box.value = 7;
  await session.disconnect();
  assert.equal(car.writes.at(-1)[0], 7); assert.equal(session.state, 'idle'); assert.equal(count('closed'), 1); assert.equal(count('lost'), 0); }

// The rate event: counts per second while connected.
{ const { clock, car, session, log } = mk();
  await session.connect(); car.emit(frame()); car.emit(frame());
  await clock.advance(1000);
  const [, r] = log.find(([e]) => e === 'rate'); assert.equal(r.recv, 2); assert.ok(r.sent >= 20 && r.sent <= 23, `sent ${r.sent}`); }

// ---- bindCarUi ----
const fakeEls = () => {
  const span = { textContent: 'Connect' };
  const el = () => ({ textContent: '', classList: { names: new Set(), toggle(n, on) { on ? this.names.add(n) : this.names.delete(n); } } });
  return { connect: { querySelector: () => span, onclick: null, disabled: false }, status: el(), notice: el(), rate: el(), span };
};

// Order: lost reaches the page before the first stop and before the label and status change.
{ const { clock, car, session } = mk(), els = fakeEls(), seen = [];
  bindCarUi({ session, els, onLinkEvent: (e) => seen.push([e, els.span.textContent, els.status.textContent]) });
  await session.connect();
  assert.equal(els.span.textContent, 'Disconnect'); assert.equal(els.status.textContent, 'HYBRID-FAKE');
  car.dropLink();
  assert.deepEqual(seen, [['lost', 'Disconnect', 'HYBRID-FAKE']], 'the page hears it first, nothing has changed yet');
  assert.equal(els.span.textContent, 'Cancel'); assert.equal(els.status.textContent, 'reconnecting… (attempt 1)');
  assert.ok(els.status.classList.names.has('reconnecting'));
  await clock.advance(500);
  assert.equal(els.span.textContent, 'Disconnect'); assert.ok(!els.status.classList.names.has('reconnecting'));
  assert.deepEqual(seen.map((s) => s[0]), ['lost', 'restored']); }

// The button: connect, user disconnect (page hears 'user' before the last packet), cancel while reconnecting.
{ const { clock, car, session } = mk(), els = fakeEls(), seen = [];
  bindCarUi({ session, els, onLinkEvent: (e) => seen.push([e, car.writes.length]) });
  await els.connect.onclick();
  assert.equal(session.state, 'connected'); await clock.advance(100);
  const n = car.writes.length;
  await els.connect.onclick();
  assert.deepEqual(seen, [['user', n], ['closed', n + 1]]);
  assert.equal(els.span.textContent, 'Connect'); assert.equal(els.status.textContent, 'disconnected'); assert.equal(els.rate.textContent, 'not connected');
  await els.connect.onclick(); car.failNextConnects(99); car.dropLink(); await clock.advance(600);
  assert.equal(els.span.textContent, 'Cancel'); await els.connect.onclick();
  assert.equal(els.status.textContent, 'disconnected'); assert.equal(els.span.textContent, 'Connect'); assert.equal(session.state, 'idle'); }

// Notices: errors show, the next connect clears them, a closed chooser shows nothing. Rate text uses the unit.
{ const { clock, car, session } = mk(), els = fakeEls();
  bindCarUi({ session, els, rateUnit: '/s' });
  car.failNextConnects(1); await els.connect.onclick();
  assert.equal(els.notice.textContent, 'Connect failed: fake connect failure'); assert.ok(els.notice.classList.names.has('show'));
  assert.equal(els.status.textContent, 'not connected');
  car.cancelNextChooser(); await els.connect.onclick(); assert.equal(els.notice.textContent, '');
  await els.connect.onclick(); car.emit(frame()); await clock.advance(1000);
  assert.match(els.rate.textContent, /^\d+↑ 1↓ \/s$/); }

// A browser without Bluetooth: the button is off and the reason shows.
{ const { session, car } = mk(), els = fakeEls();
  car.transport.available = async () => ({ ok: false, reason: 'No Web Bluetooth here.' });
  bindCarUi({ session, els }); await Promise.resolve(); await Promise.resolve();
  assert.equal(els.connect.disabled, true); assert.equal(els.notice.textContent, 'No Web Bluetooth here.'); assert.equal(els.status.textContent, 'Bluetooth not available'); }

console.log('session tests passed');
