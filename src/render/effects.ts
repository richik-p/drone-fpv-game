/**
 * Smoke, fire, explosions, and what a crash throws up: dust, sparks, bits of
 * airframe, leaves, and water. Pools of camera-facing particles moved on the
 * CPU, plus a few flat rings for the surface of the lake.
 *
 * Smoke columns lean with the wind, so they are also something a pilot can
 * read the wind from.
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
  /** Width over height of the card (1 = square). Twigs are thin, leaves a little narrow. */
  aspect?: number;
  /** Turns per second about its long axis, shown by narrowing the card: a leaf tumbling. */
  flip?: number;
  /** Height it comes to rest on (ground or water). */
  floor?: number;
  /** Share of its fall speed it keeps when it lands. */
  bounce?: number;
  /** Stays fully there until just before the end, instead of thinning out all its life. */
  solid?: boolean;
}

/** What the effects need to know about the ground: where things come to rest. */
export interface EffectsGround {
  heightAt(x: number, z: number): number;
  waterLevel: number;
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

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, size, size);
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** A solid chip with a slightly ragged edge: broken carbon, plastic, bark. */
function chipTexture(): THREE.Texture {
  return canvasTexture(32, (g, s) => {
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(s * 0.08, s * 0.14);
    g.lineTo(s * 0.9, s * 0.06);
    g.lineTo(s * 0.96, s * 0.82);
    g.lineTo(s * 0.52, s * 0.95);
    g.lineTo(s * 0.05, s * 0.8);
    g.closePath();
    g.fill();
  });
}

/** A leaf: a pointed oval with a midrib. */
function leafTexture(): THREE.Texture {
  return canvasTexture(48, (g, s) => {
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(s * 0.5, s * 0.03);
    g.bezierCurveTo(s * 0.98, s * 0.3, s * 0.9, s * 0.78, s * 0.5, s * 0.97);
    g.bezierCurveTo(s * 0.1, s * 0.78, s * 0.02, s * 0.3, s * 0.5, s * 0.03);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.globalCompositeOperation = 'destination-out';
    g.lineWidth = s * 0.03;
    g.beginPath();
    g.moveTo(s * 0.5, s * 0.1);
    g.lineTo(s * 0.5, s * 0.92);
    g.stroke();
  });
}

/** A soft round drop. */
function dropTexture(): THREE.Texture {
  return canvasTexture(32, (g, s) => {
    const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.85)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);
  });
}

const VERT = /* glsl */ `
  attribute vec3 aCentre;
  attribute float aSize;
  attribute vec4 aColor;
  attribute float aRot;
  attribute float aAspect;
  varying vec2 vUv;
  varying vec4 vColor;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vColor = aColor;
    vec4 mvPosition = viewMatrix * vec4(aCentre, 1.0);
    float c = cos(aRot);
    float s = sin(aRot);
    vec2 q = vec2(position.x * aAspect, position.y);
    vec2 corner = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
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
  private readonly aspect: Float32Array;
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
    this.aspect = new Float32Array(capacity).fill(1);
    const dyn = (arr: Float32Array, n: number): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(arr, n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    geo.setAttribute('aCentre', dyn(this.centre, 3));
    geo.setAttribute('aSize', dyn(this.size, 1));
    geo.setAttribute('aColor', dyn(this.color, 4));
    geo.setAttribute('aRot', dyn(this.rot, 1));
    geo.setAttribute('aAspect', dyn(this.aspect, 1));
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
      if (p.floor !== undefined && p.y <= p.floor && p.vy <= 0) {
        p.y = p.floor;
        if ((p.bounce ?? 0) > 0 && p.vy < -1.2) {
          p.vy = -p.vy * p.bounce!;
          p.vx *= 0.6;
          p.vz *= 0.6;
          p.spin *= 0.5;
        } else {
          // Come to rest and lie there.
          p.vx = p.vy = p.vz = 0;
          p.spin = 0;
          p.gravity = 0;
          p.drift = 0;
          p.flip = 0;
        }
      }
      list[n++] = p;
    }
    list.length = n;
  }

  upload(camera: THREE.Vector3, sort: boolean): void {
    const list = this.particles;
    this.mesh.visible = list.length > 0;
    if (list.length === 0) {
      this.geo.instanceCount = 0;
      return;
    }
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
      // In quickly, out slowly; solid things stay until just before the end.
      this.color[i * 4 + 3] = p.solid ? p.alpha * Math.min(1, (1 - t) * 6) : p.alpha * Math.min(1, t * 12) * (1 - t) * (1 - t * t);
      this.rot[i] = p.rot;
      const a = p.aspect ?? 1;
      this.aspect[i] = p.flip ? a * (0.25 + 0.75 * Math.abs(Math.sin(p.age * p.flip * 6.283 + p.rot))) : a;
    }
    for (const name of ['aCentre', 'aSize', 'aColor', 'aRot', 'aAspect']) (this.geo.getAttribute(name) as THREE.InstancedBufferAttribute).needsUpdate = true;
    this.geo.instanceCount = list.length;
  }
}

// ------------------------------------------------------------------ rings on the water

const RING_VERT = /* glsl */ `
  varying vec2 vUv;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const RING_FRAG = /* glsl */ `
  uniform float uAlpha;
  uniform float uWidth;
  uniform vec3 uLight;
  varying vec2 vUv;
  #include <fog_pars_fragment>
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    // A bright crest with a soft trough behind it, broken up around the circle.
    float crest = smoothstep(1.0 - uWidth, 1.0 - uWidth * 0.5, r) * (1.0 - smoothstep(1.0 - uWidth * 0.4, 1.0, r));
    float a = atan(vUv.y - 0.5, vUv.x - 0.5);
    // Uneven around the circle, as a real ring of ripples is, without turning it into a pattern.
    float ragged = 0.75 + 0.25 * sin(a * 5.0 + 1.3) * sin(a * 11.0);
    float alpha = crest * ragged * uAlpha;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(vec3(0.82, 0.88, 0.9) * uLight, alpha);
    #include <fog_fragment>
  }
`;

interface Ring {
  mesh: THREE.Mesh;
  uniforms: { uAlpha: { value: number }; uWidth: { value: number }; uLight: { value: THREE.Vector3 } } & Record<string, THREE.IUniform>;
  age: number;
  life: number;
  delay: number;
  r0: number;
  r1: number;
  alpha: number;
}

/** Circles spreading on the surface of the lake: a splash, and the bubbles after it. */
class SurfaceRings {
  readonly group = new THREE.Group();
  private readonly rings: Ring[] = [];
  private next = 0;

  constructor(count: number, light: THREE.Vector3) {
    const geo = new THREE.PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const uniforms = {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uAlpha: { value: 0 },
        uWidth: { value: 0.3 },
        uLight: { value: light },
      };
      const mat = new THREE.ShaderMaterial({ vertexShader: RING_VERT, fragmentShader: RING_FRAG, uniforms, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.rings.push({ mesh, uniforms, age: 0, life: 0, delay: 0, r0: 0, r1: 1, alpha: 0 });
    }
  }

  add(x: number, y: number, z: number, r0: number, r1: number, life: number, alpha: number, delay = 0): void {
    const ring = this.rings[this.next]!;
    this.next = (this.next + 1) % this.rings.length;
    ring.mesh.position.set(x, y, z);
    ring.age = 0;
    ring.life = life;
    ring.delay = delay;
    ring.r0 = r0;
    ring.r1 = r1;
    ring.alpha = alpha;
    ring.mesh.visible = false;
  }

  step(dt: number): void {
    for (const ring of this.rings) {
      if (ring.life <= 0) continue;
      if (ring.delay > 0) {
        ring.delay -= dt;
        continue;
      }
      ring.age += dt;
      const t = ring.age / ring.life;
      if (t >= 1) {
        ring.life = 0;
        ring.mesh.visible = false;
        continue;
      }
      // Fast at first, slowing as it spreads.
      const r = ring.r0 + (ring.r1 - ring.r0) * (1 - (1 - t) * (1 - t));
      ring.mesh.scale.set(r, 1, r);
      ring.mesh.visible = true;
      ring.uniforms.uAlpha.value = ring.alpha * Math.min(1, t * 10) * (1 - t) * (1 - t);
      // The crest stays about as wide in metres while the circle grows.
      ring.uniforms.uWidth.value = Math.max(0.03, Math.min(0.45, 0.1 / Math.max(0.15, r)));
    }
  }
}

// ------------------------------------------------------------------ effects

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

/** Bubbles coming up where something went under. */
interface Bubbling {
  x: number;
  y: number;
  z: number;
  left: number;
  due: number;
  size: number;
}

export class Effects {
  readonly group = new THREE.Group();
  private readonly smoke: Layer;
  private readonly glow: Layer;
  /** Dust and water: soft puffs that are born and gone in a second or two. */
  private readonly spray: Layer;
  /** Bits of airframe, twigs, drops. */
  private readonly bits: Layer;
  private readonly foliage: Layer;
  private readonly drops: Layer;
  private readonly rings: SurfaceRings;
  private readonly emitters: Emitter[] = [];
  private readonly bubbling: Bubbling[] = [];
  private readonly r = rng(909);
  private readonly ground: EffectsGround;
  private readonly light = new THREE.Vector3(1, 1, 1);
  private wx = 0.5;
  private wz = 0.3;
  private wreck: { x: number; y: number; z: number; on: boolean; due: number } = { x: 0, y: 0, z: 0, on: false, due: 0 };

  constructor(sources: SmokeSource[], ground: EffectsGround = { heightAt: () => -1e9, waterLevel: -1e9 }) {
    this.ground = ground;
    const map = puffTexture();
    this.smoke = new Layer(520, false, map);
    this.glow = new Layer(260, true, map);
    this.spray = new Layer(260, false, map);
    this.bits = new Layer(180, false, chipTexture());
    this.foliage = new Layer(260, false, leafTexture());
    this.drops = new Layer(220, false, dropTexture());
    this.rings = new SurfaceRings(14, this.light);
    for (const l of [this.spray, this.bits, this.foliage, this.drops]) l.uniforms.uLight.value = this.light;
    this.smoke.uniforms.uLight.value = this.light;
    this.group.add(this.rings.group, this.smoke.mesh, this.spray.mesh, this.bits.mesh, this.foliage.mesh, this.drops.mesh, this.glow.mesh);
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

  /** Brightness of sun and sky on smoke, dust, leaves and spray (linear RGB). */
  setLight(r: number, g: number, b: number): void {
    this.light.set(r, g, b);
  }

  /** Where loose things come to rest: the ground, or the water if that is higher. */
  private floorAt(x: number, z: number): number {
    return Math.max(this.ground.heightAt(x, z), this.ground.waterLevel);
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

  // ------------------------------------------------------------------ crashes

  /**
   * Dust kicked up from soil. `(nx, ny, nz)` points away from the ground;
   * `strength` 0..1 is how hard the hit was.
   */
  dust(x: number, y: number, z: number, nx: number, ny: number, nz: number, strength: number): void {
    const r = this.r;
    const n = Math.round(3 + 9 * strength);
    for (let i = 0; i < n; i++) {
      const a = r() * 6.28;
      const out = 0.4 + r() * (0.8 + 2.2 * strength);
      const size = 0.12 + r() * 0.16 + strength * 0.14;
      this.spray.add({
        x: x + (r() - 0.5) * 0.15,
        y: y + 0.03,
        z: z + (r() - 0.5) * 0.15,
        vx: Math.cos(a) * out + nx * 0.6,
        vy: 0.25 + r() * (0.5 + strength) + ny * 0.3,
        vz: Math.sin(a) * out + nz * 0.6,
        age: 0,
        life: 0.9 + r() * 1.3 + strength * 0.8,
        size0: size,
        size1: size * (3.2 + r() * 2.5),
        c0: 0.34,
        c1: 0.5,
        r: 1,
        g: 0.86,
        b: 0.66,
        alpha: 0.42 + 0.2 * strength,
        rot: r() * 6.28,
        spin: (r() - 0.5) * 0.8,
        drift: 0.8,
        gravity: 0,
        drag: 2.4,
        depth: 0,
      });
    }
  }

  /** Sparks off something hard: concrete, steel, a vehicle. */
  sparks(x: number, y: number, z: number, nx: number, ny: number, nz: number, strength: number): void {
    const r = this.r;
    const n = Math.round(3 + 14 * strength);
    for (let i = 0; i < n; i++) {
      const sp = 1.5 + r() * (3 + 6 * strength);
      // A cone about the surface normal.
      const ax = nx + (r() - 0.5) * 1.5;
      const ay = ny + (r() - 0.5) * 1.5 + 0.2;
      const az = nz + (r() - 0.5) * 1.5;
      const l = Math.hypot(ax, ay, az) || 1;
      this.glow.add({
        x,
        y,
        z,
        vx: (ax / l) * sp,
        vy: (ay / l) * sp,
        vz: (az / l) * sp,
        age: 0,
        life: 0.18 + r() * 0.35,
        size0: 0.035 + r() * 0.03,
        size1: 0.012,
        c0: 1,
        c1: 0.3,
        r: 9,
        g: 5 + r() * 2,
        b: 1.4,
        alpha: 1,
        rot: 0,
        spin: 0,
        drift: 0,
        gravity: 9.8,
        drag: 0.6,
        depth: 0,
      });
    }
    // A wisp of pulverised surface.
    for (let i = 0; i < Math.round(1 + 3 * strength); i++) {
      this.spray.add({
        x,
        y,
        z,
        vx: nx * (0.4 + r()) + (r() - 0.5) * 0.6,
        vy: ny * (0.4 + r()) + 0.3,
        vz: nz * (0.4 + r()) + (r() - 0.5) * 0.6,
        age: 0,
        life: 0.6 + r() * 0.7,
        size0: 0.08,
        size1: 0.45 + r() * 0.3,
        c0: 0.5,
        c1: 0.62,
        r: 1,
        g: 0.98,
        b: 0.95,
        alpha: 0.3,
        rot: r() * 6.28,
        spin: (r() - 0.5),
        drift: 0.8,
        gravity: 0,
        drag: 2,
        depth: 0,
      });
    }
  }

  /**
   * Bits of prop and frame thrown from a crash. `(vx, vy, vz)` is how the
   * airframe was moving; the pieces carry on roughly that way, scattered.
   */
  debris(x: number, y: number, z: number, vx: number, vy: number, vz: number, strength: number): void {
    const r = this.r;
    const n = Math.round(6 + 14 * strength);
    const floor = this.floorAt(x, z) + 0.012;
    for (let i = 0; i < n; i++) {
      const a = r() * 6.28;
      const sp = 0.8 + r() * (2 + 4.5 * strength);
      // Mostly prop plastic in the airframe's colour, some black carbon, a little bright metal.
      const pick = r();
      const col = pick < 0.5 ? [0.06, 0.52, 0.95] : pick < 0.88 ? [0.035, 0.035, 0.04] : [0.55, 0.57, 0.6];
      const long = pick < 0.5;
      this.bits.add({
        x: x + (r() - 0.5) * 0.12,
        y: Math.max(floor + 0.02, y + (r() - 0.5) * 0.08),
        z: z + (r() - 0.5) * 0.12,
        vx: vx * (0.15 + r() * 0.4) + Math.cos(a) * sp,
        vy: Math.abs(vy) * 0.2 + 1 + r() * (2 + 3 * strength),
        vz: vz * (0.15 + r() * 0.4) + Math.sin(a) * sp,
        age: 0,
        life: 7 + r() * 6,
        size0: long ? 0.03 + r() * 0.028 : 0.015 + r() * 0.022,
        size1: long ? 0.03 + r() * 0.028 : 0.015 + r() * 0.022,
        c0: 1,
        c1: 1,
        r: col[0]!,
        g: col[1]!,
        b: col[2]!,
        alpha: 1,
        rot: r() * 6.28,
        spin: (r() - 0.5) * 30,
        drift: 0,
        gravity: 9.8,
        drag: 0.5,
        depth: 0,
        aspect: long ? 0.32 + r() * 0.2 : 0.7 + r() * 0.3,
        flip: 2 + r() * 5,
        floor,
        bounce: 0.3,
        solid: true,
      });
    }
  }

  /**
   * Leaves knocked out of a tree, and twigs if something broke.
   * @param count roughly how many leaves
   * @param conifer needles in dark tufts instead of broad leaves
   * @param twigs how many broken twigs come with them
   * @param spread how far from the point they start (m); by default a tight burst
   */
  leaves(x: number, y: number, z: number, vx: number, vy: number, vz: number, count: number, conifer: boolean, twigs: number, spread = 0.25 + Math.min(0.5, count * 0.02)): void {
    const r = this.r;
    for (let i = 0; i < count; i++) {
      const px = x + (r() - 0.5) * spread * 2;
      const pz = z + (r() - 0.5) * spread * 2;
      const tone = 0.7 + r() * 0.6;
      // A few yellowed ones among the green.
      const dry = !conifer && r() < 0.16;
      const size = conifer ? 0.03 + r() * 0.03 : 0.035 + r() * 0.045;
      this.foliage.add({
        x: px,
        y: y + (r() - 0.5) * spread * 2,
        z: pz,
        vx: vx * (0.25 + r() * 0.35) + (r() - 0.5) * 3.2,
        vy: vy * 0.2 + 0.4 + r() * 2.2,
        vz: vz * (0.25 + r() * 0.35) + (r() - 0.5) * 3.2,
        age: 0,
        life: 3 + r() * 4,
        size0: size,
        size1: size,
        c0: 1,
        c1: 0.9,
        r: (conifer ? 0.03 : dry ? 0.3 : 0.085) * tone,
        g: (conifer ? 0.075 : dry ? 0.24 : 0.2) * tone,
        b: (conifer ? 0.03 : dry ? 0.03 : 0.035) * tone,
        alpha: 1,
        rot: r() * 6.28,
        spin: (r() - 0.5) * 9,
        drift: 0.9,
        gravity: conifer ? 2.6 : 1.5,
        drag: 2.2,
        depth: 0,
        aspect: conifer ? 0.3 : 0.62,
        flip: 0.6 + r() * 1.6,
        floor: this.floorAt(px, pz) + 0.02,
        bounce: 0,
        solid: true,
      });
    }
    for (let i = 0; i < twigs; i++) {
      const px = x + (r() - 0.5) * 0.4;
      const pz = z + (r() - 0.5) * 0.4;
      const tone = 0.7 + r() * 0.5;
      const size = 0.12 + r() * 0.22;
      this.bits.add({
        x: px,
        y: y + (r() - 0.5) * 0.4,
        z: pz,
        vx: vx * (0.3 + r() * 0.3) + (r() - 0.5) * 3.5,
        vy: vy * 0.2 + r() * 2.5,
        vz: vz * (0.3 + r() * 0.3) + (r() - 0.5) * 3.5,
        age: 0,
        life: 8 + r() * 6,
        size0: size,
        size1: size,
        c0: 1,
        c1: 1,
        r: 0.16 * tone,
        g: 0.11 * tone,
        b: 0.065 * tone,
        alpha: 1,
        rot: r() * 6.28,
        spin: (r() - 0.5) * 14,
        drift: 0.1,
        gravity: 9.8,
        drag: 0.7,
        depth: 0,
        aspect: 0.1 + r() * 0.07,
        floor: this.floorAt(px, pz) + 0.015,
        bounce: 0.25,
        solid: true,
      });
    }
  }

  /**
   * Something has gone into the water at (x, z) on the surface at height y.
   * A column and a crown of drops sized by `speed`, rings spreading from the
   * spot and, if it stayed in (`sunk`), bubbles for a few seconds afterwards.
   */
  splash(x: number, y: number, z: number, speed: number, sunk: boolean): void {
    const r = this.r;
    const k = Math.max(0.25, Math.min(1.6, speed / 8));
    // The column: white water thrown straight up.
    for (let i = 0; i < Math.round(5 + 10 * k); i++) {
      const a = r() * 6.28;
      const out = r() * 0.5 * k;
      const size = 0.1 + r() * 0.14 * k;
      this.spray.add({
        x: x + Math.cos(a) * out * 0.3,
        y: y + 0.02,
        z: z + Math.sin(a) * out * 0.3,
        vx: Math.cos(a) * out * 1.4,
        vy: (1.6 + r() * 3.6) * k,
        vz: Math.sin(a) * out * 1.4,
        age: 0,
        life: 0.55 + r() * 0.55 * k,
        size0: size,
        size1: size * (2.6 + r() * 1.6),
        c0: 0.78,
        c1: 0.9,
        r: 0.95,
        g: 1,
        b: 1,
        alpha: 0.6,
        rot: r() * 6.28,
        spin: (r() - 0.5) * 1.5,
        drift: 0.15,
        gravity: 7,
        drag: 0.9,
        depth: 0,
      });
    }
    // The crown: drops thrown outward in a ring.
    for (let i = 0; i < Math.round(18 + 44 * k); i++) {
      const a = r() * 6.28;
      const out = (1.1 + r() * 2.6) * k;
      const size = 0.007 + r() * 0.016;
      this.drops.add({
        x: x + Math.cos(a) * 0.12,
        y: y + 0.03,
        z: z + Math.sin(a) * 0.12,
        vx: Math.cos(a) * out,
        vy: (1.4 + r() * 4.2) * k,
        vz: Math.sin(a) * out,
        age: 0,
        life: 0.5 + r() * 0.8,
        size0: size,
        size1: size * 0.7,
        c0: 0.85,
        c1: 0.85,
        r: 0.9,
        g: 0.97,
        b: 1,
        alpha: 0.85,
        rot: 0,
        spin: 0,
        drift: 0,
        gravity: 9.8,
        drag: 0.25,
        depth: 0,
        floor: y,
        bounce: 0,
      });
    }
    // Rings on the surface, one after another.
    const reach = 1.2 + 3.2 * k;
    this.rings.add(x, y + 0.012, z, 0.18, reach, 2.2 + k, 0.7, 0);
    this.rings.add(x, y + 0.014, z, 0.14, reach * 0.72, 2.2 + k, 0.55, 0.28);
    this.rings.add(x, y + 0.016, z, 0.1, reach * 0.5, 2.2 + k, 0.45, 0.6);
    if (sunk) this.bubbling.push({ x, y, z, left: 5.5, due: 0.5, size: 0.5 + 0.5 * k });
  }

  /** A bubble breaking the surface where the wreck went down. */
  private bubble(b: Bubbling): void {
    const r = this.r;
    const x = b.x + (r() - 0.5) * 0.45 * b.size;
    const z = b.z + (r() - 0.5) * 0.45 * b.size;
    const size = (0.07 + r() * 0.12) * b.size;
    this.rings.add(x, b.y + 0.012, z, size * 0.5, size * (3.5 + r() * 2), 0.9 + r() * 0.6, 0.5);
    this.drops.add({
      x,
      y: b.y + 0.01,
      z,
      vx: 0,
      vy: 0.25,
      vz: 0,
      age: 0,
      life: 0.22 + r() * 0.15,
      size0: size * 0.9,
      size1: size * 1.5,
      c0: 0.8,
      c1: 0.9,
      r: 0.9,
      g: 0.97,
      b: 1,
      alpha: 0.55,
      rot: 0,
      spin: 0,
      drift: 0,
      gravity: 0,
      drag: 0,
      depth: 0,
    });
  }

  /** A wreck on the ground gives off a thin smoke while `smoking` is true. */
  setWreck(x: number, y: number, z: number, smoking: boolean): void {
    const w = this.wreck;
    w.x = x;
    w.y = y;
    w.z = z;
    if (smoking && !w.on) w.due = 0;
    w.on = smoking;
  }

  private wisp(): void {
    const r = this.r;
    const w = this.wreck;
    const size = 0.07 + r() * 0.06;
    this.spray.add({
      x: w.x + (r() - 0.5) * 0.06,
      y: w.y + 0.04,
      z: w.z + (r() - 0.5) * 0.06,
      vx: (r() - 0.5) * 0.15,
      vy: 0.5 + r() * 0.5,
      vz: (r() - 0.5) * 0.15,
      age: 0,
      life: 1.6 + r() * 1.4,
      size0: size,
      size1: size * (5 + r() * 4),
      c0: 0.1,
      c1: 0.3,
      r: 1,
      g: 0.98,
      b: 0.96,
      alpha: 0.34,
      rot: r() * 6.28,
      spin: (r() - 0.5) * 0.8,
      drift: 1,
      gravity: 0,
      drag: 0.4,
      depth: 0,
    });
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
    if (this.wreck.on) {
      this.wreck.due -= dt;
      while (this.wreck.due <= 0) {
        this.wreck.due += 0.11;
        this.wisp();
      }
    }
    for (let i = this.bubbling.length - 1; i >= 0; i--) {
      const b = this.bubbling[i]!;
      b.left -= dt;
      b.due -= dt;
      if (b.left <= 0) {
        this.bubbling.splice(i, 1);
        continue;
      }
      while (b.due <= 0) {
        // Plenty at first, then fewer.
        b.due += 0.08 + this.r() * 0.2 + (5.5 - b.left) * 0.09;
        this.bubble(b);
      }
    }
    this.smoke.step(dt, this.wx, this.wz);
    this.glow.step(dt, this.wx, this.wz);
    this.spray.step(dt, this.wx, this.wz);
    this.bits.step(dt, this.wx, this.wz);
    this.foliage.step(dt, this.wx, this.wz);
    this.drops.step(dt, this.wx, this.wz);
    this.rings.step(dt);
  }

  update(dt: number, wind: WindConfig, camera: THREE.Vector3): void {
    // Calm air still carries smoke a little.
    const speed = Math.max(0.7, wind.speed);
    this.wx = Math.cos(wind.heading) * speed;
    this.wz = Math.sin(wind.heading) * speed;
    this.advance(Math.min(dt, 0.1));
    this.smoke.upload(camera, true);
    this.glow.upload(camera, false);
    this.spray.upload(camera, true);
    this.bits.upload(camera, false);
    this.foliage.upload(camera, false);
    this.drops.upload(camera, false);
  }
}
