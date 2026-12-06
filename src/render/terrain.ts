/**
 * Terrain mesh, water and the distant ring of hills.
 *
 * The mesh is built from the same height grid the physics collides with, with
 * the same triangle split, so the ground you see is the ground you hit.
 * Colour is computed in the shader from position, slope and height, so there
 * is no texture to stretch over a 2 km map.
 */

import * as THREE from 'three';
import { fbm, FIELD_RADIUS, WATER_LEVEL, type World } from '../sim/world';
import { waterNormalTexture } from './textures';

/** Tiling noise: R fine grain, G soft blotches, B streaks. Used for colour variation and bump. */
function detailTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  // Periodic value noise so the texture tiles without seams.
  const lattice = (period: number, seed: number) => {
    const g = new Float32Array(period * period);
    let a = seed >>> 0;
    for (let i = 0; i < g.length; i++) {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      g[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return (x: number, y: number) => {
      const fx = x * period;
      const fy = y * period;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      let tx = fx - ix;
      let ty = fy - iy;
      tx = tx * tx * (3 - 2 * tx);
      ty = ty * ty * (3 - 2 * ty);
      const x0 = ((ix % period) + period) % period;
      const y0 = ((iy % period) + period) % period;
      const x1 = (x0 + 1) % period;
      const y1 = (y0 + 1) % period;
      const a00 = g[y0 * period + x0]!;
      const a10 = g[y0 * period + x1]!;
      const a01 = g[y1 * period + x0]!;
      const a11 = g[y1 * period + x1]!;
      return a00 + (a10 - a00) * tx + (a01 - a00) * ty + (a00 - a10 - a01 + a11) * tx * ty;
    };
  };
  const f1 = lattice(64, 11);
  const f2 = lattice(128, 12);
  const m1 = lattice(8, 21);
  const m2 = lattice(16, 22);
  const m3 = lattice(32, 23);
  const s1 = lattice(6, 31);
  const s2 = lattice(48, 32);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const fine = f1(u, v) * 0.55 + f2(u, v) * 0.45;
      const blotch = m1(u, v) * 0.5 + m2(u, v) * 0.3 + m3(u, v) * 0.2;
      // Streaks: stretch one noise along v.
      const streak = s1(u, v * 0.25) * 0.6 + s2(u, v * 0.2) * 0.4;
      const i = (y * size + x) * 4;
      data[i] = Math.round(fine * 255);
      data[i + 1] = Math.round(blotch * 255);
      data[i + 2] = Math.round(streak * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export class Terrain {
  readonly group = new THREE.Group();
  readonly ground: THREE.Mesh;
  readonly water: THREE.Mesh;
  private readonly waterNormal: THREE.Texture;

  constructor(world: World) {
    const detail = detailTexture();
    this.ground = new THREE.Mesh(buildGroundGeometry(world), groundMaterial(detail));
    this.ground.receiveShadow = true;
    this.ground.castShadow = false;
    this.ground.matrixAutoUpdate = false;
    this.group.add(this.ground);

    this.waterNormal = waterNormalTexture();
    this.waterNormal.repeat.set(260, 260);
    const waterMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b2a30,
      roughness: 0.07,
      metalness: 0,
      ior: 1.33,
      reflectivity: 0.6,
      transparent: true,
      opacity: 0.9,
      normalMap: this.waterNormal,
      normalScale: new THREE.Vector2(0.35, 0.35),
      envMapIntensity: 1.25,
    });
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(world.size * 1.02, world.size * 1.02), waterMat);
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = WATER_LEVEL;
    this.water.receiveShadow = true;
    this.water.renderOrder = 1;
    this.group.add(this.water);

    this.group.add(buildHorizonRing(world));
  }

  update(time: number): void {
    this.waterNormal.offset.set(time * 0.006, time * 0.0035);
  }
}

function buildGroundGeometry(world: World): THREE.BufferGeometry {
  const n = world.cells + 1;
  const step = world.size / world.cells;
  const half = world.size / 2;
  const h = world.heights;
  const pos = new Float32Array(n * n * 3);
  const nor = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = i * step - half;
      const z = j * step - half;
      pos[k * 3] = x;
      pos[k * 3 + 1] = h[k]!;
      pos[k * 3 + 2] = z;
      const hl = h[j * n + Math.max(0, i - 1)]!;
      const hr = h[j * n + Math.min(n - 1, i + 1)]!;
      const hd = h[Math.max(0, j - 1) * n + i]!;
      const hu = h[Math.min(n - 1, j + 1) * n + i]!;
      const nx = hl - hr;
      const nz = hd - hu;
      const ny = 2 * step;
      const l = Math.hypot(nx, ny, nz);
      nor[k * 3] = nx / l;
      nor[k * 3 + 1] = ny / l;
      nor[k * 3 + 2] = nz / l;
      // World-scale UVs for the bump map (one tile every 2.6 m).
      uv[k * 2] = x / 2.6;
      uv[k * 2 + 1] = z / 2.6;
    }
  }
  const idx = new Uint32Array(world.cells * world.cells * 6);
  let o = 0;
  for (let j = 0; j < world.cells; j++) {
    for (let i = 0; i < world.cells; i++) {
      const a = j * n + i;
      const b = (j + 1) * n + i;
      const c = j * n + i + 1;
      const d = (j + 1) * n + i + 1;
      // Split along the (1,0)-(0,1) diagonal, as World.heightAt does.
      idx[o++] = a;
      idx[o++] = b;
      idx[o++] = c;
      idx[o++] = b;
      idx[o++] = d;
      idx[o++] = c;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

function groundMaterial(detail: THREE.Texture): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0,
    bumpMap: detail,
    bumpScale: 1.6,
    envMapIntensity: 0.55,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDetail = { value: detail };
    shader.uniforms.uWater = { value: WATER_LEVEL };
    shader.uniforms.uField = { value: FIELD_RADIUS };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainPos;\nvarying vec3 vTerrainNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainPos = position;\nvTerrainNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainPos;
        varying vec3 vTerrainNormal;
        uniform sampler2D uDetail;
        uniform float uWater;
        uniform float uField;
        float tRock = 0.0;
        float tShore = 0.0;`,
      )
      .replace(
        '#include <map_fragment>',
        `
        {
          vec2 p = vTerrainPos.xz;
          float viewDist = length(vViewPosition);
          vec3 dN = texture2D(uDetail, p * 0.37).rgb;
          vec3 dM = texture2D(uDetail, p * 0.041 + 0.37).rgb;
          vec3 dF = texture2D(uDetail, p * 0.0057 + 0.11).rgb;
          float slope = 1.0 - clamp(normalize(vTerrainNormal).y, 0.0, 1.0);
          float r = length(p);

          vec3 lush = vec3(0.070, 0.135, 0.030);
          vec3 dry = vec3(0.165, 0.180, 0.055);
          vec3 mown = vec3(0.085, 0.175, 0.040);
          vec3 dirt = vec3(0.150, 0.110, 0.070);
          vec3 rock = vec3(0.205, 0.200, 0.190);
          vec3 sand = vec3(0.360, 0.310, 0.210);

          float macro = dF.g * 0.6 + dM.g * 0.4;
          vec3 col = mix(lush, dry, smoothstep(0.34, 0.68, macro));

          // The flying field: mown in stripes, with a worn patch by the pads.
          float field = 1.0 - smoothstep(uField * 0.70, uField * 0.78, r + (dM.g - 0.5) * 9.0);
          float stripe = smoothstep(0.38, 0.62, 0.5 + 0.5 * sin(p.x * 0.5236));
          vec3 mownCol = mown * mix(0.84, 1.12, stripe) * mix(0.9, 1.1, dM.r);
          col = mix(col, mownCol, field);
          float worn = (1.0 - smoothstep(4.0, 15.0, r + (dM.b - 0.5) * 8.0)) * 0.55;
          col = mix(col, dirt * 1.15, worn);

          // Bare earth where the noise says so, away from the field.
          float bare = smoothstep(0.60, 0.80, dM.r * 0.55 + dF.b * 0.45) * (1.0 - field);
          col = mix(col, dirt, bare * 0.65);

          // Rock on steep ground.
          tRock = smoothstep(0.30, 0.52, slope + (dM.b - 0.5) * 0.22);
          col = mix(col, rock * mix(0.72, 1.18, dM.r), tRock);

          // Thin, pale cover high up.
          float alt = smoothstep(60.0, 120.0, vTerrainPos.y + (dF.r - 0.5) * 34.0);
          col = mix(col, mix(dry, rock, 0.45), alt * 0.6);

          // Shoreline sand, darkening under water.
          tShore = 1.0 - smoothstep(uWater + 0.25, uWater + 1.7, vTerrainPos.y + (dM.g - 0.5) * 0.9);
          col = mix(col, sand, tShore);
          float under = 1.0 - smoothstep(uWater - 2.8, uWater + 0.05, vTerrainPos.y);
          col *= mix(1.0, 0.30, under);

          // Fine and medium grain, faded with distance so it never shimmers.
          float fine = mix(dN.r, 0.5, smoothstep(30.0, 150.0, viewDist));
          float mid = mix(dM.r, 0.5, smoothstep(350.0, 1000.0, viewDist));
          col *= 0.60 + 0.52 * fine + 0.28 * mid;

          diffuseColor.rgb = col;
        }
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.84, tRock);
        roughnessFactor = mix(roughnessFactor, 0.55, tShore * 0.6);`,
      );
  };
  // Bump detail should fade with distance; mipmaps of the bump texture do that.
  return mat;
}

/**
 * Low hills beyond the playable square, so the horizon is never a hard edge.
 * Vertex-coloured, lit by the same sun, and mostly hidden in haze.
 */
function buildHorizonRing(world: World): THREE.Mesh {
  const segs = 220;
  const rows = 9;
  const r0 = world.size * 0.47;
  const r1 = 7200;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const r = r0 + (r1 - r0) * Math.pow(t, 1.7);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      // Periodic in angle: sample noise on a circle.
      const nx = Math.cos(a) * 3.1 + t * 2.3;
      const nz = Math.sin(a) * 3.1 - t * 1.7;
      const ridge = 1 - Math.abs(fbm(nx * 1.9, nz * 1.9, 71, 4));
      const roll = fbm(nx * 0.8 + 5, nz * 0.8, 73, 3) * 0.5 + 0.5;
      const rise = Math.sin(Math.min(1, t * 1.25) * Math.PI);
      let y = -30 + rise * (120 + ridge * ridge * 520 * roll + roll * 180);
      if (j === 0) y = -30;
      if (j === rows) y = -60;
      pos.push(x, y, z);
      const green = 0.5 + 0.5 * fbm(nx * 4, nz * 4, 79, 2);
      c.setRGB(0.05 + 0.03 * green, 0.085 + 0.05 * green, 0.045 + 0.02 * green);
      // Bare rock toward the tops.
      const bare = Math.max(0, Math.min(1, (y - 380) / 260));
      c.lerp(ROCK, bare * 0.8);
      col.push(c.r, c.g, c.b);
    }
  }
  const w = segs + 1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * w + i;
      const b = (j + 1) * w + i;
      const d = (j + 1) * w + i + 1;
      const e = j * w + i + 1;
      idx.push(a, b, e, b, d, e);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.5 }),
  );
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
  return mesh;
}

const ROCK = new THREE.Color(0.2, 0.2, 0.2);
