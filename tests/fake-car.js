// In-memory test doubles for the car session (see car-session.js): a fake clock and a fake car.
// They have no DOM and no navigator; Node tests drive time by hand.

// A clock that only moves when the test says so. `await clock.advance(ms)` runs every timer that is due, in order,
// and lets pending promises settle after each one.
export function fakeClock() {
  let t = 0, nextId = 1;
  const timers = new Map();                               // id -> {at, fn, every}
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const add = (fn, ms, every) => { const id = nextId++; timers.set(id, { at: t + ms, fn, every }); return id; };
  return {
    now: () => t,
    setTimeout: (fn, ms) => add(fn, ms, 0),
    setInterval: (fn, ms) => add(fn, ms, ms),
    clearTimeout: (id) => { timers.delete(id); },
    clearInterval: (id) => { timers.delete(id); },
    timers: () => timers.size,
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        let due = null;
        for (const [id, x] of timers) if (x.at <= end && (!due || x.at < due[1].at)) due = [id, x];
        if (!due) break;
        const [id, x] = due;
        t = x.at;
        if (x.every) x.at += x.every; else timers.delete(id);
        x.fn();
        await flush();
      }
      t = end;
      await flush();
    },
  };
}

// One fake car with one persistent link (a reconnect reuses it, like the real device).
//   car.transport          the CarTransport to give createCarSession
//   car.writes             every packet written, as Uint8Array copies
//   car.emit(bytes)        the car sends a notification
//   car.dropLink()         the car goes away
//   car.failNextConnects(n)   the next n open() calls reject
//   car.failNextWrites(n)  the next n write() calls reject
//   car.cancelNextChooser()   the next request() rejects like a closed chooser
//   car.closeDuringNextOpen() the link reports closed in the middle of the next open()
//   car.openMs, car.writeMs   how long open() and write() take on the clock (default: no delay)
//   car.stats()            {requests, opens, closes, writes, dataFns, closedFns, inFlight, maxInFlight}
export function fakeCar({ clock, name = 'HYBRID-FAKE' }) {
  const dataFns = new Set(), closedFns = new Set();
  const car = { openMs: 0, writeMs: 0, writes: [] };
  const s = { requests: 0, opens: 0, closes: 0, inFlight: 0, maxInFlight: 0 };
  let isOpen = false, failOpens = 0, failWrites = 0, cancelChooser = false, closeInOpen = false;
  const wait = (ms) => (ms > 0 ? new Promise((resolve) => clock.setTimeout(resolve, ms)) : Promise.resolve());
  const fireClosed = () => { isOpen = false; for (const fn of [...closedFns]) fn(); };

  const link = {
    name,
    async open() {
      s.opens++;
      await wait(car.openMs);
      if (failOpens > 0) { failOpens--; throw new Error('fake connect failure'); }
      if (closeInOpen) { closeInOpen = false; fireClosed(); return; }
      isOpen = true;
    },
    async write(bytes) {
      if (!isOpen) throw new Error('not connected');
      if (failWrites > 0) { failWrites--; throw new Error('gatt busy'); }
      s.inFlight++; s.maxInFlight = Math.max(s.maxInFlight, s.inFlight);
      car.writes.push(new Uint8Array(bytes));
      try { await wait(car.writeMs); } finally { s.inFlight--; }
    },
    onData(fn) { dataFns.add(fn); return () => dataFns.delete(fn); },
    onClosed(fn) { closedFns.add(fn); return () => closedFns.delete(fn); },
    close() { s.closes++; if (isOpen) fireClosed(); },
  };

  car.transport = {
    available: async () => ({ ok: true }),
    async request() {
      s.requests++;
      if (cancelChooser) { cancelChooser = false; throw Object.assign(new Error('cancelled'), { cancelled: true }); }
      return link;
    },
  };
  car.emit = (bytes) => { for (const fn of [...dataFns]) fn(new Uint8Array(bytes)); };
  car.dropLink = () => { if (isOpen) fireClosed(); };
  car.failNextConnects = (n) => { failOpens = n; };
  car.failNextWrites = (n) => { failWrites = n; };
  car.cancelNextChooser = () => { cancelChooser = true; };
  car.closeDuringNextOpen = () => { closeInOpen = true; };
  car.stats = () => ({ ...s, writes: car.writes.length, dataFns: dataFns.size, closedFns: closedFns.size });
  return car;
}
