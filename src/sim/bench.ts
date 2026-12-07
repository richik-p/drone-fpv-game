/**
 * The bench: the figures a build is judged by, worked out from the same
 * numbers the simulation flies on. Nothing here is typed in per part.
 *
 * Each figure is computed with the simulation's own equations (thrust with
 * the square of rotor speed, the pack's sag, the first-order motor, drag with
 * the square of airspeed), in closed form or by a short one-dimensional
 * integration, so a part card can show its effect the moment it is hovered.
 * tests/parts.test.ts flies builds in the real simulation and checks that
 * these agree with it.
 */

import { AIR_DENSITY, DEFAULT_TOUGHNESS, GRAVITY, MOTOR_EFFICIENCY, type QuadParams } from './params';
import { fullThrottleSag, type Build } from './parts';

const TWO_PI = Math.PI * 2;
/** Share of the pack used by the time a cell is down to 3.5 V at a hover: where the game's low-battery warning comes. */
const USABLE = 0.88;

export interface SpecSheet {
  /** All-up weight (g). */
  weight: number;
  /** Thrust to weight at full throttle on a fresh pack, sag included. */
  twr: number;
  /** Stick position that holds a hover (0..1). */
  hoverThrottle: number;
  /** Change in vertical acceleration for a tenth of the throttle stick, at the hover (g). The number behind "twitchy". */
  sensitivity: number;
  /** Hover time to 3.5 V a cell, where the low-battery warning comes (min). */
  hoverMin: number;
  /** Top speed in level flight (km/h). */
  topSpeed: number;
  /** Hover to 30 m higher at full throttle (s). */
  climb: number;
  /** Rest to 500 deg/s of roll with everything the motors have (ms). */
  rollMs: number;
  /** Motor spin-up time constant (ms). */
  motorMs: number;
  /** Hardest hit on an obstacle that does not break it (m/s). */
  toughness: number;
  /** Hardest arrival on the ground that does not break it (m/s). */
  landing: number;
  /** Distance at which the picture starts to degrade, clear line of sight (m). */
  range: number;
  /** The same behind the pilot's station: different only with a directional aerial (m). */
  rangeBehind: number;
  /** Camera to goggles (ms). */
  delay: number;
  /** Load it can carry and still have twice its weight in thrust (g). */
  spareLift: number;
  /** Full-throttle current against what the pack likes to give (A). */
  fullCurrent: number;
  packAmps: number;
}

export type BarId = 'speed' | 'punch' | 'agility' | 'control' | 'endurance' | 'toughness' | 'link';
export const BAR_ORDER: BarId[] = ['speed', 'punch', 'agility', 'control', 'endurance', 'toughness', 'link'];
export const BAR_NAMES: Record<BarId, string> = {
  speed: 'Speed',
  punch: 'Punch',
  agility: 'Agility',
  control: 'Control',
  endurance: 'Endurance',
  toughness: 'Toughness',
  link: 'Link',
};
export const BAR_HINTS: Record<BarId, string> = {
  speed: 'Top speed in level flight.',
  punch: 'Thrust against weight: how hard it climbs and stops.',
  agility: 'How quickly it can start to roll.',
  control: 'How fine the throttle is around the hover. Low means twitchy.',
  endurance: 'How long it hovers on a pack.',
  toughness: 'How hard a knock it survives.',
  link: 'How far the picture stays clear.',
};

export type Character = 'Calm' | 'Lively' | 'Hot' | 'Very hot';

export interface Bench {
  sheet: SpecSheet;
  /** 0..100 against fixed anchors, so a bar means the same for every airframe. */
  bars: Record<BarId, number>;
  character: Character;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
function lin(x: number, lo: number, hi: number): number {
  return 100 * clamp01((x - lo) / (hi - lo));
}
function log(x: number, lo: number, hi: number): number {
  return 100 * clamp01(Math.log(Math.max(x, 1e-9) / lo) / Math.log(hi / lo));
}

function inflow(p: QuadParams, axial: number, omega: number): number {
  if (omega <= 40) return 0;
  const f = 1 - (axial * TWO_PI) / (p.zeroThrustAdvance * omega * p.propDiameter);
  return f < 0 ? 0 : f > 1.18 ? 1.18 : f;
}

/**
 * Fastest level flight (m/s): the speed past which no tilt both holds height
 * and still pushes forward. At speed the props are unloaded, so the pack sags
 * less than in a standing punch: the sag is solved again at every point.
 */
function topSpeed(p: QuadParams): number {
  const kT = p.maxThrust / (p.maxOmega * p.maxOmega);
  const weight = p.mass * GRAVITY;
  const ocv = 4.1 * p.battery.cells;
  const eff = p.motorEfficiency ?? MOTOR_EFFICIENCY;
  const can = (v: number): boolean => {
    const qd = 0.5 * AIR_DENSITY * v;
    for (let deg = 2; deg < 90; deg += 2) {
      const th = (deg * Math.PI) / 180;
      const sin = Math.sin(th);
      const cos = Math.cos(th);
      let s = 1;
      let thrust = 0;
      for (let i = 0; i < 6; i++) {
        const omega = p.maxOmega * s;
        thrust = 4 * kT * omega * omega * inflow(p, v * sin, omega);
        const amps = p.idleCurrent + Math.min((p.torqueRatio * thrust * omega) / (eff * Math.max(s * p.nominalVoltage, 1)), 4 * p.maxMotorCurrent);
        s += (Math.max(ocv * 0.55, ocv - amps * p.battery.resistance) / p.nominalVoltage - s) * 0.6;
      }
      const fy = thrust - qd * p.dragArea.y * v * sin;
      const ff = -(qd * p.dragArea.z + p.rotorDrag * s) * v * cos;
      if (fy * cos - ff * sin >= weight && fy * sin + ff * cos >= 0) return true;
    }
    return false;
  };
  let lo = 0;
  let hi = 130;
  if (!can(1)) return 0;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (can(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Seconds from a hover to 30 m higher, full throttle, the motors spinning up as they do. */
function climbTime(p: QuadParams, sag: number): number {
  const kT = p.maxThrust / (p.maxOmega * p.maxOmega);
  const full = p.maxOmega * sag;
  const hover = p.maxOmega * Math.sqrt(Math.min(1, (p.mass * GRAVITY) / (4 * p.maxThrust)));
  let omega = hover;
  let v = 0;
  let h = 0;
  let t = 0;
  const dt = 0.004;
  const a = 1 - Math.exp(-dt / p.motorTauUp);
  while (h < 30 && t < 30) {
    omega += (full - omega) * a;
    const thrust = 4 * kT * omega * omega * inflow(p, v, omega);
    const drag = 0.5 * AIR_DENSITY * p.dragArea.y * v * Math.abs(v);
    v += ((thrust - drag) / p.mass - GRAVITY) * dt;
    h += v * dt;
    t += dt;
  }
  return t;
}

/** Milliseconds from rest to 500 deg/s of roll: one side to full, the other to idle. */
function rollTime(p: QuadParams, sag: number): number {
  const kT = p.maxThrust / (p.maxOmega * p.maxOmega);
  const hover = p.maxOmega * Math.sqrt(Math.min(1, (p.mass * GRAVITY) / (4 * p.maxThrust)));
  const hi = p.maxOmega * sag;
  const lo = p.maxOmega * p.idle;
  let up = hover;
  let down = hover;
  let rate = 0;
  let t = 0;
  const dt = 0.0005;
  const aUp = 1 - Math.exp(-dt / p.motorTauUp);
  const aDown = 1 - Math.exp(-dt / p.motorTauDown);
  const arm = Math.abs(p.motors[0]!.x);
  const target = (500 * Math.PI) / 180;
  while (rate < target && t < 1) {
    up += (hi - up) * aUp;
    down += (lo - down) * aDown;
    const torque = 2 * arm * kT * (up * up - down * down);
    rate += (torque / p.inertia.z) * dt;
    t += dt;
  }
  return t * 1000;
}

const SHEETS = new Map<string, Bench>();

/** The figures for a build. Cached by the build's parts, so asking again costs nothing. */
export function bench(build: Build): Bench {
  const key = `${build.code}|${build.airframe}`;
  const hit = SHEETS.get(key);
  if (hit) return hit;
  const out = benchParams(build.params, build.link.range, build.link.delayMs, build.fullCurrent, build.packAmps, build.link.rangeBehind);
  if (SHEETS.size > 4000) SHEETS.clear();
  SHEETS.set(key, out);
  return out;
}

/** The figures for any aircraft, built from parts or not. */
export function benchParams(p: QuadParams, range: number, delay: number, fullCurrent = 4 * p.maxMotorCurrent, packAmps = 0, rangeBehind = range): Bench {
  const sag = fullThrottleSag(p);
  const weight = p.mass * GRAVITY;
  const twr = (4 * p.maxThrust * sag * sag) / weight;
  const command = Math.sqrt(Math.min(1, weight / (4 * p.maxThrust)));
  const hoverThrottle = Math.max(0, (command - p.idle) / (1 - p.idle));
  const sensitivity = (0.2 * (1 - p.idle)) / command;

  // Hover: shaft power is drag torque times rotor speed, as in the simulation.
  const hoverOmega = command * p.maxOmega;
  const hoverWatts = p.torqueRatio * weight * hoverOmega;
  const hoverAmps = p.idleCurrent + hoverWatts / ((p.motorEfficiency ?? MOTOR_EFFICIENCY) * 3.76 * p.battery.cells);
  const hoverMin = ((p.battery.capacityMah / 1000) * USABLE * 60) / hoverAmps;

  const tough = p.toughness ?? DEFAULT_TOUGHNESS;
  const sheet: SpecSheet = {
    weight: p.mass * 1000,
    twr,
    hoverThrottle,
    sensitivity,
    hoverMin,
    topSpeed: topSpeed(p) * 3.6,
    climb: climbTime(p, sag),
    rollMs: rollTime(p, sag),
    motorMs: p.motorTauUp * 1000,
    toughness: tough.obstacle,
    landing: tough.ground,
    range,
    rangeBehind,
    delay,
    spareLift: Math.max(0, ((4 * p.maxThrust * sag * sag) / (2 * GRAVITY) - p.mass) * 1000),
    fullCurrent,
    packAmps,
  };
  const bars: Record<BarId, number> = {
    speed: lin(sheet.topSpeed, 25, 215),
    punch: log(sheet.twr, 2, 15),
    agility: 100 - log(sheet.rollMs, 14, 90),
    control: 100 - lin(sheet.sensitivity, 0.22, 0.78),
    endurance: log(sheet.hoverMin, 2.5, 30),
    toughness: lin(sheet.toughness, 1.6, 6.6),
    link: log(sheet.range, 90, 1300),
  };
  const character: Character = sensitivity < 0.44 ? 'Calm' : sensitivity < 0.56 ? 'Lively' : sensitivity < 0.66 ? 'Hot' : 'Very hot';
  return { sheet, bars, character };
}

// ---------------------------------------------------------------------------------- comparing two builds

export interface Delta {
  key: keyof SpecSheet;
  label: string;
  /** The change, as it reads on a part card: "+1.2 min". */
  text: string;
  better: boolean;
  /** How much it matters, for sorting: the change as a share of a typical value. */
  weight: number;
}

interface Row {
  key: keyof SpecSheet;
  label: string;
  unit: string;
  digits: number;
  /** +1: more is better. -1: less is better. */
  sense: 1 | -1;
  /** A change smaller than this is not worth a line. */
  least: number;
  /** A typical size, for comparing changes of different figures. */
  scale: number;
  /** Shown as a ratio ("9.4 : 1") or with a unit. */
  format?: (v: number) => string;
}

const ROWS: Row[] = [
  { key: 'twr', label: 'Thrust to weight', unit: '', digits: 1, sense: 1, least: 0.15, scale: 3 },
  { key: 'sensitivity', label: 'Throttle twitch', unit: ' g', digits: 2, sense: -1, least: 0.012, scale: 0.12 },
  { key: 'hoverMin', label: 'Hover time', unit: ' min', digits: 1, sense: 1, least: 0.15, scale: 2.5 },
  { key: 'topSpeed', label: 'Top speed', unit: ' km/h', digits: 0, sense: 1, least: 1.5, scale: 25 },
  { key: 'rollMs', label: 'Roll snap', unit: ' ms', digits: 0, sense: -1, least: 0.6, scale: 6 },
  { key: 'toughness', label: 'Survives hits to', unit: ' m/s', digits: 1, sense: 1, least: 0.05, scale: 0.7 },
  { key: 'landing', label: 'Survives landings to', unit: ' m/s', digits: 1, sense: 1, least: 0.05, scale: 1.5 },
  { key: 'range', label: 'Picture range', unit: ' m', digits: 0, sense: 1, least: 5, scale: 120 },
  { key: 'delay', label: 'Video delay', unit: ' ms', digits: 0, sense: -1, least: 1, scale: 10 },
  { key: 'weight', label: 'Weight', unit: ' g', digits: 0, sense: -1, least: 0.4, scale: 60 },
  { key: 'climb', label: 'Climb 30 m', unit: ' s', digits: 2, sense: -1, least: 0.04, scale: 0.5 },
  { key: 'spareLift', label: 'Spare lift', unit: ' g', digits: 0, sense: 1, least: 15, scale: 600 },
];

/** How one sheet differs from another, the changes that matter most first. Weight and its echoes are folded so a card stays short. */
export function compare(before: SpecSheet, after: SpecSheet): Delta[] {
  const out: Delta[] = [];
  // Small aircraft: scale the thresholds for weight with the aircraft.
  const light = before.weight < 120 ? before.weight / 680 : 1;
  for (const r of ROWS) {
    const d = after[r.key] - before[r.key];
    const least = r.key === 'weight' || r.key === 'spareLift' ? r.least * Math.max(light, 0.02) : r.key === 'topSpeed' ? Math.min(r.least, before.topSpeed * 0.012) : r.least;
    if (Math.abs(d) < least) continue;
    const shown = Math.abs(d).toFixed(r.digits);
    if (Number(shown) === 0) continue;
    const scale = r.key === 'weight' || r.key === 'spareLift' ? r.scale * Math.max(light, 0.02) : r.scale;
    out.push({
      key: r.key,
      label: r.label,
      text: `${d > 0 ? '+' : '−'}${shown}${r.unit}`,
      better: d * r.sense > 0,
      weight: Math.abs(d) / scale,
    });
  }
  out.sort((a, b) => b.weight - a.weight);
  return out;
}

/** A sheet's figures as rows of text, for the full spec sheet. */
export function sheetRows(s: SpecSheet): { label: string; value: string; hint: string }[] {
  return [
    { label: 'All-up weight', value: `${s.weight < 100 ? s.weight.toFixed(1) : Math.round(s.weight)} g`, hint: 'Sum of the parts.' },
    { label: 'Thrust to weight', value: `${s.twr.toFixed(1)} : 1`, hint: 'Full throttle on a fresh pack, sag included.' },
    { label: 'Hover throttle', value: `${Math.round(s.hoverThrottle * 100)} %`, hint: 'Stick position that holds height.' },
    { label: 'Throttle twitch', value: `${s.sensitivity.toFixed(2)} g per 10 %`, hint: 'How much a tenth of the stick changes the climb, at the hover.' },
    { label: 'Hover time', value: `${s.hoverMin.toFixed(1)} min`, hint: 'In still air, to 3.5 V a cell: where the low-battery warning comes.' },
    { label: 'Top speed', value: `${Math.round(s.topSpeed)} km/h`, hint: 'Level flight, full throttle.' },
    { label: 'Climb 30 m', value: `${s.climb.toFixed(2)} s`, hint: 'From a hover, full throttle.' },
    { label: 'Roll snap', value: `${Math.round(s.rollMs)} ms`, hint: 'Rest to 500 degrees a second with everything the motors have.' },
    { label: 'Motor response', value: `${Math.round(s.motorMs)} ms`, hint: 'Spin-up time constant.' },
    { label: 'Survives hits to', value: `${s.toughness.toFixed(1)} m/s`, hint: 'Hardest knock against a wall or a trunk.' },
    { label: 'Survives landings to', value: `${s.landing.toFixed(1)} m/s`, hint: 'Hardest arrival on the ground.' },
    { label: 'Picture range', value: s.rangeBehind < s.range - 1 ? `${Math.round(s.range)} m ahead, ${Math.round(s.rangeBehind)} m behind` : `${Math.round(s.range)} m`, hint: 'Where the picture starts to break up, clear line of sight from the pad.' },
    { label: 'Video delay', value: `${Math.round(s.delay)} ms`, hint: 'Camera to goggles.' },
    { label: 'Spare lift', value: `${Math.round(s.spareLift)} g`, hint: 'What it can carry and still have twice its weight in thrust.' },
    { label: 'Full-throttle current', value: s.packAmps > 0 ? `${Math.round(s.fullCurrent)} A of ${Math.round(s.packAmps)} A` : `${Math.round(s.fullCurrent)} A`, hint: 'What the motors ask for against what the pack likes to give.' },
  ];
}
