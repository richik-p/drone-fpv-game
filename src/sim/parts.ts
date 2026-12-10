/**
 * The workshop's catalogue and the function that turns a choice of parts into
 * an aircraft the simulation can fly.
 *
 * A part never says "+10 % speed". A motor has a KV, a stator and a mass; a
 * propeller has a diameter, a pitch and a blade count; a pack has cells,
 * capacity and resistance. `buildQuad` works the flight model's numbers out of
 * those, and the bench (bench.ts) works the figures a player sees out of the
 * flight model. See specs/workshop-plan.md.
 *
 * PROVENANCE. Part figures are estimates of typical parts of each class, named
 * by specification and not by maker. The propulsion model is a DC motor
 * driving a propeller whose thrust and torque go with the square of its speed.
 * Its free constants are fitted, per size class, so that the stock loadout of
 * the two reference aircraft gives back exactly the aircraft the flight school
 * is calibrated on (FREESTYLE_5IN and TINY_WHOOP in params.ts). The other
 * airframes use the five-inch fit. tests/parts.test.ts checks behaviour, not
 * these inputs.
 *
 * CONTENT. Nothing here is or carries a weapon. Link parts set the game's own
 * rule for how far a clear picture reaches; they are not a radio model.
 */

import { AIR_DENSITY, DEFAULT_TOUGHNESS, FREESTYLE_5IN, GRAVITY, MOTOR_EFFICIENCY, TINY_WHOOP, contacts, xLayout, type QuadParams, type Toughness } from './params';

/** Bumped when a part's figures change, so a recording says which catalogue it was built from. */
export const CATALOGUE_VERSION = 2;

export type SlotId = 'arms' | 'motors' | 'props' | 'battery' | 'video' | 'aerial' | 'guard' | 'avionics' | 'payload';
export const SLOT_ORDER: SlotId[] = ['motors', 'props', 'battery', 'arms', 'guard', 'video', 'aerial', 'avionics', 'payload'];

export const SLOTS: Record<SlotId, { name: string; blurb: string }> = {
  motors: { name: 'Motors', blurb: 'KV and stator size set how fast the props turn and how hard they pull.' },
  props: { name: 'Props', blurb: 'Diameter, pitch and blades: thrust against current, grip against weight.' },
  battery: { name: 'Battery', blurb: 'Cells set the voltage, capacity the flight time, and all of it is weight.' },
  arms: { name: 'Arms', blurb: 'Thicker carbon survives more and weighs more.' },
  guard: { name: 'Protection', blurb: 'Guards and skids take knocks the airframe would not.' },
  video: { name: 'Video link', blurb: 'Transmit power buys range slowly; a digital link is clearer and later.' },
  aerial: { name: 'Aerials', blurb: 'A better aerial is range without the heat.' },
  avionics: { name: 'Avionics', blurb: 'What the flight controller can do depends on what it can sense.' },
  payload: { name: 'Payload', blurb: 'One mount. Whatever goes on it is carried everywhere.' },
};

export type AirframeId = 'freestyle5' | 'whoop75' | 'cine35' | 'racer5' | 'longrange7';
export const AIRFRAME_ORDER: AirframeId[] = ['freestyle5', 'whoop75', 'cine35', 'racer5', 'longrange7'];

export interface Part {
  id: string;
  slot: SlotId;
  /** Specification name, as a builder would say it. */
  name: string;
  /** One line: what it is and what it trades. */
  note: string;
  /** Grams. Motors and props: each of the four. */
  mass: number;
  motor?: { kv: number; statorD: number; statorH: number; /** Rotating mass (g) and its radius (mm). */ bell: number; bellR: number };
  prop?: { /** Inches. */ diameter: number; pitch: number; blades: number };
  pack?: { cells: number; mah: number; chem: 'lipo' | 'liion'; /** Ohm, whole pack with leads. */ resistance: number; /** Amps the pack is happy to give. */ amps: number; /** Length, width, height (mm). */ size: [number, number, number] };
  arms?: { thickness: 'light' | 'std' | 'heavy'; obstacle: number; ground: number; /** Factor on the frame's drag. */ drag: number };
  video?: { kind: 'analog' | 'digital'; /** Transmit power (mW). */ power: number; /** Factor on picture range beyond what power gives. */ reach: number; /** Electrical draw (W). */ watts: number; delayMs: number };
  aerial?: { kind: 'whip' | 'omni' | 'patch'; /** Factor on picture range. */ gain: number; /** Factor behind the pilot's station, for a directional aerial. */ back: number; drag: number };
  guard?: { kind: 'none' | 'guards' | 'bumpers' | 'ducts'; obstacle: number; ground: number; foliage: number; drag: number };
  avionics?: { /** Holds position on the Easy assist... */ posHold: boolean; /** ...within this height of the surface below (m); absent: at any height. */ posHoldMax?: number; /** Finds its own way back when the picture is lost. */ rescue: boolean; /** Measures the distance to what is under it. */ surface: boolean; watts: number };
  payload?: { kind: 'none' | 'cam' | 'camFull' | 'hook'; /** Factor on the distance a target can be marked from. */ tagRange: number; hook: boolean; drag: number };
}

// ---------------------------------------------------------------------------------- catalogue

function motor(id: string, name: string, note: string, mass: number, kv: number, statorD: number, statorH: number, bell: number, bellR: number): Part {
  return { id, slot: 'motors', name, note, mass, motor: { kv, statorD, statorH, bell, bellR } };
}
function prop(id: string, name: string, note: string, mass: number, diameter: number, pitch: number, blades: number): Part {
  return { id, slot: 'props', name, note, mass, prop: { diameter, pitch, blades } };
}
function pack(id: string, name: string, note: string, mass: number, cells: number, mah: number, chem: 'lipo' | 'liion', resistance: number, amps: number, size: [number, number, number]): Part {
  return { id, slot: 'battery', name, note, mass, pack: { cells, mah, chem, resistance, amps, size } };
}

const PART_LIST: Part[] = [
  // ----- motors, five-inch class
  motor('m2207-1750', '2207 · 1750 KV', 'Low KV: gentler, cooler, easier on the pack.', 34, 1750, 22, 7, 12, 13),
  motor('m2207-1950', '2207 · 1950 KV', 'The all-rounder for 6S.', 34, 1950, 22, 7, 12, 13),
  motor('m2207-2050', '2207 · 2050 KV', 'High KV: more rpm, more thrust, more amps.', 34, 2050, 22, 7, 12, 13),
  motor('m2306-1950', '2306 · 1950 KV', 'Shorter, lighter stator: quicker to change speed, a little less pull.', 31, 1950, 23, 6, 10.5, 13.5),
  // ----- motors, seven-inch
  motor('m2806-1300', '2806.5 · 1300 KV', 'Big stator, low KV: turns a 7-inch prop without strain.', 46, 1300, 28, 6.5, 17, 16),
  motor('m2806-1500', '2806.5 · 1500 KV', 'More rpm on the same stator: more thrust, shorter flights.', 46, 1500, 28, 6.5, 17, 16),
  motor('m2507-1200', '2507 · 1200 KV', 'Smaller and lighter: sips current, runs out of pull sooner.', 40, 1200, 25, 7, 14, 14.5),
  // ----- motors, 3.5-inch
  motor('m2006-1950', '2006 · 1950 KV', 'The usual 6S cinewhoop motor.', 19, 1950, 20, 6, 6.5, 12),
  motor('m2006-2250', '2006 · 2250 KV', 'Higher KV: lifts a heavy camera, drinks the pack.', 19, 2250, 20, 6, 6.5, 12),
  motor('m2004-1700', '2004 · 1700 KV', 'Thin stator, low KV: light and frugal, short on pull.', 15, 1700, 20, 4, 5, 12),
  // ----- motors, whoop
  motor('m0802-19000', '0802 · 19000 KV', 'The standard 1S whoop motor.', 1.9, 19000, 8, 2, 0.6, 4.6),
  motor('m0802-22000', '0802 · 22000 KV', 'Hotter wind: more punch, less flight time.', 1.9, 22000, 8, 2, 0.6, 4.6),
  motor('m0702-23000', '0702 · 23000 KV', 'Smaller stator: lightest, least torque.', 1.5, 23000, 7, 2, 0.45, 4.1),
  motor('m1002-18000', '1002 · 18000 KV', 'Bigger stator: holds its rpm under load, weighs more.', 2.6, 18000, 10, 2, 0.85, 5.6),

  // ----- props, five-inch
  prop('p51-43-3', '5.1 × 4.3 × 3', 'Three blades, medium pitch: the freestyle standard.', 3.9, 5.1, 4.3, 3),
  prop('p50-40-2', '5 × 4 × 2', 'Two light blades: spins up fast, less grip.', 2.9, 5.0, 4.0, 2),
  prop('p51-51-3', '5.1 × 5.1 × 3', 'High pitch: top speed and thrust, paid for in amps.', 4.3, 5.1, 5.1, 3),
  prop('p51-31-3', '5.1 × 3.1 × 3', 'Low pitch: smooth, fine on the throttle, runs out of speed early.', 3.8, 5.1, 3.1, 3),
  // ----- props, seven-inch
  prop('p70-35-2', '7 × 3.5 × 2', 'Long two-blade: the efficient cruise prop.', 8.2, 7.0, 3.5, 2),
  prop('p70-40-3', '7 × 4 × 3', 'Three blades: more thrust and grip, more current.', 11.5, 7.0, 4.0, 3),
  prop('p60-35-2', '6 × 3.5 × 2', 'A six-inch on the long arms: lighter and quicker, less lift.', 5.6, 6.0, 3.5, 2),
  // ----- props, 3.5-inch
  prop('p35-25-3', '3.5 × 2.5 × 3', 'Three blades in the duct: the standard.', 2.1, 3.5, 2.5, 3),
  prop('p35-28-5', '3.5 × 2.8 × 5', 'Five blades: more thrust in the same duct, more current.', 3.0, 3.5, 2.8, 5),
  prop('p35-20-3', '3.5 × 2 × 3', 'Low pitch: longer flights, less to give.', 1.9, 3.5, 2.0, 3),
  // ----- props, whoop
  prop('p40-3', '40 mm × 3', 'Three-blade 40 mm: the standard.', 0.25, 1.575, 1.0, 3),
  prop('p40-2f', '40 mm × 2 · flat', 'Two flat blades: easy on the motor, so it revs out and lasts. Slow.', 0.19, 1.575, 0.7, 2),
  prop('p40-3s', '40 mm × 3 · steep', 'Steeper blades: more speed down the corridor, more load on a small motor.', 0.26, 1.575, 1.3, 3),

  // ----- packs
  pack('b6s-850', '6S · 850 mAh', 'Small and light. Short flights.', 152, 6, 850, 'lipo', 0.052, 85, [58, 30, 37]),
  pack('b6s-1100', '6S · 1100 mAh', 'The racing pack: light, lively, soon empty.', 195, 6, 1100, 'lipo', 0.046, 110, [72, 34, 36]),
  pack('b6s-1300', '6S · 1300 mAh', 'The standard five-inch pack.', 230, 6, 1300, 'lipo', 0.042, 130, [76, 37, 38]),
  pack('b6s-1800', '6S · 1800 mAh', 'More capacity: longer in the air, heavier on the sticks.', 300, 6, 1800, 'lipo', 0.035, 160, [88, 38, 46]),
  pack('b6s-2200', '6S · 2200 mAh', 'A big pack: steady and long-legged, a lot to haul.', 365, 6, 2200, 'lipo', 0.03, 190, [104, 39, 48]),
  pack('b6s-3300', '6S · 3300 mAh', 'Big capacity with real current: heavy.', 520, 6, 3300, 'lipo', 0.024, 230, [135, 43, 50]),
  pack('b4s-1500', '4S · 1500 mAh', 'Two cells fewer: a third less voltage tames the whole aircraft.', 185, 4, 1500, 'lipo', 0.026, 140, [76, 36, 30]),
  pack('b6s-li3000', '6S Li-ion · 3000 mAh', 'Much more energy for the weight, but it cannot give current: sags hard on a punch.', 300, 6, 3000, 'liion', 0.15, 35, [72, 56, 38]),
  pack('b6s-li4000', '6S Li-ion · 4000 mAh', 'Long-range cells: cruise for ages, never ask for a punch.', 450, 6, 4000, 'liion', 0.115, 45, [76, 66, 44]),
  pack('b6s-li8000', '6S2P Li-ion · 8000 mAh', 'Two strings in parallel: enormous range, enormous weight.', 880, 6, 8000, 'liion', 0.06, 90, [150, 68, 44]),
  pack('b1s-300', '1S · 300 mAh', 'Lighter: livelier and shorter.', 8.4, 1, 300, 'lipo', 0.045, 12, [44, 11, 6]),
  pack('b1s-450', '1S · 450 mAh', 'The standard whoop cell.', 12.5, 1, 450, 'lipo', 0.035, 16, [60, 11, 6.5]),
  pack('b1s-550', '1S · 550 mAh', 'More capacity: a noticeable weight on a 30-gram aircraft.', 14.8, 1, 550, 'lipo', 0.031, 18, [62, 12, 7.5]),

  // ----- arms
  { id: 'arms-std', slot: 'arms', name: '5 mm arms', note: 'Standard carbon.', mass: 0, arms: { thickness: 'std', obstacle: 0, ground: 0, drag: 1 } },
  { id: 'arms-light', slot: 'arms', name: '4 mm arms', note: 'Thinner carbon: lighter, breaks sooner.', mass: -24, arms: { thickness: 'light', obstacle: -0.45, ground: -0.9, drag: 0.97 } },
  { id: 'arms-heavy', slot: 'arms', name: '6 mm arms', note: 'Thick carbon: takes a hit, and you carry it.', mass: 30, arms: { thickness: 'heavy', obstacle: 0.45, ground: 0.9, drag: 1.03 } },
  { id: 'whoop-std', slot: 'arms', name: 'Standard frame', note: 'One-piece ducted frame.', mass: 0, arms: { thickness: 'std', obstacle: 0, ground: 0, drag: 1 } },
  { id: 'whoop-light', slot: 'arms', name: 'Light frame', note: 'Thinner ducts: saves grams, cracks sooner.', mass: -0.9, arms: { thickness: 'light', obstacle: -0.5, ground: -1, drag: 0.98 } },

  // ----- protection
  { id: 'guard-none', slot: 'guard', name: 'None', note: 'Bare props.', mass: 0, guard: { kind: 'none', obstacle: 0, ground: 0, foliage: 0, drag: 0 } },
  { id: 'guard-props', slot: 'guard', name: 'Prop guards', note: 'Rings round the props: bounce off what would break you. Weight and drag.', mass: 46, guard: { kind: 'guards', obstacle: 1.5, ground: 0, foliage: 4, drag: 0.18 } },
  { id: 'guard-skids', slot: 'guard', name: 'Skids and bumpers', note: 'Landing skids and arm bumpers: forgives a hard arrival.', mass: 15, guard: { kind: 'bumpers', obstacle: 0.35, ground: 2.6, foliage: 0, drag: 0.03 } },
  { id: 'guard-ducts', slot: 'guard', name: 'Ducts (built in)', note: 'Part of the frame.', mass: 0, guard: { kind: 'ducts', obstacle: 0, ground: 0, foliage: 0, drag: 0 } },

  // ----- video link
  { id: 'vtx-a400', slot: 'video', name: 'Analog · 400 mW', note: 'Almost no delay; the picture gets noisy with distance.', mass: 9, video: { kind: 'analog', power: 400, reach: 1, watts: 3.2, delayMs: 15 } },
  { id: 'vtx-a800', slot: 'video', name: 'Analog · 800 mW', note: 'Twice the power for about 1.4 times the range.', mass: 15, video: { kind: 'analog', power: 800, reach: 1, watts: 6, delayMs: 15 } },
  { id: 'vtx-a1600', slot: 'video', name: 'Analog · 1.6 W', note: 'Four times the power to double the range. Heavy, hungry.', mass: 27, video: { kind: 'analog', power: 1600, reach: 1, watts: 11.5, delayMs: 15 } },
  { id: 'vtx-dll', slot: 'video', name: 'Digital low-latency · 500 mW', note: 'Clean picture that holds further out; a few milliseconds later.', mass: 22, video: { kind: 'digital', power: 500, reach: 1.25, watts: 6.5, delayMs: 22 } },
  { id: 'vtx-dhd', slot: 'video', name: 'Digital HD · 700 mW', note: 'The clearest, furthest picture, and the latest.', mass: 36, video: { kind: 'digital', power: 700, reach: 1.45, watts: 9.5, delayMs: 36 } },
  { id: 'vtx-w25', slot: 'video', name: 'Analog · 25 mW', note: 'Built into the board. Enough for a room.', mass: 0, video: { kind: 'analog', power: 25, reach: 1, watts: 0.45, delayMs: 15 } },
  { id: 'vtx-w200', slot: 'video', name: 'Analog · 200 mW', note: 'A separate transmitter: a lot more range, a gram and a half.', mass: 1.5, video: { kind: 'analog', power: 200, reach: 1, watts: 1.3, delayMs: 15 } },

  // ----- aerials
  { id: 'aerial-whip', slot: 'aerial', name: 'Whip', note: 'A wire. Weighs nothing, does little.', mass: 0, aerial: { kind: 'whip', gain: 1, back: 1, drag: 0 } },
  { id: 'aerial-omni', slot: 'aerial', name: 'Circular omni', note: 'Circular polarisation: more range all round.', mass: 8, aerial: { kind: 'omni', gain: 1.25, back: 1, drag: 0.012 } },
  { id: 'aerial-patch', slot: 'aerial', name: 'Ground patch', note: 'A directional aerial at your station: far more range in front of the pad, less behind it.', mass: 0, aerial: { kind: 'patch', gain: 1.75, back: 0.5, drag: 0 } },

  // ----- avionics
  { id: 'av-baro', slot: 'avionics', name: 'Barometer', note: 'Height hold: what the Easy assist flies on.', mass: 0, avionics: { posHold: false, rescue: false, surface: false, watts: 0 } },
  { id: 'av-gps', slot: 'avionics', name: 'GPS', note: 'On the Easy assist: let go of the stick and the drone stops and stays, and one that loses its picture to a jammer flies itself back out, once.', mass: 13, avionics: { posHold: true, rescue: true, surface: false, watts: 0.6 } },
  { id: 'av-flow', slot: 'avionics', name: 'Flow sensor and rangefinder', note: 'Sees the surface under it. On the Easy assist it holds position within 8 m of a floor, a roof or the ground, keeps its height over them, and stops its motors when held down after a landing. Blind high up.', mass: 6, avionics: { posHold: true, posHoldMax: 8, rescue: false, surface: true, watts: 0.4 } },

  // ----- payload
  { id: 'pay-none', slot: 'payload', name: 'Empty', note: 'Nothing on the mount.', mass: 0, payload: { kind: 'none', tagRange: 1, hook: false, drag: 0 } },
  { id: 'pay-cam', slot: 'payload', name: 'Action camera, stripped', note: 'A sharper eye: mark targets from a quarter further away.', mass: 38, payload: { kind: 'cam', tagRange: 1.25, hook: false, drag: 0.03 } },
  { id: 'pay-camfull', slot: 'payload', name: 'Action camera, full size', note: 'Mark targets from much further away. A brick on the roof.', mass: 126, payload: { kind: 'camFull', tagRange: 1.6, hook: false, drag: 0.09 } },
  { id: 'pay-hook', slot: 'payload', name: 'Cargo hook', note: 'Set supplies down from a low hover instead of landing. Supplies only.', mass: 24, payload: { kind: 'hook', tagRange: 1, hook: true, drag: 0.02 } },
];

export const PARTS: Record<string, Part> = Object.fromEntries(PART_LIST.map((p) => [p.id, p]));

export type Loadout = Record<SlotId, string>;

type Pool = [id: string, level: number][];

export interface Airframe {
  id: AirframeId;
  name: string;
  /** One line under the name. */
  tagline: string;
  /** Which fit of the propulsion model it uses. */
  family: 'five' | 'whoop';
  /** Motor to motor, diagonal (m). */
  wheelbase: number;
  /** Spread of the contact points and height of the airframe (m). */
  contactSpan: number;
  height: number;
  /** Shape for whoever draws it. */
  frame: QuadLook['frame'];
  ducted: boolean;
  /** Drag areas with nothing extra bolted on (m^2). */
  drag: { x: number; y: number; z: number };
  angularDrag: number;
  idle: number;
  toughness: Toughness;
  /** One arm (g), for the inertia. */
  armMass: number;
  /** The centre section as a box: length, width, height (m). */
  body: [number, number, number];
  /** Height of the pack's centre above the centre of mass (m). */
  packHeight: number;
  /** Frame, stack, camera, receiver, wiring: everything that is not a part (g). Set by calibration for the reference aircraft. */
  baseMass: number;
  /** What the stack draws with no video transmitter (W). Set by calibration for the reference aircraft. */
  basePower: number;
  /**
   * Share of electrical power that reaches the shaft with the stock motor at
   * the hover. Left out: the reference aircraft's, or the simulation's default.
   */
  motorEfficiency?: number;
  /** Highest level this airframe reaches. */
  maxLevel: number;
  /** Parts that fit, with the airframe level that opens each. The first of every slot is the stock part. */
  pool: Record<SlotId, Pool>;
  /** The reference aircraft the stock loadout reproduces, where there is one. */
  ref?: QuadParams;
  /** How the airframe itself is earned. */
  unlock: AirframeUnlock;
}

export type AirframeUnlock = { type: 'open' } | { type: 'operation'; id: string; text: string } | { type: 'level'; airframe: AirframeId; level: number; text: string };

const FIXED_GUARD: Pool = [['guard-ducts', 1]];
const NO_AVIONICS: Pool = [['av-baro', 1]];
const NO_PAYLOAD: Pool = [['pay-none', 1]];

export const AIRFRAMES: Record<AirframeId, Airframe> = {
  freestyle5: {
    id: 'freestyle5',
    name: 'Freestyle 5″',
    tagline: 'The all-rounder. Everything in the campaign can be flown on it.',
    family: 'five',
    wheelbase: 0.225,
    contactSpan: 0.225,
    height: 0.07,
    frame: 'freestyle',
    ducted: false,
    drag: { ...FREESTYLE_5IN.dragArea },
    angularDrag: FREESTYLE_5IN.angularDrag,
    idle: FREESTYLE_5IN.idle,
    toughness: { ...DEFAULT_TOUGHNESS },
    armMass: 20,
    body: [0.15, 0.045, 0.035],
    packHeight: 0.03,
    baseMass: 0,
    basePower: 0,
    maxLevel: 12,
    ref: FREESTYLE_5IN,
    unlock: { type: 'open' },
    pool: {
      motors: [['m2207-1950', 1], ['m2207-1750', 4], ['m2306-1950', 8], ['m2207-2050', 10]],
      props: [['p51-43-3', 1], ['p51-31-3', 3], ['p50-40-2', 6], ['p51-51-3', 10]],
      battery: [['b6s-1300', 1], ['b4s-1500', 2], ['b6s-1800', 5], ['b6s-1100', 8], ['b6s-2200', 11], ['b6s-li3000', 12]],
      arms: [['arms-std', 1], ['arms-heavy', 7], ['arms-light', 9]],
      guard: [['guard-none', 1], ['guard-skids', 2], ['guard-props', 4]],
      video: [['vtx-a400', 1], ['vtx-a800', 7], ['vtx-dll', 9], ['vtx-a1600', 11], ['vtx-dhd', 12]],
      aerial: [['aerial-whip', 1], ['aerial-omni', 5], ['aerial-patch', 11]],
      avionics: [['av-baro', 1], ['av-gps', 3], ['av-flow', 7]],
      payload: [['pay-none', 1], ['pay-cam', 6], ['pay-hook', 9], ['pay-camfull', 12]],
    },
  },
  whoop75: {
    id: 'whoop75',
    name: 'Whoop 75 mm',
    tagline: 'Thirty grams in ducts. Flies indoors, bounces off walls, learns you the sticks.',
    family: 'whoop',
    wheelbase: 0.075,
    contactSpan: 0.1,
    height: 0.035,
    frame: 'whoop',
    ducted: true,
    drag: { ...TINY_WHOOP.dragArea },
    angularDrag: TINY_WHOOP.angularDrag,
    idle: TINY_WHOOP.idle,
    toughness: { ...DEFAULT_TOUGHNESS },
    armMass: 0.5,
    body: [0.04, 0.03, 0.02],
    packHeight: -0.012,
    baseMass: 0,
    basePower: 0,
    // Tiny motors and props waste most of what they are given: this is what makes a whoop a six-minute aircraft.
    // (The reference whoop in params.ts keeps the default, and its older, weaker cell, so flights recorded on it re-fly as they were.)
    motorEfficiency: 0.33,
    maxLevel: 8,
    ref: TINY_WHOOP,
    unlock: { type: 'open' },
    pool: {
      motors: [['m0802-19000', 1], ['m0702-23000', 3], ['m1002-18000', 5], ['m0802-22000', 7]],
      props: [['p40-3', 1], ['p40-2f', 2], ['p40-3s', 6]],
      battery: [['b1s-450', 1], ['b1s-300', 2], ['b1s-550', 4]],
      arms: [['whoop-std', 1], ['whoop-light', 5]],
      guard: FIXED_GUARD,
      video: [['vtx-w25', 1], ['vtx-w200', 3]],
      aerial: [['aerial-whip', 1], ['aerial-patch', 8]],
      avionics: NO_AVIONICS,
      payload: NO_PAYLOAD,
    },
  },
  cine35: {
    id: 'cine35',
    name: 'Cinewhoop 3.5″',
    tagline: 'Ducted and calm. Built to carry a camera close to things and survive touching them.',
    family: 'five',
    wheelbase: 0.155,
    contactSpan: 0.21,
    height: 0.06,
    frame: 'cine',
    ducted: true,
    drag: { x: 0.0125, y: 0.02, z: 0.0105 },
    angularDrag: 1.1e-5,
    idle: 0.055,
    toughness: { obstacle: 4.6, ground: 6.5, foliage: 15 },
    armMass: 16,
    body: [0.12, 0.045, 0.035],
    packHeight: 0.03,
    baseMass: 228,
    basePower: 18.4,
    maxLevel: 10,
    unlock: { type: 'operation', id: 'open-house', text: 'Complete Open House' },
    pool: {
      motors: [['m2006-1950', 1], ['m2004-1700', 3], ['m2006-2250', 7]],
      props: [['p35-25-3', 1], ['p35-20-3', 2], ['p35-28-5', 6]],
      battery: [['b6s-1100', 1], ['b4s-1500', 2], ['b6s-850', 4], ['b6s-1300', 8]],
      arms: [['arms-std', 1], ['arms-heavy', 6], ['arms-light', 9]],
      guard: FIXED_GUARD,
      video: [['vtx-a400', 1], ['vtx-dll', 4], ['vtx-a800', 6], ['vtx-dhd', 9]],
      aerial: [['aerial-whip', 1], ['aerial-omni', 3], ['aerial-patch', 10]],
      avionics: [['av-baro', 1], ['av-gps', 2], ['av-flow', 3]],
      payload: [['pay-none', 1], ['pay-cam', 2], ['pay-camfull', 5], ['pay-hook', 8]],
    },
  },
  racer5: {
    id: 'racer5',
    name: 'Racer 5″',
    tagline: 'As little as possible between the motors. Very fast, very hot, and it breaks.',
    family: 'five',
    wheelbase: 0.215,
    contactSpan: 0.215,
    height: 0.05,
    frame: 'race',
    ducted: false,
    drag: { x: 0.009, y: 0.0185, z: 0.0068 },
    angularDrag: 1.8e-5,
    idle: 0.055,
    toughness: { obstacle: 2.15, ground: 5.2, foliage: 9 },
    armMass: 15,
    body: [0.11, 0.036, 0.026],
    packHeight: 0.024,
    baseMass: 185,
    basePower: 18.4,
    maxLevel: 10,
    unlock: { type: 'level', airframe: 'freestyle5', level: 5, text: 'Freestyle 5″ at level 5' },
    pool: {
      motors: [['m2207-2050', 1], ['m2306-1950', 2], ['m2207-1950', 4], ['m2207-1750', 6]],
      props: [['p51-51-3', 1], ['p50-40-2', 3], ['p51-43-3', 5], ['p51-31-3', 7]],
      battery: [['b6s-1100', 1], ['b6s-850', 3], ['b6s-1300', 5], ['b4s-1500', 8]],
      arms: [['arms-std', 1], ['arms-light', 4], ['arms-heavy', 8]],
      guard: [['guard-none', 1], ['guard-skids', 6]],
      video: [['vtx-a400', 1], ['vtx-dll', 7], ['vtx-a800', 9]],
      aerial: [['aerial-whip', 1], ['aerial-omni', 5], ['aerial-patch', 10]],
      avionics: NO_AVIONICS,
      payload: NO_PAYLOAD,
    },
  },
  longrange7: {
    id: 'longrange7',
    name: 'Long-range 7″',
    tagline: 'Long arms, slow props, a big pack. Slow to answer, and still flying when the others are home.',
    family: 'five',
    wheelbase: 0.31,
    contactSpan: 0.31,
    height: 0.075,
    frame: 'long',
    ducted: false,
    drag: { x: 0.0145, y: 0.03, z: 0.0112 },
    angularDrag: 7.0e-5,
    idle: 0.055,
    toughness: { obstacle: 2.4, ground: 5.5, foliage: 10 },
    armMass: 30,
    body: [0.17, 0.05, 0.04],
    packHeight: 0.034,
    baseMass: 300,
    basePower: 18.4,
    maxLevel: 10,
    unlock: { type: 'operation', id: 'eyes-on', text: 'Complete Eyes On' },
    pool: {
      motors: [['m2806-1300', 1], ['m2507-1200', 3], ['m2806-1500', 7]],
      props: [['p70-35-2', 1], ['p60-35-2', 4], ['p70-40-3', 6]],
      battery: [['b6s-2200', 1], ['b6s-li4000', 2], ['b6s-1800', 4], ['b6s-3300', 6], ['b6s-li8000', 9]],
      arms: [['arms-std', 1], ['arms-light', 5], ['arms-heavy', 7]],
      guard: [['guard-none', 1], ['guard-skids', 3]],
      video: [['vtx-a400', 1], ['vtx-a800', 2], ['vtx-dll', 5], ['vtx-a1600', 7], ['vtx-dhd', 9]],
      aerial: [['aerial-whip', 1], ['aerial-omni', 2], ['aerial-patch', 6]],
      avionics: [['av-baro', 1], ['av-gps', 2]],
      payload: [['pay-none', 1], ['pay-cam', 4], ['pay-hook', 5], ['pay-camfull', 8]],
    },
  },
};

/** The parts an airframe leaves the factory with. */
export function stockLoadout(airframe: AirframeId): Loadout {
  const pool = AIRFRAMES[airframe].pool;
  const out = {} as Loadout;
  for (const s of SLOT_ORDER) out[s] = pool[s][0]![0];
  return out;
}

/** The airframe level at which a part opens, or 0 if it does not fit this airframe. */
export function partLevel(airframe: AirframeId, slot: SlotId, id: string): number {
  for (const [pid, level] of AIRFRAMES[airframe].pool[slot]) if (pid === id) return level;
  return 0;
}

/** A slot with only one part that fits is not a choice: the workshop shows it as fixed. */
export function slotIsFixed(airframe: AirframeId, slot: SlotId): boolean {
  return AIRFRAMES[airframe].pool[slot].length < 2;
}

/** A loadout made valid for an airframe: unknown or ill-fitting parts fall back to stock. */
export function cleanLoadout(airframe: AirframeId, parts: Partial<Record<SlotId, string>> | null | undefined): Loadout {
  const out = stockLoadout(airframe);
  if (parts) for (const s of SLOT_ORDER) if (typeof parts[s] === 'string' && partLevel(airframe, s, parts[s]!) > 0) out[s] = parts[s]!;
  return out;
}

// ---------------------------------------------------------------------------------- finishes (cosmetic)

export interface Finish {
  id: string;
  name: string;
  /** Colour of the props and accents. */
  accent: number;
  level: number;
}

export const FINISHES: Finish[] = [
  { id: 'cyan', name: 'Signal cyan', accent: 0x19c8ff, level: 1 },
  { id: 'orange', name: 'Gate orange', accent: 0xff6a00, level: 2 },
  { id: 'lime', name: 'Lime', accent: 0x9be22a, level: 4 },
  { id: 'white', name: 'Bone white', accent: 0xe8ecef, level: 6 },
  { id: 'magenta', name: 'Magenta', accent: 0xff3d9a, level: 8 },
  { id: 'gold', name: 'Gold', accent: 0xf2c14e, level: 10 },
];

export function finishOf(id: string | null | undefined): Finish {
  return FINISHES.find((f) => f.id === id) ?? FINISHES[0]!;
}

// ---------------------------------------------------------------------------------- what a build is

/** What whoever draws the drone needs to know about a build. */
export interface QuadLook {
  airframe: AirframeId;
  frame: 'freestyle' | 'race' | 'long' | 'cine' | 'whoop';
  arms: 'light' | 'std' | 'heavy';
  /** Ducts that are part of the frame. */
  ducts: boolean;
  guards: 'none' | 'guards' | 'bumpers';
  blades: number;
  /** Pitch over diameter: how steep the blades are. */
  pitchRatio: number;
  /** Stator diameter and height (mm). */
  motor: { d: number; h: number };
  /** Length, width, height (m). */
  pack: { l: number; w: number; h: number; chem: 'lipo' | 'liion' };
  /** Height of the pack's centre above the centre of mass (m): below zero, it is slung under. */
  packHeight: number;
  video: 'analog' | 'digital';
  aerial: 'whip' | 'omni' | 'patch';
  gps: boolean;
  /** A flow sensor and rangefinder under the body. */
  flow?: boolean;
  payload: 'none' | 'cam' | 'camFull' | 'hook';
  accent: number;
}

/** The video link, as the game's own rule for the picture. Not a radio model. */
export interface LinkSpec {
  /** Distance from the pilot's station at which the picture starts to degrade, clear line of sight (m). */
  range: number;
  /** The same behind the station, for a directional aerial (m). */
  rangeBehind: number;
  /** Camera to goggles (ms). */
  delayMs: number;
  /** A digital link stays clean and then goes quickly; an analog one fades. */
  digital: boolean;
  /** Factor on the reach of the game's jammers (1 = as the mission is written). */
  jamScale: number;
}

export interface BuildFeatures {
  /** Easy assist holds position when the stick is let go. */
  posHold: boolean;
  /** ...up to this height above the surface below (m). A large number for a GPS, which has no such limit. */
  posHoldMax: number;
  /** Jammed, it flies itself back out, once per drone. */
  rescue: boolean;
  /** Height hold measures to roofs and floors, and the motors stop when held down after a landing. */
  surface: boolean;
  /** Factor on the distance a target can be marked from. */
  tagRange: number;
  /** Supplies can be set down from a low hover. */
  hook: boolean;
}

export interface BuildProblem {
  /** An error grounds the build; a warning is advice. */
  level: 'error' | 'warn';
  text: string;
}

export interface Build {
  airframe: AirframeId;
  parts: Loadout;
  finish: string;
  /** True when every part is the stock one. */
  stock: boolean;
  /** Short name of exactly this combination of parts, e.g. "freestyle5" or "freestyle5-3fa91c". */
  code: string;
  params: QuadParams;
  link: LinkSpec;
  features: BuildFeatures;
  look: QuadLook;
  problems: BuildProblem[];
  flyable: boolean;
  /** Where the weight is (g). */
  masses: { label: string; grams: number }[];
  /** What the four motors draw at full throttle once the pack has sagged, and what the pack likes to give (A). */
  fullCurrent: number;
  packAmps: number;
}

// ---------------------------------------------------------------------------------- the model

const TWO_PI = Math.PI * 2;
const INCH = 0.0254;
/**
 * How a prop's thrust and its torque per thrust go with pitch ratio and blade
 * count. Estimates, chosen so that hover power rises slowly with both (more
 * pitch and more blades are a little less efficient and pull a lot harder),
 * which is what builders find.
 */
const THRUST_PITCH = 0.85;
const THRUST_BLADES = 0.7;
const TORQUE_PITCH = 0.5;
const TORQUE_BLADES = 0.45;
/** Small props work at lower Reynolds numbers: torque per thrust rises as diameter falls. Estimate. */
const SMALL_PROP_LOSS = 0.25;
/** A duct adds static thrust and takes it back, with interest, at speed and in current. Estimates. */
const DUCT_THRUST = 1.06;
const DUCT_ADVANCE = 0.74;
const DUCT_TORQUE = 1.3;
/** Iron loss of the reference motor at its hover, as a share of shaft power. Estimate. */
const IRON_LOSS = 0.08;
/** Picture range of the reference five-inch link (m): where the game's static began before parts existed. */
const REF_RANGE = 320;
const REF_POWER = 400;

interface Fit {
  /** Reference prop: pitch ratio, blades, diameter (m). */
  pr: number;
  blades: number;
  d: number;
  /** Nominal inches to metres for this class: a "5.1-inch" prop is not exactly 5.1 inches. */
  inch: number;
  /** Thrust coefficient: T = cT rho n^2 D^4. */
  cT: number;
  /** Torque over thrust, per metre of diameter. */
  qOverT: number;
  /** Effective resistance of the reference motor (ohm), with its KV and stator volume. */
  r: number;
  kv: number;
  vol: number;
  tau: number;
  tauDownRatio: number;
  rotorInertia: number;
  inertia: { x: number; y: number; z: number };
  rotorDrag: number;
  advance: number;
  current: number;
  /** Iron loss per unit of stator volume and speed^1.5, and the efficiency the model gives the reference at its hover. */
  iron: number;
  efficiency: number;
  /** The reference aircraft's own efficiency. */
  refEfficiency: number;
}

interface Raw {
  mass: number;
  inertia: { x: number; y: number; z: number };
  maxThrust: number;
  maxOmega: number;
  torqueRatio: number;
  rotorInertia: number;
  tau: number;
  rotorDrag: number;
  advance: number;
  current: number;
  nominalVoltage: number;
  watts: number;
  d: number;
  /** Shaft power over electrical power at the hover, by the model (before the fit). */
  efficiency: number;
}

const UNIT_FIT: Fit = { pr: 1, blades: 3, d: 0.1295, inch: INCH, cT: 1, qOverT: 1, r: 1, kv: 1, vol: 1, tau: 1, tauDownRatio: 1.5, rotorInertia: 1, inertia: { x: 1, y: 1, z: 1 }, rotorDrag: 1, advance: 1, current: 1, iron: 0, efficiency: 1, refEfficiency: MOTOR_EFFICIENCY };

function need<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`parts: ${what}`);
  return v;
}

function partOf(id: string): Part {
  return need(PARTS[id], `no part "${id}"`);
}

/** The raw model: everything the fit scales, before the fit. */
function rawModel(af: Airframe, parts: Loadout, fit: Fit): Raw {
  const mo = need(partOf(parts.motors).motor, 'motor');
  const moPart = partOf(parts.motors);
  const pr = need(partOf(parts.props).prop, 'prop');
  const prPart = partOf(parts.props);
  const pk = need(partOf(parts.battery).pack, 'pack');
  const pkPart = partOf(parts.battery);

  // ----- mass
  let grams = af.baseMass + 4 * (moPart.mass + prPart.mass) + pkPart.mass;
  let extraWatts = 0;
  for (const s of SLOT_ORDER) {
    if (s === 'motors' || s === 'props' || s === 'battery') continue;
    const p = partOf(parts[s]);
    grams += p.mass;
    if (p.video) extraWatts += p.video.watts;
    if (p.avionics) extraWatts += p.avionics.watts;
  }
  const mass = grams / 1000;

  // ----- propulsion: a DC motor against a load that goes with the square of speed
  const D = pr.diameter * fit.inch;
  const pitchRatio = pr.pitch / pr.diameter;
  const volts = pk.cells * 4.0;
  let cT = fit.cT * Math.pow(pitchRatio / fit.pr, THRUST_PITCH) * Math.pow(pr.blades / fit.blades, THRUST_BLADES);
  let qOverT = fit.qOverT * Math.pow(pitchRatio / fit.pr, TORQUE_PITCH) * Math.pow(pr.blades / fit.blades, TORQUE_BLADES) * Math.pow(fit.d / D, SMALL_PROP_LOSS);
  let advance = fit.advance * pitchRatio;
  if (af.ducted && af.family === 'five') {
    // The whoop's ducts are already inside its own fit.
    cT *= DUCT_THRUST;
    qOverT *= DUCT_TORQUE;
    advance *= DUCT_ADVANCE;
  }
  const kT = (cT * AIR_DENSITY * D ** 4) / (TWO_PI * TWO_PI);
  const torqueRatio = qOverT * D;
  const kQ = kT * torqueRatio;
  const ke = 60 / (TWO_PI * mo.kv);
  const vol = mo.statorD * mo.statorD * mo.statorH;
  const r = fit.r * (fit.kv / mo.kv) ** 2 * (fit.vol / vol);
  const a = (kQ * r) / ke;
  const maxOmega = (-ke + Math.sqrt(ke * ke + 4 * a * volts)) / (2 * a);
  const maxThrust = kT * maxOmega * maxOmega;

  // ----- rotor: bell plus blades
  const rotorInertia = ((mo.bell / 1000) * (mo.bellR / 1000) ** 2 + (prPart.mass / 1000) * (D / 2) ** 2 * 0.25) * fit.rotorInertia;

  // ----- how quickly the motor follows a command, about the hover
  const hoverOmega = maxOmega * Math.sqrt(Math.min(1, (mass * GRAVITY) / (4 * maxThrust)));
  const tau = (rotorInertia / ((ke * ke) / r + 2 * kQ * hoverOmega)) * fit.tau;

  // ----- what the motor wastes at the hover: copper (the same for any KV on one stator) and iron (more for a big stator turning fast)
  const hoverShaft = kQ * hoverOmega ** 3;
  const hoverAmps = (kQ * hoverOmega * hoverOmega) / ke;
  const efficiency = hoverShaft / (hoverShaft + hoverAmps * hoverAmps * r + fit.iron * vol * Math.pow(hoverOmega, 1.5));

  // ----- inertia from where the weight is
  const arm = af.wheelbase / 2;
  const d = arm * Math.SQRT1_2;
  const guard = partOf(parts.guard);
  const end = (moPart.mass + prPart.mass + (guard.guard && guard.guard.kind === 'guards' ? guard.mass / 4 : 0)) / 1000;
  const armKg = af.armMass / 1000;
  const packKg = pkPart.mass / 1000;
  const [pl, pw, ph] = [pk.size[0] / 1000, pk.size[1] / 1000, pk.size[2] / 1000];
  const bodyKg = Math.max(0.2 * mass, mass - 4 * end - 4 * armKg - packKg);
  const [bl, bw, bh] = af.body;
  const hp = af.packHeight;
  const inertia = {
    x: (4 * end * d * d + (4 * armKg * d * d) / 3 + (packKg * (pl * pl + ph * ph)) / 12 + packKg * hp * hp + (bodyKg * (bl * bl + bh * bh)) / 12) * fit.inertia.x,
    y: (4 * end * arm * arm + (4 * armKg * arm * arm) / 3 + (packKg * (pl * pl + pw * pw)) / 12 + (bodyKg * (bl * bl + bw * bw)) / 12) * fit.inertia.y,
    z: (4 * end * d * d + (4 * armKg * d * d) / 3 + (packKg * (pw * pw + ph * ph)) / 12 + packKg * hp * hp + (bodyKg * (bw * bw + bh * bh)) / 12) * fit.inertia.z,
  };

  return {
    mass,
    inertia,
    maxThrust,
    maxOmega,
    torqueRatio,
    rotorInertia,
    tau,
    rotorDrag: (maxThrust / (maxOmega * (D / 2))) * fit.rotorDrag,
    advance,
    current: ((kQ * maxOmega ** 3) / volts) * fit.current,
    nominalVoltage: volts,
    watts: af.basePower + extraWatts,
    d: D,
    efficiency,
  };
}

/** Fit the model's free constants so an airframe's stock loadout gives its reference aircraft. Also sets the airframe's base mass and power. */
function calibrate(af: Airframe): Fit {
  const ref = need(af.ref, 'reference aircraft');
  const parts = stockLoadout(af.id);
  const mo = need(partOf(parts.motors).motor, 'motor');
  const pr = need(partOf(parts.props).prop, 'prop');
  const D = ref.propDiameter;
  const ke = 60 / (TWO_PI * mo.kv);
  const amps = (ref.torqueRatio * ref.maxThrust) / ke;
  const fit: Fit = {
    ...UNIT_FIT,
    pr: pr.pitch / pr.diameter,
    blades: pr.blades,
    d: D,
    inch: D / pr.diameter,
    cT: (ref.maxThrust * TWO_PI * TWO_PI) / (AIR_DENSITY * D ** 4 * ref.maxOmega ** 2),
    qOverT: ref.torqueRatio / D,
    r: (ref.nominalVoltage - ke * ref.maxOmega) / amps,
    kv: mo.kv,
    vol: mo.statorD * mo.statorD * mo.statorH,
    tauDownRatio: ref.motorTauDown / ref.motorTauUp,
    advance: ref.zeroThrustAdvance / (pr.pitch / pr.diameter),
    refEfficiency: af.motorEfficiency ?? ref.motorEfficiency ?? MOTOR_EFFICIENCY,
  };
  // Mass and power close on the reference by what the airframe itself weighs and draws.
  af.baseMass = 0;
  af.basePower = 0;
  let raw = rawModel(af, parts, fit);
  af.baseMass = ref.mass * 1000 - raw.mass * 1000;
  af.basePower = ref.idleCurrent * ref.nominalVoltage - raw.watts;
  raw = rawModel(af, parts, fit);
  fit.rotorInertia = ref.rotorInertia / raw.rotorInertia;
  fit.inertia = { x: ref.inertia.x / raw.inertia.x, y: ref.inertia.y / raw.inertia.y, z: ref.inertia.z / raw.inertia.z };
  fit.rotorDrag = ref.rotorDrag / raw.rotorDrag;
  fit.current = ref.maxMotorCurrent / raw.current;
  // The time constant depends on the rotor inertia, so it is fitted last.
  raw = rawModel(af, parts, fit);
  fit.tau = ref.motorTauUp / raw.tau;
  // Iron loss: a set share of shaft power for the reference motor at its hover. Then the model's efficiency there is the yardstick.
  const hoverOmega = ref.maxOmega * Math.sqrt((ref.mass * GRAVITY) / (4 * ref.maxThrust));
  const kQ = (ref.maxThrust / ref.maxOmega ** 2) * ref.torqueRatio;
  fit.iron = (IRON_LOSS * kQ * hoverOmega ** 3) / (fit.vol * Math.pow(hoverOmega, 1.5));
  raw = rawModel(af, parts, fit);
  fit.efficiency = raw.efficiency;
  return fit;
}

const FITS: Record<Airframe['family'], Fit> = {
  five: calibrate(AIRFRAMES.freestyle5),
  whoop: calibrate(AIRFRAMES.whoop75),
};

/** Rotor speed as a share of nominal at full throttle on a fresh pack, once the pack has sagged: the simulation's own battery, solved for its steady state. */
export function fullThrottleSag(p: QuadParams): number {
  const ocv = 4.17 * p.battery.cells;
  const eff = p.motorEfficiency ?? MOTOR_EFFICIENCY;
  let s = 1;
  for (let i = 0; i < 40; i++) {
    const volts = s * p.nominalVoltage;
    const mech = 4 * p.torqueRatio * p.maxThrust * s * s * p.maxOmega * s;
    const amps = p.idleCurrent + Math.min(mech / (eff * Math.max(volts, 1)), 4 * p.maxMotorCurrent);
    const v = Math.max(ocv * 0.55, ocv - amps * p.battery.resistance);
    s += (v / p.nominalVoltage - s) * 0.5;
  }
  return s;
}

/** What a part does that no figure on the spec sheet shows. */
export function partPerks(part: Part): { text: string; good: boolean }[] {
  const out: { text: string; good: boolean }[] = [];
  const av = part.avionics;
  if (av?.posHold) out.push({ text: av.posHoldMax ? `Position hold on the Easy assist, within ${av.posHoldMax} m of a surface` : 'Position hold on the Easy assist', good: true });
  if (av?.rescue) out.push({ text: 'Flies itself out of a jammer, once per drone (sentries can still see it)', good: true });
  if (av?.surface) {
    out.push({ text: 'Height hold follows roofs and floors', good: true });
    out.push({ text: 'Hold down after landing to stop the motors', good: true });
  }
  if (part.payload && part.payload.tagRange > 1) out.push({ text: `Mark targets from ${Math.round((part.payload.tagRange - 1) * 100)} % further`, good: true });
  if (part.payload?.hook) out.push({ text: 'Deliver from a low hover', good: true });
  if (part.video?.kind === 'digital') out.push({ text: 'Picture stays clean to the edge of range', good: true });
  if (part.aerial && part.aerial.back < 1) out.push({ text: `Behind the pad: ${Math.round((1 - part.aerial.gain * part.aerial.back) * 100)} % less range than a whip`, good: false });
  if (part.pack?.chem === 'liion') out.push({ text: 'Sags hard at full throttle', good: false });
  return out;
}

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

/** Short name of a combination of parts: the airframe alone for the stock build. Fits the `quad` column of the runs table. */
export function buildCode(airframe: AirframeId, parts: Loadout): string {
  const stock = stockLoadout(airframe);
  if (SLOT_ORDER.every((s) => parts[s] === stock[s])) return airframe;
  return `${airframe}-${hash(SLOT_ORDER.map((s) => parts[s]).join('|'))}`;
}

/**
 * Parts in, aircraft out. Pure: the same loadout always gives the same numbers.
 * Parts that do not fit the airframe are replaced by the stock ones first.
 */
export function buildQuad(airframe: AirframeId, loadout?: Partial<Record<SlotId, string>> | null, finish?: string | null): Build {
  const af = AIRFRAMES[airframe];
  const parts = cleanLoadout(airframe, loadout);
  const fit = FITS[af.family];
  const raw = rawModel(af, parts, fit);
  const stock = stockLoadout(airframe);
  const isStock = SLOT_ORDER.every((s) => parts[s] === stock[s]);

  const mo = partOf(parts.motors);
  const pr = partOf(parts.props);
  const pk = partOf(parts.battery);
  const arms = need(partOf(parts.arms).arms, 'arms');
  const guard = need(partOf(parts.guard).guard, 'guard');
  const video = need(partOf(parts.video).video, 'video');
  const aerial = need(partOf(parts.aerial).aerial, 'aerial');
  const avionics = need(partOf(parts.avionics).avionics, 'avionics');
  const payload = need(partOf(parts.payload).payload, 'payload');
  const pack = need(pk.pack, 'pack');
  const stockPack = need(partOf(stock.battery).pack, 'pack');

  // ----- drag: the frame, what is bolted to it, and a pack that sticks out further than the stock one
  const side = arms.drag * (1 + guard.drag + payload.drag + aerial.drag);
  const packFront = Math.max(0, (pack.size[1] * pack.size[2] - stockPack.size[1] * stockPack.size[2]) * 1e-6);
  const packSide = Math.max(0, (pack.size[0] * pack.size[2] - stockPack.size[0] * stockPack.size[2]) * 1e-6);
  const dragArea = {
    x: af.drag.x * side + packSide * 0.9,
    y: af.drag.y * (1 + guard.drag * 0.6),
    z: af.drag.z * side + packFront * 0.9,
  };

  const toughness: Toughness = {
    obstacle: Math.max(1.2, af.toughness.obstacle + arms.obstacle + guard.obstacle),
    ground: Math.max(3, af.toughness.ground + arms.ground + guard.ground),
    foliage: af.toughness.foliage + guard.foliage,
  };

  const span = af.contactSpan + (guard.kind === 'guards' ? 0.04 : 0);
  const sameAsRef = isStock && af.ref !== undefined;
  const params: QuadParams = {
    name: isStock && af.ref ? af.ref.name : `${af.name} · ${pk.name}`,
    mass: raw.mass,
    inertia: raw.inertia,
    motors: xLayout(af.wheelbase),
    propDiameter: raw.d,
    maxThrust: raw.maxThrust,
    maxOmega: raw.maxOmega,
    nominalVoltage: raw.nominalVoltage,
    torqueRatio: raw.torqueRatio,
    rotorInertia: raw.rotorInertia,
    motorTauUp: raw.tau,
    motorTauDown: raw.tau * fit.tauDownRatio,
    idle: af.idle,
    zeroThrustAdvance: raw.advance,
    dragArea,
    rotorDrag: raw.rotorDrag,
    angularDrag: af.angularDrag,
    contactPoints: contacts(span, af.height),
    maxMotorCurrent: raw.current,
    idleCurrent: raw.watts / raw.nominalVoltage,
    battery: { cells: pack.cells, capacityMah: pack.mah, resistance: pack.resistance },
  };
  // A motor that wastes more or less than the reference one at the hover, by the model, wastes the same share more or less in the simulation.
  const efficiency = Math.max(0.15, Math.min(0.88, fit.refEfficiency * (raw.efficiency / fit.efficiency)));
  if (!sameAsRef || efficiency !== (af.ref?.motorEfficiency ?? MOTOR_EFFICIENCY)) params.motorEfficiency = efficiency;
  // The reference aircraft leave toughness to the simulation's defaults; so does a stock build of one.
  if (!sameAsRef || toughness.obstacle !== DEFAULT_TOUGHNESS.obstacle || toughness.ground !== DEFAULT_TOUGHNESS.ground || toughness.foliage !== DEFAULT_TOUGHNESS.foliage) params.toughness = toughness;

  // ----- video link (a game rule)
  const refRange = af.family === 'whoop' ? REF_RANGE * Math.sqrt(25 / REF_POWER) * 1.6 : REF_RANGE;
  const refPower = af.family === 'whoop' ? 25 : REF_POWER;
  const reach = refRange * Math.sqrt(video.power / refPower) * video.reach;
  const range = reach * aerial.gain;
  const link: LinkSpec = {
    range,
    rangeBehind: reach * aerial.gain * aerial.back,
    delayMs: video.delayMs,
    digital: video.kind === 'digital',
    // A stronger link holds its picture a little closer to a jammer; none is immune.
    jamScale: Math.max(0.72, Math.min(1.12, Math.pow(refRange / range, 0.35))),
  };

  const problems: BuildProblem[] = [];
  const twr = (4 * raw.maxThrust) / (raw.mass * GRAVITY);
  if (twr < 1.6) problems.push({ level: 'error', text: `Too heavy to fly: ${twr.toFixed(1)} times its weight in thrust. It needs at least 1.6.` });
  else if (twr < 2.2) problems.push({ level: 'warn', text: `Barely enough thrust (${twr.toFixed(1)} : 1). It will fly, slowly, and stop badly.` });
  const sag = fullThrottleSag(params);
  const fullCurrent = Math.min((4 * raw.torqueRatio * raw.maxThrust * raw.maxOmega * sag ** 3) / ((params.motorEfficiency ?? MOTOR_EFFICIENCY) * sag * raw.nominalVoltage), 4 * raw.current);
  if (fullCurrent > pack.amps * 1.25) problems.push({ level: 'warn', text: `Full throttle asks ${Math.round(fullCurrent)} A of a pack that likes to give ${pack.amps} A. It will sag hard.` });

  const prop = need(pr.prop, 'prop');
  const motorSpec = need(mo.motor, 'motor');
  const look: QuadLook = {
    airframe,
    frame: af.frame,
    arms: arms.thickness,
    ducts: af.ducted,
    guards: guard.kind === 'guards' ? 'guards' : guard.kind === 'bumpers' ? 'bumpers' : 'none',
    blades: prop.blades,
    pitchRatio: prop.pitch / prop.diameter,
    motor: { d: motorSpec.statorD, h: motorSpec.statorH },
    pack: { l: pack.size[0] / 1000, w: pack.size[1] / 1000, h: pack.size[2] / 1000, chem: pack.chem },
    packHeight: af.packHeight,
    video: video.kind,
    aerial: aerial.kind,
    gps: avionics.rescue,
    flow: avionics.surface,
    payload: payload.kind,
    accent: finishOf(finish).accent,
  };

  const masses: Build['masses'] = [{ label: 'Frame and electronics', grams: af.baseMass + partOf(parts.arms).mass }];
  masses.push({ label: 'Motors', grams: 4 * mo.mass }, { label: 'Props', grams: 4 * pr.mass }, { label: 'Battery', grams: pk.mass });
  const extras = partOf(parts.guard).mass + partOf(parts.video).mass + partOf(parts.aerial).mass + partOf(parts.avionics).mass + partOf(parts.payload).mass;
  if (extras > 0) masses.push({ label: 'Everything else', grams: extras });

  return {
    airframe,
    parts,
    finish: finishOf(finish).id,
    stock: isStock,
    code: buildCode(airframe, parts),
    params,
    link,
    features: { posHold: avionics.posHold, posHoldMax: avionics.posHoldMax ?? 1e9, rescue: avionics.rescue, surface: avionics.surface, tagRange: payload.tagRange, hook: payload.hook },
    look,
    problems,
    flyable: !problems.some((p) => p.level === 'error'),
    masses,
    fullCurrent,
    packAmps: pack.amps,
  };
}

/** The look of a reference aircraft that was not built from parts: its stock build's. */
export function stockLook(airframe: AirframeId): QuadLook {
  return buildQuad(airframe).look;
}

// ---------------------------------------------------------------------------------- blueprints

export interface Blueprint {
  id: string;
  name: string;
  /** What it is for, in a line. */
  note: string;
  parts: Partial<Loadout>;
}

/** Ready-made builds for people who do not want to choose parts. Offered once every part in one is unlocked. */
export const BLUEPRINTS: Record<AirframeId, Blueprint[]> = {
  freestyle5: [
    { id: 'stock', name: 'Stock', note: 'As it left the bench.', parts: {} },
    { id: 'trainer', name: 'Trainer', note: 'A 4S pack and smooth props: half the thrust, twice the patience.', parts: { battery: 'b4s-1500', props: 'p51-31-3', guard: 'guard-skids' } },
    { id: 'bando', name: 'Close quarters', note: 'Guards and thick arms for flying through buildings.', parts: { guard: 'guard-props', arms: 'arms-heavy', props: 'p51-31-3' } },
    { id: 'scout', name: 'Scout', note: 'A camera, a bigger pack and more link for looking at things from further off.', parts: { payload: 'pay-cam', battery: 'b6s-1800', aerial: 'aerial-omni', video: 'vtx-a800' } },
    { id: 'hot', name: 'Hot rod', note: 'High KV, high pitch, small pack, thin arms.', parts: { motors: 'm2207-2050', props: 'p51-51-3', battery: 'b6s-1100', arms: 'arms-light' } },
  ],
  whoop75: [
    { id: 'stock', name: 'Stock', note: 'As it left the bench.', parts: {} },
    { id: 'feather', name: 'Feather', note: 'Light everything.', parts: { battery: 'b1s-300', props: 'p40-2f', motors: 'm0702-23000', arms: 'whoop-light' } },
    { id: 'brute', name: 'Brute', note: 'Big motors, steep blades, the big cell.', parts: { motors: 'm1002-18000', props: 'p40-3s', battery: 'b1s-550' } },
  ],
  cine35: [
    { id: 'stock', name: 'Stock', note: 'As it left the bench.', parts: {} },
    { id: 'eye', name: 'Camera ship', note: 'Full-size camera, five-blade props to carry it, a digital link to frame with.', parts: { payload: 'pay-camfull', props: 'p35-28-5', video: 'vtx-dll' } },
    { id: 'linger', name: 'Linger', note: 'Low pitch, thin stator: stays up.', parts: { props: 'p35-20-3', motors: 'm2004-1700', battery: 'b6s-1300' } },
  ],
  racer5: [
    { id: 'stock', name: 'Stock', note: 'As it left the bench.', parts: {} },
    { id: 'sprint', name: 'Sprint', note: 'The smallest pack and the thinnest arms.', parts: { battery: 'b6s-850', arms: 'arms-light' } },
    { id: 'tame', name: 'Tamed', note: 'Lower KV and medium pitch: a racer you can practise on.', parts: { motors: 'm2207-1750', props: 'p51-43-3', battery: 'b6s-1300' } },
  ],
  longrange7: [
    { id: 'stock', name: 'Stock', note: 'As it left the bench.', parts: {} },
    { id: 'far', name: 'Far side', note: 'Li-ion, GPS and all the link there is.', parts: { battery: 'b6s-li4000', avionics: 'av-gps', aerial: 'aerial-omni', video: 'vtx-a800' } },
    { id: 'mule', name: 'Mule', note: 'Three blades and a big LiPo to carry things.', parts: { props: 'p70-40-3', battery: 'b6s-3300', payload: 'pay-hook' } },
  ],
};
