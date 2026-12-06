// ---- Help pop-ups: every "?" button names its topic in data-help ----
import { cfg } from './settings.js';
import { MIN_LAP_MS, START_FINISH } from './laps.js';
import { RETRY_MS } from './car-session.js';
import { WHEEL_TURN_DEG } from './input-touch.js';
import { GEAR_TOP } from '../sim.js';
import { $ } from './state.js';

// Numbers in the text come from the code that uses them.
const secs = (ms) => ms / 1000;                                   // 500 -> 0.5
const retryText = `${RETRY_MS.slice(0, -1).map((ms) => `${secs(ms)} s`).join(', ')}, then every ${secs(RETRY_MS.at(-1))} s`;
const tileCode = `0x${[...START_FINISH][0].toString(16).padStart(2, '0')}`;

const HELP = {
  drive: () => ['How to drive', (cfg.controls === 'tilt'
    ? `<p><b>Left:</b> brake pedal. <b>Right:</b> gas pedal. Touch near the top for a little, slide down for more.</p>
       <p><b>Steering:</b> hold the phone like a steering wheel and tilt it. Top edge to the right steers right. The bar under the gauge shows the steering and its dot turns green when straight. If straight ahead feels off, hold the phone straight and tap <b>Reset centre</b> in the settings.</p>`
    : cfg.controls === 'wheel'
    ? `<p><b>Left:</b> pedals. Brake left, gas right. Touch near the top for a little, slide down for more.</p>
       <p><b>Right:</b> steering wheel. Put your thumb on it and turn it round its centre. A quarter turn (${WHEEL_TURN_DEG}°) is full lock. Let go and it returns to straight.</p>`
    : `<p><b>Left thumb:</b> slide up for gas, down to brake.</p>
       <p><b>Right thumb:</b> slide left / right to steer. The <b>green band</b> in the middle is straight ahead; the marker on the wheel turns green there. Let go and the wheels go straight.</p>`)
    + `${cfg.mode === 'real'
      ? `<p><b>Realistic mode:</b> lift off and the car rolls out. ${cfg.track ? "With Track on, the steering centres when you let go, so the lane assist can steer." : "The steering stays where you leave it."} ${
          cfg.gearbox !== 'manual' ? 'Hold the brake at standstill to engage reverse (R).'
          : cfg.shifter === 'stick' ? 'Shift with the H-pattern stick (R at standstill).'
          : cfg.shifter === 'swipe' ? 'Shift with a quick sideways flick of the gas thumb: right = up, left = down. Hold the brake at standstill for reverse.'
          : 'Shift with the <b>−</b> / <b>+</b> paddles. Hold the brake at standstill for reverse.'}</p>` : ''}
       <p><b>Engine</b> button: off = no drive, no lights, no sound. Switching tabs or opening the settings stops the car.</p>
       ${matchMedia('(pointer: fine)').matches ? '<p>Keyboard: arrows / WASD, Space = stop, Q / E = shift. Gamepad: stick steers, RT gas, LT brake, LB / RB shift.</p>' : ''}`],
  mode: () => ['Mode', `<p><b>Arcade:</b> the gas control is the speed. Let go and the car stops and the steering centres.</p>
    <p><b>Realistic:</b> the gas control is a pedal. The car accelerates through ${GEAR_TOP.length} gears, rolls out when you lift off, and brakes when you pull down. With Track off, the steering stays where you leave it; with Track on it centres, so the lane assist can steer.</p>`],
  realism: () => ['Realism', `<p><b>Scale 1:50:</b> the car speeds up and slows down like a real GT3 race car at the gauge speed: 0-100 km/h in about 3 s, 0-200 in about 9 s, a full stop from 250 km/h in about 5 s. On a small track you seldom see top speed, as on a short real circuit.</p>
    <p><b>Boosted ×2:</b> everything happens twice as fast (0-100 km/h in about 1.6 s). Same top speed. More fun on a small track.</p>`],
  gearbox: () => ['Gearbox', `<p><b>Manual:</b> shift with paddles, an H-pattern stick or a swipe on the gas (see Shifter). Shift up before the rev ring turns red. A gear that would over-rev the engine is refused and the gear flashes red.</p>
    <p><b>Automatic:</b> the app shifts for you.</p>`],
  shifter: () => ['Shifter', `<p><b>Paddles:</b> − and + buttons in the corners.</p>
    <p><b>H-pattern stick:</b> a gear lever under the gauge, like in a car with a stick shift. Move it along the gate: 1-3-5 at the top, 2-4-R at the bottom, neutral (N) in the middle. In N the engine revs but the car does not drive. R only works at standstill; then gas drives backwards.</p>
    <p><b>Swipe on gas:</b> while your thumb holds gas or brake, flick it quickly sideways from the centre: right = up, left = down. Then bring the thumb back to the centre and hold it there briefly before the next shift. Sliding back to the centre is no shift, and a slow sideways drift does not shift either. No buttons on the screen. Hold the brake at standstill for reverse.</p>`],
  controls: () => ['Controls', `<p><b>Sliders:</b> two slide controls. Quick and precise.</p>
    <p><b>Wheel + pedals:</b> turn a wheel with your right thumb, press gas and brake pedals with your left. Closer to a real car.</p>
    <p><b>Tilt + pedals:</b> tilt the phone to steer. Brake pedal on the left, gas pedal on the right. iPhone asks for motion access once.</p>`],
  tiltDeg: () => ['Tilt sensitivity', `<p>How far you tilt the phone for full steering lock: 15° is nervous, 45° is relaxed. Hold the phone like a steering wheel. Tilting towards or away from you does not steer.</p>
    <p>iPhone asks for <b>motion access</b> the first time. Bluefy may not provide motion sensors; then you get a notice and only the pedals work.</p>`],
  tiltReset: () => ['Straight ahead', `<p>Hold the phone the way you like to drive, with the wheel straight, then tap <b>Reset centre</b>. That angle becomes straight ahead and is saved.</p>
    <p>If nothing happens, the browser gives no motion data (iPhone: allow motion access, Bluefy: sensors may be missing).</p>`],
  sound: () => ['Sound', `<p>A synthesised engine that follows rpm and gas, in both modes.</p>
    <p>iPhone: the <b>silent switch</b> mutes it. If you hear nothing, check the switch and tap the screen once.</p>`],
  topSpeed: () => ['Top speed', `<p>The app does not measure the real speed. The gauge shows a <b>scale speed</b>: full throttle equals this value. Pick what feels right for your car.</p>`],
  car: () => ['Car', `<p><b>Lights:</b> headlights. <b>Blink:</b> flashing headlights.</p>
    <p><b>Track</b> (track assist): the car reads the codes in the Carrera track and keeps itself in its lane. Turn it off to drive freely, for example on the floor.</p>`],
  assist: () => ['Assist', `<p>How strongly the car keeps itself in its lane on the Carrera track (Track on).</p>
    <p><b>High</b> holds the lane even when fast. <b>Medium</b> often leaves the lane, <b>Low</b> only helps at very low speed, <b>Off</b> does nothing. <b>Official app</b> is the value the Carrera app sent in a capture; it helps about as little as Off.</p>`],
  telemetry: () => ['Telemetry', `<p>The last track piece the car's sensor read, and how many command packets per second go out (↑) and come back (↓).</p>
    <p>About 22 per second while standing is normal; more while driving.</p>`],
  laps: () => ['Lap timer', `<p>The strip above the gauge times your laps. The first time the car crosses the <b>start/finish</b> piece starts lap 1. Every later crossing ends a lap. Crossings less than ${MIN_LAP_MS / 1000} s apart are ignored.</p>
    <p><b>Tap the strip</b> to reset it. Laps stay across a reconnect. A new best lap flashes green.</p>
    <p>The start/finish piece reports tile code ${tileCode} (checked on a real track). If no lap counts, check the tile name under Telemetry.</p>`],
  reconnect: () => ['Reconnect', `<p>If the car drops the link, the app tries again by itself: after ${retryText}. The status line shows <b>reconnecting</b>. Press <b>Cancel</b> to stop.</p>
    <p>The controls go to zero when the link drops. After a reconnect the gas stays off until you <b>lift your thumb and press again</b>.</p>`],
  diag: () => ['Diagnostics', `<p>A test page for the <b>real car</b>. It sends manual commands and runs short guided tests: assist levels, what happens when commands stop, steering bytes 7 and 9, the start/finish tile and the battery scale.</p>
    <p>It records the car's raw telemetry, tile changes, a battery log and your notes. They stay in this browser. <b>Copy report</b> puts them all in one JSON text to paste back. Nothing is sent anywhere.</p>`],
};

function openHelp(topic) {
  if (!HELP[topic]) return;                               // unknown topic (e.g. stale cached help.js): do nothing
  const [title, html] = HELP[topic]();
  $('helpTitle').textContent = title;
  $('helpText').innerHTML = Array.isArray(html) ? html.join('') : html;
  $('helpPop').classList.add('open');
}

export function initHelp() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-help]');
    if (b) { e.preventDefault(); e.stopPropagation(); openHelp(b.dataset.help); }
  });
  $('closeHelp').onclick = () => $('helpPop').classList.remove('open');
  $('helpPop').addEventListener('pointerdown', (e) => { if (e.target === $('helpPop')) $('helpPop').classList.remove('open'); });
}
