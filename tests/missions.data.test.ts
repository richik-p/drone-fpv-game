/**
 * The campaign checked against the real map: everything a mission puts down
 * must stand on clear, dry ground, and every marker in a building must be
 * somewhere a quad can actually get through.
 */
import { describe, expect, it } from 'vitest';
import { CampaignStore } from '../src/game/campaign';
import { MissionSession, missionColliders, sightClear, TAG_RANGE } from '../src/game/mission';
import { buildMissions } from '../src/game/missions';
import { TARGET_SHAPE } from '../src/game/missionTypes';
import { addSceneryColliders, buildScenery } from '../src/sim/map';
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
  it('has seven missions with unique ids', () => {
    expect(missions).toHaveLength(7);
    expect(new Set(missions.map((m) => m.id)).size).toBe(7);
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
          // The engine stops its sight line this far short, so the target's own body does not block it.
          const short = Math.max(3, Math.hypot(shape.hx, shape.hz) + 0.4);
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
                if (sightClear(world, x, y, z, t.x, cy, t.z, 0.5, short)) views++;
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
    expect(store.isUnlocked(missions[0]!)).toBe(true);
    expect(store.isUnlocked(missions[1]!)).toBe(false);
  });
});
