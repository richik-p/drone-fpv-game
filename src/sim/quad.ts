/**
 * The simulated aircraft: flight controller + motors + aerodynamics + rigid
 * body + battery + contacts. One call to `step` advances exactly one physics
 * tick. See specs/design.md ("Flight model") for the order of operations.
 */

import { Quaternion, Vector3 } from 'three';
import { Battery } from './battery';
import { ALT_HOLD_ARM_MAX, FlightController, type ControllerConfig, type Sticks, type VerticalState } from './controller';
import { AIR_DENSITY, DEFAULT_TOUGHNESS, GRAVITY, MOTOR_EFFICIENCY, type QuadParams, type Toughness } from './params';
import type { ContactOut, FoliageOut, SimWorld } from './world';

export interface EffectToggles {
  propWash: boolean;
  groundEffect: boolean;
  batterySag: boolean;
  wind: boolean;
}

export type CrashReason = 'obstacle' | 'ground' | 'flipped' | 'battery' | 'water' | 'tree' | null;

/** What the quad ran into, for whoever draws and sounds it. */
export type ImpactSurface = 'ground' | 'hard' | 'tree' | 'water';

/**
 * Something the airframe touched this step. The simulation only reports it;
 * dust, leaves, splashes and sounds are made elsewhere.
 *  - impact: a knock against the ground, a wall or a trunk (hard or light)
 *  - brush:  passing through foliage (repeats while it lasts)
 *  - splash: meeting the water
 */
export interface QuadEvent {
  type: 'impact' | 'brush' | 'splash';
  surface: ImpactSurface;
  x: number;
  y: number;
  z: number;
  /** Unit vector away from what was hit. */
  nx: number;
  ny: number;
  nz: number;
  /** Closing speed for an impact, speed through the leaves or into the water otherwise (m/s). */
  speed: number;
  /** This is the hit that broke the quad. */
  crash: boolean;
  /** Index of the tree for trunks and foliage, else -1. */
  tag: number;
}

// ----- foliage (thresholds chosen by flying into trees: tests/crash.test.ts)
/** Radius of the airframe as the leaves see it (m). */
const FOLIAGE_PROBE = 0.16;
/** Depth into a crown, as a fraction of its radius, at which the foliage is at its thickest. */
const FOLIAGE_FULL = 0.5;
/** Drag in the thickest foliage: a rate (1/s) plus a part that grows with speed (1/m). */
const FOLIAGE_DRAG = 1.2;
const FOLIAGE_DRAG2 = 0.22;
/** How hard twigs knock the airframe about (rad/s^2 per m/s of speed, in the thickest foliage). */
const FOLIAGE_KNOCK = 8;
/** Faster than this through foliage and the props do not survive (m/s). */
export const FOLIAGE_BREAK_SPEED = 10;
/** Deeper than this fraction of the crown's radius are boughs, not twigs... */
export const FOLIAGE_CORE = 0.6;
/** ...and hitting those faster than this breaks the quad (m/s). */
export const FOLIAGE_CORE_SPEED = 3.5;
/** A wreck falling through a crown is slowed this much (1/s in the thickest foliage). */
const FOLIAGE_WRECK_DRAG = 1.6;

// ----- water
/** The underside of the frame is this far below the centre of mass (m). */
const HULL_BELOW = 0.03;
/** Depth of immersion at which the whole airframe is under (m). */
const HULL_HEIGHT = 0.09;
/** Underside this deep and the motors are in the water: the flight is over (m). */
export const WATER_DROWN = 0.045;
/** Meeting the surface faster than this, or sinking into it faster than WATER_SLAP_SINK, breaks the quad (m/s). */
export const WATER_SLAP_SPEED = 9;
export const WATER_SLAP_SINK = 3;
/** Ground this close under the surface is a wet shore, not water (m). */
const WATER_MIN_DEPTH = 0.12;
/** Share of the wreck's weight the water carries. The rest sinks it. */
const WATER_BUOYANCY = 0.88;
/** Drag on a submerged wreck: a rate (1/s) plus a part that grows with speed (1/m). */
const WATER_DRAG = 3.2;
const WATER_DRAG2 = 5;
const WATER_SPIN_DRAG = 7;
/** Lift on a hull skimming the surface (1/m, times horizontal speed squared). */
const WATER_PLANE = 1.6;
/** Events kept if nobody reads them. */
const MAX_EVENTS = 24;

/** Multiplier on the Cheeseman-Bennett term (1 = single rotor). Estimate. */
export const GE_GAIN = 3;
/** Largest thrust gain ground effect may give. Estimate. */
export const GE_CAP = 0.35;
/** Height of the rotor plane above the airframe origin (m). */
export const ROTOR_HEIGHT = 0.02;
const TWO_PI = Math.PI * 2;

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Small deterministic PRNG so runs are reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Quad {
  readonly params: QuadParams;
  readonly fc: FlightController;
  readonly battery: Battery;

  // ----- state
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  readonly quat = new Quaternion();
  /** Angular velocity in the body frame (rad/s). */
  readonly omega = new Vector3();
  readonly motorOmega = new Float64Array(4);
  readonly motorThrust = new Float64Array(4);
  /** Accumulated prop rotation for rendering (rad). */
  readonly propAngle = new Float64Array(4);
  time = 0;

  armed = false;
  crashed = false;
  crashReason: CrashReason = null;
  /**
   * Extra mass carried at the centre of mass (kg): supplies on a delivery.
   * The game sets it between ticks; a fresh drone starts with none. The flight
   * controller is not told: like a real one, it finds the aircraft heavier.
   */
  load = 0;

  readonly effects: EffectToggles = { propWash: true, groundEffect: true, batterySag: true, wind: true };

  // ----- telemetry (read-only for the rest of the game)
  /** True if any contact point touched terrain this step. */
  onGround = false;
  /** True if any contact point touched a collider this step. */
  touchingObstacle = false;
  /** True if a contact point is resting on top of a hard collider (a roof, a floor slab, a vehicle) this step. */
  supported = false;
  /** 0..1 how deep the quad is in its own wake. */
  propWash = 0;
  /** Speed relative to the air (m/s). */
  airspeed = 0;
  /** Specific force in g. */
  gForce = 1;
  /** Height above the terrain under the quad (m). */
  agl = 0;
  /** Largest normal impact speed seen since the last reset (m/s). */
  maxImpact = 0;
  /** Normal speed of the most recent impulse contact (m/s), 0 if none this step. */
  lastImpact = 0;
  /** Roll (right +) and pitch (nose down +) in rad. */
  readonly attitude = { roll: 0, pitch: 0 };
  /** Body rates in pilot axes (deg/s). */
  readonly gyroDeg = { roll: 0, pitch: 0, yaw: 0 };
  /** 0..1: how thick the foliage around the quad is (0 = clear air). */
  foliage = 0;
  /** 0..1: how much of the airframe is under water. */
  submerged = 0;
  /**
   * Knocks, brushes and splashes since the list was last emptied. The game
   * reads and empties it every frame; left alone it keeps only the newest few.
   */
  readonly events: QuadEvent[] = [];

  private readonly kT: number;
  private readonly tough: Toughness;
  private readonly efficiency: number;
  private readonly invInertia: Vector3;
  private readonly rng = mulberry32(1234567);
  private readonly washNoise = new Float64Array(4);
  private invertedTime = 0;
  private lastTotalThrust = 0;
  private readonly knock = [0, 0, 0];
  private lastBrush = -1;
  private lastKnock = -1;
  /** The underside has touched the water and not yet come clear of it. */
  private wet = false;
  /** Rangefinder: ticks to the next reading, the distance last read (m) and the height it was read at. */
  private rangeTick = 0;
  private rangeBelow = Infinity;
  private rangeY = 0;
  /** Seconds the climb stick has been held down since landing. */
  private downHeld = 0;

  constructor(params: QuadParams, controller: Partial<ControllerConfig> = {}) {
    this.params = params;
    this.fc = new FlightController(params, controller);
    this.battery = new Battery(params.battery);
    this.kT = params.maxThrust / (params.maxOmega * params.maxOmega);
    this.tough = params.toughness ?? DEFAULT_TOUGHNESS;
    this.efficiency = params.motorEfficiency ?? MOTOR_EFFICIENCY;
    this.invInertia = new Vector3(1 / params.inertia.x, 1 / params.inertia.y, 1 / params.inertia.z);
  }

  /** Place the quad at rest. `heading` is yaw in radians, 0 = facing -Z. */
  reset(x: number, y: number, z: number, heading = 0): void {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.quat.setFromAxisAngle(UP, heading);
    this.motorOmega.fill(0);
    this.motorThrust.fill(0);
    this.washNoise.fill(0);
    this.armed = false;
    this.crashed = false;
    this.crashReason = null;
    this.load = 0;
    this.propWash = 0;
    this.maxImpact = 0;
    this.lastImpact = 0;
    this.invertedTime = 0;
    this.lastTotalThrust = 0;
    this.gForce = 1;
    this.time = 0;
    this.foliage = 0;
    this.submerged = 0;
    this.supported = false;
    this.wet = false;
    this.rangeTick = 0;
    this.rangeBelow = Infinity;
    this.rangeY = 0;
    this.downHeld = 0;
    this.lastBrush = -1;
    this.lastKnock = -1;
    this.knock[0] = this.knock[1] = this.knock[2] = 0;
    this.events.length = 0;
    this.fc.reset();
    this.battery.reset();
  }

  /**
   * Try to arm. Returns null on success or a human-readable refusal, in the
   * spirit of Betaflight's arming-disabled flags. Both limits are Betaflight's
   * documented defaults: throttle below min_check (1050, i.e. 5 %) and tilt
   * within small_angle (25 degrees).
   */
  arm(sticks: Sticks): string | null {
    if (this.armed) return null;
    if (this.crashed) return 'Crashed — reset first';
    if (this.fc.config.altHold) {
      // Height hold: the stick may rest at half; it only must not be asking for a climb.
      if (sticks.throttle > ALT_HOLD_ARM_MAX) return 'Let go of the climb control';
    } else if (sticks.throttle > 0.05) return 'Throttle not low';
    tmpA.set(0, 1, 0).applyQuaternion(this.quat);
    if (tmpA.y < Math.cos((25 * Math.PI) / 180)) return 'Not level';
    this.armed = true;
    this.fc.reset();
    return null;
  }

  disarm(): void {
    this.armed = false;
  }

  /** Arm without the checks: for flying a recorded run again, where arming is a recorded fact. Does what `arm` does once it has agreed. */
  forceArm(): void {
    this.armed = true;
    this.fc.reset();
  }

  step(dt: number, sticks: Sticks, world: SimWorld): void {
    const p = this.params;
    const q = this.quat;
    // The aircraft and whatever it carries. (With no load this is the aircraft's own mass, to the bit.)
    const mass = p.mass + this.load;

    // ----- attitude and gyro in pilot axes
    up.set(0, 1, 0).applyQuaternion(q);
    fwd.set(0, 0, -1).applyQuaternion(q);
    right.set(1, 0, 0).applyQuaternion(q);
    this.attitude.pitch = Math.asin(Math.max(-1, Math.min(1, -fwd.y)));
    this.attitude.roll = Math.atan2(-right.y, up.y);
    const w = this.omega;
    GYRO[0] = -w.z;
    GYRO[1] = -w.x;
    GYRO[2] = -w.y;
    this.gyroDeg.roll = (GYRO[0] * 180) / Math.PI;
    this.gyroDeg.pitch = (GYRO[1] * 180) / Math.PI;
    this.gyroDeg.yaw = (GYRO[2] * 180) / Math.PI;

    const ground = world.heightAt(this.pos.x, this.pos.z);
    // Over the lake, "the ground" for the pilot and for height hold is the water, not the lake bed.
    const water = world.waterLevel ?? -Infinity;
    const surface = ground > water ? ground : water;
    this.agl = this.pos.y - surface;
    VERT.y = this.pos.y;
    VERT.vy = this.vel.y;
    VERT.upY = up.y;
    // Standing on a roof, a floor or a vehicle counts as down, the same as standing on soil.
    VERT.onGround = this.onGround || this.supported;
    VERT.floor = surface;
    VERT.agl = this.agl;
    if (this.fc.config.altHold) {
      // Height hold also looks a little way along the flight path, so rising ground is met with a climb.
      for (const t of LOOK_AHEAD) {
        const ahead = world.heightAt(this.pos.x + this.vel.x * t, this.pos.z + this.vel.z * t);
        if (ahead > VERT.floor) VERT.floor = ahead;
      }
      if (this.fc.config.surfaceHold) {
        // A rangefinder: the nearest hard thing straight below, looked for fifty times a second.
        if (this.rangeTick-- <= 0) {
          this.rangeTick = RANGE_EVERY - 1;
          this.rangeBelow = Infinity;
          const reach = Math.min(RANGE_REACH, this.agl);
          for (let d = RANGE_STEP; d < reach; d += RANGE_STEP) {
            if (world.collide(this.pos.x, this.pos.y - d, this.pos.z, RANGE_STEP / 2, contact, true)) {
              this.rangeBelow = d;
              break;
            }
          }
          this.rangeY = this.pos.y;
        }
        if (this.rangeBelow < Infinity) {
          // The top of what was found, as a floor to stay above, and the distance to it now.
          const top = this.rangeY - this.rangeBelow + RANGE_STEP / 2;
          if (top > VERT.floor) VERT.floor = top;
          VERT.agl = Math.max(0, this.pos.y - top);
        }
      } else if (sticks.throttle < 0.4 && this.agl > 0.5) {
        // Coming down: is there a roof or a floor under the quad, nearer than the ground? The landing help needs to know.
        for (const d of PROBE_BELOW) {
          if (d >= this.agl) break;
          if (world.collide(this.pos.x, this.pos.y - d, this.pos.z, 0.12, contact, true)) {
            VERT.agl = d - 0.2;
            break;
          }
        }
      }
      // Speed over the ground in the frame of the heading, for the landing help.
      const hx = fwd.x;
      const hz = fwd.z;
      const hl = Math.hypot(hx, hz);
      if (hl > 1e-3) {
        VERT.vForward = (this.vel.x * hx + this.vel.z * hz) / hl;
        VERT.vRight = (this.vel.x * -hz + this.vel.z * hx) / hl;
      } else {
        VERT.vForward = 0;
        VERT.vRight = 0;
      }
    }
    const cmds = this.fc.update(dt, sticks, GYRO, this.attitude, this.armed, VERT);
    // Down and held down: the motors stop by themselves.
    if (this.fc.config.landDisarm && this.armed && this.fc.landed && sticks.throttle < LAND_DISARM_STICK) {
      this.downHeld += dt;
      if (this.downHeld >= LAND_DISARM_TIME) this.armed = false;
    } else this.downHeld = 0;

    // ----- air-relative velocity in the body frame
    if (this.effects.wind) world.wind(this.pos.x, this.pos.y, this.pos.z, this.time, windV);
    else windV.set(0, 0, 0);
    vRel.copy(this.vel).sub(windV);
    this.airspeed = vRel.length();
    qInv.copy(q).invert();
    vBody.copy(vRel).applyQuaternion(qInv);

    // ----- environment factors on thrust
    const volts = this.effects.batterySag ? this.battery.voltage : p.nominalVoltage;
    const omegaMax = p.maxOmega * (volts / p.nominalVoltage);
    const D = p.propDiameter;
    const discArea = Math.PI * 0.25 * D * D;

    // Ground effect: thrust gain 1 + k (R / 4z)^2, the Cheeseman-Bennett form
    // with an empirical multiplier because four interacting wakes give a
    // stronger cushion than the single-rotor formula (k = 1). The formula is
    // singular at z = R/4, so the rotor height is floored and the gain capped.
    // Faded by tilt. GE_GAIN and GE_CAP are estimates; see specs/design.md.
    let ge = 1;
    if (this.effects.groundEffect && up.y > 0) {
      const R = D * 0.5;
      const z = Math.max(this.agl + ROTOR_HEIGHT, 0.5 * R);
      const x = R / (4 * z);
      ge = 1 + Math.min(GE_CAP, GE_GAIN * x * x) * up.y;
    }

    // Prop wash: descending along the thrust axis into the rotor's own wake.
    let wash = 0;
    if (this.effects.propWash) {
      const tAvg = Math.max(this.lastTotalThrust / 4, mass * GRAVITY * 0.08);
      const vInduced = Math.sqrt(tAvg / (2 * AIR_DENSITY * discArea));
      const descent = -vBody.y / vInduced;
      const lateral = Math.hypot(vBody.x, vBody.z) / vInduced;
      const core = smoothstep(0.3, 0.8, descent) * (1 - smoothstep(1.7, 2.6, descent));
      wash = core * (1 - smoothstep(0.7, 1.9, lateral));
    }
    this.propWash += (wash - this.propWash) * (1 - Math.exp(-dt / (wash > this.propWash ? 0.08 : 0.22)));
    const washLevel = this.propWash;
    const kNoise = 1 - Math.exp(-dt * TWO_PI * 22);

    // ----- motors, thrust, torques (body frame)
    let thrustSum = 0;
    let tqX = 0;
    let tqY = 0;
    let tqZ = 0;
    let omegaSum = 0;
    let mechPower = 0;
    const aUp = 1 - Math.exp(-dt / p.motorTauUp);
    const aDown = 1 - Math.exp(-dt / p.motorTauDown);
    for (let i = 0; i < 4; i++) {
      const m = p.motors[i]!;
      const cur = this.motorOmega[i]!;
      const target = this.armed ? cmds[i]! * omegaMax : 0;
      const next = cur + (target - cur) * (target > cur ? aUp : aDown);
      const wDot = (next - cur) / dt;
      this.motorOmega[i] = next;
      this.propAngle[i] = (this.propAngle[i]! + next * dt * m.spin) % TWO_PI;
      omegaSum += next;

      // Axial air speed at this rotor, including the body's own rotation.
      const vAx = vBody.y + (w.z * m.x - w.x * m.z);
      let inflow = 0;
      if (next > 40) {
        inflow = 1 - (vAx * TWO_PI) / (p.zeroThrustAdvance * next * D);
        if (inflow < 0) inflow = 0;
        else if (inflow > 1.18) inflow = 1.18;
      }
      let T = this.kT * next * next * inflow * ge;
      if (washLevel > 0.001) {
        const n = this.washNoise[i]! + ((this.rng() * 2 - 1) * 3.2 - this.washNoise[i]!) * kNoise;
        this.washNoise[i] = n;
        T *= Math.max(0, 1 - 0.1 * washLevel + 0.34 * washLevel * n);
      }
      this.motorThrust[i] = T;
      thrustSum += T;
      tqX += -m.z * T;
      tqZ += m.x * T;
      const drag = p.torqueRatio * T;
      tqY += -m.spin * (drag + p.rotorInertia * wDot);
      mechPower += (drag + p.rotorInertia * Math.max(0, wDot)) * next;
    }
    this.lastTotalThrust = thrustSum;

    // ----- drag
    const speedB = vBody.length();
    const qd = 0.5 * AIR_DENSITY * speedB;
    const rot = p.rotorDrag * (omegaSum / (4 * p.maxOmega));
    fBody.set(
      -qd * p.dragArea.x * vBody.x - rot * vBody.x,
      -qd * p.dragArea.y * vBody.y + thrustSum,
      -qd * p.dragArea.z * vBody.z - rot * vBody.z,
    );
    this.gForce = fBody.length() / (mass * GRAVITY);
    force.copy(fBody).applyQuaternion(q);
    force.y -= mass * GRAVITY;

    const wMag = w.length();
    tqX -= p.angularDrag * wMag * w.x;
    tqY -= p.angularDrag * wMag * w.y;
    tqZ -= p.angularDrag * wMag * w.z;

    // ----- integrate velocities (semi-implicit Euler)
    this.vel.addScaledVector(force, dt / mass);
    const I = p.inertia;
    const gx = w.y * I.z * w.z - w.z * I.y * w.y;
    const gy = w.z * I.x * w.x - w.x * I.z * w.z;
    const gz = w.x * I.y * w.y - w.y * I.x * w.x;
    w.x += ((tqX - gx) / I.x) * dt;
    w.y += ((tqY - gy) / I.y) * dt;
    w.z += ((tqZ - gz) / I.z) * dt;

    // ----- leaves and water
    this.throughFoliage(dt, world);
    this.throughWater(dt, world, ground);

    // ----- contacts
    this.resolveContacts(dt, world, ground);

    // ----- integrate pose
    this.pos.addScaledVector(this.vel, dt);
    const ang = w.length() * dt;
    if (ang > 1e-12) {
      const s = Math.sin(ang * 0.5) / (ang / dt);
      dq.set(w.x * s, w.y * s, w.z * s, Math.cos(ang * 0.5));
      q.multiply(dq).normalize();
    }

    // ----- battery
    const current = p.idleCurrent + (this.armed ? Math.min(mechPower / (this.efficiency * Math.max(volts, 1)), p.maxMotorCurrent * 4) : 0);
    this.battery.step(dt, current);
    if (this.armed && this.battery.soc <= 0 && this.effects.batterySag && !this.battery.infinite) {
      // Pack is flat: the ESCs brown out.
      this.armed = false;
      this.crashed = true;
      this.crashReason = 'battery';
    }

    this.time += dt;
  }

  private resolveContacts(dt: number, world: SimWorld, groundUnder: number): void {
    const p = this.params;
    this.onGround = false;
    this.touchingObstacle = false;
    this.supported = false;
    this.lastImpact = 0;

    // Cheap broad phase: nothing nearby, nothing to do.
    const reach = 0.35;
    const nearGround = this.pos.y - groundUnder < reach + 0.5;
    // Foliage is not a contact: see throughFoliage.
    const nearObstacle = world.collide(this.pos.x, this.pos.y, this.pos.z, reach, contact, true);
    if (!nearGround && !nearObstacle) {
      this.invertedTime = 0;
      return;
    }

    const q = this.quat;
    const mass = p.mass + this.load;
    const kSpring = mass * 9000;
    const kDamp = mass * 55;
    const mu = 0.7;
    const invM = 1 / mass;
    let obstacleImpact = 0;
    let groundImpact = 0;
    const wasCrashed = this.crashed;
    // The hardest knock of this step, for the event.
    let hit = 0;
    let hitSurface: ImpactSurface = 'ground';
    let hitTag = -1;

    for (let i = 0; i < p.contactPoints.length; i++) {
      const cp = p.contactPoints[i]!;
      rW.set(cp.x, cp.y, cp.z).applyQuaternion(q);
      const px = this.pos.x + rW.x;
      const py = this.pos.y + rW.y;
      const pz = this.pos.z + rW.z;

      let depth = 0;
      let isGround = false;
      const h = world.heightAt(px, pz);
      const gPen = h + 0.012 - py;
      if (gPen > 0) {
        world.normalAt(px, pz, nrm);
        depth = gPen * nrm.y;
        isGround = true;
      }
      let tag = -1;
      if (nearObstacle && world.collide(px, py, pz, 0.03, contact, true) && contact.depth > depth) {
        depth = contact.depth;
        nrm.set(contact.nx, contact.ny, contact.nz);
        isGround = false;
        tag = contact.tag ?? -1;
      }
      if (depth <= 0) continue;
      if (isGround) this.onGround = true;
      else {
        this.touchingObstacle = true;
        if (nrm.y > 0.7) this.supported = true;
      }

      // Velocity of the contact point in world space.
      wWorld.copy(this.omega).applyQuaternion(q);
      vP.crossVectors(wWorld, rW).add(this.vel);
      const vn = vP.dot(nrm);

      // Fast approach: resolve with an impulse so thin obstacles cannot be tunnelled.
      if (vn < -0.8) {
        const impact = -vn;
        this.lastImpact = Math.max(this.lastImpact, impact);
        if (impact > this.maxImpact) this.maxImpact = impact;
        // Coming down onto the top of something hard (a roof, a floor slab) is a landing, judged like one on soil.
        if (isGround || (tag < 0 && nrm.y > 0.7)) groundImpact = Math.max(groundImpact, impact);
        else obstacleImpact = Math.max(obstacleImpact, impact);
        if (impact > hit) {
          hit = impact;
          hitSurface = isGround ? 'ground' : tag >= 0 ? 'tree' : 'hard';
          hitTag = tag;
          hitAt.set(px, py, pz);
          hitN.copy(nrm);
        }
        const e = impact > 2 ? 0.22 : 0;
        const j = (-(1 + e) * vn) / (invM + this.angularMobility(rW, nrm));
        this.applyImpulse(rW, nrm, j);
        // Friction impulse along the sliding direction.
        vP.crossVectors(wWorld.copy(this.omega).applyQuaternion(q), rW).add(this.vel);
        tang.copy(vP).addScaledVector(nrm, -vP.dot(nrm));
        const vt = tang.length();
        if (vt > 1e-4) {
          tang.multiplyScalar(1 / vt);
          const jt = Math.min(mu * j, vt / (invM + this.angularMobility(rW, tang)));
          this.applyImpulse(rW, tang, -jt);
        }
      }

      // Resting contact: spring-damper with Coulomb friction.
      wWorld.copy(this.omega).applyQuaternion(q);
      vP.crossVectors(wWorld, rW).add(this.vel);
      const vn2 = vP.dot(nrm);
      let fn = kSpring * depth - kDamp * vn2;
      if (fn < 0) fn = 0;
      tang.copy(vP).addScaledVector(nrm, -vn2);
      const vt2 = tang.length();
      fC.copy(nrm).multiplyScalar(fn);
      if (vt2 > 1e-5) {
        const ft = Math.min(mu * fn, kDamp * 1.5 * vt2);
        fC.addScaledVector(tang, -ft / vt2);
      }
      this.vel.addScaledVector(fC, dt * invM);
      tqW.crossVectors(rW, fC);
      this.addWorldAngularImpulse(tqW, dt);
    }

    // ----- crash rules
    if (this.armed) {
      const speed = this.vel.length();
      if (obstacleImpact > this.tough.obstacle) this.crash('obstacle');
      else if (groundImpact > this.tough.ground || (groundImpact > 0 && speed > 14)) this.crash('ground');
      tmpA.set(0, 1, 0).applyQuaternion(q);
      if (this.onGround && tmpA.y < 0.25) {
        this.invertedTime += dt;
        if (this.invertedTime > 0.25) this.crash('flipped');
      } else {
        this.invertedTime = 0;
      }
    }

    // ----- tell the game about the knock: always the one that broke it, others not more often than a few a second
    if (hit > 0) {
      const broke = this.crashed && !wasCrashed;
      if (broke && hitSurface === 'tree') this.crashReason = 'tree';
      if (broke || this.time - this.lastKnock > 0.07) {
        this.lastKnock = this.time;
        this.emit('impact', hitSurface, hitAt.x, hitAt.y, hitAt.z, hitN.x, hitN.y, hitN.z, hit, broke, hitTag);
      }
    }
  }

  private emit(type: QuadEvent['type'], surface: ImpactSurface, x: number, y: number, z: number, nx: number, ny: number, nz: number, speed: number, crash: boolean, tag: number): void {
    if (this.events.length >= MAX_EVENTS) this.events.shift();
    this.events.push({ type, surface, x, y, z, nx, ny, nz, speed, crash, tag });
  }

  /**
   * Foliage. The outer part of a crown is twigs and leaves: it drags on the
   * airframe and knocks it about, and a careful pilot comes out the other
   * side. Go in fast and the props are stripped; go in deep and there are
   * boughs. Either way the quad is broken, and the wreck drops through.
   */
  private throughFoliage(dt: number, world: SimWorld): void {
    if (!world.foliage || !world.foliage(this.pos.x, this.pos.y, this.pos.z, FOLIAGE_PROBE, fol)) {
      this.foliage = 0;
      return;
    }
    const depth = Math.min(1, fol.depth / fol.radius);
    const thick = smoothstep(0, FOLIAGE_FULL, depth);
    this.foliage = thick;
    const v = this.vel;
    const speed = v.length();

    if (this.crashed || !this.armed) {
      v.multiplyScalar(Math.exp(-FOLIAGE_WRECK_DRAG * thick * dt));
    } else {
      const broke = (speed > this.tough.foliage && thick > 0.12) || (depth > FOLIAGE_CORE && speed > FOLIAGE_CORE_SPEED);
      v.multiplyScalar(Math.exp(-(FOLIAGE_DRAG + FOLIAGE_DRAG2 * speed) * thick * dt));
      // Twigs catch one arm, then another: a restless push on all three axes.
      // (Noise smoothed to about 9 Hz, then scaled back up to unit strength.)
      const k = 1 - Math.exp(-dt * TWO_PI * 9);
      const a = FOLIAGE_KNOCK * thick * speed * dt * 10;
      for (let i = 0; i < 3; i++) this.knock[i] = this.knock[i]! + (this.rng() * 2 - 1 - this.knock[i]!) * k;
      this.omega.x += this.knock[0]! * a;
      this.omega.y += this.knock[1]! * a * 0.6;
      this.omega.z += this.knock[2]! * a;
      if (broke) {
        this.crash('tree');
        this.lastBrush = this.time;
        this.emit('impact', 'tree', this.pos.x, this.pos.y, this.pos.z, fol.nx, fol.ny, fol.nz, speed, true, fol.tag);
        return;
      }
    }
    if (speed > 0.8 && this.time - this.lastBrush > 0.12) {
      this.lastBrush = this.time;
      this.emit('brush', 'tree', this.pos.x, this.pos.y, this.pos.z, fol.nx, fol.ny, fol.nz, speed, false, fol.tag);
    }
  }

  /**
   * Water. The surface is where the flight ends: once the motors are under,
   * the quad is lost. Until then a hull that only touches at speed planes on
   * the surface and is dragged at. A wreck is carried by most of its weight
   * and sinks slowly, turning over as it goes.
   */
  private throughWater(dt: number, world: SimWorld, ground: number): void {
    const level = world.waterLevel;
    if (level === undefined || ground > level - WATER_MIN_DEPTH) {
      this.submerged = 0;
      this.wet = false;
      return;
    }
    const under = level - (this.pos.y - HULL_BELOW);
    if (under <= 0) {
      this.submerged = 0;
      // A hand's width clear before the next touch counts as a new one.
      if (under < -0.25) this.wet = false;
      return;
    }
    const s = Math.min(1, under / HULL_HEIGHT);
    this.submerged = s;
    const v = this.vel;
    const speed = v.length();
    if (!this.wet) {
      this.wet = true;
      const broke = !this.crashed && (v.y < -WATER_SLAP_SINK || speed > WATER_SLAP_SPEED);
      if (broke) this.crash('water');
      this.emit('splash', 'water', this.pos.x, level, this.pos.z, 0, 1, 0, speed, broke, -1);
    }
    if (!this.crashed && under > WATER_DROWN) {
      this.crash('water');
      this.emit('splash', 'water', this.pos.x, level, this.pos.z, 0, 1, 0, speed, true, -1);
    }
    if (this.crashed || !this.armed) {
      v.y += GRAVITY * WATER_BUOYANCY * s * dt;
      v.multiplyScalar(Math.exp(-(WATER_DRAG + WATER_DRAG2 * speed) * s * dt));
      this.omega.multiplyScalar(Math.exp(-WATER_SPIN_DRAG * s * dt));
    } else {
      // Still flying, hull on the surface.
      const vh2 = v.x * v.x + v.z * v.z;
      v.y += (GRAVITY * 0.9 + WATER_PLANE * vh2) * s * dt;
      const k = Math.exp(-(1.5 + 0.6 * speed) * s * dt);
      v.x *= k;
      v.z *= k;
    }
  }

  private crash(reason: CrashReason): void {
    if (this.crashed) return;
    this.crashed = true;
    this.crashReason = reason;
    this.armed = false;
  }

  /** n . ((I^-1 (r x n)) x r), all in world space. */
  private angularMobility(r: Vector3, n: Vector3): number {
    tmpA.crossVectors(r, n);
    tmpB.copy(tmpA).applyQuaternion(qInv2.copy(this.quat).invert()).multiply(this.invInertia).applyQuaternion(this.quat);
    tmpB.cross(r);
    return n.dot(tmpB);
  }

  private applyImpulse(r: Vector3, n: Vector3, j: number): void {
    this.vel.addScaledVector(n, j / (this.params.mass + this.load));
    tmpA.crossVectors(r, n).multiplyScalar(j);
    this.addWorldAngularImpulse(tmpA, 1);
  }

  private addWorldAngularImpulse(tWorld: Vector3, scale: number): void {
    tmpB.copy(tWorld).applyQuaternion(qInv2.copy(this.quat).invert()).multiply(this.invInertia);
    this.omega.addScaledVector(tmpB, scale);
  }
}

const UP = new Vector3(0, 1, 0);
const GYRO: [number, number, number] = [0, 0, 0];
const VERT: VerticalState = { y: 0, vy: 0, upY: 1, onGround: false, floor: 0, agl: 0, vForward: 0, vRight: 0 };
/** How far ahead height hold looks for rising ground (s of flight). */
const LOOK_AHEAD = [0.5, 1, 1.5];
/** Rangefinder: how far down it sees (m), the spacing of its test points (m) and how many ticks between readings. */
const RANGE_REACH = 12;
const RANGE_STEP = 0.3;
const RANGE_EVERY = 20;
/** Motors stop after a landing when the climb stick is held below this for this long (s). */
export const LAND_DISARM_STICK = 0.15;
export const LAND_DISARM_TIME = 1;
/** Depths below the quad at which a descent in height hold looks for something to land on (m). */
const PROBE_BELOW = [0.3, 0.55, 0.8, 1.1, 1.5, 2, 2.6, 3.2];
const up = new Vector3();
const fwd = new Vector3();
const right = new Vector3();
const windV = new Vector3();
const vRel = new Vector3();
const vBody = new Vector3();
const fBody = new Vector3();
const force = new Vector3();
const qInv = new Quaternion();
const qInv2 = new Quaternion();
const dq = new Quaternion();
const rW = new Vector3();
const nrm = new Vector3();
const wWorld = new Vector3();
const vP = new Vector3();
const tang = new Vector3();
const fC = new Vector3();
const tqW = new Vector3();
const tmpA = new Vector3();
const tmpB = new Vector3();
const contact: ContactOut = { depth: 0, nx: 0, ny: 1, nz: 0 };
const fol: FoliageOut = { depth: 0, radius: 1, nx: 0, ny: 1, nz: 0, tag: -1 };
const hitAt = new Vector3();
const hitN = new Vector3();
