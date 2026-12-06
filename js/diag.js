// Diagnostics page for a one-session real-car test. See the "Diagnostics" section in README.md.
// Reuses the car session (same auto-reconnect). Results and logs are kept in localStorage ('hybridx.diag').
import { ASSIST_LEVELS, DEFAULT_ASSIST, LIGHT_HEAD, TRACK_RAIL, TRACK_FREE,
         raw, hex } from '../protocol.js';
import { createCarSession } from './car-session.js';
import { webBluetoothTransport } from './web-bluetooth.js';
import { bindCarUi } from './car-ui.js';
import { createDiagLog } from './diag-log.js';
import { START_FINISH } from './laps.js';

const $ = (id) => document.getElementById(id);
const KEY = 'hybridx.diag';
const h2 = (n) => n.toString(16).padStart(2, '0');
const isStartFinish = (k) => START_FINISH.has(parseInt(k, 16));
const byteOf = (v) => v & 0xff;
const sgn = (n) => (n > 0 ? `+${n}` : `${n}`);

// ---- Persistent session data ----
const log = createDiagLog({ storage: localStorage, now: Date.now });
let uiDirty = true;          // data changed, the live view needs a redraw
const cmdHex = () => ({ assist: `0x${h2(cmd.assist)}`, flags: `0x${h2(cmd.flags)}` });

// ---- Command state (the frame the heartbeat sends) ----
const cmd = { thr: 0, s7: 0, s9: 0, assist: DEFAULT_ASSIST, flags: TRACK_RAIL | LIGHT_HEAD };
const frame = () => raw.command({ throttleDelta: cmd.thr, steer7: cmd.s7, steer9: cmd.s9, assist: cmd.assist, flags: cmd.flags });
// The report lists the assist and flag values that went to the car: note them whenever a new frame goes out.
function noteUsed() { const c = cmdHex(); log.used(c.assist, c.flags); }
const session = createCarSession({ transport: webBluetoothTransport(navigator.bluetooth), getPacket: frame });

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
  if (session.state === 'connected' && !session.paused) noteUsed();
  session.pump();
}
function assistHexVisible() { $('assistHex').hidden = assistSel.value !== 'custom'; }

// ---- Safety: throttle back to 0 ----
function zero() { endPause(); setCmd({ thr: 0 }); }
$('stop').onclick = zero;
document.addEventListener('visibilitychange', () => { if (document.hidden) { zero(); log.save(); } });
addEventListener('pagehide', () => { zero(); log.save(); });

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
  const ev = log.record(test, label, { ...extra, cmd: { thr: cmd.thr, s7: cmd.s7, s9: cmd.s9, ...cmdHex() } });
  uiDirty = true;
  const n = log.data.events.filter((e) => e.test === test).length;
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
  if (session.paused) session.resume();
  uiDirty = true;
}
$('hbDrive').onclick = () => { setCmd({ thr: clampThr($('hbThr').value) }); record('hb', 'drive', { throttle: cmd.thr }); };
for (const b of document.querySelectorAll('[data-pause]')) b.onclick = () => {
  const n = +b.dataset.pause;
  if (session.state !== 'connected') return showRec('hb', 'not connected');
  if (cmd.thr <= 0) return showRec('hb', 'press Drive first: the car must be moving');
  clearTimeout(pauseTimer);              // a pause already running is extended; the drive command stays as it is
  pauseStart = performance.now(); pauseSeconds = n;
  session.pause();
  pauseTimer = setTimeout(endPause, n * 1000);
  record('hb', `pause sending ${n} s`, { seconds: n });
};
for (const b of document.querySelectorAll('[data-hb]')) b.onclick = () => record('hb', b.dataset.hb, { pauseSeconds, duringPause: session.paused });
$('hbStoppedNow').onclick = () => {
  if (pauseStart === null) return showRec('hb', 'pause sending first');
  record('hb', 'stopped after', { ms: Math.round(performance.now() - pauseStart), pauseSeconds, duringPause: session.paused });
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
$('tileMark').onclick = () => record('tile', 'start/finish mark', lastT ? { tileCode: tileCode(lastT), tileName: tileText(lastT) } : { tileCode: null, tileName: null });
const battMark = (label) => (lastT ? record('battery', label, { raw: lastT.batteryRaw, pct: lastT.batteryPct }) : showRec('battery', 'no battery value yet'));
$('battFull').onclick = () => battMark('charged (full)');
$('battEmpty').onclick = () => battMark('stopped from empty');

// ---- Notes ----
for (const el of document.querySelectorAll('[data-note]')) {
  el.value = log.data.notes[el.dataset.note] ?? '';
  el.oninput = () => log.note(el.dataset.note, el.value);
}

// ---- Telemetry ----
let lastT = null, prevRaw = null;   // newest decoded notification, and the bytes before it
const tileCode = (t) => `0x${h2(t.tile ?? 0xff)}`;     // 0xff = no tile
const tileText = (t) => t.tileName ?? 'none';

session.on('telemetry', (t) => {
  if (!log.ingest(t)) return;
  prevRaw = lastT?.raw ?? null; lastT = t;
  uiDirty = true;
});

// ---- Render (at most every 100 ms) ----
function render() {
  if (!uiDirty) return;
  uiDirty = false;
  if (lastT) {
    $('rawHex').innerHTML = Array.from(lastT.raw, (v, i) => `<span class="${!prevRaw || prevRaw[i] !== v ? 'chg' : ''}">${h2(v)}</span>`).join(' ');
    $('battRaw').textContent = lastT.batteryRaw;
    $('battPct').textContent = `${lastT.batteryPct}%`;
    $('counter').textContent = lastT.counter;
    const tn = `${tileCode(lastT)} ${tileText(lastT)}`;
    $('tileNow').textContent = tn; $('tileNow2').textContent = tn;
  }
  const D = log.data;
  $('rawList').textContent = D.raw.slice().reverse().map((e) => `+${e.t} ${e.hex}`).join('\n');
  $('tileLog').textContent = D.tileLog.slice(-60).reverse().map((e) => `+${e.t} ms  ${e.code} ${e.name}`).join('\n');
  $('tilesSeen').innerHTML = Object.entries(D.tilesSeen).sort().map(([k, v]) =>
    `<span class="chip seen${isStartFinish(k) ? ' sf' : ''}${lastT && k === tileCode(lastT) ? ' cur' : ''}" data-code="${k}">${k} ${v.name} x${v.count}</span>`).join('');
  const s = log.summary();
  const txt = s ? `first ${s.first} · last ${s.last} (${s.lastPct}%) · min ${s.min} · max ${s.max} · ${s.samples} samples` : 'no samples yet';
  $('battSum').textContent = txt; $('battSum2').textContent = txt;
  $('battLog').textContent = D.battLog.slice(-60).reverse().map((e) => `+${e.t} ms  raw ${e.raw}`).join('\n');
}
setInterval(() => {
  render();
  if (session.paused && pauseStart !== null) $('hbState').textContent = `NOT sending: ${Math.max(0, pauseSeconds - (performance.now() - pauseStart) / 1000).toFixed(1)} s left`;
  else $('hbState').textContent = pauseStart === null ? 'sending' : 'sending again';
}, 100);
setInterval(log.flush, 1000);

// ---- Link ----
bindCarUi({
  session, els: { connect: $('connect'), status: $('status'), notice: $('notice'), rate: $('rate') }, rateUnit: '/s',
  onLinkEvent: (e) => { if (e !== 'restored') zero(); },   // user, lost and closed: throttle back to 0
});
// Also on a reconnect: a fresh link starts at throttle 0.
session.on('state', ({ state, name }) => {
  if (state !== 'connected') return;
  log.setDevice(name); setCmd({ thr: 0 }); noteUsed(); uiDirty = true;
});

// ---- Report ----
const buildReport = () => log.report({ userAgent: navigator.userAgent, lastFrame: hex(frame()) });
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
  log.clear();
  for (const el of document.querySelectorAll('[data-note]')) el.value = '';
  for (const el of document.querySelectorAll('[data-rec]')) el.textContent = '';
  $('reportText').hidden = true; $('copyState').textContent = 'cleared';
  lastT = prevRaw = null;
  $('rawHex').textContent = 'no data yet';
  uiDirty = true;
};

setCmd({});
if (log.data.raw.length) { const b = log.data.raw.at(-1); /* show where the last session ended */ $('rawHex').textContent = b.hex; }
