/**
 * Trick detection from the gyro and attitude, one call per physics tick.
 *
 * The detectors integrate body rates in pilot axes (roll right +, pitch nose
 * down +, yaw clockwise +) and look at which way up the quad is. They are
 * deliberately simple:
 *
 *   roll     330 degrees or more of unbroken roll in one direction, passing through inverted
 *   flip     the same on the pitch axis, either direction
 *   loop     330 degrees or more of unbroken pitch-back (nose up) rotation, passing through
 *            inverted, with at least 3 m between the lowest and highest point
 *   splitS   from upright, a half roll to inverted (at least 90 degrees of roll since the
 *            quad was last flying steadily upright, and no more than 60 of pitch), then a
 *            half loop pulled through to upright (at least 110 degrees of pitch-back),
 *            ending at least 1 m lower than the inverted point and facing the opposite way
 *   yawSpin  330 degrees or more of unbroken yaw at 90 deg/s or faster while within
 *            40 degrees of level
 *
 * "Unbroken" means the rotation neither reverses nor stalls for more than
 * about a third of a second. Requiring the quad to pass through inverted is
 * what stops a steep banked turn, which also pulls a lot of pitch-back in the
 * body frame, from being counted as a flip or a loop.
 *
 * A loop is also reported as a flip, because it is one.
 */

import { quatForwardX, quatForwardZ, quatUpY, type QuatLike } from './math';
import type { TrickKind } from './types';

/** The part of a Quad the detector reads. A real `Quad` satisfies this. */
export interface TrickSource {
  readonly gyroDeg: { roll: number; pitch: number; yaw: number };
  readonly quat: QuatLike;
  readonly pos: { x: number; y: number; z: number };
}

/** Rotation that counts as a full turn (deg). */
export const TRICK_FULL_TURN = 330;
/** Height range a loop must cover (m). */
export const LOOP_MIN_EXCURSION = 3;
/** A yaw spin must stay within this tilt (deg). */
export const YAW_SPIN_MAX_TILT = 40;

const ROLL_MIN_RATE = 45;
const PITCH_MIN_RATE = 30;
const YAW_MIN_RATE = 90;
const ROLL_IDLE = 0.3;
const PITCH_IDLE = 0.45;
const YAW_IDLE = 0.3;
const INVERTED_UP_Y = -0.5;
const UPRIGHT_UP_Y = 0.7;
const YAW_LEVEL_UP_Y = Math.cos((YAW_SPIN_MAX_TILT * Math.PI) / 180);

const SS_MIN_HALF_ROLL = 90;
const SS_MAX_CROSS = 60;
const SS_MIN_PULL = 110;
/** Roll allowed after the quad first reads as inverted: the rest of the half roll plus some overshoot. */
const SS_MAX_ROLL_IN_PULL = 150;
const SS_ROLL_TIME = 2.5;
const SS_PULL_TIME = 5;
const SS_MIN_DROP = 1;
const SS_REVERSED_DOT = -0.5;

const KINDS: TrickKind[] = ['roll', 'flip', 'loop', 'splitS', 'yawSpin'];
const QUEUE_SIZE = 16;

export class TrickDetector {
  private readonly queue = new Int8Array(QUEUE_SIZE);
  private head = 0;
  private size = 0;

  private rollAngle = 0;
  private rollIdle = 0;
  private rollInverted = false;

  private pitchAngle = 0;
  private pitchIdle = 0;
  private pitchInverted = false;
  private pitchMinY = 0;
  private pitchMaxY = 0;

  private yawAngle = 0;
  private yawIdle = 0;

  /** 0 upright, 1 leaving upright, 2 inverted and pulling through, -1 waiting to be upright again. */
  private ssPhase = 0;
  private ssTime = 0;
  private ssRoll = 0;
  private ssPitch = 0;
  private ssPull = 0;
  private ssRollInPull = 0;
  private ssEntryFx = 0;
  private ssEntryFz = -1;
  private ssInvertedY = 0;

  /** Number of completed tricks waiting to be read. */
  get pending(): number {
    return this.size;
  }

  /** Take the oldest completed trick off the queue, or null if there is none. */
  poll(): TrickKind | null {
    if (this.size === 0) return null;
    const k = KINDS[this.queue[this.head]];
    this.head = (this.head + 1) % QUEUE_SIZE;
    this.size--;
    return k;
  }

  /** Forget everything in progress and everything queued (after a crash or a respawn). */
  reset(): void {
    this.head = 0;
    this.size = 0;
    this.rollAngle = 0;
    this.rollIdle = 0;
    this.rollInverted = false;
    this.pitchAngle = 0;
    this.pitchIdle = 0;
    this.pitchInverted = false;
    this.pitchMinY = 0;
    this.pitchMaxY = 0;
    this.yawAngle = 0;
    this.yawIdle = 0;
    this.ssPhase = -1;
    this.ssTime = 0;
    this.ssRoll = 0;
    this.ssPitch = 0;
  }

  step(dt: number, quad: TrickSource): void {
    const g = quad.gyroDeg;
    const upY = quatUpY(quad.quat);
    const y = quad.pos.y;
    const inverted = upY < INVERTED_UP_Y;

    // ----- roll
    if (Math.abs(g.roll) >= ROLL_MIN_RATE) {
      if (this.rollAngle * g.roll < 0) {
        this.rollAngle = 0;
        this.rollInverted = false;
      }
      this.rollIdle = 0;
    } else {
      this.rollIdle += dt;
      if (this.rollIdle > ROLL_IDLE) {
        this.rollAngle = 0;
        this.rollInverted = false;
      }
    }
    if (this.rollIdle <= ROLL_IDLE) this.rollAngle += g.roll * dt;
    if (inverted && this.rollAngle !== 0) this.rollInverted = true;
    if (Math.abs(this.rollAngle) >= TRICK_FULL_TURN) {
      if (this.rollInverted) {
        this.push(0);
      }
      // Start counting again from here, so a double roll needs two full turns.
      this.rollAngle = 0;
      this.rollInverted = false;
    }

    // ----- flip and loop
    if (Math.abs(g.pitch) >= PITCH_MIN_RATE) {
      if (this.pitchAngle * g.pitch < 0) this.restartPitch(y);
      this.pitchIdle = 0;
    } else {
      this.pitchIdle += dt;
      if (this.pitchIdle > PITCH_IDLE) this.restartPitch(y);
    }
    if (this.pitchAngle === 0) {
      this.pitchMinY = y;
      this.pitchMaxY = y;
    }
    if (this.pitchIdle <= PITCH_IDLE) this.pitchAngle += g.pitch * dt;
    if (y < this.pitchMinY) this.pitchMinY = y;
    if (y > this.pitchMaxY) this.pitchMaxY = y;
    if (inverted && this.pitchAngle !== 0) this.pitchInverted = true;
    if (Math.abs(this.pitchAngle) >= TRICK_FULL_TURN) {
      if (this.pitchInverted) {
        this.push(1);
        // Pitch-back is negative in pilot axes (nose down is positive).
        if (this.pitchAngle < 0 && this.pitchMaxY - this.pitchMinY >= LOOP_MIN_EXCURSION) this.push(2);
      }
      this.restartPitch(y);
    }

    // ----- yaw spin
    if (upY < YAW_LEVEL_UP_Y) {
      this.yawAngle = 0;
      this.yawIdle = 0;
    } else {
      if (Math.abs(g.yaw) >= YAW_MIN_RATE) {
        if (this.yawAngle * g.yaw < 0) this.yawAngle = 0;
        this.yawIdle = 0;
        this.yawAngle += g.yaw * dt;
      } else {
        this.yawIdle += dt;
        if (this.yawIdle > YAW_IDLE) this.yawAngle = 0;
      }
      if (Math.abs(this.yawAngle) >= TRICK_FULL_TURN) {
        this.push(4);
        this.yawAngle = 0;
      }
    }

    // ----- split-S
    if (upY > UPRIGHT_UP_Y) {
      const fx = quatForwardX(quad.quat);
      const fz = quatForwardZ(quad.quat);
      const len = Math.hypot(fx, fz);
      if (this.ssPhase === 2 && len > 1e-6) {
        const reversed = (fx * this.ssEntryFx + fz * this.ssEntryFz) / len < SS_REVERSED_DOT;
        if (this.ssPull >= SS_MIN_PULL && reversed && y < this.ssInvertedY - SS_MIN_DROP) this.push(3);
      }
      this.ssPhase = 0;
      this.ssTime = 0;
      if (Math.abs(g.roll) < ROLL_MIN_RATE && Math.abs(g.pitch) < PITCH_MIN_RATE) {
        // Flying steadily: whatever rotation comes next is measured from here.
        this.ssRoll = 0;
        this.ssPitch = 0;
      } else {
        this.ssRoll += g.roll * dt;
        this.ssPitch += g.pitch * dt;
      }
      if (len > 1e-6) {
        this.ssEntryFx = fx / len;
        this.ssEntryFz = fz / len;
      }
    } else if (this.ssPhase >= 0) {
      this.ssTime += dt;
      if (this.ssPhase === 0) this.ssPhase = 1;
      if (this.ssPhase === 1) {
        this.ssRoll += g.roll * dt;
        this.ssPitch += g.pitch * dt;
        if (inverted) {
          if (Math.abs(this.ssRoll) >= SS_MIN_HALF_ROLL && Math.abs(this.ssPitch) <= SS_MAX_CROSS) {
            this.ssPhase = 2;
            this.ssTime = 0;
            this.ssPull = 0;
            this.ssRollInPull = 0;
            this.ssInvertedY = y;
          } else {
            // Got upside down some other way (a flip or a loop): not a split-S.
            this.ssPhase = -1;
          }
        } else if (this.ssTime > SS_ROLL_TIME) {
          this.ssPhase = -1;
        }
      } else {
        this.ssPull -= g.pitch * dt;
        this.ssRollInPull += g.roll * dt;
        if (this.ssTime > SS_PULL_TIME || Math.abs(this.ssRollInPull) > SS_MAX_ROLL_IN_PULL) this.ssPhase = -1;
      }
    }
  }

  private restartPitch(y: number): void {
    this.pitchAngle = 0;
    this.pitchInverted = false;
    this.pitchMinY = y;
    this.pitchMaxY = y;
  }

  private push(kind: number): void {
    if (this.size === QUEUE_SIZE) {
      // Nobody is reading: drop the oldest.
      this.head = (this.head + 1) % QUEUE_SIZE;
      this.size--;
    }
    this.queue[(this.head + this.size) % QUEUE_SIZE] = kind;
    this.size++;
  }
}
