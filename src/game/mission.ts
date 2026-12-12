/**
 * Runs one campaign mission: stage order, checkpoints, tagging, strikes,
 * deliveries, the jammers and lookouts, the drone count and the score.
 *
 * Pure logic, like training/session.ts: no renderer and no DOM. The game calls
 * `step` once per physics tick after `quad.step`, draws what `hud`, `ops` and
 * `targets` describe, and empties `events` every frame to drive effects.
 *
 * When a drone is lost the session sets `awaitingRespawn`; the game puts a
 * fresh quad on the launch pad (`respawnPose`) and calls `notifyRespawn`.
 */

import type { Sticks } from '../sim/controller';
import type { Quad } from '../sim/quad';
import { SPAWN_HEIGHT } from '../training/layout';
import type { HudMessage, ResolvedGate, ResolvedLayout, ResolvedPad, SessionHud, Vec3 } from '../training/types';
import {
  ASSIST_INFO,
  JAMMER_MAST_HEIGHT,
  JAMMER_MAST_RADIUS,
  LOOKOUT_TOWER_RADIUS,
  SUPPLY_MASS,
  TARGET_SHAPE,
  type Assist,
  type DroneLoss,
  type MissionColliders,
  type MissionDef,
  type MissionEvent,
  type MissionResult,
  type MissionRuntime,
  type MissionStage,
  type MissionWorld,
  type OpsHud,
  type OpsMarker,
  type TargetState,
} from './missionTypes';

// ------------------------------------------------------------------ tunables

export const POINTS_CHECKPOINT = 50;
export const POINTS_TAG = 150;
export const POINTS_STRIKE = 300;
export const POINTS_DELIVERY = 250;
export const POINTS_COMPLETE = 500;
export const POINTS_PER_SPARE_DRONE = 200;
export const POINTS_NEVER_SPOTTED = 300;
/** Points per second under the par time. */
export const TIME_BONUS_RATE = 10;

/** Half angle of the cone around the camera's centre that counts as aiming at a target (deg). */
export const TAG_CONE_DEG = 7;
/** Furthest a target can be tagged from (m). */
export const TAG_RANGE = 70;
/** Seconds of steady aim to mark a target, and seconds for that progress to drain away again. */
export const TAG_TIME = 1.2;
export const TAG_DECAY_TIME = 2.4;
/** Line of sight to a target is re-checked this often (s). */
export const TAG_SIGHT_INTERVAL = 0.05;
/**
 * Line-of-sight sampling. Samples are 0.3 m apart and each is a ball of
 * 0.16 m, so together they cover the whole line: a wall of any thickness in
 * the way is found. (Coarser point samples step straight over a 0.3 m wall.)
 */
export const SIGHT_STEP = 0.3;
export const SIGHT_RADIUS = 0.16;

/** A strike counts when the quad is inside the target's box grown by this much (m). */
export const STRIKE_GROW = 0.6;
/** A physical crash this close to the target's box is a strike too: solid targets stop the quad short. */
export const STRIKE_CRASH_GROW = 1.2;

/** Seconds at rest inside a drop circle for a delivery to count. */
export const DELIVER_REST_TIME = 0.8;
/** A GPS return ends when the picture has been at least this good for this long (s), or within this distance of the pad (m). */
export const RESCUE_SIGNAL = 0.7;
export const RESCUE_HOLD = 1;
export const RESCUE_HOME = 12;
/** With a cargo hook: a delivery counts from a hover below this height and this speed (m, m/s). */
export const HOOK_HEIGHT = 3;
export const HOOK_SPEED = 1.2;
/** "At rest" is slower than this (m/s). */
export const REST_SPEED = 0.4;
/** The return stage ends this close to the launch point (m). */
export const RETURN_RADIUS = 2.5;
export const LAUNCH_PAD_RADIUS = 1.5;

/** Inside this fraction of a jammer's radius the signal is zero. */
export const JAMMER_CORE = 0.3;
/** Below this signal the link is on its way out. */
export const JAMMER_DEAD_SIGNAL = 0.15;
/** Seconds of dead signal before the drone is lost. */
export const JAMMER_LOSS_TIME = 2.5;

/** Lookouts re-check their line of sight this often (s). */
export const LOOKOUT_SIGHT_INTERVAL = 0.1;
/** Exposure lost per second while unseen. */
export const EXPOSURE_DECAY = 0.35;
/** Exposure at which the pilot is told, and the "never spotted" bonus is gone. */
export const SPOTTED_AT = 0.5;
/** Lookouts ignore a drone on or just above the ground (m above ground). */
export const LOOKOUT_MIN_AGL = 0.3;

const DEG = Math.PI / 180;
const TAG_COS = Math.cos(TAG_CONE_DEG * DEG);
const MAX_MARKERS = 6;
const MARKER_INTERVAL = 0.05;

const SCRATCH = { depth: 0, nx: 0, ny: 0, nz: 0 };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Is the straight line from a to b free of ground and colliders? The line is
 * checked from `skip` metres after a to `short` metres before b.
 */
export function sightClear(
  world: MissionWorld,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  skip: number,
  short: number,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const end = len - short;
  if (len < 1e-6) return true;
  for (let d = skip; d <= end; d += SIGHT_STEP) {
    const t = d / len;
    const x = ax + dx * t;
    const y = ay + dy * t;
    const z = az + dz * t;
    if (y < world.heightAt(x, z)) return false;
    if (world.collide(x, y, z, SIGHT_RADIUS, SCRATCH)) return false;
  }
  return true;
}

/** Is a point inside a target's box (rotated by its heading), grown by `grow` on every side? */
export function insideTarget(t: TargetState, px: number, py: number, pz: number, grow: number): boolean {
  const s = TARGET_SHAPE[t.def.kind];
  const cs = Math.cos(t.heading);
  const sn = Math.sin(t.heading);
  const rx = px - t.x;
  const rz = pz - t.z;
  // world -> box local, the same rotation World.collide uses for a box with yaw = heading
  const lx = rx * cs - rz * sn;
  const lz = rx * sn + rz * cs;
  const ly = py - (t.y + s.hy);
  return Math.abs(lx) <= s.hx + grow && Math.abs(ly) <= s.hy + grow && Math.abs(lz) <= s.hz + grow;
}

/**
 * How far along a ray (origin o, unit direction d) the target's box begins, with the box grown by
 * `grow` on every side. 0 if the ray starts inside it; the distance to the box's centre plane if
 * the ray misses (callers aim at the centre, so that does not happen in practice).
 */
export function distanceToTarget(t: TargetState, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, grow: number): number {
  const s = TARGET_SHAPE[t.def.kind];
  const cs = Math.cos(t.heading);
  const sn = Math.sin(t.heading);
  // Ray in the box's own frame (the rotation `insideTarget` uses).
  const rx = ox - t.x;
  const rz = oz - t.z;
  const o = [rx * cs - rz * sn, oy - (t.y + s.hy), rx * sn + rz * cs];
  const d = [dx * cs - dz * sn, dy, dx * sn + dz * cs];
  const h = [s.hx + grow, s.hy + grow, s.hz + grow];
  let near = -Infinity;
  let far = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]!) < 1e-9) {
      if (Math.abs(o[i]!) > h[i]!) return Math.hypot(rx, oy - (t.y + s.hy), rz);
      continue;
    }
    const a = (-h[i]! - o[i]!) / d[i]!;
    const b = (h[i]! - o[i]!) / d[i]!;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  if (near > far || far < 0) return Math.hypot(rx, oy - (t.y + s.hy), rz);
  return Math.max(0, near);
}

/**
 * The rule for marking: can a camera at (x, y, z) see the centre of this target?
 * The line is checked up to where it meets the target's own box (which is solid when the target
 * is parked) and no further. Stopping a fixed distance short of the centre would let a wall that
 * stands close to the target go unseen.
 */
export function targetInSight(world: MissionWorld, t: TargetState, x: number, y: number, z: number): boolean {
  const cy = t.y + TARGET_SHAPE[t.def.kind].hy;
  const dx = t.x - x;
  const dy = cy - y;
  const dz = t.z - z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist < 1e-3) return true;
  const short = dist - distanceToTarget(t, x, y, z, dx / dist, dy / dist, dz / dist, SIGHT_RADIUS + 0.12);
  return sightClear(world, x, y, z, t.x, cy, t.z, 0.5, short);
}

/** Solid parts a mission adds to the world: parked targets, lookout towers and jammer masts. */
export function missionColliders(def: MissionDef, world: MissionWorld): MissionColliders {
  const out: MissionColliders = { boxes: [], capsules: [] };
  for (const t of def.targets) {
    if (t.path) continue;
    const s = TARGET_SHAPE[t.kind];
    out.boxes.push({ cx: t.x, cy: world.heightAt(t.x, t.z) + s.hy, cz: t.z, hx: s.hx, hy: s.hy, hz: s.hz, yaw: t.heading });
  }
  for (const l of def.lookouts) {
    const g = world.heightAt(l.x, l.z);
    out.capsules.push({ ax: l.x, ay: g, az: l.z, bx: l.x, by: g + l.height, bz: l.z, r: LOOKOUT_TOWER_RADIUS });
  }
  for (const j of def.jammers) {
    const g = world.heightAt(j.x, j.z);
    out.capsules.push({ ax: j.x, ay: g, az: j.z, bx: j.x, by: g + JAMMER_MAST_HEIGHT, bz: j.z, r: JAMMER_MAST_RADIUS });
  }
  return out;
}

const LOSS_TEXT: Record<DroneLoss, string> = {
  crash: 'Drone lost: crashed',
  jammed: 'Drone lost: video link jammed',
  shotDown: 'Drone lost: shot down',
  battery: 'Drone lost: battery empty',
  strike: 'Drone used',
};

interface PathInfo {
  /** Points of the route; for a loop the first point is repeated at the end. */
  px: number[];
  pz: number[];
  /** Distance along the route at each point. */
  at: number[];
  total: number;
}

export interface MissionOptions {
  /** FPV camera uptilt (deg): tagging aims along the camera, not the airframe. */
  cameraTilt: number;
  assist: Assist;
  /** Factor on the distance a target can be marked from: a better camera on the drone. 1 if left out. */
  tagRange?: number;
  /** The drone carries a cargo hook: supplies can be set down from a low, slow hover. */
  hook?: boolean;
  /** The drone can find its own way back (a GPS, on an assist that can fly it): jammed, it returns instead of being lost, once per drone. */
  rescue?: boolean;
  /** There is a radio, and someone on it calls a sentry's sighting: the mission keeps that warning off the screen. */
  voices?: boolean;
}

export class MissionSession implements MissionRuntime {
  readonly def: MissionDef;
  readonly layout: ResolvedLayout;
  readonly hud: SessionHud;
  readonly ops: OpsHud;
  readonly targets: TargetState[] = [];
  readonly events: MissionEvent[] = [];
  result: MissionResult | null = null;

  private readonly world: MissionWorld;
  private readonly voices: boolean;
  private readonly assist: Assist;
  /** Camera axis in the body frame: forward (-Z) tilted up. */
  private readonly camY: number;
  private readonly camZ: number;

  private readonly byId = new Map<string, TargetState>();
  private readonly paths: (PathInfo | null)[] = [];
  /** Global index of each stage's first checkpoint and first drop. */
  private readonly gateStart: number[] = [];
  private readonly dropStart: number[] = [];
  /** Targets of the current tag or strike stage. */
  private stageTargets: TargetState[] = [];
  /** Per target: when its line of sight was last checked (session clock), and the answer. */
  private readonly sightAt: number[] = [];
  private readonly sightOk: boolean[] = [];
  /** Per lookout: the same. */
  private readonly lookAt: number[] = [];
  private readonly lookOk: boolean[] = [];
  private readonly lookY: number[] = [];

  private readonly message: HudMessage = { text: '', kind: 'info', until: 0 };
  private readonly targetA: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly targetB: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly markerPool: OpsMarker[] = [];
  private readonly launchY: number;

  /** Always advances; used to rate-limit sight checks and marker refreshes. */
  private clock = 0;
  /** Mission clock: starts at the first arm. */
  private timer = 0;
  private stage = 0;
  /** Progress within the stage: checkpoints passed or drops made. */
  private stepIndex = 0;
  private rest = 0;
  private awaiting = false;
  private dronesLost = 0;
  private spotted = false;
  private jamTime = 0;
  /** How far a target can be marked from with this drone's camera (m). */
  readonly tagRange: number;
  private readonly hook: boolean;
  private readonly canRescue: boolean;
  /** This drone still has its one return. */
  private rescueLeft = false;
  private rescueOn = false;
  /** Seconds the picture has been good again during a return. */
  private rescueClear = 0;

  get rescuing(): boolean {
    return this.rescueOn;
  }

  /** Supplies not yet delivered: what the drone on the pad or in the air is carrying (kg). */
  get carried(): number {
    let kg = 0;
    const stages = this.def.stages;
    for (let i = this.stage; i < stages.length; i++) {
      const s = stages[i]!;
      if (s.type !== 'deliver') continue;
      for (let k = i === this.stage ? this.stepIndex : 0; k < s.drops.length; k++) kg += s.drops[k]!.mass ?? SUPPLY_MASS;
    }
    return kg;
  }
  private markersAt = -1;
  private pointsCheckpoints = 0;
  private pointsTags = 0;
  private pointsStrikes = 0;
  private pointsDeliveries = 0;

  constructor(def: MissionDef, world: MissionWorld, opts: MissionOptions) {
    this.def = def;
    this.world = world;
    this.assist = opts.assist;
    this.tagRange = TAG_RANGE * Math.max(0.5, opts.tagRange ?? 1);
    this.hook = opts.hook === true;
    this.canRescue = opts.rescue === true;
    this.voices = opts.voices === true;
    this.rescueLeft = this.canRescue;
    const tilt = opts.cameraTilt * DEG;
    this.camY = Math.sin(tilt);
    this.camZ = -Math.cos(tilt);

    // ----- layout for the course renderer
    const gates: ResolvedGate[] = [];
    const lg = world.heightAt(def.launch.x, def.launch.z);
    this.launchY = lg;
    const pads: ResolvedPad[] = [{ x: def.launch.x, z: def.launch.z, radius: LAUNCH_PAD_RADIUS, y: lg }];
    for (const s of def.stages) {
      this.gateStart.push(gates.length);
      this.dropStart.push(pads.length - 1);
      if (s.type === 'route') {
        for (const c of s.checkpoints) {
          const ground = world.heightAt(c.x, c.z);
          gates.push({
            x: c.x,
            z: c.z,
            agl: c.agl,
            heading: 0,
            width: 2 * c.radius,
            height: 2 * c.radius,
            kind: 'checkpoint',
            cx: c.x,
            cy: ground + c.agl,
            cz: c.z,
            ground,
          });
        }
      } else if (s.type === 'deliver') {
        for (const d of s.drops) pads.push({ x: d.x, z: d.z, radius: d.radius, y: world.heightAt(d.x, d.z) });
      }
    }
    this.layout = {
      spawn: { x: def.launch.x, z: def.launch.z, heading: def.launch.heading, y: lg + SPAWN_HEIGHT },
      gates,
      pads,
      zones: [],
      pylons: [],
    };

    // ----- targets
    for (const t of def.targets) {
      const state: TargetState = {
        def: t,
        x: t.x,
        y: world.heightAt(t.x, t.z),
        z: t.z,
        heading: t.heading,
        active: false,
        done: false,
        destroyed: false,
        progress: 0,
      };
      this.targets.push(state);
      this.byId.set(t.id, state);
      this.sightAt.push(-1);
      this.sightOk.push(false);
      this.paths.push(t.path ? buildPath(t.path.points, t.path.loop) : null);
    }
    for (const l of def.lookouts) {
      this.lookAt.push(-1);
      this.lookOk.push(false);
      this.lookY.push(world.heightAt(l.x, l.z) + l.height);
    }
    for (let i = 0; i < MAX_MARKERS; i++) this.markerPool.push({ x: 0, y: 0, z: 0, label: '', kind: 'checkpoint', progress: 0 });
    this.moveTargets();

    this.hud = {
      phase: 'ready',
      objectiveText: '',
      progressText: '',
      progress: 0,
      objectiveIndex: 0,
      objectiveCount: def.stages.length,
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
    this.ops = {
      score: 0,
      dronesLeft: Math.max(1, Math.floor(def.drones)),
      dronesTotal: Math.max(1, Math.floor(def.drones)),
      load: 0,
      exposure: 0,
      seen: false,
      signal: 1,
      timeLeft: def.timeLimit,
      markers: [],
    };
    this.enterStage(0);
    this.refreshMarkers(def.launch.x, lg, def.launch.z);
  }

  get awaitingRespawn(): boolean {
    return this.awaiting;
  }

  /** Mission clock in seconds (starts at the first arm). */
  get time(): number {
    return this.timer;
  }

  /** The stage being worked on, or null once the mission has ended. */
  get currentStage(): MissionStage | null {
    return this.hud.phase === 'finished' ? null : (this.def.stages[this.stage] ?? null);
  }

  /** Where the game should put a fresh drone: always the launch pad. */
  respawnPose(): { x: number; y: number; z: number; heading: number } {
    const l = this.def.launch;
    return { x: l.x, y: this.launchY + SPAWN_HEIGHT, z: l.z, heading: l.heading };
  }

  /** The game calls this once a fresh drone is on the pad. */
  notifyRespawn(): void {
    if (this.hud.phase !== 'flying') return;
    this.awaiting = false;
    this.ops.exposure = 0;
    this.ops.seen = false;
    this.jamTime = 0;
    this.rest = 0;
    this.sightAt.fill(-1);
    this.lookAt.fill(-1);
    // A fresh drone has its own return.
    this.rescueLeft = this.canRescue;
    this.rescueOn = false;
  }

  /** The pilot quit. */
  abort(reason: string): void {
    if (this.hud.phase === 'finished') return;
    this.finish(false, reason);
  }

  /** Call once per physics tick, after `quad.step()`. */
  step(dt: number, quad: Quad, _sticks: Sticks): void {
    const hud = this.hud;
    if (hud.phase === 'finished') return;
    this.clock += dt;
    const pos = quad.pos;
    // The drone carries what is still to be delivered. (A lost drone's load is lost with it; the next one brings the rest.)
    const load = this.awaiting ? 0 : this.carried;
    if (quad.load !== load) quad.load = load;
    this.ops.load = load;

    if (hud.phase === 'ready') {
      if (quad.armed) hud.phase = 'flying';
    }
    if (hud.phase === 'flying') {
      this.timer += dt;
      hud.timer = this.timer;
      this.ops.timeLeft = Math.max(0, this.def.timeLimit - this.timer);
      if (hud.message !== null && this.timer >= hud.message.until) hud.message = null;
      this.moveTargets();
      if (this.timer >= this.def.timeLimit) {
        this.finish(false, 'Out of time');
        return;
      }
      if (!this.awaiting) this.advance(dt, quad);
      if (this.hud.phase === 'finished') return;
    }
    if (this.clock - this.markersAt >= MARKER_INTERVAL) this.refreshMarkers(pos.x, pos.y, pos.z);
  }

  /** Strikes and crashes, then the threats, then the current stage. */
  private advance(dt: number, quad: Quad): void {
    const pos = quad.pos;
    const stage = this.def.stages[this.stage];

    if (stage && stage.type === 'strike' && (quad.armed || quad.crashed)) {
      for (let i = 0; i < this.stageTargets.length; i++) {
        const t = this.stageTargets[i];
        if (t.done) continue;
        if (insideTarget(t, pos.x, pos.y, pos.z, quad.crashed ? STRIKE_CRASH_GROW : STRIKE_GROW)) {
          this.onStrike(t, quad);
          return;
        }
      }
    }
    if (quad.crashed) {
      this.loseDrone(quad.crashReason === 'battery' ? 'battery' : 'crash', quad);
      return;
    }

    if (this.updateJammers(dt, quad)) return;
    if (this.updateLookouts(dt, quad)) return;

    if (!stage) return;
    switch (stage.type) {
      case 'route':
        this.stepRoute(stage, pos);
        break;
      case 'tag':
        this.stepTag(dt, quad);
        break;
      case 'strike':
        break;
      case 'deliver':
        this.stepDeliver(dt, stage, quad);
        break;
      case 'return':
        this.stepReturn(quad);
        break;
    }
  }

  // ------------------------------------------------------------------ stages

  private enterStage(index: number): void {
    const stages = this.def.stages;
    for (const t of this.targets) t.active = false;
    this.stageTargets = [];
    this.stepIndex = 0;
    this.rest = 0;
    if (index >= stages.length) {
      this.stage = stages.length;
      this.finish(true, null);
      return;
    }
    this.stage = index;
    const s = stages[index];
    if (s.type === 'tag' || s.type === 'strike') {
      for (const id of s.targets) {
        const t = this.byId.get(id);
        if (!t || t.done) continue;
        t.active = true;
        t.progress = 0;
        this.stageTargets.push(t);
      }
    }
    this.hud.objectiveIndex = index;
    this.hud.objectiveText = s.text;
    if (index > 0) this.events.push({ type: 'stage', index });
    this.markersAt = -1;
    this.refreshStageHud();
    // A stage with nothing in it is already done.
    const empty =
      (s.type === 'route' && s.checkpoints.length === 0) ||
      (s.type === 'deliver' && s.drops.length === 0) ||
      ((s.type === 'tag' || s.type === 'strike') && this.stageTargets.length === 0);
    if (empty) this.enterStage(index + 1);
  }

  private stageSize(s: MissionStage): number {
    if (s.type === 'route') return s.checkpoints.length;
    if (s.type === 'deliver') return s.drops.length;
    if (s.type === 'return') return 1;
    return s.targets.length;
  }

  /** Progress text, progress bar and the gate / pad highlights for the current stage. */
  private refreshStageHud(): void {
    const hud = this.hud;
    const s = this.def.stages[this.stage];
    hud.activeGate = -1;
    hud.nextGate = -1;
    hud.activePad = -1;
    if (!s) return;
    const n = this.stageSize(s);
    if (s.type === 'route') {
      const base = this.gateStart[this.stage];
      if (this.stepIndex < n) hud.activeGate = base + this.stepIndex;
      if (this.stepIndex + 1 < n) hud.nextGate = base + this.stepIndex + 1;
      hud.progress = n > 0 ? this.stepIndex / n : 1;
      hud.progressText = `${this.stepIndex} / ${n}`;
    } else if (s.type === 'deliver') {
      if (this.stepIndex < n) hud.activePad = 1 + this.dropStart[this.stage] + this.stepIndex;
      hud.progress = n > 0 ? (this.stepIndex + clamp(this.rest / DELIVER_REST_TIME, 0, 1)) / n : 1;
      hud.progressText = `${this.stepIndex} / ${n}`;
    } else if (s.type === 'return') {
      hud.activePad = 0;
      hud.progress = 0;
      hud.progressText = '';
    } else {
      let done = 0;
      let partial = 0;
      for (const id of s.targets) {
        const t = this.byId.get(id);
        if (!t) continue;
        if (t.done) done++;
        else partial += t.progress;
      }
      hud.progress = n > 0 ? clamp((done + partial) / n, 0, 1) : 1;
      hud.progressText = `${done} / ${n}`;
    }
  }

  private stepRoute(stage: Extract<MissionStage, { type: 'route' }>, pos: { x: number; y: number; z: number }): void {
    const g = this.layout.gates[this.gateStart[this.stage] + this.stepIndex];
    const c = stage.checkpoints[this.stepIndex];
    if (!g || !c) return;
    const dx = pos.x - g.cx;
    const dy = pos.y - g.cy;
    const dz = pos.z - g.cz;
    if (dx * dx + dy * dy + dz * dz > c.radius * c.radius) return;
    this.events.push({ type: 'checkpoint', index: this.gateStart[this.stage] + this.stepIndex });
    this.award('checkpoint', POINTS_CHECKPOINT, 'Checkpoint');
    this.stepIndex++;
    if (this.stepIndex >= stage.checkpoints.length) this.enterStage(this.stage + 1);
    else this.refreshStageHud();
    this.markersAt = -1;
  }

  private stepTag(dt: number, quad: Quad): void {
    const pos = quad.pos;
    const q = quad.quat;
    // Camera axis in the world: body (0, camY, camZ) rotated by the attitude.
    const vy = this.camY;
    const vz = this.camZ;
    const tx = 2 * (q.y * vz - q.z * vy);
    const ty = 2 * (-q.x * vz);
    const tz = 2 * (q.x * vy);
    const ax = q.w * tx + (q.y * tz - q.z * ty);
    const ay = vy + q.w * ty + (q.z * tx - q.x * tz);
    const az = vz + q.w * tz + (q.x * ty - q.y * tx);

    let left = 0;
    for (let i = 0; i < this.stageTargets.length; i++) {
      const t = this.stageTargets[i];
      if (t.done) continue;
      const shape = TARGET_SHAPE[t.def.kind];
      const cx = t.x;
      const cy = t.y + shape.hy;
      const cz = t.z;
      const dx = cx - pos.x;
      const dy = cy - pos.y;
      const dz = cz - pos.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      let aimed = false;
      if (dist <= this.tagRange && dist > 1e-3 && (ax * dx + ay * dy + az * dz) / dist >= TAG_COS) {
        const k = this.targets.indexOf(t);
        if (this.sightAt[k] < 0 || this.clock - this.sightAt[k] >= TAG_SIGHT_INTERVAL) {
          this.sightAt[k] = this.clock;
          this.sightOk[k] = targetInSight(this.world, t, pos.x, pos.y, pos.z);
        }
        aimed = this.sightOk[k];
      }
      if (aimed) t.progress += dt / TAG_TIME;
      else t.progress = Math.max(0, t.progress - dt / TAG_DECAY_TIME);
      if (t.progress >= 1) {
        t.progress = 1;
        t.done = true;
        t.active = false;
        this.events.push({ type: 'tagged', id: t.def.id });
        this.award('tag', POINTS_TAG, 'Marked');
        this.say(`Marked: ${t.def.label}`, 'good', 2.5);
        this.markersAt = -1;
      } else {
        left++;
      }
    }
    if (left === 0) this.enterStage(this.stage + 1);
    else this.refreshStageHud();
  }

  private onStrike(t: TargetState, quad: Quad): void {
    const shape = TARGET_SHAPE[t.def.kind];
    t.done = true;
    t.destroyed = true;
    t.active = false;
    t.progress = 0;
    this.events.push({ type: 'explosion', x: t.x, y: t.y + shape.hy, z: t.z, big: true });
    this.award('strike', POINTS_STRIKE, 'Destroyed');
    this.say(`Destroyed: ${t.def.label}`, 'good', 2.5);
    this.markersAt = -1;
    // The drone does not come back from a strike.
    if (quad.armed) quad.disarm();

    let left = 0;
    for (const s of this.stageTargets) if (!s.done) left++;
    const lastStage = this.stage >= this.def.stages.length - 1;
    if (left === 0 && lastStage) {
      // Nothing left to do, so no fresh drone is needed.
      this.enterStage(this.stage + 1);
      return;
    }
    if (left === 0) this.enterStage(this.stage + 1);
    else this.refreshStageHud();
    if (this.hud.phase === 'finished') return;
    this.loseDrone('strike', quad);
  }

  private stepDeliver(dt: number, stage: Extract<MissionStage, { type: 'deliver' }>, quad: Quad): void {
    const d = stage.drops[this.stepIndex];
    if (!d) return;
    const pos = quad.pos;
    const v = quad.vel;
    const inside = Math.hypot(pos.x - d.x, pos.z - d.z) <= d.radius;
    const speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
    const still = speed < REST_SPEED;
    // With a hook the load is lowered from a hover: low, slow and over the circle is enough.
    const hovering = this.hook && quad.armed && !quad.crashed && quad.agl < HOOK_HEIGHT && speed < HOOK_SPEED;
    if (inside && ((quad.onGround && still) || hovering)) this.rest += dt;
    else this.rest = 0;
    if (this.rest >= DELIVER_REST_TIME) {
      this.events.push({ type: 'delivered', index: this.dropStart[this.stage] + this.stepIndex });
      this.award('delivery', POINTS_DELIVERY, 'Delivered');
      this.say(`Delivered: ${d.label}. ${Math.round((d.mass ?? SUPPLY_MASS) * 1000)} g lighter`, 'good', 2.5);
      this.stepIndex++;
      this.rest = 0;
      this.markersAt = -1;
      if (this.stepIndex >= stage.drops.length) {
        this.enterStage(this.stage + 1);
        return;
      }
    }
    this.refreshStageHud();
  }

  private stepReturn(quad: Quad): void {
    const l = this.def.launch;
    const pos = quad.pos;
    const v = quad.vel;
    if (quad.armed || !quad.onGround) return;
    if (Math.hypot(pos.x - l.x, pos.z - l.z) > RETURN_RADIUS) return;
    if (Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) >= REST_SPEED) return;
    this.hud.progress = 1;
    this.enterStage(this.stage + 1);
  }

  // ------------------------------------------------------------------ threats

  /** Returns true if the drone was lost. */
  private updateJammers(dt: number, quad: Quad): boolean {
    const jammers = this.def.jammers;
    let raw = 1;
    const pos = quad.pos;
    for (let i = 0; i < jammers.length; i++) {
      const j = jammers[i];
      if (!(j.radius > 0)) continue;
      const d = Math.hypot(pos.x - j.x, pos.z - j.z);
      const s = clamp((d / j.radius - JAMMER_CORE) / (1 - JAMMER_CORE), 0, 1);
      if (s < raw) raw = s;
    }
    const ops = this.ops;
    ops.signal += (raw - ops.signal) * (1 - Math.exp(-dt * 8));
    if (this.rescueOn) {
      // The drone is flying itself and needs no picture. It hands back once the picture has held for a moment, or it is home, or it is down.
      this.jamTime = 0;
      // Said for as long as it lasts: the sticks do nothing meanwhile, and the pilot should know why.
      this.say('No picture. The drone is flying itself back on GPS', 'bad', 0.6);
      this.rescueClear = raw > RESCUE_SIGNAL ? this.rescueClear + dt : 0;
      const home = Math.hypot(pos.x - this.def.launch.x, pos.z - this.def.launch.z) < RESCUE_HOME;
      if (this.rescueClear >= RESCUE_HOLD || home || !quad.armed || quad.crashed) {
        this.rescueOn = false;
        this.events.push({ type: 'rescue', on: false });
        if (quad.armed && !quad.crashed) this.say('Picture back. You have control', 'good', 3);
      }
      return false;
    }
    if (!quad.armed) {
      this.jamTime = Math.max(0, this.jamTime - dt);
      return false;
    }
    if (raw < JAMMER_DEAD_SIGNAL) this.jamTime += dt;
    else this.jamTime = Math.max(0, this.jamTime - dt);
    if (this.jamTime >= JAMMER_LOSS_TIME) {
      if (this.rescueLeft) {
        // A GPS: no picture, but the drone knows where the pad is. Once.
        this.rescueLeft = false;
        this.rescueOn = true;
        this.rescueClear = 0;
        this.jamTime = 0;
        this.events.push({ type: 'rescue', on: true });
        this.say('Picture lost. Returning on GPS', 'bad', 4);
        return false;
      }
      ops.signal = 0;
      this.loseDrone('jammed', quad);
      return true;
    }
    return false;
  }

  /** Returns true if the drone was lost. */
  private updateLookouts(dt: number, quad: Quad): boolean {
    const lookouts = this.def.lookouts;
    const ops = this.ops;
    if (lookouts.length === 0) return false;
    const pos = quad.pos;
    let best = 0;
    if (quad.armed && quad.agl > LOOKOUT_MIN_AGL) {
      for (let i = 0; i < lookouts.length; i++) {
        const l = lookouts[i];
        const ey = this.lookY[i];
        const dx = pos.x - l.x;
        const dy = pos.y - ey;
        const dz = pos.z - l.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > l.range) continue;
        if (this.lookAt[i] < 0 || this.clock - this.lookAt[i] >= LOOKOUT_SIGHT_INTERVAL) {
          this.lookAt[i] = this.clock;
          this.lookOk[i] = sightClear(this.world, l.x, ey, l.z, pos.x, pos.y, pos.z, 2, 0.5);
        }
        if (!this.lookOk[i]) continue;
        const rate = 1 / (2 + (5 * d) / l.range);
        if (rate > best) best = rate;
      }
    }
    ops.seen = best > 0;
    if (best > 0) {
      const v = quad.vel;
      const speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
      // A fast crossing target is harder to hit than a hovering one.
      const speedFactor = clamp(1.35 - speed / 28, 0.45, 1);
      ops.exposure += dt * speedFactor * best;
    } else {
      ops.exposure = Math.max(0, ops.exposure - EXPOSURE_DECAY * dt);
    }
    if (!this.spotted && ops.exposure >= SPOTTED_AT) {
      this.spotted = true;
      this.events.push({ type: 'spotted' });
      if (!this.voices) this.say('A lookout has seen you. Break line of sight.', 'warn', 3);
    }
    if (ops.exposure >= 1) {
      ops.exposure = 1;
      this.events.push({ type: 'explosion', x: pos.x, y: pos.y, z: pos.z, big: false });
      this.loseDrone('shotDown', quad);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ drones, score, end

  private loseDrone(reason: DroneLoss, quad: Quad): void {
    const ops = this.ops;
    this.dronesLost++;
    ops.dronesLeft = Math.max(0, ops.dronesLeft - 1);
    this.hud.crashes = this.dronesLost;
    // Lost while flying itself back: the return is over.
    if (this.rescueOn) {
      this.rescueOn = false;
      this.events.push({ type: 'rescue', on: false });
    }
    this.events.push({ type: 'droneLost', reason });
    // A drone that is jammed, shot down or spent falls out of the sky.
    if (quad.armed) quad.disarm();
    for (const t of this.targets) if (!t.done) t.progress = 0;
    this.rest = 0;
    if (ops.dronesLeft <= 0) {
      this.finish(false, 'Out of drones');
      return;
    }
    this.awaiting = true;
    if (reason !== 'strike') this.say(LOSS_TEXT[reason], 'bad', 4);
    this.refreshStageHud();
    this.markersAt = -1;
  }

  private award(kind: 'checkpoint' | 'tag' | 'strike' | 'delivery', points: number, text: string): void {
    if (kind === 'checkpoint') this.pointsCheckpoints += points;
    else if (kind === 'tag') this.pointsTags += points;
    else if (kind === 'strike') this.pointsStrikes += points;
    else this.pointsDeliveries += points;
    this.ops.score = this.pointsCheckpoints + this.pointsTags + this.pointsStrikes + this.pointsDeliveries;
    this.events.push({ type: 'score', points, text });
  }

  private say(text: string, kind: HudMessage['kind'], seconds: number): void {
    this.message.text = text;
    this.message.kind = kind;
    this.message.until = this.timer + seconds;
    this.hud.message = this.message;
  }

  private finish(completed: boolean, failReason: string | null): void {
    const hud = this.hud;
    if (hud.phase === 'finished') return;
    hud.phase = 'finished';
    this.awaiting = false;

    const breakdown: { label: string; points: number }[] = [];
    const line = (label: string, points: number): void => {
      breakdown.push({ label, points });
    };
    if (this.pointsCheckpoints > 0) line('Checkpoints', this.pointsCheckpoints);
    if (this.pointsTags > 0) line('Targets marked', this.pointsTags);
    if (this.pointsStrikes > 0) line('Targets destroyed', this.pointsStrikes);
    if (this.pointsDeliveries > 0) line('Deliveries', this.pointsDeliveries);
    if (completed) {
      line('Mission complete', POINTS_COMPLETE);
      line('Time bonus', Math.max(0, Math.round((this.def.parTime - this.timer) * TIME_BONUS_RATE)));
      line('Drones in reserve', POINTS_PER_SPARE_DRONE * this.ops.dronesLeft);
      if (this.def.lookouts.length > 0 && !this.spotted) line('Never spotted', POINTS_NEVER_SPOTTED);
    }
    let score = 0;
    for (const b of breakdown) score += b.points;
    const info = ASSIST_INFO[this.assist];
    if (info.multiplier > 1) {
      const extra = Math.round(score * (info.multiplier - 1));
      line(info.label, extra);
      score += extra;
    }
    const stars = completed ? 1 + (score >= this.def.stars[0] ? 1 : 0) + (score >= this.def.stars[1] ? 1 : 0) : 0;

    this.result = {
      missionId: this.def.id,
      completed,
      failReason: completed ? null : failReason,
      score,
      stars,
      time: this.timer,
      dronesLost: this.dronesLost,
      spotted: this.spotted,
      assist: this.assist,
      breakdown,
      isBest: false,
    };

    for (const t of this.targets) t.active = false;
    hud.objectiveText = completed ? 'Mission complete' : (failReason ?? 'Mission ended');
    hud.progressText = '';
    if (completed) hud.progress = 1;
    hud.target = null;
    hud.nextTarget = null;
    hud.activeGate = -1;
    hud.nextGate = -1;
    hud.activePad = -1;
    this.ops.markers.length = 0;
    this.ops.seen = false;
  }

  // ------------------------------------------------------------------ targets and markers

  /** Put every moving target where the mission clock says it is. */
  private moveTargets(): void {
    for (let i = 0; i < this.targets.length; i++) {
      const p = this.paths[i];
      const t = this.targets[i];
      const path = t.def.path;
      if (!p || !path || p.total <= 0) continue;
      // A destroyed vehicle stays where it was hit.
      if (t.destroyed) continue;
      let s = Math.max(0, path.speed) * this.timer;
      if (path.loop) s %= p.total;
      else if (s > p.total) s = p.total;
      // Find the segment that holds distance s.
      let k = 0;
      while (k + 2 < p.at.length && p.at[k + 1] <= s) k++;
      const len = p.at[k + 1] - p.at[k];
      const f = len > 1e-9 ? (s - p.at[k]) / len : 0;
      const dx = p.px[k + 1] - p.px[k];
      const dz = p.pz[k + 1] - p.pz[k];
      t.x = p.px[k] + dx * f;
      t.z = p.pz[k] + dz * f;
      t.y = this.world.heightAt(t.x, t.z);
      if (dx * dx + dz * dz > 1e-12) t.heading = Math.atan2(-dx, -dz);
    }
  }

  /** What the pilot should be heading for, nearest first, and the HUD's two target points. */
  private refreshMarkers(qx: number, qy: number, qz: number): void {
    this.markersAt = this.clock;
    const out = this.ops.markers;
    out.length = 0;
    const hud = this.hud;
    hud.nextTarget = null;
    const s = this.def.stages[this.stage];
    if (!s || hud.phase === 'finished') {
      hud.target = null;
      return;
    }
    const put = (x: number, y: number, z: number, label: string, kind: OpsMarker['kind'], progress: number): void => {
      const m = this.markerPool[out.length];
      m.x = x;
      m.y = y;
      m.z = z;
      m.label = label;
      m.kind = kind;
      m.progress = progress;
      out.push(m);
    };
    if (s.type === 'route') {
      const base = this.gateStart[this.stage];
      const g = this.layout.gates[base + this.stepIndex];
      if (g) put(g.cx, g.cy, g.cz, `Checkpoint ${this.stepIndex + 1}`, 'checkpoint', 0);
      const n = this.layout.gates[base + this.stepIndex + 1];
      if (n && this.stepIndex + 1 < s.checkpoints.length) {
        this.targetB.x = n.cx;
        this.targetB.y = n.cy;
        this.targetB.z = n.cz;
        hud.nextTarget = this.targetB;
      }
    } else if (s.type === 'deliver') {
      const d = s.drops[this.stepIndex];
      const pad = this.layout.pads[1 + this.dropStart[this.stage] + this.stepIndex];
      if (d && pad) put(pad.x, pad.y, pad.z, d.label, 'drop', 0);
    } else if (s.type === 'return') {
      put(this.def.launch.x, this.launchY, this.def.launch.z, 'Launch pad', 'home', 0);
    } else {
      // Up to six targets, nearest first.
      const list = this.stageTargets.filter((t) => !t.done);
      const dist = (t: TargetState): number => {
        const dx = t.x - qx;
        const dy = t.y + TARGET_SHAPE[t.def.kind].hy - qy;
        const dz = t.z - qz;
        return dx * dx + dy * dy + dz * dz;
      };
      list.sort((a, b) => dist(a) - dist(b));
      const kind = s.type === 'tag' ? 'tag' : 'strike';
      for (let i = 0; i < list.length && i < MAX_MARKERS; i++) {
        const t = list[i];
        put(t.x, t.y + TARGET_SHAPE[t.def.kind].hy, t.z, t.def.label, kind, kind === 'tag' ? t.progress : 0);
      }
    }
    if (out.length > 0) {
      this.targetA.x = out[0].x;
      this.targetA.y = out[0].y;
      this.targetA.z = out[0].z;
      hud.target = this.targetA;
    } else {
      hud.target = null;
    }
  }
}

function buildPath(points: [number, number][], loop: boolean): PathInfo | null {
  if (points.length < 2) return null;
  const px = points.map((p) => p[0]);
  const pz = points.map((p) => p[1]);
  // A loop is a closed circuit: the last point drives back to the first.
  if (loop) {
    px.push(px[0]);
    pz.push(pz[0]);
  }
  const at = [0];
  for (let i = 1; i < px.length; i++) at.push(at[i - 1] + Math.hypot(px[i] - px[i - 1], pz[i] - pz[i - 1]));
  return { px, pz, at, total: at[at.length - 1] };
}
