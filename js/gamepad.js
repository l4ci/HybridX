// Gamepad logic: left stick steers, RT gas, LT brake, LB / RB shift. Pure: no navigator, no DOM.
// read() takes a pad snapshot (a Gamepad: axes, buttons) or null and returns the actions for one poll:
//   { type: 'pedal', value } | { type: 'wheel', value } | { type: 'centre' } | { type: 'off' }  for the pad hand
//   { type: 'shift', dir: +1 | -1 }                                                          for the gearbox
// 'centre' means wheel(0) then wheel(null): the stick springs back, also in realistic mode.
const DEAD = 0.08, ACTIVE = 0.02;
const dz = (v) => (Math.abs(v) < DEAD ? 0 : v);

export function createPadReader() {
  let wasActive = false, steering = false;
  let held = false;   // after a hard stop the pad must be let go before it drives again
  const shift = { lb: false, rb: false };

  const release = (out) => {
    if (wasActive) out.push({ type: 'centre' }, { type: 'off' });
    wasActive = steering = false;
    return out;
  };

  return {
    // A hard stop clears the hands, but a polled trigger that is still pulled would report again 20 ms later.
    hold() { held = true; },
    // blocked: a menu is open. The pad does nothing then.
    read(pad, { blocked = false } = {}) {
      const out = [];
      if (!pad) return release(out);
      const stick = dz(pad.axes[0] ?? 0);
      const throttle = (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0);
      const lb = !!pad.buttons[4]?.pressed, rb = !!pad.buttons[5]?.pressed;
      const active = stick !== 0 || Math.abs(throttle) > ACTIVE;
      if (!active) held = false;
      // A menu is open, or the pad is held after a stop: the pad does nothing (the stop already cleared it).
      if (held || blocked) { wasActive = steering = false; shift.lb = lb; shift.rb = rb; return out; }
      if (rb && !shift.rb) out.push({ type: 'shift', dir: +1 });
      if (lb && !shift.lb) out.push({ type: 'shift', dir: -1 });
      shift.lb = lb; shift.rb = rb;
      // Letting go is a lift, not a hard stop: in realistic mode the car rolls out. The stick springs
      // back to the centre by itself, so steer 0 is where the driver's hand is.
      if (!active) return release(out);
      // A centred stick lets go of the wheel, so tilt steering keeps working while the trigger is held.
      if (stick !== 0) { out.push({ type: 'wheel', value: stick }); steering = true; }
      else if (steering) { out.push({ type: 'centre' }); steering = false; }
      out.push({ type: 'pedal', value: throttle });
      wasActive = true;
      return out;
    },
  };
}
