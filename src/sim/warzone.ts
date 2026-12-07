/**
 * The war-torn part of the map: a road, a ruined village, a checkpoint,
 * wrecked vehicles, power lines and smoke. Pure data, generated once from a
 * seed, so the renderer draws exactly what the physics collides with.
 *
 * Everything here is fictional: no real place, unit or event is modelled.
 *
 * Buildings are made of wall pieces with real openings in them. A window is a
 * hole a quad can fly through, and the openings worth flying through are
 * recorded by name so missions can put checkpoints in them.
 */

import type { Box, Capsule, World } from './world';

export type Surface =
  | 'concrete'
  | 'metal'
  | 'containerA'
  | 'containerB'
  | 'containerC'
  | 'wood'
  | 'roof'
  | 'rust'
  | 'brick'
  | 'plaster'
  | 'rubble'
  | 'sandbag'
  | 'panel';

export interface StructBox {
  box: Box;
  surface: Surface;
}

export interface StructCylinder {
  x: number;
  /** Base height. */
  y: number;
  z: number;
  radius: number;
  height: number;
  surface: Surface;
  /** Rounded top. */
  dome: boolean;
}

export interface Road {
  points: [number, number][];
  /** Full width (m). */
  width: number;
  kind: 'asphalt' | 'dirt';
}

export interface GroundMark {
  x: number;
  z: number;
  radius: number;
  /** yard: trodden bare ground. scorch: burnt black. crater: a shell hole. */
  kind: 'yard' | 'scorch' | 'crater';
}

export type VehicleKind = 'car' | 'truck' | 'tanker' | 'bus' | 'armour';

export interface VehicleInst {
  kind: VehicleKind;
  x: number;
  /** Ground height under it. */
  y: number;
  z: number;
  /** Heading: 0 faces -Z, positive turns left. */
  heading: number;
  /** Lean to one side (rad), for wrecks in ditches. */
  roll: number;
  /** Paint colour, linear RGB. */
  paint: [number, number, number];
  /** 0 = intact, 1 = burnt out. */
  burnt: number;
}

/** Half extents of each vehicle's collision box: x across, y up, z along its length. */
export const VEHICLE_BOX: Record<VehicleKind, { hx: number; hy: number; hz: number }> = {
  car: { hx: 0.9, hy: 0.72, hz: 2.15 },
  truck: { hx: 1.25, hy: 1.5, hz: 3.7 },
  tanker: { hx: 1.25, hy: 1.5, hz: 3.7 },
  bus: { hx: 1.28, hy: 1.52, hz: 5.5 },
  armour: { hx: 1.7, hy: 1.2, hz: 3.4 },
};

export interface Pole {
  x: number;
  y: number;
  z: number;
  height: number;
  /** Direction the wires run past this pole (unit, in x and z). */
  dx: number;
  dz: number;
}

export interface Wire {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  /** How far the middle hangs below the ends (m). */
  sag: number;
}

export interface SmokeSource {
  x: number;
  y: number;
  z: number;
  /** Width of the column at its base (m). */
  size: number;
  /** Height the column reaches (m). */
  height: number;
  /** A fire burns at the base. */
  fire: boolean;
}

/** A hole in a building that is meant to be flown through. */
export interface Opening {
  name: string;
  x: number;
  /** Centre height above the ground at that spot (m). */
  agl: number;
  z: number;
  width: number;
  height: number;
}

export interface Warzone {
  boxes: StructBox[];
  cylinders: StructCylinder[];
  roads: Road[];
  marks: GroundMark[];
  vehicles: VehicleInst[];
  poles: Pole[];
  wires: Wire[];
  smokes: SmokeSource[];
  openings: Opening[];
  /** Named spots for the mission designer. `heading` is set where something parks facing a particular way. */
  places: Record<string, { x: number; z: number; heading?: number }>;
  /** Circles to keep trees out of. */
  clearings: { x: number; z: number; r: number }[];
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

// ------------------------------------------------------------------ roads

export const MAIN_ROAD: [number, number][] = [
  [-990, -140],
  [-760, -175],
  [-560, -212],
  [-400, -240],
  [-250, -250],
  [-110, -236],
  [-30, -168],
  [90, -150],
  [200, -95],
  [330, -50],
  [520, -40],
  [760, -10],
  [990, 30],
];

export const NORTH_ROAD: [number, number][] = [
  [-250, -250],
  [-262, -330],
  [-240, -430],
  [-270, -560],
  [-230, -700],
  [-300, -990],
];

/** Dirt track from the road to the shed beside the flying field. */
export const BASE_TRACK: [number, number][] = [
  [-110, -236],
  [-128, -165],
  [-140, -80],
  [-150, -8],
];

/** Distance from a point to a polyline, and how far along it the nearest point is. */
export function distanceToPath(points: [number, number][], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, az] = points[i]!;
    const [bx, bz] = points[i + 1]!;
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    if (d < best) best = d;
  }
  return best;
}

/** Point a distance `s` along a polyline, with the direction of travel there. */
export function pointOnPath(points: [number, number][], s: number): { x: number; z: number; dx: number; dz: number } {
  let left = s;
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, az] = points[i]!;
    const [bx, bz] = points[i + 1]!;
    const l = Math.hypot(bx - ax, bz - az);
    if (left <= l || i + 2 === points.length) {
      const t = l > 0 ? Math.max(0, Math.min(1, left / l)) : 0;
      return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / l, dz: (bz - az) / l };
    }
    left -= l;
  }
  const [x, z] = points[points.length - 1]!;
  return { x, z, dx: 1, dz: 0 };
}

export function pathLength(points: [number, number][]): number {
  let l = 0;
  for (let i = 0; i + 1 < points.length; i++) l += Math.hypot(points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]);
  return l;
}

// ------------------------------------------------------------------ building kit

type Bay = 'solid' | 'window' | 'door' | 'big' | 'wide' | 'high' | 'gap';

/** Opening in a bay: width (m), sill height, opening height. */
const BAY_OPENING: Record<Exclude<Bay, 'solid' | 'gap'>, { w: number; sill: number; h: number }> = {
  window: { w: 1.9, sill: 0.9, h: 1.6 },
  door: { w: 1.7, sill: 0, h: 2.4 },
  big: { w: 3.6, sill: 0, h: 3.3 },
  wide: { w: 4.6, sill: 0, h: 4.6 },
  high: { w: 2.2, sill: 3.3, h: 1.3 },
};

class Site {
  readonly cs: number;
  readonly sn: number;
  readonly base: number;

  constructor(
    private readonly wz: Warzone,
    private readonly world: World,
    readonly px: number,
    readonly pz: number,
    readonly yaw: number,
    readonly name: string,
  ) {
    this.cs = Math.cos(yaw);
    this.sn = Math.sin(yaw);
    this.base = world.heightAt(px, pz);
  }

  /** Local (x, z) to world. A rotation of +yaw about Y, the same as the box colliders use. */
  at(lx: number, lz: number): [number, number] {
    return [this.px + lx * this.cs + lz * this.sn, this.pz - lx * this.sn + lz * this.cs];
  }

  /** A box centred at local (lx, ly, lz), ly measured up from the site's base. `turn` adds to its yaw. */
  box(lx: number, ly: number, lz: number, hx: number, hy: number, hz: number, surface: Surface, turn = 0): void {
    if (hx <= 0.01 || hy <= 0.01 || hz <= 0.01) return;
    const [cx, cz] = this.at(lx, lz);
    this.wz.boxes.push({ box: { cx, cy: this.base + ly, cz, hx, hy, hz, yaw: this.yaw + turn }, surface });
  }

  cylinder(lx: number, ly: number, lz: number, radius: number, height: number, surface: Surface, dome = false): void {
    const [x, z] = this.at(lx, lz);
    this.wz.cylinders.push({ x, y: this.base + ly, z, radius, height, surface, dome });
  }

  opening(tag: string, lx: number, ly: number, lz: number, width: number, height: number): void {
    const [x, z] = this.at(lx, lz);
    this.wz.openings.push({ name: `${this.name}.${tag}`, x, z, agl: this.base + ly - this.world.heightAt(x, z), width, height });
  }

  /**
   * A wall from local (ax, az) to (bx, bz), which must run along X or along Z.
   * It is cut into equal bays; each bay is solid, missing, or has an opening.
   * `ragged` (0..1) knocks pieces off, for a storey that has been hit.
   */
  wall(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    y0: number,
    height: number,
    bays: Bay[],
    surface: Surface,
    r: () => number,
    ragged = 0,
    tags: (string | null)[] = [],
  ): void {
    const alongX = Math.abs(bx - ax) > Math.abs(bz - az);
    const length = alongX ? bx - ax : bz - az;
    const n = bays.length;
    const lb = length / n;
    const t = 0.16; // half thickness
    const put = (u0: number, u1: number, v0: number, v1: number): void => {
      // u along the wall, v up from y0
      if (Math.abs(u1 - u0) < 0.05 || v1 - v0 < 0.05) return;
      const uc = (u0 + u1) / 2;
      const hu = Math.abs(u1 - u0) / 2;
      const vc = y0 + (v0 + v1) / 2;
      const hv = (v1 - v0) / 2;
      if (alongX) this.box(ax + uc, vc, az, hu, hv, t, surface);
      else this.box(ax, vc, az + uc, t, hv, hu, surface);
    };
    for (let i = 0; i < n; i++) {
      const bay = bays[i]!;
      const u0 = i * lb;
      const u1 = (i + 1) * lb;
      if (bay === 'gap') continue;
      const span = Math.abs(lb);
      const broken = r() < ragged;
      const top = broken ? height * (0.35 + r() * 0.45) : height;
      if (bay === 'solid') {
        put(u0, u1, 0, top);
        continue;
      }
      const o = BAY_OPENING[bay];
      const ow = Math.min(o.w, span - 0.5);
      const oh = Math.min(o.h, height - o.sill - 0.25);
      const mid = (u0 + u1) / 2;
      const dir = Math.sign(lb) || 1;
      const o0 = mid - (dir * ow) / 2;
      const o1 = mid + (dir * ow) / 2;
      put(u0, o0, 0, top);
      put(o1, u1, 0, broken ? height * (0.35 + r() * 0.45) : height);
      if (o.sill > 0) put(o0, o1, 0, o.sill);
      // A broken bay has lost its lintel.
      if (!broken) put(o0, o1, o.sill + oh, height);
      const tag = tags[i];
      if (tag) {
        const lx = alongX ? ax + mid : ax;
        const lz = alongX ? az : az + mid;
        this.opening(tag, lx, y0 + o.sill + oh / 2, lz, ow, oh);
      }
    }
  }

  /** A floor or roof made of panels, some of them missing. `keep(i, j)` says which stay. */
  slab(y: number, w: number, d: number, nx: number, nz: number, surface: Surface, keep: (i: number, j: number) => boolean, cx = 0, cz = 0): void {
    const pw = w / nx;
    const pd = d / nz;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        if (!keep(i, j)) continue;
        this.box(cx - w / 2 + (i + 0.5) * pw, y, cz - d / 2 + (j + 0.5) * pd, pw / 2, 0.12, pd / 2, surface);
      }
    }
  }

  /** A heap of broken masonry. */
  rubble(lx: number, lz: number, radius: number, count: number, r: () => number): void {
    for (let i = 0; i < count; i++) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * radius;
      const hx = 0.35 + r() * 1.0;
      const hy = 0.12 + r() * 0.34;
      const hz = 0.3 + r() * 0.7;
      // Higher toward the middle of the heap.
      const lift = (1 - d / radius) * radius * 0.28 * r();
      this.box(lx + Math.cos(a) * d, hy * 0.6 + lift, lz + Math.sin(a) * d, hx, hy, hz, 'rubble', r() * Math.PI);
    }
  }

  yard(radius: number): void {
    this.wz.marks.push({ x: this.px, z: this.pz, radius: radius + 4, kind: 'yard' });
    this.wz.clearings.push({ x: this.px, z: this.pz, r: radius + 3 });
  }

  /** A board fence from local (ax, az) to (bx, bz), in panels, some of them missing. */
  fence(ax: number, az: number, bx: number, bz: number, r: () => number, missing = 0.3): void {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 2.6));
    const turn = Math.atan2(-(bz - az), bx - ax);
    for (let i = 0; i < n; i++) {
      if (r() < missing) continue;
      const t = (i + 0.5) / n;
      const lean = (r() - 0.5) * 0.12;
      this.box(ax + (bx - ax) * t, 0.75, az + (bz - az) * t, len / n / 2 - 0.04, 0.75, 0.04, 'wood', turn + lean);
    }
  }

  /** A small plank shed with an open front. */
  shed(lx: number, lz: number, turn: number): void {
    this.box(lx, 1.1, lz - 1.3, 1.6, 1.1, 0.06, 'wood', turn);
    const c = Math.cos(turn);
    const sn = Math.sin(turn);
    // Side walls and a sheet roof, placed by hand around the back wall.
    this.box(lx - 1.6 * c + 0 * sn, 1.1, lz + 1.6 * sn, 0.06, 1.1, 1.3, 'wood', turn);
    this.box(lx + 1.6 * c, 1.1, lz - 1.6 * sn, 0.06, 1.1, 1.3, 'wood', turn);
    this.box(lx, 2.28, lz, 1.8, 0.05, 1.5, 'roof', turn);
  }
}

/**
 * A one- or two-storey house, shelled. `front` is +1 when the street is on the
 * local +Z side, -1 when it is on the -Z side.
 */
function house(wz: Warzone, world: World, name: string, px: number, pz: number, yaw: number, front: 1 | -1, floors: number, surface: Surface, seed: number): void {
  const s = new Site(wz, world, px, pz, yaw, name);
  const r = rng(seed);
  const w = 10.5;
  const d = 8;
  const fh = 3.0;
  const f0 = 0.3;
  s.box(0, 0, 0, w / 2 + 0.25, 0.3, d / 2 + 0.25, 'concrete');
  for (let f = 0; f < floors; f++) {
    const y0 = f0 + f * fh;
    const top = f === floors - 1;
    const rag = top ? 0.55 : 0.08;
    const streetBays: Bay[] = f === 0 ? ['window', 'door', 'window'] : ['window', 'window', 'window'];
    const backBays: Bay[] = f === 0 ? ['window', 'window', 'door'] : ['window', r() < 0.5 ? 'gap' : 'window', 'window'];
    const zf = (front * d) / 2;
    s.wall(-w / 2, zf, w / 2, zf, y0, fh, streetBays, surface, r, rag, f === 0 ? [null, 'door', null] : []);
    s.wall(-w / 2, -zf, w / 2, -zf, y0, fh, backBays, surface, r, rag, f === 0 ? [null, null, 'back'] : []);
    s.wall(-w / 2, -d / 2, -w / 2, d / 2, y0, fh, ['window', f === 0 ? 'window' : 'gap'], surface, r, rag);
    s.wall(w / 2, -d / 2, w / 2, d / 2, y0, fh, [f === 0 ? 'big' : 'window', 'window'], surface, r, rag, f === 0 ? ['side', null] : []);
    // Floor above this storey: the top one is the roof, mostly gone.
    const keepChance = top ? 0.3 : 0.62;
    s.slab(y0 + fh + 0.12, w, d, 3, 2, 'concrete', () => r() < keepChance);
  }
  // A partition with a doorway, ground floor only.
  s.wall(1.6, -d / 2, 1.6, d / 2, f0, fh, ['door', 'gap'], surface, r, 0.2);
  // A couple of roof beams left hanging.
  if (floors > 0) {
    const y = f0 + floors * fh + 0.3;
    s.box(-w / 4, y, 0, 0.12, 0.14, d / 2, 'wood');
    s.box(w / 4, y, 0, 0.12, 0.14, d / 2, 'wood');
  }
  s.rubble(-w / 2 - 1.5, front * 1.5, 2.6, 9, r);
  s.rubble(w / 4, -front * (d / 2 + 1.6), 2.2, 6, r);
  // Back garden: a board fence on three sides and a shed in one corner.
  const gx = w / 2 + 3;
  const gz0 = -front * (d / 2);
  const gz1 = -front * (d / 2 + 11);
  s.fence(-gx, gz0, -gx, gz1, r);
  s.fence(gx, gz0, gx, gz1, r);
  s.fence(-gx, gz1, gx, gz1, r, 0.4);
  if (r() < 0.7) s.shed(gx - 2.4, gz1 + front * 2.2, front > 0 ? 0 : Math.PI);
  s.yard(13);
}

/**
 * A four-storey panel block with an archway through the middle and one end
 * brought down. The archway is 4 m wide and 3.4 m high: a tunnel to fly.
 */
function apartmentBlock(wz: Warzone, world: World, name: string, px: number, pz: number, yaw: number, floors: number, seed: number): void {
  const s = new Site(wz, world, px, pz, yaw, name);
  const r = rng(seed);
  const bays = 8;
  const bay = 4;
  const w = bays * bay;
  const d = 11;
  const fh = 3.0;
  const f0 = 0.3;
  s.box(0, 0, 0, w / 2 + 0.3, 0.3, d / 2 + 0.3, 'concrete');
  // How many storeys stand in each bay: the last three step down to rubble.
  const standing = (i: number): number => (i <= bays - 4 ? floors : Math.max(0, floors - (i - (bays - 4)) * 2 + (i === bays - 3 ? 1 : 0)));
  const arch = 3; // bay index of the archway
  for (let f = 0; f < floors; f++) {
    const y0 = f0 + f * fh;
    const row = (side: 1 | -1): Bay[] => {
      const out: Bay[] = [];
      for (let i = 0; i < bays; i++) {
        if (f >= standing(i)) out.push('gap');
        else if (f === 0 && i === arch) out.push('big');
        else if (r() < 0.07) out.push('gap');
        else out.push(f === 0 && i % 3 === 1 && side === 1 ? 'door' : 'window');
      }
      return out;
    };
    const rag = (f + 1 >= floors ? 0.4 : 0.06) + (f >= 2 ? 0.08 : 0);
    const tags = (tag: string): (string | null)[] => Array.from({ length: bays }, (_, i) => (f === 0 && i === arch ? tag : null));
    s.wall(-w / 2, d / 2, w / 2, d / 2, y0, fh, row(1), 'panel', r, rag, tags('arch-south'));
    s.wall(-w / 2, -d / 2, w / 2, -d / 2, y0, fh, row(-1), 'panel', r, rag, tags('arch-north'));
    // End walls. The far end exists only as high as that bay stands.
    s.wall(-w / 2, -d / 2, -w / 2, d / 2, y0, fh, ['window', 'solid', 'window'], 'panel', r, rag);
    if (f < standing(bays - 1)) s.wall(w / 2, -d / 2, w / 2, d / 2, y0, fh, ['solid', 'window', 'solid'], 'panel', r, 0.5);
    // Floor slab above, per bay, with holes; none over the archway's own height limit.
    s.slab(y0 + fh + 0.12, w, d, bays, 2, 'concrete', (i) => f < standing(i) && r() < (f + 1 >= floors ? 0.55 : 0.8));
    // A column in the middle of each bay line.
    for (let i = 1; i < bays; i++) {
      if (f < standing(i) || f < standing(i - 1)) {
        if (f === 0 && (i === arch || i === arch + 1)) continue; // tunnel walls stand here instead
        s.box(-w / 2 + i * bay, y0 + fh / 2, 0, 0.2, fh / 2, 0.2, 'concrete');
      }
    }
  }
  // Tunnel walls of the archway, ground floor, front to back.
  const ax0 = -w / 2 + arch * bay + (bay - 3.6) / 2 - 0.16;
  const ax1 = -w / 2 + (arch + 1) * bay - (bay - 3.6) / 2 + 0.16;
  s.box(ax0, f0 + fh / 2, 0, 0.16, fh / 2, d / 2, 'panel');
  s.box(ax1, f0 + fh / 2, 0, 0.16, fh / 2, d / 2, 'panel');
  // The wall leaves a 0.25 m lintel under the first floor, so the tunnel is 2.75 m high.
  s.opening('arch', -w / 2 + (arch + 0.5) * bay, f0 + 1.38, 0, 3.6, 2.75);
  // The fallen end.
  s.rubble(w / 2 - 3, 0, 6.5, 34, r);
  s.rubble(w / 2 + 3, 2, 4, 14, r);
  s.yard(22);
  wz.smokes.push({ x: s.at(w / 2 - 4, 0)[0], y: s.base + 1.5, z: s.at(w / 2 - 4, 0)[1], size: 4.5, height: 85, fire: false });
}

/** A tall single-storey shed with a vehicle door in each end and holes in the roof. */
function warehouse(wz: Warzone, world: World, name: string, px: number, pz: number, yaw: number, seed: number): void {
  const s = new Site(wz, world, px, pz, yaw, name);
  const r = rng(seed);
  const w = 24;
  const d = 12;
  const h = 6.4;
  const f0 = 0.2;
  s.box(0, 0, 0, w / 2 + 0.3, 0.2, d / 2 + 0.3, 'concrete');
  s.wall(-w / 2, -d / 2, -w / 2, d / 2, f0, h, ['wide'], 'brick', r, 0, ['west']);
  s.wall(w / 2, -d / 2, w / 2, d / 2, f0, h, ['wide'], 'brick', r, 0, ['east']);
  s.wall(-w / 2, -d / 2, w / 2, -d / 2, f0, h, ['high', 'high', 'gap', 'high', 'high', 'high'], 'brick', r, 0.12);
  s.wall(-w / 2, d / 2, w / 2, d / 2, f0, h, ['high', 'high', 'high', 'high', 'big', 'high'], 'brick', r, 0.12, [null, null, null, null, 'side', null]);
  s.slab(f0 + h + 0.12, w + 0.6, d + 0.6, 6, 3, 'roof', (i, j) => !((i === 1 && j === 1) || (i === 4 && j === 1) || (i === 2 && j === 0) || r() < 0.08));
  // Roof beams across the span.
  for (let i = 1; i < 6; i++) s.box(-w / 2 + (i * w) / 6, f0 + h - 0.25, 0, 0.14, 0.22, d / 2, 'metal');
  // Stores along one wall, leaving a clear lane down the middle.
  for (let i = 0; i < 5; i++) s.box(-w / 2 + 3 + i * 3.4, f0 + 0.6, -d / 2 + 1.3, 0.6, 0.6, 0.6, 'wood', r() * 0.4);
  s.box(-w / 2 + 6.4, f0 + 1.8, -d / 2 + 1.3, 0.6, 0.6, 0.6, 'wood', 0.3);
  s.opening('lane', 0, f0 + 2.4, 0.6, 4.6, 4.6);
  s.rubble(2, -d / 2 - 1.5, 3, 10, r);
  s.yard(17);
}

/** A row of lock-up garages with their doors gone. */
function garages(wz: Warzone, world: World, name: string, px: number, pz: number, yaw: number, front: 1 | -1, seed: number): void {
  const s = new Site(wz, world, px, pz, yaw, name);
  const r = rng(seed);
  const w = 13.5;
  const d = 7;
  const h = 3.7;
  const f0 = 0.15;
  s.box(0, 0, 0, w / 2 + 0.2, 0.15, d / 2 + 0.2, 'concrete');
  const zf = (front * d) / 2;
  s.wall(-w / 2, zf, w / 2, zf, f0, h, ['big', 'big', 'big'], 'brick', r, 0.1, ['bay1', 'bay2', 'bay3']);
  s.wall(-w / 2, -zf, w / 2, -zf, f0, h, ['solid', 'big', 'window'], 'brick', r, 0.2, [null, 'through', null]);
  s.wall(-w / 2, -d / 2, -w / 2, d / 2, f0, h, ['solid'], 'brick', r, 0.1);
  s.wall(w / 2, -d / 2, w / 2, d / 2, f0, h, ['solid'], 'brick', r, 0.3);
  // Walls between the bays, stopping short of the back so the middle bay is a way through.
  s.box(-w / 6, f0 + h / 2, zf * 0.3, 0.14, h / 2, d * 0.32, 'brick');
  s.box(w / 6, f0 + h / 2, zf * 0.3, 0.14, h / 2, d * 0.32, 'brick');
  s.slab(f0 + h + 0.12, w + 0.5, d + 0.5, 3, 2, 'roof', (i, j) => !(i === 2 && j === 0));
  s.yard(11);
}

/** A filling station: a canopy on four columns, a kiosk and two pump islands. */
function fillingStation(wz: Warzone, world: World, name: string, px: number, pz: number, yaw: number, seed: number): void {
  const s = new Site(wz, world, px, pz, yaw, name);
  const r = rng(seed);
  s.box(0, 0, 0, 10.5, 0.12, 8, 'concrete');
  // Canopy: 15 x 8.5 m, underside at 4.4 m.
  s.box(-1.5, 4.75, 0, 7.5, 0.35, 4.25, 'metal');
  for (const [cx, cz] of [
    [-7.4, -3],
    [-7.4, 3],
    [4.4, -3],
    [4.4, 3],
  ] as const) {
    s.box(cx, 2.3, cz, 0.2, 2.2, 0.2, 'metal');
  }
  for (const cx of [-5.5, 2.5]) {
    s.box(cx, 0.22, 0, 1.6, 0.1, 0.45, 'concrete');
    s.box(cx, 1.0, 0, 0.3, 0.75, 0.25, 'containerA');
  }
  s.opening('canopy', -1.5, 2.3, 0, 4.4, 3.6);
  // Kiosk beside it.
  const kx = 8.2;
  s.wall(kx - 2.5, 2.2, kx + 2.5, 2.2, 0.12, 3, ['window', 'door'], 'plaster', r, 0.3);
  s.wall(kx - 2.5, -2.2, kx + 2.5, -2.2, 0.12, 3, ['solid', 'window'], 'plaster', r, 0.3);
  s.wall(kx - 2.5, -2.2, kx - 2.5, 2.2, 0.12, 3, ['window'], 'plaster', r, 0.2);
  s.wall(kx + 2.5, -2.2, kx + 2.5, 2.2, 0.12, 3, ['solid'], 'plaster', r, 0.4);
  s.slab(3.24, 5.4, 4.8, 2, 1, 'roof', (i) => i === 0);
  // Price sign on a pole.
  s.box(-9.5, 3.2, 5.5, 0.12, 3.2, 0.12, 'metal');
  s.box(-9.5, 5.6, 5.5, 1.1, 0.8, 0.1, 'containerB');
  s.yard(15);
}

/** A water tower: a tank on four legs with a walkway of beams. */
function waterTower(wz: Warzone, world: World, name: string, px: number, pz: number, yaw: number): void {
  const s = new Site(wz, world, px, pz, yaw, name);
  const legH = 12;
  for (const [cx, cz] of [
    [-2, -2],
    [-2, 2],
    [2, -2],
    [2, 2],
  ] as const) {
    s.box(cx, legH / 2, cz, 0.16, legH / 2, 0.16, 'rust');
  }
  for (const y of [4, 8, 11.8]) {
    s.box(0, y, -2, 2.1, 0.1, 0.1, 'rust');
    s.box(0, y, 2, 2.1, 0.1, 0.1, 'rust');
    s.box(-2, y, 0, 0.1, 0.1, 2.1, 'rust');
    s.box(2, y, 0, 0.1, 0.1, 2.1, 'rust');
  }
  s.cylinder(0, legH, 0, 3.1, 4.2, 'rust', true);
  s.opening('legs', 0, 2.2, 0, 3.4, 3.2);
  s.yard(7);
}

/** A road block: barriers in a chicane, sandbagged positions, a booth and a pole across one lane. */
function checkpoint(wz: Warzone, world: World, name: string, px: number, pz: number, yaw: number, seed: number): void {
  const s = new Site(wz, world, px, pz, yaw, name);
  const r = rng(seed);
  // The road runs along local X here. Concrete barriers force a zig-zag.
  const barrier = (lx: number, lz: number, turn = 0): void => s.box(lx, 0.45, lz, 1.2, 0.45, 0.3, 'concrete', turn);
  barrier(-9, -1.6);
  barrier(-9, -4.2, 0.2);
  barrier(-2, 1.8);
  barrier(-2, 4.3, -0.15);
  barrier(6, -1.7);
  barrier(6, -4.3);
  // Sandbagged positions either side.
  const bags = (cx: number, cz: number, face: 1 | -1): void => {
    s.box(cx, 0.6, cz, 2.2, 0.6, 0.45, 'sandbag');
    s.box(cx - 2.0, 0.6, cz + face * 1.4, 0.45, 0.6, 1.6, 'sandbag');
    s.box(cx + 2.0, 0.6, cz + face * 1.4, 0.45, 0.6, 1.6, 'sandbag');
    s.box(cx, 1.35, cz, 1.4, 0.16, 0.4, 'sandbag');
  };
  bags(-5, 7.2, 1);
  bags(3, -7.4, -1);
  // Booth with a flat roof.
  s.wall(9, 5.2, 12, 5.2, 0, 2.6, ['window'], 'metal', r, 0);
  s.wall(9, 8, 12, 8, 0, 2.6, ['door'], 'metal', r, 0);
  s.wall(9, 5.2, 9, 8, 0, 2.6, ['window'], 'metal', r, 0);
  s.wall(12, 5.2, 12, 8, 0, 2.6, ['solid'], 'metal', r, 0);
  s.box(10.5, 2.75, 6.6, 1.9, 0.1, 1.8, 'roof');
  // Barrier pole across the near lane, on its post.
  s.box(1.5, 0.55, 3.6, 0.12, 0.55, 0.12, 'metal');
  s.box(1.5, 1.05, 0.9, 0.06, 0.06, 2.9, 'containerA');
  // Concrete teeth on the verges.
  for (let i = 0; i < 5; i++) {
    for (const side of [-1, 1] as const) {
      const lx = -14 + i * 1.9;
      const lz = side * (9.5 + (i % 2) * 1.2);
      s.box(lx, 0.3, lz, 0.55, 0.3, 0.55, 'concrete', 0.3 * i);
      s.box(lx, 0.8, lz, 0.3, 0.22, 0.3, 'concrete', 0.3 * i);
    }
  }
  // Fuel drums.
  for (let i = 0; i < 4; i++) s.cylinder(13.5 + (i % 2) * 0.75, 0, 3.6 + Math.floor(i / 2) * 0.75, 0.3, 0.9, i % 2 ? 'rust' : 'containerB');
  s.opening('lane', 2, 2.2, -1.2, 5, 3);
  s.yard(18);
}

/** A stack of supply crates and drums under the trees. */
function camp(wz: Warzone, world: World, name: string, px: number, pz: number, yaw: number, seed: number): void {
  const s = new Site(wz, world, px, pz, yaw, name);
  const r = rng(seed);
  for (let i = 0; i < 9; i++) {
    const lx = -4 + (i % 3) * 2.6 + (r() - 0.5) * 0.4;
    const lz = -3 + Math.floor(i / 3) * 2.4 + (r() - 0.5) * 0.4;
    s.box(lx, 0.55, lz, 0.6, 0.55, 0.6, 'wood', r() * 0.5);
    if (r() < 0.45) s.box(lx, 1.6, lz, 0.55, 0.5, 0.55, 'wood', r() * 0.8);
  }
  for (let i = 0; i < 6; i++) s.cylinder(5 + (i % 3) * 0.75, 0, -2 + Math.floor(i / 3) * 0.8, 0.3, 0.9, i % 2 ? 'rust' : 'containerC');
  // A lean-to: two posts and a sheet roof.
  s.box(-6.5, 1.3, 4, 0.1, 1.3, 0.1, 'wood');
  s.box(-2.5, 1.3, 4, 0.1, 1.3, 0.1, 'wood');
  s.box(-4.5, 2.7, 5, 2.4, 0.06, 1.6, 'roof');
  s.box(-6.5, 1.0, 6, 0.1, 1.0, 0.1, 'wood');
  s.box(-2.5, 1.0, 6, 0.1, 1.0, 0.1, 'wood');
  s.yard(12);
}

// ------------------------------------------------------------------ the layout

const PAINTS: [number, number, number][] = [
  [0.55, 0.56, 0.58], // silver
  [0.6, 0.6, 0.57], // white, dirty
  [0.035, 0.045, 0.07], // dark blue
  [0.28, 0.03, 0.025], // red
  [0.03, 0.03, 0.032], // black
  [0.16, 0.17, 0.12], // sand
  [0.05, 0.12, 0.08], // green
];
const OLIVE: [number, number, number] = [0.07, 0.085, 0.045];

/** Yaw of a building (or box) whose local X axis runs along (dx, dz). */
function yawAlong(dx: number, dz: number): number {
  return Math.atan2(-dz, dx);
}

/** Heading of something that faces along (dx, dz): 0 faces -Z, positive turns left. */
function headingAlong(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

export function buildWarzone(world: World, seed = 7): Warzone {
  const wz: Warzone = {
    boxes: [],
    cylinders: [],
    roads: [
      { points: MAIN_ROAD, width: 7, kind: 'asphalt' },
      { points: NORTH_ROAD, width: 5.5, kind: 'asphalt' },
      { points: BASE_TRACK, width: 3.6, kind: 'dirt' },
    ],
    marks: [],
    vehicles: [],
    poles: [],
    wires: [],
    smokes: [],
    openings: [],
    places: {},
    clearings: [],
  };
  const r = rng(seed * 104729 + 13);

  // The main street runs a little north of east through the village; `yA` is the
  // yaw of buildings west of the crossroads, `yB` east of it.
  const yA = yawAlong(150, -10);
  const yB = yawAlong(140, 14);
  const yN = yawAlong(-12, -80); // long side along the north road; local +Z then points east

  // --- west end of the street
  house(wz, world, 'house8', -408, -260, yA, 1, 1, 'plaster', 116);
  house(wz, world, 'house9', -392, -222, yA, -1, 2, 'brick', 117);
  house(wz, world, 'house10', -272, -228, yA, -1, 2, 'plaster', 118);
  house(wz, world, 'house11', -86, -258, yB, 1, 1, 'plaster', 119);
  house(wz, world, 'house12', -178, -224, yB, -1, 1, 'brick', 120);
  house(wz, world, 'house1', -372, -263, yA, 1, 2, 'brick', 101);
  house(wz, world, 'house2', -346, -224, yA, -1, 1, 'plaster', 102);
  house(wz, world, 'house3', -318, -266, yA, 1, 2, 'plaster', 103);
  garages(wz, world, 'garages', -300, -227, yA, -1, 104);
  // --- the crossroads
  apartmentBlock(wz, world, 'block', -203, -292, yB, 4, 105);
  apartmentBlock(wz, world, 'block2', -304, -318, yN, 3, 106);
  fillingStation(wz, world, 'station', -214, -222, yB, 107);
  // --- east end
  house(wz, world, 'house4', -160, -265, yB, 1, 2, 'brick', 108);
  warehouse(wz, world, 'warehouse', -142, -212, yB, 109);
  house(wz, world, 'house5', -118, -262, yB, 1, 1, 'brick', 110);
  // --- up the north road
  house(wz, world, 'house6', -236, -350, yN, -1, 2, 'plaster', 111);
  waterTower(wz, world, 'tower', -284, -372, 0.2);
  house(wz, world, 'house7', -276, -410, yN, 1, 1, 'brick', 112);
  // --- the road block east of the village, on the way to the field
  const cp = pointOnPath(MAIN_ROAD, pathLength(MAIN_ROAD.slice(0, 6)) + 52);
  checkpoint(wz, world, 'checkpoint', cp.x, cp.z, yawAlong(cp.dx, cp.dz), 113);
  // --- a supply dump in the woods to the south-east, and a farm ruin by the silos
  camp(wz, world, 'camp', 372, 168, 0.5, 114);
  house(wz, world, 'farm', -196, -92, 0.3, 1, 1, 'brick', 115);

  wz.places.village = { x: -250, z: -250 };
  wz.places.crossroads = { x: -250, z: -250 };
  wz.places.checkpoint = { x: cp.x, z: cp.z };
  wz.places.station = { x: -214, z: -222 };
  wz.places.warehouse = { x: -142, z: -212 };
  wz.places.block = { x: -203, z: -292 };
  wz.places.tower = { x: -284, z: -372 };
  wz.places.camp = { x: 372, z: 168 };
  wz.places.farm = { x: -196, z: -92 };
  wz.clearings.push({ x: -250, z: -250, r: 26 });
  wz.marks.push({ x: -250, z: -250, radius: 20, kind: 'yard' });

  // --- wrecks. `along` places one on a road: s metres along it, `side` metres to the right of travel.
  const vehicle = (kind: VehicleKind, x: number, z: number, heading: number, burnt: number, roll = 0, paint?: [number, number, number]): void => {
    const p = paint ?? (kind === 'car' || kind === 'bus' ? PAINTS[Math.floor(r() * PAINTS.length)]! : OLIVE);
    wz.vehicles.push({ kind, x, y: world.heightAt(x, z), z, heading, roll, paint: p, burnt });
    wz.clearings.push({ x, z, r: VEHICLE_BOX[kind].hz + 2 });
    if (burnt > 0.6) wz.marks.push({ x, z, radius: VEHICLE_BOX[kind].hz + 1.5, kind: 'scorch' });
  };
  const along = (road: [number, number][], s: number, side: number, kind: VehicleKind, turn: number, burnt: number, roll = 0): { x: number; z: number } => {
    const p = pointOnPath(road, s);
    const x = p.x - p.dz * side;
    const z = p.z + p.dx * side;
    vehicle(kind, x, z, headingAlong(p.dx, p.dz) + turn, burnt, roll);
    return { x, z };
  };
  const toVillage = pathLength(MAIN_ROAD.slice(0, 5)); // distance along the main road to the crossroads
  along(MAIN_ROAD, toVillage - 310, 1.6, 'car', 0.1, 0.2);
  along(MAIN_ROAD, toVillage - 232, -5.5, 'truck', 0.5, 1, 0.22);
  const bus = along(MAIN_ROAD, toVillage - 86, 0.4, 'bus', 1.1, 1);
  along(MAIN_ROAD, toVillage - 70, -2.6, 'car', -0.4, 0.9);
  along(MAIN_ROAD, toVillage - 124, 2.4, 'car', 3.0, 0.1);
  const hulk = along(MAIN_ROAD, toVillage - 9, -3.2, 'armour', 0.5, 1);
  along(MAIN_ROAD, toVillage + 30, 2.2, 'car', 0.2, 0.6);
  along(MAIN_ROAD, toVillage + 62, -1.2, 'truck', -0.15, 0.3);
  along(MAIN_ROAD, toVillage + 78, -1.6, 'truck', 0.1, 1);
  along(MAIN_ROAD, toVillage + 118, 4.6, 'car', 1.4, 1, 0.3);
  const burning = along(MAIN_ROAD, toVillage + 182, 1.8, 'tanker', 0.3, 1);
  along(MAIN_ROAD, toVillage + 232, -6.2, 'car', 0.35, 0.4);
  along(MAIN_ROAD, toVillage + 300, 5.2, 'armour', -0.7, 1, 0.12);
  along(MAIN_ROAD, toVillage + 420, -6, 'car', 2.6, 0.2, 0.2);
  along(MAIN_ROAD, toVillage + 560, 6.5, 'truck', 0.4, 0.8, -0.18);
  along(MAIN_ROAD, toVillage + 690, -4.8, 'car', 0.9, 1, 0.35);
  along(NORTH_ROAD, 46, 1.4, 'car', 0.2, 0.5);
  along(NORTH_ROAD, 130, -1.8, 'truck', 3.1, 1);
  along(NORTH_ROAD, 250, 3.5, 'car', -1.2, 0.9, 0.25);
  along(BASE_TRACK, 120, 0.5, 'truck', 0, 0);
  // Parked or abandoned off the road.
  vehicle('car', -216.3, -215.3, headingAlong(1, 0.1) + 0.5, 0.7); // on the station forecourt
  vehicle('car', -330, -216, yA + 1.6, 0.15);
  vehicle('truck', -146.3, -208.8, headingAlong(0.995, 0.0995), 0.2); // inside the warehouse, against the south wall
  vehicle('car', -182, -276, 0.4, 1);
  vehicle('armour', -420, -96, 2.2, 1, 0.1);
  vehicle('truck', 388, 158, 2.1, 0.1);
  vehicle('car', -186, -80, 1.2, 0.6);
  vehicle('bus', -268, -396, 0.25, 0.85, 0.08);

  // --- spots that missions put things on: kept clear of trees, and named.
  const local = (site: string, lx: number, lz: number): { x: number; z: number } => {
    const [px, pz, yaw] = SITES[site]!;
    return { x: px + lx * Math.cos(yaw) + lz * Math.sin(yaw), z: pz - lx * Math.sin(yaw) + lz * Math.cos(yaw) };
  };
  const SITES: Record<string, [number, number, number]> = {
    garages: [-300, -227, yA],
    warehouse: [-142, -212, yB],
    block: [-203, -292, yB],
    station: [-214, -222, yB],
    tower: [-284, -372, 0.2],
    farm: [-196, -92, 0.3],
    camp: [372, 168, 0.5],
    checkpoint: [cp.x, cp.z, yawAlong(cp.dx, cp.dz)],
  };
  const spot = (name: string, at: { x: number; z: number }, heading?: number, clear = 7): void => {
    wz.places[name] = heading === undefined ? { x: at.x, z: at.z } : { x: at.x, z: at.z, heading };
    wz.clearings.push({ x: at.x, z: at.z, r: clear });
  };
  const sCp = toVillage + Math.hypot(140, 14) + 52; // distance along the main road to the road block
  const verge = (s: number, side: number): { x: number; z: number; heading: number } => {
    const p = pointOnPath(MAIN_ROAD, s);
    return { x: p.x - p.dz * side, z: p.z + p.dx * side, heading: headingAlong(p.dx, p.dz) };
  };
  const vA = verge(sCp + 38, 6.5);
  const vB = verge(sCp - 36, 7);
  spot('op.truckA', vA, vA.heading + 0.2);
  spot('op.truckB', vB, vB.heading + Math.PI - 0.3);
  spot('op.wareCrate', local('warehouse', 8, 3.4), 0.4, 3);
  spot('op.blockDish', local('block', -6, -12.5), 0.6);
  spot('op.stationFuel', local('station', 2, -7), headingAlong(Math.cos(yB), -Math.sin(yB)));
  spot('op.towerMast', local('tower', 10, 8));
  spot('op.farmDrop', local('farm', -10, 11), undefined, 6);
  spot('op.campDrop', local('camp', 3, 8), undefined, 5);
  spot('op.farmWatch', { x: -150, z: -140 });
  spot('op.crossWatch', { x: -272, z: -270 });
  spot('op.cpWatch', local('checkpoint', -6, -15));
  spot('op.cpFuel', local('checkpoint', 17, -6.5), headingAlong(cp.dx, cp.dz) + 0.25);
  spot('op.crossJammer', { x: -232, z: -238 });
  spot('op.campDish', local('camp', -11, -9), 1.0);
  spot('op.campCrate', local('camp', 10, 7), 0.3);
  spot('op.campFuel', local('camp', 13, -9), 2.0);
  spot('op.campMast', local('camp', -13, 10));
  spot('op.campWatch', local('camp', 21, 16));
  spot('op.southLaunch', { x: -250, z: -128 }, 0, 8);
  spot('op.westLaunch', { x: -452, z: -204 }, -1.3, 8);
  const ex = verge(sCp + 72, 9);
  spot('op.extract', ex, undefined, 7);
  wz.places.convoyStop = pointOnPath(MAIN_ROAD, sCp + 26);
  wz.clearings.push({ x: 372, z: 168, r: 30 });

  // Spots inside buildings, under the water tower and on the track. Nothing
  // grows there, so they are named without a clearing of their own: a new
  // clearing would move every tree planted after it.
  const indoors = (name: string, at: { x: number; z: number }, heading?: number): void => {
    wz.places[name] = heading === undefined ? { x: at.x, z: at.z } : { x: at.x, z: at.z, heading };
  };
  // Things kept indoors stand clear of the outside walls, for two reasons in
  // the mission rules. A mark is checked for a clear view only up to about
  // 3 m short of the target (4 m for a long vehicle), so anything nearer a
  // wall than that could be marked through it. And a crash within 1.2 m of a
  // target counts as a hit, so a target against a wall could be hit from the
  // wrong side of it.
  // A car in the middle lock-up, nose to the street. Seen only through its two doors.
  indoors('op.garageCar', local('garages', 0, 0.3), yA);
  // Stores at the back of the right-hand lock-up, the one with the fallen roof.
  indoors('op.garageStores', local('garages', 4.5, 0.9), yA);
  // Stores on the ground floor of the big block, in the hall west of the archway, between two columns.
  indoors('op.blockStores', local('block', -10, 0.3), yB + 0.3);
  // A car left inside the archway of the big block.
  indoors('op.archCar', local('block', -2, 0.6), yB);
  // A fuel bowser inside the warehouse, just north of the lane and short of the east door.
  indoors('op.wareBowser', local('warehouse', 7.4, -1.6), headingAlong(Math.cos(yB), -Math.sin(yB)));
  // The patch of bare ground between the legs of the water tower.
  indoors('op.towerDrop', local('tower', 0, 0));
  // On the dirt track south-east of the warehouse.
  const td = pointOnPath(BASE_TRACK, 80);
  indoors('op.trackDrop', { x: td.x, z: td.z });

  wz.smokes.push({ x: hulk.x, y: world.heightAt(hulk.x, hulk.z) + 1.8, z: hulk.z, size: 2.6, height: 70, fire: true });
  wz.smokes.push({ x: burning.x, y: world.heightAt(burning.x, burning.z) + 2, z: burning.z, size: 3.2, height: 95, fire: true });
  wz.smokes.push({ x: bus.x, y: world.heightAt(bus.x, bus.z) + 2.5, z: bus.z, size: 2.2, height: 45, fire: false });
  // Far-off columns on the horizon.
  wz.smokes.push({ x: -820, y: world.heightAt(-820, 560) + 2, z: 560, size: 14, height: 260, fire: false });
  wz.smokes.push({ x: 760, y: world.heightAt(760, -700) + 2, z: -700, size: 12, height: 220, fire: false });

  // --- shell holes: thick around the village and the road block, thinner along the road
  for (let i = 0; i < 46; i++) {
    const a = r() * Math.PI * 2;
    const d = 20 + Math.sqrt(r()) * 190;
    const cx = (i % 5 === 0 ? cp.x : -250) + Math.cos(a) * d * (i % 5 === 0 ? 0.35 : 1);
    const cz = (i % 5 === 0 ? cp.z : -262) + Math.sin(a) * d * (i % 5 === 0 ? 0.35 : 0.75);
    const rad = 1.6 + r() * r() * 4.2;
    if (world.heightAt(cx, cz) < -2.5) continue;
    wz.marks.push({ x: cx, z: cz, radius: rad, kind: 'crater' });
    wz.clearings.push({ x: cx, z: cz, r: rad + 2 });
  }
  for (let i = 0; i < 22; i++) {
    const p = pointOnPath(MAIN_ROAD, 420 + r() * 1150);
    const off = (r() - 0.5) * 70;
    const rad = 1.4 + r() * 3;
    wz.marks.push({ x: p.x - p.dz * off, z: p.z + p.dx * off, radius: rad, kind: 'crater' });
    wz.clearings.push({ x: p.x - p.dz * off, z: p.z + p.dx * off, r: rad + 1.5 });
  }

  // --- power line along the north side of the main road, some spans down
  const lineStart = pathLength(MAIN_ROAD.slice(0, 3)) + 30;
  const lineEnd = pathLength(MAIN_ROAD.slice(0, 8)) - 10;
  let prev: Pole | null = null;
  let index = 0;
  for (let s = lineStart; s < lineEnd; s += 44, index++) {
    const p = pointOnPath(MAIN_ROAD, s);
    const x = p.x + p.dz * 6.8;
    const z = p.z - p.dx * 6.8;
    // No pole inside a building or a yard wall.
    let clear = true;
    for (const b of wz.boxes) {
      if (Math.hypot(b.box.cx - x, b.box.cz - z) < Math.hypot(b.box.hx, b.box.hz) + 1.2 && b.box.cy - b.box.hy < world.heightAt(x, z) + 8) {
        clear = false;
        break;
      }
    }
    const fallen = index % 7 === 4;
    if (!clear || fallen) {
      prev = null;
      continue;
    }
    const pole: Pole = { x, y: world.heightAt(x, z) - 0.3, z, height: 8.4, dx: p.dx, dz: p.dz };
    wz.poles.push(pole);
    if (prev) {
      for (const side of [-0.75, 0.75]) {
        wz.wires.push({
          ax: prev.x - prev.dz * side,
          ay: prev.y + prev.height - 0.35,
          az: prev.z + prev.dx * side,
          bx: pole.x - pole.dz * side,
          by: pole.y + pole.height - 0.35,
          bz: pole.z + pole.dx * side,
          sag: 0.9,
        });
      }
    }
    prev = pole;
  }

  return wz;
}

/** Number of straight pieces a hanging wire is drawn and collided as. */
export const WIRE_SEGMENTS = 5;

/** Point on a hanging wire, t from 0 to 1. */
export function wirePoint(w: Wire, t: number, out: { x: number; y: number; z: number }): void {
  out.x = w.ax + (w.bx - w.ax) * t;
  out.z = w.az + (w.bz - w.az) * t;
  out.y = w.ay + (w.by - w.ay) * t - w.sag * 4 * t * (1 - t);
}

/** Colliders for the parts that are not in the box and cylinder lists: vehicles, poles and wires. */
export function warzoneColliders(wz: Warzone): { boxes: Box[]; capsules: Capsule[] } {
  const boxes: Box[] = [];
  const capsules: Capsule[] = [];
  for (const v of wz.vehicles) {
    const s = VEHICLE_BOX[v.kind];
    const sink = v.burnt > 0.6 ? 0.15 : 0;
    boxes.push({ cx: v.x, cy: v.y + s.hy - sink, cz: v.z, hx: s.hx, hy: s.hy, hz: s.hz, yaw: v.heading });
  }
  for (const p of wz.poles) {
    capsules.push({ ax: p.x, ay: p.y, az: p.z, bx: p.x, by: p.y + p.height, bz: p.z, r: 0.14 });
    capsules.push({ ax: p.x - p.dz * 0.9, ay: p.y + p.height - 0.4, az: p.z + p.dx * 0.9, bx: p.x + p.dz * 0.9, by: p.y + p.height - 0.4, bz: p.z - p.dx * 0.9, r: 0.08 });
  }
  const a = { x: 0, y: 0, z: 0 };
  const b = { x: 0, y: 0, z: 0 };
  for (const w of wz.wires) {
    for (let i = 0; i < WIRE_SEGMENTS; i++) {
      wirePoint(w, i / WIRE_SEGMENTS, a);
      wirePoint(w, (i + 1) / WIRE_SEGMENTS, b);
      capsules.push({ ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, r: 0.03 });
    }
  }
  return { boxes, capsules };
}
