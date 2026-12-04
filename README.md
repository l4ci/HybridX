# HybridX

Proof of concept: drive Carrera HYBRID cars from a web page over Web Bluetooth.

## Run

```sh
node test.mjs                # protocol self-test (checksums vs. captures of the official app)
python3 -m http.server 8000  # Web Bluetooth needs http://localhost or https
```

Open <http://localhost:8000> in **Chrome or Edge** (Safari and Firefox lack Web Bluetooth).
On iPhone/iPad no browser has Web Bluetooth. Use the free **Bluefy** app and open the HTTPS (Tailscale) URL in it.
Close the official Carrera app first. A car accepts only one BLE connection.

## Protocol (summary)

- BLE Nordic UART Service `6e400001-…`. Write commands to RX `6e400002-…`, notifications come on TX `6e400003-…`. The device name starts with `HYBRID`.
- The car expects a 20-byte command frame about every 45 ms:
  `AF 00 00 00 00 00 | throttle | steer | 80 | steer | 60 00 01 00 | flags | 04 00 00 00 | crc8`
- throttle = `0xDF + delta` (mod 256). Reverse below delta -95 wraps to forward. This PoC clamps reverse to -64, the deepest value confirmed safe.
- steer = signed delta (-127..127), positive = right.
- flags (byte 14): `0x01` brake light, `0x02` headlights, `0x04` blink, `0x20` track mode (car reads the track and holds its lane), `0x80` free mode.
- crc8: polynomial `0x31`, init `0xFF`, computed over bytes 0–18.
- Notifications: byte 10 battery (raw), byte 11 counter, byte 12 track tile code (`0xFF` = none).

## Sources

The protocol comes from community reverse engineering of the BLE traffic. This project contains only an independent implementation of those protocol facts.

## Drive modes

- **Arcade:** the left thumb position is the speed command.
- **Realistic:** the left thumb is a pedal into a drivetrain simulation (`sim.js`): 5 gears, rpm with a limiter, torque curve, drag and engine braking. Off the gas the car rolls out. Pull down to brake; hold it at standstill to engage reverse (R). Gearbox **Manual** or **Auto**. Setting *Shifter* picks how Manual shifts: paddles − / +, an H-pattern stick (adds N and an R gear, R only at standstill), or a swipe (default: a quick sideways flick of the gas thumb that starts at the centre, right = up; the return to the centre is no shift). Keys Q / E and gamepad LB / RB work with all three. Braking is progressive (force ∝ pedal²; full brake 80% → 0 in about 2.3 s). The steering stays where you leave it; arcade self-centres. Engine sound is synthesised with Web Audio (`engine-sound.js`); on iPhone the ring/silent switch mutes it.
- The gauge shows scale speed: full throttle = the "gauge top speed" setting (km/h or mph). All settings are in the ⚙ menu.

Tests: `node test.mjs` (protocol), `node sim.test.mjs` (simulation).

## Controls and UI

- **Controls** (⚙ menu): *Sliders* (two thumb sliders; green centre band = straight) or *Steering wheel + pedals* (turn the wheel round its centre, 90° = full lock, self-centring; brake and gas pedals, slide down for more).
- **Engine** button: off = no drive, no lights, no sound.
- Engine sound plays in both modes; arcade uses a hidden automatic gearbox for the pitch only.
- `?` buttons open short help texts; the `?` in the top bar explains the current controls.
- The splash screen's "tap to start" is also the user gesture iOS needs before it plays audio.
