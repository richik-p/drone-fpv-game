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

import { GRAVITY } from '../sim/params';
import { missionColliders } from '../game/mission';
import { buildMissions } from '../game/missions';
import { TARGET_SHAPE, type MissionDef } from '../game/missionTypes';
import { addSceneryColliders, buildScenery, type Scenery } from '../sim/map';
import { World } from '../sim/world';
import { addLayoutColliders, lessonById, Session } from '../training';
import { refly, runParams } from './refly';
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
  refly(run, arena.world, params, (ticks, q) => {
    if (ticks % STATE_EVERY !== 0) return;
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
  /** Why the flight has no table, when it has none. */
  left_out: string;
}

export const INDEX_COLUMNS: (keyof IndexRow)[] = [
  'id', 'pilot', 'attempt', 'kind', 'task', 'assist', 'input', 'quad', 'airframe', 'parts', 'mass_kg', 'thrust_to_weight', 'video_delay_ms', 'study', 'view', 'browser', 'game', 'started_at', 'received_at', 'seconds', 'fps',
  'ended', 'completed', 'score', 'stars', 'medal', 'task_time', 'crashes', 'rows', 'rows_dropped_strike', 'rows_dropped_autopilot', 'refly', 'refly_error_m', 'file', 'left_out',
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
}

/**
 * Everything for one stored flight. Never throws for a bad flight: what went
 * wrong is written in `left_out`, so one broken recording does not stop an export.
 */
export async function exportFlight(row: StoredRun, attempt: number, src: Source, fetchImpl: Fetch, arena: Arena, thisBuild: string, withRefly: boolean): Promise<ExportedFlight> {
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
  const def = run.header.kind === 'operation' ? arena.mission(run.header.task) : null;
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
  return { index, file: npy(table) };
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
export function dataSheet(rows: IndexRow[], thisBuild: string, when: string, filter: Filter): string {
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
