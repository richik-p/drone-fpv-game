/**
 * A recorded flight ("run"): what the pilot did and what the drone did.
 *
 * Two tracks and a list of events:
 *
 *   controls  every change of the sticks, with the physics tick it applies
 *             from. Stored exactly as the simulation received them (32-bit
 *             floats), so the flight can be flown again tick for tick.
 *   state     50 times a second: position, attitude, velocity, body rates,
 *             motor commands, battery, flags. Packed small; this is what a
 *             replay shows and what a learner trains on.
 *   events    things that happen to the quad from outside the simulation
 *             (put on the pad, armed, disarmed), plus notes for the reader
 *             (a marker passed, a crash and its cause).
 *
 * Pure data and pure functions: no DOM, no renderer, no storage. See
 * specs/telemetry-plan.md.
 */

import type { QuadParams } from '../sim/params';
import type { ControllerConfig } from '../sim/controller';
import type { PlanRecord } from '../game/plan';
import type { WindConfig } from '../sim/world';

/** Bumped when the layout of a run changes. */
export const RUN_FORMAT = 1;
/** Physics ticks per second. */
export const TICK_RATE = 1000;
/** One state sample every this many ticks: 50 a second. */
export const STATE_EVERY = 20;
export const STATE_RATE = TICK_RATE / STATE_EVERY;

export type RunKind = 'lesson' | 'operation' | 'free';

export interface RunResult {
  completed: boolean;
  score: number | null;
  stars: number | null;
  medal: string | null;
  /** Task clock at the end (s). */
  time: number;
  /** Why it ended early, if it did. */
  reason: string | null;
}

export interface RunHeader {
  format: number;
  /** Version of the game that flew it: package version and build, e.g. "0.1.0+5e520fe". */
  game: string;
  /** Unique id of this run. */
  id: string;
  /** When it started (ISO 8601, UTC). */
  startedAt: string;
  kind: RunKind;
  /** Lesson or operation id; null in free flight. */
  task: string | null;
  /** Flight assist in operations and free flight; null in lessons, which set their own mode. */
  assist: string | null;
  /**
   * The aircraft. For a reference aircraft (flight school, and every flight
   * recorded before the workshop existed): a key of QUAD_PRESETS. For a build
   * from the workshop: the build's code, with the build itself in `build`.
   */
  quad: string;
  /** The workshop build that was flown. Absent on a reference aircraft. */
  build?: BuildRecord;
  /** "stock": the pilot was pinned to the stock five-inch by the lab's study link. Absent otherwise. */
  study?: string;
  /** What the pilot planned before an operation: where they launched from, the route they drew, their turn-back point. Absent when there was no plan. */
  plan?: PlanRecord;
  /** The flight controller's settings, as given to the simulation. */
  controller: Partial<ControllerConfig>;
  /** FPV camera uptilt (deg): what "ahead" looked like to the pilot. */
  cameraTilt: number;
  wind: WindConfig;
  batteryDrain: boolean;
  /** What the pilot was holding. */
  input: 'keyboard' | 'gamepad' | 'radio';
  /** The view the flight started in. */
  view: string;
  /** Physics ticks recorded. */
  ticks: number;
  /** Mean frames per second: the sticks were read this often. */
  fps: number;
  /**
   * True when something the recording does not capture changed during the
   * flight (a setting, a test hook). The state track is still what happened;
   * flying it again from the controls will not match.
   */
  inexact: boolean;
  result: RunResult | null;
}

/**
 * A workshop build, as flown. The flight model's numbers are stored whole, so
 * the flight can be flown again exactly whatever the catalogue says by then.
 */
export interface BuildRecord {
  airframe: string;
  /** Slot to part id. */
  parts: Record<string, string>;
  finish: string;
  /** CATALOGUE_VERSION when it was built. */
  catalogue: number;
  params: QuadParams;
  /** The video link's rule: how far the picture stayed clear, and how late it was. What the pilot saw, not what the aircraft did. */
  link: { range: number; rangeBehind: number; delayMs: number; digital: boolean; jamScale: number };
  features: { posHold: boolean; tagRange: number; hook: boolean; posHoldMax?: number; rescue?: boolean; surface?: boolean };
}

export type RunEvent =
  /** The quad was put down at rest with this much of the pack used. Applies before the tick. */
  | { tick: number; type: 'spawn'; x: number; y: number; z: number; heading: number; usedMah: number }
  /** Armed or disarmed by the game (the pilot, or the mission taking a lost drone out). Applies before the tick. */
  | { tick: number; type: 'arm' }
  | { tick: number; type: 'disarm' }
  /** What the quad carries changed (supplies taken on, or set down): its extra mass from this tick on (kg). A fresh drone carries none until told. */
  | { tick: number; type: 'load'; kg: number }
  /** For the reader only: `crash` with its cause, `checkpoint`, `marked`, `delivered`, `lost`, `view`. */
  | { tick: number; type: 'note'; name: string; value?: string | number };

export interface RunControls {
  count: number;
  /** Tick from which each record applies. */
  tick: Int32Array;
  /** Four per record: roll, pitch, yaw (-1..1), throttle (0..1). */
  sticks: Float32Array;
  /** Rate at which stick samples were arriving (Hz); the controller sizes its smoothing from it. */
  rate: Uint16Array;
}

/** Scale factors of the packed state track. */
export const Q_QUAT = 32767;
/** Velocity in cm/s. */
export const Q_VEL = 100;
/** Body rates in tenths of a degree per second. */
export const Q_RATE = 10;
/** Battery in millivolts. */
export const Q_VOLT = 1000;
export const FLAG_ARMED = 1;
export const FLAG_ON_GROUND = 2;
export const FLAG_CRASHED = 4;

export interface RunState {
  count: number;
  /** World position (m), three per sample. */
  pos: Float32Array;
  /** Attitude quaternion x, y, z, w, scaled by Q_QUAT. */
  quat: Int16Array;
  /** World velocity, scaled by Q_VEL. */
  vel: Int16Array;
  /** Body rates in pilot axes (roll, pitch, yaw; deg/s), scaled by Q_RATE. */
  rates: Int16Array;
  /** Motor commands 0..255, four per sample. */
  motors: Uint8Array;
  /** Pack voltage, scaled by Q_VOLT. */
  volts: Uint16Array;
  flags: Uint8Array;
}

export interface Run {
  header: RunHeader;
  events: RunEvent[];
  controls: RunControls;
  state: RunState;
}

/** Time of state sample `i` (s). */
export function stateTime(i: number): number {
  return (i * STATE_EVERY) / TICK_RATE;
}

/** Length of a run (s). */
export function runSeconds(run: Run): number {
  return run.header.ticks / TICK_RATE;
}

// ------------------------------------------------------------------ file format
//
//   bytes 0-3   "STKR"
//   bytes 4-7   length of the JSON part (uint32, little endian)
//   then        JSON: { header, events, sections: [[name, bytes], ...] }
//   then        the sections' bytes in that order, each as the raw little-endian
//               contents of its typed array
//
// The file is not compressed here; the caller gzips it for storage or upload.

const MAGIC = [0x53, 0x54, 0x4b, 0x52];

type Section = Int32Array | Float32Array | Int16Array | Uint16Array | Uint8Array;

function sections(run: Run): [string, Section][] {
  const c = run.controls;
  const s = run.state;
  return [
    ['controls.tick', c.tick.subarray(0, c.count)],
    ['controls.sticks', c.sticks.subarray(0, c.count * 4)],
    ['controls.rate', c.rate.subarray(0, c.count)],
    ['state.pos', s.pos.subarray(0, s.count * 3)],
    ['state.quat', s.quat.subarray(0, s.count * 4)],
    ['state.vel', s.vel.subarray(0, s.count * 3)],
    ['state.rates', s.rates.subarray(0, s.count * 3)],
    ['state.motors', s.motors.subarray(0, s.count * 4)],
    ['state.volts', s.volts.subarray(0, s.count)],
    ['state.flags', s.flags.subarray(0, s.count)],
  ];
}

export function encodeRun(run: Run): Uint8Array {
  const parts = sections(run);
  const json = new TextEncoder().encode(
    JSON.stringify({ header: run.header, events: run.events, sections: parts.map(([name, a]) => [name, a.byteLength]) }),
  );
  let size = 8 + json.byteLength;
  for (const [, a] of parts) size += a.byteLength;
  const out = new Uint8Array(size);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.byteLength, true);
  out.set(json, 8);
  let at = 8 + json.byteLength;
  for (const [, a] of parts) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), at);
    at += a.byteLength;
  }
  return out;
}

export function decodeRun(bytes: Uint8Array): Run {
  if (bytes.byteLength < 8 || MAGIC.some((m, i) => bytes[i] !== m)) throw new Error('not a Sticktime run file');
  const jsonLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
  if (8 + jsonLength > bytes.byteLength) throw new Error('run file is cut short');
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + jsonLength))) as {
    header: RunHeader;
    events: RunEvent[];
    sections: [string, number][];
  };
  if (meta.header.format !== RUN_FORMAT) throw new Error(`run file is format ${meta.header.format}; this build reads format ${RUN_FORMAT}`);
  const raw = new Map<string, ArrayBuffer>();
  let at = 8 + jsonLength;
  for (const [name, length] of meta.sections) {
    if (at + length > bytes.byteLength) throw new Error('run file is cut short');
    // Copied out, so each typed array starts on its own aligned buffer.
    raw.set(name, bytes.slice(at, at + length).buffer);
    at += length;
  }
  const get = (name: string): ArrayBuffer => {
    const b = raw.get(name);
    if (!b) throw new Error(`run file has no ${name}`);
    return b;
  };
  const tick = new Int32Array(get('controls.tick'));
  const flags = new Uint8Array(get('state.flags'));
  return {
    header: meta.header,
    events: meta.events,
    controls: { count: tick.length, tick, sticks: new Float32Array(get('controls.sticks')), rate: new Uint16Array(get('controls.rate')) },
    state: {
      count: flags.length,
      pos: new Float32Array(get('state.pos')),
      quat: new Int16Array(get('state.quat')),
      vel: new Int16Array(get('state.vel')),
      rates: new Int16Array(get('state.rates')),
      motors: new Uint8Array(get('state.motors')),
      volts: new Uint16Array(get('state.volts')),
      flags,
    },
  };
}

// ------------------------------------------------------------------ reading the state track

export interface StateSample {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  /** Speed over the ground (m/s) and vertical speed (m/s). */
  speed: number;
  climb: number;
  /** Mean motor command 0..1. */
  motor: number;
  volts: number;
  armed: boolean;
  onGround: boolean;
  crashed: boolean;
}

export function blankStateSample(): StateSample {
  return { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speed: 0, climb: 0, motor: 0, volts: 0, armed: false, onGround: false, crashed: false };
}

/**
 * The state at `seconds` into the run, interpolated between samples. A sample
 * that follows a `spawn` is not blended with the one before it: the quad was
 * moved, it did not fly there.
 */
export function sampleState(run: Run, seconds: number, out: StateSample): StateSample {
  const s = run.state;
  if (s.count === 0) return out;
  const f = Math.max(0, Math.min(s.count - 1, (seconds * TICK_RATE) / STATE_EVERY));
  const i = Math.floor(f);
  const j = Math.min(s.count - 1, i + 1);
  let t = f - i;
  // A jump of more than 3 m in a fiftieth of a second is a respawn, not flight.
  const jump = Math.hypot(s.pos[j * 3]! - s.pos[i * 3]!, s.pos[j * 3 + 1]! - s.pos[i * 3 + 1]!, s.pos[j * 3 + 2]! - s.pos[i * 3 + 2]!);
  if (jump > 3) t = t < 0.5 ? 0 : 1;
  const lerp = (a: number, b: number): number => a + (b - a) * t;
  out.x = lerp(s.pos[i * 3]!, s.pos[j * 3]!);
  out.y = lerp(s.pos[i * 3 + 1]!, s.pos[j * 3 + 1]!);
  out.z = lerp(s.pos[i * 3 + 2]!, s.pos[j * 3 + 2]!);
  // Neighbouring samples are a few degrees apart at most, so a normalised lerp is close enough.
  let dot = 0;
  for (let k = 0; k < 4; k++) dot += s.quat[i * 4 + k]! * s.quat[j * 4 + k]!;
  const sign = dot < 0 ? -1 : 1;
  const qx = s.quat[i * 4]! * (1 - t) + s.quat[j * 4]! * t * sign;
  const qy = s.quat[i * 4 + 1]! * (1 - t) + s.quat[j * 4 + 1]! * t * sign;
  const qz = s.quat[i * 4 + 2]! * (1 - t) + s.quat[j * 4 + 2]! * t * sign;
  const qw = s.quat[i * 4 + 3]! * (1 - t) + s.quat[j * 4 + 3]! * t * sign;
  const n = Math.hypot(qx, qy, qz, qw) || 1;
  out.qx = qx / n;
  out.qy = qy / n;
  out.qz = qz / n;
  out.qw = qw / n;
  const k = t < 0.5 ? i : j;
  out.speed = Math.hypot(s.vel[k * 3]!, s.vel[k * 3 + 2]!) / Q_VEL;
  out.climb = s.vel[k * 3 + 1]! / Q_VEL;
  out.motor = (s.motors[k * 4]! + s.motors[k * 4 + 1]! + s.motors[k * 4 + 2]! + s.motors[k * 4 + 3]!) / (4 * 255);
  out.volts = s.volts[k]! / Q_VOLT;
  const flags = s.flags[k]!;
  out.armed = (flags & FLAG_ARMED) !== 0;
  out.onGround = (flags & FLAG_ON_GROUND) !== 0;
  out.crashed = (flags & FLAG_CRASHED) !== 0;
  return out;
}

/** The sticks in force at `seconds` into the run: roll, pitch, yaw, throttle written to `out`. */
export function sampleSticks(run: Run, seconds: number, out: { roll: number; pitch: number; yaw: number; throttle: number }): void {
  const c = run.controls;
  const tick = seconds * TICK_RATE;
  // Binary search for the last record at or before this tick.
  let lo = 0;
  let hi = c.count - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (c.tick[mid]! <= tick) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (at < 0) {
    out.roll = out.pitch = out.yaw = out.throttle = 0;
    return;
  }
  out.roll = c.sticks[at * 4]!;
  out.pitch = c.sticks[at * 4 + 1]!;
  out.yaw = c.sticks[at * 4 + 2]!;
  out.throttle = c.sticks[at * 4 + 3]!;
}
