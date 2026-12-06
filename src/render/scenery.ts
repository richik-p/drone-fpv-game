/**
 * Trees, structures and the windsock.
 *
 * Trees are instanced in map chunks so the renderer can cull whole chunks
 * and swap distant ones for a cheaper shape. Structure boxes are merged into
 * one mesh per surface with world-scale UVs, so a wall texture is the same
 * size on every wall.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Scenery, StructBox, Surface, TreeInst } from '../sim/map';
import type { WindConfig } from '../sim/world';
import { surfaceMaterial } from './textures';

// ------------------------------------------------------------------ trees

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

function paint(geo: THREE.BufferGeometry, fn: (x: number, y: number, z: number, out: THREE.Color) => void): THREE.BufferGeometry {
  const p = geo.getAttribute('position');
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    fn(p.getX(i), p.getY(i), p.getZ(i), c);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function strip(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  // mergeGeometries needs identical attribute sets.
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  return g;
}

const TRUNK = new THREE.Color(0.105, 0.075, 0.05);

/**
 * Unit conifer: 1 m tall, canopy radius 1 at its widest. Instances scale it
 * by (radius, height, radius).
 */
function coniferGeometry(detail: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const sides = detail ? 9 : 5;
  const trunk = new THREE.CylinderGeometry(0.05, 0.085, 0.36, detail ? 6 : 4, 1, true);
  trunk.translate(0, 0.18, 0);
  parts.push(paint(strip(trunk), (_x, _y, _z, c) => c.copy(TRUNK)));
  const tiers = detail ? 5 : 2;
  const r = rng(5);
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const y0 = 0.2 + t * 0.62;
    const h = detail ? 0.34 - t * 0.08 : 0.55 - t * 0.1;
    const rad = 1.0 * (1 - t * 0.78);
    const cone = new THREE.ConeGeometry(rad, h, sides, detail ? 2 : 1, true);
    cone.translate(0, y0 + h / 2, 0);
    cone.rotateY(r() * 6.28);
    const g = strip(cone);
    // Ragged skirt: push the lower ring in and out.
    if (detail) {
      const p = g.getAttribute('position');
      for (let k = 0; k < p.count; k++) {
        const y = p.getY(k);
        if (y < y0 + 0.02) {
          const a = Math.atan2(p.getZ(k), p.getX(k));
          const s = 1 + 0.16 * Math.sin(a * 5 + i * 1.7) + 0.08 * Math.sin(a * 11 + i);
          p.setXYZ(k, p.getX(k) * s, y - 0.035 * Math.sin(a * 3 + i), p.getZ(k) * s);
        }
      }
      g.computeVertexNormals();
    }
    parts.push(
      paint(g, (x, y, z, c) => {
        const inner = 1 - Math.min(1, Math.hypot(x, z) / Math.max(0.05, rad));
        const up = (y - y0) / h;
        // Dark inside and underneath, lighter new growth at the tips.
        const lum = 0.55 + 0.45 * (1 - inner) * (0.55 + 0.45 * up) + 0.12 * t;
        c.setRGB(0.045 * lum, 0.105 * lum, 0.05 * lum);
      }),
    );
  }
  const geo = mergeGeometries(parts, false)!;
  geo.computeBoundingSphere();
  return geo;
}

/** Unit broadleaf: 1 m tall, canopy radius 1. */
function broadleafGeometry(detail: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.035, 0.06, 0.55, detail ? 6 : 4, 1, true);
  trunk.translate(0, 0.275, 0);
  parts.push(paint(strip(trunk), (_x, _y, _z, c) => c.copy(TRUNK)));
  const r = rng(17);
  const blobs: [number, number, number, number][] = detail
    ? [
        [0, 0.7, 0, 0.62],
        [0.42, 0.62, 0.1, 0.44],
        [-0.38, 0.6, 0.22, 0.46],
        [0.05, 0.6, -0.42, 0.45],
        [-0.12, 0.84, -0.05, 0.42],
        [0.2, 0.52, 0.4, 0.36],
      ]
    : [[0, 0.68, 0, 0.78]];
  for (const [bx, by, bz, br] of blobs) {
    const ico = new THREE.IcosahedronGeometry(1, detail ? 2 : 1);
    const g = strip(ico);
    const p = g.getAttribute('position');
    const ox = r() * 10;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k);
      const y = p.getY(k);
      const z = p.getZ(k);
      // Lumpy surface; identical positions get identical offsets so the mesh stays closed.
      const n = 1 + 0.16 * Math.sin(x * 4.1 + ox) * Math.cos(z * 3.7 + ox) + 0.1 * Math.sin(y * 6.3 + x * 2.9 + ox);
      p.setXYZ(k, bx + x * br * n, by + y * br * 0.3 * n, bz + z * br * n);
    }
    g.computeVertexNormals();
    parts.push(
      paint(g, (x, y, z, c) => {
        const out = Math.min(1, Math.hypot(x, z));
        const up = Math.max(0, Math.min(1, (y - 0.45) / 0.5));
        const lum = 0.5 + 0.38 * up + 0.2 * out;
        c.setRGB(0.07 * lum, 0.14 * lum, 0.035 * lum);
      }),
    );
  }
  const geo = mergeGeometries(parts, false)!;
  geo.computeBoundingSphere();
  return geo;
}

function leafNoise(): THREE.DataTexture {
  // Small tiling speckle that breaks up the flat canopy shading.
  const size = 64;
  const d = new Uint8Array(size * size * 4);
  const r = rng(99);
  for (let i = 0; i < size * size; i++) {
    const v = 150 + Math.floor(r() * 105);
    d[i * 4] = v;
    d[i * 4 + 1] = v;
    d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

function treeMaterial(): THREE.MeshStandardMaterial {
  const noise = leafNoise();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, envMapIntensity: 0.6 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLeaf = { value: noise };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLeafPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeafPos = (instanceMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLeafPos;\nuniform sampler2D uLeaf;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float d = length(vViewPosition);
          float n = texture2D(uLeaf, vLeafPos.xy * 0.9 + vLeafPos.zz * 0.7).r;
          float n2 = texture2D(uLeaf, vLeafPos.zy * 0.23 + vLeafPos.xx * 0.19).r;
          float speck = mix(n * 0.7 + n2 * 0.5, 1.0, smoothstep(25.0, 120.0, d));
          diffuseColor.rgb *= 0.55 + 0.6 * speck;
        }`,
      );
  };
  return mat;
}

interface Chunk {
  near: THREE.InstancedMesh[];
  far: THREE.InstancedMesh[];
  cx: number;
  cz: number;
}

export class Trees {
  readonly group = new THREE.Group();
  private readonly chunks: Chunk[] = [];
  private lodDistance = 320;

  constructor(trees: TreeInst[], worldSize: number) {
    const mat = treeMaterial();
    const geos = [
      [coniferGeometry(true), coniferGeometry(false)],
      [broadleafGeometry(true), broadleafGeometry(false)],
    ] as const;
    const grid = 8;
    const cell = worldSize / grid;
    const buckets = new Map<number, TreeInst[][]>();
    for (const t of trees) {
      const gx = Math.max(0, Math.min(grid - 1, Math.floor((t.x + worldSize / 2) / cell)));
      const gz = Math.max(0, Math.min(grid - 1, Math.floor((t.z + worldSize / 2) / cell)));
      const key = gz * grid + gx;
      let b = buckets.get(key);
      if (!b) {
        b = [[], []];
        buckets.set(key, b);
      }
      b[t.kind]!.push(t);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const c = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);
    for (const [key, kinds] of buckets) {
      const gx = key % grid;
      const gz = Math.floor(key / grid);
      const chunk: Chunk = { near: [], far: [], cx: (gx + 0.5) * cell - worldSize / 2, cz: (gz + 0.5) * cell - worldSize / 2 };
      for (let kind = 0; kind < 2; kind++) {
        const list = kinds[kind]!;
        if (list.length === 0) continue;
        for (let lod = 0; lod < 2; lod++) {
          const mesh = new THREE.InstancedMesh(geos[kind]![lod]!, mat, list.length);
          for (let i = 0; i < list.length; i++) {
            const t = list[i]!;
            q.setFromAxisAngle(up, t.rot);
            s.set(t.radius, t.height, t.radius);
            p.set(t.x, t.y, t.z);
            m.compose(p, q, s);
            mesh.setMatrixAt(i, m);
            // Per-tree tint: yellower or bluer, lighter or darker.
            const v = 1 + t.tint * 0.22;
            c.setRGB(v * (1 + Math.max(0, t.tint) * 0.35), v, v * (1 - t.tint * 0.2));
            mesh.setColorAt(i, c);
          }
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          mesh.castShadow = lod === 0;
          mesh.receiveShadow = true;
          mesh.matrixAutoUpdate = false;
          mesh.computeBoundingSphere();
          mesh.computeBoundingBox();
          (lod === 0 ? chunk.near : chunk.far).push(mesh);
          this.group.add(mesh);
        }
      }
      this.chunks.push(chunk);
    }
  }

  setLodDistance(d: number): void {
    this.lodDistance = d;
  }

  /** Pick detailed or cheap trees per chunk from the camera position. */
  update(camera: THREE.Vector3): void {
    for (const ch of this.chunks) {
      const d = Math.hypot(camera.x - ch.cx, camera.z - ch.cz);
      const near = d < this.lodDistance;
      for (const mesh of ch.near) mesh.visible = near;
      for (const mesh of ch.far) mesh.visible = !near;
    }
  }
}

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
