/**
 * End-to-end headless flights: a scripted pilot flies whole lessons through
 * the real physics and the real Session.
 *
 * The pilot is deliberately simple. It flies in Angle mode with a P-D
 * altitude loop and a velocity loop on position (the Session does not care
 * which flight mode the quad is in), and switches to rate mode only for the
 * scripted tricks. It is nothing like a human, so these tests say nothing
 * about how hard the medal thresholds are for a person. What they do prove:
 * every lesson can be completed as written, gates are reachable in the stated
 * order and direction, time limits are generous, and the session, recorder,
 * metrics and coaching work together on a real flight.
 */

import { describe, expect, it } from 'vitest';
import type { Sticks } from '../src/sim/controller';
import { QUAD_PRESETS } from '../src/sim/params';
import { Quad } from '../src/sim/quad';
import { World } from '../src/sim/world';
import {
  addLayoutColliders,
  decodeGhost,
  encodeGhost,
  LESSONS,
  lessonById,
  medalRank,
  sampleGhost,
  Session,
  type LessonDef,
  type LessonResult,
  type ResolvedGate,
  type TrickKind,
} from '../src/training';

const DT = 0.001;
const G = 9.80665;
const DEG = Math.PI / 180;
// No Node typings in this project, so reach for the environment the long way round.
const ENV = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const DEBUG = !!ENV?.TRAINING_DEBUG;

function wrapPi(a: number): number {
  let r = a % (2 * Math.PI);
  if (r > Math.PI) r -= 2 * Math.PI;
  else if (r <= -Math.PI) r += 2 * Math.PI;
  return r;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

interface Waypoint {
  x: number;
  y: number;
  z: number;
}

interface PilotOptions {
  /** Cruise speed between gates (m/s). */
  speed: number;
}

const ANGLE_LIMIT = 40;

/** Scripted pilot. Reads the session HUD the way a player would read the screen. */
class Autopilot {
  readonly sticks: Sticks = { throttle: 0, roll: 0, pitch: 0, yaw: 0 };

  private time = 0;
  private objective = -1;
  private gatesPassed = -1;
  private route: Waypoint[] = [];
  private finalLeg = false;
  private holdX = 0;
  private holdZ = 0;
  private holdY = 0;
  private landY = 0;
  private descending = false;
  private zInt = 0;
  private headingHold = 0;

  private trickPhase: 'settle' | 'act' | 'recover' = 'settle';
  private trickTimer = 0;
  private trickAngle = 0;
  private trickStage = 0;

  constructor(
    private readonly session: Session,
    private readonly quad: Quad,
    private readonly opts: PilotOptions,
  ) {}

  update(dt: number): Sticks {
    const { session, quad, sticks } = this;
    const hud = session.hud;
    this.time += dt;
    sticks.throttle = 0;
    sticks.roll = 0;
    sticks.pitch = 0;
    sticks.yaw = 0;

    if (hud.phase === 'finished') return sticks;
    if (hud.phase === 'ready' || !quad.armed) {
      // Arm (or re-arm after a respawn) with the throttle down, as the lesson teaches.
      if (this.time > 0.3 && !quad.crashed && session.objective?.type !== 'disarm') quad.arm(sticks);
      this.objective = -1;
      return sticks;
    }

    const obj = session.objective!;
    const fresh = hud.objectiveIndex !== this.objective;
    if (fresh) {
      this.objective = hud.objectiveIndex;
      this.holdX = quad.pos.x;
      this.holdZ = quad.pos.z;
      this.holdY = quad.pos.y;
      this.descending = false;
      this.trickPhase = 'settle';
      this.trickTimer = 0;
      this.gatesPassed = -1;
      this.headingHold = this.heading();
      quad.fc.config.mode = 'angle';
    }

    switch (obj.type) {
      case 'arm':
        break;

      case 'takeoff': {
        const ground = quad.pos.y - quad.agl;
        this.goTo(this.holdX, ground + obj.agl + 0.45, this.holdZ, 2, dt);
        break;
      }

      case 'hover': {
        const z = session.layout.zones[obj.zone];
        this.goTo(z.x, z.cy, z.z, 3, dt, obj.yawDeg && hud.inZone ? 0.3 : null);
        break;
      }

      case 'airtime':
        this.goTo(this.holdX, Math.max(this.holdY, quad.pos.y - quad.agl + 2), this.holdZ, 2, dt);
        break;

      case 'gates':
        this.flyGate(session.layout.gates[hud.activeGate], dt);
        break;

      case 'land': {
        const pad = session.layout.pads[obj.pad];
        const dist = Math.hypot(quad.pos.x - pad.x, quad.pos.z - pad.z);
        if (this.descending) {
          // Let down at a steady rate. Once it is on the ground the sticks stay at zero.
          if (!quad.onGround) {
            this.landY -= 0.45 * dt;
            this.goTo(pad.x, this.landY, pad.z, 1, dt);
          }
          break;
        }
        const overPad = pad.y + 1.0;
        // Higher than the top of every gate frame in the curriculum.
        const transitY = pad.y + 6;
        const far = dist > 6;
        if (far && quad.pos.y < transitY - 1) {
          // Far from the pad and low: stop and climb before crossing the course.
          this.drive(0, 0, transitY, dt);
        } else {
          this.goTo(pad.x, far ? transitY : overPad, pad.z, Math.min(this.opts.speed, 5), dt);
        }
        if (dist < 0.2 && quad.vel.length() < 0.35 && Math.abs(quad.pos.y - overPad) < 0.25) {
          this.descending = true;
          this.landY = overPad;
        }
        break;
      }

      case 'trick':
        this.flyTrick(obj.trick, dt);
        break;

      case 'disarm':
        quad.disarm();
        break;
    }
    return sticks;
  }

  private heading(): number {
    const q = this.quad.quat;
    const fx = -2 * (q.x * q.z + q.w * q.y);
    const fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
    return Math.atan2(-fx, -fz);
  }

  /** Fly toward a point, slowing to a stop on it. `spin` holds a yaw stick instead of a heading. */
  private goTo(x: number, y: number, z: number, maxSpeed: number, dt: number, spin: number | null = null): void {
    const p = this.quad.pos;
    let vx = (x - p.x) * 1.3;
    let vz = (z - p.z) * 1.3;
    const v = Math.hypot(vx, vz);
    if (v > maxSpeed) {
      vx *= maxSpeed / v;
      vz *= maxSpeed / v;
    }
    this.drive(vx, vz, y, dt, spin);
  }

  /** Velocity loop on the horizontal plane, P-D-I on height, heading along the direction of travel. */
  private drive(vx: number, vz: number, y: number, dt: number, spin: number | null = null): void {
    const { quad, sticks } = this;
    const h = this.heading();
    let ax = (vx - quad.vel.x) * 2.5;
    let az = (vz - quad.vel.z) * 2.5;
    const a = Math.hypot(ax, az);
    const aMax = 7;
    if (a > aMax) {
      ax *= aMax / a;
      az *= aMax / a;
    }
    const forward = ax * -Math.sin(h) + az * -Math.cos(h);
    const right = ax * Math.cos(h) + az * -Math.sin(h);
    sticks.pitch = clamp(Math.atan2(forward, G) / DEG / ANGLE_LIMIT, -1, 1);
    sticks.roll = clamp(Math.atan2(right, G) / DEG / ANGLE_LIMIT, -1, 1);

    const upY = 1 - 2 * (quad.quat.x * quad.quat.x + quad.quat.z * quad.quat.z);
    const err = clamp(y - quad.pos.y, -2.5, 2.5);
    if (Math.abs(err) < 1 && !quad.onGround) this.zInt = clamp(this.zInt + err * 0.06 * dt, -0.08, 0.08);
    const base = 0.275 / Math.sqrt(clamp(upY, 0.5, 1));
    sticks.throttle = clamp(base + this.zInt + err * 0.25 - quad.vel.y * 0.12, 0, 1);

    if (spin !== null) {
      sticks.yaw = spin;
      this.headingHold = h;
    } else {
      if (Math.hypot(vx, vz) > 1.5) this.headingHold = Math.atan2(-vx, -vz);
      // Heading error is positive when the nose must swing left; yaw stick is positive clockwise.
      sticks.yaw = clamp(-wrapPi(this.headingHold - h) * 1.2, -0.55, 0.55);
    }
  }

  /** Line up behind the gate, then fly down its centre line and out the other side. */
  private flyGate(g: ResolvedGate, dt: number): void {
    const { quad, session } = this;
    const p = quad.pos;
    const V = this.opts.speed;
    const fx = -Math.sin(g.heading);
    const fz = -Math.cos(g.heading);
    const rx = Math.cos(g.heading);
    const rz = -Math.sin(g.heading);
    const along = (p.x - g.cx) * fx + (p.z - g.cz) * fz;
    const lateral = (p.x - g.cx) * rx + (p.z - g.cz) * rz;
    const lead = 9;

    if (session.log.gatesPassed !== this.gatesPassed) {
      // New gate: plan the way to its approach point.
      this.gatesPassed = session.log.gatesPassed;
      this.finalLeg = false;
      this.route = [];
      if (along > -4) {
        // Level with the gate or past it: step out to the side and go round, never through the frame backwards.
        const side = lateral >= 0 ? 1 : -1;
        const out = Math.max(g.width / 2 + 5, Math.abs(lateral));
        this.route.push({ x: g.cx + fx * along + rx * side * out, y: g.cy, z: g.cz + fz * along + rz * side * out });
        this.route.push({ x: g.cx - fx * lead + rx * side * out, y: g.cy, z: g.cz - fz * lead + rz * side * out });
      }
      this.route.push({ x: g.cx - fx * lead, y: g.cy, z: g.cz - fz * lead });
    }

    if (!this.finalLeg) {
      const w = this.route[0];
      const last = this.route.length === 1;
      const dist = Math.hypot(w.x - p.x, w.z - p.z);
      const levelled = Math.abs(p.y - w.y) < Math.max(0.35, g.height * 0.2);
      if (!last && dist < 3) {
        this.route.shift();
      } else if (last && levelled && (dist < 3.5 || (along > -lead - 1 && along < -3 && Math.abs(lateral) < 1))) {
        this.finalLeg = true;
      }
      // Arrive at the last waypoint slowly enough to make the turn onto the centre line.
      this.goTo(w.x, w.y, w.z, last ? Math.min(V, Math.max(2.5, dist * 0.9)) : V, dt);
      return;
    }
    const vLat = clamp(-lateral * 1.8, -3, 3);
    this.drive(fx * V + rx * vLat, fz * V + rz * vLat, g.cy, dt);
  }

  /** Rate-mode scripted manoeuvres, each started from a steady hover and followed by an Angle-mode recovery. */
  private flyTrick(kind: TrickKind, dt: number): void {
    const { quad, sticks } = this;
    const ground = quad.pos.y - quad.agl;
    const upY = 1 - 2 * (quad.quat.x * quad.quat.x + quad.quat.z * quad.quat.z);
    this.trickTimer += dt;

    if (this.trickPhase === 'settle' || this.trickPhase === 'recover') {
      quad.fc.config.mode = 'angle';
      const floor = kind === 'loop' ? 6 : 16;
      this.goTo(this.holdX, Math.max(ground + floor, this.holdY), this.holdZ, 2, dt);
      const steady =
        quad.vel.length() < 0.6 && upY > 0.995 && Math.abs(quad.pos.y - Math.max(ground + floor, this.holdY)) < 0.5;
      if (steady && this.trickTimer > 0.6) {
        this.trickPhase = 'act';
        this.trickTimer = 0;
        this.trickAngle = 0;
        this.trickStage = 0;
      }
      return;
    }

    quad.fc.config.mode = 'acro';
    const gyro = quad.gyroDeg;
    let finished = false;
    if (kind === 'roll') {
      this.trickAngle += Math.abs(gyro.roll) * dt;
      sticks.throttle = 0.2;
      sticks.roll = 1;
      finished = this.trickAngle >= 342;
    } else if (kind === 'flip') {
      this.trickAngle += Math.abs(gyro.pitch) * dt;
      sticks.throttle = 0.2;
      sticks.pitch = -1;
      finished = this.trickAngle >= 342;
    } else if (kind === 'loop') {
      this.trickAngle += Math.abs(gyro.pitch) * dt;
      // Power in on the way up, off over the top, back in on the way round.
      sticks.throttle = this.trickAngle < 110 ? 0.8 : this.trickAngle < 250 ? 0.15 : 0.55;
      sticks.pitch = -0.45;
      finished = this.trickAngle >= 345;
    } else if (kind === 'splitS') {
      if (this.trickStage === 0) {
        this.trickAngle += Math.abs(gyro.roll) * dt;
        sticks.throttle = 0.25;
        sticks.roll = 1;
        if (this.trickAngle >= 172) {
          this.trickStage = 1;
          this.trickAngle = 0;
        }
      } else {
        this.trickAngle += Math.abs(gyro.pitch) * dt;
        sticks.throttle = 0.05;
        sticks.pitch = -0.6;
        finished = this.trickAngle >= 168;
      }
    } else {
      this.trickAngle += Math.abs(gyro.yaw) * dt;
      sticks.throttle = 0.3;
      sticks.yaw = 0.7;
      finished = this.trickAngle >= 350;
    }
    if (finished || this.trickTimer > 4) {
      this.trickPhase = 'recover';
      this.trickTimer = 0;
      this.holdX = quad.pos.x;
      this.holdZ = quad.pos.z;
      this.holdY = quad.pos.y;
    }
  }
}

interface Flight {
  session: Session;
  result: LessonResult;
  quad: Quad;
  world: World;
  simTime: number;
}

/** Set the lesson up the way the game would, then fly it to the end. */
function fly(lesson: LessonDef, opts: Partial<PilotOptions> = {}): Flight {
  const world = new World({ flat: 0 });
  if (lesson.setup.wind) world.windConfig = { ...lesson.setup.wind };
  const session = new Session(lesson, world);
  addLayoutColliders(world, session.layout);

  const quad = new Quad(QUAD_PRESETS[lesson.setup.quad ?? 'freestyle5'], {
    mode: 'angle',
    angleLimit: ANGLE_LIMIT,
    ...(lesson.setup.rates ? { rates: lesson.setup.rates } : {}),
  });
  const spawn = session.layout.spawn;
  const place = (pose: { x: number; y: number; z: number; heading: number }): void => {
    quad.reset(pose.x, pose.y, pose.z, pose.heading);
    quad.battery.infinite = lesson.setup.batteryDrain === false;
    quad.battery.usedMah = (lesson.setup.batteryUsed ?? 0) * quad.battery.params.capacityMah;
  };
  place(spawn);

  const pilot = new Autopilot(session, quad, { speed: 6, ...opts });
  const maxTicks = Math.round((lesson.timeLimit + 5) / DT);
  let ticks = 0;
  while (session.hud.phase !== 'finished' && ticks < maxTicks) {
    const sticks = pilot.update(DT);
    quad.step(DT, sticks, world);
    session.step(DT, quad, sticks);
    if (session.awaitingRespawn) {
      place(session.respawnPose());
      session.notifyRespawn();
    }
    ticks++;
  }
  expect(session.result).not.toBeNull();
  const result = session.result!;
  if (DEBUG) {
    const m = result.metrics.map((r) => `${r.id}=${r.display}${r.thresholds ? `[${r.medal}]` : ''}`).join(' ');
    console.log(
      `${lesson.id.padEnd(18)} ${result.completed ? 'done' : `FAIL(${result.failReason})`} medal=${result.medal} score=${result.score} t=${result.duration.toFixed(1)}s crashes=${result.crashes} laps=[${result.lapTimes.map((l) => l.toFixed(1)).join(',')}] obj=${session.hud.objectiveIndex}/${session.hud.objectiveCount}\n    ${m}`,
    );
  }
  return { session, result, quad, world, simTime: ticks * DT };
}

function lesson(id: string): LessonDef {
  const l = lessonById(id);
  if (!l) throw new Error(`no lesson ${id}`);
  return l;
}

describe('end-to-end: hover box', () => {
  const flight = fly(lesson('hover-box'));

  it('is completed by the scripted pilot with at least bronze', () => {
    const { result } = flight;
    expect(result.failReason).toBeNull();
    expect(result.completed).toBe(true);
    expect(medalRank(result.medal)).toBeGreaterThanOrEqual(medalRank('bronze'));
    expect(result.score).toBeGreaterThanOrEqual(60);
    expect(result.crashes).toBe(0);
  });

  it('reports every scored metric with a value, a medal and its thresholds', () => {
    const { result } = flight;
    const l = lesson('hover-box');
    for (const spec of l.metrics) {
      const r = result.metrics.find((x) => x.id === spec.id);
      expect(r, spec.id).toBeDefined();
      expect(Number.isFinite(r!.value), spec.id).toBe(true);
      expect(r!.thresholds).toEqual(spec.thresholds);
      expect(r!.display.length).toBeGreaterThan(0);
    }
    const alt = result.metrics.find((x) => x.id === 'altitudeRms')!;
    const pos = result.metrics.find((x) => x.id === 'positionRms')!;
    expect(alt.value).toBeLessThan(0.45);
    expect(pos.value).toBeLessThan(0.95);
    // The run took at least the 20 s hold plus take-off and landing.
    expect(result.duration).toBeGreaterThan(22);
    expect(result.duration).toBeLessThan(l.timeLimit);
    expect(result.tips.length).toBeGreaterThanOrEqual(1);
    expect(result.tips.length).toBeLessThanOrEqual(2);
  });

  it('logged one hover window of at least 20 s and one landing on the pad', () => {
    const { session } = flight;
    expect(session.log.hovers.length).toBe(1);
    const w = session.log.hovers[0];
    expect(w.t1 - w.t0).toBeGreaterThan(19.99);
    expect(session.log.landings.length).toBe(1);
    expect(session.log.landings[0].offset).toBeLessThan(session.layout.pads[0].radius);
    expect(session.hud.phase).toBe('finished');
    expect(flight.quad.armed).toBe(false);
  });

  it('recorded the flight at 50 Hz and the ghost replays it within 0.2 m', () => {
    const { session, result } = flight;
    const rec = session.recorder;
    expect(rec.count).toBeGreaterThan(result.duration * 50 - 3);
    expect(rec.count).toBeLessThan(result.duration * 50 + 3);
    const ghost = decodeGhost(encodeGhost(session.ghostTrack()));
    expect(ghost).not.toBeNull();
    expect(ghost!.rate).toBe(25);
    const pos = { x: 0, y: 0, z: 0 };
    const quat = { x: 0, y: 0, z: 0, w: 1 };
    let worst = 0;
    const t0 = rec.t(0);
    for (let i = 0; i < rec.count; i++) {
      // Includes the odd samples, which the ghost has to interpolate.
      expect(sampleGhost(ghost!, rec.t(i) - t0, pos, quat)).toBe(true);
      const d = Math.hypot(pos.x - rec.px(i), pos.y - rec.py(i), pos.z - rec.pz(i));
      if (d > worst) worst = d;
    }
    expect(worst).toBeLessThan(0.2);
  });
});

describe('end-to-end: first gates', () => {
  const flight = fly(lesson('first-gates'));

  it('is completed by the scripted pilot with at least bronze', () => {
    const { result } = flight;
    expect(result.failReason).toBeNull();
    expect(result.completed).toBe(true);
    expect(medalRank(result.medal)).toBeGreaterThanOrEqual(medalRank('bronze'));
    expect(result.crashes).toBe(0);
  });

  it('passed every gate in order, three timed laps, no misses', () => {
    const { session, result } = flight;
    // 3 laps of 4 gates plus the closing pass of the start gate.
    expect(session.log.gatesPassed).toBe(13);
    expect(session.log.gatesMissed).toBe(0);
    expect(result.lapTimes.length).toBe(3);
    for (const lap of result.lapTimes) {
      expect(lap).toBeGreaterThan(8);
      expect(lap).toBeLessThan(60);
    }
    expect(session.log.landings.length).toBe(1);
  });

  it('never touched the gate frames it flew through', () => {
    expect(flight.quad.maxImpact).toBeLessThan(2.6);
    expect(flight.quad.crashed).toBe(false);
  });
});

describe('end-to-end: the whole curriculum is flyable as written', () => {
  // Cruise speeds the simple pilot can hold through each course.
  const speeds: Record<string, number> = {
    'flag-slalom': 4,
    'clean-laps': 5,
    'race-pace': 6,
    'bring-it-home': 12,
    'gate-dive': 4,
    'split-s': 4,
    'power-loop': 5,
  };
  for (const l of LESSONS) {
    if (l.id === 'hover-box' || l.id === 'first-gates') continue;
    it(`${l.id}: completed inside the time limit`, () => {
      const { result, session } = fly(l, { speed: speeds[l.id] ?? 6 });
      expect(result.failReason, `${l.id} failed at objective ${session.hud.objectiveIndex}`).toBeNull();
      expect(result.completed).toBe(true);
      expect(result.duration).toBeLessThan(l.timeLimit);
      expect(result.crashes).toBe(0);
      expect(session.log.gatesMissed).toBe(0);
      for (const spec of l.metrics) {
        const r = result.metrics.find((x) => x.id === spec.id)!;
        expect(Number.isFinite(r.value), `${l.id} ${spec.id}`).toBe(true);
      }
    });
  }
});
