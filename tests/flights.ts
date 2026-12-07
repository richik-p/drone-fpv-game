/**
 * Scripted flights recorded the way the game records them, for tests and for
 * the export's self-test: a flight loop like the game's own (frames of sticks,
 * arming, the mission's events turned into notes, a fresh drone after a loss),
 * and a simple autopilot for the Easy assist.
 */
import { MissionSession, missionColliders } from '../src/game/mission';
import type { MissionDef } from '../src/game/missionTypes';
import { EASY_ANGLE_LIMIT, type ControllerConfig, type Sticks } from '../src/sim/controller';
import { addSceneryColliders, type Scenery } from '../src/sim/map';
import { FREESTYLE_5IN } from '../src/sim/params';
import { Quad } from '../src/sim/quad';
import { EASY_RATES } from '../src/sim/rates';
import type { World } from '../src/sim/world';
import { RunRecorder } from '../src/telemetry/recorder';
import type { Run } from '../src/telemetry/run';

const TICK = 0.001;
const EASY: Partial<ControllerConfig> = { mode: 'angle', altHold: true, angleLimit: EASY_ANGLE_LIMIT, rates: EASY_RATES };

export interface FlightPlan {
  id: string;
  startedAt?: string;
  game?: string;
  /** Give up after this long (s of flight). */
  seconds: number;
  /** Stop flying this many seconds in, as a pilot who leaves does. */
  leaveAt?: number;
  /** Fly this badly: 0 is the autopilot at its best, 1 wanders a good deal. */
  sloppy?: number;
}

/**
 * Steer toward a point in the Easy assist: turn to face it, fly forward when
 * roughly facing it, hold its height. Good enough to fly markers over open
 * ground; it knows nothing of obstacles.
 */
function steer(quad: Quad, gx: number, gy: number, gz: number, t: number, sloppy: number, out: Sticks): number {
  const dx = gx - quad.pos.x;
  const dz = gz - quad.pos.z;
  const dist = Math.hypot(dx, dz);
  // Heading of the nose: forward is (-sin h, -cos h).
  const fx = -2 * (quad.quat.x * quad.quat.z + quad.quat.w * quad.quat.y);
  const fz = -(1 - 2 * (quad.quat.x * quad.quat.x + quad.quat.y * quad.quat.y));
  // Angle from the nose to the goal, positive when it is to the right.
  const bearing = Math.atan2(dx * -fz + dz * fx, dx * fx + dz * fz);
  const wobble = sloppy * Math.sin(t * 1.7);
  out.yaw = Math.max(-1, Math.min(1, bearing * 1.6 + wobble * 0.5));
  out.pitch = Math.abs(bearing) < 0.6 ? Math.max(0.12, Math.min(0.55, dist / 14)) : 0;
  out.roll = wobble * 0.35;
  out.throttle = Math.max(0, Math.min(1, 0.5 + (gy - quad.pos.y) * 0.45));
  return dist;
}

/**
 * Fly an operation with the autopilot and record it. The world must be the
 * map with its scenery; the operation's own solid parts are added here.
 */
export function flyOperation(world: World, scenery: Scenery, def: MissionDef, plan: FlightPlan): Run {
  world.clearColliders();
  addSceneryColliders(world, scenery);
  const solid = missionColliders(def, world);
  for (const b of solid.boxes) world.addBox(b);
  for (const c of solid.capsules) world.addCapsule(c);
  world.windConfig = def.wind ?? { speed: 0, heading: 0, gust: 0 };

  const mission = new MissionSession(def, world, { cameraTilt: 20, assist: 'easy' });
  const quad = new Quad(FREESTYLE_5IN, EASY);
  const rec = new RunRecorder({
    game: plan.game ?? 'test',
    id: plan.id,
    startedAt: plan.startedAt ?? '2026-12-07T10:00:00.000Z',
    kind: 'operation',
    task: def.id,
    assist: 'easy',
    quad: 'freestyle5',
    controller: JSON.parse(JSON.stringify(EASY)) as Partial<ControllerConfig>,
    cameraTilt: 20,
    wind: { ...world.windConfig },
    batteryDrain: true,
    input: 'gamepad',
    view: 'fpv',
  });
  const spawn = mission.layout.spawn;
  quad.reset(spawn.x, spawn.y, spawn.z, spawn.heading);
  rec.spawn(quad, spawn.heading);

  const want: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
  const sticks: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
  const sloppy = plan.sloppy ?? 0;
  let ticks = 0;
  let lostAt = -1;
  let frame = 0;
  while (ticks < plan.seconds * 1000 && !mission.result) {
    const t = ticks * TICK;
    frame++;
    if (plan.leaveAt !== undefined && t >= plan.leaveAt) break;

    // ----- the pilot
    want.roll = want.pitch = want.yaw = 0;
    want.throttle = 0.5;
    const marker = mission.ops.markers[0];
    if (!mission.awaitingRespawn && !quad.crashed) {
      if (!quad.armed && t > 0.2 && !(marker && (marker.kind === 'home' || marker.kind === 'drop') && quad.onGround && frame > 60 && Math.hypot(marker.x - quad.pos.x, marker.z - quad.pos.z) < 2)) quad.arm(want);
      if (marker && quad.armed) {
        const landing = marker.kind === 'home' || marker.kind === 'drop';
        const dist = steer(quad, marker.x, landing ? marker.y + 2.5 : marker.y, marker.z, t, sloppy, want);
        if (landing && dist < 1.6) {
          // Over the spot, near enough for the task: stop and come down. (Chasing the exact centre
          // with a nose that only turns ends in circles round it.)
          want.pitch = 0;
          want.roll = 0;
          want.yaw = 0;
          want.throttle = 0;
          if (quad.fc.landed && marker.kind === 'home') quad.disarm();
        } else if (landing && dist < 8) {
          // Close in: creep, and only while the nose is on the spot.
          const facing = Math.abs(want.yaw) < 0.35;
          want.pitch = facing ? Math.min(want.pitch, 0.08 + dist / 50) : 0;
        }
        // Stay low until pointing the right way after take-off.
        if (quad.agl < 1.5 && !landing) want.pitch = 0;
      }
    }

    // ----- the game's frame
    sticks.roll = Math.fround(want.roll);
    sticks.pitch = Math.fround(want.pitch);
    sticks.yaw = Math.fround(want.yaw);
    sticks.throttle = Math.fround(want.throttle);
    quad.fc.setInputRate(60);
    rec.frame(sticks, 60);
    for (let i = 0; i < 16 + (frame % 3 === 0 ? 2 : 0); i++) {
      rec.beforeTick(quad);
      quad.step(TICK, sticks, world);
      rec.afterTick(quad);
      mission.step(TICK, quad, sticks);
      ticks++;
    }
    for (const e of mission.events) {
      if (e.type === 'checkpoint') rec.note('checkpoint', e.index);
      else if (e.type === 'tagged') rec.note('marked', e.id);
      else if (e.type === 'delivered') rec.note('delivered', e.index);
      else if (e.type === 'stage') rec.note('stage', e.index);
      else if (e.type === 'droneLost') {
        rec.note('lost', e.reason);
        quad.disarm();
        lostAt = ticks;
      }
    }
    mission.events.length = 0;
    if (mission.awaitingRespawn && lostAt >= 0 && ticks - lostAt > 1800) {
      const p = mission.respawnPose();
      quad.reset(p.x, p.y, p.z, p.heading);
      rec.spawn(quad, p.heading);
      mission.notifyRespawn();
      lostAt = -1;
    }
  }
  const r = mission.result;
  if (r) rec.finish({ completed: r.completed, score: r.score, stars: r.stars, medal: null, time: r.time, reason: r.failReason });
  return rec.snapshot();
}

/** A free flight in the Easy assist: up, a wander, and left in the air. */
export function flyFree(world: World, scenery: Scenery, plan: FlightPlan): Run {
  world.clearColliders();
  addSceneryColliders(world, scenery);
  world.windConfig = { speed: 0, heading: 0, gust: 0 };
  const quad = new Quad(FREESTYLE_5IN, EASY);
  const rec = new RunRecorder({
    game: plan.game ?? 'test',
    id: plan.id,
    startedAt: plan.startedAt ?? '2026-12-07T10:00:00.000Z',
    kind: 'free',
    task: null,
    assist: 'easy',
    quad: 'freestyle5',
    controller: JSON.parse(JSON.stringify(EASY)) as Partial<ControllerConfig>,
    cameraTilt: 20,
    wind: { speed: 0, heading: 0, gust: 0 },
    batteryDrain: true,
    input: 'keyboard',
    view: 'chase',
  });
  quad.reset(0, world.heightAt(0, 40) + 0.06, 40, 0);
  rec.spawn(quad, 0);
  const sticks: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
  for (let ticks = 0, frame = 0; ticks < plan.seconds * 1000; frame++) {
    const t = ticks * TICK;
    if (!quad.armed && t > 0.2) quad.arm(sticks);
    sticks.throttle = Math.fround(t < 0.4 ? 0.5 : t < 2 ? 1 : 0.5);
    sticks.pitch = Math.fround(t > 2.5 ? 0.4 : 0);
    sticks.yaw = Math.fround(t > 2.5 ? 0.3 * Math.sin(t) : 0);
    quad.fc.setInputRate(50);
    rec.frame(sticks, 50);
    for (let i = 0; i < 20; i++) {
      rec.beforeTick(quad);
      quad.step(TICK, sticks, world);
      rec.afterTick(quad);
      ticks++;
    }
  }
  return rec.snapshot();
}
