/**
 * The simulated aircraft: flight controller + motors + aerodynamics + rigid
 * body + battery + contacts. One call to `step` advances exactly one physics
 * tick. See specs/design.md ("Flight model") for the order of operations.
 */

import { Quaternion, Vector3 } from 'three';
import { Battery } from './battery';
import { ALT_HOLD_ARM_MAX, FlightController, type ControllerConfig, type Sticks, type VerticalState } from './controller';
import { AIR_DENSITY, GRAVITY, type QuadParams } from './params';
import type { ContactOut, SimWorld } from './world';

export interface EffectToggles {
  propWash: boolean;
  groundEffect: boolean;
  batterySag: boolean;
  wind: boolean;
}

export type CrashReason = 'obstacle' | 'ground' | 'flipped' | 'battery' | null;

const MOTOR_EFFICIENCY = 0.72;
/** Multiplier on the Cheeseman-Bennett term (1 = single rotor). Estimate. */
const GE_GAIN = 3;
/** Largest thrust gain ground effect may give. Estimate. */
const GE_CAP = 0.35;
/** Height of the rotor plane above the airframe origin (m). */
const ROTOR_HEIGHT = 0.02;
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

  readonly effects: EffectToggles = { propWash: true, groundEffect: true, batterySag: true, wind: true };

  // ----- telemetry (read-only for the rest of the game)
  /** True if any contact point touched terrain this step. */
  onGround = false;
  /** True if any contact point touched a collider this step. */
  touchingObstacle = false;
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

  private readonly kT: number;
  private readonly invInertia: Vector3;
  private readonly rng = mulberry32(1234567);
  private readonly washNoise = new Float64Array(4);
  private invertedTime = 0;
  private lastTotalThrust = 0;

  constructor(params: QuadParams, controller: Partial<ControllerConfig> = {}) {
    this.params = params;
    this.fc = new FlightController(params, controller);
    this.battery = new Battery(params.battery);
    this.kT = params.maxThrust / (params.maxOmega * params.maxOmega);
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
    this.propWash = 0;
    this.maxImpact = 0;
    this.lastImpact = 0;
    this.invertedTime = 0;
    this.lastTotalThrust = 0;
    this.gForce = 1;
    this.time = 0;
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

  step(dt: number, sticks: Sticks, world: SimWorld): void {
    const p = this.params;
    const q = this.quat;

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
    this.agl = this.pos.y - ground;
    VERT.y = this.pos.y;
    VERT.vy = this.vel.y;
    VERT.upY = up.y;
    VERT.onGround = this.onGround;
    VERT.floor = ground;
    if (this.fc.config.altHold) {
      // Height hold also looks a little way along the flight path, so rising ground is met with a climb.
      for (const t of LOOK_AHEAD) {
        const ahead = world.heightAt(this.pos.x + this.vel.x * t, this.pos.z + this.vel.z * t);
        if (ahead > VERT.floor) VERT.floor = ahead;
      }
    }
    const cmds = this.fc.update(dt, sticks, GYRO, this.attitude, this.armed, VERT);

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
      const tAvg = Math.max(this.lastTotalThrust / 4, p.mass * GRAVITY * 0.08);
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
    this.gForce = fBody.length() / (p.mass * GRAVITY);
    force.copy(fBody).applyQuaternion(q);
    force.y -= p.mass * GRAVITY;

    const wMag = w.length();
    tqX -= p.angularDrag * wMag * w.x;
    tqY -= p.angularDrag * wMag * w.y;
    tqZ -= p.angularDrag * wMag * w.z;

    // ----- integrate velocities (semi-implicit Euler)
    this.vel.addScaledVector(force, dt / p.mass);
    const I = p.inertia;
    const gx = w.y * I.z * w.z - w.z * I.y * w.y;
    const gy = w.z * I.x * w.x - w.x * I.z * w.z;
    const gz = w.x * I.y * w.y - w.y * I.x * w.x;
    w.x += ((tqX - gx) / I.x) * dt;
    w.y += ((tqY - gy) / I.y) * dt;
    w.z += ((tqZ - gz) / I.z) * dt;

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
    const current = p.idleCurrent + (this.armed ? Math.min(mechPower / (MOTOR_EFFICIENCY * Math.max(volts, 1)), p.maxMotorCurrent * 4) : 0);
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
    this.lastImpact = 0;

    // Cheap broad phase: nothing nearby, nothing to do.
    const reach = 0.35;
    const nearGround = this.pos.y - groundUnder < reach + 0.5;
    const nearObstacle = world.collide(this.pos.x, this.pos.y, this.pos.z, reach, contact);
    if (!nearGround && !nearObstacle) {
      this.invertedTime = 0;
      return;
    }

    const q = this.quat;
    const kSpring = p.mass * 9000;
    const kDamp = p.mass * 55;
    const mu = 0.7;
    const invM = 1 / p.mass;
    let obstacleImpact = 0;
    let groundImpact = 0;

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
      if (nearObstacle && world.collide(px, py, pz, 0.03, contact) && contact.depth > depth) {
        depth = contact.depth;
        nrm.set(contact.nx, contact.ny, contact.nz);
        isGround = false;
      }
      if (depth <= 0) continue;
      if (isGround) this.onGround = true;
      else this.touchingObstacle = true;

      // Velocity of the contact point in world space.
      wWorld.copy(this.omega).applyQuaternion(q);
      vP.crossVectors(wWorld, rW).add(this.vel);
      const vn = vP.dot(nrm);

      // Fast approach: resolve with an impulse so thin obstacles cannot be tunnelled.
      if (vn < -0.8) {
        const impact = -vn;
        this.lastImpact = Math.max(this.lastImpact, impact);
        if (impact > this.maxImpact) this.maxImpact = impact;
        if (isGround) groundImpact = Math.max(groundImpact, impact);
        else obstacleImpact = Math.max(obstacleImpact, impact);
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
      if (obstacleImpact > 2.6) this.crash('obstacle');
      else if (groundImpact > 6 || (groundImpact > 0 && speed > 14)) this.crash('ground');
      tmpA.set(0, 1, 0).applyQuaternion(q);
      if (this.onGround && tmpA.y < 0.25) {
        this.invertedTime += dt;
        if (this.invertedTime > 0.25) this.crash('flipped');
      } else {
        this.invertedTime = 0;
      }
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
    this.vel.addScaledVector(n, j / this.params.mass);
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
const VERT: VerticalState = { y: 0, vy: 0, upY: 1, onGround: false, floor: 0 };
/** How far ahead height hold looks for rising ground (s of flight). */
const LOOK_AHEAD = [0.5, 1, 1.5];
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
