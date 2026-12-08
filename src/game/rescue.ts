/**
 * GPS return: what the drone does by itself when its picture is lost to a
 * jammer and it has a GPS to find its way. It works the same sticks the
 * pilot would, on the Easy assist: climb to a safe height, turn for the pad,
 * fly there. The game hands these sticks to the simulation in place of the
 * pilot's, so the recording holds them and the flight still re-flies exactly;
 * the recording is marked so that the export does not pass them off as a
 * person's flying.
 *
 * A rule of this game in the spirit of the failsafe return a GPS lets a real
 * flight controller do; it is not a model of any firmware's.
 */

import type { Sticks } from '../sim/controller';

/** Height above the ground the return is flown at (m). */
export const RESCUE_HEIGHT = 22;

export interface RescueState {
  pos: { x: number; y: number; z: number };
  quat: { x: number; y: number; z: number; w: number };
  /** Height above the ground or the water (m). */
  agl: number;
}

/**
 * The sticks for this instant of a return to `home`, for an aircraft on the
 * Easy assist (self-levelling with height hold: throttle half holds, more
 * climbs; pitch forward flies forward; yaw turns).
 */
export function rescueSticks(q: RescueState, home: { x: number; z: number }, out: Sticks): void {
  // Which way the nose points over the ground: body -Z turned by the attitude.
  const { x, y, z, w } = q.quat;
  const fx = -2 * (x * z + w * y);
  const fz = -(1 - 2 * (x * x + y * y));
  const dx = home.x - q.pos.x;
  const dz = home.z - q.pos.z;
  const dist = Math.hypot(dx, dz);
  // The angle from the nose to the way home, positive when home is to the left (counter-clockwise seen from above).
  const left = Math.atan2(fz * dx - fx * dz, fx * dx + fz * dz);
  const low = q.agl < RESCUE_HEIGHT - 3;
  out.roll = 0;
  // Positive yaw stick turns right.
  out.yaw = dist < 2 ? 0 : Math.max(-1, Math.min(1, -left * 1.4));
  // Forward only once it is roughly pointing home and clear of whatever it was among.
  const facing = Math.abs(left) < 0.6;
  out.pitch = dist < 4 ? 0 : facing ? (q.agl > 6 ? 1 : 0.35) : 0;
  out.throttle = low ? 0.9 : q.agl > RESCUE_HEIGHT + 4 ? 0.38 : 0.5;
}
