/**
 * Grass blades around the camera.
 *
 * Blades live on two repeating tiles (a small dense one and a large sparse
 * one) that wrap around the camera, so each blade stays put in the world as
 * the camera moves and nothing is rebuilt. Every blade asks the same shader
 * function as the ground what grows at its spot: it is tall in the meadow,
 * short on the mown field, absent on rock, sand and bare earth, and takes its
 * colour from the ground under it. Heights come from the physics height grid
 * with the same triangle split, so blades stand exactly on the surface.
 */

import * as THREE from 'three';
import { FIELD_RADIUS, WATER_LEVEL, type WindConfig, type World } from '../sim/world';
import { TERRAIN_COVER_GLSL } from './terrain';

const INNER_TILE = 14;
const OUTER_TILE = 60;
const MAX_PADS = 8;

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

/** Height and normal of every grid point, for the vertex shader. */
function heightTexture(world: World): THREE.DataTexture {
  const n = world.cells + 1;
  const step = world.size / world.cells;
  const h = world.heights;
  const data = new Float32Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const hl = h[j * n + Math.max(0, i - 1)]!;
      const hr = h[j * n + Math.min(n - 1, i + 1)]!;
      const hd = h[Math.max(0, j - 1) * n + i]!;
      const hu = h[Math.min(n - 1, j + 1) * n + i]!;
      const nx = hl - hr;
      const nz = hd - hu;
      const ny = 2 * step;
      const l = Math.hypot(nx, ny, nz);
      data[k * 4] = h[k]!;
      data[k * 4 + 1] = nx / l;
      data[k * 4 + 2] = ny / l;
      data[k * 4 + 3] = nz / l;
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export class Grass {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly total: number;
  private readonly uniforms = {
    uCam: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector3(1, 0, 0.1) },
    uPads: { value: Array.from({ length: MAX_PADS }, () => new THREE.Vector3(0, 0, -1)) },
  };

  /**
   * @param blades most blades ever drawn (the "high" setting)
   */
  constructor(world: World, detail: THREE.Texture, marks: THREE.Texture, blades: number) {
    this.total = blades;
    // One blade: a tapered strip, 1 wide and 1 tall, bent and scaled in the shader.
    const levels = [0, 0.38, 0.72, 1];
    const widths = [1, 0.82, 0.5, 0];
    const pos: number[] = [];
    const idx: number[] = [];
    for (let k = 0; k < levels.length; k++) {
      if (widths[k]! > 0) pos.push(-0.5 * widths[k]!, levels[k]!, 0, 0.5 * widths[k]!, levels[k]!, 0);
      else pos.push(0, levels[k]!, 0);
    }
    idx.push(0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4, 4, 5, 6);
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(21).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    geo.setIndex(idx);

    // Dense and sparse blades are interleaved, so drawing fewer instances thins both evenly.
    const r = rng(2024);
    const cell = new Float32Array(blades * 3);
    const rand = new Float32Array(blades * 4);
    for (let i = 0; i < blades; i++) {
      const tile = i % 5 < 3 ? INNER_TILE : OUTER_TILE;
      cell[i * 3] = r() * tile;
      cell[i * 3 + 1] = r() * tile;
      cell[i * 3 + 2] = tile;
      rand[i * 4] = r();
      rand[i * 4 + 1] = r();
      rand[i * 4 + 2] = r();
      rand[i * 4 + 3] = r();
    }
    geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 3));
    geo.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 4));
    geo.instanceCount = blades;
    this.geometry = geo;

    const heights = heightTexture(world);
    const u = this.uniforms;
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.55 });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u, {
        uHeights: { value: heights },
        uDetail: { value: detail },
        uMarks: { value: marks },
        uMarksSize: { value: world.size },
        uWater: { value: WATER_LEVEL },
        uField: { value: FIELD_RADIUS },
        uGrid: { value: new THREE.Vector3(world.size / 2, world.size / world.cells, world.cells) },
      });
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          attribute vec3 aCell;
          attribute vec4 aRand;
          uniform vec3 uCam;
          uniform float uTime;
          uniform vec3 uWind;
          uniform vec3 uPads[${MAX_PADS}];
          uniform sampler2D uHeights;
          uniform sampler2D uDetail;
          uniform sampler2D uMarks;
          uniform float uMarksSize;
          uniform float uWater;
          uniform float uField;
          uniform vec3 uGrid; // half size, cell size, cells
          varying vec3 vGrassColor;
          #define COVER_TEX(uv) textureLod(uDetail, uv, 0.0)
          #define MARKS_TEX(uv) textureLod(uMarks, uv, 0.0)
          ${TERRAIN_COVER_GLSL}

          // Same interpolation as World.heightAt: two triangles per cell, split along (1,0)-(0,1).
          float groundHeight(vec2 p, out vec3 n) {
            vec2 g = clamp((p + uGrid.x) / uGrid.y, vec2(0.0), vec2(uGrid.z - 0.001));
            ivec2 i = ivec2(floor(g));
            vec2 f = g - vec2(i);
            vec4 t00 = texelFetch(uHeights, i, 0);
            vec4 t10 = texelFetch(uHeights, i + ivec2(1, 0), 0);
            vec4 t01 = texelFetch(uHeights, i + ivec2(0, 1), 0);
            vec4 t11 = texelFetch(uHeights, i + ivec2(1, 1), 0);
            n = normalize(mix(mix(t00.yzw, t10.yzw, f.x), mix(t01.yzw, t11.yzw, f.x), f.y));
            return (f.x + f.y <= 1.0)
              ? t00.x + (t10.x - t00.x) * f.x + (t01.x - t00.x) * f.y
              : t11.x + (t01.x - t11.x) * (1.0 - f.x) + (t10.x - t11.x) * (1.0 - f.y);
          }
          vec3 gPos;
          vec3 gNormal;`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          /* glsl */ `
          {
            float tile = aCell.z;
            // The copy of this blade's lattice point that is nearest the camera.
            vec2 wp = aCell.xy + tile * floor((uCam.xz - aCell.xy) / tile + 0.5);
            float dist = distance(wp, uCam.xz);
            float fade = 1.0 - smoothstep(tile * 0.34, tile * 0.48, dist);
            float outer = step(${(INNER_TILE + 1).toFixed(1)}, tile);

            vec3 gn;
            float gh = groundHeight(wp, gn);
            Cover cv = terrainCover(wp, gh, 1.0 - clamp(gn.y, 0.0, 1.0));

            // Nothing grows on a landing pad.
            float pad = 1.0;
            for (int k = 0; k < ${MAX_PADS}; k++) {
              pad *= step(uPads[k].z, distance(wp, uPads[k].xy));
            }

            float clump = textureLod(uDetail, wp * 0.21 + 0.5, 0.0).g;
            float meadow = (0.16 + 0.34 * clump) * (0.55 + 0.9 * aRand.y);
            float lawn = 0.035 + 0.045 * aRand.y;
            float h = mix(meadow, lawn, cv.field) * cv.grass * fade * pad;
            // Thin out instead of shrinking where the ground is only partly grass.
            h *= step(aRand.z, cv.grass * 1.15);
            // Sparse far blades are wider so they still read as cover; up close they would look like straps.
            float w = mix(0.011 + 0.012 * aRand.w, 0.05 + 0.05 * aRand.w, outer * smoothstep(5.0, 16.0, dist));
            w *= mix(1.0, 0.65, cv.field);

            float t = position.y;
            float a = aRand.x * 6.2832;
            vec2 face = vec2(cos(a), sin(a));
            vec2 side = vec2(-face.y, face.x);
            // A lean of its own, plus the wind.
            float gust = 0.55 + 0.45 * sin(uTime * 2.3 + wp.x * 0.61 + wp.y * 0.47) * sin(uTime * 0.7 + wp.x * 0.13);
            vec2 lean = face * (0.22 + 0.3 * aRand.z) + uWind.xy * uWind.z * gust;
            vec2 xz = wp + side * position.x * w + lean * h * t * t;
            float y = gh - 0.02 + h * t * (1.0 - 0.18 * t * dot(lean, lean));
            gPos = vec3(xz.x, y, xz.y);
            // Lit like the ground it stands on, with a little of its own facing.
            gNormal = normalize(gn + vec3(face.x, 0.0, face.y) * 0.22);

            vec3 col = cv.color * mix(mix(0.62, 0.84, cv.field), mix(1.32, 1.06, cv.field), t) * (0.86 + 0.28 * aRand.w);
            vGrassColor = mix(col, col * vec3(1.22, 1.16, 0.7), t * 0.4 * (1.0 - cv.field * 0.6));
          }
          vec3 objectNormal = gNormal;`,
        )
        .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrassColor;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vGrassColor;')
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
          normal = normalize(vNormal);
          nonPerturbedNormal = normal;`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          #if NUM_DIR_LIGHTS > 0
          {
            vec3 toSun = directionalLights[0].direction;
            float through = pow(saturate(-dot(normalize(vViewPosition), toSun)), 2.0);
            reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * vec3(1.05, 1.2, 0.5) * 0.3 * through;
          }
          #endif`,
        );
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.matrixAutoUpdate = false;
  }

  /** 0 switches grass off; 1 draws every blade. */
  setDensity(fraction: number): void {
    const n = Math.round(this.total * Math.max(0, Math.min(1, fraction)));
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
  }

  /** Circles of ground (x, z, radius) to keep clear of grass. */
  setClearings(pads: { x: number; z: number; radius: number }[]): void {
    const slots = this.uniforms.uPads.value;
    for (let i = 0; i < MAX_PADS; i++) {
      const p = pads[i];
      if (p) slots[i]!.set(p.x, p.z, p.radius + 0.12);
      else slots[i]!.set(0, 0, -1);
    }
  }

  update(camera: THREE.Vector3, time: number, wind: WindConfig): void {
    this.uniforms.uCam.value.copy(camera);
    this.uniforms.uTime.value = time;
    this.uniforms.uWind.value.set(Math.cos(wind.heading), Math.sin(wind.heading), 0.12 + Math.min(12, wind.speed) * 0.09);
  }
}
