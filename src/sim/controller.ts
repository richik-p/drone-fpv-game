/**
 * A compact Betaflight-style flight controller.
 *
 * Structure follows the real firmware: stick -> rate curve -> RC smoothing ->
 * rate PID with feedforward, D on measurement, I-term relax -> X mixer with
 * airmode. The gains are derived from the airframe so each preset behaves like
 * a quad that has been tuned, not like a generic arcade model.
 *
 * Pilot axis convention used everywhere in this file:
 *   roll  > 0 : roll right
 *   pitch > 0 : nose down (stick forward)
 *   yaw   > 0 : yaw right (clockwise seen from above)
 */

import type { QuadParams } from './params';
import { applyRates, DEFAULT_RATES, type RatesProfile } from './rates';

export type FlightMode = 'acro' | 'angle' | 'horizon';

export interface Sticks {
  roll: number;
  pitch: number;
  yaw: number;
  /** 0..1 */
  throttle: number;
}

export interface ControllerConfig {
  rates: RatesProfile;
  mode: FlightMode;
  /** Max tilt in angle mode (deg). */
  angleLimit: number;
  /** Angle-mode self-level gain (deg/s of rate per deg of error). */
  levelGain: number;
  /**
   * Acro trainer: in acro mode, stop the quad tilting past this angle (deg).
   * 0 disables it. Modelled on Betaflight's acro trainer (full rate-mode
   * handling inside the limit, a soft wall at the limit); the implementation
   * here is our own and was not checked against the firmware.
   */
  acroTrainerLimit: number;
  /** Scales the top of the throttle range (Betaflight throttle_limit_percent / 100). */
  throttleLimit: number;
  /** Throttle expo 0..1 around throttleMid. */
  throttleExpo: number;
  throttleMid: number;
  /**
   * RC smoothing cutoff (Hz). 0 = automatic, sized from the rate at which
   * stick samples arrive. Sticks reach the sim once per rendered frame, so
   * without smoothing a 60 fps display feeds the PID a 60 Hz staircase: the
   * flight path barely changes, but the motors are kicked every frame and the
   * pack drains measurably faster. See `smoothingCutoff` and design.md D-10.
   */
  rcSmoothingHz: number;
  /**
   * Height hold ("Easy"): the throttle stick asks for a climb or a descent and
   * the controller works the motors. Stick at half = hold this height, above =
   * climb, below = descend. Needs the vertical state passed to `update`, and is
   * meant to be used with angle mode. A game aid in the spirit of the height
   * hold on camera drones; it is not a model of any firmware's implementation.
   */
  altHold: boolean;
  /** Fastest climb and descent height hold will command (m/s). */
  climbRate: number;
  sinkRate: number;
  /**
   * Position hold, on top of height hold: with the roll and pitch stick let go
   * the aircraft brakes to a stop and stays where it stopped. Stands for what
   * a GPS module lets a flight controller do; a game aid, not a model of any
   * firmware's implementation.
   */
  posHold: boolean;
  /**
   * Position hold only works this close to the surface below (m). A GPS has
   * no such limit; a flow sensor reads the ground going by and loses it with
   * height. (A large number, not Infinity: the setting is stored as JSON.)
   */
  posHoldMaxAgl: number;
  /**
   * The aircraft can measure the distance to whatever is under it (a
   * rangefinder): height hold then keeps its distance from roofs and floors
   * as it does from the ground, at any stick position, not only when coming
   * down to land.
   */
  surfaceHold: boolean;
  /** After a landing, holding the climb stick down stops the motors. */
  landDisarm: boolean;
}

/** What height hold needs to know about the aircraft, in world terms. */
export interface VerticalState {
  /** Height of the airframe (m, world Y). */
  y: number;
  /** Vertical speed, up positive (m/s). */
  vy: number;
  /** Cosine of the tilt away from upright. */
  upY: number;
  onGround: boolean;
  /** Height of the ground or water under the quad and just ahead of it (world Y), whichever is higher. */
  floor: number;
  /** Height above the ground or water directly under the quad (m). */
  agl: number;
  /** Speed over the ground along the nose and to the right of it (m/s). */
  vForward: number;
  vRight: number;
}

export const DEFAULT_CONTROLLER_CONFIG: ControllerConfig = {
  rates: DEFAULT_RATES,
  mode: 'acro',
  angleLimit: 50,
  levelGain: 5,
  acroTrainerLimit: 0,
  throttleLimit: 1,
  throttleExpo: 0,
  throttleMid: 0.5,
  rcSmoothingHz: 0,
  altHold: false,
  climbRate: 4,
  sinkRate: 3,
  posHold: false,
  posHoldMaxAgl: 1e9,
  surfaceHold: false,
  landDisarm: false,
};

/** Half-width of the "hold" band around the middle of the throttle stick in height hold. */
export const ALT_HOLD_DEADBAND = 0.1;
/** In height hold the quad may be armed with the stick anywhere that does not ask for a climb. */
export const ALT_HOLD_ARM_MAX = 0.5 + ALT_HOLD_DEADBAND;
/** Height hold keeps at least this far above the ground while the stick is let go (m). */
export const ALT_HOLD_MIN_HEIGHT = 1.2;
/** Fastest climb height hold will make by itself to stay clear of rising ground (m/s). */
const ALT_HOLD_AVOID_RATE = 9;
/** Most the quad tilts in the Easy assist (deg). */
export const EASY_ANGLE_LIMIT = 30;
/**
 * Landing help in height hold. Below this height, while the pilot is holding
 * the descent, the controller takes the speed over the ground off and slows
 * the descent, so that a touchdown made while still moving does not tip the
 * quad over. Nothing like it exists on an FPV quad.
 */
const LANDING_HEIGHT = 3;
/** Tilt used to brake, per m/s of speed over the ground (deg), and the most of it (deg). */
const LANDING_BRAKE_GAIN = 7;
const LANDING_BRAKE_MAX = 22;
const GRAVITY = 9.80665;

const DEG = Math.PI / 180;

interface AxisState {
  i: number;
  dFilt: number;
  prevGyro: number;
  sp1: number;
  sp2: number;
  sp3: number;
  prevSp: number;
  spLp: number;
  ffFilt: number;
}

function newAxis(): AxisState {
  return { i: 0, dFilt: 0, prevGyro: 0, sp1: 0, sp2: 0, sp3: 0, prevSp: 0, spLp: 0, ffFilt: 0 };
}

interface AxisGains {
  kp: number;
  ki: number;
  kd: number;
  kff: number;
  limit: number;
}

export interface Attitude {
  /** Roll angle, right positive (rad). */
  roll: number;
  /** Pitch angle, nose down positive (rad). */
  pitch: number;
}

/** Position hold: stick inside this counts as let go; tilt per m/s of speed and per metre of drift (deg); most it will tilt (deg); below this speed it starts holding the spot (m/s). */
const POS_HOLD_STICK = 0.06;
const POS_HOLD_GAIN = 6;
const POS_HOLD_SPRING = 5;
const POS_HOLD_MAX = 24;
const POS_HOLD_SLOW = 1.5;

/** Closed-loop natural frequencies the gains are designed for (rad/s), and the most a loop may outrun its motors. */
const WN_RATE = 58;
const WN_YAW = 26;
const WN_TAU_MAX = 2.1;

export class FlightController {
  readonly config: ControllerConfig;
  private readonly params: QuadParams;
  private readonly axes: [AxisState, AxisState, AxisState] = [newAxis(), newAxis(), newAxis()];
  private readonly gains: [AxisGains, AxisGains, AxisGains];
  private readonly mixRoll: number[];
  private readonly mixPitch: number[];
  private readonly mixYaw: number[];
  private airmodeActive = false;
  private throttleFilt = 0;
  private inputRateHz = 150;
  /** Height being held (world Y), or null while the pilot is climbing or descending. */
  private holdY: number | null = null;
  private climbI = 0;
  /** Has left the ground since arming. Until then, a quad at rest stays at rest. */
  private flown = false;
  private offGround = 0;
  /** Position hold: how far the aircraft has drifted from where it stopped, along and across its heading (m). */
  private driftF = 0;
  private driftR = 0;
  /** Motors at idle because the quad is sitting on the ground in height hold. */
  landed = false;
  /** Collective throttle sent to the mixer this step, 0..1 (for the OSD). */
  throttleOut = 0;

  /** Smoothed rate setpoints (deg/s), exposed for OSD / analytics. */
  readonly setpoint = { roll: 0, pitch: 0, yaw: 0 };
  /**
   * The rate asked of the inner loop this step, before smoothing (deg/s, pilot
   * axes): from the sticks in rate mode, from the levelling in the assists.
   * Read by the export, which writes it as the command a learned policy would give.
   */
  readonly request = { roll: 0, pitch: 0, yaw: 0 };
  /** The collective throttle asked for this step, before smoothing, 0..1. */
  throttleRequest = 0;
  /** Last motor commands 0..1. */
  readonly motorOut = new Float64Array(4);
  /** True while any motor command is pinned at a limit. */
  saturated = false;

  constructor(params: QuadParams, config: Partial<ControllerConfig> = {}) {
    this.params = params;
    this.config = { ...DEFAULT_CONTROLLER_CONFIG, ...config };
    this.mixRoll = params.motors.map((m) => -Math.sign(m.x));
    this.mixPitch = params.motors.map((m) => Math.sign(m.z));
    this.mixYaw = params.motors.map((m) => m.spin);
    this.gains = this.deriveGains();
  }

  /**
   * Derive PID gains from the airframe. We compute the angular acceleration a
   * unit of mixer command produces at a reference throttle, then place the
   * closed-loop poles of (rate loop + first-order motor) where a well tuned
   * quad of that class sits.
   */
  private deriveGains(): [AxisGains, AxisGains, AxisGains] {
    const p = this.params;
    const cRef = 0.32;
    // d(thrust)/d(command) per motor at the reference command; thrust ~ c^2.
    const dT = 2 * p.maxThrust * cRef;
    let gRoll = 0;
    let gPitch = 0;
    let gYaw = 0;
    for (let i = 0; i < p.motors.length; i++) {
      const m = p.motors[i]!;
      gRoll += Math.abs(m.x) * dT;
      gPitch += Math.abs(m.z) * dT;
      gYaw += p.torqueRatio * dT;
    }
    gRoll /= p.inertia.z;
    gPitch /= p.inertia.x;
    gYaw /= p.inertia.y;
    const tau = p.motorTauUp;
    const design = (g: number, wn: number, zeta: number, ffFrac: number, limit: number): AxisGains => {
      const kp = (wn * wn * tau) / g;
      const kd = Math.max(0, 2 * zeta * wn * tau - 1) / g;
      return { kp, ki: kp * 7, kd, kff: ffFrac / g, limit };
    };
    // A loop cannot usefully be asked to be much faster than its motors: with
    // big, slow props the same bandwidth would need a derivative gain that is
    // all noise. Past wn * tau = WN_TAU_MAX the bandwidth comes down with the
    // motors, as a tuner would bring it down on a seven-inch. Both reference
    // aircraft are inside the limit, so their gains are untouched.
    const slow = Math.min(1, WN_TAU_MAX / (WN_RATE * tau));
    return [
      design(gRoll, WN_RATE * slow, 0.78, 0.55, 0.5),
      design(gPitch, WN_RATE * slow, 0.78, 0.55, 0.5),
      // Yaw has an order of magnitude less authority; the rotor reaction
      // torque gives it natural lead, so no D term (as in Betaflight defaults).
      design(gYaw, WN_YAW * slow, 0.5, 0.25, 0.4),
    ];
  }

  /** Tell the controller how often fresh stick samples arrive (Hz). */
  setInputRate(hz: number): void {
    if (Number.isFinite(hz) && hz > 0) this.inputRateHz = hz;
  }

  /**
   * Effective setpoint-smoothing cutoff (Hz).
   *
   * Betaflight sizes this filter as 0.375 x the RC link rate (rc.c). We use
   * the same rule with a 30 Hz floor: Betaflight's rule assumes a 150-500 Hz
   * radio link, and at a 60 Hz input rate it would put the filter at 22.5 Hz
   * and add about 5 ms to the stick response. The floor gives 3 ms of that
   * back for a little more motor ripple. Above 80 Hz input the two agree.
   */
  get smoothingCutoff(): number {
    const c = this.config.rcSmoothingHz;
    if (c > 0) return c;
    return Math.max(SMOOTHING_FLOOR_HZ, Math.min(SMOOTHING_CEIL_HZ, 0.375 * this.inputRateHz));
  }

  reset(): void {
    for (const a of this.axes) Object.assign(a, newAxis());
    this.airmodeActive = false;
    this.throttleFilt = 0;
    this.holdY = null;
    this.climbI = 0;
    this.landed = false;
    this.flown = false;
    this.offGround = 0;
    this.driftF = 0;
    this.driftR = 0;
    this.throttleOut = 0;
    this.throttleRequest = 0;
    this.motorOut.fill(0);
    this.setpoint.roll = this.setpoint.pitch = this.setpoint.yaw = 0;
    this.request.roll = this.request.pitch = this.request.yaw = 0;
  }

  /**
   * The numbers of the inner loop, for whoever builds this aircraft in another
   * simulator: the gains (pilot axes: roll, pitch, yaw), what each motor adds
   * for a unit of each, and the corner frequencies of its filters.
   */
  tuning(): { gains: { kp: number; ki: number; kd: number; kff: number; limit: number }[]; mix: { roll: number[]; pitch: number[]; yaw: number[] }; airmodeStart: number; dHz: number; relaxHz: number; ffHz: number; relaxThresholdDeg: number; iLimitShare: number; smoothingHz: number; pt3: number } {
    return {
      gains: this.gains.map((g) => ({ ...g })),
      mix: { roll: [...this.mixRoll], pitch: [...this.mixPitch], yaw: [...this.mixYaw] },
      airmodeStart: AIRMODE_START,
      dHz: D_HZ,
      relaxHz: RELAX_HZ,
      ffHz: FF_HZ,
      relaxThresholdDeg: RELAX_THRESHOLD_DEG,
      iLimitShare: I_LIMIT_SHARE,
      smoothingHz: this.smoothingCutoff,
      pt3: PT3_CORRECTION,
    };
  }

  /**
   * Mark airmode as already engaged. A quad that is in the air has, by
   * definition, been through the start threshold; use this when a flight
   * begins airborne (mid-air lesson starts, tests) so it is not left in the
   * on-the-pad state.
   */
  engageAirmode(): void {
    this.airmodeActive = true;
  }

  /** Throttle stick 0..1 -> motor throttle 0..1 after expo and limit. */
  throttleCurve(stick: number): number {
    const c = this.config;
    let t = Math.max(0, Math.min(1, stick));
    if (c.throttleExpo > 0) {
      const mid = c.throttleMid;
      const d = t - mid;
      const span = d > 0 ? 1 - mid : mid;
      const x = span > 0 ? d / span : 0;
      const shaped = x * (1 - c.throttleExpo) + x * x * x * c.throttleExpo;
      t = mid + shaped * span;
    }
    return t * c.throttleLimit;
  }

  /**
   * Height hold: turn the throttle stick into a climb rate, and the climb rate
   * into a collective throttle. Two loops, as on any height-holding multirotor:
   * height error -> wanted vertical speed -> wanted vertical acceleration,
   * then the thrust for that acceleration at the present tilt.
   */
  private holdHeight(dt: number, stick: number, v: VerticalState): number {
    const cfg = this.config;
    const p = this.params;
    const d = Math.max(0, Math.min(1, stick)) - 0.5;
    let cmd = 0;
    if (d > ALT_HOLD_DEADBAND) cmd = (d - ALT_HOLD_DEADBAND) / (0.5 - ALT_HOLD_DEADBAND);
    else if (d < -ALT_HOLD_DEADBAND) cmd = (d + ALT_HOLD_DEADBAND) / (0.5 - ALT_HOLD_DEADBAND);

    // On the ground: motors at idle until a climb is asked for. "Landed" is
    // entered by touching down while descending (or by never having left the
    // ground), and it latches, so the bounce of a touchdown does not turn
    // into a hover a hand's width up.
    if (!v.onGround) this.flown = true;
    // Off the ground for longer than a bounce while "landed" (slid off an edge, knocked into the air): fly again.
    this.offGround = v.onGround ? 0 : this.offGround + dt;
    if (this.landed) {
      if (cmd > 0 || this.offGround > 0.35) this.landed = false;
    } else if (v.onGround && (cmd < 0 || (!this.flown && cmd === 0))) {
      // (Not while a climb is asked for: on the pad that would put it back to "landed" on every other
      // tick, and the motors would only ever get half of what a take-off asks. An empty aircraft
      // scraped off the ground on that; one carrying anything did not.)
      this.landed = true;
    }
    if (this.landed) {
      this.holdY = null;
      this.climbI = 0;
      this.airmodeActive = false;
      return 0;
    }

    let vyWanted: number;
    if (cmd !== 0) {
      this.holdY = null;
      vyWanted = cmd > 0 ? cmd * cfg.climbRate : cmd * cfg.sinkRate;
      // Flare: the last few metres of a descent are taken slowly, whatever the stick asks.
      if (cmd < 0) vyWanted = Math.max(vyWanted, -(0.7 + Math.max(0, v.agl) * 1.1));
    } else {
      // Stick let go: hold the height the quad will have once it has stopped,
      // but never lower than a safe height over the ground it is flying toward.
      if (this.holdY === null) this.holdY = v.y + v.vy * 0.25;
      const lowest = v.floor + ALT_HOLD_MIN_HEIGHT;
      if (this.holdY < lowest) this.holdY = lowest;
      // Getting out of the way of rising ground may take a faster climb than the pilot's own.
      vyWanted = Math.max(-2, Math.min(ALT_HOLD_AVOID_RATE, (this.holdY - v.y) * 1.8));
    }

    const err = vyWanted - v.vy;
    this.climbI = Math.max(-6, Math.min(6, this.climbI + err * 5 * dt));
    const acc = Math.max(-7, Math.min(12, err * 5.5 + this.climbI));
    // Thrust along the body's up axis that gives that vertical acceleration at this tilt.
    const specific = (GRAVITY + acc) / Math.max(0.5, v.upY);
    const fraction = Math.max(0, (specific * p.mass) / (p.motors.length * p.maxThrust));
    const command = Math.sqrt(Math.min(1, fraction));
    const t = (command - p.idle) / (1 - p.idle);
    return Math.max(0.02, Math.min(cfg.throttleLimit, t));
  }

  /**
   * Run one control step.
   * @param gyro body rates in pilot axes (rad/s): [roll, pitch, yaw]
   * @param att  current attitude, only used by angle / horizon modes
   * @param vert vertical state, only used by height hold
   * @returns motor commands 0..1 (also stored in motorOut)
   */
  update(
    dt: number,
    sticks: Sticks,
    gyro: readonly [number, number, number],
    att: Attitude,
    armed: boolean,
    vert?: VerticalState,
  ): Float64Array {
    const out = this.motorOut;
    if (!armed) {
      this.reset();
      return out;
    }
    const cfg = this.config;
    const r = cfg.rates;

    // ----- rate setpoints (deg/s)
    let spRoll = applyRates(sticks.roll, r.roll, r.type);
    let spPitch = applyRates(sticks.pitch, r.pitch, r.type);
    const spYaw = applyRates(sticks.yaw, r.yaw, r.type);

    if (cfg.mode !== 'acro') {
      const lim = cfg.angleLimit;
      let rollWanted = sticks.roll * lim;
      let pitchWanted = sticks.pitch * lim;
      if (cfg.altHold && vert && sticks.throttle < 0.5 - ALT_HOLD_DEADBAND && vert.agl < LANDING_HEIGHT && !this.landed) {
        // Coming down to land: the nearer the ground, the less the sticks tilt it and the more it brakes itself.
        const k = 1 - Math.max(0, vert.agl) / LANDING_HEIGHT;
        const brake = (v: number): number => Math.max(-LANDING_BRAKE_MAX, Math.min(LANDING_BRAKE_MAX, -v * LANDING_BRAKE_GAIN)) * k;
        pitchWanted = pitchWanted * (1 - 0.8 * k) + brake(vert.vForward);
        rollWanted = rollWanted * (1 - 0.8 * k) + brake(vert.vRight);
      } else if (cfg.posHold && cfg.altHold && vert && !this.landed && !vert.onGround && vert.agl < cfg.posHoldMaxAgl && Math.abs(sticks.roll) < POS_HOLD_STICK && Math.abs(sticks.pitch) < POS_HOLD_STICK) {
        // Stick let go: brake, and once nearly stopped hold the spot against wind and drift.
        if (Math.hypot(vert.vForward, vert.vRight) < POS_HOLD_SLOW) {
          this.driftF += vert.vForward * dt;
          this.driftR += vert.vRight * dt;
        } else {
          this.driftF = 0;
          this.driftR = 0;
        }
        const hold = (v: number, drift: number): number => Math.max(-POS_HOLD_MAX, Math.min(POS_HOLD_MAX, -v * POS_HOLD_GAIN - drift * POS_HOLD_SPRING));
        pitchWanted = hold(vert.vForward, this.driftF);
        rollWanted = hold(vert.vRight, this.driftR);
      } else {
        this.driftF = 0;
        this.driftR = 0;
      }
      const rollErr = rollWanted - att.roll / DEG;
      const pitchErr = pitchWanted - att.pitch / DEG;
      const lvlRoll = rollErr * cfg.levelGain;
      const lvlPitch = pitchErr * cfg.levelGain;
      if (cfg.mode === 'angle') {
        spRoll = lvlRoll;
        spPitch = lvlPitch;
      } else {
        // Horizon: self-level near centre, pure rate at full deflection.
        const defl = Math.max(Math.abs(sticks.roll), Math.abs(sticks.pitch));
        const level = Math.max(0, 1 - defl * 1.35);
        spRoll = spRoll + (-att.roll / DEG) * cfg.levelGain * level;
        spPitch = spPitch + (-att.pitch / DEG) * cfg.levelGain * level;
      }
    }

    if (cfg.mode === 'acro' && cfg.acroTrainerLimit > 0) {
      // Clamp the rate so the tilt approaches the limit asymptotically and is
      // pushed back if it is already beyond it.
      const lim = cfg.acroTrainerLimit;
      const k = 7;
      const rollDeg = att.roll / DEG;
      const pitchDeg = att.pitch / DEG;
      spRoll = Math.max((-lim - rollDeg) * k, Math.min((lim - rollDeg) * k, spRoll));
      spPitch = Math.max((-lim - pitchDeg) * k, Math.min((lim - pitchDeg) * k, spPitch));
    }

    const cutoff = this.smoothingCutoff;
    let thr: number;
    if (cfg.altHold && vert) {
      thr = this.holdHeight(dt, sticks.throttle, vert);
      this.throttleFilt = thr;
      this.throttleRequest = thr;
    } else {
      const throttle = this.throttleCurve(sticks.throttle);
      this.throttleRequest = throttle;
      // Light throttle smoothing, equivalent to RC smoothing on the throttle channel.
      const kThr = 1 - Math.exp(-dt * 2 * Math.PI * cutoff);
      this.throttleFilt += (throttle - this.throttleFilt) * kThr;
      thr = this.throttleFilt;
    }
    this.throttleOut = thr;

    // Airmode engages once the throttle has first been raised, so the quad sits
    // calmly on the pad. The threshold is Betaflight's
    // airmode_start_throttle_percent = 25 (2025.12 CLI reference).
    if (!this.airmodeActive && thr > AIRMODE_START) this.airmodeActive = true;

    this.request.roll = spRoll;
    this.request.pitch = spPitch;
    this.request.yaw = spYaw;
    const sps = [spRoll * DEG, spPitch * DEG, spYaw * DEG];
    const u = [0, 0, 0];
    // Three cascaded first-order stages; each stage's corner is raised so the
    // cascade's -3 dB point lands on `cutoff` (1 / sqrt(2^(1/3) - 1) = 1.961).
    const kSmooth = 1 - Math.exp(-dt * 2 * Math.PI * cutoff * PT3_CORRECTION);
    const kD = 1 - Math.exp(-dt * 2 * Math.PI * D_HZ);
    const kRelax = 1 - Math.exp(-dt * 2 * Math.PI * RELAX_HZ);
    const kFf = 1 - Math.exp(-dt * 2 * Math.PI * FF_HZ);
    const relaxThreshold = RELAX_THRESHOLD_DEG * DEG;

    for (let k = 0; k < 3; k++) {
      const a = this.axes[k]!;
      const g = this.gains[k]!;
      // PT3 RC smoothing
      a.sp1 += (sps[k]! - a.sp1) * kSmooth;
      a.sp2 += (a.sp1 - a.sp2) * kSmooth;
      a.sp3 += (a.sp2 - a.sp3) * kSmooth;
      const sp = a.sp3;
      const rate = gyro[k]!;
      const err = sp - rate;

      // Feedforward on setpoint derivative
      const spDot = (sp - a.prevSp) / dt;
      a.prevSp = sp;
      a.ffFilt += (spDot - a.ffFilt) * kFf;

      // I-term relax: stop integrating while the setpoint is moving quickly
      a.spLp += (sp - a.spLp) * kRelax;
      const spHp = Math.abs(sp - a.spLp);
      const relax = Math.max(0, 1 - spHp / relaxThreshold);
      if (this.airmodeActive) {
        a.i += err * g.ki * dt * relax;
        const iLim = g.limit * I_LIMIT_SHARE;
        if (a.i > iLim) a.i = iLim;
        else if (a.i < -iLim) a.i = -iLim;
      } else {
        a.i = 0;
      }

      // D on measurement, low-passed
      const gDot = (rate - a.prevGyro) / dt;
      a.prevGyro = rate;
      a.dFilt += (gDot - a.dFilt) * kD;

      let sum = g.kp * err + a.i - g.kd * a.dFilt + g.kff * a.ffFilt;
      if (sum > g.limit) sum = g.limit;
      else if (sum < -g.limit) sum = -g.limit;
      u[k] = sum;
    }
    this.setpoint.roll = this.axes[0].sp3 / DEG;
    this.setpoint.pitch = this.axes[1].sp3 / DEG;
    this.setpoint.yaw = this.axes[2].sp3 / DEG;

    // ----- mixer
    const n = this.params.motors.length;
    let mixMin = Infinity;
    let mixMax = -Infinity;
    const mix = MIX_SCRATCH;
    // Before airmode engages, authority scales with throttle so nothing winds up on the ground.
    const authority = this.airmodeActive ? 1 : Math.min(1, thr / AIRMODE_START);
    for (let i = 0; i < n; i++) {
      const m =
        (u[0]! * this.mixRoll[i]! + u[1]! * this.mixPitch[i]! + u[2]! * this.mixYaw[i]!) * authority;
      mix[i] = m;
      if (m < mixMin) mixMin = m;
      if (m > mixMax) mixMax = m;
    }
    const range = mixMax - mixMin;
    let t = thr;
    let sat = false;
    if (range > 1) {
      const s = 1 / range;
      for (let i = 0; i < n; i++) mix[i] = mix[i]! * s;
      mixMin *= s;
      mixMax *= s;
      t = -mixMin;
      sat = true;
    } else if (this.airmodeActive) {
      if (t < -mixMin) t = -mixMin;
      else if (t > 1 - mixMax) t = 1 - mixMax;
    }
    const idle = this.params.idle;
    for (let i = 0; i < n; i++) {
      let c = t + mix[i]!;
      if (c < 0) {
        c = 0;
        sat = true;
      } else if (c > 1) {
        c = 1;
        sat = true;
      }
      out[i] = idle + (1 - idle) * c;
    }
    this.saturated = sat;
    return out;
  }
}

const MIX_SCRATCH: number[] = [0, 0, 0, 0];
/** Corner frequencies of the D-term, I-term-relax and feedforward filters (Hz); the setpoint movement that stops the I term (deg/s); the I term's share of an axis's limit. */
const D_HZ = 110;
const RELAX_HZ = 15;
const FF_HZ = 60;
const RELAX_THRESHOLD_DEG = 40;
const I_LIMIT_SHARE = 0.35;
const PT3_CORRECTION = 1 / Math.sqrt(Math.cbrt(2) - 1);
const SMOOTHING_FLOOR_HZ = 30;
/** Betaflight airmode_start_throttle_percent default (2025.12 CLI reference). */
const AIRMODE_START = 0.25;
const SMOOTHING_CEIL_HZ = 120;
