/**
 * The export made for learning.
 *
 * The other tables are in this game's own terms: its axes, its stick, its
 * files. Somebody training a control policy wants three things the game does
 * not hand over by itself:
 *
 *  - the flight in the axes robotics code uses (world east-north-up, body
 *    forward-left-up), with the command as a learned policy would give it:
 *    collective thrust per unit of mass, and a turn rate about each body axis;
 *  - the aircraft as numbers another simulator can be set up with;
 *  - the task as geometry: where the markers and pads were, and what is solid.
 *
 * Like the full-rate table, the learning table is recomputed by flying the
 * recording again, so it is exact for this simulation and says nothing about a
 * real aircraft. What is left out of it is decided by the fifty-a-second table
 * and nothing else: strike stages, and the stretches a drone flew itself, are
 * absent here for the same reason and to the same extent.
 */

import { Matrix4, Quaternion, Vector3 } from 'three';
import type { MissionDef } from '../game/missionTypes';
import { TARGET_SHAPE } from '../game/missionTypes';
import { DEFAULT_CONTROLLER_CONFIG, FlightController, type ControllerConfig } from '../sim/controller';
import { AIR_DENSITY, GRAVITY, MOTOR_EFFICIENCY, type QuadParams } from '../sim/params';
import { GE_CAP, GE_GAIN, ROTOR_HEIGHT } from '../sim/quad';
import { applyRates, DEFAULT_RATES } from '../sim/rates';
import { launchPoints } from '../game/plan';
import { lessonById, Session } from '../training';
import { COLUMNS, FULL_RATES, flightTable, type Arena } from './dataset';
import { refly, runParams, spawnTicks } from './refly';
import { STATE_EVERY, TICK_RATE, type Run } from './run';

// ------------------------------------------------------------------ axes

/**
 * The game's world is X east, Y up, Z south; its body is X right, Y up, Z
 * back. Robotics code mostly has the world as x east, y north, z up (ENU) and
 * the body as x forward, y left, z up (FLU). Both changes are plain rotations,
 * so nothing is mirrored and angular velocities go across like any vector.
 */
export function worldToEnu(x: number, y: number, z: number): [number, number, number] {
  return [x, -z, y];
}

export function bodyToFlu(x: number, y: number, z: number): [number, number, number] {
  return [-z, -x, y];
}

export function enuToWorld(x: number, y: number, z: number): [number, number, number] {
  return [x, z, -y];
}

export function fluToBody(x: number, y: number, z: number): [number, number, number] {
  return [-y, z, -x];
}

// Row-major: the rows are the new axes written in the old ones.
const Q_WORLD = new Quaternion().setFromRotationMatrix(new Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1));
const Q_BODY = new Quaternion().setFromRotationMatrix(new Matrix4().set(0, 0, -1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1));
const Q_WORLD_INV = Q_WORLD.clone().invert();
const Q_BODY_INV = Q_BODY.clone().invert();

/** The game's attitude (its body to its world) as the attitude of the FLU body in the ENU world. */
export function quatToRobotics(q: Quaternion, out = new Quaternion()): Quaternion {
  return out.copy(Q_WORLD).multiply(q).multiply(Q_BODY_INV);
}

/** And back. */
export function quatFromRobotics(q: Quaternion, out = new Quaternion()): Quaternion {
  return out.copy(Q_WORLD_INV).multiply(q).multiply(Q_BODY);
}

/** A heading of the game (0 faces -Z, turning left positive) as a yaw about ENU z from the x axis (rad). */
export function headingToYaw(heading: number): number {
  return heading + Math.PI / 2;
}

// ------------------------------------------------------------------ the command, in physical units

/**
 * The thrust the four rotors settle at for a mixer throttle of `thr`, in still
 * air at the nominal voltage, per unit of `mass` (m/s^2). This is what
 * "collective thrust" means in these tables. The motors answer to a command,
 * not to a thrust, so on this aircraft, as on a real one, the thrust actually
 * made also depends on the battery and on the airspeed.
 */
export function collectiveThrust(p: QuadParams, thr: number, mass: number): number {
  const u = p.idle + (1 - p.idle) * Math.max(0, Math.min(1, thr));
  return (p.motors.length * p.maxThrust * u * u) / mass;
}

/** The mixer throttle that asks for a collective thrust of `c` (m/s^2). The inverse of `collectiveThrust`. */
export function throttleFor(p: QuadParams, c: number, mass: number): number {
  const u = Math.sqrt(Math.max(0, (c * mass) / (p.motors.length * p.maxThrust)));
  return Math.max(0, Math.min(1, (u - p.idle) / (1 - p.idle)));
}

// ------------------------------------------------------------------ the aircraft, as numbers

export const CARD_FORMAT = 1;

/**
 * Everything the flight model knows about an aircraft, in FLU axes and SI
 * units, so that it can be built in another simulator. `python/sticktime`
 * reads this file and nothing else of the game.
 */
export function aircraftCard(code: string, p: QuadParams, controller: Partial<ControllerConfig> = {}): Record<string, unknown> {
  const fc = new FlightController(p, controller);
  const t = fc.tuning();
  const rates = { ...DEFAULT_CONTROLLER_CONFIG, ...controller }.rates ?? DEFAULT_RATES;
  const DEG = Math.PI / 180;
  const total = p.motors.length * p.maxThrust;
  const hoverU = Math.sqrt((p.mass * GRAVITY) / total);
  return {
    format: CARD_FORMAT,
    code,
    name: p.name,
    note: 'Simulated aircraft: every number is an estimate for its class, not a measurement. Axes: body x forward, y left, z up; SI units.',
    mass: p.mass,
    // About body x (roll), y (pitch), z (yaw).
    inertia: [p.inertia.z, p.inertia.x, p.inertia.y],
    rotors: p.motors.map((m) => ({ pos: bodyToFlu(m.x, 0, m.z), spin: m.spin })),
    spin_note: 'spin +1: the propeller turns counter-clockwise seen from above; its reaction on the body is about -z.',
    prop_diameter: p.propDiameter,
    max_thrust: p.maxThrust,
    max_omega: p.maxOmega,
    nominal_voltage: p.nominalVoltage,
    torque_ratio: p.torqueRatio,
    rotor_inertia: p.rotorInertia,
    motor_tau_up: p.motorTauUp,
    motor_tau_down: p.motorTauDown,
    idle: p.idle,
    zero_thrust_advance: p.zeroThrustAdvance,
    // Along body x, y, z.
    drag_area: [p.dragArea.z, p.dragArea.x, p.dragArea.y],
    rotor_drag: p.rotorDrag,
    angular_drag: p.angularDrag,
    contact_points: p.contactPoints.map((c) => bodyToFlu(c.x, c.y, c.z)),
    max_motor_current: p.maxMotorCurrent,
    idle_current: p.idleCurrent,
    motor_efficiency: p.motorEfficiency ?? MOTOR_EFFICIENCY,
    battery: { cells: p.battery.cells, capacity_mah: p.battery.capacityMah, resistance: p.battery.resistance },
    constants: { gravity: GRAVITY, air_density: AIR_DENSITY, ground_effect_gain: GE_GAIN, ground_effect_cap: GE_CAP, rotor_height: ROTOR_HEIGHT },
    controller: {
      note: 'Rate loop about body x, y, z. Output of each axis is added to the motors through `mix`, then the throttle; a motor command c becomes idle + (1 - idle) c, a fraction of the top rotor speed at the present voltage.',
      // The game keeps yaw clockwise-positive; about z up that is the other sign, which only turns the mix around.
      gains: [t.gains[0], t.gains[1], t.gains[2]],
      mix: { x: t.mix.roll, y: t.mix.pitch, z: t.mix.yaw.map((v) => -v) },
      airmode_start: t.airmodeStart,
      d_hz: t.dHz,
      relax_hz: t.relaxHz,
      ff_hz: t.ffHz,
      relax_threshold: t.relaxThresholdDeg * DEG,
      i_limit_share: t.iLimitShare,
      pt3: t.pt3,
      smoothing_rule: 'cutoff (Hz) = 0.375 x the rate commands arrive at, kept between 30 and 120; three first-order stages, each at cutoff x pt3',
    },
    limits: {
      // What full stick asks for on the default rates (rad/s), and the most the rotors can give at rest (m/s^2).
      rate: [applyRates(1, rates.roll, rates.type) * DEG, applyRates(1, rates.pitch, rates.type) * DEG, applyRates(1, rates.yaw, rates.type) * DEG],
      collective: total / p.mass,
    },
    derived: { thrust_to_weight: total / (p.mass * GRAVITY), hover_motor_command: hoverU, hover_throttle: (hoverU - p.idle) / (1 - p.idle) },
  };
}

// ------------------------------------------------------------------ the learning table

/** The columns of a learning table, in order. All 32-bit floats. World axes are ENU, body axes FLU. */
export const LEARN_COLUMNS: { name: string; unit: string; what: string }[] = [
  { name: 't', unit: 's', what: 'time since the start of the flight' },
  { name: 'episode', unit: '', what: 'counts up each time a fresh drone is put on the pad; rows of different episodes are not consecutive flight' },
  { name: 'stage', unit: '', what: 'index of the stage of the operation being flown (0 in lessons and free flight)' },
  { name: 'px', unit: 'm', what: 'position, east' },
  { name: 'py', unit: 'm', what: 'position, north' },
  { name: 'pz', unit: 'm', what: 'position, up' },
  { name: 'qw', unit: '', what: 'attitude quaternion w (body to world), scalar first' },
  { name: 'qx', unit: '', what: 'attitude quaternion x' },
  { name: 'qy', unit: '', what: 'attitude quaternion y' },
  { name: 'qz', unit: '', what: 'attitude quaternion z' },
  { name: 'vx', unit: 'm/s', what: 'velocity, east' },
  { name: 'vy', unit: 'm/s', what: 'velocity, north' },
  { name: 'vz', unit: 'm/s', what: 'velocity, up' },
  { name: 'wx', unit: 'rad/s', what: 'turn rate about body x (forward): roll, right side down positive' },
  { name: 'wy', unit: 'rad/s', what: 'turn rate about body y (left): pitch, nose down positive' },
  { name: 'wz', unit: 'rad/s', what: 'turn rate about body z (up): yaw, counter-clockwise seen from above positive' },
  { name: 'goal_x', unit: 'm', what: 'what the pilot was flying toward, east (NaN when the task gives none)' },
  { name: 'goal_y', unit: 'm', what: 'goal, north' },
  { name: 'goal_z', unit: 'm', what: 'goal, up' },
  { name: 'goal_bx', unit: 'm', what: 'the goal as seen from the drone: ahead (NaN when the task gives none)' },
  { name: 'goal_by', unit: 'm', what: 'the goal as seen from the drone: to the left' },
  { name: 'goal_bz', unit: 'm', what: 'the goal as seen from the drone: above' },
  { name: 'agl', unit: 'm', what: 'height above the ground or the water below' },
  { name: 'mass', unit: 'kg', what: 'mass of the aircraft with what it carries' },
  { name: 'rotor1', unit: 'rad/s', what: 'rotor 1 speed (the order of `rotors` in the aircraft file)' },
  { name: 'rotor2', unit: 'rad/s', what: 'rotor 2 speed' },
  { name: 'rotor3', unit: 'rad/s', what: 'rotor 3 speed' },
  { name: 'rotor4', unit: 'rad/s', what: 'rotor 4 speed' },
  { name: 'volts', unit: 'V', what: 'battery voltage under load' },
  { name: 'used_mah', unit: 'mAh', what: 'charge used' },
  { name: 'wind_x', unit: 'm/s', what: 'wind at the drone, east' },
  { name: 'wind_y', unit: 'm/s', what: 'wind at the drone, north' },
  { name: 'wind_z', unit: 'm/s', what: 'wind at the drone, up' },
  { name: 'free_air', unit: '0/1', what: '1 while nothing but air touches the drone: not on the ground, against anything, in leaves or in water' },
  { name: 'armed', unit: '0/1', what: 'motors running' },
  { name: 'on_ground', unit: '0/1', what: 'touching the ground' },
  { name: 'crashed', unit: '0/1', what: 'broken; stays 1 until the next episode' },
  { name: 'act_thrust', unit: 'm/s^2', what: 'COMMAND: collective thrust per unit of mass asked for in the tick that ended at this row, before the flight controller smooths it (see the README for what "thrust" means here)' },
  { name: 'act_wx', unit: 'rad/s', what: 'COMMAND: roll rate asked of the inner loop, before smoothing. From the stick in rate mode; from the levelling in the assists' },
  { name: 'act_wy', unit: 'rad/s', what: 'COMMAND: pitch rate asked for' },
  { name: 'act_wz', unit: 'rad/s', what: 'COMMAND: yaw rate asked for' },
  { name: 'sp_thrust', unit: 'm/s^2', what: 'the same thrust after the flight controller\'s smoothing: what went to the mixer' },
  { name: 'sp_wx', unit: 'rad/s', what: 'roll rate the inner loop was tracking (after smoothing)' },
  { name: 'sp_wy', unit: 'rad/s', what: 'pitch rate the inner loop was tracking' },
  { name: 'sp_wz', unit: 'rad/s', what: 'yaw rate the inner loop was tracking' },
  { name: 'thr_req', unit: '0..1', what: 'mixer throttle asked for, before smoothing (act_thrust is this, in physical units)' },
  { name: 'thr', unit: '0..1', what: 'mixer throttle after smoothing' },
  { name: 'm1', unit: '0..1', what: 'motor 1 command from the flight controller' },
  { name: 'm2', unit: '0..1', what: 'motor 2 command' },
  { name: 'm3', unit: '0..1', what: 'motor 3 command' },
  { name: 'm4', unit: '0..1', what: 'motor 4 command' },
  { name: 'a_roll', unit: '-1..1', what: 'the pilot\'s roll stick, right positive' },
  { name: 'a_pitch', unit: '-1..1', what: 'pitch stick, forward (nose down) positive' },
  { name: 'a_yaw', unit: '-1..1', what: 'yaw stick, clockwise positive' },
  { name: 'a_throttle', unit: '0..1', what: 'throttle stick (a climb control in the Easy assist)' },
];

const LCOL = Object.fromEntries(LEARN_COLUMNS.map((c, i) => [c.name, i])) as Record<string, number>;
const BCOL = Object.fromEntries(COLUMNS.map((c, i) => [c.name, i])) as Record<string, number>;

/** Rows a second a learning table can be written at. */
export const LEARN_RATES = FULL_RATES;

export interface LearnTable {
  rows: number;
  columns: number;
  data: Float32Array;
  /** How far the flight flown again strayed from the stored track, at worst (m). */
  reflyError: number;
}

/**
 * The learning table of a flight, made by flying its recording again. Null
 * when nothing of the flight may be exported, or it cannot be flown again here.
 */
export function learnTable(run: Run, def: MissionDef | null, arena: Arena, rate = 100): LearnTable | null {
  if (!LEARN_RATES.includes(rate)) throw new Error(`a learning table can be written at ${LEARN_RATES.join(', ')} rows a second, not ${rate}`);
  const h = run.header;
  if (h.inexact) return null;
  const params = runParams(h);
  if (!params || !arena.prepare(run)) return null;
  const base = flightTable(run, def, arena.world);
  if (!base) return null;
  const kept = new Map<number, number>();
  for (let r = 0; r < base.rows; r++) kept.set(Math.round(base.data[r * base.columns + BCOL.t!]! * TICK_RATE), r);

  const step = TICK_RATE / rate;
  const cols = LEARN_COLUMNS.length;
  const data = new Float32Array(Math.ceil(h.ticks / step + 1) * cols);
  const c = run.controls;
  const st = run.state;
  const DEG = Math.PI / 180;
  const quat = new Quaternion();
  const inv = new Quaternion();
  const rel = new Vector3();
  const wind = new Vector3();
  const world = arena.world;
  let rows = 0;
  let control = 0;
  let worst = 0;

  const swapped = spawnTicks(run);
  refly(run, world, params, (ticks, q) => {
    // At the tick a fresh drone was put down the stored sample is of the new one and this is still the old: no comparison, and no row.
    const swap = swapped.has(ticks);
    if (ticks % STATE_EVERY === 0 && !swap) {
      const i = ticks / STATE_EVERY;
      if (i < st.count) {
        const d = Math.hypot(st.pos[i * 3]! - q.pos.x, st.pos[i * 3 + 1]! - q.pos.y, st.pos[i * 3 + 2]! - q.pos.z);
        if (d > worst) worst = d;
      }
    }
    if (ticks % step !== 0 || swap) return;
    const row = kept.get(Math.floor(ticks / STATE_EVERY) * STATE_EVERY);
    if (row === undefined) return;
    while (control + 1 < c.count && c.tick[control + 1]! <= ticks) control++;

    const o = rows * cols;
    const b = row * base.columns;
    const mass = q.params.mass + q.load;
    data[o + LCOL.t!] = ticks / TICK_RATE;
    data[o + LCOL.episode!] = base.data[b + BCOL.episode!]!;
    data[o + LCOL.stage!] = base.data[b + BCOL.stage!]!;
    const [px, py, pz] = worldToEnu(q.pos.x, q.pos.y, q.pos.z);
    data[o + LCOL.px!] = px;
    data[o + LCOL.py!] = py;
    data[o + LCOL.pz!] = pz;
    quatToRobotics(q.quat, quat);
    data[o + LCOL.qw!] = quat.w;
    data[o + LCOL.qx!] = quat.x;
    data[o + LCOL.qy!] = quat.y;
    data[o + LCOL.qz!] = quat.z;
    const [vx, vy, vz] = worldToEnu(q.vel.x, q.vel.y, q.vel.z);
    data[o + LCOL.vx!] = vx;
    data[o + LCOL.vy!] = vy;
    data[o + LCOL.vz!] = vz;
    const [wx, wy, wz] = bodyToFlu(q.omega.x, q.omega.y, q.omega.z);
    data[o + LCOL.wx!] = wx;
    data[o + LCOL.wy!] = wy;
    data[o + LCOL.wz!] = wz;

    // The goal, and the goal as the drone sees it.
    const gx = base.data[b + BCOL.goal_x!]!;
    const gy = base.data[b + BCOL.goal_y!]!;
    const gz = base.data[b + BCOL.goal_z!]!;
    if (Number.isNaN(gx)) {
      for (const k of ['goal_x', 'goal_y', 'goal_z', 'goal_bx', 'goal_by', 'goal_bz']) data[o + LCOL[k]!] = NaN;
    } else {
      const [ex, ey, ez] = worldToEnu(gx, gy, gz);
      data[o + LCOL.goal_x!] = ex;
      data[o + LCOL.goal_y!] = ey;
      data[o + LCOL.goal_z!] = ez;
      inv.copy(q.quat).invert();
      rel.set(gx - q.pos.x, gy - q.pos.y, gz - q.pos.z).applyQuaternion(inv);
      const [bx, by, bz] = bodyToFlu(rel.x, rel.y, rel.z);
      data[o + LCOL.goal_bx!] = bx;
      data[o + LCOL.goal_by!] = by;
      data[o + LCOL.goal_bz!] = bz;
    }
    data[o + LCOL.agl!] = q.agl;
    data[o + LCOL.mass!] = mass;
    for (let k = 0; k < 4; k++) {
      data[o + LCOL.rotor1! + k] = q.motorOmega[k]!;
      data[o + LCOL.m1! + k] = q.armed ? q.fc.motorOut[k]! : 0;
    }
    data[o + LCOL.volts!] = q.battery.voltage;
    data[o + LCOL.used_mah!] = q.battery.usedMah;
    // The wind where the drone now is: what the tick that follows this row flies in.
    world.wind(q.pos.x, q.pos.y, q.pos.z, q.time, wind);
    const [ux, uy, uz] = worldToEnu(wind.x, wind.y, wind.z);
    data[o + LCOL.wind_x!] = ux;
    data[o + LCOL.wind_y!] = uy;
    data[o + LCOL.wind_z!] = uz;
    data[o + LCOL.free_air!] = !q.onGround && !q.touchingObstacle && q.foliage === 0 && q.submerged === 0 ? 1 : 0;
    data[o + LCOL.armed!] = q.armed ? 1 : 0;
    data[o + LCOL.on_ground!] = q.onGround ? 1 : 0;
    data[o + LCOL.crashed!] = q.crashed ? 1 : 0;

    // The command. Pilot axes are roll right, pitch nose down, yaw clockwise: about x, y and -z.
    const fc = q.fc;
    const on = q.armed ? 1 : 0;
    data[o + LCOL.act_thrust!] = on * collectiveThrust(q.params, fc.throttleRequest, mass);
    data[o + LCOL.act_wx!] = on * fc.request.roll * DEG;
    data[o + LCOL.act_wy!] = on * fc.request.pitch * DEG;
    data[o + LCOL.act_wz!] = on * -fc.request.yaw * DEG;
    data[o + LCOL.sp_thrust!] = on * collectiveThrust(q.params, fc.throttleOut, mass);
    data[o + LCOL.sp_wx!] = on * fc.setpoint.roll * DEG;
    data[o + LCOL.sp_wy!] = on * fc.setpoint.pitch * DEG;
    data[o + LCOL.sp_wz!] = on * -fc.setpoint.yaw * DEG;
    data[o + LCOL.thr_req!] = on * fc.throttleRequest;
    data[o + LCOL.thr!] = on * fc.throttleOut;
    data[o + LCOL.a_roll!] = c.count > 0 ? c.sticks[control * 4]! : 0;
    data[o + LCOL.a_pitch!] = c.count > 0 ? c.sticks[control * 4 + 1]! : 0;
    data[o + LCOL.a_yaw!] = c.count > 0 ? c.sticks[control * 4 + 2]! : 0;
    data[o + LCOL.a_throttle!] = c.count > 0 ? c.sticks[control * 4 + 3]! : 0;
    rows++;
  });
  if (rows === 0) return null;
  return { rows, columns: cols, data: data.subarray(0, rows * cols), reflyError: worst };
}

// ------------------------------------------------------------------ episodes

export interface Episode {
  episode: number;
  /** First row and one past the last. */
  from: number;
  to: number;
  seconds: number;
  /** How it ended: broken, down and stopped, or simply cut off (the task ended, the drone was lost, the pilot left). */
  end: 'crashed' | 'landed' | 'cut';
}

/** The stretches of unbroken flight in a learning table. A gap in time (rows left out) ends one as surely as a fresh drone does. */
export function episodes(table: LearnTable, rate: number): Episode[] {
  const out: Episode[] = [];
  const { data, columns: cols } = table;
  const dt = 1 / rate;
  let from = 0;
  const close = (to: number): void => {
    if (to <= from) return;
    const last = (to - 1) * cols;
    const crashed = data[last + LCOL.crashed!] === 1;
    const landed = data[last + LCOL.on_ground!] === 1 && data[last + LCOL.armed!] === 0;
    out.push({ episode: out.length, from, to, seconds: (to - from) * dt, end: crashed ? 'crashed' : landed ? 'landed' : 'cut' });
    from = to;
  };
  for (let r = 1; r < table.rows; r++) {
    const a = (r - 1) * cols;
    const b = r * cols;
    const gap = data[b + LCOL.t!]! - data[a + LCOL.t!]! > dt * 1.5;
    if (gap || data[b + LCOL.episode!] !== data[a + LCOL.episode!]) close(r);
  }
  close(table.rows);
  return out;
}

// ------------------------------------------------------------------ the task, as geometry

export const TASK_FORMAT = 1;
/** How far beyond the task's own points the ground and the solid things are written out (m), and the size of a ground cell (m). */
const TASK_MARGIN = 90;
const TASK_CELL = 2;

export interface TaskFile {
  json: Record<string, unknown>;
  /** Ground heights, rows from south to north, each from west to east. */
  terrain: { rows: number; columns: number; data: Float32Array };
}

/** File name for a task: the kind and its id. Free flight has no id. */
export function taskName(kind: string, task: string | null): string {
  return `${kind}-${(task ?? 'field').replace(/[^a-z0-9-]/gi, '_')}`;
}

/**
 * Where everything was for a flight's task, in ENU: the start, the points to
 * fly to, the solid things and the ground. Strike stages are named and nothing
 * more: none of their targets is written. `arena` must not be in use for
 * anything else meanwhile. `def` should be the operation as it is defined, not
 * as one pilot launched it: `spawn` and "home" are then its own pad, and `pads`
 * lists the others a flight may have started from.
 */
export function taskFile(run: Run, def: MissionDef | null, arena: Arena): TaskFile | null {
  const h = run.header;
  if (!arena.prepare(run)) return null;
  const w = arena.world;
  const ground = (x: number, z: number): number => w.heightAt(x, z);
  const points: [number, number][] = [];
  const goals: Record<string, unknown>[] = [];
  const stages: Record<string, unknown>[] = [];
  let spawn: { x: number; z: number; heading: number } | null = null;
  const first = run.events.find((e) => e.type === 'spawn');
  if (first && first.type === 'spawn') spawn = { x: first.x, z: first.z, heading: first.heading };

  if (def) {
    spawn = def.launch;
    def.stages.forEach((s, i) => {
      stages.push({ type: s.type, text: s.type === 'strike' ? '' : s.text });
      if (s.type === 'route') {
        s.checkpoints.forEach((cp, k) => {
          goals.push({ type: 'checkpoint', stage: i, order: k, pos: worldToEnu(cp.x, ground(cp.x, cp.z) + cp.agl, cp.z), radius: cp.radius });
          points.push([cp.x, cp.z]);
        });
      } else if (s.type === 'deliver') {
        s.drops.forEach((d, k) => {
          goals.push({ type: 'drop', stage: i, order: k, pos: worldToEnu(d.x, ground(d.x, d.z), d.z), radius: d.radius });
          points.push([d.x, d.z]);
        });
      } else if (s.type === 'return') {
        goals.push({ type: 'home', stage: i, order: 0, pos: worldToEnu(def.launch.x, ground(def.launch.x, def.launch.z), def.launch.z), radius: 3 });
      } else if (s.type === 'tag') {
        s.targets.forEach((id, k) => {
          const t = def.targets.find((q) => q.id === id);
          if (!t || t.path) return;
          goals.push({ type: 'look', stage: i, order: k, pos: worldToEnu(t.x, ground(t.x, t.z) + TARGET_SHAPE[t.kind].hy, t.z), radius: 0 });
          points.push([t.x, t.z]);
        });
      }
    });
  } else if (h.kind === 'lesson') {
    const lesson = h.task ? lessonById(h.task) : undefined;
    if (!lesson) return null;
    const layout = new Session(lesson, w, { ghost: null }).layout;
    spawn = layout.spawn;
    layout.gates.forEach((g, k) => {
      goals.push({ type: 'gate', order: k, pos: worldToEnu(g.cx, g.cy, g.cz), yaw: headingToYaw(g.heading), width: g.width, height: g.height, kind: g.kind });
      points.push([g.x, g.z]);
    });
    layout.pads.forEach((p, k) => {
      goals.push({ type: 'pad', order: k, pos: worldToEnu(p.x, p.y, p.z), radius: p.radius });
      points.push([p.x, p.z]);
    });
    layout.zones.forEach((z, k) => {
      goals.push({ type: 'zone', order: k, pos: worldToEnu(z.x, z.cy, z.z), radius: z.radius, half_height: z.halfHeight });
      points.push([z.x, z.z]);
    });
    stages.push(...lesson.objectives.map((o) => ({ ...o })));
  }
  if (!spawn) return null;
  points.push([spawn.x, spawn.z]);

  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const [x, z] of points) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  x0 = Math.floor((x0 - TASK_MARGIN) / TASK_CELL) * TASK_CELL;
  z0 = Math.floor((z0 - TASK_MARGIN) / TASK_CELL) * TASK_CELL;
  x1 = Math.ceil((x1 + TASK_MARGIN) / TASK_CELL) * TASK_CELL;
  z1 = Math.ceil((z1 + TASK_MARGIN) / TASK_CELL) * TASK_CELL;
  const nx = Math.round((x1 - x0) / TASK_CELL) + 1;
  const ny = Math.round((z1 - z0) / TASK_CELL) + 1;
  // North is -Z: the southernmost row is the largest Z.
  const heights = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) heights[j * nx + i] = ground(x0 + i * TASK_CELL, z1 - j * TASK_CELL);

  const inside = (x: number, z: number, r: number): boolean => x + r >= x0 && x - r <= x1 && z + r >= z0 && z - r <= z1;
  const boxes = w.boxes
    .filter((b) => inside(b.cx, b.cz, Math.hypot(b.hx, b.hz)))
    .map((b) => ({ pos: worldToEnu(b.cx, b.cy, b.cz), half: [b.hx, b.hz, b.hy], yaw: b.yaw }));
  const capsules = w.capsules
    .filter((c) => inside((c.ax + c.bx) / 2, (c.az + c.bz) / 2, c.r + Math.hypot(c.ax - c.bx, c.az - c.bz) / 2))
    .map((c) => ({ a: worldToEnu(c.ax, c.ay, c.az), b: worldToEnu(c.bx, c.by, c.bz), radius: c.r, soft: c.soft === true }));

  const [sx, sy, sz] = worldToEnu(spawn.x, ground(spawn.x, spawn.z), spawn.z);
  // Every pad the operation may be launched from, its own first. Which one a flight used is in the index (`pad`).
  const pads = def ? launchPoints(def).map((p) => ({ name: p.name, pos: worldToEnu(p.x, ground(p.x, p.z), p.z), yaw: headingToYaw(p.heading) })) : [];
  return {
    json: {
      format: TASK_FORMAT,
      kind: h.kind,
      task: h.task,
      name: taskName(h.kind, h.task),
      note: 'Axes: x east, y north, z up, metres. A box is centred on `pos` with half sizes along its own x, y and z, turned by `yaw` about z. A soft capsule is foliage: the game slows a drone in it and breaks one that goes through fast; it is not solid there.',
      spawn: { pos: [sx, sy, sz], yaw: headingToYaw(spawn.heading) },
      pads,
      stages,
      goals,
      boxes,
      capsules,
      water_level: w.waterLevel,
      terrain: { file: `${taskName(h.kind, h.task)}.terrain.npy`, origin: [x0, -z1], cell: TASK_CELL, columns: nx, rows: ny, note: 'heights[row][column] is the ground at east = origin[0] + column x cell, north = origin[1] + row x cell' },
    },
    terrain: { rows: ny, columns: nx, data: heights },
  };
}

// ------------------------------------------------------------------ the words that go with it

/** The README of the learn folder. */
export function learnSheet(rate: number, flights: number, when: string, build: string): string {
  const cols = LEARN_COLUMNS.map((c, i) => `| ${i} | \`${c.name}\` | ${c.unit} | ${c.what} |`).join('\n');
  return `# Learning tables

Made on ${when} by ${build}: ${flights} flights at ${rate} rows a second.

These are the same flights as in \`../flights\`, written for someone training a
control policy. Each was made by **flying the recording again** in the game's
simulator, so every number is exact for that simulator and none is a
measurement of a real aircraft. Read "What this data is, and is not" in
\`../README.md\` first.

## What is here

| | |
| --- | --- |
| \`flights/<id>.npy\` | one table per flight, ${LEARN_COLUMNS.length} columns of 32-bit floats (listed below, and in \`columns.json\`) |
| \`index.csv\` | one row per flight: its table, its aircraft file, its task file, pilot, assist, input device, which pad it was launched from (\`pad\`, an index into the task file's \`pads\`) and whether the pilot had a plan, score |
| \`episodes.csv\` | one row per stretch of unbroken flight: which rows, how long, how it ended |
| \`aircraft/<code>.json\` | the aircraft each flight was flown on, as numbers another simulator can be set up with |
| \`tasks/<name>.json\`, \`.terrain.npy\` | where the start, the markers and pads, the solid things and the ground were |

## Axes

World: x east, y north, z up. Body: x forward, y left, z up. The quaternion is
scalar first and turns body axes into world axes. Turn rates are about the
body's own axes. (The game itself has Y up and the nose along -Z; the tables in
\`../flights\` are in those axes.)

## The command

\`act_thrust, act_wx, act_wy, act_wz\` are the command in the form most learned
quadrotor policies give: a collective thrust per unit of mass, and a turn rate
about each body axis. They are what was asked of the flight controller's inner
loop in the tick that **ended** at the row, so the command that follows a
row's state is in the **next** row.

- In rate mode the rates come straight from the pilot's sticks. In the
  self-levelling and Easy assists they come from the assist, which is steering
  the inner loop on the pilot's behalf: those rows are "pilot plus assist".
  \`index.csv\` says which assist each flight used.
- "Thrust" needs care. The motors answer to a command, not to a force.
  \`act_thrust\` is the thrust the rotors would settle at for the throttle asked
  for, in still air at the nominal battery voltage, divided by \`mass\`. What
  the rotors actually made also depends on the battery and the airspeed. The
  aircraft file gives the map both ways; \`thr_req\` is the throttle itself.
- \`sp_*\` are the same after the flight controller's own smoothing.
- The pilot's sticks are in the last four columns.

## What is left out

Exactly what the other tables leave out: every row of a strike stage and the
moment before one, and the stretches in which a drone flew itself home. A
flight that does not fly again as it was recorded has no learning table.
Where rows are missing the time jumps, and \`episodes.csv\` starts a new
stretch there.

## Columns

| # | name | unit | what |
| --- | --- | --- | --- |
${cols}
`;
}
