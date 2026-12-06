# HybridX

Drive Carrera HYBRID cars from your phone's browser over Bluetooth. You don't need to install an app or create an account.

Try it here: <https://volkerotto.net/HybridX/>

Hold your phone sideways. Your left thumb works the gas and brake, and your right thumb steers.

> HybridX is a hobby project and has no connection to Carrera or Stadlbauer Marketing + Vertrieb GmbH. "Carrera" and "HYBRID" are their trademarks.

## Which browser?

The page needs Web Bluetooth, which only some browsers have.

| Device | Browser |
|---|---|
| Android | Chrome or Edge |
| Windows, macOS, Linux, ChromeOS | Chrome or Edge |
| iPhone, iPad | Bluefy, a free browser from the App Store. Safari and the other iOS browsers can't use Bluetooth. |

Firefox and desktop Safari don't support Web Bluetooth either.

Close the official Carrera app before you connect, because a car accepts only one Bluetooth connection at a time.

## Features

### Drive modes

In arcade mode, the gas position sets the speed directly. Let go and the car stops, and the steering centres itself.

Realistic mode turns the gas into a pedal for a small drivetrain simulation with 5 gears, a rev limiter, a torque curve, drag and engine braking. The physics are to scale: the cars are 1:50 models with a top speed of about 1.8 m/s, which is about 324 km/h at scale, so the simulation uses the forces of a real GT3 car (0-100 km/h in about 3 s, braking at about 1.3 g). The Realism setting can switch to Boosted ×2, where everything happens twice as fast, which suits a small track better. Lift off and the car rolls out. The brake gets stronger the further you pull, and holding it at a standstill puts the car in reverse. With Track off, the steering stays where you leave it, like a real wheel. With Track on, it centres when you let go, because a held steering value works against the car's lane assist.

### Gearbox

Realistic mode has an automatic or a manual gearbox. For manual, pick one of three shifters:

- Swipe (the default): flick your gas thumb sideways from the centre, right to shift up and left to shift down. Small − and + marks next to the thumb show the directions and flash on each shift.
- Paddles: − and + buttons.
- H-pattern stick: a gear lever under the gauge, with neutral and a reverse gear.

The gearbox refuses a downshift that would over-rev the engine.

### Controls

Drive with two thumb sliders, or switch to a steering wheel with brake and gas pedals. A third option is tilt steering: brake pedal on the left, gas pedal on the right, and you steer by tilting the phone like a wheel. Use Reset centre in the settings while you hold the phone straight, and pick how far you must tilt for full lock (15 to 45 degrees). iPhones ask for motion access once, and Bluefy may not offer motion sensors at all. On a computer, the arrow keys or WASD steer and drive, Space stops, and Q and E shift. A gamepad works too: the stick steers, RT is gas, LT is brake, and LB and RB shift.

### Dashboard

The gauge shows speed in km/h or mph, the revs and the current gear. The engine sound is synthesised in the browser and follows revs and load. A lap timer counts laps each time the car crosses the start/finish tile and shows the last and best lap. The settings menu also has the battery level, engine on/off, headlights, blinker, track assist and the driving-assist level.

### Connection

If the Bluetooth link drops, the app reconnects to the same car by itself. After a reconnect the gas stays locked until you lift your thumb, so the car can't take off on its own.

### Diagnostics

`diag.html` (Diagnostics in the settings) is a test page for a real car. It sends manual commands, runs guided tests for the open protocol questions (assist levels, heartbeat loss, steering bytes 7 and 9, start/finish tile, battery scale) and records telemetry. "Copy report" exports the results as JSON.

## Run it locally

```sh
python3 -m http.server 8000   # or: npm start
```

Open <http://localhost:8000> in Chrome or Edge. Web Bluetooth only works over `https://` or on `http://localhost`, so to use a phone, serve the page over HTTPS, for example with [Tailscale Serve](https://tailscale.com/kb/1312/serve).

## Tests

```sh
npm install
npm test                        # unit tests in Node: protocol, simulation, drive core, gearbox, Bluetooth session, laps
npx playwright install chromium
npm run test:e2e                # browser tests with a fake Bluetooth car
```

## Protocol notes

The protocol comes from community reverse engineering of the Bluetooth traffic. HybridX is an independent implementation of it.

- BLE Nordic UART service `6e400001-…`. Commands go to RX `6e400002-…`, and notifications arrive on TX `6e400003-…`. The device name starts with `HYBRID`.
- The car expects a 20-byte command about every 45 ms:
  `AF 00 00 00 00 00 | throttle | steer | 80 | steer | assist 00 01 00 | flags | 04 00 00 00 | crc8`
- throttle = `0xDF + delta` (mod 256). Below about −95 the value wraps around into forward, so HybridX limits reverse to −64.
- steer = signed delta (−127…127); positive is right.
- flags (byte 14): `0x01` brake light, `0x02` headlights, `0x04` blinker, `0x20` track mode, `0x80` free mode.
- crc8: polynomial `0x31`, init `0xFF`, over bytes 0–18.
- Byte 7 is the steering the car uses. Byte 9 alone has no effect; HybridX sends the same value in both.
- Assist (byte 10): `0x22` keeps the car in its lane even at speed, `0x42` and `0x52` help less, and `0x62` does nothing. `0x60`, the value from the official app capture, helps about as little as `0x62`. HybridX uses `0x22` by default.
- Notifications: byte 9 counter, byte 10 battery (raw), byte 12 track tile (`0xFF` = none, `0x01` = start/finish). Byte 2 echoes the steering byte.

Checked on a real car: the assist levels, the steering byte and the start/finish code. Still open: the battery scale and how long the car keeps driving when commands stop.

## Project layout

```
index.html        markup
diag.html         diagnostics page for real-car tests (js/diag.js)
css/app.css       styles
js/               app modules (Bluetooth, input, gauge, shifters, laps, help, settings, safety);
                  pure models: drive, tilt-model, steer-model, gamepad, dashboard (Node-testable)
protocol.js       command frames, checksum, telemetry
sim.js            drivetrain simulation
engine-sound.js   Web Audio engine sound
tests/            Playwright end-to-end tests and the in-memory fake car
```

## License

[MIT](LICENSE)
