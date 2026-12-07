/**
 * Terrain mesh, water and the distant ring of hills.
 *
 * The mesh is built from the same height grid the physics collides with, with
 * the same triangle split, so the ground you see is the ground you hit.
 * Colour is computed in the shader from position, slope and height, so there
 * is no texture to stretch over a 2 km map.
 */

import * as THREE from 'three';
import type { Warzone } from '../sim/warzone';
import { fbm, FIELD_RADIUS, WATER_LEVEL, type WindConfig, type World } from '../sim/world';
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

/**
 * What covers the ground at a point: its colour, and how much grass, rock and
 * shore there is. Shared by the terrain's pixel shader and the grass blades'
 * vertex shader, so blades only grow where the ground is painted as grass and
 * take their colour from it.
 *
 * Needs `uDetail`, `uMarks`, `uMarksSize`, `uWater`, `uField` and the macros
 * `COVER_TEX(uv)` and `MARKS_TEX(uv)` in scope.
 */
export const TERRAIN_COVER_GLSL = /* glsl */ `
  struct Cover {
    vec3 color;
    float grass;
    float field;
    float rock;
    float shore;
  };
  Cover terrainCover(vec2 p, float height, float slope) {
    vec3 dM = COVER_TEX(p * 0.041 + 0.37).rgb;
    vec3 dF = COVER_TEX(p * 0.0057 + 0.11).rgb;
    float r = length(p);

    vec3 lush = vec3(0.070, 0.135, 0.030);
    vec3 dry = vec3(0.165, 0.180, 0.055);
    vec3 mown = vec3(0.085, 0.175, 0.040);
    vec3 dirt = vec3(0.150, 0.110, 0.070);
    vec3 rock = vec3(0.205, 0.200, 0.190);
    vec3 sand = vec3(0.360, 0.310, 0.210);

    float macro = dF.g * 0.6 + dM.g * 0.4;
    vec3 col = mix(lush, dry, smoothstep(0.34, 0.68, macro));

    // The flying field: mown in stripes, with a worn patch in the middle.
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
    float tRockLocal = smoothstep(0.30, 0.52, slope + (dM.b - 0.5) * 0.22);
    col = mix(col, rock * mix(0.72, 1.18, dM.r), tRockLocal);

    // Thin, pale cover high up.
    float alt = smoothstep(60.0, 120.0, height + (dF.r - 0.5) * 34.0);
    col = mix(col, mix(dry, rock, 0.45), alt * 0.6);

    // Shoreline sand, darkening under water.
    float tShoreLocal = 1.0 - smoothstep(uWater + 0.25, uWater + 1.7, height + (dM.g - 0.5) * 0.9);
    col = mix(col, sand, tShoreLocal);
    float under = 1.0 - smoothstep(uWater - 2.8, uWater + 0.05, height);
    col *= mix(1.0, 0.30, under);

    // What people and war have done to the ground: roads, trodden yards, burns and shell holes.
    vec3 mk = MARKS_TEX(p / uMarksSize + 0.5).rgb;
    float trodden = smoothstep(0.2, 0.75, mk.g + (dM.r - 0.5) * 0.25);
    col = mix(col, dirt * mix(0.8, 1.25, dM.g), trodden * 0.9);
    // The noise frays the edge of the asphalt and opens potholes in it.
    float asphalt = smoothstep(0.40, 0.56, mk.r + (dM.b - 0.5) * 0.2 - smoothstep(0.78, 0.9, dM.r) * 0.5);
    vec3 tarmac = vec3(0.105, 0.1, 0.095) * mix(0.72, 1.2, dM.g) * mix(0.9, 1.1, dF.r);
    col = mix(col, tarmac, asphalt);
    float burnt = smoothstep(0.15, 0.85, mk.b + (dM.g - 0.5) * 0.3);
    col = mix(col, col * 0.22 + vec3(0.008), burnt * 0.9);

    Cover c;
    c.color = col;
    c.field = field;
    c.rock = max(tRockLocal, asphalt);
    c.shore = tShoreLocal;
    c.grass = (1.0 - worn * 1.6) * (1.0 - bare) * (1.0 - tRockLocal) * (1.0 - tShoreLocal) * (1.0 - alt * 0.5);
    c.grass *= (1.0 - asphalt) * (1.0 - trodden) * (1.0 - burnt);
    c.grass = clamp(c.grass, 0.0, 1.0);
    return c;
  }
`;

/**
 * How deep the water is over every terrain node, in metres (negative on dry
 * land), so the water can be clear at the edge and dark in the middle and can
 * find its own shoreline. Kept signed so it interpolates straight through the
 * waterline between a wet node and a dry one.
 */
function waterDepthTexture(world: World): THREE.DataTexture {
  const n = world.cells + 1;
  const data = new Uint16Array(n * n);
  for (let k = 0; k < n * n; k++) {
    const d = Math.max(-4, Math.min(14, WATER_LEVEL - world.heights[k]!));
    data[k] = THREE.DataUtils.toHalfFloat(d);
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.HalfFloatType);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Ripple tiles across the water plane. */
const WATER_TILES = 260;

export class Terrain {
  readonly group = new THREE.Group();
  readonly ground: THREE.Mesh;
  readonly water: THREE.Mesh;
  /** Tiling noise the ground colour is built from; the grass shader reads it too. */
  readonly detail: THREE.DataTexture;
  /** Roads, yards, burns and craters painted over the whole map: R asphalt, G bare earth, B burnt. */
  readonly marks: THREE.Texture;
  private readonly waterNormal: THREE.Texture;
  private readonly waterTime = { value: 0 };
  /** Where the second, larger set of ripples has drifted to (texture units). */
  private readonly wideOffset = { value: new THREE.Vector2(0.31, 0.17) };
  private readonly waterMat: THREE.MeshPhysicalMaterial;
  /** Metres one ripple tile covers. */
  private readonly tile: number;
  private lastTime = 0;

  constructor(world: World, warzone: Warzone) {
    const detail = detailTexture();
    this.detail = detail;
    this.marks = marksTexture(world, warzone);
    this.ground = new THREE.Mesh(buildGroundGeometry(world), groundMaterial(detail, this.marks, world.size));
    this.ground.receiveShadow = true;
    this.ground.castShadow = false;
    this.ground.matrixAutoUpdate = false;
    this.group.add(this.ground);

    this.waterNormal = waterNormalTexture();
    this.waterNormal.repeat.set(WATER_TILES, WATER_TILES);
    this.tile = (world.size * 1.02) / WATER_TILES;
    const waterMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.085,
      metalness: 0,
      ior: 1.33,
      transparent: true,
      // Nothing is hidden by the water for being below it: what sinks is drawn over it, faded with depth.
      depthWrite: false,
      opacity: 1,
      normalMap: this.waterNormal,
      normalScale: new THREE.Vector2(0.22, 0.22),
      envMapIntensity: 1.05,
    });
    this.waterMat = waterMat;
    const depth = waterDepthTexture(world);
    const nodes = world.cells + 1;
    // World x/z -> depth texture: node i sits at the centre of texel i.
    const depthMap = new THREE.Vector2(1 / ((world.size / world.cells) * nodes), 0.5 / nodes + world.size / 2 / ((world.size / world.cells) * nodes));
    // What makes it read as water:
    //  - colour and clarity from depth: the bed shows through at the edge, the middle is dark;
    //  - Fresnel: looking down you see into it, looking along it you see the sky;
    //  - a line of foam that laps at the shore;
    //  - ripples at two scales (one texture at one scale shows its repeat from the air), drifting downwind.
    waterMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWaterTime = this.waterTime;
      shader.uniforms.uWideOffset = this.wideOffset;
      shader.uniforms.uDepth = { value: depth };
      shader.uniforms.uDepthMap = { value: depthMap };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWaterXZ;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterXZ = (modelMatrix * vec4(position, 1.0)).xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uWaterTime;
          uniform vec2 uWideOffset;
          uniform sampler2D uDepth;
          uniform vec2 uDepthMap;
          varying vec2 vWaterXZ;
          float wAlpha = 1.0;
          float wFoam = 0.0;`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          {
            float wDepth = texture2D(uDepth, vWaterXZ * uDepthMap.x + uDepthMap.y).r;
            // The waterline creeps in and out a little, and the foam along it is broken into patches.
            vec3 wn = texture2D(normalMap, vWaterXZ * 0.047 + vec2(uWaterTime * 0.011, -uWaterTime * 0.007)).rgb;
            float patchy = texture2D(normalMap, vWaterXZ * 0.53 + vec2(-uWaterTime * 0.017, uWaterTime * 0.012)).g;
            float lap = 0.5 + 0.5 * sin(uWaterTime * 0.8 + vWaterXZ.x * 0.33 + vWaterXZ.y * 0.27);
            float edge = wDepth - 0.04 * lap + (wn.r - 0.5) * 0.07;
            float line = 1.0 - smoothstep(0.0, 0.13, edge);
            float foam = line * smoothstep(0.38, 0.62, patchy + line * 0.3);
            foam *= 1.0 - 0.6 * smoothstep(90.0, 400.0, length(vViewPosition));
            // Water has next to no colour of its own: what comes back is the bed near the edge and a dark green further out.
            vec3 shallow = vec3(0.022, 0.075, 0.062);
            vec3 deep = vec3(0.004, 0.022, 0.030);
            diffuseColor.rgb = mix(shallow, deep, smoothstep(0.0, 3.5, wDepth));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.67, 0.66), foam);
            wAlpha = max(mix(0.30, 0.97, smoothstep(0.0, 1.7, wDepth)), foam * 0.85);
            wFoam = foam;
          }`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.7, wFoam);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          THREE.ShaderChunk.normal_fragment_maps.replace(
            'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
            `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
            {
              vec3 wide = texture2D( normalMap, vNormalMapUv * 0.19 + uWideOffset ).xyz * 2.0 - 1.0;
              float wd = length( vViewPosition );
              float nearK = 1.0 - smoothstep( 30.0, 220.0, wd );
              float farK = 1.0 - smoothstep( 250.0, 1400.0, wd );
              mapN = normalize( vec3( mapN.xy * nearK + wide.xy * 0.65 * farK, 1.0 ) );
            }`,
          ),
        )
        .replace(
          '#include <opaque_fragment>',
          `{
            // Seen from above the water is clear; seen along the surface it is a mirror.
            float fres = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 5.0);
            diffuseColor.a = mix(wAlpha, 1.0, clamp(fres * 1.1 + 0.03, 0.0, 1.0));
          }
          #include <opaque_fragment>`,
        );
    };
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(world.size * 1.02, world.size * 1.02), waterMat);
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = WATER_LEVEL;
    this.water.receiveShadow = true;
    this.water.renderOrder = 1;
    this.group.add(this.water);

    this.group.add(buildHorizonRing(world));
  }

  /** Move the water. Ripples run downwind and stand up with the wind; a calm lake still stirs a little. */
  update(time: number, wind?: WindConfig): void {
    const dt = Math.max(0, Math.min(0.1, time - this.lastTime));
    this.lastTime = time;
    this.waterTime.value = time;
    const speed = wind ? Math.min(12, wind.speed) : 0;
    const heading = wind && wind.speed > 0 ? wind.heading : 0.6;
    // The plane's v axis runs toward -Z, and a pattern moves the way its offset shrinks.
    const ux = Math.cos(heading);
    const uv = -Math.sin(heading);
    const run = ((0.06 + 0.04 * speed) / this.tile) * dt;
    const off = this.waterNormal.offset;
    off.set((off.x - ux * run) % 1, (off.y - uv * run) % 1);
    const wide = this.wideOffset.value;
    wide.set((wide.x - ux * run * 0.19 * 0.55 + 0.0005 * dt) % 1, (wide.y - uv * run * 0.19 * 0.55 - 0.0003 * dt) % 1);
    const chop = 0.17 + 0.021 * speed;
    this.waterMat.normalScale.set(chop, chop);
  }
}

/**
 * Paint the roads, yards, burns and shell holes into one texture covering the
 * map at one texel per metre. Edges are drawn soft on purpose: the shader
 * thresholds them, which gives a clean line finer than a texel.
 */
function marksTexture(world: World, wz: Warzone): THREE.Texture {
  const n = 2048;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, n, n);
  g.globalCompositeOperation = 'lighter';
  const k = n / world.size;
  const px = (v: number): number => (v + world.size / 2) * k;
  const stroke = (points: [number, number][], width: number, channel: string, strength: number): void => {
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // Four passes of growing width add up to a soft-edged band.
    for (const grow of [-1.2, 0, 1.2, 2.4]) {
      g.strokeStyle = channel.replace('A', String(strength / 4));
      g.lineWidth = Math.max(0.5, width * k + grow);
      g.beginPath();
      points.forEach(([x, z], i) => (i === 0 ? g.moveTo(px(x), px(z)) : g.lineTo(px(x), px(z))));
      g.stroke();
    }
  };
  const disc = (x: number, z: number, radius: number, stops: [number, string][]): void => {
    const r = Math.max(1.5, radius * k);
    const grad = g.createRadialGradient(px(x), px(z), 0, px(x), px(z), r);
    for (const [t, col] of stops) grad.addColorStop(t, col);
    g.fillStyle = grad;
    g.fillRect(px(x) - r, px(z) - r, r * 2, r * 2);
  };
  for (const road of wz.roads) {
    if (road.kind === 'asphalt') {
      // A dirt verge under and beside the asphalt.
      stroke(road.points, road.width + 3.5, 'rgba(0,255,0,A)', 0.55);
      stroke(road.points, road.width, 'rgba(255,0,0,A)', 1);
    } else {
      stroke(road.points, road.width, 'rgba(0,255,0,A)', 0.85);
    }
  }
  for (const m of wz.marks) {
    if (m.kind === 'yard') {
      disc(m.x, m.z, m.radius, [
        [0, 'rgba(0,255,0,0.6)'],
        [0.6, 'rgba(0,255,0,0.45)'],
        [1, 'rgba(0,255,0,0)'],
      ]);
    } else if (m.kind === 'scorch') {
      disc(m.x, m.z, m.radius * 1.3, [
        [0, 'rgba(0,0,255,0.95)'],
        [0.55, 'rgba(0,0,255,0.6)'],
        [1, 'rgba(0,0,255,0)'],
      ]);
    } else {
      // Thrown earth around a dark middle.
      disc(m.x, m.z, m.radius * 1.9, [
        [0, 'rgba(0,255,0,0.3)'],
        [0.45, 'rgba(0,255,0,0.75)'],
        [1, 'rgba(0,255,0,0)'],
      ]);
      disc(m.x, m.z, m.radius, [
        [0, 'rgba(0,0,255,0.9)'],
        [0.7, 'rgba(0,0,255,0.5)'],
        [1, 'rgba(0,0,255,0)'],
      ]);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  return tex;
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

function groundMaterial(detail: THREE.Texture, marks: THREE.Texture, size: number): THREE.MeshStandardMaterial {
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
    shader.uniforms.uMarks = { value: marks };
    shader.uniforms.uMarksSize = { value: size };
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
        uniform sampler2D uMarks;
        uniform float uMarksSize;
        uniform float uWater;
        uniform float uField;
        float tRock = 0.0;
        float tShore = 0.0;
        float tWet = 0.0;
        #define COVER_TEX(uv) texture2D(uDetail, uv)
        #define MARKS_TEX(uv) texture2D(uMarks, uv)
        ${TERRAIN_COVER_GLSL}`,
      )
      .replace(
        '#include <map_fragment>',
        `
        {
          vec2 p = vTerrainPos.xz;
          float viewDist = length(vViewPosition);
          vec3 dN = texture2D(uDetail, p * 0.37).rgb;
          vec3 dM = texture2D(uDetail, p * 0.041 + 0.37).rgb;
          float slope = 1.0 - clamp(normalize(vTerrainNormal).y, 0.0, 1.0);
          Cover cv = terrainCover(p, vTerrainPos.y, slope);
          vec3 col = cv.color;
          tRock = cv.rock;
          tShore = cv.shore;
          // Just above the waterline the ground is wet: darker and a little shiny.
          tWet = 1.0 - smoothstep(uWater + 0.03, uWater + 0.36 + (dM.g - 0.5) * 0.2, vTerrainPos.y);
          col *= mix(1.0, 0.62, tWet);
          // Under water the bed loses its red first, then everything, with depth.
          float below = max(0.0, uWater - vTerrainPos.y);
          col *= mix(vec3(1.0), vec3(0.16, 0.40, 0.36), 1.0 - exp(-below * 1.2));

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
        roughnessFactor = mix(roughnessFactor, 0.55, tShore * 0.6);
        roughnessFactor = mix(roughnessFactor, 0.3, tWet * 0.75);`,
      );
  };
  // Bump detail should fade with distance; mipmaps of the bump texture do that.
  return mat;
}

/**
 * The mountains beyond the playable square. Far enough away that nobody can
 * fly to them, close enough to give the horizon a shape the pilot can steer by.
 *
 * Built as a ring of ridged noise, shaded by height and steepness: forest low
 * down, alpine grass above it, bare rock on the steep faces and snow on top.
 */
function buildHorizonRing(world: World): THREE.Mesh {
  const segs = 900;
  const rows = 60;
  const r0 = world.size * 0.47;
  const r1 = 10500;
  const w = segs + 1;
  const pos = new Float32Array(w * (rows + 1) * 3);
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const r = r0 + (r1 - r0) * Math.pow(t, 1.2);
    // Foothills out to about 2.5 km, the main range around 5 km, then a drop out of sight.
    const foot = smoothstep01((r - r0) / 900) * (1 - smoothstep01((r - 2200) / 1800));
    const range = smoothstep01((r - 2300) / 2300) * (1 - smoothstep01((r - 6800) / 2600));
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Sample noise on a circle so the ring closes on itself.
      const nx = ca * (2.2 + t * 7.5);
      const nz = sa * (2.2 + t * 7.5);
      const warp = fbm(nx * 0.9 + 3.1, nz * 0.9 - 1.7, 61, 3) * 0.3;
      const ridge = 1 - Math.abs(fbm(nx * 0.95 + warp, nz * 0.95 - warp, 71, 6));
      const massif = fbm(nx * 0.33 + 5, nz * 0.33, 73, 3) * 0.5 + 0.5;
      const crag = fbm(nx * 5.5, nz * 5.5, 77, 4);
      const peak = Math.pow(ridge, 2.2) * (0.3 + 0.9 * massif);
      let y = -20 + foot * (60 + 120 * massif + 40 * crag) + range * (160 + 240 * massif + 620 * peak + 45 * crag * (0.3 + peak));
      if (j === 0) y = -30;
      if (j === rows) y = -200;
      const k = (j * w + i) * 3;
      pos[k] = ca * r;
      pos[k + 1] = y;
      pos[k + 2] = sa * r;
    }
  }
  const idx: number[] = [];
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
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  // Colour from height and steepness.
  const nor = geo.getAttribute('normal');
  const col = new Float32Array(w * (rows + 1) * 3);
  const c = new THREE.Color();
  for (let k = 0; k < w * (rows + 1); k++) {
    const x = pos[k * 3]!;
    const y = pos[k * 3 + 1]!;
    const z = pos[k * 3 + 2]!;
    const steep = 1 - Math.abs(nor.getY(k));
    const n = fbm(x / 240, z / 240, 83, 3) * 0.5 + 0.5;
    const n2 = fbm(x / 60, z / 60, 85, 2) * 0.5 + 0.5;
    c.copy(FOREST).lerp(FOREST_LIGHT, n);
    c.lerp(ALPINE, smoothstep01((y - 330 - n * 120) / 160));
    c.lerp(ROCK, Math.max(smoothstep01((y - 520 - n * 110) / 170), smoothstep01((steep - 0.34) / 0.2)));
    c.multiplyScalar(0.8 + 0.4 * n2);
    c.lerp(SNOW, smoothstep01((y - 690 - n * 120) / 100) * (1 - smoothstep01((steep - 0.6) / 0.2)));
    col[k * 3] = c.r;
    col[k * 3 + 1] = c.g;
    col[k * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.6 }),
  );
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
  return mesh;
}

function smoothstep01(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

const FOREST = new THREE.Color(0.028, 0.06, 0.03);
const FOREST_LIGHT = new THREE.Color(0.05, 0.095, 0.035);
const ALPINE = new THREE.Color(0.14, 0.16, 0.07);
const ROCK = new THREE.Color(0.2, 0.19, 0.18);
const SNOW = new THREE.Color(0.86, 0.88, 0.92);
