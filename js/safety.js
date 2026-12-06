// What each event does to the car. One table, so every stop in the app means the same thing.
//   lost      the link dropped: a thumb that is still down must lift before the gas works again
//   restored  the link is back: same rule for a thumb that is down now
//   user, link, blur, menu   hard stop: zero the controls and reset the simulation
// resetControls() puts the controls on screen back to zero.
export function createSafety({ drive, resetControls }) {
  const stop = (why) => () => { drive.halt(why); resetControls(); };
  const table = {
    lost: () => { drive.linkLost(); resetControls(); },
    restored: () => drive.linkBack(),
    user: stop('user'), link: stop('link'), blur: stop('blur'), menu: stop('menu'),
  };
  return { on(event) { table[event]?.(); } };
}
