/**
 * Contract for the campaign ("Operations"): what a mission is made of, and
 * what the mission logic tells the renderer, the HUD and the debrief.
 *
 * Pure data. Positions are world coordinates; headings follow the lesson
 * convention (radians about +Y, 0 = facing -Z, positive = turning left).
 *
 * The setting is fictional. Targets are vehicles and equipment; no people are
 * modelled anywhere in the game.
 */

import type { Box, Capsule, WindConfig } from '../sim/world';
import type { ResolvedLayout, SessionHud } from '../training/types';
import type { RadioScript, Speaker } from './radio';

/** What a line of the briefing lights up on the map while it is being said. */
export type MapShow = 'launch' | 'route' | 'targets' | 'drops' | 'sentries' | 'jammers';

/** A line of the briefing: plain words are Ops speaking; anyone else, or a line that points at the map, says so. */
export type BriefLine = string | { who: Speaker; text: string; show?: MapShow };

export function briefLine(l: BriefLine): { who: Speaker; text: string; show: MapShow | null } {
  return typeof l === 'string' ? { who: 'ops', text: l, show: null } : { who: l.who, text: l.text, show: l.show ?? null };
}

/** The campaign's three parts, by `MissionDef.act`. */
export const ACTS = ['Learning the valley', 'Keeping it supplied', 'The jammers'];

/** How much help the flight controller gives. Less help earns a bonus on the score. */
export type Assist = 'easy' | 'angle' | 'limit' | 'acro';

/** From most help to least. */
export const ASSIST_ORDER: Assist[] = ['easy', 'angle', 'limit', 'acro'];

export const ASSIST_INFO: Record<Assist, { label: string; multiplier: number; blurb: string }> = {
  easy: { label: 'Easy', multiplier: 1, blurb: 'Holds its height and levels itself: push to climb, let go to hover. The way to start. A real FPV quad does neither.' },
  angle: { label: 'Self-levelling', multiplier: 1.1, blurb: 'The quad levels itself when you let go, but the throttle is yours: nothing holds the height. A habit to drop before real flying.' },
  limit: { label: 'Acro with tilt limit', multiplier: 1.25, blurb: 'Rate mode, but the quad cannot tip past 55 degrees.' },
  acro: { label: 'Full acro', multiplier: 1.5, blurb: 'Rate mode with nothing held back, as real FPV quads are flown.' },
};

// ------------------------------------------------------------------ targets

export type TargetKind = 'truck' | 'car' | 'fuel' | 'crate' | 'dish' | 'mast';

/** Half extents of each kind of target (m): x across, y up, z along its heading. Used for drawing, colliding and hits alike. */
export const TARGET_SHAPE: Record<TargetKind, { hx: number; hy: number; hz: number }> = {
  truck: { hx: 1.25, hy: 1.5, hz: 3.6 },
  car: { hx: 0.9, hy: 0.75, hz: 2.1 },
  fuel: { hx: 1.3, hy: 1.4, hz: 3.2 },
  crate: { hx: 1.1, hy: 0.8, hz: 1.1 },
  dish: { hx: 1.6, hy: 2.2, hz: 1.6 },
  mast: { hx: 0.7, hy: 8, hz: 0.7 },
};

export interface TargetDef {
  id: string;
  kind: TargetKind;
  /** Short name for the HUD marker, e.g. "Fuel truck". */
  label: string;
  x: number;
  z: number;
  heading: number;
  /** When set, the target drives along these (x, z) points at `speed` m/s. */
  path?: { points: [number, number][]; speed: number; loop: boolean };
}

// ------------------------------------------------------------------ stages

/** A sphere of air to fly through. Small ones sit in windows and doorways. */
export interface CheckpointDef {
  x: number;
  z: number;
  /** Height of the centre above the ground (m). */
  agl: number;
  radius: number;
}

export interface DropDef {
  x: number;
  z: number;
  radius: number;
  label: string;
  /** What is set down here (kg). Left out: SUPPLY_MASS. */
  mass?: number;
}

/** What one delivery weighs when the operation does not say (kg): a first-aid pack, a radio battery. */
export const SUPPLY_MASS = 0.12;

/** Everything an operation asks the drone to carry at the start (kg). */
export function missionLoad(def: MissionDef): number {
  let kg = 0;
  for (const s of def.stages) if (s.type === 'deliver') for (const d of s.drops) kg += d.mass ?? SUPPLY_MASS;
  return kg;
}

/** Stages are done in order. Within a tag or strike stage the targets can be taken in any order. */
export type MissionStage =
  /** Fly through the checkpoints in order. */
  | { type: 'route'; text: string; checkpoints: CheckpointDef[] }
  /** Hold the camera's centre on each target, within range and in line of sight, until it is marked. */
  | { type: 'tag'; text: string; targets: string[] }
  /** Fly into each target. Every hit uses up the drone. */
  | { type: 'strike'; text: string; targets: string[] }
  /** Land inside each drop circle in order and come to rest. */
  | { type: 'deliver'; text: string; drops: DropDef[] }
  /** Land on the launch pad and disarm. */
  | { type: 'return'; text: string };

// ------------------------------------------------------------------ threats

/** Video-link jammer: noise rises toward the middle, and the link is lost if the drone stays near the core. */
export interface JammerDef {
  x: number;
  z: number;
  radius: number;
}

/** A watch post. A drone it can see for long enough is shot down. Terrain, buildings and trees block its view. */
export interface LookoutDef {
  x: number;
  z: number;
  /** Height of the observer above the ground (m). */
  height: number;
  range: number;
}

/** Tower a lookout stands on, and the mast of a jammer: both are solid. */
export const LOOKOUT_TOWER_RADIUS = 0.9;
export const JAMMER_MAST_HEIGHT = 12;
export const JAMMER_MAST_RADIUS = 0.3;

// ------------------------------------------------------------------ mission

export interface MissionDef {
  id: string;
  title: string;
  /** One line for the mission list. */
  summary: string;
  /** The guided first flight: flown in the Easy assist with step-by-step prompts. */
  tutorial?: boolean;
  /** Which part of the campaign it belongs to: 1, 2 or 3 (see `ACTS`). Left out: 1. */
  act?: number;
  briefing: BriefLine[];
  /** The operation's own radio lines; the general ones fill in for the rest. */
  radio?: RadioScript;
  launch: { x: number; z: number; heading: number };
  /** What the launch point is called on the plan screen. */
  launchName?: string;
  /** Other places the pilot may choose to launch from. The return stage, a fresh drone and the GPS all follow the choice. */
  launches?: { name: string; x: number; z: number; heading: number }[];
  /** Drones available, including the first. Losing one puts a fresh one on the launch pad. */
  drones: number;
  /** Seconds before the mission is called off. */
  timeLimit: number;
  /** A good time, for the time bonus (s). */
  parTime: number;
  quad?: string;
  wind?: WindConfig;
  sky?: string;
  targets: TargetDef[];
  stages: MissionStage[];
  jammers: JammerDef[];
  lookouts: LookoutDef[];
  /** Score for two stars and for three. Completing the mission is one star. */
  stars: [number, number];
}

// ------------------------------------------------------------------ runtime

export interface TargetState {
  def: TargetDef;
  x: number;
  /** Height of the target's base (ground). */
  y: number;
  z: number;
  heading: number;
  /** Still to be dealt with in the current stage. */
  active: boolean;
  /** Tagged, or destroyed. */
  done: boolean;
  destroyed: boolean;
  /** 0..1 while being tagged. */
  progress: number;
}

export interface OpsMarker {
  x: number;
  y: number;
  z: number;
  label: string;
  kind: 'tag' | 'strike' | 'drop' | 'checkpoint' | 'home';
  /** 0..1 for a tag in progress, otherwise 0. */
  progress: number;
}

/** Campaign-only HUD state, alongside the `SessionHud` the lessons already use. */
export interface OpsHud {
  score: number;
  dronesLeft: number;
  dronesTotal: number;
  /** 0..1: how close the lookouts are to shooting the drone down. */
  exposure: number;
  /** A lookout can see the drone right now. */
  seen: boolean;
  /** 1 = clean video link, 0 = lost. */
  signal: number;
  timeLeft: number;
  /** Supplies still on board (kg); 0 when the operation carries none. */
  load: number;
  /** What the pilot should be looking for now (at most six). */
  markers: OpsMarker[];
}

export type DroneLoss = 'crash' | 'jammed' | 'shotDown' | 'battery' | 'strike';

export type MissionEvent =
  | { type: 'explosion'; x: number; y: number; z: number; big: boolean }
  | { type: 'tagged'; id: string }
  | { type: 'checkpoint'; index: number }
  | { type: 'delivered'; index: number }
  | { type: 'droneLost'; reason: DroneLoss }
  | { type: 'score'; points: number; text: string }
  | { type: 'spotted' }
  | { type: 'stage'; index: number }
  /** The drone has started (on) or finished (off) flying itself back on its GPS. */
  | { type: 'rescue'; on: boolean };

export interface MissionResult {
  missionId: string;
  completed: boolean;
  failReason: string | null;
  score: number;
  /** 0 (failed) to 3. */
  stars: number;
  /** Mission clock at the end (s). */
  time: number;
  dronesLost: number;
  /** A lookout saw the drone at some point. */
  spotted: boolean;
  assist: Assist;
  /** Lines of the score sheet. */
  breakdown: { label: string; points: number }[];
  isBest: boolean;
}

/** The part of the world the mission logic needs. `World` satisfies it. */
export interface MissionWorld {
  heightAt(x: number, z: number): number;
  collide(x: number, y: number, z: number, r: number, out: { depth: number; nx: number; ny: number; nz: number }): boolean;
}

/** Solid parts a mission adds to the world: static targets, lookout towers, jammer masts. */
export interface MissionColliders {
  boxes: Box[];
  capsules: Capsule[];
}

export interface CampaignProgress {
  attempts: number;
  bestScore: number;
  bestStars: number;
  bestTime: number | null;
}

/** What the game loop needs from the mission logic. Implemented by `MissionSession`. */
export interface MissionRuntime {
  readonly def: MissionDef;
  /** Checkpoints (as 'checkpoint' gates) and pads (launch pad first, then drops), for the course renderer. */
  readonly layout: ResolvedLayout;
  readonly hud: SessionHud;
  readonly ops: OpsHud;
  readonly targets: TargetState[];
  /** Filled during `step`; the game reads and empties it every frame. */
  readonly events: MissionEvent[];
  result: MissionResult | null;
  readonly awaitingRespawn: boolean;
  /** The drone has lost its picture and is flying itself back on its GPS: the pilot's sticks are not in use. */
  readonly rescuing: boolean;
  /** Supplies still to be delivered, which the drone is carrying (kg). */
  readonly carried: number;
}

/** How far from the launch pad an operation takes the drone: the furthest checkpoint, target or drop (m, over the ground). */
export function missionReach(def: MissionDef): number {
  let far = 0;
  const see = (x: number, z: number): void => {
    const d = Math.hypot(x - def.launch.x, z - def.launch.z);
    if (d > far) far = d;
  };
  for (const t of def.targets) see(t.x, t.z);
  for (const s of def.stages) {
    if (s.type === 'route') for (const c of s.checkpoints) see(c.x, c.z);
    else if (s.type === 'deliver') for (const d of s.drops) see(d.x, d.z);
  }
  return far;
}
