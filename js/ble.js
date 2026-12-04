// Web Bluetooth link to the car: connect, notifications, and the send pump.
// No DOM in here. The app listens through callbacks (assign them on the instance):
//   onStatus(text)      human-readable status line
//   onConnect(device)   notifications are running, sending has started
//   onDisconnect()      the link is gone (user or car); fires after cleanup
//   onTelemetry(t)      a parsed telemetry packet (see parseTelemetry in protocol.js)
//   onRaw(bytes)        every notification as a Uint8Array copy (before parsing)
//   onError(message)    connect failed for a reason the user should see
//   onLinkLost()        the car dropped the link on its own; reconnecting starts (the app zeroes the controls)
//   onReconnect(device) a reconnect worked; onConnect fires first
// `status` is 'idle' | 'connecting' | 'connected' | 'reconnecting'. `active` is true while a characteristic can be written.
// Auto-reconnect: if the link drops and the user did not ask for it, gatt.connect() is retried on the SAME
// device (no chooser) after 0.5 s, 1 s, 2 s, then every 4 s, until it works or disconnect() is called.
import { NUS_SERVICE, NUS_RX, NUS_TX, DEVICE_NAME_PREFIX, SEND_INTERVAL_MS, parseTelemetry } from '../protocol.js';

// Why Web Bluetooth is missing, in words the user can act on. null = supported.
export function bluetoothProblem() {
  if (navigator.bluetooth) return null;
  if (!isSecureContext) return 'This page is not loaded over HTTPS. Web Bluetooth only works over https:// or on http://localhost.';
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
    return 'iPhone/iPad: Safari and the other iOS browsers cannot use Bluetooth. Open this page in the free "Bluefy" app from the App Store instead.';
  if (/Firefox/.test(ua)) return 'Firefox does not support Web Bluetooth. Use Chrome or Edge.';
  if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) return 'Safari does not support Web Bluetooth. Use Chrome or Edge.';
  return 'This browser has Web Bluetooth turned off or unsupported. Use current Chrome or Edge.';
}

// MIN_GAP_MS caps the send rate so fast finger moves do not flood the car.
const MIN_GAP_MS = 25;
const RETRY_MS = [500, 1000, 2000, 4000];   // the last value repeats

export class Ble {
  // getPacket(): returns the command bytes to send right now.
  constructor({ getPacket }) {
    this.getPacket = getPacket;
    this.status = 'idle';
    this.device = null;
    this.rx = null;
    this.sent = 0; this.recv = 0;        // packet counters; the app resets them once a second
    this.tx = null;
    this.onStatus = this.onConnect = this.onDisconnect = this.onTelemetry = this.onRaw = this.onError = this.onLinkLost = this.onReconnect = () => {};
    this._timer = null; this._writing = false; this._pending = false; this._lastWrite = 0; this._gapTimer = null;
    this._userDisconnect = false; this._attempt = 0; this._retryTimer = null; this._paused = false;
    this._onGattDisconnected = () => this._gattDisconnected();
    this._onNotify = (ev) => this._notify(ev);
  }

  get active() { return this.rx !== null; }
  get paused() { return this._paused; }

  // Send nothing at all until resume(): no heartbeat, no input-driven pumps. A write already in
  // flight may finish. Used by diag.html to test what the car does when commands stop.
  pause() { this._paused = true; this._pending = false; clearTimeout(this._gapTimer); this._gapTimer = null; }
  resume() { this._paused = false; this.pump(); }

  async connect() {
    this._userDisconnect = false;
    this.status = 'connecting';
    try {
      this.device?.removeEventListener('gattserverdisconnected', this._onGattDisconnected);
      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: DEVICE_NAME_PREFIX }],
        optionalServices: [NUS_SERVICE],
      });
      this.device.addEventListener('gattserverdisconnected', this._onGattDisconnected);
      this.onStatus(`connecting to ${this.device.name}…`);
      await this._link();
      this.onConnect(this.device);
    } catch (e) {
      this._dropLink();
      this.status = 'idle';
      this.onStatus('not connected');
      // User closed the chooser: not an error worth a red box.
      if (e.name !== 'NotFoundError' || !/cancel/i.test(e.message)) this.onError(`Connect failed: ${e.message}`);
    }
  }

  // GATT setup shared by the first connect and every reconnect: service, characteristics,
  // notifications, heartbeat. Throws if any step fails. The listener is removed first so a
  // reconnect on the same characteristic object never doubles the telemetry.
  async _link() {
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService(NUS_SERVICE);
    const rx = await svc.getCharacteristic(NUS_RX);
    const tx = await svc.getCharacteristic(NUS_TX);
    this.tx?.removeEventListener('characteristicvaluechanged', this._onNotify);
    tx.removeEventListener('characteristicvaluechanged', this._onNotify);
    tx.addEventListener('characteristicvaluechanged', this._onNotify);
    await tx.startNotifications();
    if (this.status !== 'connecting' && this.status !== 'reconnecting') throw new Error('cancelled');     // the user pressed Disconnect meanwhile
    this.rx = rx; this.tx = tx;
    this.status = 'connected';
    this.onStatus(this.device.name);
    clearInterval(this._timer);
    this._timer = setInterval(() => this.pump(), SEND_INTERVAL_MS);   // heartbeat: the car expects a steady stream
  }

  _dropLink() { clearInterval(this._timer); this._timer = null; this.rx = null; }

  // Sends one last packet (the caller has already zeroed the controls), then drops the link.
  // While reconnecting this is the "Cancel": it stops the retries.
  async disconnect() {
    this._userDisconnect = true;
    if (this.status === 'reconnecting') {
      clearTimeout(this._retryTimer); this._retryTimer = null;
      try { this.device?.gatt.disconnect(); } catch {}   // also aborts an attempt that is in flight
      return this._cleanup();
    }
    if (this.rx) { try { await this._write(this.getPacket()); } catch {} }
    this.device?.gatt.disconnect();
  }

  _gattDisconnected() {
    if (this.status === 'reconnecting' || this.status === 'idle') return;   // our own cleanup, or a failed attempt
    if (this.status === 'connected' && !this._userDisconnect) return this._startReconnect();
    this._cleanup();
  }

  _startReconnect() {
    this._dropLink();
    this.status = 'reconnecting'; this._attempt = 1;
    this.onLinkLost();
    this._scheduleRetry();
  }

  _scheduleRetry() {
    this.onStatus(`reconnecting… (attempt ${this._attempt})`);
    const wait = RETRY_MS[Math.min(this._attempt, RETRY_MS.length) - 1];
    this._retryTimer = setTimeout(() => this._retry(), wait);
  }

  async _retry() {
    this._retryTimer = null;
    try {
      await this._link();
    } catch {
      this._dropLink();
      if (this.status !== 'reconnecting') return;       // cancelled while the attempt was running
      this._attempt++;
      return this._scheduleRetry();
    }
    this.onConnect(this.device);
    this.onReconnect(this.device);
  }

  _cleanup() {
    this._dropLink();
    this.status = 'idle';
    this.onStatus('disconnected');
    this.onDisconnect();
  }

  // Bluefy (iOS) and older Web Bluetooth builds may only have writeValue().
  _write(pkt) { return this.rx.writeValueWithoutResponse ? this.rx.writeValueWithoutResponse(pkt) : this.rx.writeValue(pkt); }

  // Send path. Input changes go out at once instead of waiting for the next 45 ms tick.
  // Only one write is in flight; a change during a write marks "pending" (depth 1, newest value
  // wins) and goes out the moment the radio is free. Old thumb positions are never replayed.
  async pump() {
    if (!this.rx || this._paused) return;
    if (this._writing) { this._pending = true; return; }
    const wait = MIN_GAP_MS - (performance.now() - this._lastWrite);
    if (wait > 0) { this._pending = true; this._gapTimer ??= setTimeout(() => { this._gapTimer = null; this.pump(); }, wait); return; }
    this._writing = true; this._pending = false; this._lastWrite = performance.now();
    try { await this._write(this.getPacket()); this.sent++; }
    catch (e) { this.onStatus(`write error: ${e.message}`); }
    finally { this._writing = false; }
    if (this._pending && !this._paused) this.pump();
  }

  _notify(ev) {
    this.recv++;
    const v = ev.target.value;
    const bytes = new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
    this.onRaw(bytes);
    this.onTelemetry(parseTelemetry(bytes));
  }
}
