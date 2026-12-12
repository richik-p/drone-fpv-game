/**
 * The export made for learning: robotics axes, the command as thrust and body
 * rates, the aircraft as numbers, the task as geometry. And the same things
 * left out as everywhere else.
 */
import { Quaternion, Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { MissionDef } from '../src/game/missionTypes';
import { FlightController } from '../src/sim/controller';
import { FREESTYLE_5IN, GRAVITY, TINY_WHOOP } from '../src/sim/params';
import { buildQuad, stockLoadout } from '../src/sim/parts';
import { Arena, COLUMNS, flightTable } from '../src/telemetry/dataset';
import {
  aircraftCard,
  bodyToFlu,
  collectiveThrust,
  enuToWorld,
  episodes,
  fluToBody,
  headingToYaw,
  LEARN_COLUMNS,
  learnSheet,
  learnTable,
  quatFromRobotics,
  quatToRobotics,
  taskFile,
  throttleFor,
  worldToEnu,
} from '../src/telemetry/learn';
import type { Run } from '../src/telemetry/run';
import { flyFree, flyOperation } from './flights';

const lcol = (name: string): number => {
  const i = LEARN_COLUMNS.findIndex((c) => c.name === name);
  if (i < 0) throw new Error(`no column ${name}`);
  return i;
};
const bcol = (name: string): number => COLUMNS.findIndex((c) => c.name === name);

let arena: Arena;
let training: Run;
let free: Run;
let strikeOnly: Run;

beforeAll(() => {
  arena = new Arena();
  training = flyOperation(arena.world, arena.scenery, arena.mission('basic')!, { id: '20000000-0000-4000-8000-000000000001', seconds: 240, game: 'test' });
  free = flyFree(arena.world, arena.scenery, { id: '20000000-0000-4000-8000-000000000002', seconds: 8, game: 'test' });
  strikeOnly = flyOperation(arena.world, arena.scenery, arena.mission('blackout')!, { id: '20000000-0000-4000-8000-000000000003', seconds: 60, leaveAt: 6, game: 'test' });
}, 120000);

describe('axes', () => {
  it('go there and back', () => {
    expect(enuToWorld(...worldToEnu(1, 2, 3))).toEqual([1, 2, 3]);
    expect(fluToBody(...bodyToFlu(1, 2, 3))).toEqual([1, 2, 3]);
    // East stays east, up stays up, and the game's -Z is north.
    expect(worldToEnu(1, 0, 0).map((v) => v + 0)).toEqual([1, 0, 0]);
    expect(worldToEnu(0, 1, 0).map((v) => v + 0)).toEqual([0, 0, 1]);
    expect(worldToEnu(0, 0, -1).map((v) => v + 0)).toEqual([0, 1, 0]);
    // The nose is body -Z in the game and body x here; left is -X there and y here.
    expect(bodyToFlu(0, 0, -1).map((v) => v + 0)).toEqual([1, 0, 0]);
    expect(bodyToFlu(-1, 0, 0).map((v) => v + 0)).toEqual([0, 1, 0]);
  });

  it('turn the attitude with them: a body vector lands on the same world vector either way', () => {
    const q = new Quaternion();
    const r = new Quaternion();
    const v = new Vector3();
    let seed = 7;
    const rnd = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647 - 0.5;
    };
    for (let n = 0; n < 50; n++) {
      q.set(rnd(), rnd(), rnd(), rnd()).normalize();
      quatToRobotics(q, r);
      const body: [number, number, number] = [rnd(), rnd(), rnd()];
      // Through the game: rotate, then change the world's axes.
      v.set(...body).applyQuaternion(q);
      const viaGame = worldToEnu(v.x, v.y, v.z);
      // Through the robotics attitude: change the body's axes, then rotate.
      v.set(...bodyToFlu(...body)).applyQuaternion(r);
      expect(v.x).toBeCloseTo(viaGame[0], 12);
      expect(v.y).toBeCloseTo(viaGame[1], 12);
      expect(v.z).toBeCloseTo(viaGame[2], 12);
      const back = quatFromRobotics(r);
      expect(Math.abs(back.dot(q))).toBeCloseTo(1, 12);
    }
  });

  it('put a heading of zero, which faces -Z, facing north', () => {
    expect(headingToYaw(0)).toBeCloseTo(Math.PI / 2, 12);
    // Level and facing north: the nose (body x) points along +y.
    const level = quatToRobotics(new Quaternion());
    const nose = new Vector3(1, 0, 0).applyQuaternion(level);
    expect(nose.y).toBeCloseTo(1, 12);
  });
});

describe('thrust as a command', () => {
  it('is the thrust a throttle settles at, and the map goes both ways', () => {
    for (const p of [FREESTYLE_5IN, TINY_WHOOP, buildQuad('longrange7', stockLoadout('longrange7')).params]) {
      for (const thr of [0, 0.1, 0.33, 0.7, 1]) expect(throttleFor(p, collectiveThrust(p, thr, p.mass), p.mass)).toBeCloseTo(thr, 12);
      // Full throttle is all four rotors at rest; a hover is one g.
      expect(collectiveThrust(p, 1, p.mass)).toBeCloseTo((4 * p.maxThrust) / p.mass, 9);
      const hover = throttleFor(p, GRAVITY, p.mass);
      expect(hover).toBeGreaterThan(0.1);
      expect(hover).toBeLessThan(0.6);
    }
    // Carrying something, the same throttle is less thrust per kilogram.
    expect(collectiveThrust(FREESTYLE_5IN, 0.5, FREESTYLE_5IN.mass + 0.24)).toBeLessThan(collectiveThrust(FREESTYLE_5IN, 0.5, FREESTYLE_5IN.mass));
  });
});

describe('the aircraft file', () => {
  const card = aircraftCard('freestyle5', FREESTYLE_5IN) as {
    inertia: number[];
    rotors: { pos: number[]; spin: number }[];
    drag_area: number[];
    controller: { gains: { kp: number }[]; mix: { x: number[]; y: number[]; z: number[] } };
    limits: { rate: number[]; collective: number };
    derived: { hover_throttle: number; thrust_to_weight: number };
    mass: number;
  };

  it('has the aircraft in forward-left-up axes', () => {
    const p = FREESTYLE_5IN;
    expect(card.mass).toBe(p.mass);
    // About x (roll), y (pitch), z (yaw): the game's Z, X and Y.
    expect(card.inertia).toEqual([p.inertia.z, p.inertia.x, p.inertia.y]);
    expect(card.drag_area).toEqual([p.dragArea.z, p.dragArea.x, p.dragArea.y]);
    p.motors.forEach((m, i) => {
      const r = card.rotors[i]!;
      // In front of the centre of mass is -Z in the game; to the left is -X.
      expect(r.pos[0]).toBeCloseTo(-m.z, 12);
      expect(r.pos[1]).toBeCloseTo(-m.x, 12);
      expect(r.spin).toBe(m.spin);
    });
    expect(card.limits.collective).toBeCloseTo((4 * p.maxThrust) / p.mass, 9);
    expect(card.derived.thrust_to_weight).toBeGreaterThan(2);
  });

  it('has a mixer that turns the right way about each axis', () => {
    const { mix } = card.controller;
    card.rotors.forEach((r, i) => {
      // More roll to the right (about x): the left rotors work harder.
      expect(Math.sign(mix.x[i]!)).toBe(Math.sign(r.pos[1]!));
      // More nose-down (about y): the rear rotors work harder.
      expect(Math.sign(mix.y[i]!)).toBe(-Math.sign(r.pos[0]!));
      // More yaw to the left (about z): the clockwise propellers work harder, whose reaction is counter-clockwise.
      expect(mix.z[i]).toBe(-r.spin);
    });
  });

  it('carries the flight controller\'s own gains, not a copy that could drift', () => {
    const t = new FlightController(FREESTYLE_5IN).tuning();
    expect(card.controller.gains.map((g) => g.kp)).toEqual(t.gains.map((g) => g.kp));
    // Asking the controller for its numbers must not change how it flies: the request is only a record.
    const fc = new FlightController(FREESTYLE_5IN);
    fc.update(0.001, { roll: 0.5, pitch: -0.2, yaw: 0.1, throttle: 0.6 }, [0, 0, 0], { roll: 0, pitch: 0 }, true);
    expect(fc.request.roll).toBeGreaterThan(0);
    expect(fc.request.pitch).toBeLessThan(0);
    expect(fc.throttleRequest).toBeCloseTo(0.6, 12);
  });
});

describe('the learning table', () => {
  it('is the recorded flight in robotics axes, with the command in physical units', () => {
    const t = learnTable(training, arena.mission('basic'), arena, 100)!;
    const base = flightTable(training, arena.mission('basic'), arena.world)!;
    expect(t.columns).toBe(LEARN_COLUMNS.length);
    expect(t.reflyError).toBeLessThan(0.002);
    // Two rows for each of the other table's (100 a second against 50), give or take the ends.
    expect(Math.abs(t.rows - base.rows * 2)).toBeLessThan(4);

    const at = (r: number, name: string): number => t.data[r * t.columns + lcol(name)]!;
    const p = FREESTYLE_5IN;
    let flying = 0;
    for (let r = 0; r < t.rows; r += 37) {
      // A unit quaternion, scalar first.
      expect(Math.hypot(at(r, 'qw'), at(r, 'qx'), at(r, 'qy'), at(r, 'qz'))).toBeCloseTo(1, 5);
      // The thrust column is the throttle column, in physical units.
      expect(at(r, 'act_thrust')).toBeCloseTo(at(r, 'armed') ? collectiveThrust(p, at(r, 'thr_req'), at(r, 'mass')) : 0, 3);
      if (at(r, 'armed') && at(r, 'free_air')) flying++;
    }
    expect(flying).toBeGreaterThan(50);

    // The same instant in both tables: the position, with the axes changed.
    let row = 2000;
    while (Math.round(at(row, 't') * 1000) % 20 !== 0) row++;
    const tick = Math.round(at(row, 't') * 1000);
    const b = Math.round(tick / 20);
    expect(Math.round(base.data[b * base.columns + bcol('t')]! * 1000)).toBe(tick);
    const [e, n, u] = worldToEnu(base.data[b * base.columns + bcol('px')]!, base.data[b * base.columns + bcol('py')]!, base.data[b * base.columns + bcol('pz')]!);
    expect(at(row, 'px')).toBeCloseTo(e, 2);
    expect(at(row, 'py')).toBeCloseTo(n, 2);
    expect(at(row, 'pz')).toBeCloseTo(u, 2);
  });

  it('says where the goal is as the drone sees it', () => {
    const t = learnTable(training, arena.mission('basic'), arena, 100)!;
    const at = (r: number, name: string): number => t.data[r * t.columns + lcol(name)]!;
    const q = new Quaternion();
    const v = new Vector3();
    let checked = 0;
    for (let r = 500; r < t.rows; r += 211) {
      if (Number.isNaN(at(r, 'goal_x'))) continue;
      // Turn the body-frame offset back into the world and it must be the goal less the position.
      q.set(at(r, 'qx'), at(r, 'qy'), at(r, 'qz'), at(r, 'qw'));
      v.set(at(r, 'goal_bx'), at(r, 'goal_by'), at(r, 'goal_bz')).applyQuaternion(q);
      expect(v.x).toBeCloseTo(at(r, 'goal_x') - at(r, 'px'), 2);
      expect(v.y).toBeCloseTo(at(r, 'goal_y') - at(r, 'py'), 2);
      expect(v.z).toBeCloseTo(at(r, 'goal_z') - at(r, 'pz'), 2);
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
    // Flying at a marker with the nose on it: it is ahead, not behind.
    const mid = Math.floor(t.rows / 3);
    expect(at(mid, 'goal_bx')).toBeGreaterThan(0);
  });

  it('can be written at every tick, and gives no goal in free flight', () => {
    const t = learnTable(free, null, arena, 1000)!;
    expect(t.rows).toBeGreaterThan(7000);
    expect(t.data[1 * t.columns + lcol('t')]! - t.data[0 * t.columns + lcol('t')]!).toBeCloseTo(0.001, 6);
    expect(Number.isNaN(t.data[100 * t.columns + lcol('goal_x')]!)).toBe(true);
    expect(Number.isNaN(t.data[100 * t.columns + lcol('goal_bx')]!)).toBe(true);
    expect(() => learnTable(free, null, arena, 300)).toThrow(/rows a second/);
  });

  it('leaves out exactly what the other tables leave out', () => {
    const basic = arena.mission('basic')!;
    const mixed: MissionDef = {
      ...basic,
      id: 'mixed',
      targets: [{ id: 'truck', kind: 'truck', label: 'Truck', x: 60, z: 60, heading: 0 }],
      stages: [basic.stages[0]!, { type: 'strike', text: 'Destroy the truck', targets: ['truck'] }],
    };
    const base = flightTable(training, mixed, arena.world)!;
    const t = learnTable(training, mixed, arena, 100)!;
    expect(base.droppedStrike).toBeGreaterThan(0);
    const kept = new Set<number>();
    for (let r = 0; r < base.rows; r++) kept.add(Math.round(base.data[r * base.columns + bcol('t')]! * 1000));
    for (let r = 0; r < t.rows; r++) {
      const tick = Math.round(t.data[r * t.columns + lcol('t')]! * 1000);
      expect(kept.has(Math.floor(tick / 20) * 20), `tick ${tick}`).toBe(true);
      expect(t.data[r * t.columns + lcol('stage')]).toBe(0);
    }
    // And an operation that is all strike has no learning table.
    const blackout = arena.mission('blackout')!;
    expect(learnTable(strikeOnly, blackout, arena, 100)).toBeNull();
  });

  it('is cut into stretches of unbroken flight', () => {
    const t = learnTable(training, arena.mission('basic'), arena, 100)!;
    const eps = episodes(t, 100);
    expect(eps).toHaveLength(1);
    expect(eps[0]).toMatchObject({ from: 0, to: t.rows, end: 'landed' });
    // Take two seconds out of the middle and it is two stretches.
    const cols = t.columns;
    const cut = { ...t, rows: t.rows - 200, data: new Float32Array((t.rows - 200) * cols) };
    cut.data.set(t.data.subarray(0, 1000 * cols), 0);
    cut.data.set(t.data.subarray(1200 * cols), 1000 * cols);
    const two = episodes(cut, 100);
    expect(two.map((e) => [e.from, e.to])).toEqual([[0, 1000], [1000, t.rows - 200]]);
    expect(two[0]!.end).toBe('cut');
  });
});

describe('the task file', () => {
  it('has the start, the points to fly to, the solid things and the ground, in ENU', () => {
    const basic = arena.mission('basic')!;
    const f = taskFile(training, basic, arena)!;
    const j = f.json as { spawn: { pos: number[]; yaw: number }; goals: { type: string; pos: number[]; radius: number; stage: number }[]; stages: { type: string }[]; boxes: unknown[]; capsules: { soft: boolean }[]; terrain: { origin: number[]; cell: number; columns: number; rows: number } };
    expect(j.stages.map((s) => s.type)).toEqual(['route', 'return']);
    const cps = j.goals.filter((g) => g.type === 'checkpoint');
    expect(cps).toHaveLength(5);
    const first = basic.stages[0]!.type === 'route' ? basic.stages[0]!.checkpoints[0]! : null;
    expect(cps[0]!.pos[0]).toBeCloseTo(first!.x, 9);
    expect(cps[0]!.pos[1]).toBeCloseTo(-first!.z, 9);
    expect(cps[0]!.pos[2]).toBeCloseTo(arena.world.heightAt(first!.x, first!.z) + first!.agl, 6);
    expect(j.goals.filter((g) => g.type === 'home')).toHaveLength(1);
    // Every pad the operation may be launched from, its own first.
    const courier = arena.mission('courier')!;
    const cj = taskFile(flyOperation(arena.world, arena.scenery, courier, { id: '20000000-0000-4000-8000-000000000009', seconds: 30, leaveAt: 2, game: 'test' }), courier, arena)!.json as { pads: { name: string; pos: number[] }[]; spawn: { pos: number[] } };
    expect(cj.pads.map((p) => p.name)).toEqual(['The field', 'The shed by the field']);
    expect(cj.pads[0]!.pos).toEqual(cj.spawn.pos);
    // The launch pad, facing north.
    expect(j.spawn.pos[0]).toBeCloseTo(basic.launch.x, 9);
    expect(j.spawn.pos[1]).toBeCloseTo(-basic.launch.z, 9);
    expect(j.spawn.yaw).toBeCloseTo(Math.PI / 2, 9);
    // The ground grid says what the world says, at its own points.
    const t = j.terrain;
    expect(f.terrain.rows).toBe(t.rows);
    expect(f.terrain.columns).toBe(t.columns);
    for (const [row, column] of [[0, 0], [5, 9], [t.rows - 1, t.columns - 1]] as const) {
      const east = t.origin[0]! + column * t.cell;
      const north = t.origin[1]! + row * t.cell;
      expect(f.terrain.data[row * t.columns + column]).toBeCloseTo(arena.world.heightAt(east, -north), 4);
    }
    expect(j.capsules.length).toBeGreaterThan(10);
  });

  it('names a strike stage and writes nothing of it', () => {
    const blackout = arena.mission('blackout')!;
    const f = taskFile(strikeOnly, blackout, arena)!;
    const j = f.json as { goals: unknown[]; stages: { type: string; text: string }[] };
    expect(j.stages).toEqual([{ type: 'strike', text: '' }]);
    expect(j.goals).toEqual([]);
    const text = JSON.stringify(j);
    for (const t of blackout.targets) expect(text).not.toContain(t.label);
  });
});

describe('the README of the learn folder', () => {
  it('says what the command means and what is left out', () => {
    const s = learnSheet(100, 12, '2026-12-12', 'test');
    expect(s).toMatch(/flying the recording again/);
    expect(s).toMatch(/next\*\* row/);
    expect(s).toMatch(/strike stage/);
    for (const c of LEARN_COLUMNS) expect(s).toContain(`\`${c.name}\``);
  });
});
