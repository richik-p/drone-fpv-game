/**
 * Structures and the windsock. (Trees are in vegetation.ts.)
 *
 * Structure boxes are merged into one mesh per surface with world-scale UVs,
 * so a wall texture is the same size on every wall.
 */

import * as THREE from 'three';
import type { Scenery, StructBox, Surface } from '../sim/map';
import type { WindConfig } from '../sim/world';
import { surfaceMaterial } from './textures';

// ------------------------------------------------------------------ structures

/** Metres of wall covered by one repeat of a surface texture. */
const TEXTURE_METRES: Record<Surface, number> = {
  concrete: 4,
  metal: 3,
  roof: 3,
  rust: 3,
  containerA: 2.6,
  containerB: 2.6,
  containerC: 2.6,
  wood: 2,
  brick: 2,
  plaster: 3,
  panel: 3,
  rubble: 1.6,
  sandbag: 1.2,
};

function boxesGeometry(boxes: StructBox[], metres: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  // Each face: normal axis, then the two in-plane axes (u, v) in local space.
  const faces: [number[], number[], number[]][] = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  for (const { box: b } of boxes) {
    const cs = Math.cos(b.yaw);
    const sn = Math.sin(b.yaw);
    const h = [b.hx, b.hy, b.hz];
    for (const [n, u, v] of faces) {
      const base = pos.length / 3;
      const hu = Math.abs(u[0]! * h[0]! + u[1]! * h[1]! + u[2]! * h[2]!);
      const hv = Math.abs(v[0]! * h[0]! + v[1]! * h[1]! + v[2]! * h[2]!);
      const hn = Math.abs(n[0]! * h[0]! + n[1]! * h[1]! + n[2]! * h[2]!);
      for (const [su, sv] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        const lx = n[0]! * hn + u[0]! * hu * su + v[0]! * hv * sv;
        const ly = n[1]! * hn + u[1]! * hu * su + v[1]! * hv * sv;
        const lz = n[2]! * hn + u[2]! * hu * su + v[2]! * hv * sv;
        // local -> world for a rotation of +yaw about Y (same as the collider)
        pos.push(b.cx + lx * cs + lz * sn, b.cy + ly, b.cz - lx * sn + lz * cs);
        nor.push(n[0]! * cs + n[2]! * sn, n[1]!, -n[0]! * sn + n[2]! * cs);
        uv.push((hu * (su + 1)) / metres, (hv * (sv + 1)) / metres);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

export class Structures {
  readonly group = new THREE.Group();

  constructor(s: Scenery) {
    const bySurface = new Map<Surface, StructBox[]>();
    for (const b of s.boxes) {
      let list = bySurface.get(b.surface);
      if (!list) {
        list = [];
        bySurface.set(b.surface, list);
      }
      list.push(b);
    }
    for (const [surface, list] of bySurface) {
      const mesh = new THREE.Mesh(boxesGeometry(list, TEXTURE_METRES[surface]), surfaceMaterial(surface));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
    for (const c of s.cylinders) {
      const mat = surfaceMaterial(c.surface);
      const metres = TEXTURE_METRES[c.surface];
      const body = new THREE.CylinderGeometry(c.radius, c.radius, c.height, 40, 1, true);
      scaleUv(body, (2 * Math.PI * c.radius) / metres, c.height / metres);
      const mesh = new THREE.Mesh(body, mat);
      mesh.position.set(c.x, c.y + c.height / 2, c.z);
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      const capGeo = c.dome
        ? new THREE.SphereGeometry(c.radius, 40, 10, 0, Math.PI * 2, 0, Math.PI / 2)
        : new THREE.CircleGeometry(c.radius, 40).rotateX(-Math.PI / 2);
      if (c.dome) capGeo.scale(1, 0.42, 1);
      scaleUv(capGeo, (2 * Math.PI * c.radius) / metres, (c.radius * 0.8) / metres);
      const cap = new THREE.Mesh(capGeo, mat);
      cap.position.set(c.x, c.y + c.height, c.z);
      cap.castShadow = cap.receiveShadow = true;
      this.group.add(cap);
    }
    this.group.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
  }
}

function scaleUv(geo: THREE.BufferGeometry, su: number, sv: number): void {
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
}

// ------------------------------------------------------------------ windsock

function sockTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 64;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 5; i++) {
    g.fillStyle = i % 2 === 0 ? '#e8541e' : '#f4f1ea';
    g.fillRect(0, (i * 64) / 5, 8, 64 / 5 + 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * A windsock that points downwind and lifts with wind speed: limp in calm
 * air, horizontal from about 8 m/s. Real pilots read these before flying.
 */
export class Windsock {
  readonly group = new THREE.Group();
  private readonly pivot = new THREE.Group();
  private readonly sock: THREE.Mesh;

  constructor(at: { x: number; y: number; z: number; height: number }) {
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.06, at.height, 10),
      new THREE.MeshStandardMaterial({ color: 0xd8d8d4, roughness: 0.5, metalness: 0.6 }),
    );
    pole.position.y = at.height / 2;
    pole.castShadow = true;
    this.group.add(pole);
    const len = 2.4;
    const geo = new THREE.CylinderGeometry(0.42, 0.16, len, 16, 6, true);
    // Lay it along +X with the wide mouth at the pole.
    geo.rotateZ(Math.PI / 2);
    geo.translate(len / 2, 0, 0);
    this.sock = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: sockTexture(), side: THREE.DoubleSide, roughness: 0.8 }));
    this.sock.castShadow = true;
    this.pivot.position.y = at.height - 0.3;
    this.pivot.add(this.sock);
    this.group.add(this.pivot);
    this.group.position.set(at.x, at.y, at.z);
  }

  update(wind: WindConfig, time: number): void {
    // WindConfig.heading is the direction the wind blows toward, measured from
    // +X toward +Z. The sock lies along its local +X, and a rotation of -h
    // about Y carries +X to (cos h, 0, sin h).
    const flutter = Math.sin(time * 5.1) * 0.05 + Math.sin(time * 8.3 + 1) * 0.03;
    const speed = Math.max(0, wind.speed * (1 + wind.gust * 0.25 * Math.sin(time * 0.9)));
    this.pivot.rotation.y = -wind.heading + flutter * (0.4 + speed * 0.1);
    const lift = Math.min(1, speed / 8);
    this.sock.rotation.z = -(1 - lift) * 1.35 + flutter * lift;
  }
}
