/**
 * Procedural textures drawn to canvases at start-up. Nothing is downloaded.
 */

import * as THREE from 'three';
import type { Surface } from '../sim/map';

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

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

function finish(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function speckle(g: CanvasRenderingContext2D, size: number, r: () => number, n: number, alpha: number, dark = true): void {
  for (let i = 0; i < n; i++) {
    const v = dark ? Math.floor(r() * 60) : 190 + Math.floor(r() * 65);
    g.fillStyle = `rgba(${v},${v},${v},${alpha * r()})`;
    const s = 1 + r() * 2.5;
    g.fillRect(r() * size, r() * size, s, s);
  }
}

function stains(g: CanvasRenderingContext2D, size: number, r: () => number, n: number, color: string): void {
  for (let i = 0; i < n; i++) {
    const x = r() * size;
    const y = r() * size * 0.6;
    const w = 6 + r() * 26;
    const h = 60 + r() * 260;
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x, y, w, h);
  }
}

function concrete(): THREE.Texture {
  const [c, g] = canvas(512);
  const r = rng(11);
  g.fillStyle = '#8d8c86';
  g.fillRect(0, 0, 512, 512);
  // Blotchy tone variation
  for (let i = 0; i < 90; i++) {
    const x = r() * 512;
    const y = r() * 512;
    const rad = 30 + r() * 110;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    const v = r() < 0.5 ? 70 : 170;
    grad.addColorStop(0, `rgba(${v},${v},${v - 6},0.10)`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  speckle(g, 512, r, 9000, 0.22, true);
  speckle(g, 512, r, 5000, 0.16, false);
  // Formwork lines
  g.strokeStyle = 'rgba(40,40,38,0.35)';
  g.lineWidth = 1.5;
  for (let y = 0; y < 512; y += 128) {
    g.beginPath();
    g.moveTo(0, y + 0.5);
    g.lineTo(512, y + 0.5);
    g.stroke();
  }
  for (let x = 0; x < 512; x += 256) {
    g.beginPath();
    g.moveTo(x + 0.5, 0);
    g.lineTo(x + 0.5, 512);
    g.stroke();
  }
  stains(g, 512, r, 22, 'rgba(35,32,26,0.22)');
  // A little graffiti-ish colour so the bando reads as abandoned
  const cols = ['rgba(190,60,50,0.5)', 'rgba(60,120,190,0.5)', 'rgba(230,200,60,0.45)'];
  for (let i = 0; i < 5; i++) {
    g.strokeStyle = cols[i % cols.length]!;
    g.lineWidth = 3 + r() * 5;
    g.lineCap = 'round';
    g.beginPath();
    let x = r() * 420;
    let y = 300 + r() * 180;
    g.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += 14 + r() * 26;
      y += (r() - 0.5) * 50;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return finish(c);
}

function corrugated(base: string, seed: number, rust: number): THREE.Texture {
  const [c, g] = canvas(512);
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  // Vertical ribs: light then shadow
  for (let x = 0; x < 512; x += 32) {
    const grad = g.createLinearGradient(x, 0, x + 32, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0.16)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.0)');
    grad.addColorStop(0.7, 'rgba(0,0,0,0.22)');
    grad.addColorStop(1, 'rgba(0,0,0,0.0)');
    g.fillStyle = grad;
    g.fillRect(x, 0, 32, 512);
  }
  speckle(g, 512, r, 3000, 0.12, true);
  stains(g, 512, r, Math.floor(10 + rust * 60), `rgba(110,55,22,${0.18 + rust * 0.3})`);
  if (rust > 0.4) {
    for (let i = 0; i < 140; i++) {
      const x = r() * 512;
      const y = r() * 512;
      const rad = 6 + r() * 40;
      const grad = g.createRadialGradient(x, y, 0, x, y, rad);
      grad.addColorStop(0, 'rgba(120,58,24,0.5)');
      grad.addColorStop(1, 'rgba(120,58,24,0)');
      g.fillStyle = grad;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
  }
  return finish(c);
}

function wood(): THREE.Texture {
  const [c, g] = canvas(256);
  const r = rng(5);
  g.fillStyle = '#7a5a3a';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 400; i++) {
    g.strokeStyle = `rgba(${30 + r() * 40},${20 + r() * 25},10,${0.08 + r() * 0.2})`;
    g.lineWidth = 0.6 + r() * 1.6;
    const x = r() * 256;
    g.beginPath();
    g.moveTo(x, 0);
    g.bezierCurveTo(x + (r() - 0.5) * 10, 80, x + (r() - 0.5) * 10, 170, x + (r() - 0.5) * 6, 256);
    g.stroke();
  }
  return finish(c);
}

/** Small dark pocks with a pale rim: shrapnel and bullet marks. */
function pocks(g: CanvasRenderingContext2D, size: number, r: () => number, n: number): void {
  for (let i = 0; i < n; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = 1.5 + r() * r() * 9;
    g.fillStyle = 'rgba(225,220,205,0.5)';
    g.beginPath();
    g.arc(x, y, rad * 1.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(28,24,20,0.85)';
    g.beginPath();
    g.arc(x + rad * 0.15, y + rad * 0.15, rad, 0, Math.PI * 2);
    g.fill();
  }
}

/** Soot rising from window heads and lying in streaks. */
function soot(g: CanvasRenderingContext2D, size: number, r: () => number, n: number): void {
  for (let i = 0; i < n; i++) {
    const x = r() * size;
    const y = r() * size;
    const w = 30 + r() * 90;
    const h = 60 + r() * 200;
    const grad = g.createRadialGradient(x, y, 0, x, y, Math.max(w, h));
    grad.addColorStop(0, 'rgba(12,10,9,0.32)');
    grad.addColorStop(1, 'rgba(12,10,9,0)');
    g.fillStyle = grad;
    g.save();
    g.translate(x, y);
    g.scale(w / h, 1);
    g.translate(-x, -y);
    g.fillRect(x - h, y - h, h * 2, h * 2);
    g.restore();
  }
}

/** Running-bond brickwork: one tile is 2 m wide and 2 m high. */
function brick(): THREE.Texture {
  const [c, g] = canvas(512);
  const r = rng(41);
  g.fillStyle = '#8f887c';
  g.fillRect(0, 0, 512, 512);
  const bw = 64;
  const bh = 512 / 24;
  for (let row = 0; row < 24; row++) {
    const off = row % 2 ? bw / 2 : 0;
    for (let col = -1; col < 9; col++) {
      const v = r();
      const red = 92 + v * 40;
      const gr = 56 + v * 22 + r() * 8;
      const bl = 44 + r() * 14;
      g.fillStyle = `rgb(${red},${gr},${bl})`;
      g.fillRect(col * bw + off + 1.5, row * bh + 1.5, bw - 3, bh - 3);
    }
  }
  speckle(g, 512, r, 9000, 0.2, true);
  speckle(g, 512, r, 3000, 0.12, false);
  stains(g, 512, r, 16, 'rgba(30,26,22,0.25)');
  soot(g, 512, r, 2);
  pocks(g, 512, r, 20);
  return finish(c);
}

/** Painted render that has cracked and fallen away in places, showing brick. */
function plaster(): THREE.Texture {
  const [c, g] = canvas(512);
  const r = rng(43);
  g.fillStyle = '#b9ad8c';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 60; i++) {
    const x = r() * 512;
    const y = r() * 512;
    const rad = 40 + r() * 120;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    const v = r() < 0.5 ? 60 : 215;
    grad.addColorStop(0, `rgba(${v},${v - 5},${v - 20},0.12)`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // Patches where the render has come off.
  for (let i = 0; i < 5; i++) {
    const x = r() * 512;
    const y = r() * 512;
    g.fillStyle = `rgb(${96 + r() * 22},${68 + r() * 14},${56 + r() * 10})`;
    g.beginPath();
    const n = 9;
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      const rad = 10 + r() * 26;
      g.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad * 0.8);
    }
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(70,62,50,0.6)';
    g.lineWidth = 2;
    g.stroke();
  }
  // Cracks
  g.strokeStyle = 'rgba(50,44,36,0.55)';
  for (let i = 0; i < 14; i++) {
    g.lineWidth = 0.8 + r() * 1.2;
    let x = r() * 512;
    let y = r() * 512;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 9; k++) {
      x += (r() - 0.5) * 46;
      y += 10 + r() * 30;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  speckle(g, 512, r, 7000, 0.14, true);
  stains(g, 512, r, 20, 'rgba(46,40,30,0.22)');
  soot(g, 512, r, 2);
  pocks(g, 512, r, 24);
  return finish(c);
}

/** Prefabricated concrete wall panels: one tile is a 3 m panel with its joints. */
function panel(): THREE.Texture {
  const [c, g] = canvas(512);
  const r = rng(47);
  g.fillStyle = '#7f7e77';
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 70; i++) {
    const x = r() * 512;
    const y = r() * 512;
    const rad = 30 + r() * 130;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    const v = r() < 0.55 ? 70 : 190;
    grad.addColorStop(0, `rgba(${v},${v},${v - 8},0.11)`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // Small exposed-aggregate tiles, as on panel blocks.
  for (let y = 0; y < 512; y += 16) {
    for (let x = 0; x < 512; x += 16) {
      const v = 120 + r() * 46;
      g.fillStyle = `rgba(${v},${v},${v - 6},0.16)`;
      g.fillRect(x + 1, y + 1, 14, 14);
    }
  }
  speckle(g, 512, r, 9000, 0.18, true);
  // Panel joints at the tile edges.
  g.fillStyle = 'rgba(30,30,28,0.75)';
  g.fillRect(0, 0, 512, 5);
  g.fillRect(0, 0, 5, 512);
  g.fillStyle = 'rgba(210,208,198,0.35)';
  g.fillRect(0, 5, 512, 2);
  g.fillRect(5, 0, 2, 512);
  stains(g, 512, r, 26, 'rgba(34,30,24,0.26)');
  soot(g, 512, r, 2);
  pocks(g, 512, r, 26);
  return finish(c);
}

/** Broken masonry: brick ends and concrete lumps. */
function rubble(): THREE.Texture {
  const [c, g] = canvas(256);
  const r = rng(53);
  g.fillStyle = '#6f6a62';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 420; i++) {
    const x = r() * 256;
    const y = r() * 256;
    const brickish = r() < 0.4;
    const v = 70 + r() * 90;
    g.fillStyle = brickish ? `rgb(${v * 0.9 + 14},${v * 0.62},${v * 0.52})` : `rgb(${v * 0.9},${v * 0.9},${v * 0.9 - 6})`;
    g.save();
    g.translate(x, y);
    g.rotate(r() * Math.PI);
    g.fillRect(-4 - r() * 12, -3 - r() * 7, 8 + r() * 24, 6 + r() * 14);
    g.restore();
  }
  speckle(g, 256, r, 5000, 0.3, true);
  speckle(g, 256, r, 2500, 0.16, false);
  return finish(c);
}

/** Stacked sandbags: one tile is 1.2 m wide (two bags) and 1.2 m high (five courses). */
function sandbag(): THREE.Texture {
  const [c, g] = canvas(256);
  const r = rng(59);
  g.fillStyle = '#3d3528';
  g.fillRect(0, 0, 256, 256);
  const bw = 128;
  const bh = 256 / 5;
  for (let row = 0; row < 5; row++) {
    const off = row % 2 ? bw / 2 : 0;
    for (let col = -1; col < 3; col++) {
      const x = col * bw + off + 3;
      const y = row * bh + 3;
      const v = r();
      const grad = g.createLinearGradient(0, y, 0, y + bh);
      grad.addColorStop(0, `rgb(${168 + v * 26},${150 + v * 22},${112 + v * 18})`);
      grad.addColorStop(1, `rgb(${112 + v * 20},${98 + v * 18},${70 + v * 14})`);
      g.fillStyle = grad;
      g.beginPath();
      g.roundRect(x, y, bw - 6, bh - 6, 16);
      g.fill();
    }
  }
  // Weave
  g.strokeStyle = 'rgba(60,50,36,0.16)';
  g.lineWidth = 1;
  for (let i = 0; i < 256; i += 4) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 256);
    g.stroke();
    g.beginPath();
    g.moveTo(0, i);
    g.lineTo(256, i);
    g.stroke();
  }
  speckle(g, 256, r, 3000, 0.16, true);
  return finish(c);
}

/** Tiling dirt and streaks, multiplied over vehicle paint. Mostly near white so the paint shows. */
export function grungeTexture(): THREE.Texture {
  const [c, g] = canvas(256);
  const r = rng(61);
  g.fillStyle = '#d9d9d9';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 80; i++) {
    const x = r() * 256;
    const y = r() * 256;
    const rad = 10 + r() * 50;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    const v = r() < 0.6 ? 90 : 255;
    grad.addColorStop(0, `rgba(${v},${v - 6},${v - 14},0.2)`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  stains(g, 256, r, 26, 'rgba(60,44,28,0.3)');
  speckle(g, 256, r, 3500, 0.2, true);
  return finish(c);
}

/** Soft, lumpy blob for smoke and fire particles. Alpha only matters. */
export function puffTexture(): THREE.Texture {
  const [c, g] = canvas(128);
  const r = rng(67);
  g.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 26; i++) {
    const a = r() * Math.PI * 2;
    const d = r() * 26;
    const x = 64 + Math.cos(a) * d;
    const y = 64 + Math.sin(a) * d;
    const rad = 16 + r() * 22;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, 'rgba(255,255,255,0.22)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

const surfaceCache = new Map<Surface, THREE.MeshStandardMaterial>();

export function surfaceMaterial(s: Surface): THREE.MeshStandardMaterial {
  const hit = surfaceCache.get(s);
  if (hit) return hit;
  let m: THREE.MeshStandardMaterial;
  switch (s) {
    case 'concrete':
      m = new THREE.MeshStandardMaterial({ map: concrete(), roughness: 0.93, metalness: 0 });
      break;
    case 'metal':
      m = new THREE.MeshStandardMaterial({ map: corrugated('#9aa3a6', 21, 0.15), roughness: 0.55, metalness: 0.55 });
      break;
    case 'roof':
      m = new THREE.MeshStandardMaterial({ map: corrugated('#56605f', 22, 0.3), roughness: 0.6, metalness: 0.45 });
      break;
    case 'rust':
      m = new THREE.MeshStandardMaterial({ map: corrugated('#8a8076', 23, 0.9), roughness: 0.85, metalness: 0.25 });
      break;
    case 'containerA':
      m = new THREE.MeshStandardMaterial({ map: corrugated('#a8432f', 31, 0.25), roughness: 0.7, metalness: 0.2 });
      break;
    case 'containerB':
      m = new THREE.MeshStandardMaterial({ map: corrugated('#2f5f8f', 32, 0.2), roughness: 0.7, metalness: 0.2 });
      break;
    case 'containerC':
      m = new THREE.MeshStandardMaterial({ map: corrugated('#c9a23a', 33, 0.3), roughness: 0.7, metalness: 0.2 });
      break;
    case 'brick':
      m = new THREE.MeshStandardMaterial({ map: brick(), roughness: 0.95, metalness: 0 });
      break;
    case 'plaster':
      m = new THREE.MeshStandardMaterial({ map: plaster(), roughness: 0.95, metalness: 0 });
      break;
    case 'panel':
      m = new THREE.MeshStandardMaterial({ map: panel(), roughness: 0.94, metalness: 0 });
      break;
    case 'rubble':
      m = new THREE.MeshStandardMaterial({ map: rubble(), roughness: 1, metalness: 0 });
      break;
    case 'sandbag':
      m = new THREE.MeshStandardMaterial({ map: sandbag(), roughness: 1, metalness: 0 });
      break;
    default:
      m = new THREE.MeshStandardMaterial({ map: wood(), roughness: 0.85, metalness: 0 });
  }
  surfaceCache.set(s, m);
  return m;
}

/**
 * Tiling water normal map. The height field is periodic value noise in several
 * octaves (not a few sine waves, which show up as a woven pattern from the
 * air); normals come from its slope.
 */
export function waterNormalTexture(): THREE.Texture {
  const size = 256;
  const r = rng(77);
  const octaves = [5, 9, 17, 33, 61].map((period, o) => {
    const g = new Float32Array(period * period);
    for (let i = 0; i < g.length; i++) g[i] = r();
    return { period, g, amp: 1 / Math.pow(1.75, o) };
  });
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let h = 0;
      for (const { period, g, amp } of octaves) {
        const fx = (x / size) * period;
        const fy = (y / size) * period;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        let tx = fx - ix;
        let ty = fy - iy;
        tx = tx * tx * (3 - 2 * tx);
        ty = ty * ty * (3 - 2 * ty);
        const x0 = ix % period;
        const y0 = iy % period;
        const x1 = (x0 + 1) % period;
        const y1 = (y0 + 1) % period;
        const a = g[y0 * period + x0]!;
        const b = g[y0 * period + x1]!;
        const c2 = g[y1 * period + x0]!;
        const d = g[y1 * period + x1]!;
        h += (a + (b - a) * tx + (c2 - a) * ty + (a - b - c2 + d) * tx * ty) * amp;
      }
      height[y * size + x] = h;
    }
  }
  const [c, g] = canvas(size);
  const img = g.createImageData(size, size);
  const at = (x: number, y: number): number => height[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = -(at(x + 1, y) - at(x - 1, y)) * 5.5;
      const ny = -(at(x, y + 1) - at(x, y - 1)) * 5.5;
      const l = Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      img.data[i] = (nx / l) * 127 + 128;
      img.data[i + 1] = (ny / l) * 127 + 128;
      img.data[i + 2] = (1 / l) * 127 + 128;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return finish(c, false);
}

/** Landing pad: concentric rings and an H, with worn paint. */
export function padTexture(): THREE.Texture {
  const [c, g] = canvas(512);
  const r = rng(3);
  g.fillStyle = '#3d4044';
  g.fillRect(0, 0, 512, 512);
  speckle(g, 512, r, 7000, 0.25, true);
  speckle(g, 512, r, 2500, 0.12, false);
  g.strokeStyle = '#e9e4d6';
  g.lineWidth = 16;
  g.beginPath();
  g.arc(256, 256, 232, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = '#f0b429';
  g.lineWidth = 10;
  g.beginPath();
  g.arc(256, 256, 120, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#e9e4d6';
  g.fillRect(196, 176, 26, 160);
  g.fillRect(290, 176, 26, 160);
  g.fillRect(196, 243, 120, 26);
  // Wear
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 500; i++) {
    g.fillStyle = `rgba(0,0,0,${r() * 0.25})`;
    g.fillRect(r() * 512, r() * 512, 2 + r() * 6, 1 + r() * 3);
  }
  g.globalCompositeOperation = 'source-over';
  const t = finish(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** Padded race-gate foam: alternating colour blocks. */
export function gateTexture(a: string, b: string): THREE.Texture {
  const [c, g] = canvas(128);
  const r = rng(9);
  for (let i = 0; i < 4; i++) {
    g.fillStyle = i % 2 === 0 ? a : b;
    g.fillRect(0, i * 32, 128, 32);
  }
  speckle(g, 128, r, 600, 0.12, true);
  return finish(c);
}

/** Soft round sprite for prop blur and glows. */
export function discTexture(): THREE.Texture {
  const [c, g] = canvas(128);
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 63);
  grad.addColorStop(0, 'rgba(255,255,255,0.0)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.35)');
  grad.addColorStop(0.9, 'rgba(255,255,255,0.5)');
  grad.addColorStop(1, 'rgba(255,255,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
