/**
 * Cut scenes: the camera never ends up inside anything, a scene ends when it
 * says it will, and nothing of a strike is ever shown again.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { endingScene, highlights, inTheOpen, launchScene, lostCamera, Scene, type Shot } from '../src/game/cutscene';
import { missionColliders } from '../src/game/mission';
import { buildMissions } from '../src/game/missions';
import type { MissionDef } from '../src/game/missionTypes';
import { defaultPlan, launchPoints, planDef } from '../src/game/plan';
import { addSceneryColliders, buildScenery, type Scenery } from '../src/sim/map';
import { World } from '../src/sim/world';
import { Arena } from '../src/telemetry/dataset';
import type { Run } from '../src/telemetry/run';
import { flyOperation } from './flights';

let world: World;
let scenery: Scenery;
let missions: MissionDef[];
const op = (id: string): MissionDef => missions.find((m) => m.id === id)!;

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

const CARD = { over: 'Act 1', title: 'Test' };

describe('a scene', () => {
  const shots: Shot[] = [
    { kind: 'orbit', seconds: 2, centre: { x: 0, y: 0, z: 0 }, radius: 10, height: 5, from: 0, turn: 1, title: CARD },
    { kind: 'path', seconds: 3, points: [{ x: 0, y: 10, z: 0 }, { x: 100, y: 10, z: 0 }], ahead: 20, caption: 'Along' },
    { kind: 'tripod', seconds: 1, at: { x: 5, y: 2, z: 5 }, replay: { from: 10, to: 11 } },
  ];

  it('runs its shots in order for as long as they say, and then is done', () => {
    const s = new Scene(shots);
    expect(s.seconds).toBe(6);
    const seen: number[] = [];
    let frames = 0;
    let f = s.step(0);
    expect(f.cut).toBe(true);
    expect(f.title).toEqual(CARD);
    while (!f.done && frames < 1000) {
      f = s.step(0.05);
      frames++;
      if (seen[seen.length - 1] !== f.shot) seen.push(f.shot);
    }
    expect(seen).toEqual([0, 1, 2]);
    expect(frames).toBeGreaterThanOrEqual(119);
    expect(frames).toBeLessThanOrEqual(122);
    expect(s.done).toBe(true);
  });

  it('fades in at the start and out at the end, and cuts in between', () => {
    const s = new Scene(shots);
    expect(s.step(0).fade).toBe(0);
    expect(s.step(1).fade).toBe(1);
    // Into the second shot: a cut, flagged once.
    const cut = s.step(1.01);
    expect(cut.shot).toBe(1);
    expect(cut.cut).toBe(true);
    expect(s.step(0.5).cut).toBe(false);
    const end = new Scene(shots);
    end.step(5.9);
    expect(end.step(0).fade).toBeLessThan(0.4);
  });

  it('moves the camera smoothly within a shot, and looks where the shot says', () => {
    const s = new Scene(shots);
    let last = { ...s.step(0.01).pos };
    for (let i = 0; i < 38; i++) {
      const f = s.step(0.05);
      expect(Math.hypot(f.pos.x - last.x, f.pos.y - last.y, f.pos.z - last.z)).toBeLessThan(1.2);
      // Circling: always ten metres out, five up, looking at the middle.
      expect(Math.hypot(f.pos.x, f.pos.z)).toBeCloseTo(10, 6);
      expect(f.pos.y).toBeCloseTo(5, 6);
      expect(f.look).toMatchObject({ x: 0, y: 0, z: 0 });
      last = { ...f.pos };
    }
    // Along the line: on it, and looking ahead and down.
    const f = s.step(1.6);
    expect(f.shot).toBe(1);
    expect(f.pos.x).toBeGreaterThan(20);
    expect(f.pos.z).toBeCloseTo(0, 6);
    expect(f.look!.x).toBeGreaterThan(f.pos.x + 10);
    expect(f.look!.y).toBeLessThan(f.pos.y);
    expect(f.caption).toBe('Along');
    // The last shot follows the drone, and says where in the recording to put it.
    const t = s.step(2.2);
    expect(t.shot).toBe(2);
    expect(t.look).toBeNull();
    expect(t.replayTime).toBeGreaterThan(10);
    expect(t.replayTime).toBeLessThanOrEqual(11);
  });

  it('can be skipped at any moment', () => {
    const s = new Scene(shots);
    s.step(0.4);
    s.skip();
    expect(s.step(0.016).done).toBe(true);
    expect(new Scene([]).step(0.1).done).toBe(true);
  });
});

describe('the launch scene', () => {
  it('for every operation and every pad: a title, the route, the drone on its pad, and a camera that is never inside anything', () => {
    for (const m of missions) {
      launchPoints(m).forEach((_, pad) => {
        const plan = { ...defaultPlan(m), launch: pad };
        const flown = planDef(m, plan);
        stage(flown);
        const shots = launchScene(flown, plan, world, { over: 'Act', title: m.title });
        const where = `${m.id} pad ${pad}`;
        expect(shots[0]!.title?.title, where).toBe(m.title);
        expect(shots[shots.length - 1]!.kind, where).toBe('orbit');
        const scene = new Scene(shots);
        expect(scene.seconds, where).toBeGreaterThan(6);
        expect(scene.seconds, where).toBeLessThan(14.5);
        let f = scene.step(0);
        for (let i = 0; i < 2000 && !f.done; i++) {
          f = scene.step(0.04);
          expect(inTheOpen(world, f.pos, 0.2), `${where}: shot ${f.shot} (${shots[f.shot]!.kind}) at ${f.progress.toFixed(2)}: camera at ${f.pos.x.toFixed(0)}, ${f.pos.y.toFixed(1)}, ${f.pos.z.toFixed(0)}`).toBe(true);
          expect(Number.isFinite(f.pos.x + f.pos.y + f.pos.z)).toBe(true);
        }
        expect(f.done).toBe(true);
      });
    }
  });

  it('shows the route the pilot drew, and leaves it out when there is none', () => {
    const m = op('courier');
    stage(m);
    const plan = defaultPlan(m);
    const withRoute = launchScene(m, plan, world, CARD);
    expect(withRoute.map((s) => s.kind)).toEqual(['orbit', 'path', 'orbit']);
    const path = withRoute[1]!;
    if (path.kind === 'path') {
      // It starts over the pad and ends over the last point of the route.
      const end = plan.waypoints[plan.waypoints.length - 1]!;
      expect(Math.hypot(path.points[0]!.x - m.launch.x, path.points[0]!.z - m.launch.z)).toBeLessThan(1);
      expect(Math.hypot(path.points[path.points.length - 1]!.x - end.x, path.points[path.points.length - 1]!.z - end.z)).toBeLessThan(1);
    }
    expect(launchScene(m, { ...plan, waypoints: [] }, world, CARD).map((s) => s.kind)).toEqual(['orbit', 'orbit']);
    expect(launchScene(m, null, world, CARD).map((s) => s.kind)).toEqual(['orbit', 'orbit']);
    // The last shot circles the pad itself, close and low.
    const padShot = withRoute[2]!;
    if (padShot.kind === 'orbit') {
      expect(Math.hypot(padShot.centre.x - m.launch.x, padShot.centre.z - m.launch.z)).toBeLessThan(0.01);
      expect(padShot.radius).toBeLessThan(4);
    }
  });
});

describe('a lost drone seen from outside', () => {
  it('is watched from a place in the open that can see it', () => {
    const m = op('first-light');
    stage(m);
    const out = { x: 0, y: 0, z: 0 };
    // In the open field, in the trees north of it, and hard against the road block.
    for (const [x, z] of [[0, 20], [-24, -172], [10, -150], [-250, -250]] as const) {
      const wreck = { x, y: world.heightAt(x, z) + 0.1, z };
      for (const t of [0, 1, 2.5]) {
        lostCamera(world, wreck, t, out);
        expect(out.y, `${x},${z}`).toBeGreaterThan(world.heightAt(out.x, out.z) + 0.5);
        expect(Math.hypot(out.x - wreck.x, out.y - wreck.y, out.z - wreck.z)).toBeLessThan(8);
      }
    }
  });
});

describe('the ending scene', () => {
  let arena: Arena;
  let run: Run;
  beforeAll(() => {
    arena = new Arena();
    run = flyOperation(arena.world, arena.scenery, arena.mission('basic')!, { id: '30000000-0000-4000-8000-000000000001', seconds: 240, game: 'test' });
  }, 120000);

  it('picks the fastest marker and the landing, in the order they happened', () => {
    const basic = arena.mission('basic')!;
    const h = highlights(run, basic);
    expect(h.map((x) => x.kind)).toEqual(['checkpoint', 'home']);
    expect(h[0]!.caption).toMatch(/^Marker \d at \d+ km\/h$/);
    expect(h[1]!.at).toBeGreaterThan(h[0]!.at);
    expect(h[1]!.caption).toBe('Home');
    // A flight that was not finished has no landing to show.
    const left = flyOperation(arena.world, arena.scenery, basic, { id: '30000000-0000-4000-8000-000000000002', seconds: 240, leaveAt: 25, game: 'test' });
    expect(highlights(left, basic).some((x) => x.kind === 'home')).toBe(false);
    expect(highlights(run, null)).toEqual([]);
  });

  it('shows each from a camera standing in the open beside it, over the recording', () => {
    const basic = arena.mission('basic')!;
    arena.prepare(run);
    const shots = endingScene(run, basic, arena.world);
    expect(shots).toHaveLength(2);
    for (const s of shots) {
      expect(s.kind).toBe('tripod');
      expect(s.replay!.to - s.replay!.from).toBeCloseTo(s.seconds, 6);
      expect(s.seconds).toBeGreaterThan(2);
      expect(s.seconds).toBeLessThan(5);
      if (s.kind === 'tripod') expect(inTheOpen(arena.world, s.at, 0.5)).toBe(true);
    }
    const scene = new Scene(shots);
    let f = scene.step(0);
    let last = -1;
    while (!f.done) {
      f = scene.step(0.05);
      // Time in the recording only goes forward within a shot.
      if (!f.cut && f.replayTime !== null) expect(f.replayTime).toBeGreaterThanOrEqual(last);
      last = f.replayTime ?? -1;
    }
    expect(scene.seconds).toBeLessThan(10);
  });

  it('never shows a strike stage again', () => {
    const basic = arena.mission('basic')!;
    // The same flight, read as an operation whose stages are strikes: nothing is left to show.
    const strikes: MissionDef = { ...basic, stages: basic.stages.map(() => ({ type: 'strike' as const, text: 'x', targets: [] })) };
    expect(highlights(run, strikes)).toEqual([]);
    expect(endingScene(run, strikes, arena.world)).toEqual([]);
    // With a strike as the second stage only, the marker is shown and the end is not.
    const mixed: MissionDef = { ...basic, stages: [basic.stages[0]!, { type: 'strike', text: 'x', targets: [] }] };
    const h = highlights(run, mixed);
    expect(h.map((x) => x.kind)).toEqual(['checkpoint']);
    const boundary = run.events.find((e) => e.type === 'note' && e.name === 'stage')!.tick / 1000;
    for (const x of h) expect(x.at).toBeLessThan(boundary);
  });
});
