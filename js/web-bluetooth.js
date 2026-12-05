// The Web Bluetooth adapter for the car session (see car-session.js for the ports it implements).
// Every UUID, name filter and GATT call lives here. No DOM.
import { NUS_SERVICE, NUS_RX, NUS_TX, DEVICE_NAME_PREFIX } from '../protocol.js';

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

// One chosen device. open() can run again after a drop: it is the GATT setup for the first connect and every reconnect.
function gattLink(device) {
  let rx = null, tx = null;
  const dataFns = new Set();
  const notify = (ev) => {
    const v = ev.target.value;
    const bytes = new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
    for (const fn of [...dataFns]) fn(bytes);
  };
  return {
    get name() { return device.name; },
    async open() {
      const server = await device.gatt.connect();
      const svc = await server.getPrimaryService(NUS_SERVICE);
      const nextRx = await svc.getCharacteristic(NUS_RX);
      const nextTx = await svc.getCharacteristic(NUS_TX);
      // The same characteristic object may come back after a reconnect: one listener only, so the telemetry is never doubled.
      tx?.removeEventListener('characteristicvaluechanged', notify);
      nextTx.removeEventListener('characteristicvaluechanged', notify);
      nextTx.addEventListener('characteristicvaluechanged', notify);
      await nextTx.startNotifications();
      rx = nextRx; tx = nextTx;
    },
    // Bluefy (iOS) and older Web Bluetooth builds may only have writeValue().
    write: (bytes) => (rx.writeValueWithoutResponse ? rx.writeValueWithoutResponse(bytes) : rx.writeValue(bytes)),
    onData(fn) { dataFns.add(fn); return () => dataFns.delete(fn); },
    onClosed(fn) { device.addEventListener('gattserverdisconnected', fn); return () => device.removeEventListener('gattserverdisconnected', fn); },
    close() { try { device.gatt.disconnect(); } catch {} },   // also aborts an open() that is in flight
  };
}

// available() -> {ok, reason?}: ok false = this browser cannot do it (the page disables the button);
// ok true with a reason = a warning only (no adapter in the device).
export function webBluetoothTransport(bluetooth) {
  return {
    async available() {
      if (!bluetooth) return { ok: false, reason: bluetoothProblem() };
      if (bluetooth.getAvailability && !(await bluetooth.getAvailability()))
        return { ok: true, reason: 'No Bluetooth adapter is available. Turn Bluetooth on in the device settings, then reload.' };
      return { ok: true };
    },
    async request() {
      let device;
      try {
        device = await bluetooth.requestDevice({ filters: [{ namePrefix: DEVICE_NAME_PREFIX }], optionalServices: [NUS_SERVICE] });
      } catch (e) {
        if (e.name === 'NotFoundError' && /cancel/i.test(e.message)) throw Object.assign(new Error('cancelled'), { cancelled: true });
        throw e;
      }
      return gattLink(device);
    },
  };
}
