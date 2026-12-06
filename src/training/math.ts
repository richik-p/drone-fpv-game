/**
 * Small maths helpers shared by the training modules. Plain numbers only, so
 * nothing here allocates.
 */

import type { Medal } from './types';

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Wrap an angle to (-pi, pi]. */
export function wrapPi(a: number): number {
  let r = a % (2 * Math.PI);
  if (r > Math.PI) r -= 2 * Math.PI;
  else if (r <= -Math.PI) r += 2 * Math.PI;
  return r;
}

/** World-space Y component of the body up axis: 1 = level, 0 = on its side, -1 = inverted. */
export function quatUpY(q: QuatLike): number {
  return 1 - 2 * (q.x * q.x + q.z * q.z);
}

/** World-space X component of the body forward axis (-Z in the body frame). */
export function quatForwardX(q: QuatLike): number {
  return -2 * (q.x * q.z + q.w * q.y);
}

/** World-space Y component of the body forward axis. */
export function quatForwardY(q: QuatLike): number {
  return -2 * (q.y * q.z - q.w * q.x);
}

/** World-space Z component of the body forward axis. */
export function quatForwardZ(q: QuatLike): number {
  return -(1 - 2 * (q.x * q.x + q.y * q.y));
}

/**
 * Heading of the nose projected on the ground, in the convention of
 * types.ts: 0 = facing -Z, positive = counter-clockwise seen from above.
 */
export function quatHeading(q: QuatLike): number {
  return Math.atan2(-quatForwardX(q), -quatForwardZ(q));
}

/** Tilt away from level in degrees (0 = level, 180 = inverted). */
export function quatTiltDeg(q: QuatLike): number {
  return Math.acos(clamp(quatUpY(q), -1, 1)) * RAD2DEG;
}

/** Heading (types.ts convention) of the direction (dx, dz). */
export function headingOf(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

const MEDAL_RANK: Record<Medal, number> = { none: 0, bronze: 1, silver: 2, gold: 3 };
const MEDALS: Medal[] = ['none', 'bronze', 'silver', 'gold'];

export function medalRank(m: Medal): number {
  return MEDAL_RANK[m] ?? 0;
}

export function medalFromRank(rank: number): Medal {
  return MEDALS[clamp(Math.round(rank), 0, 3)];
}

export function lowerMedal(a: Medal, b: Medal): Medal {
  return medalRank(a) <= medalRank(b) ? a : b;
}

export function higherMedal(a: Medal, b: Medal): Medal {
  return medalRank(a) >= medalRank(b) ? a : b;
}
