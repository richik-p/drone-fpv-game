/**
 * The physical world as the simulation sees it: a height field, a set of
 * static colliders and a wind field. The renderer draws from the same data,
 * so what the pilot sees is exactly what the quad collides with.
 *
 * No three.js or DOM imports here: this module runs under Node for tests.
 */

import { BASE_TRACK, distanceToPath, MAIN_ROAD, NORTH_ROAD } from './warzone';

export interface ContactOut {
  depth: number;
  nx: number;
  ny: number;
  nz: number;
  /** `tag` of the collider that was hit (a tree's index for trunks and crowns), or -1. Written by `World.collide`. */
  tag?: number;
}

/** Where a point is inside a tree's foliage. */
export interface FoliageOut {
  /** How far inside the surface of the crown (m). */
  depth: number;
  /** Radius of the crown at that point (m). */
  radius: number;
  /** Direction from the crown's axis to the point (unit vector). */
  nx: number;
  ny: number;
  nz: number;
  /** The tree's index, or -1. */
  tag: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface SimWorld {
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out: Vec3Like): void;
  /**
   * Deepest penetration of a sphere into any static collider. Foliage counts
   * as solid here (it blocks a view and is not somewhere to put things) unless
   * `hardOnly` is set, which is what the quad's own contacts use.
   */
  collide(x: number, y: number, z: number, r: number, out: ContactOut, hardOnly?: boolean): boolean;
  /** Deepest penetration of a sphere into foliage, if the world has any. */
  foliage?(x: number, y: number, z: number, r: number, out: FoliageOut): boolean;
  wind(x: number, y: number, z: number, t: number, out: Vec3Like): void;
  /** Height of the water surface (world Y). Wherever the ground is lower than this, there is water. */
  readonly waterLevel?: number;
}

// ---------------------------------------------------------------- noise

function hash2(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Value noise in [-1, 1]. */
export function valueNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fz = smooth(z - iz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz) * 2 - 1;
}

export function fbm(x: number, z: number, seed: number, octaves: number): number {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x * freq, z * freq, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------- terrain

export const WORLD_SIZE = 2048;
export const TERRAIN_CELLS = 512;
export const WATER_LEVEL = -3.2;
const ROADS = [MAIN_ROAD, NORTH_ROAD, BASE_TRACK];

/** Radius of the flat flying field around the origin (m). */
export const FIELD_RADIUS = 150;

/** Analytic terrain height. Used once to bake the grid. */
export function terrainFunction(x: number, z: number, seed = 7): number {
  const r = Math.hypot(x, z);
  // Rolling hills that grow with distance from the field.
  const hills = fbm(x / 420, z / 420, seed, 5);
  const ridges = 1 - Math.abs(fbm(x / 260 + 31, z / 260 - 12, seed + 5, 4));
  const detail = fbm(x / 46, z / 46, seed + 11, 3);
  const far = smoothstep(FIELD_RADIUS, 900, r);
  let h = hills * 62 * far + ridges * ridges * 38 * far * far + detail * 2.2 * smoothstep(FIELD_RADIUS, 420, r);
  // Base rise toward the rim so the horizon is ringed by high ground.
  h += smoothstep(560, 1100, r) * 70;
  // A lake basin north-east of the field.
  const lx = x - 300;
  const lz = z + 250;
  const lake = Math.exp(-(lx * lx / (190 * 190) + lz * lz / (120 * 120)));
  h -= lake * 13;
  // Gentle undulation on the field itself so it does not look like a table.
  h += fbm(x / 60, z / 60, seed + 3, 2) * 0.18 * (1 - far);
  // The village stands on nearly level ground, at about the height of the field.
  const toVillage = Math.hypot(x - VILLAGE_CENTRE[0], z - VILLAGE_CENTRE[1]);
  const level = 1 - smoothstep(170, 330, toVillage);
  h += (h * 0.12 + 0.3 - h) * level;
  // Roads run on a low embankment wherever the ground would otherwise be wet.
  let toRoad = Infinity;
  for (const road of ROADS) toRoad = Math.min(toRoad, distanceToPath(road, x, z));
  if (toRoad < 26) {
    const bank = 1 - smoothstep(9, 26, toRoad);
    const dry = WATER_LEVEL + 1.4;
    if (h < dry) h += (dry - h) * bank;
  }
  return h;
}

/** Middle of the level ground the village is built on. */
export const VILLAGE_CENTRE: [number, number] = [-250, -290];

export interface Capsule {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  r: number;
  /**
   * Foliage. Line of sight and clearance checks treat it as solid; the quad
   * can push through it, at a price (see `Quad`).
   */
  soft?: boolean;
  /** Free for whoever adds the collider. Trees put their index here. */
  tag?: number;
}

export interface Box {
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
  /** Rotation about +Y (rad). */
  yaw: number;
}

export interface WindConfig {
  /** Mean wind speed at 10 m (m/s). */
  speed: number;
  /** Direction the wind blows toward, radians from +X toward +Z. */
  heading: number;
  /** Gust intensity 0..1. */
  gust: number;
}

const CELL = 16;
/** Colliders are registered this far beyond their bounds so sphere queries near a cell edge still find them. */
const GRID_MARGIN = 0.75;

function cellKey(ix: number, iz: number): number {
  return (ix + 4096) * 8192 + (iz + 4096);
}

export class World implements SimWorld {
  readonly size: number;
  readonly cells: number;
  readonly heights: Float32Array;
  readonly capsules: Capsule[] = [];
  readonly boxes: Box[] = [];
  windConfig: WindConfig = { speed: 0, heading: 0.6, gust: 0 };
  /** The lake and every other hollow fill to this height. */
  readonly waterLevel: number = WATER_LEVEL;

  private readonly capGrid = new Map<number, number[]>();
  private readonly boxGrid = new Map<number, number[]>();
  private readonly step: number;

  /**
   * @param flat when set, builds a perfectly flat world at that height (tests).
   */
  constructor(opts: { flat?: number; seed?: number; cells?: number; size?: number } = {}) {
    this.size = opts.size ?? WORLD_SIZE;
    this.cells = opts.cells ?? (opts.flat !== undefined ? 2 : TERRAIN_CELLS);
    this.step = this.size / this.cells;
    const n = this.cells + 1;
    this.heights = new Float32Array(n * n);
    if (opts.flat !== undefined) {
      this.heights.fill(opts.flat);
    } else {
      const half = this.size / 2;
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          this.heights[j * n + i] = terrainFunction(i * this.step - half, j * this.step - half, opts.seed ?? 7);
        }
      }
    }
  }

  /** Height by interpolating the baked grid with the same triangle split the mesh uses. */
  heightAt(x: number, z: number): number {
    const n = this.cells + 1;
    const half = this.size / 2;
    let gx = (x + half) / this.step;
    let gz = (z + half) / this.step;
    if (gx < 0) gx = 0;
    else if (gx > this.cells - 1e-6) gx = this.cells - 1e-6;
    if (gz < 0) gz = 0;
    else if (gz > this.cells - 1e-6) gz = this.cells - 1e-6;
    const ix = gx | 0;
    const iz = gz | 0;
    const fx = gx - ix;
    const fz = gz - iz;
    const h = this.heights;
    const h00 = h[iz * n + ix]!;
    const h10 = h[iz * n + ix + 1]!;
    const h01 = h[(iz + 1) * n + ix]!;
    const h11 = h[(iz + 1) * n + ix + 1]!;
    // Split along the (1,0)-(0,1) diagonal, matching THREE.PlaneGeometry.
    if (fx + fz <= 1) return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }

  normalAt(x: number, z: number, out: Vec3Like): void {
    const e = this.step * 0.5;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    const nx = -dx;
    const ny = 2 * e;
    const nz = -dz;
    const l = Math.hypot(nx, ny, nz);
    out.x = nx / l;
    out.y = ny / l;
    out.z = nz / l;
  }

  addCapsule(c: Capsule): void {
    const idx = this.capsules.push(c) - 1;
    const m = c.r + GRID_MARGIN;
    this.insert(this.capGrid, idx, Math.min(c.ax, c.bx) - m, Math.max(c.ax, c.bx) + m, Math.min(c.az, c.bz) - m, Math.max(c.az, c.bz) + m);
  }

  addBox(b: Box): void {
    const idx = this.boxes.push(b) - 1;
    const rad = Math.hypot(b.hx, b.hz) + GRID_MARGIN;
    this.insert(this.boxGrid, idx, b.cx - rad, b.cx + rad, b.cz - rad, b.cz + rad);
  }

  clearColliders(): void {
    this.capsules.length = 0;
    this.boxes.length = 0;
    this.capGrid.clear();
    this.boxGrid.clear();
  }

  private insert(grid: Map<number, number[]>, idx: number, x0: number, x1: number, z0: number, z1: number): void {
    const i0 = Math.floor(x0 / CELL);
    const i1 = Math.floor(x1 / CELL);
    const j0 = Math.floor(z0 / CELL);
    const j1 = Math.floor(z1 / CELL);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = cellKey(i, j);
        let list = grid.get(k);
        if (!list) {
          list = [];
          grid.set(k, list);
        }
        list.push(idx);
      }
    }
  }

  collide(x: number, y: number, z: number, r: number, out: ContactOut, hardOnly = false): boolean {
    const key = cellKey(Math.floor(x / CELL), Math.floor(z / CELL));
    let best = 0;
    out.tag = -1;
    const caps = this.capGrid.get(key);
    if (caps) {
      for (let k = 0; k < caps.length; k++) {
        const c = this.capsules[caps[k]!]!;
        if (hardOnly && c.soft) continue;
        const abx = c.bx - c.ax;
        const aby = c.by - c.ay;
        const abz = c.bz - c.az;
        const len2 = abx * abx + aby * aby + abz * abz;
        let t = len2 > 0 ? ((x - c.ax) * abx + (y - c.ay) * aby + (z - c.az) * abz) / len2 : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const dx = x - (c.ax + abx * t);
        const dy = y - (c.ay + aby * t);
        const dz = z - (c.az + abz * t);
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const pen = c.r + r - d;
        if (pen > best) {
          best = pen;
          out.tag = c.tag ?? -1;
          if (d > 1e-6) {
            out.nx = dx / d;
            out.ny = dy / d;
            out.nz = dz / d;
          } else {
            out.nx = 0;
            out.ny = 1;
            out.nz = 0;
          }
        }
      }
    }
    const boxes = this.boxGrid.get(key);
    if (boxes) {
      for (let k = 0; k < boxes.length; k++) {
        const b = this.boxes[boxes[k]!]!;
        const cs = Math.cos(b.yaw);
        const sn = Math.sin(b.yaw);
        const rx = x - b.cx;
        const rz = z - b.cz;
        // world -> box local (inverse yaw rotation)
        const lx = rx * cs - rz * sn;
        const lz = rx * sn + rz * cs;
        const ly = y - b.cy;
        const qx = Math.abs(lx) - b.hx;
        const qy = Math.abs(ly) - b.hy;
        const qz = Math.abs(lz) - b.hz;
        if (qx > r || qy > r || qz > r) continue;
        let nx = 0;
        let ny = 0;
        let nz = 0;
        let pen: number;
        if (qx <= 0 && qy <= 0 && qz <= 0) {
          // Centre is inside the box: push out through the nearest face.
          if (qx > qy && qx > qz) {
            nx = Math.sign(lx) || 1;
            pen = r - qx;
          } else if (qy > qz) {
            ny = Math.sign(ly) || 1;
            pen = r - qy;
          } else {
            nz = Math.sign(lz) || 1;
            pen = r - qz;
          }
        } else {
          const ox = Math.max(qx, 0) * (Math.sign(lx) || 1);
          const oy = Math.max(qy, 0) * (Math.sign(ly) || 1);
          const oz = Math.max(qz, 0) * (Math.sign(lz) || 1);
          const d = Math.sqrt(ox * ox + oy * oy + oz * oz);
          pen = r - d;
          if (pen <= 0) continue;
          nx = ox / d;
          ny = oy / d;
          nz = oz / d;
        }
        if (pen > best) {
          best = pen;
          out.tag = -1;
          // box local -> world
          out.nx = nx * cs + nz * sn;
          out.ny = ny;
          out.nz = -nx * sn + nz * cs;
        }
      }
    }
    out.depth = best;
    return best > 0;
  }

  /** Deepest penetration of a sphere into foliage (the soft capsules). */
  foliage(x: number, y: number, z: number, r: number, out: FoliageOut): boolean {
    const caps = this.capGrid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    let best = 0;
    if (caps) {
      for (let k = 0; k < caps.length; k++) {
        const c = this.capsules[caps[k]!]!;
        if (!c.soft) continue;
        const abx = c.bx - c.ax;
        const aby = c.by - c.ay;
        const abz = c.bz - c.az;
        const len2 = abx * abx + aby * aby + abz * abz;
        let t = len2 > 0 ? ((x - c.ax) * abx + (y - c.ay) * aby + (z - c.az) * abz) / len2 : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const dx = x - (c.ax + abx * t);
        const dy = y - (c.ay + aby * t);
        const dz = z - (c.az + abz * t);
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const pen = c.r + r - d;
        // Deepest relative to the crown's size: the middle of a small crown is as dense as the middle of a big one.
        if (pen > 0 && pen / c.r > best) {
          best = pen / c.r;
          out.depth = pen;
          out.radius = c.r;
          out.tag = c.tag ?? -1;
          if (d > 1e-6) {
            out.nx = dx / d;
            out.ny = dy / d;
            out.nz = dz / d;
          } else {
            out.nx = 0;
            out.ny = 1;
            out.nz = 0;
          }
        }
      }
    }
    if (best <= 0) out.depth = 0;
    return best > 0;
  }

  wind(x: number, y: number, z: number, t: number, out: Vec3Like): void {
    const w = this.windConfig;
    if (w.speed <= 0) {
      out.x = out.y = out.z = 0;
      return;
    }
    const agl = Math.max(0.2, y - this.heightAt(x, z));
    // Logarithmic boundary layer: calmer close to the ground.
    const shear = Math.min(1.35, Math.log(1 + agl / 0.3) / Math.log(1 + 10 / 0.3));
    // Gusts: slow swells plus faster turbulence that drifts with the wind.
    const g = w.gust;
    const sx = x * 0.013 - t * 0.21;
    const sz = z * 0.013 + t * 0.17;
    const swell = Math.sin(t * 0.37 + x * 0.004) * 0.5 + Math.sin(t * 0.83 + z * 0.006 + 1.7) * 0.3;
    const turbA = valueNoise(sx * 3, sz * 3 + t * 0.6, 91);
    const turbB = valueNoise(sx * 3 + 40, sz * 3 - t * 0.5, 137);
    const turbC = valueNoise(sx * 5 - 13, t * 1.3, 53);
    const speed = w.speed * shear * (1 + g * swell * 0.55);
    const dirX = Math.cos(w.heading);
    const dirZ = Math.sin(w.heading);
    const tu = w.speed * g * 0.45;
    out.x = dirX * speed + turbA * tu;
    out.z = dirZ * speed + turbB * tu;
    out.y = turbC * tu * 0.5;
  }
}
