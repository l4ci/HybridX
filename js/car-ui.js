// The car link UI that main.js and diag.js share: connect button, status line, notice and packets per second.
// Safety stays in the page: it gets onLinkEvent('lost' | 'restored' | 'closed' | 'user') and decides what to stop.
//   'lost' comes before the button or status change, so the page can arm the gas lock first.
//   'user' fires when the user presses Disconnect or Cancel, before the session sends its last packet.
// els: {connect, status, notice, rate}. Returns unbind().

export function setNotice(el, msg) { el.textContent = msg; el.classList.toggle('show', !!msg); }

const LABEL = { connected: 'Disconnect', reconnecting: 'Cancel' };

export function bindCarUi({ session, els, onLinkEvent = () => {}, rateUnit = 'packets/s' }) {
  const label = els.connect.querySelector('span');
  const say = (text) => { els.status.textContent = text; els.status.classList.toggle('reconnecting', session.state === 'reconnecting'); };
  const rate = (text) => { els.rate.textContent = text; };
  rate('not connected');

  const offs = [
    session.on('state', ({ state, name, attempt }) => {
      label.textContent = LABEL[state] ?? 'Connect';
      if (state === 'connecting') { if (name) say(`connecting to ${name}…`); }
      else if (state === 'connected') say(name);
      else if (state === 'reconnecting') say(`reconnecting… (attempt ${attempt})`);
      else say('not connected');
      if (state !== 'connected') rate('not connected');
    }),
    session.on('lost', () => onLinkEvent('lost')),
    session.on('restored', () => onLinkEvent('restored')),
    session.on('closed', () => { say('disconnected'); onLinkEvent('closed'); }),
    session.on('error', (msg) => setNotice(els.notice, msg)),
    session.on('writeFailed', (msg) => say(`write error: ${msg}`)),
    session.on('rate', ({ sent, recv }) => rate(`${sent}↑ ${recv}↓ ${rateUnit}`)),
  ];

  els.connect.onclick = () => {
    const s = session.state;
    if (s === 'connected' || s === 'reconnecting') { onLinkEvent('user'); return session.disconnect(); }
    if (s === 'idle') { setNotice(els.notice, ''); return session.connect(); }
  };

  session.available().then(({ ok, reason }) => {
    if (reason) setNotice(els.notice, reason);
    if (!ok) { say('Bluetooth not available'); els.connect.disabled = true; }
  });

  return () => { for (const off of offs) off(); els.connect.onclick = null; };
}
