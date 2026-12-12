/**
 * The pilot's plan: where to launch from, the route, and what the route costs.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { LOOKOUT_MIN_AGL, MissionSession, missionColliders, sightClear } from '../src/game/mission';
import { buildMissions } from '../src/game/missions';
import type { MissionDef } from '../src/game/missionTypes';
import { cleanPlan, craftOf, defaultPlan, launchPoints, MAX_WAYPOINTS, planDef, planNotes, planRecord, planStats, STOCK_CRAFT, suggestRoute, type FlightPlan } from '../src/game/plan';
import { bench } from '../src/sim/bench';
import { addSceneryColliders, buildScenery, type Scenery } from '../src/sim/map';
import { buildQuad, stockLoadout } from '../src/sim/parts';
import type { Quad } from '../src/sim/quad';
import { WATER_LEVEL, World } from '../src/sim/world';

let world: World;
let scenery: Scenery;
let missions: MissionDef[];
const op = (id: string): MissionDef => missions.find((m) => m.id === id)!;

/** The world as the operation has it: scenery and the operation's own solid things. */
function stage(def: MissionDef): void {
  world.clearColliders();
  addSceneryColliders(world, scenery);
  const solid = missionColliders(def, world);
  for (const b of solid.boxes) world.addBox(b);
  for (const c of solid.capsules) world.addCapsule(c);
}

beforeAll(() => {
  world = new World();
  scenery = buildScenery(world);
  missions = buildMissions(scenery);
});

describe('launch points', () => {
  it('are the operation\'s own pad first, then the others it offers', () => {
    const fl = op('first-light');
    const pads = launchPoints(fl);
    expect(pads[0]).toMatchObject({ x: fl.launch.x, z: fl.launch.z, name: 'The field' });
    expect(pads.length).toBe(2);
    expect(launchPoints(op('needle'))).toHaveLength(1);
    // The guided first flight, the timed run and the convoy start where they start.
    for (const id of ['basic', 'needle', 'roadblock']) expect(op(id).launches, id).toBeUndefined();
  });

  it('are somewhere a drone can stand and lift from unseen', () => {
    const out = { depth: 0, nx: 0, ny: 0, nz: 0 };
    for (const m of missions) {
      stage(m);
      launchPoints(m).forEach((p, i) => {
        const ground = world.heightAt(p.x, p.z);
        expect(ground, `${m.id} ${p.name}`).toBeGreaterThan(WATER_LEVEL + 0.3);
        for (const up of [0.2, 1, 3]) expect(world.collide(p.x, ground + up, p.z, 0.4, out), `${m.id} ${p.name} at ${up} m`).toBe(false);
        for (const j of m.jammers) expect(Math.hypot(p.x - j.x, p.z - j.z), `${m.id} ${p.name} and a jammer`).toBeGreaterThan(j.radius);
        // A pad the pilot may choose is one no sentry post has, on the ground or two metres up.
        // (An operation's own pad is as its author left it: two of them are in a post's view, which is part of those operations.)
        if (i === 0) return;
        for (const l of m.lookouts) {
          const eye = world.heightAt(l.x, l.z) + l.height;
          for (const up of [LOOKOUT_MIN_AGL + 0.1, 2]) {
            const seen = Math.hypot(p.x - l.x, p.z - l.z) <= l.range && sightClear(world, l.x, eye, l.z, p.x, ground + up, p.z, 2, 0.5);
            expect(seen, `${m.id}: ${p.name} is in view of a sentry ${up} m up`).toBe(false);
          }
        }
      });
    }
  });

  it('move the whole operation: home, and a fresh drone, are the pad that was chosen', () => {
    const def = op('courier');
    const other = planDef(def, { ...defaultPlan(def), launch: 1 });
    const pad = launchPoints(def)[1]!;
    expect(other.launch).toEqual({ x: pad.x, z: pad.z, heading: pad.heading });
    expect(planDef(def, defaultPlan(def))).toBe(def);
    expect(planDef(def, null)).toBe(def);
    stage(other);
    const m = new MissionSession(other, world, { cameraTilt: 20, assist: 'easy' });
    expect(m.layout.spawn.x).toBeCloseTo(pad.x, 6);
    expect(m.respawnPose().z).toBeCloseTo(pad.z, 6);
  });
});

describe('the suggested route', () => {
  it('goes through what the operation asks for, in order, and home if it asks for that', () => {
    const def = op('first-light');
    const r = suggestRoute(def, def.launch);
    const cps = def.stages[0]!.type === 'route' ? def.stages[0]!.checkpoints : [];
    expect(r.slice(0, cps.length)).toEqual(cps.map((c) => ({ x: c.x, z: c.z })));
    // Then the two trucks, nearest first, then the pad.
    expect(r).toHaveLength(cps.length + 2 + 1);
    expect(r[r.length - 1]).toEqual({ x: def.launch.x, z: def.launch.z });
  });

  it('is never longer than the screen allows, and keeps the last point', () => {
    for (const m of missions) {
      const r = suggestRoute(m, m.launch);
      expect(r.length, m.id).toBeLessThanOrEqual(MAX_WAYPOINTS);
      // (The convoy has nowhere fixed to plan to.)
      if (m.id !== 'roadblock') expect(r.length, m.id).toBeGreaterThan(0);
    }
    const needle = op('needle');
    const drop = needle.stages[1]!.type === 'deliver' ? needle.stages[1]!.drops[0]! : null;
    const r = suggestRoute(needle, needle.launch);
    expect(r[r.length - 1]).toEqual({ x: drop!.x, z: drop!.z });
  });

  it('plans nothing for things that drive about', () => {
    const convoy = op('roadblock');
    expect(suggestRoute(convoy, convoy.launch)).toEqual([]);
  });
});

describe('a stored plan', () => {
  it('is made safe before it is used', () => {
    const def = op('courier');
    expect(cleanPlan(def, null)).toEqual(defaultPlan(def));
    const p = cleanPlan(def, { launch: 9, waypoints: [{ x: 1, z: 2 }, { x: NaN, z: 0 }, null as never], height: 500, bingo: 3 });
    expect(p).toEqual({ launch: 0, waypoints: [{ x: 1, z: 2 }], height: 6, bingo: 0 });
    const many = cleanPlan(def, { waypoints: Array.from({ length: 40 }, (_, i) => ({ x: i, z: i })) });
    expect(many.waypoints).toHaveLength(MAX_WAYPOINTS);
    // A plan with no points is a plan: the pilot cleared it.
    expect(cleanPlan(def, { launch: 1, waypoints: [], height: 12, bingo: 0.4 })).toEqual({ launch: 1, waypoints: [], height: 12, bingo: 0.4 });
  });

  it('goes into the recording as the pad, the points and the turn-back call', () => {
    const def = op('courier');
    const plan: FlightPlan = { launch: 1, waypoints: [{ x: 10.04, z: -20.06 }], height: 12, bingo: 0.3 };
    const r = planRecord(def, plan);
    const pad = launchPoints(def)[1]!;
    expect(r).toEqual({ launch: { x: pad.x, z: pad.z, heading: pad.heading }, pad: 1, waypoints: [[10, -20.1]], height: 12, bingo: 0.3 });
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });
});

describe('what a route costs', () => {
  it('is its length, at the aircraft\'s cruise, on the aircraft\'s battery', () => {
    const def = op('first-light');
    stage(def);
    const plan: FlightPlan = { launch: 0, waypoints: [{ x: 0, z: -60 }, { x: 80, z: -60 }], height: 6, bingo: 0 };
    const s = planStats(def, plan, world, { cruise: 10, endurance: 300, range: 900 });
    expect(s.length).toBeCloseTo(100 + 80, 6);
    expect(s.seconds).toBeCloseTo(18, 6);
    expect(s.battery).toBeCloseTo(18 / 300, 6);
    expect(s.samples.length).toBeGreaterThan(50);
    expect(s.seenSeconds).toEqual([]);
    // A slower aircraft with a smaller pack pays more for the same line.
    const whoop = craftOf(bench(buildQuad('whoop75', stockLoadout('whoop75'))).sheet);
    const five = craftOf(bench(buildQuad('freestyle5', stockLoadout('freestyle5'))).sheet);
    expect(whoop.cruise).toBeLessThan(five.cruise);
    expect(planStats(def, plan, world, whoop).battery).toBeGreaterThan(planStats(def, plan, world, five).battery);
    expect(planStats(def, { ...plan, waypoints: [] }, world).length).toBe(0);
  });

  it('knows where a sentry can see the route, by the mission\'s own line of sight', () => {
    const def = op('courier');
    stage(def);
    const post = def.lookouts[0]!;
    // Straight at the post across the open, high up: seen. The same line at grass height, far side of the barn: less.
    const high = planStats(def, { launch: 0, waypoints: [{ x: post.x + 30, z: post.z + 30 }], height: 25, bingo: 0 }, world);
    expect(high.seenSeconds[0]).toBeGreaterThan(2);
    expect(high.samples.some((p) => p.seen)).toBe(true);
    expect(high.samples[0]!.seen).toBe(false);
    // Far from any post: nothing.
    const away = planStats(def, { launch: 0, waypoints: [{ x: 200, z: 300 }], height: 25, bingo: 0 }, world);
    expect(away.seenSeconds[0]).toBe(0);
    expect(away.exposure).toBe(0);
    // Over every operation with sentries, flying the suggested route higher is seen for at least as long as flying it low.
    let low = 0;
    let up = 0;
    for (const m of missions.filter((q) => q.lookouts.length > 0)) {
      stage(m);
      const base = defaultPlan(m);
      low += planStats(m, { ...base, height: 3 }, world).seenSeconds.reduce((a, b) => a + b, 0);
      up += planStats(m, { ...base, height: 40 }, world).seenSeconds.reduce((a, b) => a + b, 0);
    }
    expect(up).toBeGreaterThan(low);
  });

  it('agrees with the mission: a drone flown along the route is seen for as long as the plan said', () => {
    const def = op('courier');
    stage(def);
    const post = def.lookouts[0]!;
    const craft = { cruise: 12, endurance: 400, range: 900 };
    // A pass along the edge of the post's reach: seen for a few seconds, not for long enough to be shot.
    let plan: FlightPlan | null = null;
    for (const off of [146, 142, 138, 134, 130, 125, 120]) {
      for (const side of [1, -1]) {
        const p: FlightPlan = { launch: 0, waypoints: [{ x: post.x + side * off, z: post.z + 130 }, { x: post.x + side * off, z: post.z - 130 }], height: 25, bingo: 0 };
        const t = planStats(def, p, world, craft);
        if (!plan && t.shotAt < 0 && t.seenSeconds[0]! > 1.5) plan = p;
      }
    }
    expect(plan, 'a route that is seen but not shot').not.toBeNull();
    if (!plan) return;
    const s = planStats(def, plan, world, craft);
    expect(s.seenSeconds[0]).toBeGreaterThan(1.5);
    expect(s.shotAt).toBe(-1);

    // A stand-in for the aircraft: only what the mission's sentries look at, moved along the plan's own points.
    const m = new MissionSession(def, world, { cameraTilt: 20, assist: 'easy' });
    const quad = { pos: { x: def.launch.x, y: 0, z: def.launch.z }, vel: { x: 0, y: 0, z: 0 }, quat: { x: 0, y: 0, z: 0, w: 1 }, omega: { x: 0, y: 0, z: 0 }, armed: true, crashed: false, onGround: false, supported: false, agl: plan.height, load: 0, battery: { soc: 1, usedMah: 0 }, lastImpact: 0, maxImpact: 0, crashReason: null } as unknown as Quad;
    const sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
    let seen = 0;
    let peak = 0;
    let last = { x: def.launch.x, z: def.launch.z };
    for (const p of s.samples) {
      const d = Math.hypot(p.x - last.x, p.z - last.z);
      const dt = d / craft.cruise;
      // Along the leg in thousandths of a second, as the game steps.
      const n = Math.max(1, Math.round(dt * 1000));
      for (let k = 1; k <= n; k++) {
        const x = last.x + ((p.x - last.x) * k) / n;
        const z = last.z + ((p.z - last.z) * k) / n;
        quad.pos.x = x;
        quad.pos.z = z;
        quad.pos.y = world.heightAt(x, z) + plan.height;
        quad.vel.x = ((p.x - last.x) / d) * craft.cruise;
        quad.vel.z = ((p.z - last.z) / d) * craft.cruise;
        m.step(0.001, quad, sticks);
        if (m.ops.seen) seen += 0.001;
        if (m.ops.exposure > peak) peak = m.ops.exposure;
      }
      last = p;
    }
    expect(m.awaitingRespawn).toBe(false);
    // The mission looks along its line of sight five times a second and the plan every three metres: near enough.
    expect(Math.abs(seen - s.seenSeconds[0]!)).toBeLessThan(0.8);
    expect(Math.abs(peak - s.exposure)).toBeLessThan(0.12);
  });

  it('says when a route would be shot down, jammed, out of range or through a wall', () => {
    const blackout = op('blackout');
    stage(blackout);
    const jam = blackout.jammers[0]!;
    const through = planStats(blackout, { launch: 0, waypoints: [{ x: jam.x, z: jam.z }], height: 25, bingo: 0 }, world);
    expect(through.throughCore).toBe(true);
    expect(through.jammedSeconds).toBeGreaterThan(1);
    expect(planNotes(blackout, { launch: 0, waypoints: [{ x: jam.x, z: jam.z }], height: 25, bingo: 0 }, through).some((n) => n.kind === 'bad' && /middle of a jammer/.test(n.text))).toBe(true);

    // Loitering in front of a post fills its bar.
    const post = blackout.lookouts[0]!;
    const loiter: FlightPlan = { launch: 0, waypoints: Array.from({ length: 10 }, (_, i) => ({ x: post.x + 25 + (i % 2) * 12, z: post.z + 25 })), height: 25, bingo: 0 };
    const shot = planStats(blackout, loiter, world, { cruise: 4, endurance: 400, range: 900 });
    expect(shot.exposure).toBe(1);
    expect(shot.shotAt).toBeGreaterThan(0);
    expect(planNotes(blackout, loiter, shot)[0]).toMatchObject({ kind: 'bad' });

    // A short-range picture on a long way out.
    const far = op('long-reach');
    stage(far);
    const plan = defaultPlan(far);
    expect(planStats(far, plan, world, { ...STOCK_CRAFT, range: 150 }).farMetres).toBeGreaterThan(100);
    expect(planStats(far, plan, world, STOCK_CRAFT).farMetres).toBe(0);

    // Straight through the warehouse wall at three metres.
    const eyes = op('eyes-on');
    stage(eyes);
    // Across the big block of flats, three metres up: whichever way it lies, one of these lines goes through its walls.
    const w = scenery.warzone.places.block!;
    const lines: FlightPlan[] = [
      { launch: 0, waypoints: [{ x: w.x - 60, z: w.z + 7 }, { x: w.x + 60, z: w.z + 7 }], height: 3, bingo: 0 },
      { launch: 0, waypoints: [{ x: w.x + 7, z: w.z - 60 }, { x: w.x + 7, z: w.z + 60 }], height: 3, bingo: 0 },
    ];
    const walls = lines.map((p) => planStats(eyes, p, world));
    const wall = walls[0]!.blockedMetres > walls[1]!.blockedMetres ? walls[0]! : walls[1]!;
    expect(wall.blockedMetres).toBeGreaterThan(1);
    expect(wall.samples.some((p) => p.blocked)).toBe(true);
    // And far over its roof there is nothing in the way.
    expect(planStats(eyes, { ...lines[0]!, height: 40 }, world).blockedMetres).toBe(0);
  });

  it('puts it in words, worst first, and says so when there is nothing to worry about', () => {
    const def = op('courier');
    stage(def);
    expect(planNotes(def, { ...defaultPlan(def), waypoints: [] }, planStats(def, { ...defaultPlan(def), waypoints: [] }, world))[0]!.text).toMatch(/No route yet/);
    const away: FlightPlan = { launch: 0, waypoints: [{ x: 200, z: 300 }], height: 25, bingo: 0 };
    const notes = planNotes(def, away, planStats(def, away, world));
    expect(notes).toEqual([{ kind: 'good', text: 'No sentry post can see this route.' }]);
    // A turn-back call that would come before the end of the route is pointed out.
    const long: FlightPlan = { launch: 0, waypoints: [{ x: 200, z: 300 }, { x: -200, z: 300 }, { x: 200, z: 300 }], height: 25, bingo: 0.5 };
    const s = planStats(def, long, world, { cruise: 6, endurance: 200, range: 900 });
    expect(s.battery).toBeGreaterThan(0.5);
    expect(planNotes(def, long, s).some((n) => /turn-back call/.test(n.text))).toBe(true);
  });
});
