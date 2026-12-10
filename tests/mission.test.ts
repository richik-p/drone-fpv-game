/**
 * Campaign mission logic. The quad is placed by hand (position, attitude,
 * armed, on the ground) and the session is stepped without running physics,
 * so every case has an answer that can be worked out on paper.
 */
import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CAMPAIGN_KEY, CampaignStore, RANKS, rankFor } from '../src/game/campaign';
import {
  DELIVER_REST_TIME,
  EXPOSURE_DECAY,
  insideTarget,
  JAMMER_LOSS_TIME,
  MissionSession,
  missionColliders,
  POINTS_CHECKPOINT,
  POINTS_COMPLETE,
  POINTS_DELIVERY,
  POINTS_NEVER_SPOTTED,
  POINTS_PER_SPARE_DRONE,
  POINTS_STRIKE,
  POINTS_TAG,
  sightClear,
  TAG_TIME,
} from '../src/game/mission';
import {
  ASSIST_INFO,
  JAMMER_MAST_HEIGHT,
  JAMMER_MAST_RADIUS,
  LOOKOUT_TOWER_RADIUS,
  SUPPLY_MASS,
  TARGET_SHAPE,
  type Assist,
  type MissionDef,
  type MissionEvent,
  type MissionResult,
  type TargetDef,
} from '../src/game/missionTypes';
import type { Quad } from '../src/sim/quad';
import { World } from '../src/sim/world';
import { SPAWN_HEIGHT } from '../src/training/layout';
import type { KeyValueStore } from '../src/training/types';
import { makeQuad } from './helpers';

const STICKS = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
const DT = 0.01;

function mission(over: Partial<MissionDef> = {}): MissionDef {
  return {
    id: 'test',
    title: 'Test',
    summary: '',
    briefing: [],
    launch: { x: 0, z: 0, heading: 0 },
    drones: 3,
    timeLimit: 600,
    parTime: 60,
    targets: [],
    stages: [],
    jammers: [],
    lookouts: [],
    stars: [1000, 5000],
    ...over,
  };
}

function target(id: string, kind: TargetDef['kind'], x: number, z: number, over: Partial<TargetDef> = {}): TargetDef {
  return { id, kind, label: id, x, z, heading: 0, ...over };
}

interface Pose {
  heading?: number;
  /** Nose-down pitch (deg). */
  pitchDown?: number;
  armed?: boolean;
  onGround?: boolean;
  vx?: number;
  crashed?: boolean;
}

const RIGHT = new Vector3(1, 0, 0);

/** Put the quad somewhere, in the air and armed unless told otherwise. */
function place(q: Quad, x: number, y: number, z: number, o: Pose = {}): void {
  q.reset(x, y, z, o.heading ?? 0);
  if (o.pitchDown) q.quat.multiply(new Quaternion().setFromAxisAngle(RIGHT, (-o.pitchDown * Math.PI) / 180));
  q.armed = o.armed ?? true;
  q.onGround = o.onGround ?? false;
  q.agl = y;
  q.vel.set(o.vx ?? 0, 0, 0);
  if (o.crashed) {
    q.crashed = true;
    q.crashReason = 'obstacle';
    q.armed = false;
  }
}

function run(s: MissionSession, q: Quad, seconds: number, dt = DT): void {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) s.step(dt, q, STICKS);
}

function make(def: MissionDef, world = new World({ flat: 0 }), assist: Assist = 'easy', cameraTilt = 0) {
  const s = new MissionSession(def, world, { cameraTilt, assist });
  const q = makeQuad();
  place(q, def.launch.x, SPAWN_HEIGHT, def.launch.z, { armed: false, onGround: true });
  return { s, q, world };
}

function take(s: MissionSession): MissionEvent[] {
  return s.events.splice(0, s.events.length);
}

function types(events: MissionEvent[]): string[] {
  return events.map((e) => e.type);
}

// ------------------------------------------------------------------ layout and phases

describe('mission layout and phases', () => {
  const def = mission({
    launch: { x: 5, z: 7, heading: 1 },
    stages: [
      { type: 'route', text: 'Out', checkpoints: [{ x: 0, z: -10, agl: 3, radius: 2 }] },
      { type: 'deliver', text: 'Drop', drops: [{ x: 30, z: 0, radius: 3, label: 'Aid post' }] },
      { type: 'route', text: 'Back', checkpoints: [{ x: 0, z: -20, agl: 4, radius: 1.5 }] },
      { type: 'return', text: 'Home' },
    ],
  });

  it('builds the course: every checkpoint as a gate, the launch pad and the drops as pads', () => {
    const { s } = make(def);
    expect(s.layout.gates).toHaveLength(2);
    expect(s.layout.gates[0]).toMatchObject({ kind: 'checkpoint', cx: 0, cy: 3, cz: -10, width: 4, height: 4, heading: 0, ground: 0 });
    expect(s.layout.gates[1]).toMatchObject({ cy: 4, width: 3 });
    expect(s.layout.pads).toHaveLength(2);
    expect(s.layout.pads[0]).toMatchObject({ x: 5, z: 7, y: 0 });
    expect(s.layout.pads[1]).toMatchObject({ x: 30, z: 0, radius: 3 });
    expect(s.layout.spawn).toMatchObject({ x: 5, z: 7, heading: 1, y: SPAWN_HEIGHT });
    expect(s.layout.zones).toEqual([]);
    expect(s.layout.pylons).toEqual([]);
    expect(s.respawnPose()).toEqual({ x: 5, y: SPAWN_HEIGHT, z: 7, heading: 1 });
  });

  it('waits for the first arm before the clock starts', () => {
    const { s, q } = make(def);
    expect(s.hud.phase).toBe('ready');
    expect(s.hud.objectiveText).toBe('Out');
    expect(s.hud.objectiveCount).toBe(4);
    run(s, q, 1);
    expect(s.hud.phase).toBe('ready');
    expect(s.hud.timer).toBe(0);
    expect(s.ops.timeLeft).toBe(600);
    expect(s.ops.markers[0]).toMatchObject({ kind: 'checkpoint', x: 0, y: 3, z: -10 });
    q.armed = true;
    run(s, q, 1);
    expect(s.hud.phase).toBe('flying');
    expect(s.hud.timer).toBeCloseTo(1, 6);
    expect(s.ops.timeLeft).toBeCloseTo(599, 6);
  });

  it('highlights the right gate and pad as the stages go by', () => {
    const { s, q } = make(def);
    q.armed = true;
    run(s, q, 0.02);
    expect(s.hud.activeGate).toBe(0);
    expect(s.hud.activePad).toBe(-1);
    place(q, 0, 3, -10);
    run(s, q, 0.02);
    expect(s.hud.objectiveIndex).toBe(1);
    expect(s.hud.activeGate).toBe(-1);
    expect(s.hud.activePad).toBe(1);
    expect(s.ops.markers[0]).toMatchObject({ kind: 'drop', label: 'Aid post', x: 30, z: 0 });
    place(q, 30, SPAWN_HEIGHT, 0, { onGround: true });
    run(s, q, DELIVER_REST_TIME + 0.05);
    expect(s.hud.objectiveIndex).toBe(2);
    expect(s.hud.activeGate).toBe(1);
    expect(s.hud.activePad).toBe(-1);
    place(q, 0, 4, -20);
    run(s, q, 0.02);
    expect(s.hud.objectiveIndex).toBe(3);
    expect(s.hud.activePad).toBe(0);
    expect(s.ops.markers[0]).toMatchObject({ kind: 'home', x: 5, z: 7 });
  });
});

// ------------------------------------------------------------------ route

describe('route stages', () => {
  const def = mission({
    stages: [
      {
        type: 'route',
        text: 'Run the line',
        checkpoints: [
          { x: 0, z: -20, agl: 3, radius: 2 },
          { x: 0, z: -40, agl: 3, radius: 2 },
          { x: 0, z: -60, agl: 3, radius: 2 },
        ],
      },
      { type: 'return', text: 'Home' },
    ],
  });

  it('takes checkpoints in order only, and scores each', () => {
    const { s, q } = make(def);
    q.armed = true;
    run(s, q, 0.02);
    // Flying through the second one first does nothing.
    place(q, 0, 3, -40);
    run(s, q, 0.05);
    expect(s.ops.score).toBe(0);
    expect(s.hud.activeGate).toBe(0);
    expect(s.hud.nextGate).toBe(1);
    expect(s.hud.progressText).toBe('0 / 3');

    place(q, 0, 3, -20);
    run(s, q, 0.02);
    expect(types(take(s))).toEqual(['checkpoint', 'score']);
    expect(s.ops.score).toBe(POINTS_CHECKPOINT);
    expect(s.hud.activeGate).toBe(1);
    expect(s.hud.nextGate).toBe(2);
    expect(s.hud.progress).toBeCloseTo(1 / 3, 6);
    expect(s.hud.target).toMatchObject({ x: 0, y: 3, z: -40 });
    expect(s.hud.nextTarget).toMatchObject({ x: 0, y: 3, z: -60 });

    place(q, 0, 3, -40);
    run(s, q, 0.02);
    expect(s.hud.activeGate).toBe(2);
    expect(s.hud.nextGate).toBe(-1);
    expect(s.hud.nextTarget).toBeNull();
    take(s);
    place(q, 0, 3, -60);
    run(s, q, 0.02);
    const ev = take(s);
    expect(ev[0]).toEqual({ type: 'checkpoint', index: 2 });
    expect(ev).toContainEqual({ type: 'stage', index: 1 });
    expect(s.ops.score).toBe(3 * POINTS_CHECKPOINT);
    expect(s.hud.objectiveText).toBe('Home');
  });

  it('needs the quad inside the sphere, not just near it', () => {
    const { s, q } = make(def);
    place(q, 2.2, 3, -20);
    run(s, q, 0.05);
    expect(s.ops.score).toBe(0);
    place(q, 1.2, 4.2, -20.8);
    run(s, q, 0.05);
    expect(s.ops.score).toBe(POINTS_CHECKPOINT);
  });
});

// ------------------------------------------------------------------ tag

describe('tagging', () => {
  const def = mission({
    targets: [target('truck', 'truck', 0, -40)],
    stages: [
      { type: 'tag', text: 'Mark the truck', targets: ['truck'] },
      { type: 'return', text: 'Home' },
    ],
  });
  const centreY = TARGET_SHAPE.truck.hy;

  it('marks a target held in the middle of the camera for long enough', () => {
    const { s, q } = make(def);
    place(q, 0, centreY, 0);
    run(s, q, TAG_TIME * 0.5);
    const t = s.targets[0];
    expect(t.active).toBe(true);
    expect(t.progress).toBeCloseTo(0.5, 2);
    expect(s.ops.markers[0]).toMatchObject({ kind: 'tag', label: 'truck', y: centreY });
    expect(s.ops.markers[0].progress).toBeGreaterThan(0.4);
    expect(s.hud.progress).toBeCloseTo(0.5, 2);
    run(s, q, TAG_TIME * 0.5 + 0.05);
    expect(t.done).toBe(true);
    expect(t.destroyed).toBe(false);
    const ev = take(s);
    expect(ev).toContainEqual({ type: 'tagged', id: 'truck' });
    expect(ev).toContainEqual({ type: 'score', points: POINTS_TAG, text: 'Marked' });
    expect(s.ops.score).toBe(POINTS_TAG);
    expect(s.hud.objectiveIndex).toBe(1);
  });

  it('ignores a target outside the cone, and lets progress drain away at half the speed', () => {
    const { s, q } = make(def);
    place(q, 0, centreY, 0);
    run(s, q, 0.6);
    expect(s.targets[0].progress).toBeCloseTo(0.5, 2);
    // Yawed 10 degrees off: outside the 7 degree cone.
    place(q, 0, centreY, 0, { heading: (10 * Math.PI) / 180 });
    run(s, q, 0.6);
    expect(s.targets[0].progress).toBeCloseTo(0.25, 2);
    run(s, q, 2);
    expect(s.targets[0].progress).toBe(0);
    // 5 degrees off is still inside.
    place(q, 0, centreY, 0, { heading: (5 * Math.PI) / 180 });
    run(s, q, 0.3);
    expect(s.targets[0].progress).toBeGreaterThan(0.2);
  });

  it('aims along the camera, not the airframe', () => {
    // 20 degrees of camera uptilt: level flight looks over the target, nose down 20 looks at it.
    const level = make(def, new World({ flat: 0 }), 'angle', 20);
    place(level.q, 0, centreY, 0);
    run(level.s, level.q, 0.5);
    expect(level.s.targets[0].progress).toBe(0);
    const tilted = make(def, new World({ flat: 0 }), 'angle', 20);
    place(tilted.q, 0, centreY, 0, { pitchDown: 20 });
    run(tilted.s, tilted.q, 0.6);
    expect(tilted.s.targets[0].progress).toBeCloseTo(0.5, 2);
  });

  it('does not reach past 70 m', () => {
    const { s, q } = make(def);
    place(q, 0, centreY, 31);
    run(s, q, 0.5);
    expect(s.targets[0].progress).toBe(0);
    place(q, 0, centreY, 29);
    run(s, q, 0.5);
    expect(s.targets[0].progress).toBeGreaterThan(0.3);
  });

  it('needs a clear line of sight: a wall or a hill in between blocks it', () => {
    const world = new World({ flat: 0 });
    world.addBox({ cx: 0, cy: 3, cz: -20, hx: 6, hy: 3, hz: 0.3, yaw: 0 });
    const { s, q } = make(def, world);
    place(q, 0, centreY, 0);
    run(s, q, 1);
    expect(s.targets[0].progress).toBe(0);
    // Over the wall the view is clear.
    place(q, 0, 12, 0, { pitchDown: (Math.atan2(12 - centreY, 40) * 180) / Math.PI });
    run(s, q, 0.6);
    // The blocked answer is kept for up to 50 ms after the jump, so a little under half.
    expect(s.targets[0].progress).toBeGreaterThan(0.44);
    expect(s.targets[0].progress).toBeLessThanOrEqual(0.5);
  });

  it('is blocked by a thin wall standing right next to the target', () => {
    // The target is at (0, -40), half a truck long toward the camera. A wall one metre in front of
    // its nose is inside the 3 m the sight check used to skip.
    const world = new World({ flat: 0 });
    const parked = mission({
      targets: [target('truck', 'truck', 0, -40)],
      stages: [{ type: 'tag', text: 'Mark', targets: ['truck'] }],
    });
    for (const b of missionColliders(parked, world).boxes) world.addBox(b);
    const noseZ = -40 + TARGET_SHAPE.truck.hz;
    world.addBox({ cx: 0, cy: 3, cz: noseZ + 1, hx: 6, hy: 3, hz: 0.1, yaw: 0 });
    const hidden = make(parked, world);
    place(hidden.q, 0, centreY, 0);
    run(hidden.s, hidden.q, 1);
    expect(hidden.s.targets[0].progress).toBe(0);
    // From beside the wall, looking along it at the target, the view is clear.
    const side = make(parked, world);
    const sx = 14;
    const sz = noseZ - 1;
    // Heading is in radians: 0 faces -Z, positive turns left.
    place(side.q, sx, centreY, sz, { heading: Math.atan2(sx, sz + 40) });
    run(side.s, side.q, 0.6);
    expect(side.s.targets[0].progress).toBeGreaterThan(0.3);
  });

  it('is not blocked by the parked target itself', () => {
    const world = new World({ flat: 0 });
    const long = mission({
      targets: [target('truck', 'truck', 0, -40)],
      stages: [{ type: 'tag', text: 'Mark', targets: ['truck'] }],
    });
    for (const b of missionColliders(long, world).boxes) world.addBox(b);
    // Looking along the truck's length, from several distances.
    for (const z of [-30, -20, -11.7, 0, 12.3]) {
      const { s, q } = make(long, world);
      place(q, 0, centreY, z);
      run(s, q, 0.3);
      expect(s.targets[0].progress, `from z = ${z}`).toBeGreaterThan(0.2);
    }
  });

  it('takes several targets in any order and lists the nearest first', () => {
    const many = mission({
      targets: [target('far', 'car', 0, -60), target('near', 'crate', 0, -20), target('later', 'dish', 50, 0)],
      stages: [
        { type: 'tag', text: 'Mark both', targets: ['far', 'near'] },
        { type: 'tag', text: 'Then the dish', targets: ['later'] },
      ],
    });
    const { s, q } = make(many);
    place(q, 0, 0.8, 0);
    run(s, q, 0.06);
    expect(s.ops.markers.map((m) => m.label)).toEqual(['near', 'far']);
    expect(s.targets.map((t) => t.active)).toEqual([true, true, false]);
    expect(s.hud.progressText).toBe('0 / 2');
    run(s, q, TAG_TIME + 0.1);
    // Both sit dead ahead with nothing in between, so one steady look marks both,
    // and the next stage opens with its own target.
    expect(s.targets[0].done).toBe(true);
    expect(s.targets[1].done).toBe(true);
    expect(s.ops.score).toBe(2 * POINTS_TAG);
    expect(s.hud.objectiveIndex).toBe(1);
    expect(s.targets.map((t) => t.active)).toEqual([false, false, true]);
    run(s, q, 0.06);
    expect(s.ops.markers.map((m) => m.label)).toEqual(['later']);
  });
});

// ------------------------------------------------------------------ strike

describe('strikes', () => {
  const def = mission({
    drones: 3,
    targets: [target('a', 'crate', 0, -30), target('b', 'crate', 20, -30)],
    stages: [{ type: 'strike', text: 'Destroy the crates', targets: ['a', 'b'] }],
  });
  const hy = TARGET_SHAPE.crate.hy;

  it('destroys a target the quad flies into, uses up the drone and waits for a fresh one', () => {
    const { s, q } = make(def);
    place(q, 0, hy, -20);
    run(s, q, 0.05);
    expect(take(s)).toEqual([]);
    // Just outside the box, within the 0.6 m margin.
    place(q, 0, hy, -30 + TARGET_SHAPE.crate.hz + 0.4);
    run(s, q, 0.02);
    const ev = take(s);
    expect(ev[0]).toEqual({ type: 'explosion', x: 0, y: hy, z: -30, big: true });
    expect(ev).toContainEqual({ type: 'score', points: POINTS_STRIKE, text: 'Destroyed' });
    expect(ev).toContainEqual({ type: 'droneLost', reason: 'strike' });
    expect(s.targets[0]).toMatchObject({ done: true, destroyed: true, active: false });
    expect(s.ops.dronesLeft).toBe(2);
    expect(s.hud.crashes).toBe(1);
    expect(s.awaitingRespawn).toBe(true);
    expect(q.armed).toBe(false);
    expect(s.result).toBeNull();
    expect(s.hud.progressText).toBe('1 / 2');
    expect(s.ops.markers.map((m) => m.label)).toEqual(['b']);
  });

  it('does nothing else until the fresh drone is on the pad', () => {
    const { s, q } = make(def);
    place(q, 0, hy, -30);
    run(s, q, 0.02);
    take(s);
    // Still "inside" the second target while waiting: ignored.
    place(q, 20, hy, -30);
    run(s, q, 0.5);
    expect(s.targets[1].done).toBe(false);
    expect(s.ops.dronesLeft).toBe(2);
    place(q, 0, SPAWN_HEIGHT, 0, { armed: false, onGround: true });
    s.notifyRespawn();
    expect(s.awaitingRespawn).toBe(false);
    run(s, q, 0.2);
    expect(take(s)).toEqual([]);
  });

  it('completes the mission on the last target without needing another drone', () => {
    const { s, q } = make(mission({ ...def, drones: 2 }));
    place(q, 0, hy, -30);
    run(s, q, 0.02);
    expect(s.ops.dronesLeft).toBe(1);
    place(q, 0, SPAWN_HEIGHT, 0, { armed: false, onGround: true });
    s.notifyRespawn();
    take(s);
    place(q, 20, hy, -30);
    run(s, q, 0.02);
    const r = s.result as MissionResult;
    expect(r.completed).toBe(true);
    expect(r.dronesLost).toBe(1);
    expect(s.ops.dronesLeft).toBe(1);
    expect(types(take(s))).toEqual(['explosion', 'score']);
    expect(s.hud.phase).toBe('finished');
    expect(s.awaitingRespawn).toBe(false);
  });

  it('counts a physical crash just short of a solid target as a hit', () => {
    const { s, q } = make(def);
    // 1.0 m outside the box: beyond the 0.6 m margin, inside the 1.2 m crash margin.
    place(q, 0, hy, -30 + TARGET_SHAPE.crate.hz + 1.0);
    run(s, q, 0.02);
    expect(s.targets[0].done).toBe(false);
    q.crashed = true;
    q.crashReason = 'obstacle';
    q.armed = false;
    run(s, q, 0.02);
    expect(s.targets[0].destroyed).toBe(true);
    expect(types(take(s))).toContain('explosion');
  });

  it('treats a crash anywhere else as a lost drone', () => {
    const { s, q } = make(def);
    q.armed = true;
    run(s, q, 0.01);
    place(q, 60, 0.1, 60, { crashed: true });
    run(s, q, 0.02);
    expect(take(s)).toEqual([{ type: 'droneLost', reason: 'crash' }]);
    expect(s.ops.dronesLeft).toBe(2);
    expect(s.awaitingRespawn).toBe(true);
    expect(s.targets.every((t) => !t.done)).toBe(true);
  });

  it('reports an empty battery as the reason', () => {
    const { s, q } = make(def);
    q.armed = true;
    run(s, q, 0.01);
    place(q, 60, 0.1, 60, { crashed: true });
    q.crashReason = 'battery';
    run(s, q, 0.02);
    expect(take(s)).toEqual([{ type: 'droneLost', reason: 'battery' }]);
  });

  it('respects the heading of the target box', () => {
    const state = make(mission({ targets: [target('t', 'truck', 0, 0, { heading: Math.PI / 2 })], stages: [] })).s.targets[0];
    // Facing -X: 3.6 m long along X, 1.25 m wide along Z.
    expect(insideTarget(state, 3.4, 1.5, 0, 0)).toBe(true);
    expect(insideTarget(state, 0, 1.5, 3.4, 0)).toBe(false);
    expect(insideTarget(state, 0, 1.5, 1.2, 0)).toBe(true);
    expect(insideTarget(state, 0, 3.3, 0, 0)).toBe(false);
    expect(insideTarget(state, 0, 3.3, 0, 0.6)).toBe(true);
  });
});

// ------------------------------------------------------------------ moving targets

describe('moving targets', () => {
  it('drive along their path from the first arm, facing the way they go, and stop at the end', () => {
    const def = mission({
      targets: [target('convoy', 'truck', 0, -20, { path: { points: [[0, -20], [100, -20], [100, 30]], speed: 10, loop: false } })],
      stages: [{ type: 'strike', text: 'Stop the truck', targets: ['convoy'] }],
    });
    const { s, q } = make(def);
    run(s, q, 2);
    expect(s.targets[0].x).toBe(0);
    place(q, 0, 30, 60);
    run(s, q, 2);
    expect(s.targets[0].x).toBeCloseTo(20, 1);
    expect(s.targets[0].z).toBeCloseTo(-20, 6);
    expect(s.targets[0].heading).toBeCloseTo(-Math.PI / 2, 6);
    run(s, q, 10);
    // 120 m along: 20 m down the second leg, heading +Z (south).
    expect(s.targets[0].x).toBeCloseTo(100, 6);
    expect(s.targets[0].z).toBeCloseTo(0, 1);
    expect(Math.abs(s.targets[0].heading)).toBeCloseTo(Math.PI, 6);
    run(s, q, 10);
    expect(s.targets[0].z).toBeCloseTo(30, 6);
    expect(s.ops.markers[0]).toMatchObject({ kind: 'strike', x: 100, z: 30 });
  });

  it('are hit by getting close, and stay where they were hit', () => {
    const def = mission({
      targets: [
        target('convoy', 'truck', 0, -20, { path: { points: [[0, -20], [100, -20]], speed: 10, loop: false } }),
        target('other', 'car', -50, 0),
      ],
      stages: [{ type: 'strike', text: 'Stop the truck', targets: ['convoy', 'other'] }],
    });
    const { s, q } = make(def);
    place(q, 0, 30, 60);
    run(s, q, 3);
    const t = s.targets[0];
    place(q, t.x + 1, 1.5, t.z);
    run(s, q, 0.01);
    expect(t.destroyed).toBe(true);
    const at = t.x;
    expect(take(s)[0]).toMatchObject({ type: 'explosion', big: true, z: -20 });
    run(s, q, 2);
    expect(t.x).toBe(at);
  });

  it('go round a closed circuit when the path loops', () => {
    const def = mission({
      targets: [target('patrol', 'car', 0, 0, { path: { points: [[0, 0], [10, 0], [10, 10], [0, 10]], speed: 10, loop: true } })],
      stages: [{ type: 'tag', text: 'Mark', targets: ['patrol'] }],
    });
    const { s, q } = make(def);
    place(q, 200, 50, 200);
    run(s, q, 3.5);
    // 35 m round a 40 m circuit: halfway down the closing side, heading north (-Z).
    expect(s.targets[0].x).toBeCloseTo(0, 6);
    expect(s.targets[0].z).toBeCloseTo(5, 1);
    expect(s.targets[0].heading).toBeCloseTo(0, 6);
    run(s, q, 1);
    expect(s.targets[0].x).toBeCloseTo(5, 1);
    expect(s.targets[0].z).toBeCloseTo(0, 6);
  });
});

// ------------------------------------------------------------------ deliver and return

describe('deliveries and the return', () => {
  const def = mission({
    stages: [
      {
        type: 'deliver',
        text: 'Resupply',
        drops: [
          { x: 30, z: 0, radius: 3, label: 'North post' },
          { x: 60, z: 0, radius: 3, label: 'South post' },
        ],
      },
      { type: 'return', text: 'Come home' },
    ],
  });

  it('needs the quad on the ground, inside the circle and still, for long enough', () => {
    const { s, q } = make(def);
    // The drone starts with both loads on board.
    expect(s.carried).toBeCloseTo(2 * SUPPLY_MASS, 9);
    run(s, q, 0.01);
    expect(q.load).toBeCloseTo(2 * SUPPLY_MASS, 9);
    // Hovering over it does not count.
    place(q, 30, 1, 0);
    run(s, q, 1.5);
    expect(s.ops.score).toBe(0);
    // Landed outside the circle does not count.
    place(q, 34, SPAWN_HEIGHT, 0, { onGround: true });
    run(s, q, 1.5);
    expect(s.ops.score).toBe(0);
    // Sliding through it does not count.
    place(q, 30, SPAWN_HEIGHT, 0, { onGround: true, vx: 2 });
    run(s, q, 1.5);
    expect(s.ops.score).toBe(0);
    // The second drop is not open yet.
    place(q, 60, SPAWN_HEIGHT, 0, { onGround: true });
    run(s, q, 1.5);
    expect(s.ops.score).toBe(0);

    place(q, 31, SPAWN_HEIGHT, 1, { onGround: true });
    run(s, q, DELIVER_REST_TIME / 2);
    expect(s.hud.progress).toBeGreaterThan(0.2);
    expect(s.hud.progress).toBeLessThan(0.3);
    run(s, q, DELIVER_REST_TIME / 2 + 0.03);
    const ev = take(s);
    expect(ev).toContainEqual({ type: 'delivered', index: 0 });
    expect(ev).toContainEqual({ type: 'score', points: POINTS_DELIVERY, text: 'Delivered' });
    expect(s.hud.activePad).toBe(2);
    expect(s.hud.progressText).toBe('1 / 2');
    expect(s.hud.message?.text).toBe('Delivered: North post. 120 g lighter');

    // One load down, one still on board.
    expect(s.carried).toBeCloseTo(SUPPLY_MASS, 9);
    expect(q.load).toBeCloseTo(SUPPLY_MASS, 9);
    place(q, 60, SPAWN_HEIGHT, 0, { onGround: true });
    // (Putting a drone down by hand empties it; the mission loads it again on its next step.)
    run(s, q, DELIVER_REST_TIME + 0.03);
    expect(s.carried).toBe(0);
    expect(q.load).toBe(0);
    expect(take(s)).toContainEqual({ type: 'delivered', index: 1 });
    expect(s.hud.objectiveText).toBe('Come home');
    expect(s.ops.score).toBe(2 * POINTS_DELIVERY);
  });

  it('ends the mission when the quad is back on the launch pad, at rest and disarmed', () => {
    const { s, q } = make(mission({ stages: [{ type: 'return', text: 'Come home' }] }));
    q.armed = true;
    run(s, q, 0.05);
    // Landed but still armed.
    place(q, 1, SPAWN_HEIGHT, 1, { onGround: true });
    run(s, q, 0.5);
    expect(s.result).toBeNull();
    // Disarmed but too far away.
    place(q, 5, SPAWN_HEIGHT, 0, { onGround: true, armed: false });
    run(s, q, 0.5);
    expect(s.result).toBeNull();
    // Disarmed in the air (falling) does not count either.
    place(q, 0, 3, 0, { armed: false });
    run(s, q, 0.1);
    expect(s.result).toBeNull();
    place(q, 1, SPAWN_HEIGHT, 1, { onGround: true, armed: false });
    run(s, q, 0.02);
    expect(s.result?.completed).toBe(true);
    expect(s.hud.phase).toBe('finished');
    expect(s.hud.objectiveText).toBe('Mission complete');
    expect(s.ops.markers).toEqual([]);
  });
});

// ------------------------------------------------------------------ jammers

describe('jammers', () => {
  const def = mission({
    jammers: [{ x: 0, z: -100, radius: 100 }],
    stages: [{ type: 'return', text: 'Home' }],
  });

  it('weaken the signal toward the middle', () => {
    const { s, q } = make(def);
    place(q, 0, 10, 60);
    run(s, q, 2);
    expect(s.ops.signal).toBeCloseTo(1, 3);
    // 65 m from the jammer: (0.65 - 0.3) / 0.7 = 0.5
    place(q, 0, 10, -35);
    run(s, q, 2);
    expect(s.ops.signal).toBeCloseTo(0.5, 3);
    expect(s.awaitingRespawn).toBe(false);
  });

  it('take the drone after 2.5 s near the core, and forgive a quick pass', () => {
    const { s, q } = make(def);
    place(q, 0, 10, -80);
    run(s, q, 1.5);
    expect(s.awaitingRespawn).toBe(false);
    // Out for as long as it was in: the count is back to zero.
    place(q, 0, 10, 20);
    run(s, q, 1.5);
    place(q, 0, 10, -80);
    run(s, q, JAMMER_LOSS_TIME - 0.1);
    expect(s.awaitingRespawn).toBe(false);
    run(s, q, 0.2);
    expect(take(s)).toEqual([{ type: 'droneLost', reason: 'jammed' }]);
    expect(s.awaitingRespawn).toBe(true);
    expect(q.armed).toBe(false);
    expect(s.ops.signal).toBe(0);
    expect(s.ops.dronesLeft).toBe(2);
    expect(s.hud.message?.kind).toBe('bad');
  });

  it('start from zero again after a respawn', () => {
    const { s, q } = make(def);
    place(q, 0, 10, -80);
    run(s, q, JAMMER_LOSS_TIME + 0.1);
    expect(s.awaitingRespawn).toBe(true);
    place(q, 0, 10, -80);
    s.notifyRespawn();
    run(s, q, JAMMER_LOSS_TIME - 0.2);
    expect(s.awaitingRespawn).toBe(false);
  });
});

// ------------------------------------------------------------------ lookouts

describe('lookouts', () => {
  const def = mission({
    lookouts: [{ x: 0, z: 0, height: 10, range: 100 }],
    stages: [{ type: 'return', text: 'Home' }],
  });

  it('build exposure while they can see the drone, faster when it is close', () => {
    const far = make(def);
    place(far.q, 0, 10, -50);
    run(far.s, far.q, 1);
    // rate = 1 / (2 + 5 * 50 / 100) per second
    expect(far.s.ops.seen).toBe(true);
    expect(far.s.ops.exposure).toBeCloseTo(1 / 4.5, 2);
    const near = make(def);
    place(near.q, 0, 10, -10);
    run(near.s, near.q, 1);
    expect(near.s.ops.exposure).toBeCloseTo(1 / 2.5, 2);
  });

  it('cannot see past their range, through a wall, or a drone sitting on the ground', () => {
    const out = make(def);
    place(out.q, 0, 10, -101);
    run(out.s, out.q, 1);
    expect(out.s.ops.seen).toBe(false);
    expect(out.s.ops.exposure).toBe(0);

    const world = new World({ flat: 0 });
    world.addBox({ cx: 0, cy: 10, cz: -25, hx: 8, hy: 6, hz: 0.3, yaw: 0 });
    const walled = make(def, world);
    place(walled.q, 0, 10, -50);
    run(walled.s, walled.q, 1);
    expect(walled.s.ops.seen).toBe(false);
    expect(walled.s.ops.exposure).toBe(0);

    const parked = make(def);
    parked.q.armed = true;
    run(parked.s, parked.q, 0.02);
    place(parked.q, 0, SPAWN_HEIGHT, -30, { onGround: true });
    run(parked.s, parked.q, 1);
    expect(parked.s.ops.exposure).toBe(0);
    place(parked.q, 0, 10, -30, { armed: false });
    run(parked.s, parked.q, 1);
    expect(parked.s.ops.exposure).toBe(0);
  });

  it('lose the drone again once it breaks the line of sight', () => {
    const world = new World({ flat: 0 });
    const { s, q } = make(def, world);
    place(q, 0, 10, -50);
    run(s, q, 2);
    const before = s.ops.exposure;
    expect(before).toBeCloseTo(2 / 4.5, 2);
    world.addBox({ cx: 0, cy: 10, cz: -25, hx: 8, hy: 6, hz: 0.3, yaw: 0 });
    run(s, q, 0.2);
    expect(s.ops.seen).toBe(false);
    run(s, q, 0.5);
    expect(s.ops.exposure).toBeLessThan(before - 0.5 * EXPOSURE_DECAY + 0.05);
    run(s, q, 2);
    expect(s.ops.exposure).toBe(0);
  });

  it('find a fast drone harder to hit', () => {
    const slow = make(def);
    place(slow.q, 0, 10, -50);
    run(slow.s, slow.q, 1);
    const quick = make(def);
    place(quick.q, 0, 10, -50, { vx: 14 });
    run(quick.s, quick.q, 1);
    // 1.35 - 14 / 28 = 0.85
    expect(quick.s.ops.exposure / slow.s.ops.exposure).toBeCloseTo(0.85, 2);
    const fast = make(def);
    place(fast.q, 0, 10, -50, { vx: 40 });
    run(fast.s, fast.q, 1);
    // Clamped at 0.45.
    expect(fast.s.ops.exposure / slow.s.ops.exposure).toBeCloseTo(0.45, 2);
  });

  it('warn at half exposure and shoot the drone down at full', () => {
    const { s, q } = make(def);
    place(q, 0, 10, -4);
    // d = 4: rate = 1 / 2.2 per second, so 0.5 after 1.1 s and 1.0 after 2.2 s.
    run(s, q, 1.0);
    expect(take(s)).toEqual([]);
    run(s, q, 0.2);
    expect(take(s)).toEqual([{ type: 'spotted' }]);
    expect(s.hud.message?.kind).toBe('warn');
    run(s, q, 1.1);
    const ev = take(s);
    expect(ev[0]).toMatchObject({ type: 'explosion', big: false, x: 0, y: 10, z: -4 });
    expect(ev[1]).toEqual({ type: 'droneLost', reason: 'shotDown' });
    expect(s.awaitingRespawn).toBe(true);
    expect(q.armed).toBe(false);
    // A fresh drone starts unseen.
    place(q, 0, SPAWN_HEIGHT, 60, { armed: false, onGround: true });
    s.notifyRespawn();
    expect(s.ops.exposure).toBe(0);
    expect(s.ops.seen).toBe(false);
  });
});

// ------------------------------------------------------------------ losing, time, respawn

describe('running out', () => {
  it('fails the mission when the last drone is lost with work remaining', () => {
    const { s, q } = make(mission({ drones: 1, stages: [{ type: 'return', text: 'Home' }] }));
    q.armed = true;
    run(s, q, 0.02);
    place(q, 40, 0.1, 0, { crashed: true });
    run(s, q, 0.02);
    const r = s.result as MissionResult;
    expect(r.completed).toBe(false);
    expect(r.failReason).toBe('Out of drones');
    expect(r.stars).toBe(0);
    expect(r.dronesLost).toBe(1);
    expect(s.awaitingRespawn).toBe(false);
    expect(s.hud.phase).toBe('finished');
    expect(s.hud.objectiveText).toBe('Out of drones');
    // Nothing more happens afterwards.
    run(s, q, 1);
    expect(s.hud.timer).toBeLessThan(0.1);
  });

  it('fails the mission at the time limit, even while waiting for a fresh drone', () => {
    const def = mission({ timeLimit: 5, stages: [{ type: 'return', text: 'Home' }] });
    const flying = make(def);
    place(flying.q, 0, 10, 0);
    run(flying.s, flying.q, 4.9);
    expect(flying.s.result).toBeNull();
    expect(flying.s.ops.timeLeft).toBeCloseTo(0.1, 2);
    run(flying.s, flying.q, 0.2);
    expect(flying.s.result).toMatchObject({ completed: false, failReason: 'Out of time', stars: 0 });

    const waiting = make(def);
    waiting.q.armed = true;
    run(waiting.s, waiting.q, 0.02);
    place(waiting.q, 40, 0.1, 0, { crashed: true });
    run(waiting.s, waiting.q, 0.02);
    expect(waiting.s.awaitingRespawn).toBe(true);
    run(waiting.s, waiting.q, 5.1);
    expect(waiting.s.result?.failReason).toBe('Out of time');
  });

  it('keeps passed checkpoints and wipes half-made tags when a drone is lost', () => {
    const def = mission({
      targets: [target('t', 'crate', 0, -80)],
      stages: [
        { type: 'route', text: 'In', checkpoints: [{ x: 0, z: -20, agl: 3, radius: 2 }, { x: 0, z: -40, agl: 3, radius: 2 }] },
        { type: 'tag', text: 'Mark', targets: ['t'] },
      ],
    });
    const { s, q } = make(def);
    place(q, 0, 3, -20);
    run(s, q, 0.02);
    place(q, 40, 0.1, 0, { crashed: true });
    run(s, q, 0.02);
    place(q, 0, SPAWN_HEIGHT, 0, { armed: false, onGround: true });
    s.notifyRespawn();
    expect(s.hud.activeGate).toBe(1);
    expect(s.ops.score).toBe(POINTS_CHECKPOINT);
    place(q, 0, 3, -40);
    run(s, q, 0.02);
    place(q, 0, 0.8, -40);
    run(s, q, 0.6);
    expect(s.targets[0].progress).toBeCloseTo(0.5, 1);
    place(q, 0, 0.8, -40, { crashed: true });
    run(s, q, 0.02);
    expect(s.targets[0].progress).toBe(0);
    expect(s.targets[0].done).toBe(false);
  });

  it('can be abandoned', () => {
    const { s, q } = make(mission({ stages: [{ type: 'return', text: 'Home' }] }));
    q.armed = true;
    run(s, q, 0.5);
    s.abort('Left the mission');
    expect(s.result).toMatchObject({ completed: false, failReason: 'Left the mission', stars: 0, score: 0 });
    s.abort('again');
    expect(s.result?.failReason).toBe('Left the mission');
  });
});

// ------------------------------------------------------------------ score

describe('score sheet', () => {
  const def = mission({
    drones: 2,
    parTime: 60,
    lookouts: [{ x: 500, z: 500, height: 8, range: 50 }],
    stars: [1800, 2500],
    stages: [
      { type: 'route', text: 'Out', checkpoints: [{ x: 0, z: -20, agl: 3, radius: 2 }, { x: 0, z: -40, agl: 3, radius: 2 }] },
      { type: 'return', text: 'Home' },
    ],
  });

  function fly(assist: Assist, crashFirst = false): MissionResult {
    const { s, q } = make(def, new World({ flat: 0 }), assist);
    q.armed = true;
    run(s, q, 0.02);
    if (crashFirst) {
      place(q, 40, 0.1, 0, { crashed: true });
      run(s, q, 0.02);
      place(q, 0, SPAWN_HEIGHT, 0, { armed: false, onGround: true });
      s.notifyRespawn();
    }
    place(q, 0, 3, -20);
    run(s, q, 0.02);
    place(q, 0, 3, -40);
    run(s, q, 0.02);
    place(q, 0, SPAWN_HEIGHT, 0, { armed: false, onGround: true });
    run(s, q, 0.02);
    return s.result as MissionResult;
  }

  it('adds up checkpoints, completion, time, spare drones and stealth', () => {
    const r = fly('easy');
    expect(r.completed).toBe(true);
    const bonus = Math.round((60 - r.time) * 10);
    expect(bonus).toBeGreaterThan(590);
    expect(r.breakdown).toEqual([
      { label: 'Checkpoints', points: 2 * POINTS_CHECKPOINT },
      { label: 'Mission complete', points: POINTS_COMPLETE },
      { label: 'Time bonus', points: bonus },
      { label: 'Drones in reserve', points: 2 * POINTS_PER_SPARE_DRONE },
      { label: 'Never spotted', points: POINTS_NEVER_SPOTTED },
    ]);
    expect(r.score).toBe(100 + 500 + bonus + 400 + 300);
    expect(r.stars).toBe(2);
    expect(r.spotted).toBe(false);
    expect(r.assist).toBe('easy');
    expect(r.missionId).toBe('test');
    expect(r.isBest).toBe(false);
  });

  it('multiplies the total for flying with less help', () => {
    // Easy is the base: the most help, and no bonus line at all.
    const base = fly('easy');
    const baseScore = base.score;
    expect(ASSIST_INFO.easy.multiplier).toBe(1);
    expect(base.breakdown.some((b) => b.label === ASSIST_INFO.easy.label)).toBe(false);
    for (const assist of ['angle', 'limit', 'acro'] as const) {
      const r = fly(assist);
      const info = ASSIST_INFO[assist];
      const last = r.breakdown[r.breakdown.length - 1];
      expect(last.label).toBe(info.label);
      expect(last.points).toBe(Math.round(baseScore * (info.multiplier - 1)));
      expect(r.score).toBe(baseScore + last.points);
    }
    expect(fly('acro').stars).toBe(3);
  });

  it('pays less for a lost drone', () => {
    const r = fly('easy', true);
    expect(r.dronesLost).toBe(1);
    expect(r.breakdown.find((b) => b.label === 'Drones in reserve')?.points).toBe(POINTS_PER_SPARE_DRONE);
    expect(r.stars).toBe(1);
  });

  it('gives no time bonus over par, no stealth bonus once spotted, and none where there are no lookouts', () => {
    const slow = make(mission({ parTime: 1, stages: [{ type: 'return', text: 'Home' }] }));
    slow.q.armed = true;
    run(slow.s, slow.q, 2);
    place(slow.q, 0, SPAWN_HEIGHT, 0, { armed: false, onGround: true });
    run(slow.s, slow.q, 0.02);
    const r = slow.s.result as MissionResult;
    expect(r.breakdown.map((b) => b.label)).toEqual(['Mission complete', 'Time bonus', 'Drones in reserve']);
    expect(r.breakdown[1].points).toBe(0);

    const seen = make(mission({ lookouts: [{ x: 0, z: 0, height: 10, range: 100 }], stages: [{ type: 'return', text: 'Home' }] }));
    place(seen.q, 0, 10, -4);
    run(seen.s, seen.q, 1.3);
    place(seen.q, 0, SPAWN_HEIGHT, 0, { armed: false, onGround: true });
    run(seen.s, seen.q, 0.02);
    const r2 = seen.s.result as MissionResult;
    expect(r2.completed).toBe(true);
    expect(r2.spotted).toBe(true);
    expect(r2.breakdown.some((b) => b.label === 'Never spotted')).toBe(false);
  });

  it('keeps the points earned on a failed run, with no completion lines', () => {
    const { s, q } = make(mission({ ...def, drones: 1 }));
    place(q, 0, 3, -20);
    run(s, q, 0.02);
    place(q, 40, 0.1, 0, { crashed: true });
    run(s, q, 0.02);
    const r = s.result as MissionResult;
    expect(r.completed).toBe(false);
    expect(r.breakdown).toEqual([{ label: 'Checkpoints', points: POINTS_CHECKPOINT }]);
    expect(r.score).toBe(POINTS_CHECKPOINT);
    expect(r.stars).toBe(0);
  });
});

// ------------------------------------------------------------------ colliders and sight

describe('mission colliders and line of sight', () => {
  it('makes parked targets, towers and masts solid, and leaves moving targets out', () => {
    const def = mission({
      targets: [
        target('parked', 'fuel', 10, -20, { heading: 0.5 }),
        target('moving', 'truck', 0, 0, { path: { points: [[0, 0], [10, 0]], speed: 5, loop: false } }),
      ],
      lookouts: [{ x: 30, z: 30, height: 9, range: 80 }],
      jammers: [{ x: -30, z: 30, radius: 60 }],
    });
    const c = missionColliders(def, new World({ flat: 2 }));
    const f = TARGET_SHAPE.fuel;
    expect(c.boxes).toEqual([{ cx: 10, cy: 2 + f.hy, cz: -20, hx: f.hx, hy: f.hy, hz: f.hz, yaw: 0.5 }]);
    expect(c.capsules).toEqual([
      { ax: 30, ay: 2, az: 30, bx: 30, by: 11, bz: 30, r: LOOKOUT_TOWER_RADIUS },
      { ax: -30, ay: 2, az: 30, bx: -30, by: 2 + JAMMER_MAST_HEIGHT, bz: 30, r: JAMMER_MAST_RADIUS },
    ]);
  });

  it('sees along a clear line and not through the ground or a box', () => {
    const world = new World({ flat: 0 });
    expect(sightClear(world, 0, 5, 0, 40, 5, 0, 0.5, 3)).toBe(true);
    // A line that dips under the ground between its ends.
    expect(sightClear(world, 0, 1, 0, 40, -3, 0, 0.5, 3)).toBe(false);
    world.addBox({ cx: 20, cy: 5, cz: 0, hx: 0.3, hy: 4, hz: 4, yaw: 0 });
    expect(sightClear(world, 0, 5, 0, 40, 5, 0, 0.5, 3)).toBe(false);
    expect(sightClear(world, 0, 12, 0, 40, 12, 0, 0.5, 3)).toBe(true);
    // The blocking box is within the part that is skipped near the far end.
    expect(sightClear(world, 0, 5, 0, 21, 5, 0, 0.5, 3)).toBe(true);
  });

  it('a lookout on its own tower is not blinded by it', () => {
    const def = mission({ lookouts: [{ x: 0, z: 0, height: 10, range: 100 }], stages: [{ type: 'return', text: 'Home' }] });
    const world = new World({ flat: 0 });
    for (const c of missionColliders(def, world).capsules) world.addCapsule(c);
    const { s, q } = make(def, world);
    place(q, 0, 6, -40);
    run(s, q, 0.5);
    expect(s.ops.seen).toBe(true);
  });
});

// ------------------------------------------------------------------ campaign

function memoryStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

function done(missionId: string, over: Partial<MissionResult> = {}): MissionResult {
  return {
    missionId,
    completed: true,
    failReason: null,
    score: 1500,
    stars: 1,
    time: 90,
    dronesLost: 0,
    spotted: false,
    assist: 'angle',
    breakdown: [],
    isBest: false,
    ...over,
  };
}

describe('campaign store', () => {
  const missions = [mission({ id: 'one' }), mission({ id: 'two' }), mission({ id: 'three' })];

  it('starts empty with only the first mission open', () => {
    const c = new CampaignStore(memoryStore(), missions);
    expect(c.get('one')).toEqual({ attempts: 0, bestScore: 0, bestStars: 0, bestTime: null });
    expect(missions.map((m) => c.isUnlocked(m))).toEqual([true, false, false]);
    expect(c.totalScore()).toBe(0);
    expect(c.isUnlocked(mission({ id: 'elsewhere' }))).toBe(true);
  });

  it('opens the next mission on a completed run, not on a failed one', () => {
    const c = new CampaignStore(memoryStore(), missions);
    const failed = done('one', { completed: false, stars: 0, score: 200, failReason: 'Out of drones' });
    c.record(failed);
    expect(failed.isBest).toBe(false);
    expect(c.get('one')).toEqual({ attempts: 1, bestScore: 0, bestStars: 0, bestTime: null });
    expect(c.isUnlocked(missions[1])).toBe(false);
    c.record(done('one'));
    expect(c.isUnlocked(missions[1])).toBe(true);
    expect(c.isUnlocked(missions[2])).toBe(false);
  });

  it('keeps the best score, stars and time, and says when a run is a best', () => {
    const c = new CampaignStore(memoryStore(), missions);
    const first = done('one', { score: 1500, stars: 1, time: 90 });
    c.record(first);
    expect(first.isBest).toBe(true);
    const worse = done('one', { score: 1200, stars: 1, time: 70 });
    c.record(worse);
    expect(worse.isBest).toBe(false);
    const better = done('one', { score: 2600, stars: 3, time: 95 });
    c.record(better);
    expect(better.isBest).toBe(true);
    expect(c.get('one')).toEqual({ attempts: 3, bestScore: 2600, bestStars: 3, bestTime: 70 });
    c.record(done('two', { score: 900 }));
    expect(c.totalScore()).toBe(3500);
    expect(c.totalStars()).toEqual({ earned: 4, possible: 9 });
  });

  it('survives a reload, ignores a damaged save and can be reset', () => {
    const store = memoryStore();
    new CampaignStore(store, missions).record(done('one', { score: 2000, stars: 2 }));
    expect(new CampaignStore(store, missions).get('one')).toMatchObject({ bestScore: 2000, bestStars: 2 });

    store.map.set(CAMPAIGN_KEY, '{broken');
    expect(new CampaignStore(store, missions).get('one').attempts).toBe(0);
    store.map.set(CAMPAIGN_KEY, '[1,2,3]');
    expect(new CampaignStore(store, missions).totalScore()).toBe(0);
    store.map.set(CAMPAIGN_KEY, JSON.stringify({ one: { attempts: 'lots', bestScore: -5, bestStars: 99, bestTime: 'soon' }, two: 7 }));
    const odd = new CampaignStore(store, missions);
    expect(odd.get('one')).toEqual({ attempts: 0, bestScore: 0, bestStars: 3, bestTime: null });
    expect(odd.get('two')).toEqual({ attempts: 0, bestScore: 0, bestStars: 0, bestTime: null });

    const c = new CampaignStore(store, missions);
    c.record(done('one'));
    c.reset();
    expect(c.get('one').attempts).toBe(0);
    expect(new CampaignStore(store, missions).isUnlocked(missions[1])).toBe(false);
  });

  it('keeps working when storage throws', () => {
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const c = new CampaignStore(broken, missions);
    c.record(done('one'));
    expect(c.get('one').bestStars).toBe(1);
    expect(c.isUnlocked(missions[1])).toBe(true);
  });
});

describe('ranks', () => {
  it('has eight, starting at zero and rising', () => {
    expect(RANKS).toHaveLength(8);
    expect(RANKS[0].score).toBe(0);
    for (let i = 1; i < RANKS.length; i++) expect(RANKS[i].score).toBeGreaterThan(RANKS[i - 1].score);
    expect(new Set(RANKS.map((r) => r.name)).size).toBe(8);
  });

  it('finds the rank for a score and how far the next one is', () => {
    expect(rankFor(0)).toEqual({ index: 0, name: RANKS[0].name, floor: 0, next: RANKS[1].score });
    expect(rankFor(RANKS[1].score - 1).index).toBe(0);
    expect(rankFor(RANKS[1].score).index).toBe(1);
    expect(rankFor(RANKS[3].score + 10)).toEqual({ index: 3, name: RANKS[3].name, floor: RANKS[3].score, next: RANKS[4].score });
    expect(rankFor(1e9)).toEqual({ index: 7, name: RANKS[7].name, floor: RANKS[7].score, next: null });
    expect(rankFor(-50).index).toBe(0);
    expect(rankFor(Number.NaN).index).toBe(0);
  });
});
