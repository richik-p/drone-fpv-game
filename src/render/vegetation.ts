/**
 * Trees built from alpha-tested foliage cards.
 *
 * A conifer is a trunk with whorls of drooping needle branches; a broadleaf is
 * a trunk and limbs carrying clusters of leaf sprays. Every card samples one
 * procedurally drawn atlas, so the whole forest is one material and one draw
 * call per map chunk, tree kind and level of detail.
 *
 * Foliage is lit with "crown normals" (pointing away from the middle of the
 * crown) so a tree shades as a volume instead of as a pile of flat cards, and
 * leaves let some sunlight through when the sun is behind them.
 *
 * Proportions match the colliders in sim/map.ts: what you see is what you hit.
 */

import * as THREE from 'three';
import type { TreeInst } from '../sim/map';
import type { WindConfig } from '../sim/world';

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

// ------------------------------------------------------------------ textures

const ATLAS = 1024;
const HALF = ATLAS / 2;
/** Atlas regions as [u0, v0, u1, v1], inset a few texels against bleeding. */
const INSET = 3 / ATLAS;
const REGION = {
  leafA: [0 + INSET, 0 + INSET, 0.5 - INSET, 0.5 - INSET],
  needle: [0.5 + INSET, 0 + INSET, 1 - INSET, 0.5 - INSET],
  leafB: [0 + INSET, 0.5 + INSET, 0.5 - INSET, 1 - INSET],
} as const;
/** A texel that is always opaque: trunks point here so the shadow pass never cuts holes in them. */
const SOLID_UV: [number, number] = [0.75, 0.75];

function rgb(r: number, g: number, b: number, a = 1): string {
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`;
}

/** One leaf from its stalk at (0,0) to its tip at (len,0). */
function drawLeaf(g: CanvasRenderingContext2D, x: number, y: number, len: number, wid: number, angle: number, shade: number, warm: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  const r = (44 + 70 * warm) * shade;
  const gr = (88 + 62 * warm) * shade;
  const b = (30 + 8 * warm) * shade;
  const grad = g.createLinearGradient(0, 0, len, 0);
  grad.addColorStop(0, rgb(r * 0.72, gr * 0.74, b * 0.8));
  grad.addColorStop(0.55, rgb(r, gr, b));
  grad.addColorStop(1, rgb(r * 1.12, gr * 1.1, b));
  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(0, 0);
  g.bezierCurveTo(len * 0.25, -wid, len * 0.7, -wid * 0.8, len, 0);
  g.bezierCurveTo(len * 0.7, wid * 0.8, len * 0.25, wid, 0, 0);
  g.closePath();
  g.fill();
  // One half slightly darker, as if the leaf were folded along the midrib.
  g.fillStyle = 'rgba(0,0,0,0.13)';
  g.beginPath();
  g.moveTo(0, 0);
  g.bezierCurveTo(len * 0.25, wid, len * 0.7, wid * 0.8, len, 0);
  g.closePath();
  g.fill();
  g.strokeStyle = rgb(r * 1.35 + 14, gr * 1.22 + 12, b * 1.2, 0.75);
  g.lineWidth = Math.max(0.8, wid * 0.09);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(len * 0.94, 0);
  g.stroke();
  g.restore();
}

/** A spray of twigs and leaves filling a square of `size` px with its middle at (ox, oy). */
function drawLeafSpray(g: CanvasRenderingContext2D, ox: number, oy: number, size: number, seed: number, warmBias: number): void {
  const r = rng(seed);
  const half = size / 2;
  g.save();
  g.beginPath();
  g.rect(ox - half, oy - half, size, size);
  g.clip();
  const leaves: { x: number; y: number; len: number; wid: number; ang: number; shade: number; warm: number }[] = [];
  const twigs = 11;
  for (let t = 0; t < twigs; t++) {
    const a0 = (t / twigs) * Math.PI * 2 + (r() - 0.5) * 0.5;
    const reach = half * (0.62 + r() * 0.3);
    let x = ox + Math.cos(a0) * half * 0.06;
    let y = oy + Math.sin(a0) * half * 0.06;
    let a = a0;
    const steps = Math.floor(reach / 15);
    g.strokeStyle = rgb(58, 44, 30, 0.95);
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < steps; s++) {
      a += (r() - 0.5) * 0.3;
      x += Math.cos(a) * 15;
      y += Math.sin(a) * 15;
      g.lineTo(x, y);
      const side = s % 2 === 0 ? 1 : -1;
      const n = 1 + (r() < 0.6 ? 1 : 0);
      for (let k = 0; k < n; k++) {
        const len = half * (0.13 + r() * 0.075);
        leaves.push({
          x,
          y,
          len,
          wid: len * (0.3 + r() * 0.1),
          ang: a + side * (0.65 + r() * 0.6) + (k === 1 ? -side * 1.5 : 0),
          shade: 0.62 + r() * 0.5,
          warm: Math.max(0, Math.min(1, warmBias + (r() - 0.5) * 0.6)),
        });
      }
    }
    g.stroke();
    // A leaf on the end of every twig.
    const len = half * (0.14 + r() * 0.06);
    leaves.push({ x, y, len, wid: len * 0.34, ang: a, shade: 0.8 + r() * 0.35, warm: Math.max(0, Math.min(1, warmBias + r() * 0.3)) });
  }
  // Filler leaves so the middle of the spray is not see-through.
  for (let i = 0; i < 70; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * half * 0.72;
    const len = half * (0.12 + r() * 0.07);
    leaves.push({ x: ox + Math.cos(a) * d, y: oy + Math.sin(a) * d, len, wid: len * 0.33, ang: r() * Math.PI * 2, shade: 0.42 + r() * 0.3, warm: warmBias * 0.5 });
  }
  // Dark first, light last: lit leaves sit on top of shaded ones.
  leaves.sort((p, q) => p.shade - q.shade);
  for (const l of leaves) drawLeaf(g, l.x, l.y, l.len, l.wid, l.ang, l.shade, l.warm);
  g.restore();
}

/** A conifer branch: stem from the left edge to the right, side twigs covered in needles. */
function drawNeedleBranch(g: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, seed: number): void {
  const r = rng(seed);
  g.save();
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.clip();
  const cy = y0 + h / 2;
  const needles = (ax: number, ay: number, ang: number, len: number, shade: number): void => {
    const n = Math.max(3, Math.floor(len / 4.2));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const px = ax + Math.cos(ang) * len * t;
      const py = ay + Math.sin(ang) * len * t;
      for (const side of [-1, 1]) {
        const na = ang + side * (0.75 + r() * 0.35);
        const nl = (11 + r() * 7) * (1 - t * 0.35);
        const s = shade * (0.75 + r() * 0.5) * (0.85 + t * 0.35);
        g.strokeStyle = rgb(38 * s + 8, 84 * s + 10, 44 * s + 8, 0.96);
        g.lineWidth = 1.7;
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + Math.cos(na) * nl, py + Math.sin(na) * nl);
        g.stroke();
      }
    }
  };
  // Two passes: a dark under-layer that makes the branch dense, then the lit needles.
  for (let pass = 0; pass < 2; pass++) {
    const shade = pass === 0 ? 0.55 : 1.0;
    const count = 24;
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const bx = x0 + w * (0.02 + t * 0.95);
      const by = cy + Math.sin(t * 3.1 + seed) * h * 0.012;
      // Twigs of uneven length (the same in both passes), so the outline is ragged.
      const uneven = 0.78 + 0.34 * Math.abs(Math.sin(i * 12.9898 + seed * 3.7));
      const len = h * (0.11 + 0.31 * Math.sin(Math.PI * Math.min(1, 0.18 + t * 0.9)) * (1 - t * 0.35)) * uneven * (pass === 0 ? 1.04 : 1);
      for (const side of [-1, 1]) {
        const ang = side * (0.95 - t * 0.28 + (r() - 0.5) * 0.14);
        if (pass === 0) {
          // Thin enough that neighbouring twigs stand apart toward their tips: the edge of a
          // branch is then a comb of twigs, not one smooth outline.
          g.strokeStyle = rgb(22, 48, 28, 0.97);
          g.lineWidth = 15;
          g.lineCap = 'round';
          g.beginPath();
          g.moveTo(bx, by);
          g.lineTo(bx + Math.cos(ang) * len * 0.9, by + Math.sin(ang) * len * 0.9);
          g.stroke();
        }
        g.strokeStyle = rgb(60, 44, 30, 1);
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(bx, by);
        g.lineTo(bx + Math.cos(ang) * len, by + Math.sin(ang) * len);
        g.stroke();
        needles(bx, by, ang, len, shade);
      }
    }
  }
  // Main stem and its own needles on top.
  g.strokeStyle = rgb(66, 48, 33, 1);
  g.lineWidth = 4.5;
  g.beginPath();
  g.moveTo(x0, cy);
  g.lineTo(x0 + w * 0.97, cy);
  g.stroke();
  needles(x0 + w * 0.05, cy, 0, w * 0.93, 1.05);
  g.restore();
}

function foliageAtlas(): THREE.DataTexture {
  const c = document.createElement('canvas');
  c.width = c.height = ATLAS;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.clearRect(0, 0, ATLAS, ATLAS);
  drawLeafSpray(g, HALF / 2, HALF / 2, HALF, 101, 0.28);
  drawLeafSpray(g, HALF / 2, HALF + HALF / 2, HALF, 202, 0.5);
  drawNeedleBranch(g, HALF, 0, HALF, HALF, 7);
  g.fillStyle = rgb(52, 44, 34);
  g.fillRect(HALF, HALF, HALF, HALF);

  // Transparent texels keep a foliage colour, so filtering and mipmaps do not
  // pull a dark fringe in around every leaf.
  const img = g.getImageData(0, 0, ATLAS, ATLAS);
  const d = img.data;
  const fill: [number, number, number][] = [
    [52, 84, 36],
    [30, 62, 38],
    [58, 88, 36],
    [52, 44, 34],
  ];
  for (let y = 0; y < ATLAS; y++) {
    for (let x = 0; x < ATLAS; x++) {
      const i = (y * ATLAS + x) * 4;
      const a = d[i + 3]!;
      if (a >= 250) continue;
      const q = (y < HALF ? 0 : 2) + (x < HALF ? 0 : 1);
      const f = fill[q]!;
      const k = a / 255;
      d[i] = d[i]! * k + f[0] * (1 - k);
      d[i + 1] = d[i + 1]! * k + f[1] * (1 - k);
      d[i + 2] = d[i + 2]! * k + f[2] * (1 - k);
    }
  }
  const tex = new THREE.DataTexture(new Uint8Array(d.buffer.slice(0)), ATLAS, ATLAS, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Tiling bark: vertical ridges and furrows. */
function barkTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const r = rng(404);
  g.fillStyle = rgb(74, 62, 50);
  g.fillRect(0, 0, w, h);
  const wrapStroke = (draw: (dx: number, dy: number) => void): void => {
    for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) draw(dx, dy);
  };
  for (let i = 0; i < 260; i++) {
    const x = r() * w;
    const y = r() * h;
    const len = 50 + r() * 170;
    const dark = r() < 0.62;
    const v = dark ? 20 + r() * 22 : 96 + r() * 40;
    const alpha = dark ? 0.35 + r() * 0.4 : 0.12 + r() * 0.2;
    const lw = dark ? 1.5 + r() * 3.5 : 2 + r() * 5;
    const bend = (r() - 0.5) * 16;
    const lean = (r() - 0.5) * 10;
    wrapStroke((dx, dy) => {
      g.strokeStyle = rgb(v, v * 0.86, v * 0.7, alpha);
      g.lineWidth = lw;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x + dx, y + dy);
      g.bezierCurveTo(x + dx + bend, y + dy + len * 0.33, x + dx - bend, y + dy + len * 0.66, x + dx + lean, y + dy + len);
      g.stroke();
    });
  }
  for (let i = 0; i < 5000; i++) {
    const v = r() < 0.5 ? 30 : 150;
    g.fillStyle = rgb(v, v * 0.9, v * 0.75, 0.08 + r() * 0.12);
    g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 3);
  }
  // Patches of grey-green lichen.
  for (let i = 0; i < 26; i++) {
    const x = r() * w;
    const y = r() * h;
    const rad = 5 + r() * 16;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, rgb(128, 140, 104, 0.3));
    grad.addColorStop(1, rgb(128, 140, 104, 0));
    g.fillStyle = grad;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

// ------------------------------------------------------------------ geometry

type V3 = [number, number, number];

/**
 * Collects triangles in "tree-height units": 1 unit is the height of the tree
 * in every direction. `build` then squeezes x and z so that an instance scaled
 * by (radius, height, radius) comes out undistorted.
 */
class Builder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly bark: number[] = [];
  private readonly col: number[] = [];
  private readonly leaf: number[] = [];
  private readonly sway: number[] = [];
  private readonly idx: number[] = [];

  private vertex(p: V3, n: V3, u: number, v: number, bu: number, bv: number, lum: number, leaf: number, sway: number): number {
    this.pos.push(p[0], p[1], p[2]);
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    this.nor.push(n[0] / l, n[1] / l, n[2] / l);
    this.uv.push(u, v);
    this.bark.push(bu, bv);
    this.col.push(lum, lum, lum);
    this.leaf.push(leaf);
    this.sway.push(sway);
    return this.pos.length / 3 - 1;
  }

  /**
   * A foliage card: corners a (u0,v0), b (u1,v0), c (u1,v1), d (u0,v1).
   * `normal(p)` gives the crown normal at a point; `lum(p)` its brightness.
   */
  card(a: V3, b: V3, c: V3, d: V3, region: readonly number[], normal: (p: V3) => V3, lum: (p: V3) => number, sway: (p: V3) => number): void {
    const [u0, v0, u1, v1] = region as [number, number, number, number];
    const i0 = this.vertex(a, normal(a), u0, v0, 0, 0, lum(a), 1, sway(a));
    const i1 = this.vertex(b, normal(b), u1, v0, 0, 0, lum(b), 1, sway(b));
    const i2 = this.vertex(c, normal(c), u1, v1, 0, 0, lum(c), 1, sway(c));
    const i3 = this.vertex(d, normal(d), u0, v1, 0, 0, lum(d), 1, sway(d));
    this.idx.push(i0, i1, i2, i0, i2, i3);
  }

  /** A tapered tube of bark along a polyline. */
  tube(points: { p: V3; r: number }[], sides: number, lum: number, swayAt: (p: V3) => number): void {
    let along = 0;
    const rings: number[][] = [];
    for (let k = 0; k < points.length; k++) {
      const cur = points[k]!;
      const prev = points[Math.max(0, k - 1)]!;
      const next = points[Math.min(points.length - 1, k + 1)]!;
      if (k > 0) along += Math.hypot(cur.p[0] - prev.p[0], cur.p[1] - prev.p[1], cur.p[2] - prev.p[2]);
      // Frame around the local direction of the tube.
      const dx = next.p[0] - prev.p[0];
      const dy = next.p[1] - prev.p[1];
      const dz = next.p[2] - prev.p[2];
      const dl = Math.hypot(dx, dy, dz) || 1;
      const t: V3 = [dx / dl, dy / dl, dz / dl];
      const ref: V3 = Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      let ax: V3 = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]];
      const al = Math.hypot(ax[0], ax[1], ax[2]) || 1;
      ax = [ax[0] / al, ax[1] / al, ax[2] / al];
      const bx: V3 = [t[1] * ax[2] - t[2] * ax[1], t[2] * ax[0] - t[0] * ax[2], t[0] * ax[1] - t[1] * ax[0]];
      const ring: number[] = [];
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const n: V3 = [ax[0] * cs + bx[0] * sn, ax[1] * cs + bx[1] * sn, ax[2] * cs + bx[2] * sn];
        const p: V3 = [cur.p[0] + n[0] * cur.r, cur.p[1] + n[1] * cur.r, cur.p[2] + n[2] * cur.r];
        // Bark repeats about every fifth of the tree's height, and a little more than once around.
        ring.push(this.vertex(p, n, SOLID_UV[0], SOLID_UV[1], (s / sides) * Math.max(1, Math.round(cur.r * 90)), along * 5.5, lum, 0, swayAt(p)));
      }
      rings.push(ring);
    }
    for (let k = 0; k + 1 < rings.length; k++) {
      const r0 = rings[k]!;
      const r1 = rings[k + 1]!;
      for (let s = 0; s < sides; s++) this.idx.push(r0[s]!, r0[s + 1]!, r1[s + 1]!, r0[s]!, r1[s + 1]!, r1[s]!);
    }
  }

  /** @param ratio crown radius divided by tree height for this kind of tree */
  build(ratio: number): THREE.BufferGeometry {
    const n = this.pos.length / 3;
    const pos = new Float32Array(n * 3);
    const nor = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = this.pos[i * 3]! / ratio;
      pos[i * 3 + 1] = this.pos[i * 3 + 1]!;
      pos[i * 3 + 2] = this.pos[i * 3 + 2]! / ratio;
      // Normals go the other way under a non-uniform scale (inverse transpose).
      const nx = this.nor[i * 3]! * ratio;
      const ny = this.nor[i * 3 + 1]!;
      const nz = this.nor[i * 3 + 2]! * ratio;
      const l = Math.hypot(nx, ny, nz) || 1;
      nor[i * 3] = nx / l;
      nor[i * 3 + 1] = ny / l;
      nor[i * 3 + 2] = nz / l;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('aBarkUv', new THREE.Float32BufferAttribute(this.bark, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('aLeaf', new THREE.Float32BufferAttribute(this.leaf, 1));
    geo.setAttribute('aSway', new THREE.Float32BufferAttribute(this.sway, 1));
    geo.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Crown radius over tree height, from sim/map.ts. */
const CONIFER_RATIO = 0.2;
const BROADLEAF_RATIO = 0.36;

function coniferGeometry(detail: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const r = rng(detail ? 51 : 52);
  const base = 0.14;
  const reach = (y: number): number => CONIFER_RATIO * Math.pow(Math.max(0, 1 - (y - base) / (1 - base)), 0.85);
  const trunkR = (y: number): number => 0.017 * (1 - y * 0.93) + 0.0015;
  const swayAt = (p: V3): number => Math.min(1, Math.hypot(p[0], p[2]) / CONIFER_RATIO) * 0.6;

  const trunk: { p: V3; r: number }[] = [];
  const rings = detail ? 7 : 3;
  for (let i = 0; i <= rings; i++) {
    const y = -0.03 + (1.0 * i) / rings;
    trunk.push({ p: [0, y, 0], r: trunkR(Math.max(0, y)) * (i === 0 ? 1.35 : 1) });
  }
  b.tube(trunk, detail ? 7 : 4, 0.6, () => 0);

  // Many narrow branches, scattered in height and direction, read as a tree; a few wide
  // ones in tidy rings read as a stack of plates.
  const levels = detail ? 28 : 10;
  for (let i = 0; i < levels; i++) {
    const f = i / (levels - 1);
    // Whorls are closer together toward the top.
    const y = base + (0.985 - base) * Math.pow(f, 0.86);
    const len0 = reach(y) + 0.012;
    const count = detail ? Math.round(10 - 4 * f) : 6;
    const phase = r() * Math.PI * 2;
    // Low branches droop under their own weight, the top ones reach upward.
    const droop = -0.5 + 0.98 * Math.pow(f, 1.3);
    const shade = 0.58 + 0.42 * f;
    for (let k = 0; k < count; k++) {
      const phi = phase + (k / count) * Math.PI * 2 + (r() - 0.5) * 0.95;
      const o: V3 = [Math.cos(phi), 0, Math.sin(phi)];
      const t: V3 = [-Math.sin(phi), 0, Math.cos(phi)];
      const tilt = droop + (r() - 0.5) * 0.36;
      const d: V3 = norm([o[0] * Math.cos(tilt), Math.sin(tilt), o[2] * Math.cos(tilt)]);
      // An uneven outline: some branches stop short, a few reach past their neighbours.
      const len = len0 * (0.68 + r() * 0.46);
      const wid = Math.max(0.024, len * (detail ? 0.54 : 0.9));
      const s: V3 = [o[0] * trunkR(y) * 0.5, y + (r() - 0.5) * 0.03, o[2] * trunkR(y) * 0.5];
      const e = add(s, d, len);
      const normal = (p: V3): V3 => {
        const rad = Math.hypot(p[0], p[2]);
        return [(p[0] / (rad + 1e-4)) * 0.8, 0.55, (p[2] / (rad + 1e-4)) * 0.8];
      };
      const lum = (p: V3): number => shade * (0.5 + 0.62 * Math.min(1, Math.hypot(p[0], p[2]) / (len0 + 1e-4)));
      // Flat card: the fan of side twigs.
      b.card(add(s, t, -wid / 2), add(e, t, -wid / 2), add(e, t, wid / 2), add(s, t, wid / 2), REGION.needle, normal, lum, swayAt);
      // Upright card through the same stem, so the branch has depth seen from the side.
      const up = norm(cross(t, d));
      const hi = wid * 0.3;
      const lo = wid * 0.58;
      b.card(add(s, up, -lo), add(e, up, -lo * 0.8), add(e, up, hi * 0.8), add(s, up, hi), REGION.needle, normal, (p) => lum(p) * 0.88, swayAt);
    }
  }
  // The leader at the very top.
  const tipNormal = (): V3 => [0, 1, 0];
  for (const a of [0.3, 0.3 + Math.PI / 2]) {
    const t: V3 = [Math.cos(a) * 0.022, 0, Math.sin(a) * 0.022];
    b.card([-t[0], 0.9, -t[2]], [-t[0], 1.02, -t[2]], [t[0], 1.02, t[2]], [t[0], 0.9, t[2]], REGION.needle, tipNormal, () => 1, () => 0.6);
  }
  return b.build(CONIFER_RATIO);
}

function broadleafGeometry(detail: boolean): THREE.BufferGeometry {
  const b = new Builder();
  const r = rng(detail ? 61 : 62);
  const centre: V3 = [0, 0.7, 0];
  const ax = 0.335;
  const ay = 0.285;
  const normal = (p: V3): V3 => norm([(p[0] - centre[0]) / ax, (p[1] - centre[1]) / ay + 0.35, (p[2] - centre[2]) / ax]);
  const depth = (p: V3): number => Math.min(1, Math.hypot((p[0] - centre[0]) / ax, (p[1] - centre[1]) / ay, (p[2] - centre[2]) / ax));
  // Dark inside and underneath, bright on the outside and on top.
  const lum = (p: V3): number => (0.42 + 0.6 * depth(p)) * (0.84 + 0.24 * Math.max(-1, Math.min(1, (p[1] - centre[1]) / ay)));
  const swayAt = (p: V3): number => 0.35 + 0.65 * depth(p);

  const clusters = detail ? 22 : 9;
  const cards = detail ? 13 : 5;
  const size = detail ? 0.08 : 0.15;
  const centres: V3[] = [];
  // A crown is not a ball: a few big lobes push the outline out here and pull it in there.
  const lobeA = r() * 6.28;
  const lobeB = r() * 6.28;
  for (let i = 0; i < clusters; i++) {
    // Evenly spread directions (Fibonacci sphere), pushed out toward the shell.
    // The underside is left thinner: the crown sits on its limbs, it does not wrap under them.
    const z = 1 - (1.72 * (i + 0.5)) / clusters;
    const rad = Math.sqrt(1 - z * z);
    const a = i * 2.39996 + r() * 0.4;
    const lobe = 1 + 0.16 * Math.sin(a * 2 + lobeA) + 0.1 * Math.sin(a * 3 + z * 2.2 + lobeB);
    const k = (0.56 + r() * 0.34) * lobe;
    centres.push([Math.cos(a) * rad * ax * k, centre[1] + z * ay * k, Math.sin(a) * rad * ax * k]);
  }

  // Trunk, then a limb out to each of the lower clusters.
  b.tube(
    [
      { p: [0, -0.03, 0], r: 0.036 },
      { p: [0.002, 0.05, 0], r: 0.026 },
      { p: [-0.004, 0.27, 0.003], r: 0.0215 },
      { p: [0.005, 0.46, -0.003], r: 0.017 },
      { p: [0, 0.68, 0], r: 0.008 },
    ],
    detail ? 7 : 4,
    0.7,
    (p) => Math.max(0, p[1] - 0.3) * 0.5,
  );
  if (detail) {
    const lower = centres.slice().sort((p, q) => p[1] - q[1]).slice(0, 9);
    lower.forEach((c, i) => {
      const y0 = 0.33 + (i / 9) * 0.24;
      const mid: V3 = [c[0] * 0.5, y0 + (c[1] - y0) * 0.42, c[2] * 0.5];
      b.tube(
        [
          { p: [0, y0, 0], r: 0.012 },
          { p: mid, r: 0.0085 },
          { p: c, r: 0.0035 },
        ],
        5,
        0.62,
        (p) => Math.max(0, p[1] - 0.3) * 0.6,
      );
    });
  }

  // The heart of the crown: a few big, dark sprays near the middle, so that light does not
  // shine straight through between the outer leaves.
  const core = detail ? 18 : 5;
  for (let i = 0; i < core; i++) {
    const n = norm([r() * 2 - 1, (r() * 2 - 1) * 0.7, r() * 2 - 1]);
    const ref: V3 = Math.abs(n[1]) > 0.85 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(ref, n));
    const v = cross(n, u);
    const s = (detail ? 0.15 : 0.2) * (0.85 + r() * 0.4);
    const p: V3 = [n[0] * ax * 0.32 * r(), centre[1] + n[1] * ay * 0.34 * r() + 0.02, n[2] * ax * 0.32 * r()];
    const region = r() < 0.5 ? REGION.leafA : REGION.leafB;
    b.card(add(add(p, u, -s), v, -s), add(add(p, u, s), v, -s), add(add(p, u, s), v, s), add(add(p, u, -s), v, s), region, normal, (q) => lum(q) * 0.62, swayAt);
  }

  for (const c of centres) {
    const out = norm([c[0], (c[1] - centre[1]) * 1.1, c[2]]);
    for (let k = 0; k < cards; k++) {
      // Face roughly outward, so from outside the crown the sprays are seen face on.
      const jitter: V3 = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1];
      const n = norm(add(out, jitter, 0.95));
      const ref: V3 = Math.abs(n[1]) > 0.85 ? [1, 0, 0] : [0, 1, 0];
      let u = norm(cross(ref, n));
      let v = cross(n, u);
      const roll = r() * Math.PI * 2;
      const cs = Math.cos(roll);
      const sn = Math.sin(roll);
      const u2: V3 = [u[0] * cs + v[0] * sn, u[1] * cs + v[1] * sn, u[2] * cs + v[2] * sn];
      v = [-u[0] * sn + v[0] * cs, -u[1] * sn + v[1] * cs, -u[2] * sn + v[2] * cs];
      u = u2;
      const s = size * (0.8 + r() * 0.45);
      const spread = detail ? 0.105 : 0.08;
      const p = add(c, [r() * 2 - 1, (r() * 2 - 1) * 0.8, r() * 2 - 1], spread);
      const region = r() < 0.5 ? REGION.leafA : REGION.leafB;
      b.card(add(add(p, u, -s), v, -s), add(add(p, u, s), v, -s), add(add(p, u, s), v, s), add(add(p, u, -s), v, s), region, normal, lum, swayAt);
    }
  }
  return b.build(BROADLEAF_RATIO);
}

// ------------------------------------------------------------------ material

interface WindUniforms {
  uTime: { value: number };
  /** x, z: unit direction the wind blows toward. w: sway in metres at the top of a tree. */
  uWind: { value: THREE.Vector3 };
  /**
   * Trees that have just been hit: x, z of the trunk, the time of the hit and
   * its strength (0 = unused). The crown shakes and settles.
   */
  uShake: { value: THREE.Vector4[] };
}

/** How many trees can be shaking at once. */
const SHAKES = 4;

function treeMaterial(wind: WindUniforms): THREE.MeshStandardMaterial {
  const bark = barkTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: foliageAtlas(),
    vertexColors: true,
    alphaTest: 0.4,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0,
    envMapIntensity: 0.75,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBark = { value: bark };
    shader.uniforms.uTime = wind.uTime;
    shader.uniforms.uWind = wind.uWind;
    shader.uniforms.uShake = wind.uShake;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aLeaf;
        attribute float aSway;
        attribute vec2 aBarkUv;
        varying float vLeaf;
        varying vec2 vBarkUv;
        uniform float uTime;
        uniform vec3 uWind;
        uniform vec4 uShake[${SHAKES}];`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLeaf = aLeaf;
        vBarkUv = aBarkUv;
        #ifdef USE_INSTANCING
        {
          mat3 im = mat3(instanceMatrix);
          vec2 org = instanceMatrix[3].xz;
          float ph = org.x * 0.31 + org.y * 0.23;
          float gust = 0.55 + 0.3 * sin(uTime * 0.9 + ph) + 0.15 * sin(uTime * 2.1 + ph * 1.7);
          // The whole tree leans with the wind, most at the top.
          vec2 lean = uWind.xy * uWind.z * gust * position.y * position.y;
          // Foliage flutters on top of that.
          float fl = sin(uTime * 4.7 + position.x * 7.0 + position.z * 9.0 + position.y * 23.0 + ph) * aSway * uWind.z * 0.22;
          vec3 off = vec3(lean.x + fl * 0.7, fl * 0.5, lean.y + fl * 0.6);
          // Something has hit this tree: the crown whips and the leaves shiver, dying away.
          for (int i = 0; i < ${SHAKES}; i++) {
            vec4 sh = uShake[i];
            float age = uTime - sh.z;
            if (sh.w > 0.0 && age >= 0.0 && age < 5.0 && distance(org, sh.xy) < 0.75) {
              float env = sh.w * exp(-age * 1.5);
              float top = position.y * position.y;
              off.x += sin(age * 13.0 + ph) * env * 0.32 * top;
              off.z += cos(age * 11.0 + ph * 1.3) * env * 0.26 * top;
              off += vec3(sin(age * 37.0 + position.x * 31.0), sin(age * 41.0 + position.z * 29.0), cos(age * 33.0 + position.y * 43.0)) * (env * aSway * 0.07);
            }
          }
          transformed += vec3(dot(im[0], off) / dot(im[0], im[0]), dot(im[1], off) / dot(im[1], im[1]), dot(im[2], off) / dot(im[2], im[2]));
        }
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vLeaf;
        varying vec2 vBarkUv;
        uniform sampler2D uBark;`,
      )
      .replace(
        '#include <map_fragment>',
        `{
          vec4 leafTexel = texture2D(map, vMapUv);
          vec4 barkTexel = texture2D(uBark, vBarkUv);
          float isLeaf = step(0.5, vLeaf);
          diffuseColor *= mix(vec4(barkTexel.rgb, 1.0), leafTexel, isLeaf);
          // Mipmaps thin foliage out with distance; give some of the cover back.
          diffuseColor.a = mix(diffuseColor.a, min(1.0, diffuseColor.a * 1.7), smoothstep(30.0, 160.0, length(vViewPosition)) * isLeaf);
        }`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        // Leaves keep the crown normal on both faces of a card.
        if (vLeaf > 0.5) {
          normal = normalize(vNormal);
          nonPerturbedNormal = normal;
        }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        if (vLeaf > 0.5) {
          // Sunlight through the leaves when the sun is behind them.
          vec3 toSun = directionalLights[0].direction;
          float through = pow(saturate(-dot(normalize(vViewPosition), toSun)), 2.0);
          float facing = saturate(0.5 - 0.5 * dot(normal, toSun));
          reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * vec3(1.05, 1.2, 0.5) * (0.1 * facing + 0.22 * through);
        }
        #endif`,
      );
  };
  return mat;
}

// ------------------------------------------------------------------ forest

interface Chunk {
  near: THREE.InstancedMesh[];
  far: THREE.InstancedMesh[];
  cx: number;
  cz: number;
}

export class Trees {
  readonly group = new THREE.Group();
  private readonly chunks: Chunk[] = [];
  private lodDistance = 260;
  private readonly reach: number;
  private readonly wind: WindUniforms = {
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector3(1, 0, 0.05) },
    uShake: { value: Array.from({ length: SHAKES }, () => new THREE.Vector4(0, 0, -100, 0)) },
  };
  private nextShake = 0;

  constructor(trees: TreeInst[], worldSize: number) {
    const mat = treeMaterial(this.wind);
    const geos = [
      [coniferGeometry(true), coniferGeometry(false)],
      [broadleafGeometry(true), broadleafGeometry(false)],
    ] as const;
    const grid = 12;
    const cell = worldSize / grid;
    // Half the diagonal of a chunk: a chunk is "near" when any part of it could be.
    this.reach = cell * 0.71;
    const buckets = new Map<number, TreeInst[][]>();
    for (const t of trees) {
      const gx = Math.max(0, Math.min(grid - 1, Math.floor((t.x + worldSize / 2) / cell)));
      const gz = Math.max(0, Math.min(grid - 1, Math.floor((t.z + worldSize / 2) / cell)));
      const key = gz * grid + gx;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = [[], []];
        buckets.set(key, bucket);
      }
      bucket[t.kind]!.push(t);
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
            const v = 1 + t.tint * 0.16;
            c.setRGB(v * (1 + Math.max(0, t.tint) * 0.22), v, v * (1 - t.tint * 0.16));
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

  /**
   * Shake the tree whose trunk stands at (x, z): `strength` 0..1, a brush of
   * the leaves to a hit that broke something. The same tree hit again while
   * it is still moving is shaken harder, not twice.
   */
  shake(x: number, z: number, strength: number): void {
    const list = this.wind.uShake.value;
    const now = this.wind.uTime.value;
    const s = Math.max(0, Math.min(1, strength));
    for (const v of list) {
      if (v.w > 0 && Math.hypot(v.x - x, v.y - z) < 0.75 && now - v.z < 5) {
        // Still moving from the last hit: keep the phase unless this one is clearly harder.
        const left = v.w * Math.exp(-(now - v.z) * 1.5);
        if (s > left * 1.25) {
          v.z = now;
          v.w = s;
        }
        return;
      }
    }
    list[this.nextShake]!.set(x, z, now, s);
    this.nextShake = (this.nextShake + 1) % SHAKES;
  }

  /** Pick detailed or cheap trees per chunk, and move the foliage with the wind. */
  update(camera: THREE.Vector3, time: number, wind: WindConfig): void {
    for (const ch of this.chunks) {
      const d = Math.hypot(camera.x - ch.cx, camera.z - ch.cz) - this.reach;
      const near = d < this.lodDistance;
      for (const mesh of ch.near) mesh.visible = near;
      for (const mesh of ch.far) mesh.visible = !near;
    }
    this.wind.uTime.value = time;
    // Even "calm" air moves leaves a little.
    this.wind.uWind.value.set(Math.cos(wind.heading), Math.sin(wind.heading), 0.035 + Math.min(12, wind.speed) * 0.028);
  }
}
