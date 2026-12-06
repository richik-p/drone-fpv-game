/**
 * Scoring metrics.
 *
 * Every metric is a pure function of a recording (50 Hz samples) and the
 * session's event log, so each one can be unit-tested on a synthetic flight
 * and recomputed later from a stored run. Thresholds live in the lesson data;
 * nothing in here knows what counts as good for a particular drill.
 *
 * Definitions (all documented again next to each function):
 *
 *   time                run clock from arming to the end of the run, s
 *   crashes             number of crashes during the run
 *   gatesMissed         times the active gate's plane was crossed outside its opening
 *   altitudeRms         RMS of (height - zone centre height) over the hover windows, m
 *   positionRms         RMS horizontal distance from the zone axis over the hover windows, m
 *   zoneTimePct         share of the hover windows spent inside the zone, %
 *   throttleSmoothness  mean absolute throttle rate while airborne, % of travel per second
 *   stickSmoothness     mean roll/pitch/yaw stick speed while airborne, % of deflection per second
 *   lapConsistency      sample standard deviation of the lap times, s
 *   bestLap             fastest lap, s
 *   landingOffset       worst distance from pad centre over the run's landings, m
 *   touchdownSpeed      worst sink rate just before first ground contact of a landing, m/s
 *   batteryReserve      charge left at the last landing (or the end of the run), %
 *   maxTilt             steepest tilt from level while airborne, deg
 *
 * A hover window runs from the moment the pilot first enters the zone of a
 * hover objective until that objective is completed (or the run ends), so
 * time spent outside the zone after the first entry counts against the pilot.
 *
 * A metric that cannot be computed (no laps flown, never landed, ...) is NaN,
 * which always evaluates to no medal.
 */

import { clamp, medalRank, RAD2DEG } from './math';
import type { FlightRecorder } from './recorder';
import type { LessonDef, Medal, MetricId, MetricResult, MetricSpec, MetricThresholds, Objective } from './types';

// ------------------------------------------------------------------ event log

/** One spell of a hover objective, from first entering the zone to completing it. */
export interface HoverWindow {
  zone: number;
  /** Run-clock time of the first entry into the zone (s). */
  t0: number;
  /** Run-clock time the objective was completed, or the last time it was active (s). */
  t1: number;
  /** Zone geometry in world space, copied so the window stands alone. */
  cx: number;
  cy: number;
  cz: number;
  radius: number;
  halfHeight: number;
}

export interface LandingEvent {
  pad: number;
  /** Run-clock time of the first ground contact of this landing (s). */
  touchdownT: number;
  /** Run-clock time the quad was accepted as landed and at rest (s). */
  restT: number;
  /** Horizontal distance from the pad centre once at rest (m). */
  offset: number;
  /** Charge left in the pack at that moment (0..100). */
  batteryPct: number;
}

/** What the session writes down during a run, alongside the recording. */
export interface SessionLog {
  /** Run clock at the end of the run (s). */
  duration: number;
  crashes: number;
  gatesMissed: number;
  gatesPassed: number;
  lapTimes: number[];
  hovers: HoverWindow[];
  landings: LandingEvent[];
  /** Charge left in the pack at the end of the run (0..100). */
  batteryPct: number;
}

export function emptyLog(): SessionLog {
  return {
    duration: 0,
    crashes: 0,
    gatesMissed: 0,
    gatesPassed: 0,
    lapTimes: [],
    hovers: [],
    landings: [],
    batteryPct: 100,
  };
}

// ------------------------------------------------------------------ helpers

/** The quad counts as airborne when it is armed and its centre is this far above the ground (m). */
export const AIRBORNE_AGL = 0.15;
/** Stick signals are averaged over this long before their speed is measured (s). */
export const SMOOTHING_WINDOW = 0.1;
/** Touchdown speed is the fastest sink rate seen within this long before ground contact (s). */
export const TOUCHDOWN_LOOKBACK = 0.12;

function airborne(rec: FlightRecorder, i: number): boolean {
  return rec.armed(i) && rec.agl(i) > AIRBORNE_AGL;
}

function inAnyHoverWindow(log: SessionLog, t: number): HoverWindow | null {
  for (let k = 0; k < log.hovers.length; k++) {
    const h = log.hovers[k];
    if (t >= h.t0 && t <= h.t1) return h;
  }
  return null;
}

type Channel = (rec: FlightRecorder, i: number) => number;
const chThrottle: Channel = (r, i) => r.throttle(i);
const chRoll: Channel = (r, i) => r.roll(i);
const chPitch: Channel = (r, i) => r.pitch(i);
const chYaw: Channel = (r, i) => r.yaw(i);

function windowMean(rec: FlightRecorder, ch: Channel, centre: number, half: number): number {
  let s = 0;
  for (let k = centre - half; k <= centre + half; k++) s += ch(rec, k);
  return s / (2 * half + 1);
}

/**
 * Mean speed of a set of stick channels over the airborne part of a flight,
 * in percent of travel per second.
 *
 * 1. Split the recording into unbroken airborne stretches (armed, more than
 *    0.15 m above the ground).
 * 2. Smooth each channel with a centred moving average 0.1 s wide (5 samples
 *    at 50 Hz). This removes gimbal and ADC jitter, which would otherwise
 *    dominate, and keeps everything a hand can do on purpose.
 * 3. Take the difference between consecutive smoothed samples, combine the
 *    channels as a Euclidean length, and add it all up.
 * 4. Divide by the time covered and multiply by 100.
 *
 * A stick that never moves scores 0. A sine of amplitude A (as a fraction of
 * travel) and frequency f Hz on one channel scores about 400 * A * f.
 */
function meanStickSpeed(rec: FlightRecorder, channels: Channel[]): number {
  const n = rec.count;
  const half = Math.max(0, Math.floor((SMOOTHING_WINDOW * rec.rate) / 2));
  let travel = 0;
  let time = 0;
  let i = 0;
  while (i < n) {
    if (!airborne(rec, i)) {
      i++;
      continue;
    }
    let end = i;
    while (end + 1 < n && airborne(rec, end + 1)) end++;
    // Smoothed samples exist for indices [i + half, end - half].
    const first = i + half;
    const last = end - half;
    if (last > first) {
      for (let c = 0; c < channels.length; c++) PREV[c] = windowMean(rec, channels[c], first, half);
      for (let k = first + 1; k <= last; k++) {
        let sq = 0;
        for (let c = 0; c < channels.length; c++) {
          const v = windowMean(rec, channels[c], k, half);
          const d = v - PREV[c];
          sq += d * d;
          PREV[c] = v;
        }
        travel += Math.sqrt(sq);
      }
      time += rec.t(last) - rec.t(first);
    }
    i = end + 1;
  }
  return time > 0 ? (100 * travel) / time : NaN;
}
const PREV = [0, 0, 0, 0];

// ------------------------------------------------------------------ the metrics

/** Run clock from arming to the end of the run (s). */
export function timeMetric(_rec: FlightRecorder, log: SessionLog): number {
  return log.duration;
}

/** Number of crashes. */
export function crashesMetric(_rec: FlightRecorder, log: SessionLog): number {
  return log.crashes;
}

/** Number of times the active gate was flown past outside its opening. */
export function gatesMissedMetric(_rec: FlightRecorder, log: SessionLog): number {
  return log.gatesMissed;
}

/** RMS height error against the zone centre over the hover windows (m). */
export function altitudeRmsMetric(rec: FlightRecorder, log: SessionLog): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < rec.count; i++) {
    const h = inAnyHoverWindow(log, rec.t(i));
    if (!h) continue;
    const e = rec.py(i) - h.cy;
    sum += e * e;
    n++;
  }
  return n > 0 ? Math.sqrt(sum / n) : NaN;
}

/** RMS horizontal distance from the zone axis over the hover windows (m). */
export function positionRmsMetric(rec: FlightRecorder, log: SessionLog): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < rec.count; i++) {
    const h = inAnyHoverWindow(log, rec.t(i));
    if (!h) continue;
    const dx = rec.px(i) - h.cx;
    const dz = rec.pz(i) - h.cz;
    sum += dx * dx + dz * dz;
    n++;
  }
  return n > 0 ? Math.sqrt(sum / n) : NaN;
}

/** Share of the hover windows spent inside the zone (0..100, higher is better). */
export function zoneTimePctMetric(rec: FlightRecorder, log: SessionLog): number {
  let inside = 0;
  let n = 0;
  for (let i = 0; i < rec.count; i++) {
    const h = inAnyHoverWindow(log, rec.t(i));
    if (!h) continue;
    const dx = rec.px(i) - h.cx;
    const dz = rec.pz(i) - h.cz;
    if (dx * dx + dz * dz <= h.radius * h.radius && Math.abs(rec.py(i) - h.cy) <= h.halfHeight) inside++;
    n++;
  }
  return n > 0 ? (100 * inside) / n : NaN;
}

/**
 * Mean absolute throttle rate while airborne, in percent of full throttle
 * travel per second. 0 is a throttle that never moves; the add-too-much,
 * cut-too-much cycle of a beginner scores in the high tens.
 * See `meanStickSpeed` for the exact procedure.
 */
export function throttleSmoothnessMetric(rec: FlightRecorder, _log: SessionLog): number {
  return meanStickSpeed(rec, THROTTLE_CHANNELS);
}
const THROTTLE_CHANNELS = [chThrottle];

/**
 * Mean speed of the roll / pitch / yaw stick position while airborne, in
 * percent of full deflection (centre to end stop) per second. The three axes
 * are combined as a Euclidean length, so moving two sticks at once is not
 * counted twice as hard. 0 is perfectly still sticks.
 * See `meanStickSpeed` for the exact procedure.
 */
export function stickSmoothnessMetric(rec: FlightRecorder, _log: SessionLog): number {
  return meanStickSpeed(rec, STICK_CHANNELS);
}
const STICK_CHANNELS = [chRoll, chPitch, chYaw];

/** Sample standard deviation (n - 1) of the lap times (s). Needs at least two laps. */
export function lapConsistencyMetric(_rec: FlightRecorder, log: SessionLog): number {
  const laps = log.lapTimes;
  if (laps.length < 2) return NaN;
  let mean = 0;
  for (const l of laps) mean += l;
  mean /= laps.length;
  let v = 0;
  for (const l of laps) v += (l - mean) * (l - mean);
  return Math.sqrt(v / (laps.length - 1));
}

/** Fastest lap (s). */
export function bestLapMetric(_rec: FlightRecorder, log: SessionLog): number {
  if (log.lapTimes.length === 0) return NaN;
  let best = Infinity;
  for (const l of log.lapTimes) if (l < best) best = l;
  return best;
}

/** Distance from the pad centre once at rest, worst landing of the run (m). */
export function landingOffsetMetric(_rec: FlightRecorder, log: SessionLog): number {
  if (log.landings.length === 0) return NaN;
  let worst = 0;
  for (const l of log.landings) if (l.offset > worst) worst = l.offset;
  return worst;
}

/**
 * Sink rate just before the first ground contact of a landing, worst landing
 * of the run (m/s). For each landing this is the largest downward speed among
 * the samples in the 0.12 s before touchdown, so the reading is taken before
 * the ground has started to slow the quad.
 */
export function touchdownSpeedMetric(rec: FlightRecorder, log: SessionLog): number {
  if (log.landings.length === 0) return NaN;
  let worst = NaN;
  for (const l of log.landings) {
    let sink = NaN;
    let lastBefore = -1;
    for (let i = 0; i < rec.count; i++) {
      const t = rec.t(i);
      // The sample taken at the moment of contact already has the ground in it.
      if (t >= l.touchdownT) break;
      lastBefore = i;
      if (t < l.touchdownT - TOUCHDOWN_LOOKBACK) continue;
      const s = Math.max(0, -rec.vy(i));
      if (!(sink >= s)) sink = s;
    }
    // No sample inside the window: fall back to the closest earlier one.
    if (Number.isNaN(sink) && lastBefore >= 0) sink = Math.max(0, -rec.vy(lastBefore));
    if (!Number.isNaN(sink) && !(worst >= sink)) worst = sink;
  }
  return worst;
}

/** Charge left at the last landing, or at the end of the run if the pilot never landed (%). */
export function batteryReserveMetric(_rec: FlightRecorder, log: SessionLog): number {
  const n = log.landings.length;
  return n > 0 ? log.landings[n - 1].batteryPct : log.batteryPct;
}

/** Steepest tilt away from level while airborne (deg). */
export function maxTiltMetric(rec: FlightRecorder, _log: SessionLog): number {
  let minUp = 2;
  for (let i = 0; i < rec.count; i++) {
    if (!airborne(rec, i)) continue;
    const qx = rec.qx(i);
    const qz = rec.qz(i);
    const up = 1 - 2 * (qx * qx + qz * qz);
    if (up < minUp) minUp = up;
  }
  return minUp > 1.5 ? NaN : Math.acos(clamp(minUp, -1, 1)) * RAD2DEG;
}

export type MetricFunction = (rec: FlightRecorder, log: SessionLog) => number;

export const METRIC_FUNCTIONS: Record<MetricId, MetricFunction> = {
  time: timeMetric,
  crashes: crashesMetric,
  gatesMissed: gatesMissedMetric,
  altitudeRms: altitudeRmsMetric,
  positionRms: positionRmsMetric,
  zoneTimePct: zoneTimePctMetric,
  throttleSmoothness: throttleSmoothnessMetric,
  stickSmoothness: stickSmoothnessMetric,
  lapConsistency: lapConsistencyMetric,
  bestLap: bestLapMetric,
  landingOffset: landingOffsetMetric,
  touchdownSpeed: touchdownSpeedMetric,
  batteryReserve: batteryReserveMetric,
  maxTilt: maxTiltMetric,
};

export const METRIC_IDS = Object.keys(METRIC_FUNCTIONS) as MetricId[];

export function computeMetric(id: MetricId, rec: FlightRecorder, log: SessionLog): number {
  return METRIC_FUNCTIONS[id](rec, log);
}

// ------------------------------------------------------------------ presentation and medals

export interface MetricInfo {
  label: string;
  /** Unit as shown after the number ('' for plain counts). */
  unit: string;
  better: 'lower' | 'higher';
  /** Value formatted for display, including its unit. */
  format(value: number): string;
}

function fmt(digits: number, unit: string): (v: number) => string {
  return (v) => (Number.isFinite(v) ? `${v.toFixed(digits)}${unit ? ` ${unit}` : ''}` : 'n/a');
}

export const METRIC_INFO: Record<MetricId, MetricInfo> = {
  time: { label: 'Time', unit: 's', better: 'lower', format: fmt(1, 's') },
  crashes: { label: 'Crashes', unit: '', better: 'lower', format: fmt(0, '') },
  gatesMissed: { label: 'Gates missed', unit: '', better: 'lower', format: fmt(0, '') },
  altitudeRms: { label: 'Height error (RMS)', unit: 'm', better: 'lower', format: fmt(2, 'm') },
  positionRms: { label: 'Position error (RMS)', unit: 'm', better: 'lower', format: fmt(2, 'm') },
  zoneTimePct: { label: 'Time inside the box', unit: '%', better: 'higher', format: fmt(0, '%') },
  throttleSmoothness: { label: 'Throttle movement', unit: '%/s', better: 'lower', format: fmt(0, '%/s') },
  stickSmoothness: { label: 'Stick movement', unit: '%/s', better: 'lower', format: fmt(0, '%/s') },
  lapConsistency: { label: 'Lap spread (std dev)', unit: 's', better: 'lower', format: fmt(2, 's') },
  bestLap: { label: 'Best lap', unit: 's', better: 'lower', format: fmt(2, 's') },
  landingOffset: { label: 'Landing offset', unit: 'm', better: 'lower', format: fmt(2, 'm') },
  touchdownSpeed: { label: 'Touchdown speed', unit: 'm/s', better: 'lower', format: fmt(1, 'm/s') },
  batteryReserve: { label: 'Battery left', unit: '%', better: 'higher', format: fmt(0, '%') },
  maxTilt: { label: 'Steepest tilt', unit: 'deg', better: 'lower', format: fmt(0, 'deg') },
};

/** Medal for a value, respecting whether lower or higher is better. NaN earns nothing. */
export function evaluateMetric(id: MetricId, value: number, thresholds: MetricThresholds): Medal {
  if (!Number.isFinite(value)) return 'none';
  if (METRIC_INFO[id].better === 'lower') {
    if (value <= thresholds.gold) return 'gold';
    if (value <= thresholds.silver) return 'silver';
    if (value <= thresholds.bronze) return 'bronze';
    return 'none';
  }
  if (value >= thresholds.gold) return 'gold';
  if (value >= thresholds.silver) return 'silver';
  if (value >= thresholds.bronze) return 'bronze';
  return 'none';
}

/**
 * Map a value to 0..100 for the progress bar: 100 at gold or better, 80 at
 * silver, 60 at bronze, falling to 0 at twice the bronze-to-gold distance
 * beyond bronze. Linear in between.
 */
export function metricScore(id: MetricId, value: number, thresholds: MetricThresholds): number {
  if (!Number.isFinite(value)) return 0;
  const sign = METRIC_INFO[id].better === 'lower' ? 1 : -1;
  // Work in "lower is better" space.
  const v = value * sign;
  const g = thresholds.gold * sign;
  const s = thresholds.silver * sign;
  const b = thresholds.bronze * sign;
  if (v <= g) return 100;
  if (v <= s) return s > g ? 100 - (20 * (v - g)) / (s - g) : 80;
  if (v <= b) return b > s ? 80 - (20 * (v - s)) / (b - s) : 60;
  const span = Math.max(2 * (b - g), 1e-6);
  return clamp(60 - (60 * (v - b)) / span, 0, 60);
}

/** Build the debrief row for one metric. Pass thresholds only for metrics that count toward the medal. */
export function metricResult(id: MetricId, value: number, thresholds?: MetricThresholds): MetricResult {
  const info = METRIC_INFO[id];
  const r: MetricResult = {
    id,
    label: info.label,
    value,
    display: info.format(value),
    better: info.better,
    medal: thresholds ? evaluateMetric(id, value, thresholds) : 'none',
  };
  if (thresholds) r.thresholds = thresholds;
  return r;
}

/** Lowest medal among a set of scored results ('gold' for an empty set). */
export function lowestMedal(results: MetricResult[]): Medal {
  let rank = 3;
  let medal: Medal = 'gold';
  for (const r of results) {
    if (!r.thresholds) continue;
    const k = medalRank(r.medal);
    if (k < rank) {
      rank = k;
      medal = r.medal;
    }
  }
  return medal;
}

// ------------------------------------------------------------------ applicability

function has(objectives: Objective[], type: Objective['type']): boolean {
  return objectives.some((o) => o.type === type);
}

/**
 * Can the session produce a meaningful value for this metric in this lesson?
 * Lesson data is checked against this, so a lesson cannot be scored on, say,
 * landing accuracy without containing a landing.
 */
export function isMetricApplicable(id: MetricId, lesson: Pick<LessonDef, 'objectives' | 'crashPolicy' | 'setup'>): boolean {
  const o = lesson.objectives;
  switch (id) {
    case 'time':
    case 'throttleSmoothness':
    case 'stickSmoothness':
    case 'maxTilt':
      return true;
    case 'crashes':
      // Under 'fail' a finished run always has zero crashes, so the metric says nothing.
      return lesson.crashPolicy === 'respawn';
    case 'gatesMissed':
      return has(o, 'gates');
    case 'bestLap':
      return o.some((x) => x.type === 'gates' && x.laps >= 2);
    case 'lapConsistency':
      // Laps of different courses are not comparable, so exactly one lapped course.
      return o.filter((x) => x.type === 'gates' && x.laps >= 2).length === 1 && o.some((x) => x.type === 'gates' && x.laps >= 3);
    case 'altitudeRms':
    case 'positionRms':
    case 'zoneTimePct':
      return has(o, 'hover');
    case 'landingOffset':
    case 'touchdownSpeed':
      return has(o, 'land');
    case 'batteryReserve':
      return lesson.setup.batteryDrain !== false;
  }
}

/** Every metric the session can compute for a lesson, in display order. */
export function applicableMetrics(lesson: Pick<LessonDef, 'objectives' | 'crashPolicy' | 'setup'>): MetricId[] {
  return METRIC_IDS.filter((id) => isMetricApplicable(id, lesson));
}

/** Evaluate a lesson's scored metrics, then append the other applicable ones for information. */
export function evaluateLessonMetrics(lesson: LessonDef, rec: FlightRecorder, log: SessionLog): MetricResult[] {
  const out: MetricResult[] = [];
  const seen = new Set<MetricId>();
  for (const spec of lesson.metrics as MetricSpec[]) {
    out.push(metricResult(spec.id, computeMetric(spec.id, rec, log), spec.thresholds));
    seen.add(spec.id);
  }
  for (const id of applicableMetrics(lesson)) {
    if (seen.has(id)) continue;
    const v = computeMetric(id, rec, log);
    if (Number.isFinite(v)) out.push(metricResult(id, v));
  }
  return out;
}
