/**
 * Flight recorder and ghost tracks.
 *
 * The recorder is fed every physics tick (1 kHz) and keeps one sample every
 * 1/50 s in a flat Float32Array that grows by doubling, so a ten minute flight
 * is 30 000 samples (about 2 MB) and nothing is allocated per tick.
 *
 * A ghost is the pose-only version of a recording at 25 Hz, small enough to
 * keep in local storage as base64.
 */

import type { Sticks } from '../sim/controller';
import type { Quad } from '../sim/quad';
import type { QuatLike } from './math';
import type { FlightSample, Vec3 } from './types';

/** Recorder sample rate (Hz). */
export const RECORD_RATE = 50;
/** Ghost sample rate (Hz). */
export const GHOST_RATE = 25;

const STRIDE = 18;
const T = 0;
const PX = 1;
const PY = 2;
const PZ = 3;
const QX = 4;
const QY = 5;
const QZ = 6;
const QW = 7;
const VX = 8;
const VY = 9;
const VZ = 10;
const THROTTLE = 11;
const ROLL = 12;
const PITCH = 13;
const YAW = 14;
const AGL = 15;
const VOLTS = 16;
const ARMED = 17;

function blankSample(): FlightSample {
  return {
    t: 0,
    px: 0,
    py: 0,
    pz: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
    vx: 0,
    vy: 0,
    vz: 0,
    throttle: 0,
    roll: 0,
    pitch: 0,
    yaw: 0,
    agl: 0,
    volts: 0,
    armed: false,
  };
}

export class FlightRecorder {
  /** Samples per second. */
  readonly rate: number;
  /** Seconds fed to `step` since the last reset. */
  time = 0;

  private data: Float32Array;
  private n = 0;
  private acc = 0;

  /**
   * @param rate            sample rate in Hz
   * @param capacitySeconds storage reserved up front; it grows if the flight runs longer
   */
  constructor(rate: number = RECORD_RATE, capacitySeconds = 180) {
    this.rate = rate;
    this.data = new Float32Array(Math.max(16, Math.ceil(capacitySeconds * rate) + 2) * STRIDE);
  }

  /** Number of samples stored. */
  get count(): number {
    return this.n;
  }

  /** Time of the last stored sample (s), 0 when empty. */
  get duration(): number {
    return this.n > 0 ? this.data[(this.n - 1) * STRIDE + T] : 0;
  }

  reset(): void {
    this.n = 0;
    this.acc = 0;
    this.time = 0;
  }

  /**
   * Advance the recorder clock by one physics tick and store a sample when one
   * is due. Call after `quad.step()`. Returns true when a sample was stored.
   */
  step(dt: number, quad: Quad, sticks: Sticks): boolean {
    this.time += dt;
    this.acc += dt;
    const interval = 1 / this.rate;
    if (this.n > 0 && this.acc < interval - 1e-9) return false;
    this.acc = this.n === 0 ? 0 : this.acc - interval;
    const d = this.reserve();
    const o = this.n * STRIDE;
    d[o + T] = this.time;
    d[o + PX] = quad.pos.x;
    d[o + PY] = quad.pos.y;
    d[o + PZ] = quad.pos.z;
    d[o + QX] = quad.quat.x;
    d[o + QY] = quad.quat.y;
    d[o + QZ] = quad.quat.z;
    d[o + QW] = quad.quat.w;
    d[o + VX] = quad.vel.x;
    d[o + VY] = quad.vel.y;
    d[o + VZ] = quad.vel.z;
    d[o + THROTTLE] = sticks.throttle;
    d[o + ROLL] = sticks.roll;
    d[o + PITCH] = sticks.pitch;
    d[o + YAW] = sticks.yaw;
    d[o + AGL] = quad.agl;
    d[o + VOLTS] = quad.battery.displayVoltage;
    d[o + ARMED] = quad.armed ? 1 : 0;
    this.n++;
    return true;
  }

  /** Append a sample directly (synthetic flights in tests, or replays). */
  push(s: FlightSample): void {
    const d = this.reserve();
    const o = this.n * STRIDE;
    d[o + T] = s.t;
    d[o + PX] = s.px;
    d[o + PY] = s.py;
    d[o + PZ] = s.pz;
    d[o + QX] = s.qx;
    d[o + QY] = s.qy;
    d[o + QZ] = s.qz;
    d[o + QW] = s.qw;
    d[o + VX] = s.vx;
    d[o + VY] = s.vy;
    d[o + VZ] = s.vz;
    d[o + THROTTLE] = s.throttle;
    d[o + ROLL] = s.roll;
    d[o + PITCH] = s.pitch;
    d[o + YAW] = s.yaw;
    d[o + AGL] = s.agl;
    d[o + VOLTS] = s.volts;
    d[o + ARMED] = s.armed ? 1 : 0;
    this.n++;
    if (s.t > this.time) this.time = s.t;
  }

  /** Read sample `i` into `out` (a new object when omitted). */
  get(i: number, out: FlightSample = blankSample()): FlightSample {
    const d = this.data;
    const o = i * STRIDE;
    out.t = d[o + T];
    out.px = d[o + PX];
    out.py = d[o + PY];
    out.pz = d[o + PZ];
    out.qx = d[o + QX];
    out.qy = d[o + QY];
    out.qz = d[o + QZ];
    out.qw = d[o + QW];
    out.vx = d[o + VX];
    out.vy = d[o + VY];
    out.vz = d[o + VZ];
    out.throttle = d[o + THROTTLE];
    out.roll = d[o + ROLL];
    out.pitch = d[o + PITCH];
    out.yaw = d[o + YAW];
    out.agl = d[o + AGL];
    out.volts = d[o + VOLTS];
    out.armed = d[o + ARMED] > 0.5;
    return out;
  }

  /** The whole recording as objects. Allocates; meant for export and debugging. */
  samples(): FlightSample[] {
    const out: FlightSample[] = [];
    for (let i = 0; i < this.n; i++) out.push(this.get(i));
    return out;
  }

  // Column accessors, so metric code can scan a recording without building objects.
  t(i: number): number {
    return this.data[i * STRIDE + T];
  }
  px(i: number): number {
    return this.data[i * STRIDE + PX];
  }
  py(i: number): number {
    return this.data[i * STRIDE + PY];
  }
  pz(i: number): number {
    return this.data[i * STRIDE + PZ];
  }
  qx(i: number): number {
    return this.data[i * STRIDE + QX];
  }
  qy(i: number): number {
    return this.data[i * STRIDE + QY];
  }
  qz(i: number): number {
    return this.data[i * STRIDE + QZ];
  }
  qw(i: number): number {
    return this.data[i * STRIDE + QW];
  }
  vx(i: number): number {
    return this.data[i * STRIDE + VX];
  }
  vy(i: number): number {
    return this.data[i * STRIDE + VY];
  }
  vz(i: number): number {
    return this.data[i * STRIDE + VZ];
  }
  throttle(i: number): number {
    return this.data[i * STRIDE + THROTTLE];
  }
  roll(i: number): number {
    return this.data[i * STRIDE + ROLL];
  }
  pitch(i: number): number {
    return this.data[i * STRIDE + PITCH];
  }
  yaw(i: number): number {
    return this.data[i * STRIDE + YAW];
  }
  agl(i: number): number {
    return this.data[i * STRIDE + AGL];
  }
  volts(i: number): number {
    return this.data[i * STRIDE + VOLTS];
  }
  armed(i: number): boolean {
    return this.data[i * STRIDE + ARMED] > 0.5;
  }

  /**
   * Pose-only copy of the recording for ghost replay. Ghost time 0 is the
   * first recorded sample.
   */
  toGhost(rate: number = GHOST_RATE): GhostTrack {
    const stride = Math.max(1, Math.round(this.rate / rate));
    const count = this.n === 0 ? 0 : Math.floor((this.n - 1) / stride) + 1;
    const data = new Float32Array(count * GHOST_STRIDE);
    const d = this.data;
    for (let k = 0; k < count; k++) {
      const o = k * stride * STRIDE;
      const g = k * GHOST_STRIDE;
      data[g] = d[o + PX];
      data[g + 1] = d[o + PY];
      data[g + 2] = d[o + PZ];
      data[g + 3] = d[o + QX];
      data[g + 4] = d[o + QY];
      data[g + 5] = d[o + QZ];
      data[g + 6] = d[o + QW];
    }
    return { rate: this.rate / stride, count, data };
  }

  private reserve(): Float32Array {
    if ((this.n + 1) * STRIDE > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    return this.data;
  }
}

// ------------------------------------------------------------------ ghosts

/** Floats per ghost sample: px, py, pz, qx, qy, qz, qw. */
export const GHOST_STRIDE = 7;

export interface GhostTrack {
  /** Samples per second. */
  rate: number;
  /** Number of poses. */
  count: number;
  /** `count * 7` floats: px, py, pz, qx, qy, qz, qw. */
  data: Float32Array;
}

/** Length of a ghost in seconds. */
export function ghostDuration(track: GhostTrack): number {
  return track.count > 1 ? (track.count - 1) / track.rate : 0;
}

/**
 * Pose of the ghost at time `t` (s from its first sample): linear
 * interpolation of position, normalised linear interpolation of attitude.
 * Outside the track the pose is clamped to the nearest end and the function
 * returns false, so the caller can hide the ghost once it has finished.
 */
export function sampleGhost(track: GhostTrack, t: number, outPos: Vec3, outQuat: QuatLike): boolean {
  const n = track.count;
  if (n <= 0 || !(track.rate > 0)) return false;
  const d = track.data;
  const f = t * track.rate;
  let inside = true;
  let i = Math.floor(f);
  let u = f - i;
  if (!(f >= 0)) {
    i = 0;
    u = 0;
    inside = false;
  } else if (i >= n - 1) {
    inside = f <= n - 1;
    i = n - 1;
    u = 0;
  }
  const a = i * GHOST_STRIDE;
  if (u === 0) {
    outPos.x = d[a];
    outPos.y = d[a + 1];
    outPos.z = d[a + 2];
    outQuat.x = d[a + 3];
    outQuat.y = d[a + 4];
    outQuat.z = d[a + 5];
    outQuat.w = d[a + 6];
    return inside;
  }
  const b = a + GHOST_STRIDE;
  outPos.x = d[a] + (d[b] - d[a]) * u;
  outPos.y = d[a + 1] + (d[b + 1] - d[a + 1]) * u;
  outPos.z = d[a + 2] + (d[b + 2] - d[a + 2]) * u;
  // Take the short way round: q and -q are the same attitude.
  const dot = d[a + 3] * d[b + 3] + d[a + 4] * d[b + 4] + d[a + 5] * d[b + 5] + d[a + 6] * d[b + 6];
  const s = dot < 0 ? -1 : 1;
  let x = d[a + 3] + (d[b + 3] * s - d[a + 3]) * u;
  let y = d[a + 4] + (d[b + 4] * s - d[a + 4]) * u;
  let z = d[a + 5] + (d[b + 5] * s - d[a + 5]) * u;
  let w = d[a + 6] + (d[b + 6] * s - d[a + 6]) * u;
  const len = Math.sqrt(x * x + y * y + z * z + w * w);
  if (len > 1e-9) {
    x /= len;
    y /= len;
    z /= len;
    w /= len;
  } else {
    x = y = z = 0;
    w = 1;
  }
  outQuat.x = x;
  outQuat.y = y;
  outQuat.z = z;
  outQuat.w = w;
  return true;
}

// Storage format: little-endian Float32 values, base64 encoded.
//   [0] GHOST_MAGIC   [1] rate (Hz)   [2] count   then count * 7 pose floats.
const GHOST_MAGIC = 7101;
const GHOST_HEADER = 3;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();

/** Base64 without btoa or Buffer, so it runs the same in a browser and under Node. */
export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let chunk = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    chunk += B64[b0 >> 2] + B64[((b0 & 3) << 4) | (b1 >> 4)];
    chunk += i + 1 < bytes.length ? B64[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    chunk += i + 2 < bytes.length ? B64[b2 & 63] : '=';
    if (chunk.length >= 8192) {
      parts.push(chunk);
      chunk = '';
    }
  }
  parts.push(chunk);
  return parts.join('');
}

/** Inverse of `bytesToBase64`. Returns null for anything that is not valid base64. */
export function base64ToBytes(s: string): Uint8Array | null {
  const len = s.length;
  if (len === 0 || len % 4 !== 0) return null;
  let pad = 0;
  if (s.charCodeAt(len - 1) === 61) pad++;
  if (s.charCodeAt(len - 2) === 61) pad++;
  const out = new Uint8Array((len / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    let v = 0;
    for (let k = 0; k < 4; k++) {
      const c = s.charCodeAt(i + k);
      let six: number;
      if (c === 61 && i + k >= len - pad) six = 0;
      else if (c < 128 && B64_LOOKUP[c] >= 0) six = B64_LOOKUP[c];
      else return null;
      v = (v << 6) | six;
    }
    if (o < out.length) out[o++] = (v >> 16) & 255;
    if (o < out.length) out[o++] = (v >> 8) & 255;
    if (o < out.length) out[o++] = v & 255;
  }
  return out;
}

/** Serialise a ghost for storage. */
export function encodeGhost(track: GhostTrack): string {
  const count = Math.max(0, Math.min(track.count, Math.floor(track.data.length / GHOST_STRIDE)));
  const floats = GHOST_HEADER + count * GHOST_STRIDE;
  const bytes = new Uint8Array(floats * 4);
  const view = new DataView(bytes.buffer);
  view.setFloat32(0, GHOST_MAGIC, true);
  view.setFloat32(4, track.rate, true);
  view.setFloat32(8, count, true);
  for (let i = 0; i < count * GHOST_STRIDE; i++) view.setFloat32((GHOST_HEADER + i) * 4, track.data[i], true);
  return bytesToBase64(bytes);
}

/** Parse a stored ghost. Returns null if the string is missing, damaged or from another format. */
export function decodeGhost(s: string | null | undefined): GhostTrack | null {
  if (typeof s !== 'string' || s.length === 0) return null;
  const bytes = base64ToBytes(s);
  if (!bytes || bytes.length < GHOST_HEADER * 4 || bytes.length % 4 !== 0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getFloat32(0, true) !== GHOST_MAGIC) return null;
  const rate = view.getFloat32(4, true);
  const count = view.getFloat32(8, true);
  if (!(rate > 0) || !Number.isFinite(rate) || !Number.isInteger(count) || count < 0) return null;
  if (bytes.length !== (GHOST_HEADER + count * GHOST_STRIDE) * 4) return null;
  const data = new Float32Array(count * GHOST_STRIDE);
  for (let i = 0; i < data.length; i++) {
    const v = view.getFloat32((GHOST_HEADER + i) * 4, true);
    if (!Number.isFinite(v)) return null;
    data[i] = v;
  }
  return { rate, count, data };
}
