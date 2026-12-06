// iOS sends no click while another finger is on the screen (a thumb on the gas), so buttons that must work
// while driving react to the pointer itself: down and up on the same button. A click with detail 0 comes
// from the keyboard (Enter / Space) and still works; a mouse or single-touch click is already handled.
export function onTap(el, fn) {
  let id = null;
  el.addEventListener('pointerdown', (e) => { id = e.pointerId; });
  el.addEventListener('pointerup', (e) => { if (e.pointerId === id) { id = null; fn(e); } });
  el.addEventListener('pointercancel', () => { id = null; });
  el.addEventListener('click', (e) => { if (e.detail === 0) fn(e); });
}
