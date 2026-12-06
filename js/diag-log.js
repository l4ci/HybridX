// Persistent diagnostics log: ring buffers, notes, battery summary and report. No DOM.
// Storage and clock are injected. Data shape and key match what the page saved before.
import { batteryPctOf, hex, raw } from '../protocol.js';

export const KEY = 'hybridx.diag';
export const BATT_EVERY_MS = 10_000;
export const RAW_KEEP = 30, TILE_KEEP = 500, BATT_KEEP = 2000, EVENT_KEEP = 500;
const h2 = (n) => n.toString(16).padStart(2, '0');
const push = (a, v, keep) => { a.push(v); if (a.length > keep) a.shift(); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

export function createDiagLog({ storage, now = Date.now }) {
  const fresh = () => ({ t0: now(), device: null, notes: {}, events: [], tileLog: [], tilesSeen: {}, battLog: [], raw: [],
                         used: { assist: {}, flags: {} }, total: 0 });
  function load() {
    try {
      const d = { ...fresh(), ...JSON.parse(storage.getItem(KEY) || '{}') };
      for (const k of ['events', 'tileLog', 'battLog', 'raw']) if (!Array.isArray(d[k])) d[k] = [];
      for (const k of ['notes', 'tilesSeen']) if (!isObj(d[k])) d[k] = {};
      if (!isObj(d.used) || !isObj(d.used.assist) || !isObj(d.used.flags)) d.used = { assist: {}, flags: {} };
      if (!Number.isFinite(d.total)) d.total = 0;
      if (!Number.isFinite(d.t0)) d.t0 = now();
      return d;
    } catch { return fresh(); }
  }
  let D = load();
  let dirty = false;
  let tile = null;                // newest tile byte (0xff = no tile); not persisted
  let battRaw = null;
  const since = () => now() - D.t0;

  function save() { try { storage.setItem(KEY, JSON.stringify(D)); dirty = false; } catch {} }
  const flush = () => { if (dirty) save(); };

  // One notification: the raw ring, battery sample every BATT_EVERY_MS, tile log on change.
  // Returns false for a frame that is too short to read.
  function ingest(t) {
    const bytes = t.raw;
    if (!bytes || bytes.length < 13) return false;
    const at = since();
    D.total++;
    push(D.raw, { t: at, hex: hex(bytes) }, RAW_KEEP);
    battRaw = t.batteryRaw;
    const last = D.battLog.at(-1);
    if (!last || at - last.t >= BATT_EVERY_MS) push(D.battLog, { t: at, raw: battRaw }, BATT_KEEP);
    const code = t.tile ?? 0xff;
    if (code !== tile) {
      tile = code;
      const k = `0x${h2(code)}`, name = t.tileName ?? 'none';
      push(D.tileLog, { t: at, code: k, name }, TILE_KEEP);
      D.tilesSeen[k] = { name, count: (D.tilesSeen[k]?.count ?? 0) + 1 };
    }
    dirty = true;
    return true;
  }

  // A marked event. extra may carry cmd; tile and battery are the newest values.
  function record(test, label, extra = {}) {
    const ev = { t: since(), test, label, ...extra, tile: tile === null ? null : `0x${h2(tile)}`, battRaw };
    push(D.events, ev, EVENT_KEEP);
    save();
    return ev;
  }

  function note(key, text) { D.notes[key] = text; save(); }

  // The assist and flag values that went to the car (hex strings).
  function used(assist, flags) {
    if (D.used.assist[assist] && D.used.flags[flags]) return;
    D.used.assist[assist] = true; D.used.flags[flags] = true; dirty = true;
  }
  function setDevice(name) { D.device = name ?? D.device; dirty = true; }

  function summary() {
    const v = D.battLog.map((e) => e.raw);
    if (!v.length) return null;
    return { samples: v.length, first: v[0], last: v.at(-1), min: Math.min(...v), max: Math.max(...v), lastPct: batteryPctOf(v.at(-1)) };
  }

  function report({ userAgent, lastFrame } = {}) {
    return {
      generated: new Date(now()).toISOString(),
      userAgent,
      device: D.device,
      sessionStartedAt: new Date(D.t0).toISOString(),
      sessionMs: since(),
      notificationsReceived: D.total,
      notes: D.notes,
      events: D.events,
      tilesSeen: D.tilesSeen,
      tileLog: D.tileLog,
      battery: { summary: summary(), scaleGuess: raw.BATTERY, log: D.battLog },
      lastRawNotifications: D.raw,
      commandsUsed: { assist: Object.keys(D.used.assist), flags: Object.keys(D.used.flags), lastFrame },
    };
  }

  // Empties everything except the device name.
  function clear() {
    const device = D.device;
    D = fresh(); D.device = device; tile = null; battRaw = null;
    save();
  }

  return { ingest, record, note, used, setDevice, summary, report, clear, save, flush,
           get data() { return D; } };
}
