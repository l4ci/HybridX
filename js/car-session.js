// The car session: connect, auto-reconnect and the send pump. No DOM, no navigator, no real timers.
// It talks to the car through two ports, so Node tests can run it with a fake car and a fake clock:
//   CarTransport { available() -> {ok, reason?}, request() -> Link }   (request() rejects with {cancelled:true} when the user closes the chooser)
//   Link { name, open(), write(bytes), onData(fn) -> off, onClosed(fn) -> off, close() }   (open() can be called again to reconnect)
//   Clock { now, setTimeout, clearTimeout, setInterval, clearInterval }
// Session events (on(name, fn) returns off):
//   state(info)     {state, name, attempt}: any of the three changed. state is 'idle' | 'connecting' | 'connected' | 'reconnecting'
//   telemetry(t)    a parsed notification (see describe in protocol.js)
//   raw(bytes)      the same notification as a Uint8Array, before parsing
//   lost()          the car dropped the link on its own; reconnecting starts. Fires before the state event: the app zeroes the controls
//   restored()      a reconnect worked (the state event 'connected' came first)
//   closed()        the link is gone for good (the user asked, or the car did while reconnecting was cancelled); the state is 'idle'
//   error(message)  connect failed for a reason the user should see
//   writeFailed(message), rate({sent, recv}) once a second while connected
// Auto-reconnect: if the link drops and the user did not ask for it, open() is retried on the SAME link
// (no chooser) after 0.5 s, 1 s, 2 s, then every 4 s, until it works or disconnect() is called.
import { SEND_INTERVAL_MS, describe } from '../protocol.js';

// MIN_GAP_MS caps the send rate so fast finger moves do not flood the car.
const MIN_GAP_MS = 25;
const RATE_MS = 1000;
const cancelled = () => Object.assign(new Error('cancelled'), { cancelled: true });

export const realClock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id),
};

// Wait before each retry, in ms; the last one repeats.
export const RETRY_MS = [500, 1000, 2000, 4000];

// getPacket(): the command bytes to send right now.
export function createCarSession({ transport, clock = realClock, getPacket, retry = RETRY_MS }) {
  const listeners = {};
  const on = (event, fn) => { (listeners[event] ??= new Set()).add(fn); return () => listeners[event].delete(fn); };
  const emit = (event, ...args) => { for (const fn of [...(listeners[event] ?? [])]) fn(...args); };

  let state = 'idle', name = null, attempt = 0;
  let link = null, offs = [];
  let epoch = 0;                        // bumped when a connect or attempt is abandoned: late results of the old one are dropped
  let userClosed = false, opening = false, closedWhileOpening = false;
  let writing = false, pending = false, paused = false, lastWrite = -Infinity;
  let heartbeat = null, rateTimer = null, gapTimer = null, retryTimer = null;
  let sent = 0, recv = 0;               // packet counts of the current rate window

  const emitState = () => emit('state', { state, name, attempt });
  const setState = (s) => { state = s; emitState(); };

  // Callbacks are attached once per link and detached when it is dropped, so a reconnect never doubles the telemetry.
  function attach(l) {
    link = l;
    offs = [l.onData(onData), l.onClosed(onClosed)];
  }
  const detach = () => { for (const off of offs) off?.(); offs = []; };

  function onData(bytes) {
    recv++;
    emit('raw', bytes);
    emit('telemetry', describe(bytes));
  }

  function onClosed() {
    if (opening) { closedWhileOpening = true; return; }      // the attempt in flight fails by itself
    if (state !== 'connected') return;                       // our own cleanup, or a failed attempt
    if (userClosed) return shutdown(false);
    startReconnect();
  }

  // Opens the link (first connect and every reconnect). Throws if it did not work or was abandoned meanwhile.
  async function open(my) {
    opening = true; closedWhileOpening = false;
    try { await link.open(); } finally { opening = false; }
    if (my !== epoch) throw cancelled();
    if (closedWhileOpening) throw new Error('link closed while connecting');
    attempt = 0; sent = recv = 0;
    heartbeat = clock.setInterval(pump, SEND_INTERVAL_MS);   // the car expects a steady stream
    rateTimer = clock.setInterval(() => { emit('rate', { sent, recv }); sent = recv = 0; }, RATE_MS);
    setState('connected');
  }

  async function connect() {
    if (state !== 'idle') return;
    userClosed = false;
    const my = ++epoch;
    name = null; attempt = 0;
    setState('connecting');
    try {
      const l = await transport.request();
      if (my !== epoch) return;                              // Disconnect was pressed while the chooser was open
      attach(l); name = l.name; emitState();
      await open(my);
    } catch (e) {
      if (my !== epoch) return;
      shutdown(true, false);
      // The user closing the chooser is not an error worth a red box.
      if (!e.cancelled) emit('error', `Connect failed: ${e.message}`);
    }
  }

  function startReconnect() {
    stopSending();
    state = 'reconnecting'; attempt = 1;
    emit('lost');                                            // before anything else reacts to the new state
    scheduleRetry();
  }

  function scheduleRetry() {
    emitState();
    const wait = retry[Math.min(attempt, retry.length) - 1];
    retryTimer = clock.setTimeout(retryNow, wait);
  }

  async function retryNow() {
    retryTimer = null;
    const my = epoch;
    try { await open(my); }
    catch {
      if (my !== epoch) return;                              // cancelled while the attempt was running
      attempt++;
      return scheduleRetry();
    }
    emit('restored');
  }

  // Link gone: back to idle. `close` also closes the link (not needed when the link told us itself).
  function shutdown(close, announce = true) {
    epoch++;
    clock.clearTimeout(retryTimer); retryTimer = null;
    stopSending(); detach();
    if (close) { try { link?.close(); } catch {} }
    link = null; name = null; attempt = 0;
    setState('idle');
    if (announce) emit('closed');
  }

  function stopSending() {
    clock.clearInterval(heartbeat); clock.clearInterval(rateTimer); clock.clearTimeout(gapTimer);
    heartbeat = rateTimer = gapTimer = null; pending = false;
  }

  // Sends one last packet (the caller has already zeroed the controls), then drops the link.
  // While reconnecting this is the "Cancel": it stops the retries.
  async function disconnect() {
    userClosed = true;
    if (state === 'reconnecting') return shutdown(true);
    if (state === 'connecting') return shutdown(true, false);
    if (state !== 'connected') return;
    try { await link.write(getPacket()); } catch {}
    link?.close();                                           // the link answers with onClosed
  }

  // Send nothing at all until resume(): no heartbeat, no input-driven pumps. A write already in
  // flight may finish. Used by diag.html to test what the car does when commands stop.
  function pause() { paused = true; pending = false; clock.clearTimeout(gapTimer); gapTimer = null; }
  function resume() { paused = false; pump(); }

  // Send path. Input changes go out at once instead of waiting for the next 45 ms tick.
  // Only one write is in flight; a change during a write marks "pending" (depth 1, newest value
  // wins) and goes out the moment the radio is free. Old thumb positions are never replayed.
  async function pump() {
    if (state !== 'connected' || paused) return;
    if (writing) { pending = true; return; }
    const wait = MIN_GAP_MS - (clock.now() - lastWrite);
    if (wait > 0) {
      pending = true;
      if (gapTimer === null) gapTimer = clock.setTimeout(() => { gapTimer = null; pump(); }, wait);
      return;
    }
    writing = true; pending = false; lastWrite = clock.now();
    try { await link.write(getPacket()); sent++; }
    catch (e) { emit('writeFailed', e.message); }
    finally { writing = false; }
    if (pending && !paused) pump();
  }

  return {
    connect, disconnect, pause, resume, pump, on,
    available: () => transport.available(),
    get state() { return state; },
    get paused() { return paused; },
    get name() { return name; },
  };
}
