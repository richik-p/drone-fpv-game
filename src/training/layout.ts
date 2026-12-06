/**
 * Lesson layouts in world space: ground heights, the physical bars of gates
 * and pylons, and the geometry test for flying through a gate.
 *
 * The renderer builds its meshes from `gateColliders` / `pylonCollider`, so
 * what is drawn is exactly what the quad collides with.
 *
 * Heading convention (types.ts): forward = (-sin h, 0, -cos h),
 * right = (cos h, 0, -sin h).
 */

import type { Capsule, World } from '../sim/world';
import type { LessonLayout, ResolvedGate, ResolvedLayout, ResolvedPylon, Vec3 } from './types';

/** Anything that can report terrain height. A `World` qualifies. */
export type HeightSource = Pick<World, 'heightAt'>;
/** Anything that accepts capsule colliders. A `World` qualifies. */
export type ColliderSink = Pick<World, 'addCapsule'>;

/** Height of the quad's origin above the ground when it sits on the pad (m). */
export const SPAWN_HEIGHT = 0.06;
/** Radius of the bars of square and round gates (m). */
export const GATE_BAR_RADIUS = 0.05;
/** Radius of gate legs, hoop stands and flag poles (m). */
export const GATE_LEG_RADIUS = 0.04;
/** Radius of a pylon (m). */
export const PYLON_RADIUS = 0.07;
/** Number of straight segments that make up a round gate. */
export const HOOP_SEGMENTS = 14;
/** A square gate gets legs when its bottom bar is more than this far above the ground (m). */
export const GATE_LEG_MIN_HEIGHT = 0.3;
/** Crossing a gate's plane outside the opening but inside this multiple of its size is a miss. */
export const GATE_MISS_FACTOR = 3;

/** Unit vector along the direction of travel through the gate. */
export function gateForward(g: { heading: number }, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  out.x = -Math.sin(g.heading);
  out.y = 0;
  out.z = -Math.cos(g.heading);
  return out;
}

/** Unit vector to the right of the direction of travel through the gate. */
export function gateRight(g: { heading: number }, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  out.x = Math.cos(g.heading);
  out.y = 0;
  out.z = -Math.sin(g.heading);
  return out;
}

/** Resolve ground heights. The input layout is not modified. */
export function resolveLayout(layout: LessonLayout, world: HeightSource): ResolvedLayout {
  const s = layout.spawn;
  return {
    spawn: { x: s.x, z: s.z, heading: s.heading, y: world.heightAt(s.x, s.z) + SPAWN_HEIGHT },
    gates: layout.gates.map((g) => {
      const ground = world.heightAt(g.x, g.z);
      // Flags stand on the ground: their opening runs from the ground up to `height`.
      const cy = g.kind === 'flags' ? ground + g.height / 2 : ground + g.agl;
      return { ...g, cx: g.x, cy, cz: g.z, ground };
    }),
    pads: layout.pads.map((p) => ({ ...p, y: world.heightAt(p.x, p.z) })),
    zones: layout.zones.map((z) => ({ ...z, cy: world.heightAt(z.x, z.z) + z.agl })),
    pylons: layout.pylons.map((p) => ({ ...p, y: world.heightAt(p.x, p.z) })),
  };
}

function capsule(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): Capsule {
  return { ax, ay, az, bx, by, bz, r };
}

/**
 * The physical bars of a gate.
 *
 * - square: bottom, top, left, right bars (radius 0.05) whose inner surfaces
 *   sit exactly on the edge of the opening, then a left and a right leg
 *   (radius 0.04) when the bottom bar is more than 0.3 m above the ground.
 * - round: 14 segments (radius 0.05) whose inner surfaces touch the opening
 *   circle, then one stand leg (radius 0.04) from the ground to the lowest
 *   point of the hoop.
 * - flags: left pole, right pole (radius 0.04), from the ground up to
 *   `height`, with exactly `width` of clear air between them.
 * - checkpoint: nothing.
 */
export function gateColliders(g: ResolvedGate): Capsule[] {
  const rx = Math.cos(g.heading);
  const rz = -Math.sin(g.heading);
  const out: Capsule[] = [];

  if (g.kind === 'square') {
    const r = GATE_BAR_RADIUS;
    const hw = g.width / 2 + r;
    const hh = g.height / 2 + r;
    const lx = g.cx - rx * hw;
    const lz = g.cz - rz * hw;
    const qx = g.cx + rx * hw;
    const qz = g.cz + rz * hw;
    const bottom = g.cy - hh;
    const top = g.cy + hh;
    out.push(capsule(lx, bottom, lz, qx, bottom, qz, r));
    out.push(capsule(lx, top, lz, qx, top, qz, r));
    out.push(capsule(lx, bottom, lz, lx, top, lz, r));
    out.push(capsule(qx, bottom, qz, qx, top, qz, r));
    if (bottom - g.ground > GATE_LEG_MIN_HEIGHT) {
      out.push(capsule(lx, g.ground, lz, lx, bottom, lz, GATE_LEG_RADIUS));
      out.push(capsule(qx, g.ground, qz, qx, bottom, qz, GATE_LEG_RADIUS));
    }
  } else if (g.kind === 'round') {
    const r = GATE_BAR_RADIUS;
    // Vertex radius chosen so the middle of each segment clears the opening.
    const ring = (g.width / 2 + r) / Math.cos(Math.PI / HOOP_SEGMENTS);
    // Start at the lowest point so the stand meets a vertex.
    let a = -Math.PI / 2;
    let px = g.cx + rx * ring * Math.cos(a);
    let py = g.cy + ring * Math.sin(a);
    let pz = g.cz + rz * ring * Math.cos(a);
    for (let i = 1; i <= HOOP_SEGMENTS; i++) {
      a = -Math.PI / 2 + (i / HOOP_SEGMENTS) * Math.PI * 2;
      const nx = g.cx + rx * ring * Math.cos(a);
      const ny = g.cy + ring * Math.sin(a);
      const nz = g.cz + rz * ring * Math.cos(a);
      out.push(capsule(px, py, pz, nx, ny, nz, r));
      px = nx;
      py = ny;
      pz = nz;
    }
    const lowest = g.cy - ring;
    if (lowest - g.ground > 0.02) {
      out.push(capsule(g.cx, g.ground, g.cz, g.cx, lowest, g.cz, GATE_LEG_RADIUS));
    }
  } else if (g.kind === 'flags') {
    const r = GATE_LEG_RADIUS;
    const hw = g.width / 2 + r;
    const top = g.ground + g.height;
    out.push(capsule(g.cx - rx * hw, g.ground, g.cz - rz * hw, g.cx - rx * hw, top, g.cz - rz * hw, r));
    out.push(capsule(g.cx + rx * hw, g.ground, g.cz + rz * hw, g.cx + rx * hw, top, g.cz + rz * hw, r));
  }
  return out;
}

export function pylonCollider(p: ResolvedPylon): Capsule {
  return capsule(p.x, p.y, p.z, p.x, p.y + p.height, p.z, PYLON_RADIUS);
}

/** Every collider of a layout, gates first (in order) then pylons. */
export function layoutColliders(layout: ResolvedLayout): Capsule[] {
  const out: Capsule[] = [];
  for (const g of layout.gates) out.push(...gateColliders(g));
  for (const p of layout.pylons) out.push(pylonCollider(p));
  return out;
}

/** Register a layout's gates and pylons with the physics world. */
export function addLayoutColliders(world: ColliderSink, layout: ResolvedLayout): void {
  for (const c of layoutColliders(layout)) world.addCapsule(c);
}

// ------------------------------------------------------------------ gate passing

export type GateCrossing =
  /** The segment did not cross the gate plane anywhere that matters. */
  | 'none'
  /** Crossed in the direction of travel, inside the opening. */
  | 'pass'
  /** Crossed in the direction of travel, outside the opening but within 3x its size. */
  | 'miss'
  /** Crossed against the direction of travel, inside the opening. */
  | 'wrongWay';

/**
 * Is a point of the gate plane inside the opening? `lateral` is measured along
 * the gate's right vector and `vertical` upward, both from the opening centre.
 * `scale` enlarges the opening about its centre (used for the miss region).
 */
export function insideGateOpening(g: ResolvedGate, lateral: number, vertical: number, scale = 1): boolean {
  const hw = (g.width / 2) * scale;
  if (g.kind === 'round') return lateral * lateral + vertical * vertical <= hw * hw;
  const hh = (g.height / 2) * scale;
  return Math.abs(lateral) <= hw && Math.abs(vertical) <= hh;
}

/**
 * Classify the movement of the quad's centre from (x0, y0, z0) to
 * (x1, y1, z1) against a gate. Call it once per physics tick with the
 * previous and current position.
 */
export function classifyGateCrossing(
  g: ResolvedGate,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
): GateCrossing {
  const fx = -Math.sin(g.heading);
  const fz = -Math.cos(g.heading);
  const d0 = (x0 - g.cx) * fx + (z0 - g.cz) * fz;
  const d1 = (x1 - g.cx) * fx + (z1 - g.cz) * fz;
  const forward = d0 < 0 && d1 >= 0;
  const backward = d0 > 0 && d1 <= 0;
  if (!forward && !backward) return 'none';
  const t = d0 / (d0 - d1);
  const px = x0 + (x1 - x0) * t;
  const py = y0 + (y1 - y0) * t;
  const pz = z0 + (z1 - z0) * t;
  const lateral = (px - g.cx) * Math.cos(g.heading) + (pz - g.cz) * -Math.sin(g.heading);
  const vertical = py - g.cy;
  if (insideGateOpening(g, lateral, vertical, 1)) return forward ? 'pass' : 'wrongWay';
  if (forward && insideGateOpening(g, lateral, vertical, GATE_MISS_FACTOR)) return 'miss';
  return 'none';
}
