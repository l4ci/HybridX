// Lap timer logic. Pure: no DOM, no clock; the caller passes the time in ms.
// A lap counts when the car's track sensor goes from any other piece onto a start/finish piece.
// Both codes below are community guesses, not verified on a real track.
export const START_FINISH = new Set([0x01, 0x0a]);
export const MIN_LAP_MS = 3000;   // debounce: a second "crossing" this soon after a counted one is noise

export const createLaps = () => ({
  onLine: false,        // the last tile was a start/finish piece (so staying on it counts once)
  startAt: null,        // when the running lap began; null = no crossing yet
  lap: 0,               // number of the running lap (0 = not started)
  last: null, best: null,
});

// Feed every telemetry tile (null = none). Returns what happened: 'start' | 'lap' | 'best' | null.
// 'best' means a lap that beat an earlier best; the first finished lap is just 'lap'.
export function onTile(laps, tile, now) {
  const on = tile !== null && START_FINISH.has(tile);
  const crossed = on && !laps.onLine;
  laps.onLine = on;
  if (!crossed) return null;
  if (laps.startAt === null) { laps.startAt = now; laps.lap = 1; return 'start'; }
  if (now - laps.startAt < MIN_LAP_MS) return null;
  const time = now - laps.startAt, beaten = laps.best !== null && time < laps.best;
  laps.last = time;
  if (laps.best === null || time < laps.best) laps.best = time;
  laps.startAt = now; laps.lap++;
  return beaten ? 'best' : 'lap';
}

export const reset = (laps) => Object.assign(laps, createLaps());

// Time of the running lap, or null before the first crossing.
export const lapTime = (laps, now) => (laps.startAt === null ? null : now - laps.startAt);

// m:ss.t, tenths truncated; null shows dashes.
export function formatLap(ms) {
  if (ms === null) return '-:--.-';
  const t = Math.floor(ms / 100), s = Math.floor(t / 10);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${t % 10}`;
}
