/**
 * Contract between the training logic, the renderer and the UI.
 *
 * Everything in src/training is pure logic: no three.js scene objects, no DOM.
 * The renderer draws a `ResolvedLayout`; the UI shows a `SessionHud` during a
 * run and a `LessonResult` afterwards.
 *
 * Coordinates: world frame is three.js (+Y up). Headings are radians about +Y,
 * 0 = facing -Z, positive = counter-clockwise seen from above (turning left).
 * A heading h has forward vector (-sin h, 0, -cos h).
 */

import type { FlightMode } from '../sim/controller';
import type { RatesProfile } from '../sim/rates';
import type { WindConfig } from '../sim/world';

export type Medal = 'none' | 'bronze' | 'silver' | 'gold';

// ------------------------------------------------------------------ layout

export type GateKind =
  /** Four-bar frame with colliders. */
  | 'square'
  /** Hoop with colliders. */
  | 'round'
  /** Two poles, open top: fly between them. `agl` is ignored (opening starts at the ground). */
  | 'flags'
  /** No physical object: an air marker the pilot must fly through. */
  | 'checkpoint';

export interface GateDef {
  x: number;
  z: number;
  /** Height of the opening's centre above the ground (m). */
  agl: number;
  /** Direction of travel through the gate (see heading convention above). */
  heading: number;
  /** Opening width and height (m). For 'round', width is the diameter. */
  width: number;
  height: number;
  kind: GateKind;
}

export interface PadDef {
  x: number;
  z: number;
  radius: number;
}

/** A vertical cylinder of air the pilot must stay inside. */
export interface ZoneDef {
  x: number;
  z: number;
  /** Height of the zone's centre above the ground (m). */
  agl: number;
  radius: number;
  halfHeight: number;
}

/** A physical pole (collider) used as a turn marker. */
export interface PylonDef {
  x: number;
  z: number;
  height: number;
}

export interface SpawnDef {
  x: number;
  z: number;
  heading: number;
}

export interface LessonLayout {
  spawn: SpawnDef;
  gates: GateDef[];
  pads: PadDef[];
  zones: ZoneDef[];
  pylons: PylonDef[];
}

/** Layout with ground heights resolved to world coordinates. */
export interface ResolvedGate extends GateDef {
  /** World-space centre of the opening. */
  cx: number;
  cy: number;
  cz: number;
  /** Ground height at the gate (m). */
  ground: number;
}

export interface ResolvedPad extends PadDef {
  y: number;
}

export interface ResolvedZone extends ZoneDef {
  cy: number;
}

export interface ResolvedPylon extends PylonDef {
  y: number;
}

export interface ResolvedLayout {
  spawn: SpawnDef & { y: number };
  gates: ResolvedGate[];
  pads: ResolvedPad[];
  zones: ResolvedZone[];
  pylons: ResolvedPylon[];
}

// ------------------------------------------------------------------ objectives

export type TrickKind = 'roll' | 'flip' | 'loop' | 'splitS' | 'yawSpin';

/** A lesson is a sequence of objectives completed in order. */
export type Objective =
  /** Arm with the throttle low. */
  | { type: 'arm' }
  /** Climb above `agl` metres under control. */
  | { type: 'takeoff'; agl: number }
  /**
   * Stay inside a zone. `continuous`: leaving resets the clock.
   * `yawDeg` (optional): the pilot must also yaw through this many degrees,
   * in either direction, while inside the zone (the "turn on the spot" drill).
   */
  | { type: 'hover'; zone: number; seconds: number; continuous: boolean; yawDeg?: number }
  /** Fly gates in order, `laps` times. */
  | { type: 'gates'; order: number[]; laps: number }
  /** Touch down on a pad and come to rest. */
  | { type: 'land'; pad: number }
  /** Perform a manoeuvre `count` times. */
  | { type: 'trick'; trick: TrickKind; count: number }
  /** Stay airborne and un-crashed for this long. */
  | { type: 'airtime'; seconds: number }
  /** Disarm after landing. */
  | { type: 'disarm' };

// ------------------------------------------------------------------ metrics

export type MetricId =
  | 'time'
  | 'crashes'
  | 'gatesMissed'
  | 'altitudeRms'
  | 'positionRms'
  | 'zoneTimePct'
  | 'throttleSmoothness'
  | 'stickSmoothness'
  | 'lapConsistency'
  | 'bestLap'
  | 'landingOffset'
  | 'touchdownSpeed'
  | 'batteryReserve'
  | 'maxTilt';

export interface MetricThresholds {
  bronze: number;
  silver: number;
  gold: number;
}

/** Which metrics a lesson is scored on. All listed metrics must reach a medal for the lesson to earn it. */
export interface MetricSpec {
  id: MetricId;
  thresholds: MetricThresholds;
}

export interface MetricResult {
  id: MetricId;
  label: string;
  value: number;
  /** Value formatted for display, including its unit, e.g. "0.42 m". */
  display: string;
  /** Whether a smaller or larger number is better. */
  better: 'lower' | 'higher';
  medal: Medal;
  /** Present when the metric counted toward the lesson medal. */
  thresholds?: MetricThresholds;
}

export interface CoachingTip {
  /** The metric this tip addresses, if any. */
  metric?: MetricId;
  title: string;
  body: string;
}

// ------------------------------------------------------------------ lessons

export type CrashPolicy =
  /** A crash ends the attempt. */
  | 'fail'
  /** The pilot is put back at the last checkpoint; crashes are counted. */
  | 'respawn';

export interface LessonDef {
  id: string;
  /** Curriculum stage this lesson belongs to (index into STAGES). */
  stage: number;
  title: string;
  /** One line shown on the lesson card. */
  summary: string;
  /** What to do, shown on the briefing screen. Plain sentences. */
  briefing: string[];
  /** Why this matters on a real quad. */
  realWorld: string;
  layout: LessonLayout;
  objectives: Objective[];
  metrics: MetricSpec[];
  /** Medal on the previous lesson required to unlock this one ('none' = always open). */
  unlock: Medal;
  crashPolicy: CrashPolicy;
  /** Give up after this many seconds. */
  timeLimit: number;
  /** Flight setup the lesson imposes. Omitted fields use the pilot's own settings. */
  setup: {
    mode?: FlightMode;
    /** Acro trainer tilt limit (deg), 0 = off. */
    acroTrainerLimit?: number;
    rates?: RatesProfile;
    /** 'freestyle5' | 'whoop' */
    quad?: string;
    wind?: WindConfig;
    /** Start with this fraction of the pack already used (0..1). */
    batteryUsed?: number;
    /** When false the pack never depletes. */
    batteryDrain?: boolean;
    /** Video link degradation 0..1 (0 = clean). */
    linkNoise?: number;
    /** Show in-flight guidance markers (fade them out in later lessons). */
    guides?: boolean;
  };
}

export interface StageDef {
  title: string;
  /** What the pilot can do once this stage is passed. */
  outcome: string;
}

// ------------------------------------------------------------------ runtime

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type SessionPhase =
  /** On the pad, waiting for the pilot to arm. */
  | 'ready'
  | 'flying'
  | 'finished';

export interface HudMessage {
  text: string;
  kind: 'good' | 'warn' | 'bad' | 'info';
  /** Session time (s) at which the message expires. */
  until: number;
}

/** Everything the HUD and the renderer need to know about a run in progress. */
export interface SessionHud {
  phase: SessionPhase;
  /** e.g. "Hold the hover box" */
  objectiveText: string;
  /** e.g. "6.2 / 10.0 s" or "Gate 3 / 8" */
  progressText: string;
  /** 0..1 progress of the current objective. */
  progress: number;
  objectiveIndex: number;
  objectiveCount: number;
  /** Run clock in seconds (starts at arm). */
  timer: number;
  lap: { current: number; total: number; last: number | null; best: number | null } | null;
  /** World position of the current target, for the on-screen marker. */
  target: Vec3 | null;
  /** The target after that: experts look one gate ahead. */
  nextTarget: Vec3 | null;
  /** Index into layout.gates of the gate to fly next, or -1. */
  activeGate: number;
  /** The gate after the active one, or -1. */
  nextGate: number;
  activeZone: number;
  activePad: number;
  inZone: boolean;
  crashes: number;
  message: HudMessage | null;
}

export interface LessonResult {
  lessonId: string;
  /** All objectives were completed. */
  completed: boolean;
  /** Why the run ended early, if it did. */
  failReason: string | null;
  /** Machine-readable cause of an early end (optional; absent on completed runs). */
  failKind?: 'crash' | 'timeout' | 'abort';
  medal: Medal;
  /** 0..100 overall, for the progress bar. */
  score: number;
  metrics: MetricResult[];
  tips: CoachingTip[];
  duration: number;
  crashes: number;
  lapTimes: number[];
  isPersonalBest: boolean;
}

/** One sample of the flight recorder (fixed 50 Hz). */
export interface FlightSample {
  t: number;
  px: number;
  py: number;
  pz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
  throttle: number;
  roll: number;
  pitch: number;
  yaw: number;
  agl: number;
  volts: number;
  armed: boolean;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LessonProgress {
  attempts: number;
  bestMedal: Medal;
  bestScore: number;
  /** Best total time for timed lessons (s). */
  bestTime: number | null;
  /** Consecutive passes, for the "N clean runs in a row" gates. */
  streak: number;
}
