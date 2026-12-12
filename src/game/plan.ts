/**
 * The pilot's plan for an operation: where to launch from, the route they
 * mean to fly, how high, and when to turn back. And what that route costs:
 * how long it is, how much battery it takes, how long each sentry post can
 * see it, where the picture will be weak.
 *
 * The figures use the tests the mission itself uses (the same line of sight,
 * the same rate at which a post's bar fills), so what the plan screen says is
 * what the flight will find, for a drone that keeps to the line at the planned
 * height and speed. A pilot who flies it differently gets something else, and
 * the debrief shows both.
 *
 * Pure: no screen, no storage.
 */

import type { SpecSheet } from '../sim/bench';
import { EXPOSURE_DECAY, sightClear } from './mission';
import type { MissionDef, MissionWorld } from './missionTypes';

export interface Waypoint {
  x: number;
  z: number;
}

export interface FlightPlan {
  /** Index into `launchPoints(def)`. */
  launch: number;
  waypoints: Waypoint[];
  /** Height above the ground the route is planned at (m). */
  height: number;
  /** Battery fraction at which to be called home; 0 for no call. */
  bingo: number;
}

export const MAX_WAYPOINTS = 12;
export const PLAN_HEIGHTS = [3, 6, 12, 25, 40];
export const DEFAULT_HEIGHT = 6;

export interface LaunchPoint {
  name: string;
  x: number;
  z: number;
  heading: number;
}

/** Where the operation may be launched from: its own pad first, then any others it offers. */
export function launchPoints(def: MissionDef): LaunchPoint[] {
  return [{ name: def.launchName ?? 'Launch point', ...def.launch }, ...(def.launches ?? [])];
}

/** The operation as it will be flown with this plan: launched from the pad the pilot chose. */
export function planDef(def: MissionDef, plan: FlightPlan | null): MissionDef {
  if (!plan || plan.launch <= 0) return def;
  const p = launchPoints(def)[plan.launch];
  return p ? { ...def, launch: { x: p.x, z: p.z, heading: p.heading } } : def;
}

/**
 * A route through everything the operation asks for, in the order it asks:
 * the ready-made plan, for a pilot who would rather just fly.
 */
export function suggestRoute(def: MissionDef, launch: Waypoint): Waypoint[] {
  const out: Waypoint[] = [];
  let at = launch;
  for (const s of def.stages) {
    if (s.type === 'route') {
      for (const c of s.checkpoints) out.push((at = { x: c.x, z: c.z }));
    } else if (s.type === 'deliver') {
      for (const d of s.drops) out.push((at = { x: d.x, z: d.z }));
    } else if (s.type === 'return') {
      out.push((at = { x: launch.x, z: launch.z }));
    } else {
      // Things to find or hit can be taken in any order: nearest first. Ones that drive about have no place to plan to.
      const left = s.targets.map((id) => def.targets.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => !!t && !t.path);
      while (left.length > 0) {
        let best = 0;
        for (let i = 1; i < left.length; i++) if (Math.hypot(left[i]!.x - at.x, left[i]!.z - at.z) < Math.hypot(left[best]!.x - at.x, left[best]!.z - at.z)) best = i;
        const t = left.splice(best, 1)[0]!;
        out.push((at = { x: t.x, z: t.z }));
      }
    }
  }
  // Too many to keep: thin them evenly, always keeping the last.
  if (out.length > MAX_WAYPOINTS) {
    const keep: Waypoint[] = [];
    for (let i = 0; i < MAX_WAYPOINTS; i++) keep.push(out[Math.round((i * (out.length - 1)) / (MAX_WAYPOINTS - 1))]!);
    return keep;
  }
  return out;
}

export function defaultPlan(def: MissionDef): FlightPlan {
  return { launch: 0, waypoints: suggestRoute(def, def.launch), height: DEFAULT_HEIGHT, bingo: 0 };
}

/** Make a stored plan safe to use with the operation as it is now. */
export function cleanPlan(def: MissionDef, p: Partial<FlightPlan> | null | undefined): FlightPlan {
  const base = defaultPlan(def);
  if (!p) return base;
  const pads = launchPoints(def).length;
  const launch = Number.isInteger(p.launch) && p.launch! >= 0 && p.launch! < pads ? p.launch! : 0;
  const waypoints = Array.isArray(p.waypoints)
    ? p.waypoints.filter((w) => w && Number.isFinite(w.x) && Number.isFinite(w.z)).slice(0, MAX_WAYPOINTS).map((w) => ({ x: w.x, z: w.z }))
    : suggestRoute(def, launchPoints(def)[launch]!);
  const height = typeof p.height === 'number' && p.height >= 2 && p.height <= 60 ? p.height : DEFAULT_HEIGHT;
  const bingo = typeof p.bingo === 'number' && p.bingo >= 0 && p.bingo <= 0.8 ? p.bingo : 0;
  return { launch, waypoints, height, bingo };
}

/** What the plan needs to know of the aircraft. */
export interface Craft {
  /** Speed the route is costed at (m/s). */
  cruise: number;
  /** Flight time at that speed, to the low-battery warning (s). */
  endurance: number;
  /** Distance from the launch point at which the picture starts to go (m). */
  range: number;
}

/** From the bench's figures: cruise at under half the top speed, on about three quarters of the hover time. */
export function craftOf(sheet: SpecSheet): Craft {
  return { cruise: Math.max(4, Math.min(14, (sheet.topSpeed / 3.6) * 0.42)), endurance: sheet.hoverMin * 60 * 0.75, range: sheet.range };
}

/** The reference five-inch, for when there is no build to ask. */
export const STOCK_CRAFT: Craft = { cruise: 12, endurance: 420, range: 900 };

export interface PlanSample {
  x: number;
  z: number;
  /** A sentry post can see the drone here. */
  seen: boolean;
  /** Inside a jammer's reach. */
  jammed: boolean;
  /** Further from the launch point than the picture reaches cleanly. */
  far: boolean;
  /** Something solid is in the way at the planned height. */
  blocked: boolean;
}

export interface PlanStats {
  /** Length of the route over the ground (m), and the time and battery it takes at the cruise speed. */
  length: number;
  seconds: number;
  /** Share of the battery used, 0..1 and beyond. */
  battery: number;
  /** For each sentry post: seconds the route is in its view. */
  seenSeconds: number[];
  /** The most any post's bar fills along the route, 0..1; at 1 the drone is shot down. */
  exposure: number;
  /** Where along the route (m from the launch) the bar would fill, or -1. */
  shotAt: number;
  /** Seconds inside a jammer's reach, and whether the route passes through the middle of one, where the link is lost. */
  jammedSeconds: number;
  throughCore: boolean;
  /** Metres of the route flown beyond the picture's range. */
  farMetres: number;
  /** Metres of the route that pass through something solid. */
  blockedMetres: number;
  /** The route, every few metres, with what is true at each point: for drawing. */
  samples: PlanSample[];
}

/** Distance between the points a route is examined at (m). */
const STEP = 3;
const SCRATCH = { depth: 0, nx: 0, ny: 0, nz: 0 };

/** What flying the route would cost. `world` must hold the operation's own solid things. */
export function planStats(def: MissionDef, plan: FlightPlan, world: MissionWorld, craft: Craft = STOCK_CRAFT): PlanStats {
  const flown = planDef(def, plan);
  const start = flown.launch;
  const pts: Waypoint[] = [{ x: start.x, z: start.z }, ...plan.waypoints];
  const eyes = flown.lookouts.map((l) => world.heightAt(l.x, l.z) + l.height);
  const seenSeconds = flown.lookouts.map(() => 0);
  const samples: PlanSample[] = [];
  let length = 0;
  let exposure = 0;
  let peak = 0;
  let shotAt = -1;
  let jammedSeconds = 0;
  let throughCore = false;
  let farMetres = 0;
  let blockedMetres = 0;
  // A fast crossing target is harder to hit: the factor the mission uses, at the cruise speed.
  const speedFactor = Math.max(0.45, Math.min(1, 1.35 - craft.cruise / 28));

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d < 0.01) continue;
    const n = Math.max(1, Math.ceil(d / STEP));
    const ds = d / n;
    const dt = ds / craft.cruise;
    for (let k = 1; k <= n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n;
      const z = a.z + ((b.z - a.z) * k) / n;
      const y = world.heightAt(x, z) + plan.height;
      length += ds;

      let best = 0;
      flown.lookouts.forEach((l, j) => {
        const dist = Math.hypot(x - l.x, y - eyes[j]!, z - l.z);
        if (dist > l.range) return;
        if (!sightClear(world, l.x, eyes[j]!, l.z, x, y, z, 2, 0.5)) return;
        seenSeconds[j]! += dt;
        const rate = 1 / (2 + (5 * dist) / l.range);
        if (rate > best) best = rate;
      });
      if (best > 0) exposure += dt * speedFactor * best;
      else exposure = Math.max(0, exposure - EXPOSURE_DECAY * dt);
      if (exposure > peak) peak = exposure;
      if (exposure >= 1 && shotAt < 0) shotAt = length;

      let jammed = false;
      for (const j of flown.jammers) {
        const r = Math.hypot(x - j.x, z - j.z);
        if (r < j.radius) jammed = true;
        if (r < j.radius * 0.3) throughCore = true;
      }
      if (jammed) jammedSeconds += dt;
      const far = Math.hypot(x - start.x, z - start.z) > craft.range;
      if (far) farMetres += ds;
      const blocked = world.collide(x, y, z, 0.4, SCRATCH);
      if (blocked) blockedMetres += ds;
      samples.push({ x, z, seen: best > 0, jammed, far, blocked });
    }
  }
  const seconds = length / craft.cruise;
  return { length, seconds, battery: seconds / craft.endurance, seenSeconds, exposure: Math.min(1, peak), shotAt, jammedSeconds, throughCore, farMetres, blockedMetres, samples };
}

/** The plan's figures in words, worst first: what the plan screen lists. Each has a kind for its colour. */
export function planNotes(def: MissionDef, plan: FlightPlan, s: PlanStats): { kind: 'good' | 'warn' | 'bad'; text: string }[] {
  const out: { kind: 'good' | 'warn' | 'bad'; text: string }[] = [];
  const flown = planDef(def, plan);
  if (plan.waypoints.length === 0) return [{ kind: 'warn', text: 'No route yet. Click on the map to add points, or take the suggested one.' }];
  if (s.blockedMetres > 0) out.push({ kind: 'bad', text: `${Math.round(s.blockedMetres)} m of this route is through something solid at ${plan.height} m up. Go round it, or change the height.` });
  if (s.shotAt >= 0) out.push({ kind: 'bad', text: `A sentry post would bring the drone down about ${Math.round(s.shotAt)} m along this route.` });
  const total = s.seenSeconds.reduce((a, b) => a + b, 0);
  if (flown.lookouts.length > 0) {
    if (total === 0) out.push({ kind: 'good', text: 'No sentry post can see this route.' });
    else if (s.shotAt < 0) out.push({ kind: 'warn', text: `In view of a sentry post for about ${Math.round(total)} s. Its bar would fill to ${Math.round(s.exposure * 100)} %.` });
  }
  if (s.throughCore) out.push({ kind: 'bad', text: 'The route passes through the middle of a jammer, where the link is lost in seconds.' });
  else if (s.jammedSeconds > 0) out.push({ kind: 'warn', text: `Inside a jammer's reach for about ${Math.round(s.jammedSeconds)} s: the picture will break up.` });
  if (s.farMetres > 0) out.push({ kind: 'warn', text: `${Math.round(s.farMetres)} m of it is beyond where this aircraft's picture stays clean.` });
  if (s.battery > 0.85) out.push({ kind: 'bad', text: `It needs about ${Math.round(s.battery * 100)} % of the battery. That leaves nothing for getting it wrong.` });
  else if (s.battery > 0.55) out.push({ kind: 'warn', text: `It uses about ${Math.round(s.battery * 100)} % of the battery.` });
  if (plan.bingo > 0 && s.battery > 1 - plan.bingo) out.push({ kind: 'warn', text: `The turn-back call at ${Math.round(plan.bingo * 100)} % will come before the route is finished.` });
  return out;
}

/** What a recording keeps of the plan. */
export interface PlanRecord {
  launch: { x: number; z: number; heading: number };
  /** Which of the operation's launch points it was (0 is its own). */
  pad: number;
  waypoints: [number, number][];
  height: number;
  bingo: number;
}

export function planRecord(def: MissionDef, plan: FlightPlan): PlanRecord {
  const l = planDef(def, plan).launch;
  return { launch: { x: l.x, z: l.z, heading: l.heading }, pad: plan.launch, waypoints: plan.waypoints.map((w) => [Math.round(w.x * 10) / 10, Math.round(w.z * 10) / 10]), height: plan.height, bingo: plan.bingo };
}
