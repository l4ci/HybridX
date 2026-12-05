// Shared singletons: the drive core, the sound engine and the car session.
// Every module imports these instead of passing them around.
import { createDrive } from './drive.js';
import { EngineSound } from '../engine-sound.js';
import { cfg } from './settings.js';
import { createCarSession } from './car-session.js';
import { webBluetoothTransport } from './web-bluetooth.js';

export const $ = (id) => document.getElementById(id);

// The drive core owns the controls and the simulation. Inputs report through its hands (see drive.js).
export const drive = createDrive({ cfg });
export const sim = drive.sim;
export const engine = new EngineSound();
export const state = { engineStartAt: -1e9 };   // for the rev flare when the engine starts

export const session = createCarSession({ transport: webBluetoothTransport(navigator.bluetooth), getPacket: () => drive.packet() });
drive.onDirty = () => session.pump();            // a new frame goes out at once; the heartbeat covers the rest
