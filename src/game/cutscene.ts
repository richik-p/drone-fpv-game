/**
 * Cut scenes: a short list of camera shots, made from the operation itself.
 *
 * No video and nothing authored by hand per frame. A shot says how the camera
 * moves (round a place, along a line, or standing still and following the
 * drone) and for how long; a scene is a few of them. The launch scene is
 * built from the route the pilot planned. The ending scene is built from the
 * recording of the flight that has just been flown: its best moments, seen
 * again from outside.
 *
 * Nothing here runs the simulation, so a scene cannot change a flight or its
 * recording. Strike stages are never shown again: the ending scene takes its
 * moments from the other kinds of stage only.
 *
 * Pure: positions in, positions out. Drawing is done elsewhere.
 */

import type { Run } from '../telemetry/run';
import { blankStateSample, sampleState, TICK_RATE } from '../telemetry/run';
import { sightClear } from './mission';
import type { MissionDef, MissionWorld } from './missionTypes';
import type { FlightPlan } from './plan';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TitleCard {
  /** The small line above: "Act 2 · Keeping it supplied". */
  over: string;
  title: string;
}

interface ShotBase {
  seconds: number;
  title?: TitleCard;
  /** A line at the foot of the picture. */
  caption?: string;
  /** Field of view of the lens for this shot (deg, top to bottom). Left out: 46. */
  fov?: number;
  /** The flight played back under this shot: recording time (s) at its start and at its end. */
  replay?: { from: number; to: number };
}

export type Shot = ShotBase &
  (
    | { kind: 'orbit'; centre: Vec3; radius: number; height: number; from: number; turn: number }
    | { kind: 'path'; points: Vec3[]; ahead: number }
    | { kind: 'tripod'; at: Vec3 }
  );

export interface SceneFrame {
  /** Which shot, and how far through it (0..1). */
  shot: number;
  progress: number;
  /** Where the camera is, and what it looks at. Null: at the drone. */
  pos: Vec3;
  look: Vec3 | null;
  title: TitleCard | null;
  caption: string | null;
  /** Field of view for this shot (deg). */
  fov: number;
  /** Recording time to show the drone at, or null when the scene is not a playback. */
  replayTime: number | null;
  /** 1 = full picture, 0 = black. */
  fade: number;
  /** The first frame of a new shot: a cut. */
  cut: boolean;
  done: boolean;
}

const FADE = 0.35;

function ease(u: number): number {
  const t = u < 0 ? 0 : u > 1 ? 1 : u;
  return t * t * (3 - 2 * t);
}

export class Scene {
  readonly shots: Shot[];
  readonly seconds: number;
  private time = 0;
  private last = -1;
  private readonly frame: SceneFrame = { shot: 0, progress: 0, pos: { x: 0, y: 0, z: 0 }, look: null, title: null, caption: null, fov: 46, replayTime: null, fade: 0, cut: true, done: false };
  private readonly lookAt: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(shots: Shot[]) {
    this.shots = shots;
    this.seconds = shots.reduce((a, s) => a + s.seconds, 0);
  }

  get done(): boolean {
    return this.time >= this.seconds;
  }

  /** Go straight to the end: the next step says it is done. */
  skip(): void {
    this.time = this.seconds;
  }

  step(dt: number): SceneFrame {
    this.time = Math.min(this.seconds, this.time + dt);
    const f = this.frame;
    f.done = this.time >= this.seconds || this.shots.length === 0;
    if (this.shots.length === 0) return f;
    let t = this.time;
    let i = 0;
    while (i < this.shots.length - 1 && t >= this.shots[i]!.seconds) {
      t -= this.shots[i]!.seconds;
      i++;
    }
    const s = this.shots[i]!;
    const u = s.seconds > 0 ? Math.min(1, t / s.seconds) : 1;
    f.cut = i !== this.last;
    this.last = i;
    f.shot = i;
    f.progress = u;
    f.title = s.title ?? null;
    f.caption = s.caption ?? null;
    f.fov = s.fov ?? 46;
    f.replayTime = s.replay ? s.replay.from + (s.replay.to - s.replay.from) * u : null;
    // In from black at the start, out to black at the end, and a blink at each cut between.
    const edge = Math.min(this.time / FADE, (this.seconds - this.time) / FADE);
    const blink = i > 0 ? Math.min(1, t / 0.18) : 1;
    f.fade = Math.max(0, Math.min(1, edge, blink));

    if (s.kind === 'orbit') {
      const a = s.from + s.turn * ease(u);
      f.pos.x = s.centre.x + Math.cos(a) * s.radius;
      f.pos.y = s.centre.y + s.height;
      f.pos.z = s.centre.z + Math.sin(a) * s.radius;
      this.lookAt.x = s.centre.x;
      this.lookAt.y = s.centre.y;
      this.lookAt.z = s.centre.z;
      f.look = this.lookAt;
    } else if (s.kind === 'path') {
      const total = pathLength(s.points);
      const d = total * ease(u);
      along(s.points, d, f.pos);
      // Look further down the line, and a little below the horizon.
      along(s.points, Math.min(total, d + s.ahead), this.lookAt);
      if (d + s.ahead > total) {
        // Past the end: keep looking the way the last leg went.
        const n = s.points.length;
        const a = s.points[n - 2] ?? s.points[n - 1]!;
        const b = s.points[n - 1]!;
        const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const over = d + s.ahead - total;
        this.lookAt.x = b.x + ((b.x - a.x) / l) * over;
        this.lookAt.z = b.z + ((b.z - a.z) / l) * over;
      }
      this.lookAt.y -= s.ahead * 0.35;
      f.look = this.lookAt;
    } else {
      f.pos.x = s.at.x;
      f.pos.y = s.at.y;
      f.pos.z = s.at.z;
      f.look = null;
    }
    return f;
  }
}

function pathLength(p: Vec3[]): number {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += Math.hypot(p[i]!.x - p[i - 1]!.x, p[i]!.y - p[i - 1]!.y, p[i]!.z - p[i - 1]!.z);
  return l;
}

function along(p: Vec3[], d: number, out: Vec3): void {
  let left = d;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1]!;
    const b = p[i]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (left <= l || i === p.length - 1) {
      const t = l > 0 ? Math.min(1, left / l) : 0;
      out.x = a.x + (b.x - a.x) * t;
      out.y = a.y + (b.y - a.y) * t;
      out.z = a.z + (b.z - a.z) * t;
      return;
    }
    left -= l;
  }
  const e = p[p.length - 1]!;
  out.x = e.x;
  out.y = e.y;
  out.z = e.z;
}

// ------------------------------------------------------------------ keeping the camera out of things

const HIT = { depth: 0, nx: 0, ny: 0, nz: 0 };

/** Is a camera here in the open: above the ground by `clear` metres and inside nothing solid? */
export function inTheOpen(world: MissionWorld, p: Vec3, clear = 1): boolean {
  return p.y >= world.heightAt(p.x, p.z) + clear && !world.collide(p.x, p.y, p.z, 0.6, HIT);
}

/** Lift a point until a camera could stand there. */
function lifted(world: MissionWorld, x: number, y: number, z: number, clear: number): Vec3 {
  const p = { x, y: Math.max(y, world.heightAt(x, z) + clear), z };
  for (let i = 0; i < 12 && !inTheOpen(world, p, clear); i++) p.y += 2.5;
  return p;
}

// ------------------------------------------------------------------ the launch scene

/**
 * Before the flight: a title over the place, the route from above, then the
 * drone on its pad. `def` is the operation as it will be flown (launched from
 * the pad the pilot chose).
 */
export function launchScene(def: MissionDef, plan: FlightPlan | null, world: MissionWorld, card: TitleCard): Shot[] {
  const shots: Shot[] = [];
  const pad = { x: def.launch.x, y: world.heightAt(def.launch.x, def.launch.z), z: def.launch.z };
  // Everything the operation touches, to find where to look from above.
  const pts: [number, number][] = [[pad.x, pad.z]];
  for (const t of def.targets) if (!t.path) pts.push([t.x, t.z]);
  for (const s of def.stages) {
    if (s.type === 'route') for (const c of s.checkpoints) pts.push([c.x, c.z]);
    if (s.type === 'deliver') for (const d of s.drops) pts.push([d.x, d.z]);
  }
  let cx = 0;
  let cz = 0;
  for (const [x, z] of pts) {
    cx += x / pts.length;
    cz += z / pts.length;
  }
  let reach = 40;
  for (const [x, z] of pts) reach = Math.max(reach, Math.hypot(x - cx, z - cz));
  const radius = Math.min(260, reach * 0.9 + 50);
  let top = world.heightAt(cx, cz);
  for (let a = 0; a < 6.28; a += 0.4) top = Math.max(top, world.heightAt(cx + Math.cos(a) * radius, cz + Math.sin(a) * radius));
  // Start the circle on the side the pad is on, so the place is seen the way the pilot will come at it.
  const from = Math.atan2(pad.z - cz, pad.x - cx);
  shots.push({ kind: 'orbit', seconds: 3.6, centre: { x: cx, y: world.heightAt(cx, cz), z: cz }, radius, height: top - world.heightAt(cx, cz) + 38 + radius * 0.22, from: from - 0.3, turn: 0.6, title: card, fov: 58 });

  // The route, from above and behind.
  const way = plan ? plan.waypoints : [];
  if (way.length > 0) {
    const height = Math.max(20, (plan?.height ?? 6) + 16);
    const line: Vec3[] = [];
    let ax = pad.x;
    let az = pad.z;
    line.push(lifted(world, ax, world.heightAt(ax, az) + height, az, 3));
    for (const w of way) {
      const d = Math.hypot(w.x - ax, w.z - az);
      const n = Math.max(1, Math.ceil(d / 18));
      for (let k = 1; k <= n; k++) {
        const x = ax + ((w.x - ax) * k) / n;
        const z = az + ((w.z - az) * k) / n;
        line.push(lifted(world, x, world.heightAt(x, z) + height, z, 3));
      }
      ax = w.x;
      az = w.z;
    }
    // No hopping up and down over every tree: each point is at least as high as its neighbours less a gentle slope.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < line.length; i++) line[i]!.y = Math.max(line[i]!.y, line[i - 1]!.y - 2.5);
      for (let i = line.length - 2; i >= 0; i--) line[i]!.y = Math.max(line[i]!.y, line[i + 1]!.y - 2.5);
    }
    const length = pathLength(line);
    if (length > 30) shots.push({ kind: 'path', seconds: Math.max(3.4, Math.min(6.5, length / 70)), points: line, ahead: 45, caption: 'Your route', fov: 60 });
  }

  // The drone on its pad, from low down. The camera starts behind it, so the shot ends looking the way it will fly.
  const back = Math.PI / 2 - def.launch.heading;
  let r = 1.7;
  let h = 0.5;
  const centre = { x: pad.x, y: pad.y + 0.12, z: pad.z };
  const blocked = (): boolean => {
    for (let k = 0; k <= 6; k++) {
      const a = back - 0.5 + (1.0 * k) / 6;
      if (!inTheOpen(world, { x: centre.x + Math.cos(a) * r, y: centre.y + h, z: centre.z + Math.sin(a) * r }, 0.25)) return true;
    }
    return false;
  };
  for (let i = 0; i < 5 && blocked(); i++) {
    r *= 0.8;
    h += 0.5;
  }
  shots.push({ kind: 'orbit', seconds: 3.2, centre, radius: r, height: h, from: back - 0.5, turn: 1.0, fov: 34 });
  return shots;
}

// ------------------------------------------------------------------ the lost drone, from outside

/** Where to watch a lost drone from, `t` seconds after it was lost: a slow turn round it, out of the ground and out of walls. */
export function lostCamera(world: MissionWorld, wreck: Vec3, t: number, out: Vec3): Vec3 {
  const a = 0.9 + t * 0.35;
  for (const [r, h] of [
    [3.4, 1.5],
    [2.6, 2.2],
    [1.8, 2.8],
    [1, 4],
  ] as const) {
    out.x = wreck.x + Math.cos(a) * r;
    out.z = wreck.z + Math.sin(a) * r;
    out.y = Math.max(wreck.y + h, world.heightAt(out.x, out.z) + 1);
    if (inTheOpen(world, out, 0.6) && sightClear(world, out.x, out.y, out.z, wreck.x, wreck.y + 0.3, wreck.z, 0.2, 0.6)) return out;
  }
  return out;
}

// ------------------------------------------------------------------ the ending scene

export interface Highlight {
  /** Recording time of the moment (s). */
  at: number;
  kind: 'checkpoint' | 'marked' | 'delivered' | 'home';
  caption: string;
}

/**
 * The moments of a flight worth seeing again, at most three, in the order
 * they happened: the fastest marker, the first mark or delivery, and the
 * landing that ended it. Nothing from a strike stage.
 */
export function highlights(run: Run, def: MissionDef | null): Highlight[] {
  if (!def) return [];
  const stages: { tick: number; stage: number }[] = [{ tick: 0, stage: 0 }];
  for (const e of run.events) if (e.type === 'note' && e.name === 'stage' && typeof e.value === 'number') stages.push({ tick: e.tick, stage: e.value });
  const strikeAt = (tick: number): boolean => {
    let s = 0;
    for (const p of stages) if (p.tick <= tick) s = p.stage;
    return def.stages[s]?.type === 'strike';
  };
  const st = blankStateSample();
  const seconds = run.header.ticks / TICK_RATE;
  let fastest: Highlight | null = null;
  let best = -1;
  let first: Highlight | null = null;
  for (const e of run.events) {
    if (e.type !== 'note' || strikeAt(e.tick)) continue;
    const at = e.tick / TICK_RATE;
    if (at < 1 || at > seconds - 0.4) continue;
    if (e.name === 'checkpoint') {
      const v = sampleState(run, at, st).speed;
      if (v > best) {
        best = v;
        fastest = { at, kind: 'checkpoint', caption: `Marker ${Number(e.value) + 1} at ${Math.round(v * 3.6)} km/h` };
      }
    } else if (!first && e.name === 'marked') {
      const label = def.targets.find((t) => t.id === e.value)?.label;
      first = { at, kind: 'marked', caption: label ? `Marked: ${label}` : 'Marked' };
    } else if (!first && e.name === 'delivered') {
      first = { at, kind: 'delivered', caption: 'Delivered' };
    }
  }
  const out: Highlight[] = [];
  if (fastest) out.push(fastest);
  if (first) out.push(first);
  // The landing: only if the operation was finished on the ground at home, and its last stage was not a strike.
  const last = def.stages[def.stages.length - 1];
  if (run.header.result?.completed && last && last.type !== 'strike' && seconds > 4) out.push({ at: seconds - 1.2, kind: 'home', caption: last.type === 'return' ? 'Home' : 'Down' });
  out.sort((a, b) => a.at - b.at);
  // Two moments a second apart are one moment.
  return out.filter((h, i) => i === 0 || h.at - out[i - 1]!.at > 2.5);
}

/** A place to stand a camera to watch the drone pass a point: off to one side, a little up, with the point in view. */
function tripod(world: MissionWorld, p: Vec3, dirX: number, dirZ: number): Vec3 {
  const l = Math.hypot(dirX, dirZ);
  // Across the line of flight; if the drone was not moving, anywhere will do.
  const nx = l > 0.2 ? -dirZ / l : 1;
  const nz = l > 0.2 ? dirX / l : 0;
  const fx = l > 0.2 ? dirX / l : 0;
  const fz = l > 0.2 ? dirZ / l : 1;
  const c = { x: 0, y: 0, z: 0 };
  for (const [side, ahead, up] of [
    [4.5, 2.5, 1.1],
    [-4.5, 2.5, 1.1],
    [3, 1.5, 1.8],
    [-3, 1.5, 1.8],
    [2, -2.5, 3],
    [-2, -2.5, 3],
    [0.5, -2, 5],
  ] as const) {
    c.x = p.x + nx * side + fx * ahead;
    c.z = p.z + nz * side + fz * ahead;
    c.y = Math.max(p.y + up, world.heightAt(c.x, c.z) + 1.2);
    if (inTheOpen(world, c, 0.8) && sightClear(world, c.x, c.y, c.z, p.x, p.y, p.z, 0.2, 0.5)) return c;
  }
  return lifted(world, p.x + nx * 2, p.y + 6, p.z + nz * 2, 1);
}

/** After the flight: each highlight again from a camera standing beside it. Empty when there is nothing to show. */
export function endingScene(run: Run, def: MissionDef | null, world: MissionWorld): Shot[] {
  const st = blankStateSample();
  const seconds = run.header.ticks / TICK_RATE;
  return highlights(run, def).map((h) => {
    const from = Math.max(0, h.at - (h.kind === 'home' ? 3.2 : 2.2));
    const to = Math.min(seconds, h.at + (h.kind === 'home' ? 1.1 : 1.6));
    const a = sampleState(run, Math.max(0, h.at - 0.3), st);
    const ax = a.x;
    const az = a.z;
    const b = sampleState(run, h.at, st);
    return { kind: 'tripod' as const, seconds: to - from, at: tripod(world, { x: b.x, y: b.y, z: b.z }, b.x - ax, b.z - az), caption: h.caption, replay: { from, to }, fov: 32 };
  });
}
