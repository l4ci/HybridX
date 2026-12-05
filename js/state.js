// Shared singletons: the drive core, the sound engine and the car link.
// Every module imports these instead of passing them around.
import { createDrive } from './drive.js';
import { EngineSound } from '../engine-sound.js';
import { cfg } from './settings.js';
import { Ble } from './ble.js';

export const $ = (id) => document.getElementById(id);

// The drive core owns the controls and the simulation. Inputs report through its hands (see drive.js).
export const drive = createDrive({ cfg });
export const sim = drive.sim;   // read by the gearbox UI until the gearbox gets its own module
export const engine = new EngineSound();
export const state = { engineStartAt: -1e9 };   // for the rev flare when the engine starts

export const ble = new Ble({ getPacket: () => drive.packet() });
drive.onDirty = () => ble.pump();               // a new frame goes out at once; the heartbeat covers the rest
