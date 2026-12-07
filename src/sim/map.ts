/**
 * Scenery layout for the default map ("Brackenfield"): trees and structures
 * placed deterministically around the flying field. Pure data — the renderer
 * draws it and the physics collides with it, from the same numbers.
 *
 * The disc of radius FIELD_CLEAR around the origin is kept empty so lessons
 * can place gates there without checking for scenery.
 */

import { buildWarzone, distanceToPath, warzoneColliders, type StructBox, type StructCylinder, type Surface, type Warzone } from './warzone';
import { fbm, WATER_LEVEL, type Capsule, type World } from './world';

export type { StructBox, StructCylinder, Surface } from './warzone';

export const FIELD_CLEAR = 116;

export interface TreeInst {
  x: number;
  y: number;
  z: number;
  height: number;
  /** Canopy radius (m). */
  radius: number;
  /** 0 conifer, 1 broadleaf. */
  kind: 0 | 1;
  rot: number;
  /** -1..1 colour variation. */
  tint: number;
}

export interface Scenery {
  trees: TreeInst[];
  boxes: StructBox[];
  cylinders: StructCylinder[];
  windsock: { x: number; y: number; z: number; height: number };
  /** Road, ruins, wrecks, power lines and smoke. Its boxes and cylinders are also in the lists above. */
  warzone: Warzone;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Add an axis-aligned-in-local-space box rotated by `yaw` about a pivot. */
function placed(
  out: StructBox[],
  world: World,
  px: number,
  pz: number,
  yaw: number,
  lx: number,
  ly: number,
  lz: number,
  hx: number,
  hy: number,
  hz: number,
  surface: Surface,
  baseY?: number,
): void {
  const cs = Math.cos(yaw);
  const sn = Math.sin(yaw);
  // local -> world for a rotation of +yaw about Y
  const cx = px + lx * cs + lz * sn;
  const cz = pz - lx * sn + lz * cs;
  const ground = baseY ?? world.heightAt(px, pz);
  out.push({ box: { cx, cy: ground + ly, cz, hx, hy, hz, yaw }, surface });
}

function bando(out: StructBox[], world: World, px: number, pz: number, yaw: number): void {
  // An unfinished three-storey concrete frame: slabs, columns, a stair core.
  const g = world.heightAt(px, pz) - 0.2;
  const nx = 4;
  const nz = 3;
  const bay = 6;
  const floorH = 3.6;
  const slab = 0.28;
  const w = (nx - 1) * bay;
  const d = (nz - 1) * bay;
  for (let f = 0; f <= 3; f++) {
    const y = f * floorH;
    if (f === 0) {
      placed(out, world, px, pz, yaw, 0, 0.1, 0, w / 2 + 1, 0.15, d / 2 + 1, 'concrete', g);
    } else if (f === 2) {
      // The second floor has a big opening in the middle to dive through.
      placed(out, world, px, pz, yaw, -w / 2 + 2.6, y, 0, 3.1, slab / 2, d / 2 + 0.5, 'concrete', g);
      placed(out, world, px, pz, yaw, w / 2 - 2.6, y, 0, 3.1, slab / 2, d / 2 + 0.5, 'concrete', g);
      placed(out, world, px, pz, yaw, 0, y, -d / 2 + 1.2, 3.4, slab / 2, 1.7, 'concrete', g);
    } else if (f === 3) {
      placed(out, world, px, pz, yaw, 0, y, d / 4, w / 2 + 0.5, slab / 2, d / 4 + 0.5, 'concrete', g);
    } else {
      placed(out, world, px, pz, yaw, 0, y, 0, w / 2 + 0.5, slab / 2, d / 2 + 0.5, 'concrete', g);
    }
  }
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const lx = -w / 2 + i * bay;
      const lz = -d / 2 + j * bay;
      const top = j === 0 ? 2 : 3;
      placed(out, world, px, pz, yaw, lx, (top * floorH) / 2, lz, 0.22, (top * floorH) / 2, 0.22, 'concrete', g);
    }
  }
  // Partial walls
  placed(out, world, px, pz, yaw, -w / 2, floorH / 2, d / 4, 0.12, floorH / 2 - 0.15, d / 4, 'concrete', g);
  placed(out, world, px, pz, yaw, w / 2, floorH * 1.5, -d / 4, 0.12, floorH / 2 - 0.15, d / 4, 'concrete', g);
  placed(out, world, px, pz, yaw, w / 4, floorH / 2, d / 2, w / 8, floorH / 2 - 0.15, 0.12, 'concrete', g);
  // Stair core
  placed(out, world, px, pz, yaw, w / 2 - 1.6, floorH * 1.5, d / 2 - 1.6, 1.5, floorH * 1.5, 1.5, 'concrete', g);
}

function shed(out: StructBox[], world: World, px: number, pz: number, yaw: number): void {
  // Open-ended steel shed: fly straight through it.
  const g = world.heightAt(px, pz) - 0.1;
  const halfW = 7;
  const halfL = 12;
  const h = 6;
  placed(out, world, px, pz, yaw, -halfW, h / 2, 0, 0.12, h / 2, halfL, 'metal', g);
  placed(out, world, px, pz, yaw, halfW, h / 2, 0, 0.12, h / 2, halfL, 'metal', g);
  placed(out, world, px, pz, yaw, 0, h + 0.1, 0, halfW + 0.5, 0.14, halfL + 0.6, 'roof', g);
  placed(out, world, px, pz, yaw, 0, 0.06, 0, halfW, 0.08, halfL, 'concrete', g);
  // Header beams at each end
  placed(out, world, px, pz, yaw, 0, h - 0.5, -halfL, halfW, 0.5, 0.12, 'metal', g);
  placed(out, world, px, pz, yaw, 0, h - 0.5, halfL, halfW, 0.5, 0.12, 'metal', g);
}

/** The open steel shed beside the flying field, at the end of the dirt track. */
const SHED = { x: -150, z: 20, yaw: 0.12 };

/**
 * Name the two ends of the shed and a launch point in front of it, so a
 * mission can be flown through it. The numbers repeat those in `shed`: the
 * ends are 14 m wide and open from the floor to the header beam, 5 m up.
 */
function nameShed(wz: Warzone, world: World): void {
  const g = world.heightAt(SHED.x, SHED.z) - 0.1;
  const cs = Math.cos(SHED.yaw);
  const sn = Math.sin(SHED.yaw);
  const at = (lz: number): { x: number; z: number } => ({ x: SHED.x + lz * sn, z: SHED.z + lz * cs });
  for (const [tag, lz] of [['south', 12], ['mid', 0], ['north', -12]] as const) {
    const p = at(lz);
    wz.openings.push({ name: `shed.${tag}`, x: p.x, z: p.z, agl: g + 2.57 - world.heightAt(p.x, p.z), width: 13.7, height: 4.86 });
  }
  // Nine metres out from the south end, looking straight through. Inside the shed's own tree-free circle.
  const l = at(21);
  wz.places['op.shedLaunch'] = { x: l.x, z: l.z, heading: SHED.yaw };
}

function containers(out: StructBox[], world: World, px: number, pz: number, yaw: number): void {
  const g = world.heightAt(px, pz) - 0.05;
  const hx = 3.03;
  const hy = 1.295;
  const hz = 1.22;
  const s: Surface[] = ['containerA', 'containerB', 'containerC'];
  placed(out, world, px, pz, yaw, 0, hy, -3.2, hx, hy, hz, s[0]!, g);
  placed(out, world, px, pz, yaw, 0, hy, 3.2, hx, hy, hz, s[1]!, g);
  // One bridging across the top leaves a 4 m wide, 2.6 m tall gap underneath.
  placed(out, world, px, pz, yaw + Math.PI / 2, 0, hy * 3, 0, hx * 1.45, hy, hz, s[2]!, g);
  placed(out, world, px, pz, yaw, 9, hy, 0.5, hx, hy, hz, s[2]!, g);
  placed(out, world, px, pz, yaw, 9, hy * 3, 0.5, hx, hy, hz, s[0]!, g);
}

export function buildScenery(world: World, seed = 7): Scenery {
  const boxes: StructBox[] = [];
  const cylinders: StructCylinder[] = [];
  const trees: TreeInst[] = [];

  const warzone = buildWarzone(world, seed);
  for (const b of warzone.boxes) boxes.push(b);
  for (const c of warzone.cylinders) cylinders.push(c);

  bando(boxes, world, -20, -205, 0.25);
  shed(boxes, world, SHED.x, SHED.z, SHED.yaw);
  containers(boxes, world, 138, -30, -0.35);
  nameShed(warzone, world);

  // Silo pair
  const sx = -172;
  const sz = -118;
  cylinders.push({ x: sx, y: world.heightAt(sx, sz) - 0.3, z: sz, radius: 3.2, height: 15, surface: 'metal', dome: true });
  cylinders.push({ x: sx + 8.5, y: world.heightAt(sx + 8.5, sz + 2) - 0.3, z: sz + 2, radius: 2.6, height: 11.5, surface: 'rust', dome: true });

  const windsock = { x: 28, z: 118, y: world.heightAt(28, 118), height: 6.5 };

  // ----- trees: jittered grid, density from noise, kept off the field and structures
  const r = rng(seed * 7919);
  const spacing = 9;
  const half = world.size / 2 - 30;
  const exclusions: { x: number; z: number; r: number }[] = [
    { x: -20, z: -205, r: 26 },
    { x: -150, z: 20, r: 24 },
    { x: 138, z: -30, r: 20 },
    { x: sx + 4, z: sz, r: 14 },
    { x: windsock.x, z: windsock.z, r: 6 },
    ...warzone.clearings,
  ];
  const village = warzone.places.village!;
  for (let gz = -half; gz < half; gz += spacing) {
    for (let gx = -half; gx < half; gx += spacing) {
      const x = gx + (r() - 0.5) * spacing * 0.9;
      const z = gz + (r() - 0.5) * spacing * 0.9;
      const pick = r();
      const sizeR = r();
      const rot = r() * Math.PI * 2;
      const tint = r() * 2 - 1;
      const dist = Math.hypot(x, z);
      if (dist < FIELD_CLEAR) continue;
      if (dist > 980) continue;
      // Forest density: a hedge-like ring just outside the field, then patchy woods.
      const patch = fbm(x / 170, z / 170, seed + 23, 3) * 0.5 + 0.5;
      const edge = Math.exp(-((dist - 132) * (dist - 132)) / (14 * 14)) * 0.5;
      let density = Math.max(0, (patch - 0.42) * 2.4) + edge;
      // Thin out with distance to keep the instance count sane.
      density *= 1 - 0.55 * Math.min(1, dist / 950);
      // The village stands in open ground, with only a few trees among the houses.
      const toVillage = Math.hypot(x - village.x, z - village.z + 20);
      density *= 0.12 + 0.88 * Math.min(1, Math.max(0, (toVillage - 130) / 150));
      if (pick > density) continue;
      const y = world.heightAt(x, z);
      if (y < WATER_LEVEL + 0.9) continue;
      // Skip steep ground
      const slope = Math.abs(world.heightAt(x + 3, z) - y) + Math.abs(world.heightAt(x, z + 3) - y);
      if (slope > 3.2) continue;
      let blocked = false;
      for (const road of warzone.roads) {
        if (distanceToPath(road.points, x, z) < road.width / 2 + 4.5) {
          blocked = true;
          break;
        }
      }
      for (const e of exclusions) {
        if (Math.hypot(x - e.x, z - e.z) < e.r) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      const coniferBias = fbm(x / 300 + 9, z / 300 - 4, seed + 41, 2) * 0.5 + 0.5 + (y > 45 ? 0.25 : 0);
      const kind: 0 | 1 = r() < coniferBias ? 0 : 1;
      const height = kind === 0 ? 9 + sizeR * 10 : 7 + sizeR * 7.5;
      const radius = kind === 0 ? height * 0.2 : height * 0.36;
      trees.push({ x, y: y - 0.25, z, height, radius, kind, rot, tint });
    }
  }

  return { trees, boxes, cylinders, windsock, warzone };
}

/** Trees further than this from the origin are scenery only (no collider). */
export const TREE_COLLIDE_RADIUS = 520;

/**
 * A tree is a trunk and a crown. The trunk is hard all the way up into the
 * crown. The crown is foliage: marked `soft`, so line of sight and clearance
 * checks still see it as solid, while the quad can clip through its outer
 * part. `index` identifies the tree to whoever is hit by it.
 */
export function treeColliders(t: TreeInst, index = -1): Capsule[] {
  const r = 0.2 + t.height * 0.012;
  const trunk: Capsule = { ax: t.x, ay: t.y, az: t.z, bx: t.x, by: t.y + t.height * 0.5, bz: t.z, r, tag: index };
  if (t.kind === 0) {
    // Conifer: a tapering canopy approximated by two capsules, on a stem that thins toward the top.
    return [
      trunk,
      { ax: t.x, ay: t.y + t.height * 0.5, az: t.z, bx: t.x, by: t.y + t.height * 0.82, bz: t.z, r: r * 0.55, tag: index },
      { ax: t.x, ay: t.y + t.height * 0.3, az: t.z, bx: t.x, by: t.y + t.height * 0.52, bz: t.z, r: t.radius * 0.72, soft: true, tag: index },
      { ax: t.x, ay: t.y + t.height * 0.6, az: t.z, bx: t.x, by: t.y + t.height * 0.9, bz: t.z, r: t.radius * 0.36, soft: true, tag: index },
    ];
  }
  return [
    trunk,
    // The stem carries on into the crown before it splits into boughs.
    { ax: t.x, ay: t.y + t.height * 0.5, az: t.z, bx: t.x, by: t.y + t.height * 0.68, bz: t.z, r: r * 0.7, tag: index },
    { ax: t.x, ay: t.y + t.height * 0.56, az: t.z, bx: t.x, by: t.y + t.height * 0.78, bz: t.z, r: t.radius * 0.8, soft: true, tag: index },
  ];
}

export function addSceneryColliders(world: World, s: Scenery): void {
  for (const b of s.boxes) world.addBox(b.box);
  for (const c of s.cylinders) {
    world.addCapsule({ ax: c.x, ay: c.y, az: c.z, bx: c.x, by: c.y + c.height, bz: c.z, r: c.radius });
  }
  world.addCapsule({
    ax: s.windsock.x,
    ay: s.windsock.y,
    az: s.windsock.z,
    bx: s.windsock.x,
    by: s.windsock.y + s.windsock.height,
    bz: s.windsock.z,
    r: 0.05,
  });
  const extra = warzoneColliders(s.warzone);
  for (const b of extra.boxes) world.addBox(b);
  for (const c of extra.capsules) world.addCapsule(c);
  for (let i = 0; i < s.trees.length; i++) {
    const t = s.trees[i]!;
    if (Math.hypot(t.x, t.z) > TREE_COLLIDE_RADIUS) continue;
    for (const c of treeColliders(t, i)) world.addCapsule(c);
  }
}
