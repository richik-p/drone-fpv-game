/**
 * Smoke, fire and explosions: a small pool of camera-facing particles moved
 * on the CPU. Smoke columns lean with the wind, so they are also something a
 * pilot can read the wind from.
 */

import * as THREE from 'three';
import type { SmokeSource } from '../sim/warzone';
import type { WindConfig } from '../sim/world';
import { puffTexture } from './textures';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size0: number;
  size1: number;
  /** Colour at birth and at the end of its life (linear). */
  c0: number;
  c1: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  rot: number;
  spin: number;
  /** 1 = moves with the wind, 0 = ignores it. */
  drift: number;
  gravity: number;
  drag: number;
  /** Cached for sorting. */
  depth: number;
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

const VERT = /* glsl */ `
  attribute vec3 aCentre;
  attribute float aSize;
  attribute vec4 aColor;
  attribute float aRot;
  varying vec2 vUv;
  varying vec4 vColor;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vColor = aColor;
    vec4 mvPosition = viewMatrix * vec4(aCentre, 1.0);
    float c = cos(aRot);
    float s = sin(aRot);
    vec2 corner = vec2(c * position.x - s * position.y, s * position.x + c * position.y);
    mvPosition.xy += corner * aSize;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uLight;
  varying vec2 vUv;
  varying vec4 vColor;
  #include <fog_pars_fragment>
  void main() {
    float a = texture2D(uMap, vUv).a * vColor.a;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor.rgb * uLight, a);
    #include <fog_fragment>
  }
`;

class Layer {
  readonly mesh: THREE.Mesh;
  readonly particles: Particle[] = [];
  private readonly centre: Float32Array;
  private readonly size: Float32Array;
  private readonly color: Float32Array;
  private readonly rot: Float32Array;
  private readonly geo: THREE.InstancedBufferGeometry;
  readonly uniforms: { uMap: { value: THREE.Texture }; uLight: { value: THREE.Vector3 } } & Record<string, THREE.IUniform>;

  constructor(
    readonly capacity: number,
    additive: boolean,
    map: THREE.Texture,
  ) {
    const plane = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', plane.getAttribute('position'));
    geo.setAttribute('uv', plane.getAttribute('uv'));
    geo.setIndex(plane.getIndex());
    this.centre = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.color = new Float32Array(capacity * 4);
    this.rot = new Float32Array(capacity);
    const dyn = (arr: Float32Array, n: number): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(arr, n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    geo.setAttribute('aCentre', dyn(this.centre, 3));
    geo.setAttribute('aSize', dyn(this.size, 1));
    geo.setAttribute('aColor', dyn(this.color, 4));
    geo.setAttribute('aRot', dyn(this.rot, 1));
    geo.instanceCount = 0;
    this.geo = geo;
    this.uniforms = {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uMap: { value: map },
      uLight: { value: new THREE.Vector3(1, 1, 1) },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      fog: !additive,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 6 : 5;
  }

  add(p: Particle): void {
    if (this.particles.length >= this.capacity) this.particles.shift();
    this.particles.push(p);
  }

  step(dt: number, wx: number, wz: number): void {
    const list = this.particles;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i]!;
      p.age += dt;
      if (p.age >= p.life) continue;
      // Relax toward the wind, more the longer it has been in the air.
      const k = p.drift * Math.min(1, dt * 0.35);
      p.vx += (wx - p.vx) * k;
      p.vz += (wz - p.vz) * k;
      p.vy -= p.gravity * dt;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d;
      // Smoke keeps most of its lift; sparks fall freely.
      if (p.gravity === 0) p.vy *= 0.3 + 0.7 * d;
      p.vz *= d;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;
      list[n++] = p;
    }
    list.length = n;
  }

  upload(camera: THREE.Vector3, sort: boolean): void {
    const list = this.particles;
    if (sort) {
      for (const p of list) p.depth = (p.x - camera.x) ** 2 + (p.y - camera.y) ** 2 + (p.z - camera.z) ** 2;
      list.sort((a, b) => b.depth - a.depth);
    }
    for (let i = 0; i < list.length; i++) {
      const p = list[i]!;
      const t = p.age / p.life;
      this.centre[i * 3] = p.x;
      this.centre[i * 3 + 1] = p.y;
      this.centre[i * 3 + 2] = p.z;
      this.size[i] = p.size0 + (p.size1 - p.size0) * (1 - (1 - t) * (1 - t));
      const shade = p.c0 + (p.c1 - p.c0) * t;
      this.color[i * 4] = p.r * shade;
      this.color[i * 4 + 1] = p.g * shade;
      this.color[i * 4 + 2] = p.b * shade;
      // In quickly, out slowly.
      this.color[i * 4 + 3] = p.alpha * Math.min(1, t * 12) * (1 - t) * (1 - t * t);
      this.rot[i] = p.rot;
    }
    for (const name of ['aCentre', 'aSize', 'aColor', 'aRot']) (this.geo.getAttribute(name) as THREE.InstancedBufferAttribute).needsUpdate = true;
    this.geo.instanceCount = list.length;
  }
}

interface Emitter {
  src: SmokeSource;
  /** Seconds between smoke puffs. */
  every: number;
  due: number;
  speed: number;
  fireDue: number;
  /** Added by a mission; removed when it ends. */
  temporary: boolean;
}

export class Effects {
  readonly group = new THREE.Group();
  private readonly smoke: Layer;
  private readonly glow: Layer;
  private readonly emitters: Emitter[] = [];
  private readonly r = rng(909);
  private wx = 0.5;
  private wz = 0.3;

  constructor(sources: SmokeSource[]) {
    const map = puffTexture();
    this.smoke = new Layer(520, false, map);
    this.glow = new Layer(220, true, map);
    this.group.add(this.smoke.mesh, this.glow.mesh);
    for (const src of sources) this.emitters.push(this.emitter(src, false));
    // Run the columns in so they are standing when the game starts.
    for (let i = 0; i < 520; i++) this.advance(0.25);
  }

  private emitter(src: SmokeSource, temporary: boolean): Emitter {
    const speed = 2.4 + src.size * 0.32;
    const life = src.height / speed;
    // Enough puffs that they overlap into one column.
    const count = Math.max(16, Math.min(46, Math.round(src.height / 2.3)));
    return { src, every: life / count, due: 0, speed, fireDue: 0, temporary };
  }

  /** Start something burning (a target that has just been hit). */
  ignite(x: number, y: number, z: number): void {
    this.emitters.push(this.emitter({ x, y, z, size: 2.4, height: 55, fire: true }, true));
  }

  /** Put out everything a mission set alight. */
  extinguish(): void {
    for (let i = this.emitters.length - 1; i >= 0; i--) if (this.emitters[i]!.temporary) this.emitters.splice(i, 1);
  }

  /** Brightness of sun and sky on the smoke (linear RGB). */
  setLight(r: number, g: number, b: number): void {
    this.smoke.uniforms.uLight.value.set(r, g, b);
  }

  private puff(e: Emitter): void {
    const r = this.r;
    const s = e.src;
    const size = s.size * (1.1 + r() * 0.6);
    this.smoke.add({
      x: s.x + (r() - 0.5) * s.size * 0.5,
      y: s.y + r() * s.size * 0.3,
      z: s.z + (r() - 0.5) * s.size * 0.5,
      vx: (r() - 0.5) * 0.8,
      vy: e.speed * (0.8 + r() * 0.4),
      vz: (r() - 0.5) * 0.8,
      age: 0,
      life: (s.height / e.speed) * (0.85 + r() * 0.3),
      size0: size,
      size1: size + s.height * (0.26 + r() * 0.12),
      c0: s.fire ? 0.02 : 0.05,
      c1: 0.16 + r() * 0.08,
      r: 1,
      g: 0.95,
      b: 0.9,
      alpha: 0.5,
      rot: r() * 6.28,
      spin: (r() - 0.5) * 0.25,
      drift: 1,
      gravity: 0,
      drag: 0,
      depth: 0,
    });
  }

  private flame(e: Emitter): void {
    const r = this.r;
    const s = e.src;
    this.glow.add({
      x: s.x + (r() - 0.5) * s.size * 0.7,
      y: s.y - 0.6 + r() * 0.5,
      z: s.z + (r() - 0.5) * s.size * 0.7,
      vx: (r() - 0.5) * 0.6,
      vy: 1.6 + r() * 2.2,
      vz: (r() - 0.5) * 0.6,
      age: 0,
      life: 0.5 + r() * 0.5,
      size0: s.size * (0.6 + r() * 0.5),
      size1: s.size * 0.25,
      c0: 1,
      c1: 0.25,
      r: 7.5,
      g: 2.6 + r() * 1.2,
      b: 0.45,
      alpha: 0.75,
      rot: r() * 6.28,
      spin: (r() - 0.5) * 2,
      drift: 0.3,
      gravity: 0,
      drag: 0,
      depth: 0,
    });
  }

  /** A blast: flash, fireball, sparks and a cloud of smoke. */
  explode(x: number, y: number, z: number, big: boolean): void {
    const r = this.r;
    const k = big ? 1 : 0.45;
    const base = { age: 0, rot: 0, depth: 0 };
    this.glow.add({ ...base, x, y, z, vx: 0, vy: 0, vz: 0, life: 0.22, size0: 3 * k, size1: 16 * k, c0: 1, c1: 0.2, r: 26, g: 18, b: 8, alpha: 1, spin: 0, drift: 0, gravity: 0, drag: 0 });
    for (let i = 0; i < Math.round(11 * k + 3); i++) {
      const a = r() * 6.28;
      const up = r();
      const sp = (3 + r() * 6) * k;
      this.glow.add({
        ...base,
        x,
        y,
        z,
        vx: Math.cos(a) * sp * (1 - up * 0.5),
        vy: sp * (0.3 + up),
        vz: Math.sin(a) * sp * (1 - up * 0.5),
        life: 0.45 + r() * 0.5,
        size0: 1.6 * k,
        size1: 5 * k,
        c0: 1,
        c1: 0.15,
        r: 11,
        g: 3.6 + r() * 2,
        b: 0.6,
        alpha: 0.9,
        rot: r() * 6.28,
        spin: (r() - 0.5) * 3,
        drift: 0.2,
        gravity: 0,
        drag: 2.2,
      });
    }
    for (let i = 0; i < Math.round(18 * k + 4); i++) {
      const a = r() * 6.28;
      const sp = (7 + r() * 13) * k;
      const up = 0.2 + r() * 0.9;
      this.glow.add({
        ...base,
        x,
        y,
        z,
        vx: Math.cos(a) * sp,
        vy: sp * up,
        vz: Math.sin(a) * sp,
        life: 0.7 + r() * 1.0,
        size0: 0.22,
        size1: 0.1,
        c0: 1,
        c1: 0.4,
        r: 10,
        g: 4.5,
        b: 0.9,
        alpha: 1,
        spin: 0,
        drift: 0,
        gravity: 9.8,
        drag: 0.4,
      });
    }
    for (let i = 0; i < Math.round(15 * k + 4); i++) {
      const a = r() * 6.28;
      const sp = (1.5 + r() * 4.5) * k;
      this.smoke.add({
        ...base,
        x: x + (r() - 0.5) * 1.5 * k,
        y: y + r() * 1.2 * k,
        z: z + (r() - 0.5) * 1.5 * k,
        vx: Math.cos(a) * sp,
        vy: (1.5 + r() * 4) * k,
        vz: Math.sin(a) * sp,
        life: 3 + r() * 4,
        size0: 2.2 * k,
        size1: (8 + r() * 5) * k,
        c0: 0.03,
        c1: 0.2,
        r: 1,
        g: 0.97,
        b: 0.94,
        alpha: 0.75,
        rot: r() * 6.28,
        spin: (r() - 0.5) * 0.6,
        drift: 1,
        gravity: 0,
        drag: 0.9,
      });
    }
  }

  private advance(dt: number): void {
    for (const e of this.emitters) {
      e.due -= dt;
      while (e.due <= 0) {
        e.due += e.every;
        this.puff(e);
      }
      if (e.src.fire) {
        e.fireDue -= dt;
        while (e.fireDue <= 0) {
          e.fireDue += 0.09;
          this.flame(e);
        }
      }
    }
    this.smoke.step(dt, this.wx, this.wz);
    this.glow.step(dt, this.wx, this.wz);
  }

  update(dt: number, wind: WindConfig, camera: THREE.Vector3): void {
    // Calm air still carries smoke a little.
    const speed = Math.max(0.7, wind.speed);
    this.wx = Math.cos(wind.heading) * speed;
    this.wz = Math.sin(wind.heading) * speed;
    this.advance(Math.min(dt, 0.1));
    this.smoke.upload(camera, true);
    this.glow.upload(camera, false);
  }
}
