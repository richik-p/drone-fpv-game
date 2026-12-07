/**
 * Physical parameters for the simulated airframes. All SI units.
 *
 * Body frame follows three.js: +X right, +Y up (thrust axis), -Z forward.
 *
 * PROVENANCE. Every airframe number in this file is an ESTIMATE of a typical
 * value for its class. None is a measurement of a specific aircraft and none
 * was read from a primary source: the research pass for this project could
 * not open papers or thrust-stand databases (see specs/design.md, "Where the
 * numbers come from"). What keeps the model honest is the test suite, which
 * checks behaviour a pilot would recognise (hover throttle, thrust-to-weight,
 * top speed, response time, endurance) rather than these inputs.
 *
 * The two exceptions, taken from the Betaflight firmware source by the
 * research pass: the motor order / spin directions (quad-X, props in) and
 * the 5.5 % DShot idle.
 *
 * For comparison, that research pass's own estimate for a 680 g 5-inch was:
 * inertia 1.4e-3 / 1.9e-3 / 2.9e-3 (roll / pitch / yaw; ours are higher at
 * 2.4e-3 / 2.9e-3 / 4.6e-3, the yaw value just above its 2.6-4.5e-3 range),
 * 15.7 N per motor, 3250 rad/s, torque ratio 0.015 m, motor lag 30/40 ms.
 * Because the controller derives its gains from these values, inertia changes
 * how hard the motors work, not how quickly the quad answers the sticks.
 */

export interface MotorLayout {
  /** Position in the body frame (m). */
  x: number;
  z: number;
  /** +1 if the prop spins counter-clockwise seen from above, -1 clockwise. */
  spin: 1 | -1;
}

export interface QuadParams {
  name: string;
  mass: number;
  /** Principal moments of inertia about body X (pitch), Y (yaw), Z (roll). kg m^2 */
  inertia: { x: number; y: number; z: number };
  motors: MotorLayout[];
  /** Prop diameter (m). */
  propDiameter: number;
  /** Static thrust of one motor at full throttle and nominal voltage (N). */
  maxThrust: number;
  /** Prop speed at full throttle and nominal voltage (rad/s). */
  maxOmega: number;
  /** Voltage at which maxThrust/maxOmega were specified (V). */
  nominalVoltage: number;
  /** Rotor drag torque to thrust ratio (m). */
  torqueRatio: number;
  /** Inertia of prop + motor bell (kg m^2). */
  rotorInertia: number;
  /** Motor + ESC first-order time constants (s). */
  motorTauUp: number;
  motorTauDown: number;
  /** Motor idle as a fraction of full command (Betaflight dshot_idle_value). */
  idle: number;
  /** Advance ratio J = v/(nD) at which the prop makes zero thrust. */
  zeroThrustAdvance: number;
  /** Quadratic drag areas Cd*A along body X, Y, Z (m^2). */
  dragArea: { x: number; y: number; z: number };
  /** Linear rotor (H-force) drag coefficient at full rotor speed (N s/m). */
  rotorDrag: number;
  /** Quadratic angular drag (N m s^2/rad^2). */
  angularDrag: number;
  /** Contact points used for collisions, body frame (m). */
  contactPoints: { x: number; y: number; z: number }[];
  /** Max peak current for a single motor at full throttle (A). */
  maxMotorCurrent: number;
  /** Avionics / VTX idle draw (A). */
  idleCurrent: number;
  battery: BatteryParams;
  /** Share of electrical power that reaches the shaft. Left out: MOTOR_EFFICIENCY. */
  motorEfficiency?: number;
  /**
   * How hard a knock the airframe survives (closing speed, m/s). Left out, the
   * simulation's own defaults apply (DEFAULT_TOUGHNESS): the reference
   * aircraft do not set it.
   */
  toughness?: Toughness;
}

export interface Toughness {
  /** Hardest hit on a wall, a trunk or the side of anything (m/s). */
  obstacle: number;
  /** Hardest arrival on the ground or on top of something (m/s). */
  ground: number;
  /** Fastest pass through the outer foliage of a tree (m/s). */
  foliage: number;
}

export const DEFAULT_TOUGHNESS: Toughness = { obstacle: 2.6, ground: 6, foliage: 10 };

/** Share of electrical power that reaches the shaft, for an aircraft that does not say. Estimate for a five-inch class motor and ESC. */
export const MOTOR_EFFICIENCY = 0.72;

export interface BatteryParams {
  cells: number;
  capacityMah: number;
  /** Total pack resistance incl. leads and connector (ohm). */
  resistance: number;
}

const SQRT1_2 = Math.SQRT1_2;

export function xLayout(wheelbase: number): MotorLayout[] {
  const d = (wheelbase / 2) * SQRT1_2;
  // Betaflight "props in" motor order: 1 rear-right, 2 front-right, 3 rear-left, 4 front-left.
  return [
    { x: d, z: d, spin: -1 },
    { x: d, z: -d, spin: 1 },
    { x: -d, z: d, spin: 1 },
    { x: -d, z: -d, spin: -1 },
  ];
}

export function contacts(wheelbase: number, height: number) {
  const d = (wheelbase / 2) * SQRT1_2 + 0.02;
  return [
    { x: d, y: -height * 0.4, z: d },
    { x: d, y: -height * 0.4, z: -d },
    { x: -d, y: -height * 0.4, z: d },
    { x: -d, y: -height * 0.4, z: -d },
    { x: d, y: height * 0.3, z: d },
    { x: d, y: height * 0.3, z: -d },
    { x: -d, y: height * 0.3, z: d },
    { x: -d, y: height * 0.3, z: -d },
    { x: 0, y: height * 0.9, z: 0 },
    { x: 0, y: -height * 0.5, z: 0 },
  ];
}

/** 5-inch freestyle quad, 6S 1300 mAh, 2207-class motors, ~9:1 thrust to weight. */
export const FREESTYLE_5IN: QuadParams = {
  name: '5" Freestyle 6S',
  mass: 0.68,
  inertia: { x: 0.0029, y: 0.0046, z: 0.0024 },
  motors: xLayout(0.225),
  propDiameter: 0.1295,
  maxThrust: 15.5,
  maxOmega: 3150,
  nominalVoltage: 24.0,
  torqueRatio: 0.0135,
  rotorInertia: 6.0e-6,
  motorTauUp: 0.03,
  motorTauDown: 0.045,
  idle: 0.055,
  zeroThrustAdvance: 0.95,
  dragArea: { x: 0.011, y: 0.021, z: 0.0085 },
  rotorDrag: 0.32,
  angularDrag: 2.0e-5,
  contactPoints: contacts(0.225, 0.07),
  maxMotorCurrent: 38,
  idleCurrent: 0.9,
  battery: { cells: 6, capacityMah: 1300, resistance: 0.042 },
};

/** 75 mm brushless whoop, 1S. Low mass, low authority, ducts: the indoor trainer. */
export const TINY_WHOOP: QuadParams = {
  name: '75mm Whoop 1S',
  mass: 0.032,
  inertia: { x: 1.6e-5, y: 2.8e-5, z: 1.6e-5 },
  motors: xLayout(0.075),
  propDiameter: 0.04,
  maxThrust: 0.3,
  maxOmega: 4700,
  nominalVoltage: 4.0,
  torqueRatio: 0.0058,
  rotorInertia: 3.5e-8,
  motorTauUp: 0.035,
  motorTauDown: 0.06,
  idle: 0.06,
  zeroThrustAdvance: 0.8,
  dragArea: { x: 0.0042, y: 0.0075, z: 0.0042 },
  rotorDrag: 0.03,
  angularDrag: 2.5e-7,
  contactPoints: contacts(0.1, 0.035),
  maxMotorCurrent: 4.2,
  idleCurrent: 0.25,
  battery: { cells: 1, capacityMah: 450, resistance: 0.075 },
};

export const QUAD_PRESETS: Record<string, QuadParams> = {
  freestyle5: FREESTYLE_5IN,
  whoop: TINY_WHOOP,
};

export const GRAVITY = 9.80665;
export const AIR_DENSITY = 1.225;
