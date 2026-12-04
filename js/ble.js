// Web Bluetooth link to the car: connect, notifications, and the send pump.
// No DOM in here. The app listens through callbacks (assign them on the instance):
//   onStatus(text)      human-readable status line
//   onConnect(device)   notifications are running, sending has started
//   onDisconnect()      the link is gone (user or car); fires after cleanup
//   onTelemetry(t)      a parsed telemetry packet (see parseTelemetry in protocol.js)
//   onError(message)    connect failed for a reason the user should see
// `status` is 'idle' | 'connecting' | 'connected'. `active` is true while a characteristic can be written.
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

export class Ble {
  // getPacket(): returns the command bytes to send right now.
  constructor({ getPacket }) {
    this.getPacket = getPacket;
    this.status = 'idle';
    this.device = null;
    this.rx = null;
    this.sent = 0; this.recv = 0;        // packet counters; the app resets them once a second
    this.onStatus = this.onConnect = this.onDisconnect = this.onTelemetry = this.onError = () => {};
    this._timer = null; this._writing = false; this._pending = false; this._lastWrite = 0; this._gapTimer = null;
    this._onGattDisconnected = () => this._cleanup();
    this._onNotify = (ev) => this._notify(ev);
  }

  get active() { return this.rx !== null; }

  async connect() {
    this.status = 'connecting';
    try {
      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: DEVICE_NAME_PREFIX }],
        optionalServices: [NUS_SERVICE],
      });
      this.device.addEventListener('gattserverdisconnected', this._onGattDisconnected);
      this.onStatus(`connecting to ${this.device.name}…`);
      const server = await this.device.gatt.connect();
      const svc = await server.getPrimaryService(NUS_SERVICE);
      this.rx = await svc.getCharacteristic(NUS_RX);
      const tx = await svc.getCharacteristic(NUS_TX);
      tx.addEventListener('characteristicvaluechanged', this._onNotify);
      await tx.startNotifications();
      this.status = 'connected';
      this.onStatus(this.device.name);
      this.onConnect(this.device);
      this._timer = setInterval(() => this.pump(), SEND_INTERVAL_MS);   // heartbeat: the car expects a steady stream
    } catch (e) {
      this.status = 'idle';
      this.onStatus('not connected');
      // User closed the chooser: not an error worth a red box.
      if (e.name !== 'NotFoundError' || !/cancel/i.test(e.message)) this.onError(`Connect failed: ${e.message}`);
    }
  }

  // Sends one last packet (the caller has already zeroed the controls), then drops the link.
  async disconnect() {
    if (this.rx) { try { await this._write(this.getPacket()); } catch {} }
    this.device?.gatt.disconnect();
  }

  _cleanup() {
    clearInterval(this._timer); this._timer = null; this.rx = null;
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
    if (!this.rx) return;
    if (this._writing) { this._pending = true; return; }
    const wait = MIN_GAP_MS - (performance.now() - this._lastWrite);
    if (wait > 0) { this._pending = true; this._gapTimer ??= setTimeout(() => { this._gapTimer = null; this.pump(); }, wait); return; }
    this._writing = true; this._pending = false; this._lastWrite = performance.now();
    try { await this._write(this.getPacket()); this.sent++; }
    catch (e) { this.onStatus(`write error: ${e.message}`); }
    finally { this._writing = false; }
    if (this._pending) this.pump();
  }

  _notify(ev) {
    this.recv++;
    this.onTelemetry(parseTelemetry(new Uint8Array(ev.target.value.buffer)));
  }
}
