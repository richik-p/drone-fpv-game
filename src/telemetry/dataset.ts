/**
 * Turning stored flights into a dataset for training and for studying how
 * pilots learn. Run by the lab with the project's secret key (see
 * tools/export-dataset.mjs); nothing here is part of the game in the browser.
 *
 * For each flight: fetch the recording, check it by flying it again from its
 * controls, work out what the pilot was flying toward at each moment, drop
 * the stages that are not to be trained on, and lay the rest out as one row
 * per state sample: state, goal, action.
 *
 * Strike stages (flying into a target) are never exported. See
 * specs/telemetry-plan.md, section 8.
 *
 * Pure: the database is reached through a `fetch` that is passed in, and
 * nothing is written to disk here.
 */

import { Quaternion, Vector3 } from 'three';
import { GRAVITY } from '../sim/params';
import { missionColliders } from '../game/mission';
import { buildMissions } from '../game/missions';
import { TARGET_SHAPE, type MissionDef } from '../game/missionTypes';
import { addSceneryColliders, buildScenery, type Scenery } from '../sim/map';
import { World } from '../sim/world';
import { addLayoutColliders, lessonById, Session } from '../training';
import { refly, runParams, spawnTicks } from './refly';
import { decodeRun, FLAG_ARMED, FLAG_CRASHED, FLAG_ON_GROUND, Q_QUAT, Q_RATE, Q_VEL, Q_VOLT, STATE_EVERY, TICK_RATE, type Run } from './run';
import type { RunRow } from './upload';

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface Source {
  /** The project's address, e.g. https://xxxx.supabase.co */
  url: string;
  /** The project's SECRET key. It can read everything; it never goes in the game or the repository. */
  key: string;
  bucket: string;
}

export interface Filter {
  pilot?: string;
  task?: string;
  kind?: string;
  /** Only flights that reached the database on or after this time (ISO 8601). */
  since?: string;
  /** Test pilots (names starting with "zz-test-") are left out unless this is set. */
  includeTest?: boolean;
  limit?: number;
}

/** A row of the `runs` table as the database returns it. */
export type StoredRun = RunRow & { created_at: string };

function headers(key: string): Record<string, string> {
  return { apikey: key, Authorization: `Bearer ${key}` };
}

/** Every flight in the database that passes the filter, oldest first. */
export async function listRuns(src: Source, fetchImpl: Fetch, filter: Filter = {}): Promise<StoredRun[]> {
  const out: StoredRun[] = [];
  const page = 1000;
  const where: string[] = [];
  if (filter.pilot) where.push(`username=eq.${encodeURIComponent(filter.pilot)}`);
  if (filter.task) where.push(`task=eq.${encodeURIComponent(filter.task)}`);
  if (filter.kind) where.push(`kind=eq.${encodeURIComponent(filter.kind)}`);
  if (filter.since) where.push(`created_at=gte.${encodeURIComponent(filter.since)}`);
  if (!filter.includeTest) where.push('username=not.like.zz-test-*');
  for (let offset = 0; ; offset += page) {
    const q = ['select=*', ...where, 'order=created_at.asc,id.asc', `limit=${page}`, `offset=${offset}`].join('&');
    const res = await fetchImpl(`${src.url}/rest/v1/runs?${q}`, { headers: { ...headers(src.key), Accept: 'application/json' } });
    if (!res.ok) throw new Error(`The database refused the list of flights (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const rows = (await res.json()) as StoredRun[];
    out.push(...rows);
    if (rows.length < page) break;
    if (filter.limit !== undefined && out.length >= filter.limit) break;
  }
  return filter.limit !== undefined ? out.slice(0, filter.limit) : out;
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Download one recording and read it. */
export async function fetchRecording(src: Source, fetchImpl: Fetch, file: string): Promise<Run> {
  const path = file.split('/').map(encodeURIComponent).join('/');
  let res = await fetchImpl(`${src.url}/storage/v1/object/${src.bucket}/${path}`, { headers: headers(src.key) });
  // The storage service has two addresses for a private file; if the plain one says no, ask at the other before giving up.
  if (!res.ok) {
    const other = await fetchImpl(`${src.url}/storage/v1/object/authenticated/${src.bucket}/${path}`, { headers: headers(src.key) });
    if (other.ok) res = other;
  }
  if (!res.ok) throw new Error(`The recording ${file} could not be downloaded (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // gzip files start 1f 8b. Go by the bytes, not the name.
  const packed = bytes.byteLength > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  return decodeRun(packed ? await gunzip(bytes) : bytes);
}

// ------------------------------------------------------------------ the map, and what each task adds to it

/**
 * The world a flight was flown in, rebuilt from the game's own code: terrain,
 * scenery, and the solid parts of the lesson or operation.
 */
export class Arena {
  readonly world = new World();
  readonly scenery: Scenery = buildScenery(this.world);
  readonly missions: MissionDef[] = buildMissions(this.scenery);

  mission(id: string | null): MissionDef | null {
    return (id && this.missions.find((m) => m.id === id)) || null;
  }

  /** Set the world up as it was for this flight. Returns false if this build does not know the task. */
  prepare(run: Run): boolean {
    const h = run.header;
    const w = this.world;
    w.clearColliders();
    addSceneryColliders(w, this.scenery);
    w.windConfig = h.wind;
    if (h.kind === 'operation') {
      const def = this.mission(h.task);
      if (!def) return false;
      const solid = missionColliders(def, w);
      for (const b of solid.boxes) w.addBox(b);
      for (const c of solid.capsules) w.addCapsule(c);
    } else if (h.kind === 'lesson') {
      const lesson = h.task ? lessonById(h.task) : undefined;
      if (!lesson) return false;
      addLayoutColliders(w, new Session(lesson, w, { ghost: null }).layout);
    }
    return true;
  }
}

// ------------------------------------------------------------------ checking a flight by flying it again

export type ReflyVerdict = 'exact' | 'close' | 'diverged' | 'skipped';

export interface ReflyCheck {
  verdict: ReflyVerdict;
  /** Largest distance between the stored position and the re-flown one (m), or null if not flown. */
  error: number | null;
  /** Why it was not flown, when it was not. */
  why: string | null;
}

/** Within this the two flights are the same flight, given how the positions are packed (m). */
export const REFLY_EXACT = 0.002;
/** Within this they tell the same story; beyond it the recording and the simulation disagree (m). */
export const REFLY_CLOSE = 0.5;

/**
 * Fly the run again and compare with its stored state track.
 *
 * "exact" is what to expect for a flight flown on this build in a browser with
 * the same JavaScript engine as the one running the export (Chrome and Edge
 * against Node). Other browsers round a few maths functions differently, and
 * a different build may have a different flight model or map: those flights
 * come out "close" or "diverged" and are no worse as data, since the stored
 * state track is what happened.
 */
export function checkRefly(run: Run, arena: Arena, thisBuild: string): ReflyCheck {
  const h = run.header;
  if (h.inexact) return { verdict: 'skipped', error: null, why: 'marked inexact when recorded' };
  const params = runParams(h);
  if (!params) return { verdict: 'skipped', error: null, why: `unknown airframe ${h.quad}` };
  if (!arena.prepare(run)) return { verdict: 'skipped', error: null, why: `this build has no task called ${h.task}` };
  const st = run.state;
  let worst = 0;
  const swapped = spawnTicks(run);
  refly(run, arena.world, params, (ticks, q) => {
    // (Not at the tick a fresh drone was put down: the stored sample is of the new one, this is still the old.)
    if (ticks % STATE_EVERY !== 0 || swapped.has(ticks)) return;
    const i = ticks / STATE_EVERY;
    if (i >= st.count) return;
    const d = Math.hypot(st.pos[i * 3]! - q.pos.x, st.pos[i * 3 + 1]! - q.pos.y, st.pos[i * 3 + 2]! - q.pos.z);
    if (d > worst) worst = d;
  });
  const verdict: ReflyVerdict = worst <= REFLY_EXACT ? 'exact' : worst <= REFLY_CLOSE ? 'close' : 'diverged';
  return { verdict, error: worst, why: verdict === 'exact' ? null : h.game === thisBuild ? 'another browser engine, most likely' : `flown on ${h.game}, checked on ${thisBuild}` };
}

// ------------------------------------------------------------------ one row per state sample

/** The columns of a flight's table, in order. All 32-bit floats. */
export const COLUMNS: { name: string; unit: string; what: string }[] = [
  { name: 't', unit: 's', what: 'time since the start of the flight' },
  { name: 'episode', unit: '', what: 'counts up each time a fresh drone is put on the pad; rows of different episodes are not consecutive flight' },
  { name: 'stage', unit: '', what: 'index of the stage of the operation being flown (0 in lessons and free flight)' },
  { name: 'px', unit: 'm', what: 'position, world X (east)' },
  { name: 'py', unit: 'm', what: 'position, world Y (up)' },
  { name: 'pz', unit: 'm', what: 'position, world Z (south; the nose points along -Z at heading 0)' },
  { name: 'qx', unit: '', what: 'attitude quaternion x (body to world; body axes: +X right, +Y up, -Z forward)' },
  { name: 'qy', unit: '', what: 'attitude quaternion y' },
  { name: 'qz', unit: '', what: 'attitude quaternion z' },
  { name: 'qw', unit: '', what: 'attitude quaternion w' },
  { name: 'vx', unit: 'm/s', what: 'velocity, world X' },
  { name: 'vy', unit: 'm/s', what: 'velocity, world Y' },
  { name: 'vz', unit: 'm/s', what: 'velocity, world Z' },
  { name: 'roll_rate', unit: 'deg/s', what: 'body rate about the nose, right wing down positive' },
  { name: 'pitch_rate', unit: 'deg/s', what: 'body rate, nose down positive' },
  { name: 'yaw_rate', unit: 'deg/s', what: 'body rate, clockwise seen from above positive' },
  { name: 'm1', unit: '0..1', what: 'motor 1 command' },
  { name: 'm2', unit: '0..1', what: 'motor 2 command' },
  { name: 'm3', unit: '0..1', what: 'motor 3 command' },
  { name: 'm4', unit: '0..1', what: 'motor 4 command' },
  { name: 'volts', unit: 'V', what: 'battery voltage' },
  { name: 'armed', unit: '0/1', what: 'motors running' },
  { name: 'on_ground', unit: '0/1', what: 'touching the ground' },
  { name: 'crashed', unit: '0/1', what: 'broken; stays 1 until the next episode' },
  { name: 'load', unit: 'kg', what: 'extra mass carried (supplies on a delivery); 0 otherwise. The aircraft is heavier by this much' },
  { name: 'goal_x', unit: 'm', what: 'what the pilot was flying toward, world X (NaN when the task gives none)' },
  { name: 'goal_y', unit: 'm', what: 'goal, world Y' },
  { name: 'goal_z', unit: 'm', what: 'goal, world Z' },
  { name: 'a_roll', unit: '-1..1', what: 'ACTION: roll stick, right positive' },
  { name: 'a_pitch', unit: '-1..1', what: 'ACTION: pitch stick, forward (nose down) positive' },
  { name: 'a_yaw', unit: '-1..1', what: 'ACTION: yaw stick, clockwise positive' },
  { name: 'a_throttle', unit: '0..1', what: 'ACTION: throttle stick. In the Easy assist it is a climb control: 0.5 holds the height, above climbs, below descends' },
];

const COL = Object.fromEntries(COLUMNS.map((c, i) => [c.name, i])) as Record<string, number>;

export interface FlightTable {
  rows: number;
  columns: number;
  /** rows x columns, row by row. */
  data: Float32Array;
  /** State samples left out because they belong to a strike stage. */
  droppedStrike: number;
  /** State samples left out because the drone was flying itself (a GPS return): not a person's action. */
  droppedAuto: number;
}

/** A stretch of the flight: which stage of the operation was being flown from `tick` on. */
interface Stretch {
  tick: number;
  stage: number;
}

/** Stage boundaries are noted up to a frame late; leave this much out before one that begins a strike stage (ticks). */
const STRIKE_MARGIN = 150;

function stretches(run: Run): Stretch[] {
  const out: Stretch[] = [{ tick: 0, stage: 0 }];
  for (const e of run.events) if (e.type === 'note' && e.name === 'stage' && typeof e.value === 'number') out.push({ tick: e.tick, stage: e.value });
  return out;
}

/**
 * The table for one flight, or null when nothing of it may be exported.
 * `def` is the operation's definition (null for lessons and free flight).
 */
export function flightTable(run: Run, def: MissionDef | null, world: { heightAt(x: number, z: number): number }): FlightTable | null {
  const st = run.state;
  const n = st.count;
  const cols = COLUMNS.length;
  const stages = def ? def.stages : [];
  const parts = stretches(run);
  const spawns = run.events.filter((e) => e.type === 'spawn').map((e) => e.tick);
  const checkpoints = run.events.filter((e) => e.type === 'note' && e.name === 'checkpoint').map((e) => e.tick);
  const delivered = run.events.filter((e) => e.type === 'note' && e.name === 'delivered').map((e) => e.tick);
  const marked = run.events.filter((e) => e.type === 'note' && e.name === 'marked').map((e) => ({ tick: e.tick, id: String((e as { value?: string | number }).value) }));

  // Where each stage's markers and drops start in the operation-wide counts the notes use.
  const gateStart: number[] = [];
  const dropStart: number[] = [];
  let g = 0;
  let d = 0;
  for (const s of stages) {
    gateStart.push(g);
    dropStart.push(d);
    if (s.type === 'route') g += s.checkpoints.length;
    if (s.type === 'deliver') d += s.drops.length;
  }
  const ground = (x: number, z: number): number => world.heightAt(x, z);
  // Stretches in which the drone flew itself back on its GPS: [from, to) in ticks. One left open runs to the end.
  const auto: [number, number][] = [];
  for (const e of run.events) {
    if (e.type !== 'note' || e.name !== 'rescue') continue;
    const on = (e as { value?: string | number }).value === 'on';
    const last = auto[auto.length - 1];
    if (on) auto.push([e.tick, Infinity]);
    else if (last && last[1] === Infinity) last[1] = e.tick;
  }
  let droppedAuto = 0;
  // What the drone carried, from the recording: it changes at a 'load' event and goes back to nothing with each fresh drone.
  const loads = run.events.filter((e) => e.type === 'load' || e.type === 'spawn').map((e) => ({ tick: e.tick, kg: e.type === 'load' ? e.kg : 0 }));
  let loadAt = 0;
  let carried = 0;

  const data = new Float32Array(n * cols);
  let rows = 0;
  let dropped = 0;
  let part = 0;
  let episode = -1;
  let spawn = 0;
  let control = 0;
  const c = run.controls;
  for (let i = 0; i < n; i++) {
    const tick = i * STATE_EVERY;
    while (part + 1 < parts.length && parts[part + 1]!.tick <= tick) part++;
    while (spawn < spawns.length && spawns[spawn]! <= tick) {
      spawn++;
      episode++;
    }
    while (control + 1 < c.count && c.tick[control + 1]! <= tick) control++;
    const stageIndex = parts[part]!.stage;
    const stage = stages[stageIndex];

    // Strike stages are not exported, nor the moment before one begins.
    const nextIsStrike = part + 1 < parts.length && stages[parts[part + 1]!.stage]?.type === 'strike' && parts[part + 1]!.tick - tick <= STRIKE_MARGIN;
    if (stage?.type === 'strike' || nextIsStrike) {
      dropped++;
      continue;
    }
    // Nor the stretches the drone flew by itself: the action there is not the pilot's.
    if (auto.some(([from, to]) => tick >= from && tick < to)) {
      droppedAuto++;
      continue;
    }

    const o = rows * cols;
    const px = st.pos[i * 3]!;
    const py = st.pos[i * 3 + 1]!;
    const pz = st.pos[i * 3 + 2]!;
    data[o + COL.t!] = tick / TICK_RATE;
    data[o + COL.episode!] = Math.max(0, episode);
    data[o + COL.stage!] = stageIndex;
    data[o + COL.px!] = px;
    data[o + COL.py!] = py;
    data[o + COL.pz!] = pz;
    for (let k = 0; k < 4; k++) data[o + COL.qx! + k] = st.quat[i * 4 + k]! / Q_QUAT;
    for (let k = 0; k < 3; k++) data[o + COL.vx! + k] = st.vel[i * 3 + k]! / Q_VEL;
    for (let k = 0; k < 3; k++) data[o + COL.roll_rate! + k] = st.rates[i * 3 + k]! / Q_RATE;
    for (let k = 0; k < 4; k++) data[o + COL.m1! + k] = st.motors[i * 4 + k]! / 255;
    data[o + COL.volts!] = st.volts[i]! / Q_VOLT;
    const flags = st.flags[i]!;
    data[o + COL.armed!] = flags & FLAG_ARMED ? 1 : 0;
    data[o + COL.on_ground!] = flags & FLAG_ON_GROUND ? 1 : 0;
    data[o + COL.crashed!] = flags & FLAG_CRASHED ? 1 : 0;
    while (loadAt < loads.length && loads[loadAt]!.tick <= tick) carried = loads[loadAt++]!.kg;
    data[o + COL.load!] = carried;

    // ----- the goal: what the task was asking the pilot to fly to at this moment
    let gx = NaN;
    let gy = NaN;
    let gz = NaN;
    if (def && stage) {
      if (stage.type === 'route') {
        const passed = checkpoints.filter((t) => t <= tick).length - gateStart[stageIndex]!;
        const cp = stage.checkpoints[Math.max(0, passed)];
        if (cp) {
          gx = cp.x;
          gz = cp.z;
          gy = ground(cp.x, cp.z) + cp.agl;
        }
      } else if (stage.type === 'deliver') {
        const made = delivered.filter((t) => t <= tick).length - dropStart[stageIndex]!;
        const drop = stage.drops[Math.max(0, made)];
        if (drop) {
          gx = drop.x;
          gz = drop.z;
          gy = ground(drop.x, drop.z);
        }
      } else if (stage.type === 'return') {
        gx = def.launch.x;
        gz = def.launch.z;
        gy = ground(gx, gz);
      } else if (stage.type === 'tag') {
        // The nearest thing still to be marked. Things that drive about have no fixed place to give.
        const done = new Set(marked.filter((m) => m.tick <= tick).map((m) => m.id));
        let best = Infinity;
        for (const id of stage.targets) {
          if (done.has(id)) continue;
          const t = def.targets.find((q) => q.id === id);
          if (!t || t.path) continue;
          const ty = ground(t.x, t.z) + TARGET_SHAPE[t.kind].hy;
          const dist = Math.hypot(t.x - px, ty - py, t.z - pz);
          if (dist < best) {
            best = dist;
            gx = t.x;
            gy = ty;
            gz = t.z;
          }
        }
      }
    }
    data[o + COL.goal_x!] = gx;
    data[o + COL.goal_y!] = gy;
    data[o + COL.goal_z!] = gz;

    data[o + COL.a_roll!] = c.count > 0 ? c.sticks[control * 4]! : 0;
    data[o + COL.a_pitch!] = c.count > 0 ? c.sticks[control * 4 + 1]! : 0;
    data[o + COL.a_yaw!] = c.count > 0 ? c.sticks[control * 4 + 2]! : 0;
    data[o + COL.a_throttle!] = c.count > 0 ? c.sticks[control * 4 + 3]! : 0;
    rows++;
  }
  if (rows === 0) return null;
  return { rows, columns: cols, data: data.subarray(0, rows * cols), droppedStrike: dropped, droppedAuto };
}

// ------------------------------------------------------------------ the full-rate table, by flying the recording again

/**
 * A recording stores the pilot's controls and, fifty times a second, where the
 * aircraft was. It does not store rotor speeds, thrust or accelerations: it
 * does not need to, because the simulation is deterministic and the recording
 * holds everything that goes into it. Flying it again gives every quantity of
 * the flight model at every tick, the same as it was the first time.
 *
 * So this table is not measured, it is recomputed, and it is exactly what the
 * simulation did. It says nothing about a real aircraft.
 */
export const FULL_COLUMNS: { name: string; unit: string; what: string }[] = [
  { name: 't', unit: 's', what: 'time since the start of the flight' },
  { name: 'episode', unit: '', what: 'counts up each time a fresh drone is put on the pad' },
  { name: 'stage', unit: '', what: 'index of the stage of the operation being flown (0 in lessons and free flight)' },
  { name: 'px', unit: 'm', what: 'position, world X (east)' },
  { name: 'py', unit: 'm', what: 'position, world Y (up)' },
  { name: 'pz', unit: 'm', what: 'position, world Z (south)' },
  { name: 'qx', unit: '', what: 'attitude quaternion x (body to world; body axes +X right, +Y up, -Z forward)' },
  { name: 'qy', unit: '', what: 'attitude quaternion y' },
  { name: 'qz', unit: '', what: 'attitude quaternion z' },
  { name: 'qw', unit: '', what: 'attitude quaternion w' },
  { name: 'roll', unit: 'deg', what: 'roll angle, right side down positive' },
  { name: 'pitch', unit: 'deg', what: 'pitch angle, nose down positive' },
  { name: 'heading', unit: 'deg', what: 'heading, 0 faces -Z (north), counter-clockwise seen from above positive' },
  { name: 'vx', unit: 'm/s', what: 'velocity, world X' },
  { name: 'vy', unit: 'm/s', what: 'velocity, world Y (climb)' },
  { name: 'vz', unit: 'm/s', what: 'velocity, world Z' },
  { name: 'roll_rate', unit: 'deg/s', what: 'body roll rate, right positive (what a gyro reads, with no noise)' },
  { name: 'pitch_rate', unit: 'deg/s', what: 'body pitch rate, nose down positive' },
  { name: 'yaw_rate', unit: 'deg/s', what: 'body yaw rate, clockwise seen from above positive' },
  { name: 'fx', unit: 'm/s^2', what: 'specific force along body +X (right): what an accelerometer reads, with no noise, averaged over the row' },
  { name: 'fy', unit: 'm/s^2', what: 'specific force along body +Y (up, the thrust axis); about 9.81 in a hover' },
  { name: 'fz', unit: 'm/s^2', what: 'specific force along body +Z (back)' },
  { name: 'w1', unit: 'rad/s', what: 'rotor 1 speed (rear right)' },
  { name: 'w2', unit: 'rad/s', what: 'rotor 2 speed (front right)' },
  { name: 'w3', unit: 'rad/s', what: 'rotor 3 speed (rear left)' },
  { name: 'w4', unit: 'rad/s', what: 'rotor 4 speed (front left)' },
  { name: 'thrust1', unit: 'N', what: 'thrust of rotor 1' },
  { name: 'thrust2', unit: 'N', what: 'thrust of rotor 2' },
  { name: 'thrust3', unit: 'N', what: 'thrust of rotor 3' },
  { name: 'thrust4', unit: 'N', what: 'thrust of rotor 4' },
  { name: 'm1', unit: '0..1', what: 'motor 1 command from the flight controller' },
  { name: 'm2', unit: '0..1', what: 'motor 2 command' },
  { name: 'm3', unit: '0..1', what: 'motor 3 command' },
  { name: 'm4', unit: '0..1', what: 'motor 4 command' },
  { name: 'volts', unit: 'V', what: 'battery voltage under load' },
  { name: 'amps', unit: 'A', what: 'battery current' },
  { name: 'used_mah', unit: 'mAh', what: 'charge used' },
  { name: 'airspeed', unit: 'm/s', what: 'speed relative to the air (the wind is in the recording)' },
  { name: 'agl', unit: 'm', what: 'height above the ground or the water below' },
  { name: 'mass', unit: 'kg', what: 'mass of the aircraft with what it carries' },
  { name: 'armed', unit: '0/1', what: 'motors running' },
  { name: 'on_ground', unit: '0/1', what: 'touching the ground' },
  { name: 'crashed', unit: '0/1', what: 'broken; stays 1 until the next episode' },
  { name: 'goal_x', unit: 'm', what: 'what the pilot was flying toward, world X (NaN when the task gives none)' },
  { name: 'goal_y', unit: 'm', what: 'goal, world Y' },
  { name: 'goal_z', unit: 'm', what: 'goal, world Z' },
  { name: 'a_roll', unit: '-1..1', what: 'ACTION: roll stick, right positive' },
  { name: 'a_pitch', unit: '-1..1', what: 'ACTION: pitch stick, forward (nose down) positive' },
  { name: 'a_yaw', unit: '-1..1', what: 'ACTION: yaw stick, clockwise positive' },
  { name: 'a_throttle', unit: '0..1', what: 'ACTION: throttle stick (a climb control in the Easy assist)' },
];

const FCOL = Object.fromEntries(FULL_COLUMNS.map((c, i) => [c.name, i])) as Record<string, number>;

/** Rows a second the full table can be written at: whole numbers of physics ticks. */
export const FULL_RATES = [1000, 500, 250, 200, 125, 100, 50];

export interface FullTable extends FlightTable {
  /** How far the flight flown again strayed from the stored track, at worst (m). Under REFLY_EXACT it is the same flight. */
  reflyError: number;
}

/**
 * The full-rate table of a flight, made by flying its recording again.
 * Returns null when nothing of the flight may be exported, or it cannot be
 * flown again here (an aircraft or a task this build does not know).
 *
 * What is left out is decided by the fifty-a-second table and nothing else:
 * a row is written only while the state sample it follows was kept. So strike
 * stages and the stretches a drone flew itself are absent from this table for
 * exactly the reason, and to exactly the extent, that they are absent from the
 * other.
 */
export function fullFlightTable(run: Run, def: MissionDef | null, arena: Arena, rate = 250): FullTable | null {
  if (!FULL_RATES.includes(rate)) throw new Error(`the full table can be written at ${FULL_RATES.join(', ')} rows a second, not ${rate}`);
  const h = run.header;
  if (h.inexact) return null;
  const params = runParams(h);
  if (!params || !arena.prepare(run)) return null;
  const base = flightTable(run, def, arena.world);
  if (!base) return null;
  // The kept fifty-a-second samples, by tick.
  const kept = new Map<number, number>();
  for (let r = 0; r < base.rows; r++) kept.set(Math.round(base.data[r * base.columns + COL.t!]! * TICK_RATE), r);

  const step = TICK_RATE / rate;
  const cols = FULL_COLUMNS.length;
  const data = new Float32Array(Math.ceil(h.ticks / step + 1) * cols);
  const spawns = run.events.filter((e) => e.type === 'spawn').map((e) => e.tick);
  const c = run.controls;
  const st = run.state;
  let rows = 0;
  let control = 0;
  let spawn = 0;
  let worst = 0;
  // Velocity at the row before, for the mean acceleration over a row.
  let lvx = 0;
  let lvy = 0;
  let lvz = 0;
  let fresh = true;
  const quat = new Quaternion();
  const right = new Vector3();
  const up = new Vector3();
  const fwd = new Vector3();
  const window = step / TICK_RATE;
  const DEG = 180 / Math.PI;

  const swapped = spawnTicks(run);
  refly(run, arena.world, params, (ticks, q) => {
    // At the tick a fresh drone was put down the stored sample is of the new one and this is still the old: no comparison, and no row.
    const swap = swapped.has(ticks);
    if (ticks % STATE_EVERY === 0 && !swap) {
      const i = ticks / STATE_EVERY;
      if (i < st.count) {
        const d = Math.hypot(st.pos[i * 3]! - q.pos.x, st.pos[i * 3 + 1]! - q.pos.y, st.pos[i * 3 + 2]! - q.pos.z);
        if (d > worst) worst = d;
      }
    }
    // A fresh drone was put on the pad since the last row: the change of velocity across that is not an acceleration.
    while (spawn < spawns.length && spawns[spawn]! < ticks) {
      spawn++;
      fresh = true;
    }
    if (ticks % step !== 0 || swap) return;
    const vx = q.vel.x;
    const vy = q.vel.y;
    const vz = q.vel.z;
    const wasFresh = fresh;
    const ax = (vx - lvx) / window;
    const ay = (vy - lvy) / window;
    const az = (vz - lvz) / window;
    lvx = vx;
    lvy = vy;
    lvz = vz;
    fresh = false;
    const row = kept.get(Math.floor(ticks / STATE_EVERY) * STATE_EVERY);
    if (row === undefined) return;
    while (control + 1 < c.count && c.tick[control + 1]! <= ticks) control++;

    const o = rows * cols;
    const b = row * base.columns;
    quat.copy(q.quat);
    right.set(1, 0, 0).applyQuaternion(quat);
    up.set(0, 1, 0).applyQuaternion(quat);
    fwd.set(0, 0, -1).applyQuaternion(quat);
    data[o + FCOL.t!] = ticks / TICK_RATE;
    data[o + FCOL.episode!] = base.data[b + COL.episode!]!;
    data[o + FCOL.stage!] = base.data[b + COL.stage!]!;
    data[o + FCOL.px!] = q.pos.x;
    data[o + FCOL.py!] = q.pos.y;
    data[o + FCOL.pz!] = q.pos.z;
    data[o + FCOL.qx!] = quat.x;
    data[o + FCOL.qy!] = quat.y;
    data[o + FCOL.qz!] = quat.z;
    data[o + FCOL.qw!] = quat.w;
    // The same angles the flight controller uses.
    data[o + FCOL.roll!] = Math.atan2(-right.y, up.y) * DEG;
    data[o + FCOL.pitch!] = Math.asin(Math.max(-1, Math.min(1, -fwd.y))) * DEG;
    data[o + FCOL.heading!] = Math.atan2(-fwd.x, -fwd.z) * DEG;
    data[o + FCOL.vx!] = vx;
    data[o + FCOL.vy!] = vy;
    data[o + FCOL.vz!] = vz;
    data[o + FCOL.roll_rate!] = -q.omega.z * DEG;
    data[o + FCOL.pitch_rate!] = -q.omega.x * DEG;
    data[o + FCOL.yaw_rate!] = -q.omega.y * DEG;
    // Specific force: acceleration less gravity, seen in the body's own axes.
    const sx = ax;
    const sy = ay + GRAVITY;
    const sz = az;
    data[o + FCOL.fx!] = wasFresh ? NaN : sx * right.x + sy * right.y + sz * right.z;
    data[o + FCOL.fy!] = wasFresh ? NaN : sx * up.x + sy * up.y + sz * up.z;
    data[o + FCOL.fz!] = wasFresh ? NaN : -(sx * fwd.x + sy * fwd.y + sz * fwd.z);
    for (let k = 0; k < 4; k++) {
      data[o + FCOL.w1! + k] = q.motorOmega[k]!;
      data[o + FCOL.thrust1! + k] = q.motorThrust[k]!;
      data[o + FCOL.m1! + k] = q.armed ? q.fc.motorOut[k]! : 0;
    }
    data[o + FCOL.volts!] = q.battery.voltage;
    data[o + FCOL.amps!] = q.battery.current;
    data[o + FCOL.used_mah!] = q.battery.usedMah;
    data[o + FCOL.airspeed!] = q.airspeed;
    data[o + FCOL.agl!] = q.agl;
    data[o + FCOL.mass!] = q.params.mass + q.load;
    data[o + FCOL.armed!] = q.armed ? 1 : 0;
    data[o + FCOL.on_ground!] = q.onGround ? 1 : 0;
    data[o + FCOL.crashed!] = q.crashed ? 1 : 0;
    data[o + FCOL.goal_x!] = base.data[b + COL.goal_x!]!;
    data[o + FCOL.goal_y!] = base.data[b + COL.goal_y!]!;
    data[o + FCOL.goal_z!] = base.data[b + COL.goal_z!]!;
    data[o + FCOL.a_roll!] = c.count > 0 ? c.sticks[control * 4]! : 0;
    data[o + FCOL.a_pitch!] = c.count > 0 ? c.sticks[control * 4 + 1]! : 0;
    data[o + FCOL.a_yaw!] = c.count > 0 ? c.sticks[control * 4 + 2]! : 0;
    data[o + FCOL.a_throttle!] = c.count > 0 ? c.sticks[control * 4 + 3]! : 0;
    rows++;
  });
  if (rows === 0) return null;
  return { rows, columns: cols, data: data.subarray(0, rows * cols), droppedStrike: base.droppedStrike, droppedAuto: base.droppedAuto, reflyError: worst };
}

// ------------------------------------------------------------------ files

/** A 2-D float32 array in NumPy's .npy format (version 1.0), readable with numpy.load. */
export function npy(table: { rows: number; columns: number; data: Float32Array }): Uint8Array {
  let dict = `{'descr': '<f4', 'fortran_order': False, 'shape': (${table.rows}, ${table.columns}), }`;
  // Magic (6) + version (2) + header length (2) + header, padded with spaces to a multiple of 64 and ended by a newline.
  const unpadded = 10 + dict.length + 1;
  dict += ' '.repeat((64 - (unpadded % 64)) % 64) + '\n';
  const out = new Uint8Array(10 + dict.length + table.data.byteLength);
  out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0], 0);
  new DataView(out.buffer).setUint16(8, dict.length, true);
  for (let i = 0; i < dict.length; i++) out[10 + i] = dict.charCodeAt(i);
  out.set(new Uint8Array(table.data.buffer, table.data.byteOffset, table.data.byteLength), 10 + dict.length);
  return out;
}

/** One line of the index: a flight, what became of it, and where its table is. */
export interface IndexRow {
  id: string;
  pilot: string;
  /** This pilot's nth flight of this task, counted over every flight in the export, from 1. */
  attempt: number;
  kind: string;
  task: string;
  assist: string;
  input: string;
  quad: string;
  /** The airframe: a reference aircraft's key, or the airframe a workshop build stands on. */
  airframe: string;
  /** A workshop build's parts as "slot=part;slot=part"; empty for a reference aircraft. */
  parts: string;
  /** All-up mass (kg), thrust of all four motors at full throttle and nominal voltage over weight, and the video link's delay (ms), from the recording. Empty when the recording could not be read. */
  mass_kg: number | null;
  thrust_to_weight: number | null;
  video_delay_ms: number | null;
  /** "stock" when the pilot was pinned to the stock five-inch by the lab's study link; empty otherwise. */
  study: string;
  view: string;
  browser: string;
  game: string;
  started_at: string;
  received_at: string;
  seconds: number;
  fps: number;
  ended: string;
  completed: boolean;
  score: number | null;
  stars: number | null;
  medal: string;
  task_time: number | null;
  crashes: number;
  rows: number;
  rows_dropped_strike: number;
  /** Samples left out because the drone was flying itself back on its GPS. */
  rows_dropped_autopilot: number;
  refly: ReflyVerdict;
  refly_error_m: number | null;
  /** Path of the table, relative to the index; empty when the flight was left out. */
  file: string;
  /** Rows of the full-rate table, when one was asked for and could be made; 0 otherwise. */
  rows_full: number;
  /** The full-rate table's file; empty when there is none. */
  file_full: string;
  /** Why the flight has no table, when it has none. */
  left_out: string;
}

export const INDEX_COLUMNS: (keyof IndexRow)[] = [
  'id', 'pilot', 'attempt', 'kind', 'task', 'assist', 'input', 'quad', 'airframe', 'parts', 'mass_kg', 'thrust_to_weight', 'video_delay_ms', 'study', 'view', 'browser', 'game', 'started_at', 'received_at', 'seconds', 'fps',
  'ended', 'completed', 'score', 'stars', 'medal', 'task_time', 'crashes', 'rows', 'rows_dropped_strike', 'rows_dropped_autopilot', 'refly', 'refly_error_m', 'file', 'rows_full', 'file_full', 'left_out',
];

function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6)) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function indexCsv(rows: IndexRow[]): string {
  return [INDEX_COLUMNS.join(','), ...rows.map((r) => INDEX_COLUMNS.map((k) => cell(r[k])).join(','))].join('\n') + '\n';
}

export interface ExportedFlight {
  index: IndexRow;
  /** The .npy file, or null when the flight has no table. */
  file: Uint8Array | null;
  /** The full-rate .npy file, when one was asked for and the flight could be flown again closely enough. */
  fileFull?: Uint8Array | null;
}

/**
 * Everything for one stored flight. Never throws for a bad flight: what went
 * wrong is written in `left_out`, so one broken recording does not stop an export.
 */
export async function exportFlight(
  row: StoredRun,
  attempt: number,
  src: Source,
  fetchImpl: Fetch,
  arena: Arena,
  thisBuild: string,
  withRefly: boolean,
  /** Also make the full-rate table, at this many rows a second (see FULL_RATES). 0: do not. */
  fullRate = 0,
  /** Called with the recording of every flight that has a table: for whoever writes more from it (the learning tables). */
  more?: (run: Run, def: MissionDef | null, index: IndexRow) => void,
): Promise<ExportedFlight> {
  const index: IndexRow = {
    id: row.id,
    pilot: row.username,
    attempt,
    kind: row.kind,
    task: row.task ?? '',
    assist: row.assist ?? '',
    input: row.input,
    quad: row.quad,
    airframe: row.quad.split('-')[0]!,
    parts: '',
    mass_kg: null,
    thrust_to_weight: null,
    video_delay_ms: null,
    study: '',
    view: row.view,
    browser: row.browser,
    game: row.game,
    started_at: row.started_at,
    received_at: row.created_at,
    seconds: row.ticks / TICK_RATE,
    fps: row.fps,
    ended: row.ended,
    completed: row.completed,
    score: row.score,
    stars: row.stars,
    medal: row.medal ?? '',
    task_time: row.task_time,
    crashes: row.crashes,
    rows: 0,
    rows_dropped_strike: 0,
    rows_dropped_autopilot: 0,
    refly: 'skipped',
    refly_error_m: null,
    file: '',
    rows_full: 0,
    file_full: '',
    left_out: '',
  };
  let run: Run;
  try {
    run = await fetchRecording(src, fetchImpl, row.file);
  } catch (e) {
    index.left_out = e instanceof Error ? e.message : 'the recording could not be read';
    return { index, file: null };
  }
  if (run.header.id !== row.id) {
    index.left_out = 'the recording is of another flight than its row says';
    return { index, file: null };
  }
  // What was flown, from the recording itself.
  const flown = runParams(run.header);
  const build = run.header.build;
  index.study = run.header.study ?? '';
  if (build) {
    index.airframe = build.airframe;
    index.parts = Object.entries(build.parts).map(([slot, part]) => `${slot}=${part}`).join(';');
    index.video_delay_ms = build.link.delayMs;
  }
  if (flown) {
    index.mass_kg = flown.mass;
    index.thrust_to_weight = (flown.motors.length * flown.maxThrust) / (flown.mass * GRAVITY);
  }
  const known = run.header.kind === 'operation' ? arena.mission(run.header.task) : null;
  // A pilot may have launched from another of the operation's pads: "home" is then that pad.
  const def = known && run.header.plan ? { ...known, launch: run.header.plan.launch } : known;
  if (run.header.kind === 'operation' && !def) {
    // Without the operation's definition its strike stages cannot be told apart, so none of it is exported.
    index.left_out = `this build has no operation called ${run.header.task}`;
    return { index, file: null };
  }
  if (withRefly) {
    const check = checkRefly(run, arena, thisBuild);
    index.refly = check.verdict;
    index.refly_error_m = check.error;
  }
  const table = flightTable(run, def, arena.world);
  if (!table) {
    index.left_out = def && def.stages.every((s) => s.type === 'strike') ? 'strike operation: not exported' : 'nothing left after the strike stages were taken out';
    index.rows_dropped_strike = run.state.count;
    return { index, file: null };
  }
  index.rows = table.rows;
  index.rows_dropped_strike = table.droppedStrike;
  index.rows_dropped_autopilot = table.droppedAuto;
  index.file = `flights/${row.id}.npy`;
  let fileFull: Uint8Array | null = null;
  if (fullRate > 0) {
    // Only a flight that flies again as it was flown: otherwise the recomputed quantities are of some other flight.
    const full = fullFlightTable(run, def, arena, fullRate);
    if (full && full.reflyError <= REFLY_CLOSE) {
      index.rows_full = full.rows;
      index.file_full = `flights_full/${row.id}.npy`;
      fileFull = npy(full);
    }
  }
  more?.(run, def, index);
  return { index, file: npy(table), fileFull };
}

/** Number each pilot's flights of each task in the order they were flown. */
export function attempts(rows: StoredRun[]): Map<string, number> {
  const order = rows.slice().sort((a, b) => (a.started_at < b.started_at ? -1 : a.started_at > b.started_at ? 1 : a.id < b.id ? -1 : 1));
  const count = new Map<string, number>();
  const out = new Map<string, number>();
  for (const r of order) {
    const key = `${r.username}\n${r.kind}\n${r.task ?? ''}`;
    const n = (count.get(key) ?? 0) + 1;
    count.set(key, n);
    out.set(r.id, n);
  }
  return out;
}

/** The data sheet that goes with an export: what is in it, how to read it, what was left out. */
export function dataSheet(rows: IndexRow[], thisBuild: string, when: string, filter: Filter, fullRate = 0, learnRate = 0): string {
  const kept = rows.filter((r) => r.file);
  const left = rows.filter((r) => !r.file);
  const tally = (list: IndexRow[], key: (r: IndexRow) => string): string =>
    [...list.reduce((m, r) => m.set(key(r), (m.get(key(r)) ?? 0) + 1), new Map<string, number>())]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([k, n]) => `| ${k || '(none)'} | ${n} |`)
      .join('\n');
  const seconds = kept.reduce((s, r) => s + r.rows / (TICK_RATE / STATE_EVERY), 0);
  const filters = Object.entries(filter).filter(([, v]) => v !== undefined && v !== false);
  return `# Sticktime FPV flight dataset

Exported ${when} by build ${thisBuild}.${filters.length ? ` Filter: ${filters.map(([k, v]) => `${k} = ${String(v)}`).join(', ')}.` : ''}

Flights of human pilots in the Sticktime FPV simulator, recorded with their agreement under a pilot name.
${kept.length} flights have a table here (${(seconds / 3600).toFixed(2)} hours, ${kept.reduce((s, r) => s + r.rows, 0)} rows) by ${new Set(kept.map((r) => r.pilot)).size} pilots; ${left.length} flights are listed in the index without one.

## Files

- \`index.csv\`: one line per flight in the database that passed the filter, with or without a table.
- \`flights/<id>.npy\`: the table of one flight, a float32 array of shape (rows, ${COLUMNS.length}). \`numpy.load\` reads it.
- \`columns.json\`: the columns, in order, with units.

## A flight's table

One row every ${1000 / (TICK_RATE / STATE_EVERY)} ms (${TICK_RATE / STATE_EVERY} a second). State, then goal, then action.

| # | Column | Unit | What |
| --- | --- | --- | --- |
${COLUMNS.map((c, i) => `| ${i} | \`${c.name}\` | ${c.unit} | ${c.what} |`).join('\n')}

Things to know before training on it:

- **The action is the stick, not the motors.** What the sticks mean depends on the flight assist (column \`assist\` of the index): in \`easy\` the drone levels itself and holds its height, and the throttle stick is a climb control; in \`angle\` it levels itself and the throttle is power; in \`limit\` and \`acro\` the sticks command rotation rates. Do not mix assists in one model without telling it which is which.
- **The action in a row is the one in force at that instant.** The sticks were read once per rendered frame (column \`fps\` of the index), so at 30 frames a second the action changes at most every 33 ms.
- **Split on \`episode\`.** A new episode is a fresh drone on the pad after the last one was lost; the rows either side are not consecutive flight.
- **Rows are missing where a strike stage was flown** (\`rows_dropped_strike\` in the index). Time jumps there; split on gaps in \`t\` as well.
- **Rows are missing where the drone flew itself** (\`rows_dropped_autopilot\`): a drone with a GPS that loses its picture to a jammer returns on its own, and those sticks are not a person's.
- **The goal** is where the task was sending the pilot: the next marker, the next landing circle, the pad when returning, the nearest thing still to be marked. It is NaN in lessons, in free flight, and for things that move.
- Frames: world +X east, +Y up, +Z south. Heading 0 faces -Z. The quaternion turns body axes (+X right, +Y up, -Z forward) into world axes.

${learnRate > 0 ? `## The learning tables

This export was made with \`--learn\`: the folder \`learn/\` holds the same flights for someone training a
control policy, at ${learnRate} rows a second. World east-north-up and body forward-left-up, the command as
collective thrust and body rates, the aircraft as numbers another simulator can be set up with, and each
task's geometry. \`learn/README.md\` describes it; \`python/README.md\` in the game's repository says how to
fly these flights in MuJoCo. The same rows are left out there as here.
` : ''}
## The full-rate tables

Asked for with \`--full\`, \`flights_full/<id>.npy\` holds the same flight at ${fullRate > 0 ? fullRate : 250} rows a second with every quantity of the flight model: rotor speeds, thrust of each rotor, motor commands, specific force in body axes, angles, current. \`columns_full.json\` lists the columns.

These are **recomputed, not measured**. A recording holds the pilot's controls and everything else that goes into the simulation, and the simulation is deterministic, so flying the recording again gives back what happened, tick for tick. A flight has a full table only if flown again it stayed within ${REFLY_CLOSE} m of its stored track (column \`refly\`: \`exact\` means it is the same flight to ${REFLY_EXACT * 1000} mm). The same rows are left out as in the table above, for the same reasons.

## What this data is, and is not

- **It is simulator data.** Every number comes from a model of a quadcopter, not from an aircraft. "Exact" means the simulation repeats itself, not that it matches anything real.
- **The aircraft is an estimate.** Its mass, inertia, thrust and drag are typical values for its class and were never fitted to a real aircraft. A model trained on this learns this simulator's aircraft.
- **There is no sensor noise, bias or delay** in the rates and specific force here, and there are no camera images. The pilot flew by a rendered picture that is not stored; it could be rendered again from a recording.
- **The action is a stick position.** What it asks of the aircraft depends on the assist (column \`assist\`): in \`easy\` it is a climb rate, a tilt and a turn rate through a height-holding autopilot that exists only in this game. On a keyboard (column \`input\`) a stick is close to on or off.
- **The pilots are mostly learners.** That is the point of the study of how people learn; it is not a set of expert demonstrations.

What it supports: learning curves and the study of how people learn; imitation and offline reinforcement learning inside this simulator; human flights to compare a trained controller against. For a real aircraft it is a starting point at most: the simulator would first have to be fitted to that aircraft, and the action mapped to what its flight controller accepts.

## The index

\`attempt\` numbers each pilot's flights of each task in the order they were flown, over every flight in this export, abandoned and failed ones included: that is the axis of a learning curve. \`ended\` is \`completed\`, \`failed\`, \`abandoned\` (left or restarted) or \`free\` (free flight).

\`refly\` is a check, not a filter: the flight was flown again from its recorded controls and compared with its recorded positions. \`exact\`: the same to within ${REFLY_EXACT * 1000} mm. \`close\`: within ${REFLY_CLOSE} m. \`diverged\`: further. \`skipped\`: not flown (recorded as inexact, or the check was switched off). Flights from browsers other than Chrome and Edge, and from other builds of the game, are expected not to be exact; their tables are what was recorded and are as good as any.

## The aircraft

Pilots can fly builds they put together in the game's workshop, so **the dynamics differ between flights**. \`quad\` names exactly what was flown: a reference aircraft (\`freestyle5\`, \`whoop\`) or a build's code (\`freestyle5-3fa91c\`: the same code is the same parts). \`airframe\` is the airframe underneath, \`parts\` the parts, and \`mass_kg\` and \`thrust_to_weight\` (all motors at full throttle and nominal voltage, no sag) are a first idea of how it flew. The full flight model of a build is in its recording's header. Lessons of the flight school are always flown on a reference aircraft. \`video_delay_ms\` is how late the pilot's picture was on a build (15 on the analog link every reference aircraft has): it changes what the pilot could react to, not what the aircraft did. Split or condition on the aircraft before comparing pilots. \`study\` is \`stock\` for a pilot who was given the study link (\`?study=stock\`): their operations and free flights are all on the stock five-inch, and they had no workshop.

## What is not here

Stages in which the task was to fly into a target ("strike") are never exported, and operations made only of such stages have no table. This is by design of the project; see \`specs/telemetry-plan.md\`.

## Counts

Flights with a table, by kind and task:

| Task | Flights |
| --- | --- |
${tally(kept, (r) => `${r.kind} ${r.task}`.trim())}

By assist:

| Assist | Flights |
| --- | --- |
${tally(kept, (r) => r.assist)}

By control:

| Control | Flights |
| --- | --- |
${tally(kept, (r) => r.input)}

By build of the game:

| Build | Flights |
| --- | --- |
${tally(kept, (r) => r.game)}

Re-fly check:

| Verdict | Flights |
| --- | --- |
${tally(kept, (r) => r.refly)}
${left.length ? `\nFlights without a table, by reason:\n\n| Reason | Flights |\n| --- | --- |\n${tally(left, (r) => r.left_out)}\n` : ''}`;
}
