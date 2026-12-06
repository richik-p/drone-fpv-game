/**
 * The curriculum, as data.
 *
 * Order and pass standards follow how FPV pilots are actually trained
 * (see research_notes/.../training_curriculum.md):
 *
 * - Acro (rate) mode from the first lesson. The help given to a beginner is an
 *   acro-trainer tilt limit that fades 25 -> 35 -> 45 degrees -> off. It never
 *   self-levels, so nothing has to be unlearned.
 * - Throttle and height first, then moving and stopping, then turns, then
 *   gates, then real conditions, then inverted flight, then pace.
 * - Whole-task drills: almost every lesson is take off, do the task, land,
 *   disarm. What changes from lesson to lesson is what is scored.
 * - Criterion gates, not hours: a stable hover, yaw without drift, a placed
 *   landing, circuits both ways, a figure eight, laps that match each other,
 *   and a final checkride flown with no tilt limit and no resets.
 * - Early lessons put the pilot back after a crash and count it. Later ones
 *   end the run, because on a real quad a crash is a walk and a repair.
 *
 * Geometry: the flying field is flat inside 110 m of the world origin. The
 * pilot starts on a pad at (0, 40) facing -Z ("north") with the field ahead.
 * +X is to the pilot's right ("east"). Every object and every intended flight
 * path stays inside the 110 m circle.
 *
 * Every threshold here is a starting value for playtesting, not a measured
 * standard: no published numeric tolerances exist for civilian FPV drills.
 */

import { BEGINNER_RATES } from '../sim/rates';
import type { WindConfig } from '../sim/world';
import type {
  GateDef,
  LessonDef,
  LessonLayout,
  MetricId,
  MetricSpec,
  PadDef,
  PylonDef,
  SpawnDef,
  StageDef,
  ZoneDef,
} from './types';

// ------------------------------------------------------------------ building blocks

const NORTH = 0;
const WEST = Math.PI / 2;
const SOUTH = Math.PI;
const EAST = -Math.PI / 2;
const NORTH_WEST = Math.PI / 4;
const NORTH_EAST = -Math.PI / 4;

/** Radius of the flat, obstacle-free flying field around the origin (m). */
export const LESSON_FIELD_RADIUS = 110;

const CALM: WindConfig = { speed: 0, heading: 0, gust: 0 };
const SPAWN: SpawnDef = { x: 0, z: 40, heading: NORTH };

function pad(radius: number, x = SPAWN.x, z = SPAWN.z): PadDef {
  return { x, z, radius };
}

function zone(x: number, z: number, agl: number, radius: number, halfHeight: number): ZoneDef {
  return { x, z, agl, radius, halfHeight };
}

function pylon(x: number, z: number, height = 4): PylonDef {
  return { x, z, height };
}

/** Beginner gate: 3.0 x 2.4 m opening, centre 2 m up. */
function bigGate(x: number, z: number, heading: number): GateDef {
  return { kind: 'square', x, z, heading, width: 3.0, height: 2.4, agl: 2.0 };
}

/** Race gate: 2.1 x 1.8 m opening, centre 1.8 m up. */
function raceGate(x: number, z: number, heading: number): GateDef {
  return { kind: 'square', x, z, heading, width: 2.1, height: 1.8, agl: 1.8 };
}

function hoop(x: number, z: number, heading: number, diameter = 2.4, agl = 2.2): GateDef {
  return { kind: 'round', x, z, heading, width: diameter, height: diameter, agl };
}

/** Two poles with the opening on the ground. */
function flags(x: number, z: number, heading: number, width = 4, height = 3): GateDef {
  return { kind: 'flags', x, z, heading, width, height, agl: height / 2 };
}

/** Air marker with no physical parts. The default covers heights from 0.5 m to 4.5 m. */
function marker(x: number, z: number, heading: number, width = 8, height = 4, agl = 2.5): GateDef {
  return { kind: 'checkpoint', x, z, heading, width, height, agl };
}

function layout(parts: Partial<LessonLayout>): LessonLayout {
  return { spawn: SPAWN, gates: [], pads: [pad(2)], zones: [], pylons: [], ...parts };
}

function m(id: MetricId, bronze: number, silver: number, gold: number): MetricSpec {
  return { id, thresholds: { bronze, silver, gold } };
}

type Setup = LessonDef['setup'];

/** Common flight setup. Lessons are always flown in acro on the 5-inch, in calm air unless they say otherwise. */
function setup(over: Setup): Setup {
  return { mode: 'acro', quad: 'freestyle5', wind: CALM, batteryUsed: 0, linkNoise: 0, ...over };
}

/** First lessons: tilt limit on, gentle rates, endless battery, guidance markers shown. */
function assisted(tiltLimit: number, gentleRates: boolean): Setup {
  return setup({
    acroTrainerLimit: tiltLimit,
    batteryDrain: false,
    guides: true,
    ...(gentleRates ? { rates: BEGINNER_RATES } : {}),
  });
}

/** Later lessons: no tilt limit, the pilot's own rates, a real battery, no guidance markers. */
function unassisted(over: Setup = {}): Setup {
  return setup({ acroTrainerLimit: 0, batteryDrain: true, guides: false, ...over });
}

// Shared courses -------------------------------------------------------------

// Oval flown anticlockwise (left turns). The start line is straight ahead of the pad.
const LEFT_OVAL = { start: [0, 10], far: [-10, -22], back: [-20, 10], near: [-10, 30] } as const;

function leftCircuitMarkers(): GateDef[] {
  return [
    marker(LEFT_OVAL.start[0], LEFT_OVAL.start[1], NORTH),
    marker(LEFT_OVAL.far[0], LEFT_OVAL.far[1], WEST),
    marker(LEFT_OVAL.back[0], LEFT_OVAL.back[1], SOUTH),
    marker(LEFT_OVAL.near[0], LEFT_OVAL.near[1], EAST),
  ];
}

function rightCircuitMarkers(): GateDef[] {
  return [
    marker(-LEFT_OVAL.start[0], LEFT_OVAL.start[1], NORTH),
    marker(-LEFT_OVAL.far[0], LEFT_OVAL.far[1], EAST),
    marker(-LEFT_OVAL.back[0], LEFT_OVAL.back[1], SOUTH),
    marker(-LEFT_OVAL.near[0], LEFT_OVAL.near[1], WEST),
  ];
}

function firstGatesCourse(): GateDef[] {
  return [bigGate(0, 10, NORTH), bigGate(-10, -25, WEST), bigGate(-20, 10, SOUTH), bigGate(-10, 30, EAST)];
}

// ------------------------------------------------------------------ stages

export const STAGES: StageDef[] = [
  {
    title: 'First contact',
    outcome: 'You can arm, lift off, set the quad back down and disarm.',
  },
  {
    title: 'Throttle and hover',
    outcome: 'You can hold a height and a position in acro, turn on the spot and land on a mark.',
  },
  {
    title: 'Forward flight and turns',
    outcome: 'You can fly out, turn in both directions and come back at a steady height.',
  },
  {
    title: 'Gates and lines',
    outcome: 'You can fly a gate course lap after lap without missing a gate or crashing.',
  },
  {
    title: 'Real conditions',
    outcome: 'You can cope with wind, a sagging battery and a poor video link.',
  },
  {
    title: 'Full acro',
    outcome: 'You can roll, flip, loop and dive with no tilt limit and recover every time.',
  },
  {
    title: 'Race pace and checkride',
    outcome: 'You can fly matching laps at speed and pass a readiness check for your first real pack.',
  },
];

// ------------------------------------------------------------------ lessons

export const LESSONS: LessonDef[] = [
  // ============================================================ 0 First contact
  {
    id: 'first-hop',
    stage: 0,
    title: 'First hop',
    summary: 'Arm, lift off, set it down, disarm.',
    briefing: [
      'The left stick is throttle (up and down) and yaw (side to side). The right stick is pitch and roll. Leave the right stick centred for this lesson.',
      'Pull the throttle to the bottom, then arm.',
      'Raise the throttle slowly until the quad lifts, and hold it about half a metre up. The hover point is near 30 percent throttle.',
      'Ease the throttle down until the quad is back on the pad, then disarm.',
      'A tilt limit of 25 degrees is on. It stops the quad tipping over, but it does not level the quad for you.',
    ],
    realWorld:
      'Arming with the throttle down and disarming the moment you land are the two habits that protect fingers and props on a real quad.',
    layout: layout({ pads: [pad(2.5)] }),
    objectives: [{ type: 'arm' }, { type: 'takeoff', agl: 0.5 }, { type: 'land', pad: 0 }, { type: 'disarm' }],
    metrics: [m('touchdownSpeed', 2.0, 1.2, 0.7), m('landingOffset', 2.0, 1.2, 0.6)],
    unlock: 'none',
    crashPolicy: 'respawn',
    timeLimit: 90,
    setup: assisted(25, true),
  },
  {
    id: 'low-hover',
    stage: 0,
    title: 'Low hover',
    summary: 'Hold a hover a metre or two off the ground.',
    briefing: [
      'Arm, lift off and climb straight to about one and a half metres. Do not linger close to the ground, where the air off the props makes the quad wobble.',
      'Stay inside the marked box for 10 seconds in total. It reaches from half a metre to two and a half metres up. Leaving it pauses the clock.',
      'Make a small throttle move, then wait to see what it did before making another.',
      'If the quad drifts, tap the right stick the opposite way and centre it again.',
      'Lower the throttle gently to land on the pad, then disarm.',
    ],
    realWorld:
      'The throttle has no spring and nothing on screen shows it directly, so height control is the first thing to learn and every later skill depends on it.',
    layout: layout({ pads: [pad(2.5)], zones: [zone(0, 40, 1.5, 3, 1)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 0.8 },
      { type: 'hover', zone: 0, seconds: 10, continuous: false },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('zoneTimePct', 50, 70, 85), m('touchdownSpeed', 2.0, 1.2, 0.7)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 120,
    setup: assisted(25, true),
  },

  // ============================================================ 1 Throttle and hover
  {
    id: 'hover-box',
    stage: 1,
    title: 'Hover box',
    summary: 'Stay inside a small box for 20 seconds without leaving it.',
    briefing: [
      'Take off and climb into the box above the pad. It is 3 metres across and 1.5 metres tall, centred 2 metres up.',
      'Stay inside for 20 seconds without a break. Leaving the box restarts the clock.',
      'Find the throttle position that holds the height and move it by millimetres from there.',
      'Fix drift early: a small tap of the right stick against the drift, then an equal tap back so the quad is level again.',
      'When the box is done, land on the pad and disarm.',
    ],
    realWorld:
      'A steady hover in acro is the first check in professional FPV courses. If you can hold a box, you can stop the quad wherever you need to.',
    layout: layout({ zones: [zone(0, 40, 2, 1.5, 0.75)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.3 },
      { type: 'hover', zone: 0, seconds: 20, continuous: true },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('altitudeRms', 0.45, 0.3, 0.18), m('positionRms', 0.95, 0.65, 0.4), m('throttleSmoothness', 60, 35, 20)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 150,
    setup: assisted(25, true),
  },
  {
    id: 'box-to-box',
    stage: 1,
    title: 'Box to box',
    summary: 'Move between two hover boxes and stop in each one.',
    briefing: [
      'Take off and hold the first box, above the pad, for 4 seconds.',
      'Push the right stick forward a little to tilt the nose down and move to the second box, 12 metres ahead. Add a touch of throttle as you tilt or the quad will sink.',
      'Before you reach the box, pull the right stick back past centre to stop, then level the quad. Hold the box for 4 seconds.',
      'Go back to the first box and hold it for 4 seconds. You can fly backwards or turn round with yaw.',
      'Land on the pad and disarm.',
    ],
    realWorld:
      'In acro the quad keeps whatever angle you gave it. Tilting, levelling and stopping on purpose is what makes forward flight something you control.',
    layout: layout({ zones: [zone(0, 40, 2, 1.75, 0.9), zone(0, 28, 2, 1.75, 0.9)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.2 },
      { type: 'hover', zone: 0, seconds: 4, continuous: true },
      { type: 'hover', zone: 1, seconds: 4, continuous: true },
      { type: 'hover', zone: 0, seconds: 4, continuous: true },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('time', 80, 55, 40), m('altitudeRms', 0.5, 0.35, 0.22), m('positionRms', 1.1, 0.8, 0.5)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 180,
    setup: assisted(35, true),
  },
  {
    id: 'turn-on-the-spot',
    stage: 1,
    title: 'Turn on the spot',
    summary: 'Yaw through a full turn while holding the hover box.',
    briefing: [
      'Take off and hover in the box above the pad.',
      'Move the left stick sideways to yaw. Turn through a full 360 degrees, either way, and stay in the box for at least 12 seconds without leaving it.',
      'Yaw slowly. The view swings round but the quad should stay where it is.',
      'When it drifts, remember that forward on the right stick is now wherever the camera is pointing.',
      'Land on the pad and disarm.',
    ],
    realWorld:
      'Controlled yaw without drift is a standard check before live flying. It shows you can fix your position from any heading, not only the one you took off on.',
    layout: layout({ zones: [zone(0, 40, 2, 1.5, 0.75)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.3 },
      { type: 'hover', zone: 0, seconds: 12, continuous: true, yawDeg: 360 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('positionRms', 0.95, 0.65, 0.4), m('altitudeRms', 0.45, 0.3, 0.2)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 150,
    setup: assisted(35, true),
  },
  {
    id: 'precision-landing',
    stage: 1,
    title: 'Precision landing',
    summary: 'Land on a small pad, take off again and land back home.',
    briefing: [
      'Take off and fly to the far pad, 12 metres ahead. Both pads are 2 metres across.',
      'Stop over the pad about a metre up. When the quad is steady, lower the throttle a little and let it sink.',
      'Add a touch of throttle just before it touches, then lower the throttle to zero once it is down.',
      'When it is still, take off again, fly back and land on the home pad the same way. Then disarm.',
      'You are scored on distance from the pad centre and on how fast the quad was sinking when it touched.',
    ],
    realWorld:
      'Every real flight ends with a landing, usually on a tired battery. A slow, placed touchdown saves props, arms and camera lenses.',
    layout: layout({ pads: [pad(1), pad(1, 0, 28)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.2 },
      { type: 'land', pad: 1 },
      { type: 'takeoff', agl: 1.2 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('landingOffset', 0.8, 0.5, 0.25), m('touchdownSpeed', 1.6, 1.0, 0.6)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 180,
    setup: assisted(35, true),
  },

  // ============================================================ 2 Forward flight and turns
  {
    id: 'out-and-back',
    stage: 2,
    title: 'Out and back',
    summary: 'Fly up the field, turn round a pole and come back to land.',
    briefing: [
      'Take off and climb to about 2 metres.',
      'Fly up the right-hand lane through the two markers. Hold a small forward tilt with the right stick and keep the height steady with the throttle.',
      'At the far end, turn left round the pole. Lead with yaw on the left stick and add a little left roll so the quad does not slide wide.',
      'Fly back down the left-hand lane through the two return markers, slow down, land on the pad and disarm.',
      'Each marker is 8 metres wide and covers heights from half a metre to 4.5 metres. Passing outside one is a miss and you must fly it again.',
    ],
    realWorld:
      'Out, turn, back and land is the shape of every real flight. The return leg is where beginners lose height and lose track of which way they are pointing.',
    layout: layout({
      gates: [marker(4, 28, NORTH), marker(4, 12, NORTH), marker(0, -7, WEST), marker(-4, 12, SOUTH), marker(-4, 28, SOUTH)],
      pylons: [pylon(0, 0)],
    }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.2 },
      { type: 'gates', order: [0, 1, 2, 3, 4], laps: 1 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('gatesMissed', 3, 1, 0), m('crashes', 2, 1, 0), m('time', 75, 52, 40)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 180,
    setup: assisted(35, false),
  },
  {
    id: 'circuit-left',
    stage: 2,
    title: 'Left-hand circuits',
    summary: 'Three laps round two poles, turning left.',
    briefing: [
      'Take off, fly through the start marker straight ahead, and fly three laps turning left round the two poles.',
      'On the straights, hold one height and a steady forward tilt.',
      'For each turn, yaw left and roll left together, and add throttle as you bank so the quad does not sink.',
      'Roll level as you come out of the turn. If the quad climbs on the way out, you left the extra throttle in.',
      'Lap timing starts when you cross the start marker, and each lap ends when you cross it again. After the third lap, land on the pad and disarm.',
    ],
    realWorld:
      'A circuit strings together straight flight, coordinated turns and height control. It is the pattern pilots fly to warm up on every pack.',
    layout: layout({ gates: leftCircuitMarkers(), pylons: [pylon(-10, -12), pylon(-10, 20)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.2 },
      { type: 'gates', order: [0, 1, 2, 3], laps: 3 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('gatesMissed', 3, 1, 0), m('crashes', 2, 1, 0), m('lapConsistency', 3.0, 1.5, 0.8)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 240,
    setup: assisted(45, false),
  },
  {
    id: 'circuit-right',
    stage: 2,
    title: 'Right-hand circuits',
    summary: 'The same circuit the other way round.',
    briefing: [
      'Take off, fly through the start marker straight ahead, and fly three laps turning right round the two poles.',
      'Yaw right and roll right together in each turn, with a little extra throttle while you are banked.',
      'Most pilots have a weaker direction. If this way feels worse than the left-hand circuit, this is the one to repeat.',
      'Keep the height the same on every lap. Pick a height on the first straight and come back to it after each turn.',
      'After the third lap, land on the pad and disarm.',
    ],
    realWorld:
      'Real flying spots do not let you choose which way to turn. Being equally comfortable both ways is part of every readiness check.',
    layout: layout({ gates: rightCircuitMarkers(), pylons: [pylon(10, -12), pylon(10, 20)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.2 },
      { type: 'gates', order: [0, 1, 2, 3], laps: 3 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('gatesMissed', 3, 1, 0), m('crashes', 2, 1, 0), m('lapConsistency', 3.0, 1.5, 0.8)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 240,
    setup: assisted(45, false),
  },
  {
    id: 'figure-eight',
    stage: 2,
    title: 'Figure eight',
    summary: 'Three eights round two poles, changing direction every half lap.',
    briefing: [
      'Take off and fly through the centre marker between the two poles, heading forward and to the left.',
      'Turn left round the left pole and come back through the centre heading forward and to the right. Then turn right round the right pole. That is one eight.',
      'The turn changes direction each time you cross the centre. Roll level as you cross, then roll and yaw the other way.',
      'Hold one height all the way round. Add throttle going into each turn and take it off coming out.',
      'Fly three eights, then land on the pad and disarm.',
    ],
    realWorld:
      'A clean figure eight in acro is the usual test of readiness for a real quad, because it needs all four stick axes working together in both directions.',
    layout: layout({
      gates: [marker(0, 5, NORTH_WEST), marker(-20, 5, SOUTH), marker(0, 5, NORTH_EAST), marker(20, 5, SOUTH)],
      pylons: [pylon(-12, 5), pylon(12, 5)],
    }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.2 },
      { type: 'gates', order: [0, 1, 2, 3], laps: 3 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('gatesMissed', 3, 1, 0), m('crashes', 2, 1, 0), m('lapConsistency', 2.5, 1.2, 0.6)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 240,
    setup: assisted(45, false),
  },

  // ============================================================ 3 Gates and lines
  {
    id: 'first-gates',
    stage: 3,
    title: 'First gates',
    summary: 'Three laps of a four-gate oval.',
    briefing: [
      'This course has four gates, each 3 metres wide and 2.4 metres tall. Fly three laps, turning left.',
      'Line up early. Point the nose at the gate with yaw, level the roll, and fly the last few metres straight.',
      'As soon as you are sure of the gate in front, look at the next one.',
      'Passing outside a gate is a miss and you must go round and fly it again. A crash puts you back on the ground before the last gate you passed.',
      'After the final lap, land on the pad and disarm.',
    ],
    realWorld:
      'A gate makes you put the quad through a chosen point at a chosen height. That is the same skill as threading a gap between trees.',
    layout: layout({ gates: firstGatesCourse() }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.2 },
      { type: 'gates', order: [0, 1, 2, 3], laps: 3 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('gatesMissed', 3, 1, 0), m('crashes', 3, 1, 0), m('time', 125, 90, 68)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 300,
    setup: assisted(45, false),
  },
  {
    id: 'flag-slalom',
    stage: 3,
    title: 'Flag slalom',
    summary: 'Weave up the field through five pairs of flags and back through five more.',
    briefing: [
      'Five pairs of flags run up the field, set alternately right and left. Fly between each pair, weaving from one to the next.',
      'At the top, turn left round the pole and weave back down through the second row.',
      'Use roll and yaw together to change direction, and keep the nose pointing where you are going.',
      'Hold one height and one throttle setting through the weave instead of cutting and punching.',
      'Passing outside a pair is a miss. After the last pair, land on the pad and disarm.',
    ],
    realWorld:
      'Quick, linked changes of direction at a constant height are what flying through trees or a tight track asks for.',
    layout: layout({
      gates: [
        flags(2.5, 24, NORTH),
        flags(-2.5, 12, NORTH),
        flags(2.5, 0, NORTH),
        flags(-2.5, -12, NORTH),
        flags(2.5, -24, NORTH),
        flags(-14.5, -24, SOUTH),
        flags(-9.5, -12, SOUTH),
        flags(-14.5, 0, SOUTH),
        flags(-9.5, 12, SOUTH),
        flags(-14.5, 24, SOUTH),
      ],
      pylons: [pylon(-6, -34)],
    }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.0 },
      { type: 'gates', order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], laps: 1 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('gatesMissed', 2, 1, 0), m('crashes', 2, 1, 0), m('time', 80, 58, 45)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 240,
    setup: assisted(45, false),
  },
  {
    id: 'clean-laps',
    stage: 3,
    title: 'Five clean laps',
    summary: 'Five laps of a race-size course with no tilt limit and no resets.',
    briefing: [
      'Six race-size gates, 2.1 by 1.8 metres. Fly five laps, turning left.',
      'The tilt limit is off from this lesson on. The quad will go as far over as you push it, so keep your inputs small.',
      'There are no resets. A crash ends the run. Fly at a pace you can repeat.',
      'You are scored on how close your lap times are to each other and on missed gates, not on speed.',
      'After the last lap, land on the pad and disarm.',
    ],
    realWorld:
      'Racers say consistency wins: five laps within a few tenths of each other beat one fast lap and a crash. On a real quad every crash is also a repair.',
    layout: layout({
      gates: [
        raceGate(0, 12, NORTH),
        raceGate(0, -18, NORTH),
        raceGate(-14, -36, WEST),
        raceGate(-30, -18, SOUTH),
        raceGate(-26, 8, SOUTH),
        raceGate(-12, 28, EAST),
      ],
    }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.0 },
      { type: 'gates', order: [0, 1, 2, 3, 4, 5], laps: 5 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('lapConsistency', 1.5, 0.8, 0.4), m('gatesMissed', 2, 1, 0)],
    unlock: 'bronze',
    crashPolicy: 'fail',
    timeLimit: 300,
    setup: unassisted(),
  },

  // ============================================================ 4 Real conditions
  {
    id: 'wind-and-gusts',
    stage: 4,
    title: 'Wind and gusts',
    summary: 'Hover, fly two circuits and land in a gusty crosswind.',
    briefing: [
      'A gusty wind of about 25 km/h is blowing across the field from your left. It is weaker near the ground and stronger higher up.',
      'Take off and hold the hover box for 10 seconds without leaving it. Lean into the wind with a little left roll and keep adjusting as it gusts.',
      'Then fly two left-hand circuits. Into the wind the quad slows down, with the wind behind it speeds up, and across the wind it drifts sideways. Aim upwind of each marker.',
      'Land on the pad and disarm. Expect the quad to slide downwind in the last metre, and hold a little tilt against it until it touches.',
    ],
    realWorld:
      'Real air is never still. Pilots who have only practised in calm conditions are caught out by drift on their first pack outdoors.',
    layout: layout({
      gates: leftCircuitMarkers(),
      pylons: [pylon(-10, -12), pylon(-10, 20)],
      pads: [pad(1.5)],
      zones: [zone(0, 40, 2.5, 2, 1)],
    }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.6 },
      { type: 'hover', zone: 0, seconds: 10, continuous: true },
      { type: 'gates', order: [0, 1, 2, 3], laps: 2 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('positionRms', 1.2, 0.85, 0.55), m('gatesMissed', 2, 1, 0), m('landingOffset', 1.2, 0.8, 0.4)],
    unlock: 'bronze',
    crashPolicy: 'fail',
    timeLimit: 240,
    // WindConfig.heading 0 blows toward +X: from the pilot's left as they face up the field.
    setup: unassisted({ wind: { speed: 7, heading: 0, gust: 0.6 } }),
  },
  {
    id: 'bring-it-home',
    stage: 4,
    title: 'Bring it home',
    summary: 'Fly a long loop on a half-used pack and land with charge to spare.',
    briefing: [
      'You take off with a pack that is already half used. Fly the long loop round the field twice, through the four markers, and land back on the pad.',
      'Watch the voltage. It drops when you add throttle and recovers when you ease off.',
      'Cruise at a moderate tilt and a steady throttle. Full throttle uses many times the current of a cruise.',
      'Do not stop to hover on the way. Hovering burns charge without covering ground.',
      'You must land with charge to spare. Less than 15 percent earns no medal, and if the pack runs flat the quad falls.',
    ],
    realWorld:
      'A LiPo taken too low is damaged for good, and a quad that runs out of battery away from you is a long walk or a lost quad. Landing with a reserve is a habit, not luck.',
    layout: layout({
      gates: [
        marker(35, -10, NORTH, 12, 8, 5),
        marker(-10, -85, WEST, 12, 8, 5),
        marker(-55, -30, SOUTH, 12, 8, 5),
        marker(-10, 20, EAST, 12, 8, 5),
      ],
    }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.5 },
      { type: 'gates', order: [0, 1, 2, 3, 0, 1, 2, 3], laps: 1 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('batteryReserve', 15, 22, 28), m('gatesMissed', 2, 1, 0), m('landingOffset', 1.6, 1.0, 0.5)],
    unlock: 'bronze',
    crashPolicy: 'fail',
    timeLimit: 240,
    setup: unassisted({ batteryUsed: 0.5 }),
  },
  {
    id: 'bad-video',
    stage: 4,
    title: 'Bad video',
    summary: 'Two laps of the gate oval through static and break-up.',
    briefing: [
      'The video link is poor on this flight. Expect static and break-up, as you would get behind trees or at the edge of range.',
      'Fly two laps of the four-gate oval and land on the pad.',
      'Fly slower than usual and keep your inputs small. Do not chase what you see in one noisy frame.',
      'If the picture goes for a moment, hold the sticks where they are. Most break-up clears in under a second.',
      'Land on the pad and disarm.',
    ],
    realWorld:
      'Video breaks up on every real flight sooner or later. Pilots who freeze or over-correct during break-up crash. Pilots who hold steady fly out of it.',
    layout: layout({ gates: firstGatesCourse() }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.2 },
      { type: 'gates', order: [0, 1, 2, 3], laps: 2 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('gatesMissed', 2, 1, 0), m('landingOffset', 1.6, 1.0, 0.5), m('stickSmoothness', 160, 110, 75)],
    unlock: 'bronze',
    crashPolicy: 'fail',
    timeLimit: 240,
    setup: unassisted({ linkNoise: 0.6 }),
  },

  // ============================================================ 5 Full acro
  {
    id: 'rolls-and-flips',
    stage: 5,
    title: 'Rolls and flips',
    summary: 'Three rolls and three flips in a row, with height to spare.',
    briefing: [
      'There is no tilt limit. Climb to 15 metres before you start, so there is room to recover.',
      'Roll: with the quad level, lower the throttle to about a quarter, push the right stick fully to one side, and centre it as the horizon comes back level. Then bring the throttle back up. Do three.',
      'Flip: the same, with the right stick fully forward or fully back. Do three.',
      'Keep the throttle low while the quad is upside down, or it will drive itself at the ground.',
      'A crash resets the count for the move you are on. When both are done, land on the pad and disarm.',
    ],
    realWorld:
      'Rolls and flips teach the throttle timing every inverted move needs, and they are how you learn to get back upright from any attitude.',
    layout: layout({}),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 15 },
      { type: 'trick', trick: 'roll', count: 3 },
      { type: 'trick', trick: 'flip', count: 3 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('crashes', 2, 1, 0), m('time', 150, 100, 70)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 300,
    setup: unassisted({ batteryDrain: false }),
  },
  {
    id: 'split-s',
    stage: 5,
    title: 'Split-S',
    summary: 'Reverse direction and lose height in one move, then fly the gate below.',
    briefing: [
      'Take off, climb, and fly up the field through the high marker, which sits about 16 metres up above the gate.',
      'Once through, roll upside down with a half roll on the right stick and cut the throttle to near zero.',
      'Pull the right stick back to bring the nose down through vertical and out to level. You are now lower and flying back the way you came.',
      'Add throttle as the nose comes up to level, and fly through the gate, which faces back toward the pad.',
      'Turn round, climb, and do it once more. Then land on the pad and disarm.',
    ],
    realWorld:
      'The split-S is the standard way to reverse direction and lose height at once, and the most common three-dimensional move on a race track.',
    layout: layout({ gates: [marker(0, 0, NORTH, 14, 10, 16), bigGate(0, 5, SOUTH)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 3 },
      { type: 'gates', order: [0], laps: 1 },
      { type: 'trick', trick: 'splitS', count: 1 },
      { type: 'gates', order: [1], laps: 1 },
      { type: 'gates', order: [0], laps: 1 },
      { type: 'trick', trick: 'splitS', count: 1 },
      { type: 'gates', order: [1], laps: 1 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('crashes', 3, 1, 0), m('gatesMissed', 3, 1, 0), m('time', 150, 110, 80)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 300,
    setup: unassisted({ batteryDrain: false }),
  },
  {
    id: 'power-loop',
    stage: 5,
    title: 'Power loop',
    summary: 'Fly through a gate, loop back over it and fly through it again.',
    briefing: [
      'Fly through the gate at a brisk pace.',
      'As you pass it, raise the throttle and pull the right stick back smoothly. The quad climbs, goes over on its back above the gate, and comes down behind it.',
      'Ease the throttle off over the top and keep pulling. Add throttle again as the nose comes round to level, lined up with the gate.',
      'Fly through the gate, loop over it again, and fly through it a third time.',
      'Then land on the pad and disarm.',
    ],
    realWorld:
      'The power loop teaches throttle control through a full rotation and how to judge where the quad will come out. Most freestyle moves build on it.',
    layout: layout({ gates: [bigGate(0, 8, NORTH)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.2 },
      { type: 'gates', order: [0], laps: 1 },
      { type: 'trick', trick: 'loop', count: 1 },
      { type: 'gates', order: [0], laps: 1 },
      { type: 'trick', trick: 'loop', count: 1 },
      { type: 'gates', order: [0], laps: 1 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('crashes', 3, 1, 0), m('gatesMissed', 3, 1, 0), m('time', 130, 90, 65)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 300,
    setup: unassisted({ batteryDrain: false }),
  },
  {
    id: 'gate-dive',
    stage: 5,
    title: 'Dive the gate',
    summary: 'Drop from a high marker through a gate near the ground, three times.',
    briefing: [
      'Climb and fly through the high marker, 14 metres up.',
      'Once through, lower the throttle and push the nose down to dive at the gate below. Steer with small roll and yaw inputs. The quad picks up speed quickly.',
      'Bring the throttle back in before the gate so that you fly through it level, not still sinking.',
      'Climb away, come round, and do it three times in all.',
      'Then land on the pad and disarm.',
    ],
    realWorld:
      'Diving a gap is how you come down from height onto a target without drifting past it. The pull-out is where the quad falls into its own prop wash, so it has to start early.',
    layout: layout({ gates: [marker(0, 12, NORTH, 12, 8, 14), bigGate(0, -4, NORTH)] }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 3 },
      { type: 'gates', order: [0, 1], laps: 1 },
      { type: 'gates', order: [0, 1], laps: 1 },
      { type: 'gates', order: [0, 1], laps: 1 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('crashes', 3, 1, 0), m('gatesMissed', 3, 1, 0), m('time', 150, 105, 78)],
    unlock: 'bronze',
    crashPolicy: 'respawn',
    timeLimit: 300,
    setup: unassisted({ batteryDrain: false }),
  },

  // ============================================================ 6 Race pace and checkride
  {
    id: 'race-pace',
    stage: 6,
    title: 'Race pace',
    summary: 'Three timed laps of a seven-gate course.',
    briefing: [
      'Seven gates, three laps, against the clock. The course turns right, with one kink to the left between the hoop and the flags.',
      'Fly the track in your head first, so you know which way you turn after every gate.',
      'Finish each turn before the gate, so that you pass through it already pointing at the next one.',
      'Keep one height. Climbing and sinking wastes thrust and time.',
      'A crash ends the run, and the three laps have to be close to each other as well as fast. After the last lap, land on the pad and disarm.',
    ],
    realWorld:
      'Racing uses the line and throttle control you have already built, at a pace where you have to look one gate ahead to keep up.',
    layout: layout({
      gates: [
        raceGate(0, 4, NORTH),
        raceGate(0, -30, NORTH),
        raceGate(16, -52, EAST),
        hoop(48, -36, SOUTH),
        flags(54, -8, SOUTH, 3.5, 3),
        raceGate(38, 22, WEST),
        raceGate(16, 22, WEST),
      ],
    }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.0 },
      { type: 'gates', order: [0, 1, 2, 3, 4, 5, 6], laps: 3 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [m('bestLap', 26, 19, 14.5), m('lapConsistency', 1.5, 0.8, 0.4), m('gatesMissed', 2, 1, 0)],
    unlock: 'bronze',
    crashPolicy: 'fail',
    timeLimit: 240,
    setup: unassisted(),
  },
  {
    id: 'checkride',
    stage: 6,
    title: 'Checkride',
    summary: 'The readiness check: hover, circuits both ways, a figure eight and a placed landing.',
    briefing: [
      'This is the readiness check for a first real pack. Full acro, no tilt limit, no resets.',
      'Arm, take off, and hold the hover box above the pad for 10 seconds while you yaw through a full turn.',
      'Fly a left-hand circuit, then a right-hand circuit, then a figure eight that joins the two. Each pair of flags is 6 metres apart. Every circuit starts through the pair straight ahead of the pad.',
      'Come back, land within a metre of the pad centre, and disarm.',
      'A crash ends the run. Fly it the way you would fly a quad you paid for.',
    ],
    realWorld:
      'Instructors describe the same standard: take off, hover, circuits both ways, a figure eight and a controlled landing, in acro, without a reset. Pass it three times in a row before you fly a real quad, and expect the first real packs to feel harder than this.',
    layout: layout({
      gates: [
        flags(0, 10, NORTH, 6, 4),
        flags(-10, -22, WEST, 6, 4),
        flags(-20, 10, SOUTH, 6, 4),
        flags(-10, 30, EAST, 6, 4),
        flags(10, -22, EAST, 6, 4),
        flags(20, 10, SOUTH, 6, 4),
        flags(10, 30, WEST, 6, 4),
      ],
      pads: [pad(1)],
      zones: [zone(0, 40, 2, 1.5, 0.75)],
    }),
    objectives: [
      { type: 'arm' },
      { type: 'takeoff', agl: 1.3 },
      { type: 'hover', zone: 0, seconds: 10, continuous: true, yawDeg: 360 },
      { type: 'gates', order: [0, 1, 2, 3], laps: 1 },
      { type: 'gates', order: [0, 4, 5, 6], laps: 1 },
      { type: 'gates', order: [0, 1, 2, 3, 0, 4, 5, 6], laps: 1 },
      { type: 'land', pad: 0 },
      { type: 'disarm' },
    ],
    metrics: [
      m('positionRms', 0.95, 0.65, 0.4),
      m('altitudeRms', 0.45, 0.3, 0.2),
      m('gatesMissed', 2, 1, 0),
      m('landingOffset', 0.8, 0.5, 0.25),
      m('touchdownSpeed', 1.6, 1.0, 0.6),
    ],
    unlock: 'bronze',
    crashPolicy: 'fail',
    timeLimit: 300,
    setup: unassisted(),
  },
];

// ------------------------------------------------------------------ lookups

export function lessonById(id: string): LessonDef | undefined {
  return LESSONS.find((l) => l.id === id);
}

export function lessonsInStage(stage: number): LessonDef[] {
  return LESSONS.filter((l) => l.stage === stage);
}

/** The lesson after this one in curriculum order, if any. */
export function nextLesson(id: string): LessonDef | undefined {
  const i = LESSONS.findIndex((l) => l.id === id);
  return i >= 0 ? LESSONS[i + 1] : undefined;
}
