/**
 * The campaign checked against the real map: everything a mission puts down
 * must stand on clear, dry ground, and every marker in a building must be
 * somewhere a quad can actually get through.
 */
import { describe, expect, it } from 'vitest';
import { CampaignStore } from '../src/game/campaign';
import {
  MissionSession,
  missionColliders,
  POINTS_CHECKPOINT,
  POINTS_COMPLETE,
  POINTS_PER_SPARE_DRONE,
  sightClear,
  STRIKE_CRASH_GROW,
  TAG_RANGE,
  targetInSight,
} from '../src/game/mission';
import { buildMissions } from '../src/game/missions';
import { ASSIST_INFO, TARGET_SHAPE, type MissionDef, type TargetDef, type TargetState } from '../src/game/missionTypes';
import { addSceneryColliders, buildScenery, FIELD_CLEAR } from '../src/sim/map';
import { WATER_LEVEL, World } from '../src/sim/world';

const world = new World();
const scenery = buildScenery(world);
addSceneryColliders(world, scenery);
const missions = buildMissions(scenery);
const hit = { depth: 0, nx: 0, ny: 0, nz: 0 };
const blocked = (x: number, y: number, z: number, r: number): boolean => world.collide(x, y, z, r, hit);

/** First point along a straight line that touches something, or null. */
function firstHit(a: [number, number, number], b: [number, number, number], r: number): string | null {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const n = Math.max(1, Math.ceil(len / 0.2));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    const z = a[2] + (b[2] - a[2]) * t;
    if (y - r < world.heightAt(x, z)) return `ground at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`;
    if (blocked(x, y, z, r)) return `obstacle at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`;
  }
  return null;
}

describe('the war-zone map', () => {
  it('is the same every time it is built', () => {
    const again = buildScenery(new World());
    expect(again.warzone.boxes.length).toBe(scenery.warzone.boxes.length);
    expect(again.warzone.vehicles).toEqual(scenery.warzone.vehicles);
    expect(again.trees.length).toBe(scenery.trees.length);
  });

  it('has a village of ruins, wrecks, a power line and smoke', () => {
    const wz = scenery.warzone;
    expect(wz.boxes.length).toBeGreaterThan(900);
    expect(wz.vehicles.length).toBeGreaterThanOrEqual(25);
    expect(wz.poles.length).toBeGreaterThan(10);
    expect(wz.wires.length).toBeGreaterThan(10);
    expect(wz.smokes.length).toBeGreaterThanOrEqual(5);
    expect(new Set(wz.vehicles.map((v) => v.kind))).toEqual(new Set(['car', 'truck', 'tanker', 'bus', 'armour']));
  });

  it('keeps its roads and buildings out of the water', () => {
    for (const road of scenery.warzone.roads) {
      for (const [x, z] of road.points) {
        if (Math.hypot(x, z) > 900) continue;
        expect(world.heightAt(x, z), `road at ${x}, ${z}`).toBeGreaterThan(WATER_LEVEL + 0.5);
      }
    }
    for (const b of scenery.warzone.boxes) expect(world.heightAt(b.box.cx, b.box.cz)).toBeGreaterThan(WATER_LEVEL + 0.5);
    for (const v of scenery.warzone.vehicles) expect(v.y).toBeGreaterThan(WATER_LEVEL + 0.5);
  });

  it('leaves the flying field alone', () => {
    for (const b of scenery.warzone.boxes) expect(Math.hypot(b.box.cx, b.box.cz)).toBeGreaterThan(125);
    for (const v of scenery.warzone.vehicles) expect(Math.hypot(v.x, v.z)).toBeGreaterThan(125);
    // The field itself is still level.
    for (const [x, z] of [[0, 0], [60, -60], [-80, 40], [0, 100]] as const) expect(Math.abs(world.heightAt(x, z))).toBeLessThan(0.6);
  });

  it('has no tree standing in a building', () => {
    const walls = scenery.warzone.boxes.filter((b) => b.box.hy >= 1);
    const bad: string[] = [];
    for (const t of scenery.trees) {
      for (const b of walls) {
        const dx = t.x - b.box.cx;
        const dz = t.z - b.box.cz;
        if (Math.abs(dx) > 20 || Math.abs(dz) > 20) continue;
        if (Math.hypot(dx, dz) < Math.min(b.box.hx, b.box.hz)) bad.push(`tree at ${t.x.toFixed(0)}, ${t.z.toFixed(0)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('every opening meant to be flown through is clear', () => {
  it('has room for a quad at its centre', () => {
    expect(scenery.warzone.openings.length).toBeGreaterThan(20);
    for (const o of scenery.warzone.openings) {
      const y = world.heightAt(o.x, o.z) + o.agl;
      expect(blocked(o.x, y, o.z, 0.3), o.name).toBe(false);
      expect(Math.min(o.width, o.height), o.name).toBeGreaterThanOrEqual(1.5);
    }
  });

  it('lets a quad fly straight through the tunnels', () => {
    const centre = (name: string): [number, number, number] => {
      const o = scenery.warzone.openings.find((q) => q.name === name)!;
      expect(o, name).toBeDefined();
      return [o.x, world.heightAt(o.x, o.z) + o.agl, o.z];
    };
    const runs: [string, string][] = [
      ['block.arch-south', 'block.arch-north'],
      ['block2.arch-south', 'block2.arch-north'],
      ['warehouse.west', 'warehouse.east'],
      ['garages.bay2', 'garages.through'],
    ];
    for (const [a, b] of runs) {
      const p = centre(a);
      const q = centre(b);
      // Extend the line a few metres out of each end.
      const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const l = Math.hypot(d[0]!, d[1]!, d[2]!);
      const out = (k: number, at: [number, number, number]): [number, number, number] => [at[0] + (d[0]! / l) * k, at[1] + (d[1]! / l) * k, at[2] + (d[2]! / l) * k];
      expect(firstHit(out(-3, p), out(3, q), 0.3), `${a} to ${b}`).toBeNull();
    }
  });
});

describe('the campaign fits the map', () => {
  it('is a guided first flight and ten operations, in the order they open', () => {
    expect(missions.map((m) => m.id)).toEqual(['basic', 'first-light', 'open-house', 'eyes-on', 'courier', 'stock-take', 'needle', 'blackout', 'inside-job', 'roadblock', 'long-reach']);
    expect(missions.filter((m) => m.tutorial).map((m) => m.id)).toEqual(['basic']);
  });

  for (const m of missions) {
    describe(m.title, () => {
      it('launches from clear, dry ground', () => {
        const g = world.heightAt(m.launch.x, m.launch.z);
        expect(g).toBeGreaterThan(WATER_LEVEL + 0.5);
        expect(blocked(m.launch.x, g + 0.4, m.launch.z, 0.6)).toBe(false);
        expect(blocked(m.launch.x, g + 2, m.launch.z, 1.2)).toBe(false);
      });

      it('parks its targets on clear, dry ground', () => {
        for (const t of m.targets) {
          const s = TARGET_SHAPE[t.kind];
          const g = world.heightAt(t.x, t.z);
          expect(g, t.id).toBeGreaterThan(WATER_LEVEL + 0.5);
          if (t.path) continue; // checked along its route below
          const c = Math.cos(t.heading);
          const sn = Math.sin(t.heading);
          for (const [lx, lz] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
            const x = t.x + lx * s.hx * 0.9 * c + lz * s.hz * 0.9 * sn;
            const z = t.z - lx * s.hx * 0.9 * sn + lz * s.hz * 0.9 * c;
            expect(blocked(x, g + Math.min(1, s.hy), z, 0.2), `${t.id} corner ${lx},${lz}`).toBe(false);
          }
        }
      });

      it('drives its convoy along clear road', () => {
        for (const t of m.targets) {
          if (!t.path) continue;
          const pts = t.path.points;
          for (let i = 0; i + 1 < pts.length; i++) {
            const a = pts[i]!;
            const b = pts[i + 1]!;
            const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
            for (let k = 0; k <= n; k++) {
              const x = a[0] + ((b[0] - a[0]) * k) / n;
              const z = a[1] + ((b[1] - a[1]) * k) / n;
              if (Math.hypot(x, z) > 980) continue;
              expect(blocked(x, world.heightAt(x, z) + 1.4, z, 1.1), `${t.id} at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBe(false);
            }
          }
        }
      });

      it('puts its markers, drops, posts and masts in the clear', () => {
        for (const s of m.stages) {
          if (s.type === 'route') {
            for (const c of s.checkpoints) {
              const y = world.heightAt(c.x, c.z) + c.agl;
              expect(blocked(c.x, y, c.z, Math.min(0.3, c.radius)), `checkpoint at ${c.x.toFixed(0)}, ${c.z.toFixed(0)}`).toBe(false);
              expect(c.radius).toBeGreaterThanOrEqual(1);
            }
          }
          if (s.type === 'deliver') {
            for (const d of s.drops) {
              const g = world.heightAt(d.x, d.z);
              expect(g).toBeGreaterThan(WATER_LEVEL + 0.5);
              expect(blocked(d.x, g + 0.5, d.z, 1.2), d.label).toBe(false);
            }
          }
        }
        for (const l of m.lookouts) expect(blocked(l.x, world.heightAt(l.x, l.z) + 3, l.z, 1.2), 'sentry post').toBe(false);
        for (const j of m.jammers) {
          // A jammer may share its spot with a mast target, which is not on the map yet.
          expect(blocked(j.x, world.heightAt(j.x, j.z) + 3, j.z, 0.8), 'jammer').toBe(false);
        }
      });

      it('has work for every stage, reachable targets and sensible numbers', () => {
        const ids = new Set(m.targets.map((t) => t.id));
        const used = new Set<string>();
        for (const s of m.stages) {
          if (s.type === 'tag' || s.type === 'strike') {
            expect(s.targets.length).toBeGreaterThan(0);
            for (const id of s.targets) {
              expect(ids.has(id), id).toBe(true);
              used.add(id);
            }
          }
        }
        expect(used.size).toBe(ids.size);
        const strikes = m.stages.filter((s) => s.type === 'strike').reduce((n, s) => n + (s.type === 'strike' ? s.targets.length : 0), 0);
        // Enough drones to hit everything, with at least one to spare.
        expect(m.drones).toBeGreaterThanOrEqual(strikes + 1);
        expect(m.parTime).toBeLessThan(m.timeLimit);
        expect(m.stars[0]).toBeLessThan(m.stars[1]);
        expect(m.briefing.length).toBeGreaterThan(2);
      });

      it('starts up, and its solid parts can be added to the world', () => {
        const session = new MissionSession(m, world, { cameraTilt: 20, assist: 'angle' });
        expect(session.hud.phase).toBe('ready');
        expect(session.ops.dronesLeft).toBe(m.drones);
        expect(session.layout.pads.length).toBeGreaterThanOrEqual(1);
        const solid = missionColliders(m, world);
        expect(solid.boxes.length + solid.capsules.length).toBe(m.targets.filter((t) => !t.path).length + m.lookouts.length + m.jammers.length);
      });
    });
  }

  it('can be done: every target to mark can be seen from somewhere, and every target to destroy can be reached', () => {
    for (const m of missions) {
      for (const s of m.stages) {
        if (s.type !== 'tag' && s.type !== 'strike') continue;
        for (const id of s.targets) {
          const t = m.targets.find((q) => q.id === id)!;
          if (t.path) continue; // on the open road
          const shape = TARGET_SHAPE[t.kind];
          const g = world.heightAt(t.x, t.z);
          const cy = g + shape.hy;
          let views = 0;
          let approaches = 0;
          for (const dist of [12, 20, 32, 48, 62]) {
            if (dist > TAG_RANGE) continue;
            for (let k = 0; k < 16; k++) {
              const a = (k / 16) * Math.PI * 2;
              for (const up of [1.5, 4, 9, 16]) {
                const x = t.x + Math.cos(a) * dist;
                const z = t.z + Math.sin(a) * dist;
                const y = Math.max(world.heightAt(x, z) + up, cy);
                if (blocked(x, y, z, 0.4)) continue;
                // The engine's own rule for marking.
                if (targetInSight(world, parked(t), x, y, z)) views++;
                // A quad-sized body flying the same line, stopping at the target's surface.
                const reach = Math.hypot(shape.hx, shape.hz) + 0.5;
                const l = Math.hypot(t.x - x, cy - y, t.z - z);
                const f = Math.max(0, (l - reach) / l);
                if (firstHit([x, y, z], [x + (t.x - x) * f, y + (cy - y) * f, z + (t.z - z) * f], 0.3) === null) approaches++;
              }
            }
          }
          if (s.type === 'tag') expect(views, `${m.id}: places to see ${id} from`).toBeGreaterThan(3);
          else expect(approaches, `${m.id}: ways in to ${id}`).toBeGreaterThan(3);
        }
      }
    }
  });

  it('unlocks in order', () => {
    const map = new Map<string, string>();
    const store = new CampaignStore({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) }, missions);
    // The tutorial and the first operation are open from the start: the tutorial is offered, never required.
    expect(missions[0]!.tutorial).toBe(true);
    expect(store.isUnlocked(missions[0]!)).toBe(true);
    expect(store.isUnlocked(missions[1]!)).toBe(true);
    expect(store.isUnlocked(missions[2]!)).toBe(false);
  });
});

// ------------------------------------------------------------------ the first flight and the missions through buildings

const byId = (id: string): MissionDef => {
  const m = missions.find((q) => q.id === id);
  if (!m) throw new Error(`no mission called ${id}`);
  return m;
};

const opening = (name: string): [number, number, number] => {
  const o = scenery.warzone.openings.find((q) => q.name === name);
  if (!o) throw new Error(`no opening called ${name}`);
  return [o.x, world.heightAt(o.x, o.z) + o.agl, o.z];
};

/** The points a pilot flies to, in order, at the height the markers are at: launch, every marker and drop, and home if the mission ends there. */
function flightLine(m: MissionDef): { at: [number, number, number]; what: string }[] {
  const up = (x: number, z: number, agl: number): [number, number, number] => [x, world.heightAt(x, z) + agl, z];
  const out = [{ at: up(m.launch.x, m.launch.z, 3), what: 'launch' }];
  for (const s of m.stages) {
    if (s.type === 'route') s.checkpoints.forEach((c, i) => out.push({ at: up(c.x, c.z, c.agl), what: `marker ${i + 1}` }));
    if (s.type === 'deliver') for (const d of s.drops) out.push({ at: up(d.x, d.z, 3), what: d.label });
    if (s.type === 'return') out.push({ at: up(m.launch.x, m.launch.z, 3), what: 'home' });
  }
  return out;
}

/** Is there something solid overhead within 9 m? */
const underCover = (x: number, y: number, z: number): boolean => {
  for (let h = 0.6; h <= 9; h += 0.25) if (blocked(x, y + h, z, 0.05)) return true;
  return false;
};

/** Of 16 level directions from a point, how many end at a wall within 14 m? */
function wallsAround(x: number, y: number, z: number): number {
  let n = 0;
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    for (let d = 0.5; d <= 14; d += 0.25) {
      if (blocked(x + Math.cos(a) * d, y, z + Math.sin(a) * d, 0.05)) {
        n++;
        break;
      }
    }
  }
  return n;
}

/** Distance from a parked target's centre to the surface of its box, along a level direction. */
function toSurface(t: TargetDef, dx: number, dz: number): number {
  const s = TARGET_SHAPE[t.kind];
  const cs = Math.cos(t.heading);
  const sn = Math.sin(t.heading);
  const lx = Math.abs(dx * cs - dz * sn);
  const lz = Math.abs(dx * sn + dz * cs);
  return Math.min(lx > 1e-9 ? s.hx / lx : Infinity, lz > 1e-9 ? s.hz / lz : Infinity);
}

/** A target as the engine holds it while it stands still. */
function parked(t: TargetDef): TargetState {
  return { def: t, x: t.x, y: world.heightAt(t.x, t.z), z: t.z, heading: t.heading, active: true, done: false, destroyed: false, progress: 0 };
}

/**
 * Who can see a parked target, from points all round it out to marking range.
 * `engine` counts views the mission rules accept; `real` counts those that are
 * also clear all the way to the target's own surface, worked out independently
 * here. The rules once stopped checking about 3 m short of the target's centre,
 * which let a thin wall or a floor that close go unseen; the two must now agree.
 */
function whoSees(t: TargetDef, distances: number[]): { points: number; engine: number; real: number } {
  const s = TARGET_SHAPE[t.kind];
  const g = world.heightAt(t.x, t.z);
  const cy = g + s.hy;
  const short = Math.max(3, Math.hypot(s.hx, s.hz) + 0.4);
  let points = 0;
  let engine = 0;
  let real = 0;
  for (const dist of distances) {
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      for (const up of [1, 1.5, 2.5, 4, 6, 9, 16]) {
        const x = t.x + Math.cos(a) * dist;
        const z = t.z + Math.sin(a) * dist;
        const y = Math.max(world.heightAt(x, z) + up, g + 0.5);
        if (blocked(x, y, z, 0.4)) continue;
        points++;
        if (!targetInSight(world, parked(t), x, y, z)) continue;
        engine++;
        const level = Math.hypot(t.x - x, t.z - z);
        const exit = toSurface(t, (x - t.x) / level, (z - t.z) / level) * (Math.hypot(level, cy - y) / level);
        if (sightClear(world, x, y, z, t.x, cy, t.z, 0.5, Math.min(short, exit + 0.25))) real++;
      }
    }
  }
  return { points, engine, real };
}

describe('the first flight', () => {
  const m = byId('basic');
  const route = m.stages[0]!;

  it('is a short loop of wide markers over the field, then home, with nothing to threaten it', () => {
    expect(m.tutorial).toBe(true);
    expect(m.stages.map((s) => s.type)).toEqual(['route', 'return']);
    expect(m.targets).toEqual([]);
    expect(m.lookouts).toEqual([]);
    expect(m.jammers).toEqual([]);
    expect(m.wind).toBeUndefined();
    if (route.type !== 'route') throw new Error('first stage must be a route');
    expect(route.checkpoints.length).toBeGreaterThanOrEqual(4);
    expect(route.checkpoints.length).toBeLessThanOrEqual(5);
    for (const c of route.checkpoints) {
      expect(c.radius).toBeGreaterThanOrEqual(6);
      expect(c.agl).toBeGreaterThanOrEqual(3);
      expect(c.agl).toBeLessThanOrEqual(5);
      // Well inside the empty disc round the field.
      expect(Math.hypot(c.x, c.z)).toBeLessThan(FIELD_CLEAR - 30);
    }
    expect(m.drones).toBeGreaterThanOrEqual(5);
    expect(m.timeLimit).toBeGreaterThanOrEqual(600);
  });

  it('puts the first marker straight ahead and the second a quarter turn away', () => {
    if (route.type !== 'route') throw new Error('first stage must be a route');
    const [a, b] = route.checkpoints;
    // Heading 0 faces -Z and positive turns left, so the nose points along (-sin, -cos).
    const fx = -Math.sin(m.launch.heading);
    const fz = -Math.cos(m.launch.heading);
    const ax = a!.x - m.launch.x;
    const az = a!.z - m.launch.z;
    const ahead = ax * fx + az * fz;
    const aside = Math.abs(ax * -fz + az * fx);
    expect(ahead).toBeGreaterThan(25);
    expect(ahead).toBeLessThan(35);
    expect(aside).toBeLessThan(1);
    const bx = b!.x - a!.x;
    const bz = b!.z - a!.z;
    const turn = (Math.acos((ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz))) * 180) / Math.PI;
    expect(turn).toBeGreaterThan(70);
    expect(turn).toBeLessThan(110);
    // The loop ends near the pad.
    const last = route.checkpoints[route.checkpoints.length - 1]!;
    expect(Math.hypot(last.x - m.launch.x, last.z - m.launch.z)).toBeLessThan(30);
  });

  it('gives three stars for a clean flight in the Easy assist, however slow', () => {
    if (route.type !== 'route') throw new Error('first stage must be a route');
    // No time bonus at all, no drone lost.
    const clean = route.checkpoints.length * POINTS_CHECKPOINT + POINTS_COMPLETE + m.drones * POINTS_PER_SPARE_DRONE;
    expect(clean * ASSIST_INFO.easy.multiplier).toBeGreaterThanOrEqual(m.stars[1]);
    // And two stars with a drone lost on the way.
    expect((clean - POINTS_PER_SPARE_DRONE) * ASSIST_INFO.easy.multiplier).toBeGreaterThanOrEqual(m.stars[0]);
  });
});

describe('the two missions a beginner flies', () => {
  for (const id of ['basic', 'open-house']) {
    it(`${id}: the straight line from each marker to the next is clear, with a metre to spare`, () => {
      const line = flightLine(byId(id));
      for (let i = 0; i + 1 < line.length; i++) {
        expect(firstHit(line[i]!.at, line[i + 1]!.at, 1), `${id}: ${line[i]!.what} to ${line[i + 1]!.what}`).toBeNull();
      }
    });
  }
});

describe('Open House', () => {
  const m = byId('open-house');

  it('goes through two buildings by their widest openings, with no threats', () => {
    expect(m.lookouts).toEqual([]);
    expect(m.jammers).toEqual([]);
    expect(m.targets).toEqual([]);
    const route = m.stages[0]!;
    if (route.type !== 'route') throw new Error('first stage must be a route');
    const indoors = route.checkpoints.filter((c) => underCover(c.x, world.heightAt(c.x, c.z) + c.agl, c.z));
    expect(indoors.length).toBeGreaterThanOrEqual(5);
    // Indoors the markers are in openings at least 4.6 m across; outdoors they are wide.
    for (const c of route.checkpoints) expect(c.radius).toBeGreaterThanOrEqual(indoors.includes(c) ? 2.3 : 5);
    expect(m.parTime).toBeGreaterThanOrEqual(120);
  });

  it('lets a quad fly straight through the shed and the warehouse', () => {
    for (const [a, b] of [['shed.south', 'shed.north'], ['warehouse.east', 'warehouse.west']] as const) {
      const p = opening(a);
      const q = opening(b);
      const l = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      const out = (k: number, at: [number, number, number]): [number, number, number] => [at[0] + ((q[0] - p[0]) / l) * k, at[1] + ((q[1] - p[1]) / l) * k, at[2] + ((q[2] - p[2]) / l) * k];
      // With a metre and a half on every side, not just room for the airframe.
      expect(firstHit(out(-6, p), out(6, q), 1.5), `${a} to ${b}`).toBeNull();
    }
  });
});

describe('Stock Take', () => {
  const m = byId('stock-take');

  it('keeps its three targets inside buildings', () => {
    expect(m.targets).toHaveLength(3);
    for (const t of m.targets) {
      const y = world.heightAt(t.x, t.z) + 0.8;
      expect(wallsAround(t.x, y, t.z), `${t.id}: walls round it`).toBeGreaterThanOrEqual(10);
    }
  });

  it('hides them from most of the open, but not from everywhere', () => {
    for (const t of m.targets) {
      const far = whoSees(t, [20, 32, 48, 62]);
      expect(far.real, `${t.id}: places to see it from`).toBeGreaterThan(12);
      expect(far.real / far.points, `${t.id}: share of the open that sees it`).toBeLessThan(0.3);
    }
  });

  it('can rarely be marked through a wall', () => {
    // The rules stop checking a sight line about 3 m short of the target, so a
    // thin inner wall or a floor that close can be seen through. No outside
    // wall is that close to any of these; what is left is counted here so it
    // cannot grow unnoticed.
    for (const t of m.targets) {
      const all = whoSees(t, [5, 8, 12, 20, 32, 48, 62]);
      expect((all.engine - all.real) / all.engine, `${t.id}: share of accepted views that pass through something solid`).toBeLessThan(0.15);
    }
  });

  it('ends on a patch of bare ground that fits between the legs of the water tower', () => {
    const last = m.stages[m.stages.length - 1]!;
    if (last.type !== 'deliver') throw new Error('last stage must be a landing');
    const d = last.drops[0]!;
    const g = world.heightAt(d.x, d.z);
    expect(underCover(d.x, g + 0.5, d.z)).toBe(true);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      expect(blocked(d.x + Math.cos(a) * d.radius, g + 0.4, d.z + Math.sin(a) * d.radius, 0.25), 'edge of the circle').toBe(false);
    }
    // The sentry cannot reach it.
    for (const l of m.lookouts) expect(Math.hypot(d.x - l.x, d.z - l.z)).toBeGreaterThan(l.range);
  });

  it('has places to look at each target from where the sentry cannot see the drone', () => {
    const post = m.lookouts[0]!;
    const eye = world.heightAt(post.x, post.z) + post.height;
    const seenByPost = (x: number, y: number, z: number): boolean => Math.hypot(x - post.x, y - eye, z - post.z) <= post.range && sightClear(world, post.x, eye, post.z, x, y, z, 2, 0.5);
    for (const t of m.targets) {
      const s = TARGET_SHAPE[t.kind];
      const g = world.heightAt(t.x, t.z);
      const cy = g + s.hy;
      const short = Math.max(3, Math.hypot(s.hx, s.hz) + 0.4);
      let hidden = 0;
      for (const dist of [5, 8, 12, 20, 32, 48, 62]) {
        for (let k = 0; k < 32; k++) {
          const a = (k / 32) * Math.PI * 2;
          for (const up of [1, 1.5, 2.5, 4]) {
            const x = t.x + Math.cos(a) * dist;
            const z = t.z + Math.sin(a) * dist;
            const y = Math.max(world.heightAt(x, z) + up, g + 0.5);
            if (blocked(x, y, z, 0.4) || seenByPost(x, y, z)) continue;
            // A real view: clear all the way to the target's own surface.
            const level = Math.hypot(t.x - x, t.z - z);
            const exit = toSurface(t, (x - t.x) / level, (z - t.z) / level) * (Math.hypot(level, cy - y) / level);
            if (sightClear(world, x, y, z, t.x, cy, t.z, 0.5, Math.min(short, exit + 0.25))) hidden++;
          }
        }
      }
      expect(hidden, `${t.id}: hidden places to see it from`).toBeGreaterThan(20);
    }
    // The back door of the garages is out of the post's sight below 3 m; the front doors are not.
    const at = (name: string, up: number): boolean => {
      const o = scenery.warzone.openings.find((q) => q.name === name)!;
      return seenByPost(o.x, world.heightAt(o.x, o.z) + up, o.z);
    };
    for (const up of [0.8, 1.5, 2.5]) expect(at('garages.through', up), `back of the garages at ${up} m`).toBe(false);
    expect(at('garages.bay1', 0.8) || at('garages.bay2', 0.8) || at('garages.bay3', 0.8)).toBe(true);
    // The launch point is out of its range.
    expect(Math.hypot(m.launch.x - post.x, m.launch.z - post.z)).toBeGreaterThan(post.range);
  });
});

describe('Inside Job', () => {
  const m = byId('inside-job');
  const waysIn: Record<string, string[]> = {
    bowser: ['warehouse.side', 'warehouse.east'],
    car: ['block.arch-north', 'block.arch-south'],
    stores: ['garages.bay3'],
  };

  it('keeps its three targets inside buildings', () => {
    expect(m.targets.map((t) => t.id).sort()).toEqual(Object.keys(waysIn).sort());
    for (const t of m.targets) {
      const y = world.heightAt(t.x, t.z) + 0.8;
      expect(wallsAround(t.x, y, t.z), `${t.id}: walls round it`).toBeGreaterThanOrEqual(8);
    }
  });

  it('can be flown into: from outside each door, through it, to the target', () => {
    for (const t of m.targets) {
      const s = TARGET_SHAPE[t.kind];
      const cy = world.heightAt(t.x, t.z) + s.hy;
      for (const name of waysIn[t.id]!) {
        const door = opening(name);
        const dx = door[0] - t.x;
        const dz = door[2] - t.z;
        const l = Math.hypot(dx, dz);
        const outside: [number, number, number] = [door[0] + (dx / l) * 8, door[1], door[2] + (dz / l) * 8];
        expect(firstHit(outside, door, 0.3), `${t.id}: up to ${name}`).toBeNull();
        // Stop at the target's own surface.
        const reach = toSurface(t, dx / l, dz / l) + 0.35;
        const f = (l - reach) / l;
        expect(firstHit(door, [door[0] - dx * f, door[1] + (cy - door[1]) * f, door[2] - dz * f], 0.3), `${t.id}: from ${name} to the target`).toBeNull();
      }
    }
  });

  it('can be dived on through the holes in the roofs', () => {
    // The bowser stands under a missing panel of the warehouse roof: straight down from 14 m.
    const bowser = m.targets.find((t) => t.id === 'bowser')!;
    const gb = world.heightAt(bowser.x, bowser.z);
    expect(firstHit([bowser.x, gb + 14, bowser.z], [bowser.x, gb + 2 * TARGET_SHAPE[bowser.kind].hy + 0.35, bowser.z], 0.3), 'down on the bowser').toBeNull();
    // The roof is gone over the front half of the right-hand lock-up: a steep dive from above its door.
    const stores = m.targets.find((t) => t.id === 'stores')!;
    const shape = TARGET_SHAPE[stores.kind];
    const gs = world.heightAt(stores.x, stores.z);
    const door = opening('garages.bay3');
    const dx = door[0] - stores.x;
    const dz = door[2] - stores.z;
    const l = Math.hypot(dx, dz);
    const from: [number, number, number] = [door[0] + (dx / l) * 1.5, gs + 9, door[2] + (dz / l) * 1.5];
    const cy = gs + shape.hy;
    const len = Math.hypot(stores.x - from[0], cy - from[1], stores.z - from[2]);
    const f = (len - (Math.hypot(shape.hx, shape.hz) + 0.5)) / len;
    expect(firstHit(from, [from[0] + (stores.x - from[0]) * f, from[1] + (cy - from[1]) * f, from[2] + (stores.z - from[2]) * f], 0.3), 'down on the stores').toBeNull();
  });

  it('cannot be hit from the wrong side of a wall', () => {
    // A crash within STRIKE_CRASH_GROW of a target counts as a hit. A crashed
    // quad lies within a quarter of a metre of what it hit, so look for free
    // air that close to a wall, that close to the target, with the wall between.
    for (const t of m.targets) {
      const s = TARGET_SHAPE[t.kind];
      const g = world.heightAt(t.x, t.z);
      const cs = Math.cos(t.heading);
      const sn = Math.sin(t.heading);
      const bad: string[] = [];
      for (let lx = -(s.hx + STRIKE_CRASH_GROW); lx <= s.hx + STRIKE_CRASH_GROW; lx += 0.1) {
        for (let lz = -(s.hz + STRIKE_CRASH_GROW); lz <= s.hz + STRIKE_CRASH_GROW; lz += 0.1) {
          if (Math.abs(lx) <= s.hx && Math.abs(lz) <= s.hz) continue;
          for (const up of [0.4, 1, 1.8, 2.6]) {
            if (up > 2 * s.hy + STRIKE_CRASH_GROW) continue;
            const x = t.x + lx * cs + lz * sn;
            const z = t.z - lx * sn + lz * cs;
            const y = g + up;
            if (blocked(x, y, z, 0.05) || !blocked(x, y, z, 0.25)) continue;
            const nx = Math.max(-s.hx, Math.min(s.hx, lx));
            const nz = Math.max(-s.hz, Math.min(s.hz, lz));
            const near: [number, number, number] = [t.x + nx * cs + nz * sn, Math.min(y, g + 2 * s.hy), t.z - nx * sn + nz * cs];
            if (firstHit([x, y, z], near, 0.04) !== null) bad.push(`${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`);
          }
        }
      }
      expect(bad, `${t.id}: spots behind a wall but in range`).toEqual([]);
    }
  });

  it('has a way in to each building that no sentry can see', () => {
    for (const name of ['warehouse.side', 'block.arch-north', 'garages.through']) {
      const o = scenery.warzone.openings.find((q) => q.name === name)!;
      for (const post of m.lookouts) {
        const eye = world.heightAt(post.x, post.z) + post.height;
        for (const up of [0.8, 1.5, 2.5]) {
          const y = world.heightAt(o.x, o.z) + up;
          const inRange = Math.hypot(o.x - post.x, y - eye, o.z - post.z) <= post.range;
          expect(inRange && sightClear(world, post.x, eye, post.z, o.x, y, o.z, 2, 0.5), `${name} at ${up} m`).toBe(false);
        }
      }
    }
  });
});
