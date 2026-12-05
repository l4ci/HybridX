// Diagnostics page for a one-session real-car test. See the "Diagnostics" section in README.md.
// Reuses Ble (same auto-reconnect). Results and logs are kept in localStorage ('hybridx.diag').
import { ASSIST_LEVELS, DEFAULT_ASSIST, LIGHT_HEAD, TRACK_RAIL, TRACK_FREE,
         raw, batteryPctOf, tileName as protocolTileName, hex } from '../protocol.js';
import { Ble, bluetoothProblem } from './ble.js';

const $ = (id) => document.getElementById(id);
const KEY = 'hybridx.diag';
const BATT_EVERY_MS = 10_000;
const RAW_KEEP = 30, TILE_KEEP = 500, BATT_KEEP = 2000, EVENT_KEEP = 500;
const h2 = (n) => n.toString(16).padStart(2, '0');
const byteOf = (v) => v & 0xff;
const sgn = (n) => (n > 0 ? `+${n}` : `${n}`);

// ---- Persistent session data ----
const fresh = () => ({ t0: Date.now(), device: null, notes: {}, events: [], tileLog: [], tilesSeen: {}, battLog: [], raw: [],
                       used: { assist: {}, flags: {} }, total: 0 });
function load() {
  try {
    const d = { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    for (const k of ['events', 'tileLog', 'battLog', 'raw']) if (!Array.isArray(d[k])) d[k] = [];
    for (const k of ['notes', 'tilesSeen']) if (!d[k] || typeof d[k] !== 'object') d[k] = {};
    if (!d.used?.assist || !d.used?.flags) d.used = { assist: {}, flags: {} };
    return d;
  } catch { return fresh(); }
}
let D = load();
let dirty = false;           // data changed, localStorage needs a write
let uiDirty = true;          // data changed, the live view needs a redraw
function save() { try { localStorage.setItem(KEY, JSON.stringify(D)); dirty = false; } catch {} }
const touch = () => { dirty = true; uiDirty = true; };
const since = () => Date.now() - D.t0;

// ---- Command state (the frame the heartbeat sends) ----
const cmd = { thr: 0, s7: 0, s9: 0, assist: DEFAULT_ASSIST, flags: TRACK_RAIL | LIGHT_HEAD };
const frame = () => raw.command({ throttleDelta: cmd.thr, steer7: cmd.s7, steer9: cmd.s9, assist: cmd.assist, flags: cmd.flags });
function getPacket() {
  const a = `0x${h2(cmd.assist)}`, f = `0x${h2(cmd.flags)}`;
  if (!D.used.assist[a] || !D.used.flags[f]) { D.used.assist[a] = true; D.used.flags[f] = true; dirty = true; }
  return frame();
}
const ble = new Ble({ getPacket });

const FLAG_BOXES = [...document.querySelectorAll('[data-flag]')];
const assistSel = $('assist');
for (const l of ASSIST_LEVELS) assistSel.add(new Option(`${l.label} 0x${h2(l.value)}`, `0x${h2(l.value)}`));
assistSel.add(new Option('Custom hex', 'custom'));
let customValid = DEFAULT_ASSIST;

$('thr').min = raw.LIMITS.reverseDelta;
$('thr').max = raw.LIMITS.maxDelta;
$('revLimit').textContent = raw.LIMITS.reverseDelta;

function readUI() {
  cmd.thr = +$('thr').value; cmd.s7 = +$('s7').value; cmd.s9 = +$('s9').value;
  if (assistSel.value === 'custom') {
    const m = /^(?:0x)?([0-9a-f]{1,2})$/i.exec($('assistHex').value.trim());
    if (m) customValid = parseInt(m[1], 16);
    $('assistHex').classList.toggle('bad', !m);
    cmd.assist = customValid;
  } else cmd.assist = parseInt(assistSel.value, 16);
  cmd.flags = FLAG_BOXES.reduce((f, b) => (b.checked ? f | +b.dataset.flag : f), 0);
}

// UI is the source of truth: write the controls, then sync() reads them back into cmd and sends.
function setCmd(p) {
  if (p.thr !== undefined) $('thr').value = p.thr;
  if (p.link !== undefined) $('link').checked = p.link;
  if (p.s7 !== undefined) $('s7').value = p.s7;
  if (p.s9 !== undefined) $('s9').value = p.s9;
  else if (p.s7 !== undefined && $('link').checked) $('s9').value = p.s7;
  if (p.assist !== undefined) {
    const key = `0x${h2(p.assist)}`;
    const known = ASSIST_LEVELS.some((l) => `0x${h2(l.value)}` === key);
    assistSel.value = known ? key : 'custom';
    if (!known) $('assistHex').value = key;
  }
  if (p.flags !== undefined) for (const b of FLAG_BOXES) b.checked = (p.flags & +b.dataset.flag) !== 0;
  sync();
}
const trackMode = (mode) => {
  let f = cmd.flags & ~(TRACK_RAIL | TRACK_FREE);
  f |= mode === 'rail' ? TRACK_RAIL : TRACK_FREE;
  return f;
};

function sync() {
  readUI();
  assistHexVisible();
  $('thrOut').textContent = `${sgn(cmd.thr)} = 0x${h2(frame()[6])}`;
  $('s7Out').textContent = `${sgn(cmd.s7)} = 0x${h2(byteOf(cmd.s7))}`;
  $('s9Out').textContent = `${sgn(cmd.s9)} = 0x${h2(byteOf(cmd.s9))}`;
  $('preview').textContent = hex(frame());
  for (const b of document.querySelectorAll('[data-assist]')) b.classList.toggle('on', parseInt(b.dataset.assist, 16) === cmd.assist);
  ble.pump();
}
function assistHexVisible() { $('assistHex').hidden = assistSel.value !== 'custom'; }

// ---- Safety: throttle back to 0 ----
function zero() { endPause(); setCmd({ thr: 0 }); }
$('stop').onclick = zero;
document.addEventListener('visibilitychange', () => { if (document.hidden) { zero(); save(); } });
addEventListener('pagehide', () => { zero(); save(); });

// ---- Manual controls ----
$('thr').oninput = sync;
$('s7').oninput = () => { if ($('link').checked) $('s9').value = $('s7').value; sync(); };
$('s9').oninput = () => { if ($('link').checked) $('s7').value = $('s9').value; sync(); };
$('link').onchange = () => { if ($('link').checked) $('s9').value = $('s7').value; sync(); };
assistSel.onchange = sync;
$('assistHex').oninput = sync;
for (const b of FLAG_BOXES) b.onchange = sync;

// ---- Event log (one line per button press in a guided test) ----
function record(test, label, extra = {}) {
  const ev = { t: since(), test, label, ...extra, cmd: { thr: cmd.thr, s7: cmd.s7, s9: cmd.s9, assist: `0x${h2(cmd.assist)}`, flags: `0x${h2(cmd.flags)}` },
               tile: tileCode === null ? null : `0x${h2(tileCode)}`, battRaw: battRaw };
  D.events.push(ev);
  if (D.events.length > EVENT_KEEP) D.events.shift();
  touch(); save();
  const n = D.events.filter((e) => e.test === test).length;
  showRec(test, `recorded "${label}" at +${ev.t} ms (${n} for this test)`);
}
const showRec = (test, text) => { const el = document.querySelector(`[data-rec="${test}"]`); if (el) el.textContent = text; };

// ---- Guided test 1: assist levels ----
const assistRows = $('assistRows');
for (const l of ASSIST_LEVELS) {
  const v = `0x${h2(l.value)}`;
  const row = document.createElement('div');
  row.className = 'arow';
  row.innerHTML = `<button data-assist="${v}">${l.label} ${v}</button><input type="text" data-note="assist.${v}" placeholder="what does it do?">`;
  assistRows.append(row);
  row.querySelector('button').onclick = () => {
    setCmd({ assist: l.value, thr: clampThr($('assistThr').value) });
    record('assist', `level ${l.label} ${v}`, { throttle: cmd.thr });
  };
}
const clampThr = (v) => Math.max(0, Math.min(127, Math.round(+v) || 0));

// ---- Guided test 2: heartbeat loss ----
let pauseStart = null, pauseSeconds = 0, pauseTimer = null;
function endPause() {
  clearTimeout(pauseTimer); pauseTimer = null;
  // Resume with throttle 0: a car that stopped during the pause must not start again by surprise.
  setCmd({ thr: 0 });
  if (ble.paused) ble.resume();
  uiDirty = true;
}
$('hbDrive').onclick = () => { setCmd({ thr: clampThr($('hbThr').value) }); record('hb', 'drive', { throttle: cmd.thr }); };
for (const b of document.querySelectorAll('[data-pause]')) b.onclick = () => {
  const n = +b.dataset.pause;
  if (!ble.active) return showRec('hb', 'not connected');
  if (cmd.thr <= 0) return showRec('hb', 'press Drive first: the car must be moving');
  endPause();
  pauseStart = performance.now(); pauseSeconds = n;
  ble.pause();
  pauseTimer = setTimeout(endPause, n * 1000);
  record('hb', `pause sending ${n} s`, { seconds: n });
};
for (const b of document.querySelectorAll('[data-hb]')) b.onclick = () => record('hb', b.dataset.hb, { pauseSeconds, duringPause: ble.paused });
$('hbStoppedNow').onclick = () => {
  if (pauseStart === null) return showRec('hb', 'pause sending first');
  record('hb', 'stopped after', { ms: Math.round(performance.now() - pauseStart), pauseSeconds, duringPause: ble.paused });
};

// ---- Guided test 3: byte 7 vs byte 9 ----
const B79 = [['b7=-100 b9=0', -100, 0], ['b7=0 b9=-100', 0, -100], ['b7=100 b9=0', 100, 0], ['b7=0 b9=100', 0, 100]];
let lastB79 = null;
for (const mode of ['rail', 'free']) {
  const row = document.createElement('div');
  row.className = 'btns';
  row.append(Object.assign(document.createElement('span'), { className: 'muted', textContent: `${mode} mode` }));
  for (const [label, s7, s9] of B79) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      setCmd({ link: false, s7, s9, thr: clampThr($('b79Thr').value), flags: trackMode(mode) });
      lastB79 = `${label} ${mode}`;
      record('b79', `preset ${lastB79}`, { s7, s9, mode });
    };
    row.append(b);
  }
  $('b79Rows').append(row);
}
for (const b of document.querySelectorAll('[data-b79]')) b.onclick = () => record('b79', b.dataset.b79, { preset: lastB79 });
$('b79Reset').onclick = () => setCmd({ s7: 0, s9: 0, thr: 0 });

// ---- Guided test 4 and 5 buttons ----
$('tileMark').onclick = () => record('tile', 'start/finish mark', { tileCode: tileCode === null ? null : `0x${h2(tileCode)}`, tileName: tileCode === null ? null : tileName(tileCode) });
$('battFull').onclick = () => (battRaw === null ? showRec('battery', 'no battery value yet') : record('battery', 'charged (full)', { raw: battRaw, pct: batteryPctOf(battRaw) }));
$('battEmpty').onclick = () => (battRaw === null ? showRec('battery', 'no battery value yet') : record('battery', 'stopped from empty', { raw: battRaw, pct: batteryPctOf(battRaw) }));

// ---- Notes ----
for (const el of document.querySelectorAll('[data-note]')) {
  el.value = D.notes[el.dataset.note] ?? '';
  el.oninput = () => { D.notes[el.dataset.note] = el.value; save(); };
}

// ---- Telemetry ----
let tileCode = null;          // raw byte 12 of the newest notification (0xff = no tile)
let battRaw = null;
let lastRaw = null, prevRaw = null;
const tileName = (c) => (c === 0xff ? 'none' : protocolTileName(c));
const tileLabel = (c) => `0x${h2(c)} ${tileName(c)}`;

ble.onRaw = (b) => {
  if (b.length < 13) return;
  prevRaw = lastRaw; lastRaw = b;
  const t = since();
  D.total++;
  D.raw.push({ t, hex: hex(b) });
  if (D.raw.length > RAW_KEEP) D.raw.shift();
  battRaw = b[10];
  const last = D.battLog.at(-1);
  if (!last || t - last.t >= BATT_EVERY_MS) { D.battLog.push({ t, raw: battRaw }); if (D.battLog.length > BATT_KEEP) D.battLog.shift(); }
  if (b[12] !== tileCode) {
    tileCode = b[12];
    D.tileLog.push({ t, code: `0x${h2(tileCode)}`, name: tileName(tileCode) });
    if (D.tileLog.length > TILE_KEEP) D.tileLog.shift();
    const k = `0x${h2(tileCode)}`;
    D.tilesSeen[k] = { name: tileName(tileCode), count: (D.tilesSeen[k]?.count ?? 0) + 1 };
  }
  touch();
};

function battSummary() {
  const v = D.battLog.map((e) => e.raw);
  if (!v.length) return null;
  const min = Math.min(...v), max = Math.max(...v);
  return { samples: v.length, first: v[0], last: v.at(-1), min, max, lastPct: batteryPctOf(v.at(-1)) };
}

// ---- Render (at most every 100 ms) ----
function render() {
  if (!uiDirty) return;
  uiDirty = false;
  if (lastRaw) {
    $('rawHex').innerHTML = Array.from(lastRaw, (v, i) => `<span class="${!prevRaw || prevRaw[i] !== v ? 'chg' : ''}">${h2(v)}</span>`).join(' ');
    $('battRaw').textContent = lastRaw[10];
    $('battPct').textContent = `${batteryPctOf(lastRaw[10])}%`;
    $('counter').textContent = lastRaw[11];
    const tn = tileLabel(lastRaw[12]);
    $('tileNow').textContent = tn; $('tileNow2').textContent = tn;
  }
  $('rawList').textContent = D.raw.slice().reverse().map((e) => `+${e.t} ${e.hex}`).join('\n');
  $('tileLog').textContent = D.tileLog.slice(-60).reverse().map((e) => `+${e.t} ms  ${e.code} ${e.name}`).join('\n');
  $('tilesSeen').innerHTML = Object.entries(D.tilesSeen).sort().map(([k, v]) =>
    `<span class="chip seen${k === '0x01' || k === '0x0a' ? ' sf' : ''}${tileCode !== null && k === `0x${h2(tileCode)}` ? ' cur' : ''}" data-code="${k}">${k} ${v.name} x${v.count}</span>`).join('');
  const s = battSummary();
  const txt = s ? `first ${s.first} · last ${s.last} (${s.lastPct}%) · min ${s.min} · max ${s.max} · ${s.samples} samples` : 'no samples yet';
  $('battSum').textContent = txt; $('battSum2').textContent = txt;
  $('battLog').textContent = D.battLog.slice(-60).reverse().map((e) => `+${e.t} ms  raw ${e.raw}`).join('\n');
}
setInterval(() => {
  render();
  if (ble.paused && pauseStart !== null) $('hbState').textContent = `NOT sending: ${Math.max(0, pauseSeconds - (performance.now() - pauseStart) / 1000).toFixed(1)} s left`;
  else $('hbState').textContent = pauseStart === null ? 'sending' : 'sending again';
}, 100);
setInterval(() => { if (dirty) save(); }, 1000);

// ---- Link ----
function notice(msg) { $('notice').textContent = msg; $('notice').classList.toggle('show', !!msg); }
const problem = bluetoothProblem();
if (problem) { notice(problem); $('status').textContent = 'Bluetooth not available'; $('connect').disabled = true; }
const connectLabel = (t) => { $('connect').querySelector('span').textContent = t; };
ble.onStatus = (t) => { $('status').textContent = t; $('status').classList.toggle('reconnecting', ble.status === 'reconnecting'); };
ble.onError = notice;
ble.onConnect = () => { connectLabel('Disconnect'); D.device = ble.device?.name ?? D.device; setCmd({ thr: 0 }); touch(); };
ble.onDisconnect = () => { connectLabel('Connect'); zero(); };
ble.onLinkLost = () => { connectLabel('Cancel'); zero(); };
$('connect').onclick = async () => {
  if (ble.active || ble.status === 'reconnecting') { zero(); return ble.disconnect(); }
  notice('');
  await ble.connect();
};
setInterval(() => { $('rate').textContent = ble.active ? `${ble.sent}↑ ${ble.recv}↓ /s` : 'not connected'; ble.sent = ble.recv = 0; }, 1000);

// ---- Report ----
function buildReport() {
  return {
    generated: new Date().toISOString(),
    userAgent: navigator.userAgent,
    device: D.device,
    sessionStartedAt: new Date(D.t0).toISOString(),
    sessionMs: since(),
    notificationsReceived: D.total,
    notes: D.notes,
    events: D.events,
    tilesSeen: D.tilesSeen,
    tileLog: D.tileLog,
    battery: { summary: battSummary(), scaleGuess: raw.BATTERY, log: D.battLog },
    lastRawNotifications: D.raw,
    commandsUsed: { assist: Object.keys(D.used.assist), flags: Object.keys(D.used.flags), lastFrame: hex(frame()) },
  };
}
$('copy').onclick = async () => {
  const text = JSON.stringify(buildReport(), null, 2);
  const ta = $('reportText');
  ta.value = text;
  try {
    await navigator.clipboard.writeText(text);
    ta.hidden = true; $('copyState').textContent = `copied ${text.length} characters`;
  } catch {
    ta.hidden = false; ta.focus(); ta.select();
    $('copyState').textContent = 'clipboard blocked: copy the text below by hand';
  }
};
let clearTimer = null;
$('clear').onclick = () => {
  if (!clearTimer) {
    $('clear').textContent = 'Tap again to clear';
    clearTimer = setTimeout(() => { clearTimer = null; $('clear').textContent = 'Clear all'; }, 3000);
    return;
  }
  clearTimeout(clearTimer); clearTimer = null; $('clear').textContent = 'Clear all';
  const device = D.device;
  D = fresh(); D.device = device;
  for (const el of document.querySelectorAll('[data-note]')) el.value = '';
  for (const el of document.querySelectorAll('[data-rec]')) el.textContent = '';
  $('reportText').hidden = true; $('copyState').textContent = 'cleared';
  lastRaw = prevRaw = null; tileCode = null; battRaw = null;
  $('rawHex').textContent = 'no data yet';
  touch(); save();
};

setCmd({});
if (D.raw.length) { const b = D.raw.at(-1); /* show where the last session ended */ $('rawHex').textContent = b.hex; }
