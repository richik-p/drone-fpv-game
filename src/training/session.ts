/**
 * One attempt at one lesson.
 *
 * The session is a small state machine driven once per physics tick, after
 * `quad.step()`. It owns the run clock, works through the lesson's objectives
 * in order, watches for gate passes, misses, landings, tricks and crashes,
 * keeps the HUD state up to date, and when the run ends builds the result
 * with medals and coaching.
 *
 * It does not move the quad and does not touch the world's colliders: the
 * game resets the quad after a crash (see `respawnPose` / `notifyRespawn`)
 * and registers the layout with `addLayoutColliders`.
 *
 * Rules worth knowing:
 *
 * - The run clock starts when the quad is armed and never pauses, so waiting
 *   for a respawn costs time.
 * - A gates objective with `laps > 1` treats the first gate of its order as a
 *   start/finish line. The lap clock starts at the first pass of that gate
 *   and every later pass closes a lap, so N laps take N * gates + 1 passes and
 *   every lap covers the same ground. With `laps === 1` the objective ends at
 *   the last gate and no lap time is recorded.
 * - A landing is: on the ground, upright, inside the pad radius, slower than
 *   0.3 m/s, for 0.6 s, after having been in the air during the objective.
 * - Under the 'respawn' policy a crash is counted, clears the progress that
 *   has to be continuous (a continuous hover, a trick count, air time), and
 *   the run goes on once the game has reset the quad. The sixth crash ends
 *   the run. A flat battery always ends the run.
 * - Dropping the quad from height with the motors off counts as a crash.
 *
 * Nothing is allocated per tick in the steady state: the HUD is mutated in
 * place and its strings are rebuilt only when the displayed value changes.
 */

import type { Sticks } from '../sim/controller';
import type { Quad } from '../sim/quad';
import { tipsFor } from './coaching';
import { classifyGateCrossing, resolveLayout, SPAWN_HEIGHT, type HeightSource } from './layout';
import { clamp, quatHeading, quatUpY, RAD2DEG, wrapPi, type QuatLike } from './math';
import {
  AIRBORNE_AGL,
  emptyLog,
  evaluateLessonMetrics,
  lowestMedal,
  metricScore,
  type HoverWindow,
  type SessionLog,
} from './metrics';
import { FlightRecorder, GHOST_RATE, RECORD_RATE, sampleGhost, type GhostTrack } from './recorder';
import { TrickDetector } from './tricks';
import type {
  HudMessage,
  LessonDef,
  LessonResult,
  Medal,
  Objective,
  ResolvedLayout,
  SessionHud,
  TrickKind,
  Vec3,
} from './types';

/** A landing must be slower than this (m/s)... */
export const LAND_MAX_SPEED = 0.3;
/** ...for this long (s). */
export const LAND_HOLD_TIME = 0.6;
/** Under the 'respawn' policy the run ends on the crash after this many respawns. */
export const MAX_RESPAWNS = 5;
/** Ground impact speed that counts as a crash when the motors are off (m/s). */
export const HARD_DROP_SPEED = 5;

const BOUNCE_GAP = 1.0;
const GROUND_GRACE = 0.05;
const TAKEOFF_MAX_VSPEED = 2.5;
const TAKEOFF_MIN_UP = Math.cos((40 * Math.PI) / 180);
const LANDED_MIN_UP = 0.7;
const WARN_COOLDOWN = 1.0;
const RESPAWN_DISTANCES = [6, 9, 12, 4];
const RESPAWN_CLEARANCE = 2.0;

const ARM_TEXT = 'Arm with the throttle at zero';

const TRICK_TEXT: Record<TrickKind, string> = {
  roll: 'Roll through 360 degrees',
  flip: 'Flip through 360 degrees',
  loop: 'Fly a loop',
  splitS: 'Fly a split-S',
  yawSpin: 'Spin through 360 degrees on yaw',
};

const TRICK_NOUN: Record<TrickKind, string> = {
  roll: 'Rolls',
  flip: 'Flips',
  loop: 'Loops',
  splitS: 'Split-S turns',
  yawSpin: 'Yaw spins',
};

function crashText(reason: Quad['crashReason']): string {
  switch (reason) {
    case 'obstacle':
      return 'Hit an obstacle';
    case 'ground':
      return 'Hit the ground too hard';
    case 'flipped':
      return 'Upside down on the ground';
    case 'battery':
      return 'Battery empty';
    case 'water':
      return 'Went into the water';
    case 'tree':
      return 'Hit a tree';
    default:
      return 'Crashed';
  }
}

export interface SessionOptions {
  /** A stored run to race against. The session only carries it; see `ghostPose`. */
  ghost?: GhostTrack | null;
}

export class Session {
  readonly lesson: LessonDef;
  readonly layout: ResolvedLayout;
  /** Mutated in place every step. */
  readonly hud: SessionHud;
  readonly recorder: FlightRecorder;
  /** The event log the metrics are computed from. */
  readonly log: SessionLog;
  /** The ghost passed to the constructor, if any. */
  readonly ghost: GhostTrack | null;
  /** Set when `hud.phase` becomes 'finished'. */
  result: LessonResult | null = null;

  private readonly world: HeightSource;
  private readonly tricks = new TrickDetector();
  private readonly targetA: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly targetB: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly lapHud: NonNullable<SessionHud['lap']> = { current: 1, total: 1, last: null, best: null };
  private readonly message: HudMessage = { text: '', kind: 'info', until: 0 };

  private timer = 0;
  private objIndex = 0;
  private awaiting = false;
  private respawns = 0;
  private lastGate = -1;
  private warnedTime = false;
  private dropUntil = 0;

  private hasPrev = false;
  private prevX = 0;
  private prevY = 0;
  private prevZ = 0;

  private wasGrounded = true;
  private lastGroundT = -1;
  private touchdownT = -1;

  // State of the current objective.
  private held = 0;
  private yawAcc = 0;
  private yawPrev = 0;
  private yawValid = false;
  private hoverWin: HoverWindow | null = null;
  private gateStep = 0;
  private gateTotal = 0;
  private gateNoun = 'gate';
  private lapStart = -1;
  private lapsDone = 0;
  private missUntil = 0;
  private wrongUntil = 0;
  private landRest = 0;
  private offPadRest = 0;
  private offPadWarned = false;
  private trickCount = 0;
  private airTime = 0;
  private textKeyA = -1;
  private textKeyB = -1;

  constructor(lesson: LessonDef, world: HeightSource, opts: SessionOptions = {}) {
    this.lesson = lesson;
    this.world = world;
    this.layout = resolveLayout(lesson.layout, world);
    // Reserve the whole time limit up front so the recorder never grows mid-flight.
    this.recorder = new FlightRecorder(RECORD_RATE, Math.min(Math.max(lesson.timeLimit, 10) + 5, 900));
    this.log = emptyLog();
    this.ghost = opts.ghost ?? null;
    this.hud = {
      phase: 'ready',
      objectiveText: ARM_TEXT,
      progressText: '',
      progress: 0,
      objectiveIndex: 0,
      objectiveCount: lesson.objectives.length,
      timer: 0,
      lap: null,
      target: null,
      nextTarget: null,
      activeGate: -1,
      nextGate: -1,
      activeZone: -1,
      activePad: -1,
      inZone: false,
      crashes: 0,
      message: null,
    };
    if (lesson.objectives.length > 0) {
      this.enterObjective(0);
      // Until the pilot arms, the only instruction is to arm.
      this.hud.objectiveText = ARM_TEXT;
    }
  }

  /** The objective being worked on, or null once the run has finished. */
  get objective(): Objective | null {
    return this.hud.phase === 'finished' ? null : (this.lesson.objectives[this.objIndex] ?? null);
  }

  /** Run clock in seconds (starts at arm). */
  get time(): number {
    return this.timer;
  }

  /** True between a crash under the 'respawn' policy and `notifyRespawn()`. */
  get awaitingRespawn(): boolean {
    return this.awaiting;
  }

  /** Call once per physics tick, after `quad.step()`. */
  step(dt: number, quad: Quad, sticks: Sticks): void {
    const hud = this.hud;
    if (hud.phase === 'finished') return;
    const objectives = this.lesson.objectives;
    if (hud.phase === 'ready') {
      if (!quad.armed) return;
      hud.phase = 'flying';
      if (objectives.length === 0) {
        this.finish(true, null);
        return;
      }
      hud.objectiveText = this.objectiveText(objectives[this.objIndex]);
    }

    this.timer += dt;
    hud.timer = this.timer;
    this.recorder.step(dt, quad, sticks);
    this.tricks.step(dt, quad);
    this.log.batteryPct = quad.battery.soc * 100;
    if (hud.message !== null && this.timer >= hud.message.until) hud.message = null;

    // ----- ground contact: a touchdown is the first contact of a spell on the ground
    const grounded = quad.onGround;
    if (grounded) {
      if (!this.wasGrounded && (this.touchdownT < 0 || this.timer - this.lastGroundT > BOUNCE_GAP)) {
        this.touchdownT = this.timer;
      }
      this.lastGroundT = this.timer;
    }
    this.wasGrounded = grounded;

    // ----- crashes
    if (this.awaiting) {
      if (quad.crashed) {
        if (this.timer >= this.lesson.timeLimit) this.finish(false, 'Out of time', 'timeout');
        return;
      }
      // The quad has been reset without anyone telling us.
      this.notifyRespawn();
    }
    if (quad.crashed) {
      this.onCrash(quad.crashReason);
      return;
    }
    if (!quad.armed && quad.lastImpact > HARD_DROP_SPEED && this.timer >= this.dropUntil) {
      this.dropUntil = this.timer + 1;
      if (this.onHardDrop()) return;
    }

    // ----- time limit
    const left = this.lesson.timeLimit - this.timer;
    if (left <= 0) {
      this.finish(false, 'Out of time', 'timeout');
      return;
    }
    if (!this.warnedTime && left <= 10 && this.lesson.timeLimit >= 30) {
      this.warnedTime = true;
      this.say('10 seconds left', 'warn', 3);
    }

    // ----- current objective
    const obj = objectives[this.objIndex];
    let trick = this.tricks.poll();
    while (trick !== null) {
      if (obj.type === 'trick' && trick === obj.trick) this.trickCount++;
      trick = this.tricks.poll();
    }

    const pos = quad.pos;
    let done = false;
    switch (obj.type) {
      case 'arm':
        done = quad.armed;
        break;

      case 'takeoff': {
        const agl = quad.agl > 0 ? quad.agl : 0;
        hud.progress = clamp(agl / obj.agl, 0, 1);
        const coarse = obj.agl >= 5;
        const key = Math.round(coarse ? agl : agl * 10);
        if (key !== this.textKeyA) {
          this.textKeyA = key;
          hud.progressText = coarse ? `${key} / ${obj.agl.toFixed(0)} m` : `${(key / 10).toFixed(1)} / ${obj.agl.toFixed(1)} m`;
        }
        done =
          quad.armed &&
          quad.agl >= obj.agl &&
          Math.abs(quad.vel.y) <= TAKEOFF_MAX_VSPEED &&
          quatUpY(quad.quat) >= TAKEOFF_MIN_UP;
        break;
      }

      case 'hover': {
        const z = this.layout.zones[obj.zone];
        const dx = pos.x - z.x;
        const dz = pos.z - z.z;
        const inside = dx * dx + dz * dz <= z.radius * z.radius && Math.abs(pos.y - z.cy) <= z.halfHeight;
        hud.inZone = inside;
        const yawNeed = obj.yawDeg ?? 0;
        if (inside) {
          if (this.hoverWin === null) {
            this.hoverWin = {
              zone: obj.zone,
              t0: this.timer,
              t1: this.timer,
              cx: z.x,
              cy: z.cy,
              cz: z.z,
              radius: z.radius,
              halfHeight: z.halfHeight,
            };
            this.log.hovers.push(this.hoverWin);
          }
          this.held += dt;
          if (yawNeed > 0) {
            const h = quatHeading(quad.quat);
            if (this.yawValid) this.yawAcc += wrapPi(h - this.yawPrev);
            this.yawPrev = h;
            this.yawValid = true;
          }
        } else {
          this.yawValid = false;
          if (obj.continuous) {
            this.held = 0;
            this.yawAcc = 0;
          }
        }
        if (this.hoverWin !== null) this.hoverWin.t1 = this.timer;
        const yawDone = Math.abs(this.yawAcc) * RAD2DEG;
        const timePart = clamp(this.held / obj.seconds, 0, 1);
        hud.progress = yawNeed > 0 ? Math.min(timePart, clamp(yawDone / yawNeed, 0, 1)) : timePart;
        const keyA = Math.floor(Math.min(this.held, obj.seconds) * 10);
        const keyB = yawNeed > 0 ? Math.floor(Math.min(yawDone, yawNeed) / 5) : 0;
        if (keyA !== this.textKeyA || keyB !== this.textKeyB) {
          this.textKeyA = keyA;
          this.textKeyB = keyB;
          const time = `${(keyA / 10).toFixed(1)} / ${obj.seconds.toFixed(1)} s`;
          hud.progressText = yawNeed > 0 ? `${time}, yaw ${keyB * 5} / ${yawNeed} deg` : time;
        }
        done = this.held >= obj.seconds && yawDone >= yawNeed;
        break;
      }

      case 'gates': {
        if (this.hasPrev) {
          const len = obj.order.length;
          const gi = obj.order[this.gateStep % len];
          const crossing = classifyGateCrossing(
            this.layout.gates[gi],
            this.prevX,
            this.prevY,
            this.prevZ,
            pos.x,
            pos.y,
            pos.z,
          );
          if (crossing === 'pass') {
            this.onGatePass(obj, gi);
            done = this.gateStep >= this.gateTotal;
          } else if (crossing === 'miss') {
            if (this.timer >= this.missUntil) {
              this.missUntil = this.timer + WARN_COOLDOWN;
              this.log.gatesMissed++;
              this.say(`Missed the ${this.gateNoun}. Go round and fly it again.`, 'warn', 3);
            }
          } else if (crossing === 'wrongWay') {
            if (this.timer >= this.wrongUntil) {
              this.wrongUntil = this.timer + WARN_COOLDOWN;
              this.say(`Wrong way through the ${this.gateNoun}.`, 'warn', 3);
            }
          }
        }
        break;
      }

      case 'land': {
        const pad = this.layout.pads[obj.pad];
        const dx = pos.x - pad.x;
        const dz = pos.z - pad.z;
        const distSq = dx * dx + dz * dz;
        const v = quad.vel;
        const still =
          this.touchdownT >= 0 &&
          this.timer - this.lastGroundT <= GROUND_GRACE &&
          v.x * v.x + v.y * v.y + v.z * v.z <= LAND_MAX_SPEED * LAND_MAX_SPEED &&
          quatUpY(quad.quat) >= LANDED_MIN_UP;
        if (still && distSq <= pad.radius * pad.radius) {
          this.landRest += dt;
          this.offPadRest = 0;
          if (this.landRest >= LAND_HOLD_TIME) {
            this.log.landings.push({
              pad: obj.pad,
              touchdownT: this.touchdownT,
              restT: this.timer,
              offset: Math.sqrt(distSq),
              batteryPct: this.log.batteryPct,
            });
            done = true;
          }
        } else {
          this.landRest = 0;
          if (still) {
            this.offPadRest += dt;
            if (this.offPadRest >= LAND_HOLD_TIME && !this.offPadWarned) {
              this.offPadWarned = true;
              this.say('You are down outside the pad. Lift off and land on it.', 'warn', 4);
            }
          } else {
            this.offPadRest = 0;
            if (!grounded) this.offPadWarned = false;
          }
        }
        hud.progress = clamp(this.landRest / LAND_HOLD_TIME, 0, 1);
        const key = this.landRest > 0 ? 1 : 0;
        if (key !== this.textKeyA) {
          this.textKeyA = key;
          hud.progressText = key === 1 ? 'Hold still' : '';
        }
        break;
      }

      case 'trick': {
        hud.progress = clamp(this.trickCount / obj.count, 0, 1);
        if (this.trickCount !== this.textKeyA) {
          this.textKeyA = this.trickCount;
          hud.progressText = `${TRICK_NOUN[obj.trick]}: ${Math.min(this.trickCount, obj.count)} / ${obj.count}`;
        }
        done = this.trickCount >= obj.count;
        break;
      }

      case 'airtime': {
        if (quad.armed && !grounded && quad.agl > AIRBORNE_AGL) this.airTime += dt;
        hud.progress = clamp(this.airTime / obj.seconds, 0, 1);
        const key = Math.floor(Math.min(this.airTime, obj.seconds) * 10);
        if (key !== this.textKeyA) {
          this.textKeyA = key;
          hud.progressText = `${(key / 10).toFixed(1)} / ${obj.seconds.toFixed(1)} s`;
        }
        done = this.airTime >= obj.seconds;
        break;
      }

      case 'disarm':
        done = !quad.armed && this.lastGroundT >= 0 && this.timer - this.lastGroundT <= GROUND_GRACE;
        break;
    }

    this.prevX = pos.x;
    this.prevY = pos.y;
    this.prevZ = pos.z;
    this.hasPrev = true;

    if (done) this.advance();
  }

  /**
   * Where the game should put the quad after a crash: the start pad, or on
   * the ground a few metres before the last gate passed, facing through it.
   */
  respawnPose(): { x: number; y: number; z: number; heading: number } {
    const L = this.layout;
    if (this.lastGate >= 0) {
      const g = L.gates[this.lastGate];
      const bx = Math.sin(g.heading);
      const bz = Math.cos(g.heading);
      for (const d of RESPAWN_DISTANCES) {
        const x = g.cx + bx * d;
        const z = g.cz + bz * d;
        if (this.isClear(x, z)) return { x, y: this.world.heightAt(x, z) + SPAWN_HEIGHT, z, heading: g.heading };
      }
    }
    return { x: L.spawn.x, y: L.spawn.y, z: L.spawn.z, heading: L.spawn.heading };
  }

  /** The game calls this after it has reset the quad following a crash. */
  notifyRespawn(): void {
    if (this.hud.phase !== 'flying') return;
    this.awaiting = false;
    this.hasPrev = false;
    this.wasGrounded = true;
    this.touchdownT = -1;
    this.landRest = 0;
    this.offPadRest = 0;
    this.offPadWarned = false;
    this.yawValid = false;
    this.tricks.reset();
  }

  /** The pilot quit. Ends the run without a medal. */
  abort(reason: string): void {
    if (this.hud.phase === 'finished') return;
    this.finish(false, reason, 'abort');
  }

  /** Pose track of this run so far, for saving as a personal best. */
  ghostTrack(): GhostTrack {
    return this.recorder.toGhost(GHOST_RATE);
  }

  /**
   * Pose of the ghost passed to the constructor at the current run clock.
   * Returns false when there is no ghost or it has already finished.
   */
  ghostPose(outPos: Vec3, outQuat: QuatLike): boolean {
    if (this.ghost === null || this.hud.phase === 'ready') return false;
    return sampleGhost(this.ghost, this.timer, outPos, outQuat);
  }

  // ------------------------------------------------------------------ internals

  private say(text: string, kind: HudMessage['kind'], seconds: number): void {
    this.message.text = text;
    this.message.kind = kind;
    this.message.until = this.timer + seconds;
    this.hud.message = this.message;
  }

  private objectiveText(o: Objective): string {
    switch (o.type) {
      case 'arm':
        return ARM_TEXT;
      case 'takeoff':
        return `Climb to ${o.agl >= 5 ? o.agl.toFixed(0) : o.agl.toFixed(1)} m and steady it`;
      case 'hover':
        return o.yawDeg ? `Hold the hover box and yaw through ${o.yawDeg} degrees` : 'Hold inside the hover box';
      case 'gates':
        if (o.laps > 1) return 'Fly the course';
        return o.order.length > 1 ? `Fly through the ${this.gateNoun}s in order` : `Fly through the ${this.gateNoun}`;
      case 'land':
        return 'Land on the pad';
      case 'trick':
        return TRICK_TEXT[o.trick];
      case 'airtime':
        return 'Stay in the air';
      case 'disarm':
        return 'Disarm';
    }
  }

  private enterObjective(index: number): void {
    const hud = this.hud;
    const o = this.lesson.objectives[index];
    this.objIndex = index;
    hud.objectiveIndex = index;

    this.held = 0;
    this.yawAcc = 0;
    this.yawValid = false;
    this.hoverWin = null;
    this.gateStep = 0;
    this.gateTotal = 0;
    this.lapStart = -1;
    this.lapsDone = 0;
    this.landRest = 0;
    this.offPadRest = 0;
    this.offPadWarned = false;
    this.trickCount = 0;
    this.airTime = 0;
    this.textKeyA = -1;
    this.textKeyB = -1;
    // A landing has to follow a touchdown made while the land objective is active.
    this.touchdownT = -1;

    hud.progress = 0;
    hud.progressText = '';
    hud.inZone = false;
    hud.activeZone = -1;
    hud.activePad = -1;
    hud.lap = null;

    if (o.type === 'gates') {
      const len = o.order.length;
      this.gateTotal = o.laps > 1 ? o.laps * len + 1 : len;
      let markers = true;
      for (let k = 0; k < len; k++) if (this.layout.gates[o.order[k]].kind !== 'checkpoint') markers = false;
      this.gateNoun = markers ? 'marker' : 'gate';
      if (o.laps > 1) {
        this.lapHud.current = 1;
        this.lapHud.total = o.laps;
        this.lapHud.last = null;
        this.lapHud.best = null;
        hud.lap = this.lapHud;
      }
      this.refreshGateText(o);
    } else if (o.type === 'hover') {
      hud.activeZone = o.zone;
    } else if (o.type === 'land') {
      hud.activePad = o.pad;
    }
    hud.objectiveText = this.objectiveText(o);
    this.refreshTargets();
  }

  private advance(): void {
    const next = this.objIndex + 1;
    if (next >= this.lesson.objectives.length) {
      this.hud.progress = 1;
      this.finish(true, null);
      return;
    }
    this.enterObjective(next);
  }

  private onGatePass(o: Extract<Objective, { type: 'gates' }>, gate: number): void {
    const len = o.order.length;
    const passed = this.gateStep;
    this.gateStep++;
    this.lastGate = gate;
    this.log.gatesPassed++;
    if (o.laps > 1 && passed % len === 0) {
      if (this.lapStart < 0) {
        this.lapStart = this.timer;
      } else {
        const lap = this.timer - this.lapStart;
        this.lapStart = this.timer;
        this.lapsDone++;
        this.log.lapTimes.push(lap);
        this.lapHud.last = lap;
        if (this.lapHud.best === null || lap < this.lapHud.best) this.lapHud.best = lap;
        this.lapHud.current = Math.min(this.lapsDone + 1, o.laps);
        this.say(`Lap ${this.lapsDone}: ${lap.toFixed(2)} s`, 'info', 3);
      }
    }
    this.hud.progress = clamp(this.gateStep / this.gateTotal, 0, 1);
    this.refreshGateText(o);
    this.refreshTargets();
  }

  private refreshGateText(o: Extract<Objective, { type: 'gates' }>): void {
    const len = o.order.length;
    if (o.laps > 1) {
      const lap = Math.min(this.lapsDone + 1, o.laps);
      const k = this.gateStep % len;
      if (this.gateStep === 0) this.hud.progressText = `Lap 1 / ${o.laps}, start line`;
      else if (k === 0) this.hud.progressText = `Lap ${lap} / ${o.laps}, finish line`;
      else this.hud.progressText = `Lap ${lap} / ${o.laps}, gate ${k + 1} / ${len}`;
    } else {
      this.hud.progressText = `Gate ${Math.min(this.gateStep + 1, len)} / ${len}`;
    }
  }

  /** Write the world position an objective points at. Returns false if it has none. */
  private writeTarget(o: Objective, gateStep: number, out: Vec3): boolean {
    const L = this.layout;
    if (o.type === 'gates') {
      const g = L.gates[o.order[gateStep % o.order.length]];
      out.x = g.cx;
      out.y = g.cy;
      out.z = g.cz;
      return true;
    }
    if (o.type === 'hover') {
      const z = L.zones[o.zone];
      out.x = z.x;
      out.y = z.cy;
      out.z = z.z;
      return true;
    }
    if (o.type === 'land') {
      const p = L.pads[o.pad];
      out.x = p.x;
      out.y = p.y;
      out.z = p.z;
      return true;
    }
    return false;
  }

  private refreshTargets(): void {
    const hud = this.hud;
    const objectives = this.lesson.objectives;
    const o = objectives[this.objIndex];
    hud.target = this.writeTarget(o, this.gateStep, this.targetA) ? this.targetA : null;
    hud.activeGate = o.type === 'gates' ? o.order[this.gateStep % o.order.length] : -1;
    hud.nextTarget = null;
    hud.nextGate = -1;
    if (o.type === 'gates' && this.gateStep + 1 < this.gateTotal) {
      hud.nextGate = o.order[(this.gateStep + 1) % o.order.length];
      this.writeTarget(o, this.gateStep + 1, this.targetB);
      hud.nextTarget = this.targetB;
      return;
    }
    // Otherwise look ahead to the first later objective that points somewhere.
    for (let k = this.objIndex + 1; k < objectives.length; k++) {
      const n = objectives[k];
      if (this.writeTarget(n, 0, this.targetB)) {
        hud.nextTarget = this.targetB;
        if (n.type === 'gates') hud.nextGate = n.order[0];
        return;
      }
    }
  }

  private onCrash(reason: Quad['crashReason']): void {
    this.log.crashes++;
    this.hud.crashes = this.log.crashes;
    const text = crashText(reason);
    if (this.lesson.crashPolicy === 'fail' || reason === 'battery') {
      this.finish(false, text, 'crash');
      return;
    }
    if (this.respawns >= MAX_RESPAWNS) {
      this.finish(false, 'Too many crashes', 'crash');
      return;
    }
    this.respawns++;
    this.awaiting = true;
    const lost = this.clearContinuousProgress();
    this.say(lost ? `${text}. The count starts again.` : `${text}. Arm again once you are back on the ground.`, 'bad', 4);
  }

  /** Returns true if the run ended. */
  private onHardDrop(): boolean {
    this.log.crashes++;
    this.hud.crashes = this.log.crashes;
    if (this.lesson.crashPolicy === 'fail') {
      this.finish(false, 'Dropped from height with the motors off', 'crash');
      return true;
    }
    if (this.respawns >= MAX_RESPAWNS) {
      this.finish(false, 'Too many crashes', 'crash');
      return true;
    }
    this.respawns++;
    this.clearContinuousProgress();
    this.say('Dropped from height with the motors off. That counts as a crash.', 'bad', 4);
    return false;
  }

  /** A crash wipes progress that is meant to be unbroken. Returns true if a trick count was lost. */
  private clearContinuousProgress(): boolean {
    const o = this.lesson.objectives[this.objIndex];
    let lostCount = false;
    if (o.type === 'hover' && o.continuous) {
      this.held = 0;
      this.yawAcc = 0;
    } else if (o.type === 'trick') {
      lostCount = o.count > 1 && this.trickCount > 0;
      this.trickCount = 0;
    } else if (o.type === 'airtime') {
      this.airTime = 0;
    }
    this.yawValid = false;
    this.landRest = 0;
    this.hasPrev = false;
    this.tricks.reset();
    return lostCount;
  }

  /** Is (x, z) far enough from every pole and gate frame to put the quad down there? */
  private isClear(x: number, z: number): boolean {
    const L = this.layout;
    const min = RESPAWN_CLEARANCE * RESPAWN_CLEARANCE;
    for (const p of L.pylons) {
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz < min) return false;
    }
    for (const g of L.gates) {
      if (g.kind === 'checkpoint') continue;
      // Distance to the line between the gate's two sides, seen from above.
      const rx = Math.cos(g.heading);
      const rz = -Math.sin(g.heading);
      const hw = g.width / 2 + 0.1;
      const s = clamp((x - g.cx) * rx + (z - g.cz) * rz, -hw, hw);
      const dx = x - (g.cx + rx * s);
      const dz = z - (g.cz + rz * s);
      if (dx * dx + dz * dz < min) return false;
    }
    return true;
  }

  private finish(completed: boolean, failReason: string | null, failKind?: LessonResult['failKind']): void {
    const hud = this.hud;
    const lesson = this.lesson;
    const objectiveCount = lesson.objectives.length;
    const reached = objectiveCount > 0 ? clamp((this.objIndex + hud.progress) / objectiveCount, 0, 1) : 1;

    hud.phase = 'finished';
    this.awaiting = false;
    this.log.duration = this.timer;

    const metrics = evaluateLessonMetrics(lesson, this.recorder, this.log);
    let medal: Medal = 'none';
    let score: number;
    if (completed) {
      medal = lowestMedal(metrics);
      let min = 100;
      let sum = 0;
      let n = 0;
      for (const r of metrics) {
        if (!r.thresholds) continue;
        const s = metricScore(r.id, r.value, r.thresholds);
        if (s < min) min = s;
        sum += s;
        n++;
      }
      // Half the weakest metric, half the average: one bad number cannot hide behind the rest.
      score = n > 0 ? Math.round(0.5 * min + 0.5 * (sum / n)) : 100;
    } else {
      // An unfinished run shows how far it got, but never rivals a finished one.
      score = Math.round(35 * reached);
    }

    const result: LessonResult = {
      lessonId: lesson.id,
      completed,
      failReason: completed ? null : failReason,
      medal,
      score,
      metrics,
      tips: [],
      duration: this.timer,
      crashes: this.log.crashes,
      lapTimes: this.log.lapTimes.slice(),
      isPersonalBest: false,
    };
    if (!completed && failKind) result.failKind = failKind;
    result.tips = tipsFor(result, lesson);
    this.result = result;

    hud.objectiveText = completed ? 'Run complete' : (failReason ?? 'Run ended');
    hud.progressText = '';
    if (completed) hud.progress = 1;
    hud.target = null;
    hud.nextTarget = null;
    hud.activeGate = -1;
    hud.nextGate = -1;
    hud.activeZone = -1;
    hud.activePad = -1;
    hud.inZone = false;
  }
}
