/**
 * The export: reading flights out of the database, checking them, laying
 * them out for training, and leaving the strike stages out.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { MissionDef } from '../src/game/missionTypes';
import {
  Arena,
  attempts,
  checkRefly,
  COLUMNS,
  dataSheet,
  exportFlight,
  fetchRecording,
  flightTable,
  FULL_COLUMNS,
  fullFlightTable,
  indexCsv,
  listRuns,
  npy,
  type IndexRow,
  type Source,
  type StoredRun,
} from '../src/telemetry/dataset';
import { encodeRun, STATE_EVERY, type Run } from '../src/telemetry/run';
import { runRow } from '../src/telemetry/upload';
import { flyFree, flyOperation } from './flights';

const SRC: Source = { url: 'https://db.example', key: 'secret', bucket: 'runs' };
const BUILD = 'test';
const col = (name: string): number => COLUMNS.findIndex((c) => c.name === name);

let arena: Arena;
/** The tutorial flown to the end by the autopilot. */
let training: Run;
/** A free flight. */
let free: Run;
/** An operation made only of a strike stage, left after a few seconds. */
let strikeOnly: Run;

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}

function stored(run: Run, pilot: string, ended: StoredRun['ended'], at: string): StoredRun {
  return { ...runRow(run, pilot, ended, 1000, 'stkr.gz', 'chrome'), created_at: at };
}

/** A stand-in for the database's storage: recordings by path. */
function storage(files: Record<string, Uint8Array>, only = '') {
  const asked: string[] = [];
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    asked.push(url);
    const h = (init?.headers ?? {}) as Record<string, string>;
    if (h.apikey !== SRC.key) return new Response('no', { status: 401 });
    const name = decodeURIComponent(url.split(/\/storage\/v1\/object\/(?:authenticated\/)?runs\//)[1] ?? '');
    // `only` makes a file answer at one of the storage service's two addresses and not the other.
    const f = only && !url.includes(only) ? undefined : files[name];
    return f ? new Response(f as BodyInit) : new Response('{"error":"not_found"}', { status: 400 });
  };
  return { asked, fetchImpl };
}

beforeAll(() => {
  arena = new Arena();
  const basic = arena.mission('basic')!;
  training = flyOperation(arena.world, arena.scenery, basic, { id: '10000000-0000-4000-8000-000000000001', seconds: 240, game: BUILD });
  free = flyFree(arena.world, arena.scenery, { id: '10000000-0000-4000-8000-000000000002', seconds: 8, game: BUILD });
  strikeOnly = flyOperation(arena.world, arena.scenery, arena.mission('blackout')!, { id: '10000000-0000-4000-8000-000000000003', seconds: 60, leaveAt: 6, game: BUILD });
}, 120000);

describe('the scripted flights the tests are built on', () => {
  it('fly the tutorial to the end', () => {
    expect(training.header.result).toMatchObject({ completed: true });
    const names = training.events.filter((e) => e.type === 'note').map((e) => (e.type === 'note' ? e.name : ''));
    expect(names.filter((n) => n === 'checkpoint')).toHaveLength(5);
    expect(names).toContain('stage');
    expect(training.header.inexact).toBe(false);
  });
});

describe('.npy files', () => {
  it('are what numpy.load expects', () => {
    const data = new Float32Array([1, 2, 3, 4, 5, 6]);
    const bytes = npy({ rows: 2, columns: 3, data });
    expect(Array.from(bytes.subarray(0, 8))).toEqual([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0]);
    const headerLength = new DataView(bytes.buffer).getUint16(8, true);
    // The data starts on a 64-byte boundary, and the header ends with a newline.
    expect((10 + headerLength) % 64).toBe(0);
    const header = new TextDecoder().decode(bytes.subarray(10, 10 + headerLength));
    expect(header).toMatch(/^\{'descr': '<f4', 'fortran_order': False, 'shape': \(2, 3\), \} *\n$/);
    expect(Array.from(new Float32Array(bytes.slice(10 + headerLength).buffer))).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('listing flights', () => {
  it('reads every page, oldest first, with the secret key', async () => {
    const calls: { url: string; key: string }[] = [];
    const row = (i: number): StoredRun => ({ ...stored(free, 'p001', 'free', `2026-12-07T10:00:${String(i % 60).padStart(2, '0')}Z`), id: `id-${i}` });
    const all = Array.from({ length: 1003 }, (_, i) => row(i));
    const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
      calls.push({ url, key: ((init?.headers ?? {}) as Record<string, string>).apikey ?? '' });
      const q = new URL(url).searchParams;
      const offset = Number(q.get('offset'));
      return new Response(JSON.stringify(all.slice(offset, offset + Number(q.get('limit')))));
    };
    const rows = await listRuns(SRC, fetchImpl);
    expect(rows).toHaveLength(1003);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.key).toBe('secret');
    expect(calls[0]!.url).toContain('order=created_at.asc');
    // Test pilots are left out unless asked for.
    expect(calls[0]!.url).toContain('username=not.like.zz-test-*');
  });

  it('passes the filter on to the database', async () => {
    let asked = '';
    const fetchImpl = async (url: string): Promise<Response> => {
      asked = url;
      return new Response('[]');
    };
    await listRuns(SRC, fetchImpl, { pilot: 'fox_2', task: 'first-light', kind: 'operation', since: '2026-12-01T00:00:00Z', includeTest: true });
    expect(asked).toContain('username=eq.fox_2');
    expect(asked).toContain('task=eq.first-light');
    expect(asked).toContain('kind=eq.operation');
    expect(asked).toContain('created_at=gte.2026-12-01T00%3A00%3A00Z');
    expect(asked).not.toContain('zz-test');
  });

  it('says so when the database refuses', async () => {
    await expect(listRuns(SRC, async () => new Response('{"message":"Invalid API key"}', { status: 401 }))).rejects.toThrow(/refused the list of flights \(401\)/);
  });
});

describe('downloading a recording', () => {
  it('reads a gzipped file and a plain one', async () => {
    const bytes = encodeRun(free);
    const s = storage({ 'p001/a.stkr.gz': await gzip(bytes), 'p001/b.stkr': bytes });
    expect((await fetchRecording(SRC, s.fetchImpl, 'p001/a.stkr.gz')).header.id).toBe(free.header.id);
    expect((await fetchRecording(SRC, s.fetchImpl, 'p001/b.stkr')).state.count).toBe(free.state.count);
    await expect(fetchRecording(SRC, s.fetchImpl, 'p001/missing.stkr.gz')).rejects.toThrow(/could not be downloaded \(400\)/);
  });

  it('asks at the storage service\'s other address when the first says no', async () => {
    const s = storage({ 'p001/a.stkr': encodeRun(free) }, '/object/authenticated/');
    expect((await fetchRecording(SRC, s.fetchImpl, 'p001/a.stkr')).header.id).toBe(free.header.id);
    expect(s.asked).toHaveLength(2);
  });
});

describe('a flight laid out for training', () => {
  it('has one row per state sample, with the state, the goal and the action', () => {
    const def = arena.mission('basic')!;
    const t = flightTable(training, def, arena.world)!;
    expect(t.columns).toBe(COLUMNS.length);
    expect(t.rows).toBe(training.state.count);
    expect(t.droppedStrike).toBe(0);
    const row = (i: number, name: string): number => t.data[i * t.columns + col(name)]!;
    // 50 rows a second.
    expect(row(1, 't') - row(0, 't')).toBeCloseTo(STATE_EVERY / 1000, 6);
    expect(row(0, 'episode')).toBe(0);
    // On the pad at the start, motors off, the first marker as the goal.
    const route = def.stages[0]!;
    if (route.type !== 'route') throw new Error('the tutorial starts with a route');
    expect(row(0, 'armed')).toBe(0);
    expect(row(0, 'px')).toBeCloseTo(def.launch.x, 3);
    expect(row(0, 'goal_x')).toBeCloseTo(route.checkpoints[0]!.x, 3);
    expect(row(0, 'goal_z')).toBeCloseTo(route.checkpoints[0]!.z, 3);
    expect(row(0, 'goal_y')).toBeCloseTo(arena.world.heightAt(route.checkpoints[0]!.x, route.checkpoints[0]!.z) + route.checkpoints[0]!.agl, 3);
    // The goal steps through the markers in order, then is the pad.
    const goals: string[] = [];
    for (let i = 0; i < t.rows; i++) {
      const g = `${row(i, 'goal_x').toFixed(1)},${row(i, 'goal_z').toFixed(1)}`;
      if (goals[goals.length - 1] !== g) goals.push(g);
    }
    expect(goals).toEqual([...route.checkpoints.map((c) => `${c.x.toFixed(1)},${c.z.toFixed(1)}`), `${def.launch.x.toFixed(1)},${def.launch.z.toFixed(1)}`]);
    // The stage column follows.
    expect(row(0, 'stage')).toBe(0);
    expect(row(t.rows - 1, 'stage')).toBe(1);
    // A unit quaternion, and it really flew.
    const mid = Math.floor(t.rows / 2);
    expect(Math.hypot(row(mid, 'qx'), row(mid, 'qy'), row(mid, 'qz'), row(mid, 'qw'))).toBeCloseTo(1, 3);
    expect(row(mid, 'armed')).toBe(1);
    expect(Math.hypot(row(mid, 'vx'), row(mid, 'vz'))).toBeGreaterThan(1);
    // The action is the stick in force at that instant: in Easy, the throttle rests at one half.
    const throttles = new Set<number>();
    for (let i = 0; i < t.rows; i++) throttles.add(Math.round(row(i, 'a_throttle') * 100) / 100);
    expect([...throttles].some((v) => v === 0.5)).toBe(true);
    expect(Math.max(...[...throttles])).toBeLessThanOrEqual(1);
    expect(Math.min(...[...throttles])).toBeGreaterThanOrEqual(0);
  });

  it('gives no goal in free flight', () => {
    const t = flightTable(free, null, arena.world)!;
    expect(t.rows).toBe(free.state.count);
    expect(Number.isNaN(t.data[col('goal_x')]!)).toBe(true);
    expect(t.data[col('stage')]).toBe(0);
  });

  it('leaves out the stretches in which the drone flew itself back on its GPS', () => {
    // The free flight, with a return written in from a quarter of the way to half way, and another left open at the end.
    const n = free.header.ticks;
    const from = Math.floor(n / 4);
    const to = Math.floor(n / 2);
    const tail = Math.floor((n * 7) / 8);
    const notes = (list: [number, string][]): Run['events'] => list.map(([tick, value]) => ({ tick, type: 'note', name: 'rescue', value }) as Run['events'][number]);
    const once: Run = { ...free, events: [...free.events, ...notes([[from, 'on'], [to, 'off']])] };
    const whole = flightTable(free, null, arena.world)!;
    const t = flightTable(once, null, arena.world)!;
    expect(whole.droppedAuto).toBe(0);
    expect(t.droppedAuto).toBeGreaterThan(0);
    expect(t.rows + t.droppedAuto).toBe(whole.rows);
    // Exactly the samples inside the stretch are gone: no row's time falls in it.
    const times = Array.from({ length: t.rows }, (_, i) => t.data[i * t.columns + col('t')]!);
    expect(times.some((x) => x >= from / 1000 && x < to / 1000)).toBe(false);
    expect(times.some((x) => x < from / 1000)).toBe(true);
    expect(times.some((x) => x >= to / 1000)).toBe(true);
    // A return that never ended (the drone was lost, or the flight was left) runs to the end of the recording.
    const open: Run = { ...free, events: [...free.events, ...notes([[tail, 'on']])] };
    const cut = flightTable(open, null, arena.world)!;
    const last = cut.data[(cut.rows - 1) * cut.columns + col('t')]!;
    expect(last).toBeLessThan(tail / 1000);
  });

  it('says what the drone was carrying, row by row', () => {
    // The free flight, as if it had taken 240 g on at the start, set half of it down a third of the way in, and been replaced by a fresh drone later.
    const n = free.header.ticks;
    const a = Math.floor(n / 3);
    const b = Math.floor((n * 2) / 3);
    const loaded: Run = {
      ...free,
      events: [
        ...free.events,
        { tick: 1, type: 'load', kg: 0.24 },
        { tick: a, type: 'load', kg: 0.12 },
        { tick: b, type: 'spawn', x: 0, y: 1, z: 40, heading: 0, usedMah: 0 },
      ].sort((p, q) => p.tick - q.tick) as Run['events'],
    };
    const t = flightTable(loaded, null, arena.world)!;
    const at = (seconds: number): number => {
      const i = Array.from({ length: t.rows }, (_, k) => k).find((k) => t.data[k * t.columns + col('t')]! >= seconds)!;
      return t.data[i * t.columns + col('load')]!;
    };
    expect(at(0.1)).toBeCloseTo(0.24, 6);
    expect(at(a / 1000 + 0.1)).toBeCloseTo(0.12, 6);
    // A fresh drone carries nothing until the recording says it does.
    expect(at(b / 1000 + 0.1)).toBe(0);
    // And a flight that carried nothing says nothing.
    const plain = flightTable(free, null, arena.world)!;
    expect(plain.data[col('load')]).toBe(0);
  });

  it('starts a new episode with each fresh drone', () => {
    // The free flight, with a second spawn written in half way.
    const half = Math.floor(free.header.ticks / 2);
    const twice: Run = { ...free, events: [...free.events, { tick: half, type: 'spawn', x: 0, y: 1, z: 40, heading: 0, usedMah: 0 }] };
    const t = flightTable(twice, null, arena.world)!;
    const ep = (i: number): number => t.data[i * t.columns + col('episode')]!;
    expect(ep(0)).toBe(0);
    expect(ep(t.rows - 1)).toBe(1);
    const first = Array.from({ length: t.rows }, (_, i) => i).find((i) => ep(i) === 1)!;
    expect(first * STATE_EVERY).toBeGreaterThanOrEqual(half);
    expect((first - 1) * STATE_EVERY).toBeLessThan(half);
  });
});

describe('strike stages', () => {
  it('are left out, with a margin before they begin', () => {
    // The tutorial's flight, read against an operation whose second stage is a strike.
    const basic = arena.mission('basic')!;
    const mixed: MissionDef = {
      ...basic,
      id: 'mixed',
      targets: [{ id: 'truck', kind: 'truck', label: 'Truck', x: 60, z: 60, heading: 0 }],
      stages: [basic.stages[0]!, { type: 'strike', text: 'Destroy the truck', targets: ['truck'] }],
    };
    const whole = flightTable(training, basic, arena.world)!;
    const t = flightTable(training, mixed, arena.world)!;
    const boundary = training.events.find((e) => e.type === 'note' && e.name === 'stage')!.tick;
    expect(t.rows).toBeLessThan(whole.rows);
    expect(t.rows + t.droppedStrike).toBe(whole.rows);
    // Nothing from the strike stage, and nothing from the last 150 ms before it.
    for (let i = 0; i < t.rows; i++) {
      expect(t.data[i * t.columns + col('stage')]).toBe(0);
      expect(t.data[i * t.columns + col('t')]! * 1000).toBeLessThan(boundary - 149);
    }
  });

  it('leave nothing of an operation that is all strike', () => {
    const def = arena.mission('blackout')!;
    expect(def.stages.every((s) => s.type === 'strike')).toBe(true);
    expect(flightTable(strikeOnly, def, arena.world)).toBeNull();
  });

  it('are in every operation that has one: none slips through as another kind', () => {
    // The export decides by stage type. Every stage of every operation must be one of the five known types.
    for (const m of arena.missions) for (const s of m.stages) expect(['route', 'tag', 'strike', 'deliver', 'return']).toContain(s.type);
    expect(arena.missions.filter((m) => m.stages.some((s) => s.type === 'strike')).map((m) => m.id).sort()).toEqual(['blackout', 'inside-job', 'long-reach', 'roadblock']);
  });
});

describe('the full-rate table, made by flying the recording again', () => {
  const fcol = (name: string): number => FULL_COLUMNS.findIndex((c) => c.name === name);

  it('is the flight that was recorded, with what the recording does not hold', () => {
    const full = fullFlightTable(free, null, arena, 250)!;
    const base = flightTable(free, null, arena.world)!;
    expect(full.reflyError).toBeLessThanOrEqual(0.002);
    expect(full.columns).toBe(FULL_COLUMNS.length);
    // Four ticks a row, from the first tick flown.
    expect(full.rows).toBe(Math.floor(free.header.ticks / 4));
    const f = (row: number, name: string): number => full.data[row * full.columns + fcol(name)]!;
    const b = (row: number, name: string): number => base.data[row * base.columns + col(name)]!;

    // Where the two tables have the same instant they say the same thing, to the precision the recording keeps.
    let compared = 0;
    for (let r = 1; r < base.rows; r++) {
      const k = Math.round(b(r, 't') * 250) - 1;
      if (k < 0 || k >= full.rows) continue;
      expect(f(k, 't')).toBeCloseTo(b(r, 't'), 5);
      for (const name of ['px', 'py', 'pz']) expect(Math.abs(f(k, name) - b(r, name)), name).toBeLessThan(0.002);
      for (const name of ['qx', 'qy', 'qz', 'qw']) expect(Math.abs(f(k, name) - b(r, name)), name).toBeLessThan(1e-4);
      for (const name of ['vx', 'vy', 'vz']) expect(Math.abs(f(k, name) - b(r, name)), name).toBeLessThan(0.011);
      for (const name of ['a_roll', 'a_pitch', 'a_yaw', 'a_throttle']) expect(f(k, name), name).toBe(b(r, name));
      compared++;
    }
    expect(compared).toBeGreaterThan(300);

    // What only the full table has, and that it hangs together as physics.
    let airborne = 0;
    for (let r = 0; r < full.rows; r++) {
      const mass = f(r, 'mass');
      expect(mass).toBeCloseTo(0.68, 5);
      const thrust = f(r, 'thrust1') + f(r, 'thrust2') + f(r, 'thrust3') + f(r, 'thrust4');
      expect(thrust).toBeGreaterThanOrEqual(0);
      expect(Math.abs(f(r, 'roll'))).toBeLessThan(40);
      expect(Math.abs(f(r, 'pitch'))).toBeLessThan(40);
      if (f(r, 'armed') === 1 && f(r, 'on_ground') === 0 && f(r, 'agl') > 1.5) {
        airborne++;
        for (const w of ['w1', 'w2', 'w3', 'w4']) expect(f(r, w)).toBeGreaterThan(200);
        // In the air the only force along the thrust axis besides thrust is a little drag: an accelerometer reads thrust over mass.
        expect(Math.abs(f(r, 'fy') - thrust / mass), `row ${r}`).toBeLessThan(1.2);
        expect(f(r, 'amps')).toBeGreaterThan(1);
        expect(f(r, 'volts')).toBeGreaterThan(20);
      }
    }
    expect(airborne).toBeGreaterThan(1000);
    // It climbed at about the four metres a second the Easy assist's full stick asks for, and the table knows it.
    const climbing = Array.from({ length: full.rows }, (_, r) => r).filter((r) => f(r, 't') > 1.2 && f(r, 't') < 1.9);
    for (const r of climbing) expect(f(r, 'vy')).toBeGreaterThan(2.5);
  });

  it('can be written at every tick of the physics, or as slowly as the stored track', () => {
    const every = fullFlightTable(free, null, arena, 1000)!;
    expect(every.rows).toBe(free.header.ticks);
    expect(every.data[fcol('t')]).toBeCloseTo(0.001, 6);
    expect(every.data[every.columns + fcol('t')]).toBeCloseTo(0.002, 6);
    const slow = fullFlightTable(free, null, arena, 50)!;
    expect(slow.rows).toBe(Math.floor(free.header.ticks / 20));
    expect(() => fullFlightTable(free, null, arena, 300)).toThrow(/rows a second/);
  });

  it('leaves out exactly what the other table leaves out', () => {
    // The tutorial's flight, read against an operation whose second stage is a strike.
    const basic = arena.mission('basic')!;
    const def: MissionDef = {
      ...basic,
      id: 'mixed',
      targets: [{ id: 'truck', kind: 'truck', label: 'Truck', x: 60, z: 60, heading: 0 }],
      stages: [basic.stages[0]!, { type: 'strike', text: 'Destroy the truck', targets: ['truck'] }],
    };
    const base = flightTable(training, def, arena.world)!;
    const full = fullFlightTable(training, def, arena, 250)!;
    expect(base.droppedStrike).toBeGreaterThan(0);
    const kept = new Set<number>();
    for (let r = 0; r < base.rows; r++) kept.add(Math.round(base.data[r * base.columns + col('t')]! * 1000));
    let last = 0;
    for (let r = 0; r < full.rows; r++) {
      const tick = Math.round(full.data[r * full.columns + fcol('t')]! * 1000);
      expect(kept.has(Math.floor(tick / STATE_EVERY) * STATE_EVERY), `tick ${tick}`).toBe(true);
      expect(full.data[r * full.columns + fcol('stage')]).toBe(0);
      last = tick;
    }
    // Nothing from the strike stage: the table ends where the other one does.
    const lastKept = Math.max(...kept);
    expect(last).toBeLessThan(lastKept + STATE_EVERY);
    // And an operation that is all strike has no full table either.
    const blackout = arena.mission('blackout')!;
    expect(fullFlightTable(strikeOnly, { ...blackout, stages: blackout.stages.filter((s) => s.type === 'strike') }, arena, 250)).toBeNull();
  });

  it('is written by the export only for a flight that flies again as it was flown', async () => {
    const row = stored(free, 'p001', 'free', '2026-12-07T11:00:00Z');
    const good = await exportFlight(row, 1, SRC, storage({ [row.file]: encodeRun(free) }).fetchImpl, arena, BUILD, true, 250);
    expect(good.fileFull).not.toBeNull();
    expect(good.index.rows_full).toBe(Math.floor(free.header.ticks / 4));
    expect(good.index.file_full).toBe(`flights_full/${row.id}.npy`);
    // Not asked for: not made.
    const plain = await exportFlight(row, 1, SRC, storage({ [row.file]: encodeRun(free) }).fetchImpl, arena, BUILD, true);
    expect(plain.fileFull ?? null).toBeNull();
    expect(plain.index.rows_full).toBe(0);
    // A stored track that does not belong to the controls: the recomputed flight would be some other flight, so there is no full table.
    const pos = free.state.pos.slice();
    for (let i = 300; i < pos.length; i += 3) pos[i] = pos[i]! + 4;
    const odd: Run = { ...free, state: { ...free.state, pos } };
    const bad = await exportFlight(row, 1, SRC, storage({ [row.file]: encodeRun(odd) }).fetchImpl, arena, BUILD, true, 250);
    expect(bad.index.refly).toBe('diverged');
    expect(bad.fileFull ?? null).toBeNull();
    expect(bad.index.file_full).toBe('');
  });
});

describe('checking a flight by flying it again', () => {
  it('finds a flight flown on this build exact', () => {
    const c = checkRefly(training, arena, BUILD);
    expect(c.verdict).toBe('exact');
    expect(c.error!).toBeLessThan(0.002);
    expect(checkRefly(free, arena, BUILD).verdict).toBe('exact');
  });

  it('is not fooled by a fresh drone put down on the very tick a sample is taken', () => {
    // The autopilot flies First Light into the trees and is given fresh drones; the first of them lands on a sample tick.
    const run = flyOperation(arena.world, arena.scenery, arena.mission('first-light')!, { id: '10000000-0000-4000-8000-000000000009', seconds: 200, game: BUILD });
    const spawns = run.events.filter((e) => e.type === 'spawn' && e.tick > 0).map((e) => e.tick);
    expect(spawns.some((t) => t % STATE_EVERY === 0), `fresh drones at ticks ${spawns.join(', ')}`).toBe(true);
    const check = checkRefly(run, arena, BUILD);
    expect(check.verdict).toBe('exact');
    // And its full-rate table has no row made of the old drone under the new one's name.
    const def = arena.mission('first-light')!;
    const fcol = (name: string): number => FULL_COLUMNS.findIndex((c) => c.name === name);
    const full = fullFlightTable(run, def, arena, 250)!;
    expect(full.reflyError).toBeLessThan(0.002);
    for (let r = 1; r < full.rows; r++) {
      const a = (r - 1) * full.columns;
      const b = r * full.columns;
      if (full.data[b + fcol('episode')] !== full.data[a + fcol('episode')]) {
        // The first row of a fresh drone: it is on its pad, not where the last one fell.
        expect(Math.hypot(full.data[b + fcol('px')]! - def.launch.x, full.data[b + fcol('pz')]! - def.launch.z)).toBeLessThan(1);
      }
    }
  });

  it('does not fly a flight that was marked inexact', () => {
    const c = checkRefly({ ...free, header: { ...free.header, inexact: true } }, arena, BUILD);
    expect(c).toMatchObject({ verdict: 'skipped', error: null });
  });

  it('notices a state track that does not belong to the controls', () => {
    const pos = free.state.pos.slice();
    for (let i = 300; i < pos.length; i += 3) pos[i] = pos[i]! + 4;
    const c = checkRefly({ ...free, state: { ...free.state, pos } }, arena, BUILD);
    expect(c.verdict).toBe('diverged');
    expect(c.error!).toBeGreaterThan(3.9);
  });

  it('says when the flight is from another build', () => {
    const pos = free.state.pos.slice();
    for (let i = 300; i < pos.length; i += 3) pos[i] = pos[i]! + 0.1;
    const c = checkRefly({ ...free, header: { ...free.header, game: '0.0.9+old' }, state: { ...free.state, pos } }, arena, BUILD);
    expect(c.verdict).toBe('close');
    expect(c.why).toMatch(/flown on 0\.0\.9\+old/);
  });
});

describe('numbering attempts', () => {
  it("counts each pilot's flights of each task in the order they were flown", () => {
    const r = (id: string, pilot: string, task: string, at: string): StoredRun => ({ ...stored(training, pilot, 'completed', at), id, task, started_at: at });
    const n = attempts([
      r('c', 'p001', 'basic', '2026-12-07T10:20:00Z'),
      r('a', 'p001', 'basic', '2026-12-07T10:00:00Z'),
      r('b', 'p001', 'first-light', '2026-12-07T10:10:00Z'),
      r('d', 'fox_2', 'basic', '2026-12-07T10:05:00Z'),
    ]);
    expect(Object.fromEntries(n)).toEqual({ a: 1, c: 2, b: 1, d: 1 });
  });
});

describe('exporting a flight', () => {
  it('gives a table and an index line for a good flight', async () => {
    const row = stored(training, 'p001', 'completed', '2026-12-07T11:00:00Z');
    const s = storage({ [row.file]: await gzip(encodeRun(training)) });
    const out = await exportFlight(row, 3, SRC, s.fetchImpl, arena, BUILD, true);
    expect(out.file).not.toBeNull();
    expect(out.index).toMatchObject({
      id: training.header.id,
      pilot: 'p001',
      attempt: 3,
      kind: 'operation',
      task: 'basic',
      assist: 'easy',
      ended: 'completed',
      completed: true,
      rows: training.state.count,
      rows_dropped_strike: 0,
      refly: 'exact',
      file: `flights/${training.header.id}.npy`,
      left_out: '',
    });
    expect(out.index.seconds).toBeCloseTo(training.header.ticks / 1000, 6);
  });

  it('lists a strike operation without a table', async () => {
    const row = stored(strikeOnly, 'p001', 'abandoned', '2026-12-07T11:05:00Z');
    const s = storage({ [row.file]: await gzip(encodeRun(strikeOnly)) });
    const out = await exportFlight(row, 1, SRC, s.fetchImpl, arena, BUILD, true);
    expect(out.file).toBeNull();
    expect(out.index.left_out).toBe('strike operation: not exported');
    expect(out.index.file).toBe('');
  });

  it('lists, and does not stop at, a recording that is missing, of another flight, or of an unknown operation', async () => {
    const row = stored(training, 'p001', 'completed', '2026-12-07T11:00:00Z');
    const none = await exportFlight(row, 1, SRC, storage({}).fetchImpl, arena, BUILD, true);
    expect(none.file).toBeNull();
    expect(none.index.left_out).toMatch(/could not be downloaded/);

    const wrong = await exportFlight(row, 1, SRC, storage({ [row.file]: await gzip(encodeRun(free)) }).fetchImpl, arena, BUILD, true);
    expect(wrong.index.left_out).toMatch(/another flight/);

    const future: Run = { ...training, header: { ...training.header, task: 'not-in-this-build' } };
    const unknown = await exportFlight(row, 1, SRC, storage({ [row.file]: await gzip(encodeRun(future)) }).fetchImpl, arena, BUILD, true);
    expect(unknown.file).toBeNull();
    expect(unknown.index.left_out).toMatch(/no operation called not-in-this-build/);

    const broken = await exportFlight(row, 1, SRC, storage({ [row.file]: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) }).fetchImpl, arena, BUILD, true);
    expect(broken.index.left_out).toMatch(/not a Sticktime run/);
  });

  it('can skip the re-fly', async () => {
    const row = stored(free, 'p001', 'free', '2026-12-07T11:00:00Z');
    const out = await exportFlight(row, 1, SRC, storage({ [row.file]: encodeRun(free) }).fetchImpl, arena, BUILD, false);
    expect(out.index.refly).toBe('skipped');
    expect(out.file).not.toBeNull();
  });
});

describe('the index and the data sheet', () => {
  const line = (over: Partial<IndexRow>): IndexRow => ({
    id: 'a', pilot: 'p001', attempt: 1, kind: 'operation', task: 'basic', assist: 'easy', input: 'keyboard', quad: 'freestyle5', airframe: 'freestyle5', parts: '', mass_kg: 0.68, thrust_to_weight: 9.3, video_delay_ms: null, study: '', view: 'fpv', browser: 'chrome', game: BUILD,
    started_at: '2026-12-07T10:00:00Z', received_at: '2026-12-07T10:02:00Z', seconds: 61.5, fps: 59.94, ended: 'completed', completed: true, score: 1700, stars: 3, medal: '',
    task_time: 60.25, crashes: 0, rows: 3075, rows_dropped_strike: 0, rows_dropped_autopilot: 0, refly: 'exact', refly_error_m: 0.00001234567, file: 'flights/a.npy', rows_full: 0, file_full: '', left_out: '', ...over,
  });

  it('writes a CSV that survives commas and quotes', () => {
    const csv = indexCsv([line({}), line({ id: 'b', file: '', left_out: 'the recording, "b", could not be read', score: null })]);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]!.split(',')).toHaveLength(37);
    expect(lines[1]).toContain('a,p001,1,operation,basic,easy,keyboard');
    expect(lines[1]).toContain(',61.5,59.94,completed,true,1700,3,,60.25,0,3075,0,0,exact,0.000012,flights/a.npy,0,,');
    expect(lines[2]!.endsWith(',"the recording, ""b"", could not be read"')).toBe(true);
  });

  it('describes the export in words and numbers', () => {
    const sheet = dataSheet([line({}), line({ id: 'b', pilot: 'fox_2', assist: 'acro', input: 'radio' }), line({ id: 'c', file: '', rows: 0, left_out: 'strike operation: not exported', task: 'blackout' })], BUILD, '2026-12-08', { since: '2026-12-01' });
    expect(sheet).toContain('2 flights have a table here');
    expect(sheet).toContain('by 2 pilots');
    expect(sheet).toContain('1 flights are listed in the index without one');
    expect(sheet).toContain('Filter: since = 2026-12-01');
    expect(sheet).toContain('| 31 | `a_throttle` |');
    expect(sheet).toContain('| strike operation: not exported | 1 |');
    expect(sheet).toContain('| operation basic | 2 |');
    expect(sheet).toMatch(/never exported/);
    expect(sheet).not.toMatch(/undefined|NaN \|/);
  });
});
