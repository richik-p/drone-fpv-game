/**
 * Records a flight as it is flown. Fed once per rendered frame with the
 * controls, and around every physics tick with the quad. Nothing is allocated
 * per tick: the tracks are typed arrays that grow by doubling.
 */

import type { Sticks } from '../sim/controller';
import type { Quad } from '../sim/quad';
import {
  FLAG_ARMED,
  FLAG_CRASHED,
  FLAG_ON_GROUND,
  Q_QUAT,
  Q_RATE,
  Q_VEL,
  Q_VOLT,
  RUN_FORMAT,
  STATE_EVERY,
  TICK_RATE,
  type Run,
  type RunEvent,
  type RunHeader,
  type RunResult,
} from './run';

/** What the game knows about a flight when it starts. The recorder fills in the rest. */
export type RunStart = Omit<RunHeader, 'format' | 'ticks' | 'fps' | 'inexact' | 'result'>;

function clampInt(v: number, lo: number, hi: number): number {
  const r = Math.round(v);
  return r < lo ? lo : r > hi ? hi : r;
}

export class RunRecorder {
  private readonly start: RunStart;
  private readonly events: RunEvent[] = [];
  private ticks = 0;
  private inexact = false;
  private frames = 0;
  private result: RunResult | null = null;

  private controlCount = 0;
  private controlTick = new Int32Array(1024);
  private controlSticks = new Float32Array(1024 * 4);
  private controlRate = new Uint16Array(1024);

  private stateCount = 0;
  private pos = new Float32Array(2048 * 3);
  private quat = new Int16Array(2048 * 4);
  private vel = new Int16Array(2048 * 3);
  private rates = new Int16Array(2048 * 3);
  private motors = new Uint8Array(2048 * 4);
  private volts = new Uint16Array(2048);
  private flags = new Uint8Array(2048);

  /** Whether the quad was armed when the simulation last finished a tick. */
  private armedAfter = false;
  /** What the quad carried when the simulation last finished a tick (kg). */
  private loadAfter = 0;
  private lastCrashed = false;

  constructor(start: RunStart) {
    this.start = start;
  }

  /** Physics ticks recorded so far. */
  get tick(): number {
    return this.ticks;
  }

  get seconds(): number {
    return this.ticks / TICK_RATE;
  }

  /**
   * Once per rendered frame, before its ticks: the controls in force from now
   * on. `sticks` must be the very values the simulation is about to be given.
   */
  frame(sticks: Sticks, inputRate: number): void {
    this.frames++;
    const n = this.controlCount;
    const s = this.controlSticks;
    const rate = clampInt(inputRate, 0, 65535);
    if (n > 0) {
      const o = (n - 1) * 4;
      const same = s[o] === sticks.roll && s[o + 1] === sticks.pitch && s[o + 2] === sticks.yaw && s[o + 3] === sticks.throttle && this.controlRate[n - 1] === rate;
      if (same) return;
      // Two changes before a tick was flown: the later one is what the simulation saw.
      if (this.controlTick[n - 1] === this.ticks) {
        s[o] = sticks.roll;
        s[o + 1] = sticks.pitch;
        s[o + 2] = sticks.yaw;
        s[o + 3] = sticks.throttle;
        this.controlRate[n - 1] = rate;
        return;
      }
    }
    if (n === this.controlTick.length) {
      this.controlTick = grow(this.controlTick, Int32Array, n * 2);
      this.controlSticks = grow(this.controlSticks, Float32Array, n * 8);
      this.controlRate = grow(this.controlRate, Uint16Array, n * 2);
    }
    const o = n * 4;
    this.controlTick[n] = this.ticks;
    this.controlSticks[o] = sticks.roll;
    this.controlSticks[o + 1] = sticks.pitch;
    this.controlSticks[o + 2] = sticks.yaw;
    this.controlSticks[o + 3] = sticks.throttle;
    this.controlRate[n] = rate;
    this.controlCount = n + 1;
  }

  /** The quad was put down at rest (the start of the flight, or a fresh drone after a loss). */
  spawn(quad: Quad, heading: number): void {
    this.events.push({ tick: this.ticks, type: 'spawn', x: quad.pos.x, y: quad.pos.y, z: quad.pos.z, heading, usedMah: quad.battery.usedMah });
    this.armedAfter = quad.armed;
    this.loadAfter = quad.load;
    // A drone put down already carrying something says so, since a fresh one carries nothing.
    if (quad.load !== 0) this.events.push({ tick: this.ticks, type: 'load', kg: quad.load });
    this.lastCrashed = false;
    // The first sample of a flight, and of every fresh drone, is the quad on its pad.
    if (this.stateCount === 0 || this.ticks % STATE_EVERY === 0) this.sample(quad, true);
  }

  /** Before a physics tick: notice arming and disarming done by the game rather than by the simulation. */
  beforeTick(quad: Quad): void {
    if (quad.armed !== this.armedAfter) {
      this.events.push({ tick: this.ticks, type: quad.armed ? 'arm' : 'disarm' });
      this.armedAfter = quad.armed;
    }
    if (quad.load !== this.loadAfter) {
      this.events.push({ tick: this.ticks, type: 'load', kg: quad.load });
      this.loadAfter = quad.load;
    }
  }

  /** After a physics tick. */
  afterTick(quad: Quad): void {
    this.ticks++;
    this.armedAfter = quad.armed;
    if (quad.crashed && !this.lastCrashed) this.note('crash', quad.crashReason ?? 'unknown');
    this.lastCrashed = quad.crashed;
    if (this.ticks % STATE_EVERY === 0) this.sample(quad, false);
  }

  /** Something worth knowing when reading the run back; it changes nothing when the run is flown again. */
  note(name: string, value?: string | number): void {
    this.events.push(value === undefined ? { tick: this.ticks, type: 'note', name } : { tick: this.ticks, type: 'note', name, value });
  }

  /** Something changed that the recording does not capture: the run can no longer be flown again exactly. */
  markInexact(): void {
    this.inexact = true;
  }

  finish(result: RunResult | null): void {
    this.result = result;
  }

  /** The run so far, as its own copy. Safe to call mid-flight (a replay from the pause menu). */
  snapshot(): Run {
    const c = this.controlCount;
    const s = this.stateCount;
    const seconds = this.ticks / TICK_RATE;
    return {
      header: {
        ...this.start,
        format: RUN_FORMAT,
        ticks: this.ticks,
        fps: seconds > 0 ? Math.round((this.frames / seconds) * 10) / 10 : 0,
        inexact: this.inexact,
        result: this.result,
      },
      events: this.events.slice(),
      controls: { count: c, tick: this.controlTick.slice(0, c), sticks: this.controlSticks.slice(0, c * 4), rate: this.controlRate.slice(0, c) },
      state: {
        count: s,
        pos: this.pos.slice(0, s * 3),
        quat: this.quat.slice(0, s * 4),
        vel: this.vel.slice(0, s * 3),
        rates: this.rates.slice(0, s * 3),
        motors: this.motors.slice(0, s * 4),
        volts: this.volts.slice(0, s),
        flags: this.flags.slice(0, s),
      },
    };
  }

  private sample(quad: Quad, replaceIfSameTick: boolean): void {
    // A spawn on a sample tick replaces the sample just taken there: the quad is on the pad now.
    let n = this.stateCount;
    if (replaceIfSameTick && n > 0 && (n - 1) * STATE_EVERY === this.ticks) n--;
    if (n === this.flags.length) {
      this.pos = grow(this.pos, Float32Array, n * 6);
      this.quat = grow(this.quat, Int16Array, n * 8);
      this.vel = grow(this.vel, Int16Array, n * 6);
      this.rates = grow(this.rates, Int16Array, n * 6);
      this.motors = grow(this.motors, Uint8Array, n * 8);
      this.volts = grow(this.volts, Uint16Array, n * 2);
      this.flags = grow(this.flags, Uint8Array, n * 2);
    }
    const p = quad.pos;
    const q = quad.quat;
    const v = quad.vel;
    this.pos[n * 3] = p.x;
    this.pos[n * 3 + 1] = p.y;
    this.pos[n * 3 + 2] = p.z;
    this.quat[n * 4] = clampInt(q.x * Q_QUAT, -32767, 32767);
    this.quat[n * 4 + 1] = clampInt(q.y * Q_QUAT, -32767, 32767);
    this.quat[n * 4 + 2] = clampInt(q.z * Q_QUAT, -32767, 32767);
    this.quat[n * 4 + 3] = clampInt(q.w * Q_QUAT, -32767, 32767);
    this.vel[n * 3] = clampInt(v.x * Q_VEL, -32767, 32767);
    this.vel[n * 3 + 1] = clampInt(v.y * Q_VEL, -32767, 32767);
    this.vel[n * 3 + 2] = clampInt(v.z * Q_VEL, -32767, 32767);
    this.rates[n * 3] = clampInt(quad.gyroDeg.roll * Q_RATE, -32767, 32767);
    this.rates[n * 3 + 1] = clampInt(quad.gyroDeg.pitch * Q_RATE, -32767, 32767);
    this.rates[n * 3 + 2] = clampInt(quad.gyroDeg.yaw * Q_RATE, -32767, 32767);
    const m = quad.fc.motorOut;
    for (let i = 0; i < 4; i++) this.motors[n * 4 + i] = quad.armed ? clampInt(m[i]! * 255, 0, 255) : 0;
    this.volts[n] = clampInt(quad.battery.voltage * Q_VOLT, 0, 65535);
    this.flags[n] = (quad.armed ? FLAG_ARMED : 0) | (quad.onGround ? FLAG_ON_GROUND : 0) | (quad.crashed ? FLAG_CRASHED : 0);
    this.stateCount = n + 1;
  }
}

function grow<T extends Int32Array | Float32Array | Int16Array | Uint16Array | Uint8Array>(a: T, make: new (n: number) => T, size: number): T {
  const b = new make(size);
  b.set(a as never);
  return b;
}
