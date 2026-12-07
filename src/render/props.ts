/**
 * Vehicles, power lines and mission objects, modelled from boxes and
 * cylinders with per-vertex colour. Static props are merged into one mesh;
 * things a mission moves or destroys get meshes of their own.
 *
 * Vehicle frame: +X right, +Y up, forward is -Z, wheels on y = 0.
 */

import * as THREE from 'three';
import type { TargetKind } from '../game/missionTypes';
import { WIRE_SEGMENTS, wirePoint, type VehicleInst, type VehicleKind, type Warzone } from '../sim/warzone';
import { grungeTexture } from './textures';

type RGB = [number, number, number];

const TYRE: RGB = [0.012, 0.012, 0.013];
const RIM: RGB = [0.16, 0.16, 0.17];
const GLASS: RGB = [0.012, 0.018, 0.024];
const DARK: RGB = [0.022, 0.022, 0.024];
const CHARRED: RGB = [0.016, 0.013, 0.011];
const RUST: RGB = [0.11, 0.045, 0.022];
const WOOD: RGB = [0.13, 0.085, 0.045];
const CANVAS: RGB = [0.09, 0.095, 0.055];
const STEEL: RGB = [0.2, 0.21, 0.22];
const LAMP: RGB = [0.75, 0.72, 0.62];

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

/** Collects triangles with position, normal, colour and a box-projected UV (one repeat per 2 m). */
class Mesher {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly n3 = new THREE.Matrix3();
  private readonly v = new THREE.Vector3();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();

  /** Everything added from now on is transformed by `matrix`. */
  transform(matrix: THREE.Matrix4 | null): void {
    if (matrix) this.m.copy(matrix);
    else this.m.identity();
    this.n3.getNormalMatrix(this.m);
  }

  private tri(p: number[][], color: RGB, smooth: number[][] | null): void {
    // Flat normal from the local triangle, unless smooth normals are supplied.
    this.a.set(p[0]![0]!, p[0]![1]!, p[0]![2]!);
    this.b.set(p[1]![0]!, p[1]![1]!, p[1]![2]!);
    this.c.set(p[2]![0]!, p[2]![1]!, p[2]![2]!);
    const flat = this.b.clone().sub(this.a).cross(this.c.clone().sub(this.a)).normalize();
    const ax = Math.abs(flat.x);
    const ay = Math.abs(flat.y);
    const az = Math.abs(flat.z);
    for (let i = 0; i < 3; i++) {
      const [x, y, z] = p[i] as [number, number, number];
      // UV from the two axes the face lies in.
      if (ax >= ay && ax >= az) this.uv.push(z / 2, y / 2);
      else if (ay >= az) this.uv.push(x / 2, z / 2);
      else this.uv.push(x / 2, y / 2);
      this.v.set(x, y, z).applyMatrix4(this.m);
      this.pos.push(this.v.x, this.v.y, this.v.z);
      if (smooth) this.v.set(smooth[i]![0]!, smooth[i]![1]!, smooth[i]![2]!);
      else this.v.copy(flat);
      this.v.applyMatrix3(this.n3).normalize();
      this.nor.push(this.v.x, this.v.y, this.v.z);
      this.col.push(color[0], color[1], color[2]);
    }
  }

  private quad(p0: number[], p1: number[], p2: number[], p3: number[], color: RGB): void {
    this.tri([p0, p1, p2], color, null);
    this.tri([p0, p2, p3], color, null);
  }

  /**
   * A box from (x0, y0, z0) to (x1, y1, z1). The top face can be made smaller
   * (`topX`, `topZ` as fractions of the bottom) and slid along Z (`shiftZ`),
   * which is how cabs, bonnets and hulls get their slopes.
   */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: RGB, topX = 1, topZ = 1, shiftZ = 0): void {
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const hx = ((x1 - x0) / 2) * topX;
    const hz = ((z1 - z0) / 2) * topZ;
    const b = [
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y0, z1],
      [x0, y0, z1],
    ];
    const t = [
      [cx - hx, y1, cz - hz + shiftZ],
      [cx + hx, y1, cz - hz + shiftZ],
      [cx + hx, y1, cz + hz + shiftZ],
      [cx - hx, y1, cz + hz + shiftZ],
    ];
    this.quad(t[0]!, t[3]!, t[2]!, t[1]!, color); // top
    this.quad(b[0]!, b[1]!, b[2]!, b[3]!, color); // bottom
    this.quad(b[0]!, t[0]!, t[1]!, b[1]!, color); // -Z side
    this.quad(b[2]!, t[2]!, t[3]!, b[3]!, color); // +Z side
    this.quad(b[1]!, t[1]!, t[2]!, b[2]!, color); // +X side
    this.quad(b[3]!, t[3]!, t[0]!, b[0]!, color); // -X side
  }

  /** A cylinder along `axis`, centred at (cx, cy, cz). `r1` is the radius at the far end, for cones. */
  cylinder(axis: 'x' | 'y' | 'z', cx: number, cy: number, cz: number, r0: number, length: number, color: RGB, segs = 12, cap: RGB | null = null, r1 = r0): void {
    const point = (u: number, a: number, r: number): number[] => {
      const p = Math.cos(a) * r;
      const q = Math.sin(a) * r;
      if (axis === 'x') return [cx + u, cy + p, cz + q];
      if (axis === 'y') return [cx + q, cy + u, cz + p];
      return [cx + p, cy + q, cz + u];
    };
    const normal = (a: number): number[] => {
      const p = Math.cos(a);
      const q = Math.sin(a);
      if (axis === 'x') return [0, p, q];
      if (axis === 'y') return [q, 0, p];
      return [p, q, 0];
    };
    const h = length / 2;
    const centre0 = point(-h, 0, 0);
    const centre1 = point(h, 0, 0);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const p00 = point(-h, a0, r0);
      const p01 = point(-h, a1, r0);
      const p10 = point(h, a0, r1);
      const p11 = point(h, a1, r1);
      const n0 = normal(a0);
      const n1 = normal(a1);
      this.tri([p00, p10, p11], color, [n0, n0, n1]);
      this.tri([p00, p11, p01], color, [n0, n1, n1]);
      const cc = cap ?? color;
      if (r0 > 0.001) this.tri([centre0, p00, p01], cc, null);
      if (r1 > 0.001) this.tri([centre1, p11, p10], cc, null);
    }
  }

  /** A wheel on an axle across the vehicle: tyre, with a rim showing on the outside. */
  wheel(x: number, y: number, z: number, radius: number, width: number, burnt: number): void {
    if (burnt > 0.8) {
      // Tyre burnt away: a bare rim sitting lower.
      this.cylinder('x', x, radius * 0.62, z, radius * 0.6, width * 0.7, RUST, 10, CHARRED);
      return;
    }
    this.cylinder('x', x, y, z, radius, width, mix(TYRE, CHARRED, burnt), 14);
    this.cylinder('x', x + Math.sign(x) * (width / 2 + 0.005), y, z, radius * 0.56, 0.02, mix(RIM, RUST, burnt), 10);
  }

  geometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function scale(a: RGB, k: number): RGB {
  return [a[0] * k, a[1] * k, a[2] * k];
}

/** Paint that has been through a fire: rust where it was hot, soot above. */
function scorched(paint: RGB, burnt: number, r: () => number): RGB {
  if (burnt <= 0) return paint;
  const ash = mix(RUST, CHARRED, 0.25 + r() * 0.6);
  return mix(paint, ash, Math.min(1, burnt * (0.75 + r() * 0.4)));
}

// ------------------------------------------------------------------ vehicles

function car(m: Mesher, paint: RGB, burnt: number, r: () => number): void {
  const p = (): RGB => scorched(paint, burnt, r);
  const glass = burnt > 0.5 ? CHARRED : GLASS;
  const drop = burnt > 0.8 ? -0.14 : 0;
  m.box(-0.88, 0.3 + drop, -2.12, 0.88, 0.62 + drop, 2.12, p()); // sills and floor
  m.box(-0.88, 0.62 + drop, -2.12, 0.88, 0.9 + drop, 2.1, p(), 0.97, 0.97); // waist
  m.box(-0.84, 0.62 + drop, -2.14, 0.84, 0.86 + drop, -1.2, p(), 0.95, 0.9, 0.1); // bonnet rise
  m.box(-0.8, 0.9 + drop, -0.75, 0.8, 1.4 + drop, 1.45, glass, 0.86, 0.66, 0.1); // glasshouse
  m.box(-0.7, 1.4 + drop, -0.25, 0.7, 1.45 + drop, 0.95, p()); // roof
  m.box(-0.9, 0.28 + drop, -2.2, 0.9, 0.5 + drop, -2.05, burnt > 0.5 ? CHARRED : DARK); // bumpers
  m.box(-0.9, 0.28 + drop, 2.05, 0.9, 0.5 + drop, 2.2, burnt > 0.5 ? CHARRED : DARK);
  if (burnt < 0.5) {
    m.box(-0.8, 0.62, -2.16, -0.5, 0.76, -2.12, LAMP);
    m.box(0.5, 0.62, -2.16, 0.8, 0.76, -2.12, LAMP);
    m.box(-0.82, 0.66, 2.1, -0.55, 0.8, 2.14, [0.3, 0.01, 0.01]);
    m.box(0.55, 0.66, 2.1, 0.82, 0.8, 2.14, [0.3, 0.01, 0.01]);
  }
  for (const x of [-0.8, 0.8]) for (const z of [-1.32, 1.38]) m.wheel(x, 0.32, z, 0.32, 0.22, burnt);
}

function truck(m: Mesher, paint: RGB, burnt: number, r: () => number, body: 'canvas' | 'tank'): void {
  const p = (): RGB => scorched(paint, burnt, r);
  const drop = burnt > 0.8 ? -0.22 : 0;
  const glass = burnt > 0.5 ? CHARRED : GLASS;
  m.box(-0.5, 0.72 + drop, -3.5, 0.5, 1.02 + drop, 3.62, burnt > 0.5 ? CHARRED : DARK); // chassis
  // Cab
  m.box(-1.2, 1.02 + drop, -3.62, 1.2, 1.95 + drop, -1.72, p());
  m.box(-1.2, 1.95 + drop, -3.62, 1.2, 2.72 + drop, -1.72, p(), 0.94, 0.86, 0.08);
  m.box(-1.02, 2.0 + drop, -3.66, 1.02, 2.58 + drop, -3.56, glass, 0.94, 1, 0.05); // windscreen
  m.box(-1.23, 2.0 + drop, -3.2, -1.18, 2.55 + drop, -2.2, glass);
  m.box(1.18, 2.0 + drop, -3.2, 1.23, 2.55 + drop, -2.2, glass);
  m.box(-1.22, 0.72 + drop, -3.74, 1.22, 1.06 + drop, -3.56, burnt > 0.5 ? CHARRED : DARK); // bumper
  if (burnt < 0.5) {
    m.box(-1.05, 1.12, -3.66, -0.7, 1.32, -3.6, LAMP);
    m.box(0.7, 1.12, -3.66, 1.05, 1.32, -3.6, LAMP);
  }
  m.cylinder('z', -0.98, 0.9 + drop, -0.7, 0.28, 1.2, burnt > 0.5 ? RUST : DARK, 10);
  if (body === 'tank') {
    // Fuel tank on cradles.
    m.cylinder('z', 0, 2.2 + drop, 1.05, 1.12, 4.9, p(), 18, scale(p(), 0.8));
    m.box(-1.0, 1.02 + drop, -1.2, 1.0, 1.25 + drop, 3.4, burnt > 0.5 ? CHARRED : DARK);
    m.box(-0.25, 3.3 + drop, 0.3, 0.25, 3.42 + drop, 1.8, STEEL); // hatch walkway
    m.cylinder('y', 0, 3.4 + drop, 0.2, 0.28, 0.14, STEEL, 10);
  } else {
    // Load bed with drop sides and a canvas tilt.
    m.box(-1.24, 1.02 + drop, -1.55, 1.24, 1.2 + drop, 3.64, mix(WOOD, CHARRED, burnt));
    m.box(-1.24, 1.2 + drop, -1.55, -1.18, 1.85 + drop, 3.64, p());
    m.box(1.18, 1.2 + drop, -1.55, 1.24, 1.85 + drop, 3.64, p());
    m.box(-1.24, 1.2 + drop, 3.58, 1.24, 1.85 + drop, 3.64, p());
    m.box(-1.24, 1.2 + drop, -1.55, 1.24, 1.85 + drop, -1.49, p());
    if (burnt < 0.75) {
      const cloth = mix(CANVAS, scale(paint, 0.9), 0.35);
      m.box(-1.22, 1.85, -1.5, 1.22, 2.5, 3.6, scorched(cloth, burnt, r));
      m.box(-1.22, 2.5, -1.5, 1.22, 3.05, 3.6, scorched(cloth, burnt, r), 0.72, 1);
    } else {
      // Only the hoops are left.
      for (const z of [-1.3, 0.3, 1.9, 3.4]) {
        m.box(-1.2, 1.85 + drop, z - 0.03, -1.14, 2.9 + drop, z + 0.03, CHARRED);
        m.box(1.14, 1.85 + drop, z - 0.03, 1.2, 2.9 + drop, z + 0.03, CHARRED);
        m.box(-1.2, 2.84 + drop, z - 0.03, 1.2, 2.9 + drop, z + 0.03, CHARRED);
      }
    }
  }
  for (const x of [-1.06, 1.06]) for (const z of [-2.65, 1.65, 2.95]) m.wheel(x, 0.52, z, 0.52, 0.34, burnt);
}

function bus(m: Mesher, paint: RGB, burnt: number, r: () => number): void {
  const p = (): RGB => scorched(paint, burnt, r);
  const glass = burnt > 0.5 ? CHARRED : GLASS;
  const drop = burnt > 0.8 ? -0.2 : 0;
  m.box(-1.27, 0.42 + drop, -5.5, 1.27, 1.5 + drop, 5.5, p());
  m.box(-1.27, 1.5 + drop, -5.5, 1.27, 2.5 + drop, 5.5, p(), 0.985, 0.995);
  m.box(-1.25, 2.5 + drop, -5.48, 1.25, 3.04 + drop, 5.48, scale(p(), 0.9), 0.9, 0.985);
  // Window band: a row of panes down each side, and the windscreen.
  for (let i = 0; i < 9; i++) {
    const z0 = -4.3 + i * 1.05;
    for (const x of [-1.285, 1.265]) m.box(x, 1.58 + drop, z0, x + 0.02, 2.42 + drop, z0 + 0.9, glass);
  }
  m.box(-1.1, 1.5 + drop, -5.53, 1.1, 2.5 + drop, -5.49, glass);
  m.box(-1.1, 1.7 + drop, 5.49, 1.1, 2.4 + drop, 5.53, glass);
  m.box(-1.29, 0.42 + drop, -5.56, 1.29, 0.8 + drop, -5.44, burnt > 0.5 ? CHARRED : DARK);
  m.box(-1.29, 0.42 + drop, 5.44, 1.29, 0.8 + drop, 5.56, burnt > 0.5 ? CHARRED : DARK);
  for (const x of [-1.1, 1.1]) for (const z of [-3.5, 3.3]) m.wheel(x, 0.5, z, 0.5, 0.32, burnt);
}

function armour(m: Mesher, paint: RGB, burnt: number, r: () => number): void {
  const p = (): RGB => scorched(paint, Math.max(burnt, 0.35), r);
  // Tracks with their wheels.
  for (const side of [-1, 1]) {
    const x0 = side * 1.2;
    const x1 = side * 1.7;
    m.box(Math.min(x0, x1), 0, -3.3, Math.max(x0, x1), 0.86, 3.3, burnt > 0.5 ? CHARRED : DARK, 1, 0.9);
    for (let i = 0; i < 6; i++) m.cylinder('x', side * 1.72, 0.4, -2.6 + i * 1.04, 0.36, 0.06, mix(STEEL, RUST, burnt), 10);
  }
  m.box(-1.25, 0.4, -3.2, 1.25, 1.0, 3.25, p()); // lower hull
  m.box(-1.6, 1.0, -3.3, 1.6, 1.42, 3.3, p(), 0.92, 0.88, 0.2); // upper hull, sloped front
  m.box(-1.55, 0.86, -3.36, 1.55, 1.06, 3.36, p(), 1, 1); // track guards
  // Turret, knocked a little askew, and its gun.
  m.cylinder('y', 0.1, 1.72, -0.35, 1.15, 0.62, p(), 16, scale(p(), 0.85), 0.95);
  m.box(-0.35, 2.0, -0.2, 0.25, 2.2, 0.5, p());
  m.cylinder('z', 0.25, 1.74, -2.9, 0.085, 4.2, mix(STEEL, RUST, burnt), 8);
  m.cylinder('z', 0.25, 1.74, -1.55, 0.2, 0.7, p(), 10);
}

function buildVehicle(m: Mesher, kind: VehicleKind, paint: RGB, burnt: number, seed: number): void {
  const r = rng(seed);
  if (kind === 'car') car(m, paint, burnt, r);
  else if (kind === 'truck') truck(m, paint, burnt, r, 'canvas');
  else if (kind === 'tanker') truck(m, paint, burnt, r, 'tank');
  else if (kind === 'bus') bus(m, paint, burnt, r);
  else armour(m, paint, burnt, r);
}

function propMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, map: grungeTexture(), roughness: 0.72, metalness: 0.12, envMapIntensity: 0.7 });
}

let sharedMaterial: THREE.MeshStandardMaterial | null = null;
function material(): THREE.MeshStandardMaterial {
  sharedMaterial ??= propMaterial();
  return sharedMaterial;
}

/** A vehicle the game can move about, modelled around its own origin. */
export function vehicleMesh(kind: VehicleKind, paint: RGB, burnt = 0): THREE.Mesh {
  const m = new Mesher();
  m.transform(null);
  buildVehicle(m, kind, paint, burnt, 7);
  const mesh = new THREE.Mesh(m.geometry(), material());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// ------------------------------------------------------------------ mission objects

const OLIVE: RGB = [0.07, 0.085, 0.045];
const SAND: RGB = [0.2, 0.17, 0.11];

/** Something a mission asks the pilot to find, mark or hit. Modelled around its base centre. */
export function targetMesh(kind: TargetKind): THREE.Mesh {
  if (kind === 'truck') return vehicleMesh('truck', OLIVE);
  if (kind === 'car') return vehicleMesh('car', SAND);
  if (kind === 'fuel') return vehicleMesh('tanker', [0.1, 0.11, 0.09]);
  const m = new Mesher();
  m.transform(null);
  if (kind === 'crate') {
    // A stack of supply boxes under a net.
    const r = rng(5);
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * 1.05 - 0.55;
      const z = Math.floor(i / 2) * 1.05 - 0.55;
      m.box(x - 0.5, 0, z - 0.5, x + 0.5, 0.8, z + 0.5, mix(OLIVE, WOOD, r()));
    }
    m.box(-0.5, 0.8, -0.5, 0.5, 1.55, 0.5, mix(OLIVE, WOOD, 0.3));
    m.box(-1.12, 1.5, -1.12, 1.12, 1.6, 1.12, CANVAS, 0.85, 0.85);
  } else if (kind === 'dish') {
    // A dish aerial on a trailer.
    m.box(-1.4, 0.45, -1.5, 1.4, 0.85, 1.5, OLIVE);
    for (const x of [-1.3, 1.3]) m.wheel(x, 0.38, 0.6, 0.38, 0.26, 0);
    m.box(-0.14, 0.85, -0.14, 0.14, 2.7, 0.14, STEEL);
    const tilt = new THREE.Matrix4().makeTranslation(0, 2.9, 0).multiply(new THREE.Matrix4().makeRotationX(-0.9));
    m.transform(tilt);
    m.cylinder('y', 0, 0.25, 0, 0.25, 0.5, STEEL, 18, [0.5, 0.5, 0.5], 1.55);
    m.cylinder('y', 0, 0.75, 0, 0.04, 0.9, STEEL, 6);
    m.transform(null);
  } else {
    // A lattice mast with aerials at the top.
    const h = 16;
    for (const [x, z] of [
      [-0.6, -0.6],
      [0.6, -0.6],
      [0.6, 0.6],
      [-0.6, 0.6],
    ] as const) {
      m.box(x - 0.05, 0, z - 0.05, x + 0.05, h, z + 0.05, STEEL, 0.3, 0.3);
    }
    for (let y = 1.5; y < h; y += 1.6) {
      const k = 0.6 * (1 - (0.7 * y) / h);
      m.box(-k, y - 0.03, -k - 0.03, k, y + 0.03, -k + 0.03, STEEL);
      m.box(-k, y - 0.03, k - 0.03, k, y + 0.03, k + 0.03, STEEL);
      m.box(-k - 0.03, y - 0.03, -k, -k + 0.03, y + 0.03, k, STEEL);
      m.box(k - 0.03, y - 0.03, -k, k + 0.03, y + 0.03, k, STEEL);
    }
    m.box(-0.5, h - 2.6, -0.08, 0.5, h - 0.4, 0.08, [0.45, 0.45, 0.43]);
    m.box(-0.08, h - 4.6, -0.5, 0.08, h - 2.9, 0.5, [0.45, 0.45, 0.43]);
    m.cylinder('y', 0, h + 0.6, 0, 0.03, 1.4, STEEL, 6);
  }
  const mesh = new THREE.Mesh(m.geometry(), material());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** A watch tower: four legs, a boarded platform with a roof. `height` is the observer's eye level. */
export function towerMesh(height: number): THREE.Mesh {
  const m = new Mesher();
  m.transform(null);
  const deck = height - 1.6;
  for (const [x, z] of [
    [-0.75, -0.75],
    [0.75, -0.75],
    [0.75, 0.75],
    [-0.75, 0.75],
  ] as const) {
    m.box(x - 0.07, 0, z - 0.07, x + 0.07, deck + 2.3, z + 0.07, WOOD);
  }
  for (let y = 1.6; y < deck; y += 2.2) {
    m.box(-0.75, y - 0.04, -0.79, 0.75, y + 0.04, -0.71, WOOD);
    m.box(-0.75, y - 0.04, 0.71, 0.75, y + 0.04, 0.79, WOOD);
    m.box(-0.79, y - 0.04, -0.75, -0.71, y + 0.04, 0.75, WOOD);
    m.box(0.71, y - 0.04, -0.75, 0.79, y + 0.04, 0.75, WOOD);
  }
  m.box(-1.0, deck - 0.08, -1.0, 1.0, deck, 1.0, WOOD);
  m.box(-1.0, deck, -1.0, 1.0, deck + 1.0, -0.94, scale(WOOD, 0.8));
  m.box(-1.0, deck, 0.94, 1.0, deck + 1.0, 1.0, scale(WOOD, 0.8));
  m.box(-1.0, deck, -1.0, -0.94, deck + 1.0, 1.0, scale(WOOD, 0.8));
  m.box(0.94, deck, -1.0, 1.0, deck + 1.0, 1.0, scale(WOOD, 0.8));
  m.box(-1.2, deck + 2.3, -1.2, 1.2, deck + 2.42, 1.2, RUST, 0.9, 0.9);
  // Searchlight
  m.cylinder('z', 0, deck + 1.5, -1.0, 0.2, 0.3, DARK, 10, LAMP);
  const mesh = new THREE.Mesh(m.geometry(), material());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** The mast of a jammer: a pole with panel aerials and guy plates. */
export function jammerMesh(height: number): THREE.Mesh {
  const m = new Mesher();
  m.transform(null);
  m.box(-0.5, 0, -0.5, 0.5, 0.5, 0.5, OLIVE);
  m.cylinder('y', 0, height / 2, 0, 0.09, height, STEEL, 8);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const t = new THREE.Matrix4().makeRotationY(a);
    m.transform(t);
    m.box(0.16, height - 3.2, -0.2, 0.24, height - 0.6, 0.2, [0.4, 0.4, 0.38]);
    m.transform(null);
  }
  m.cylinder('y', 0, height + 0.5, 0, 0.02, 1.0, STEEL, 5);
  const mesh = new THREE.Mesh(m.geometry(), material());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// ------------------------------------------------------------------ static props

/** Every wreck, pole and wire on the map, as one mesh. */
export class Props {
  readonly mesh: THREE.Mesh;

  constructor(wz: Warzone) {
    const m = new Mesher();
    const t = new THREE.Matrix4();
    const rot = new THREE.Matrix4();
    wz.vehicles.forEach((v: VehicleInst, i) => {
      t.makeTranslation(v.x, v.y - (v.burnt > 0.6 ? 0.04 : 0), v.z);
      t.multiply(rot.makeRotationY(v.heading));
      if (v.roll !== 0) t.multiply(rot.makeRotationZ(v.roll));
      m.transform(t);
      buildVehicle(m, v.kind, v.paint, v.burnt, 100 + i);
    });
    m.transform(null);
    for (const p of wz.poles) {
      m.cylinder('y', p.x, p.y + p.height / 2, p.z, 0.13, p.height, WOOD, 8, null, 0.1);
      // Crossarm at right angles to the line, with two insulators.
      const ax = -p.dz;
      const az = p.dx;
      const y = p.y + p.height - 0.45;
      t.makeTranslation(p.x, y, p.z).multiply(rot.makeRotationY(Math.atan2(-az, ax)));
      m.transform(t);
      m.box(-0.95, -0.06, -0.06, 0.95, 0.06, 0.06, WOOD);
      m.cylinder('y', -0.75, 0.14, 0, 0.04, 0.16, [0.3, 0.32, 0.3], 6);
      m.cylinder('y', 0.75, 0.14, 0, 0.04, 0.16, [0.3, 0.32, 0.3], 6);
      m.transform(null);
    }
    // Wires: thin three-sided tubes following the sag.
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 0, y: 0, z: 0 };
    const dir = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const zAxis = new THREE.Vector3(0, 0, 1);
    for (const w of wz.wires) {
      for (let i = 0; i < WIRE_SEGMENTS; i++) {
        wirePoint(w, i / WIRE_SEGMENTS, a);
        wirePoint(w, (i + 1) / WIRE_SEGMENTS, b);
        dir.set(b.x - a.x, b.y - a.y, b.z - a.z);
        const len = dir.length();
        q.setFromUnitVectors(zAxis, dir.normalize());
        t.makeRotationFromQuaternion(q).setPosition((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
        m.transform(t);
        m.cylinder('z', 0, 0, 0, 0.018, len, DARK, 3);
      }
    }
    m.transform(null);
    this.mesh = new THREE.Mesh(m.geometry(), material());
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
  }
}
