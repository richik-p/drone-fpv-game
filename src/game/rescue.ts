/**
 * GPS return: what the drone does by itself when its picture is lost to a
 * jammer and it has a GPS to find its way. It works the same sticks the
 * pilot would, on the Easy assist: turn for the pad and fly toward it, no
 * higher than it has to, rising only over what is in its way. It stops being
 * the drone's flight as soon as the picture holds again.
 *
 * The game hands these sticks to the simulation in place of the pilot's, so
 * the recording holds them and the flight still re-flies exactly; the
 * recording is marked so that the export does not pass them off as a person's
 * flying.
 *
 * It keeps low on purpose: a drone that climbed clear of everything would be
 * in plain sight of every sentry. It can still be seen, and shot.
 *
 * A rule of this game in the spirit of the failsafe return a GPS lets a real
 * flight controller do; it is not a model of any firmware's.
 */

import type { Sticks } from '../sim/controller';

/** The return will not fly lower than this above the ground (m)... */
export const RESCUE_MIN_HEIGHT = 8;
/** ...and gives up looking for a way over at this height, and just goes (m). */
export const RESCUE_CEILING = 45;
/** How far along the way home it looks for something in the way (m). */
const LOOK = [5, 10, 16, 23, 31];

export interface RescueState {
  pos: { x: number; y: number; z: number };
  quat: { x: number; y: number; z: number; w: number };
  /** Height above the ground or the water (m). */
  agl: number;
}

/** Is there ground, a wall, a roof or a tree at or near this point? */
export type Blocked = (x: number, y: number, z: number) => boolean;

/**
 * The sticks for this instant of a return to `home`, for an aircraft on the
 * Easy assist with position hold (self-levelling with height hold: throttle
 * half holds, more climbs; pitch forward flies forward, let go brakes; yaw
 * turns).
 */
export function rescueSticks(q: RescueState, home: { x: number; z: number }, out: Sticks, blocked?: Blocked): void {
  // Which way the nose points over the ground: body -Z turned by the attitude.
  const { x, y, z, w } = q.quat;
  const fx = -2 * (x * z + w * y);
  const fz = -(1 - 2 * (x * x + y * y));
  const dx = home.x - q.pos.x;
  const dz = home.z - q.pos.z;
  const dist = Math.hypot(dx, dz);
  // The angle from the nose to the way home, positive when home is to the left (counter-clockwise seen from above).
  const left = Math.atan2(fz * dx - fx * dz, fx * dx + fz * dz);

  // Is the way home clear at this height, and a little below it for the airframe's own depth?
  let clear = true;
  if (blocked && dist > 4 && q.agl < RESCUE_CEILING) {
    const ux = dx / dist;
    const uz = dz / dist;
    for (const d of LOOK) {
      if (d > dist) break;
      const px = q.pos.x + ux * d;
      const pz = q.pos.z + uz * d;
      if (blocked(px, q.pos.y, pz) || blocked(px, q.pos.y - 2.5, pz)) {
        clear = false;
        break;
      }
    }
  }
  const low = q.agl < RESCUE_MIN_HEIGHT;
  const facing = Math.abs(left) < 0.6;

  out.roll = 0;
  // Positive yaw stick turns right.
  out.yaw = dist < 2 ? 0 : Math.max(-1, Math.min(1, -left * 1.4));
  // Up until the way is clear (the stick let go meanwhile, so it brakes and waits); then forward.
  out.throttle = !clear || low ? 0.9 : 0.5;
  out.pitch = dist < 4 || !facing || !clear || q.agl < 3 ? 0 : 1;
}
