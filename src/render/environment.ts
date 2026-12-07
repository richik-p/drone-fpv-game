/**
 * Sky, sun, image-based lighting, shadows and fog.
 *
 * The sky is three.js's physical Sky (Preetham scattering with a cloud layer).
 * It is baked once into a PMREM environment map so every PBR surface is lit
 * by the same sky the pilot sees.
 */

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

export interface SkyPreset {
  name: string;
  /** Sun elevation above the horizon (deg). */
  elevation: number;
  /** Sun azimuth (deg), 0 = toward -Z, clockwise seen from above. */
  azimuth: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
  cloudCoverage: number;
  cloudDensity: number;
  sunColor: number;
  sunIntensity: number;
  envIntensity: number;
  exposure: number;
  fogDensity: number;
  /** Fallback fog colour (linear) if the sky cannot be sampled. */
  fog: number;
}

export const SKY_PRESETS: Record<string, SkyPreset> = {
  afternoon: {
    name: 'Clear afternoon',
    elevation: 34,
    azimuth: 215,
    turbidity: 3.2,
    rayleigh: 1.1,
    mie: 0.004,
    mieG: 0.82,
    cloudCoverage: 0.36,
    cloudDensity: 0.42,
    sunColor: 0xfff1dc,
    sunIntensity: 5.6,
    envIntensity: 0.55,
    exposure: 0.4,
    fogDensity: 0.0002,
    fog: 0x9fb8d0,
  },
  golden: {
    name: 'Golden hour',
    elevation: 9,
    azimuth: 262,
    turbidity: 6.5,
    rayleigh: 2.4,
    mie: 0.006,
    mieG: 0.86,
    cloudCoverage: 0.42,
    cloudDensity: 0.5,
    sunColor: 0xffc890,
    sunIntensity: 4.4,
    envIntensity: 0.7,
    exposure: 0.46,
    fogDensity: 0.00032,
    fog: 0xc9a98a,
  },
  overcast: {
    name: 'Overcast',
    elevation: 48,
    azimuth: 180,
    turbidity: 12,
    rayleigh: 0.6,
    mie: 0.012,
    mieG: 0.7,
    cloudCoverage: 0.92,
    cloudDensity: 0.85,
    sunColor: 0xe8edf2,
    sunIntensity: 0.9,
    envIntensity: 1.25,
    exposure: 0.5,
    fogDensity: 0.0005,
    fog: 0xa9b3bc,
  },
};

export class Environment {
  readonly sky: Sky;
  readonly sun: THREE.DirectionalLight;
  readonly fill: THREE.HemisphereLight;
  readonly sunDir = new THREE.Vector3();
  preset: SkyPreset = SKY_PRESETS.afternoon!;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly pmrem: THREE.PMREMGenerator;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private shadowRange = 70;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.sky = new Sky();
    this.sky.scale.setScalar(20000);
    this.sky.frustumCulled = false;
    // The sun's disc is brighter than a half-float buffer can hold; unclamped it
    // overflows to a black dot and floods the view with bloom.
    this.sky.material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <tonemapping_fragment>',
        'gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(48.0));\n#include <tonemapping_fragment>',
      );
    };
    scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.035;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.fill = new THREE.HemisphereLight(0xbfd4ff, 0x4a4433, 0.12);
    scene.add(this.fill);

    scene.fog = new THREE.FogExp2(0x9fb8d0, 0.0004);
  }

  setShadowQuality(mapSize: number, range: number): void {
    this.shadowRange = range;
    const s = this.sun.shadow;
    s.mapSize.set(mapSize, mapSize);
    const cam = s.camera;
    cam.left = -range;
    cam.right = range;
    cam.top = range;
    cam.bottom = -range;
    cam.near = 1;
    cam.far = 700;
    cam.updateProjectionMatrix();
    s.map?.dispose();
    s.map = null;
    this.sun.castShadow = mapSize > 0;
  }

  apply(preset: SkyPreset): void {
    this.preset = preset;
    const u = this.sky.material.uniforms;
    const phi = THREE.MathUtils.degToRad(90 - preset.elevation);
    const theta = THREE.MathUtils.degToRad(180 - preset.azimuth);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
    u.turbidity!.value = preset.turbidity;
    u.rayleigh!.value = preset.rayleigh;
    u.mieCoefficient!.value = preset.mie;
    u.mieDirectionalG!.value = preset.mieG;
    u.sunPosition!.value.copy(this.sunDir);
    if (u.cloudCoverage) u.cloudCoverage.value = preset.cloudCoverage;
    if (u.cloudDensity) u.cloudDensity.value = preset.cloudDensity;
    if (u.cloudElevation) u.cloudElevation.value = 0.5;

    this.sun.color.setHex(preset.sunColor);
    this.sun.intensity = preset.sunIntensity;
    this.renderer.toneMappingExposure = preset.exposure;
    this.scene.environmentIntensity = preset.envIntensity;

    this.bakeEnvironment();
    const fog = this.scene.fog as THREE.FogExp2;
    fog.density = preset.fogDensity;
    fog.color.copy(this.sampleHorizon(preset));
  }

  /** Bake the sky into a prefiltered environment map for image-based lighting. */
  private bakeEnvironment(): void {
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(20000);
    const src = this.sky.material.uniforms;
    const dst = envSky.material.uniforms;
    for (const k of Object.keys(src)) {
      const s = src[k]!.value;
      if (dst[k]) dst[k]!.value = s && typeof s.clone === 'function' ? s.clone() : s;
    }
    // The sun disc itself is supplied by the directional light; leaving it in
    // the environment map would double-count it and cause specular fireflies.
    if (dst.showSunDisc) dst.showSunDisc.value = 0;
    envScene.add(envSky);
    const prev = this.envTarget;
    this.envTarget = this.pmrem.fromScene(envScene, 0, 1, 30000);
    this.scene.environment = this.envTarget.texture;
    prev?.dispose();
    envSky.geometry.dispose();
    envSky.material.dispose();
  }

  /**
   * Fog should fade distant terrain into the colour of the sky at the horizon.
   * Render the sky looking at the horizon in eight directions and average.
   */
  private sampleHorizon(preset: SkyPreset): THREE.Color {
    const fallback = new THREE.Color(preset.fog);
    try {
      const rt = new THREE.WebGLRenderTarget(8, 8, { type: THREE.FloatType, depthBuffer: false });
      const cam = new THREE.PerspectiveCamera(8, 1, 1, 60000);
      const sc = new THREE.Scene();
      const s = new Sky();
      s.scale.setScalar(20000);
      const src = this.sky.material.uniforms;
      for (const k of Object.keys(src)) {
        const v = src[k]!.value;
        if (s.material.uniforms[k]) s.material.uniforms[k]!.value = v && typeof v.clone === 'function' ? v.clone() : v;
      }
      if (s.material.uniforms.showSunDisc) s.material.uniforms.showSunDisc.value = 0;
      sc.add(s);
      const buf = new Float32Array(8 * 8 * 4);
      const sum = new THREE.Color(0, 0, 0);
      let n = 0;
      const prevTarget = this.renderer.getRenderTarget();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        cam.position.set(0, 2, 0);
        cam.lookAt(Math.sin(a) * 100, 2 + 4.5, Math.cos(a) * 100);
        this.renderer.setRenderTarget(rt);
        this.renderer.render(sc, cam);
        this.renderer.readRenderTargetPixels(rt, 0, 0, 8, 8, buf);
        for (let p = 0; p < 64; p++) {
          const r = buf[p * 4]!;
          const g = buf[p * 4 + 1]!;
          const b = buf[p * 4 + 2]!;
          if (Number.isFinite(r + g + b)) {
            sum.r += r;
            sum.g += g;
            sum.b += b;
            n++;
          }
        }
      }
      this.renderer.setRenderTarget(prevTarget);
      rt.dispose();
      s.geometry.dispose();
      s.material.dispose();
      if (n === 0) return fallback;
      sum.multiplyScalar(1 / n);
      // Directions near the sun are far brighter than the rest; clamp so the
      // haze does not glow.
      const peak = Math.max(sum.r, sum.g, sum.b);
      if (!(peak > 0)) return fallback;
      if (peak > 2.2) sum.multiplyScalar(2.2 / peak);
      return sum;
    } catch {
      return fallback;
    }
  }

  /** Keep the shadow frustum centred on the point of interest, snapped to texels. */
  follow(target: THREE.Vector3, time: number): void {
    const u = this.sky.material.uniforms;
    if (u.time) u.time.value = time;
    const s = this.sun.shadow;
    const texel = (this.shadowRange * 2) / Math.max(1, s.mapSize.x);
    // Light-space basis
    RIGHT.crossVectors(UP, this.sunDir).normalize();
    LUP.crossVectors(this.sunDir, RIGHT).normalize();
    const x = Math.round(target.dot(RIGHT) / texel) * texel;
    const y = Math.round(target.dot(LUP) / texel) * texel;
    const z = target.dot(this.sunDir);
    SNAP.set(0, 0, 0).addScaledVector(RIGHT, x).addScaledVector(LUP, y).addScaledVector(this.sunDir, z);
    this.sun.target.position.copy(SNAP);
    this.sun.position.copy(SNAP).addScaledVector(this.sunDir, 320);
    this.sun.target.updateMatrixWorld();
    this.sky.position.set(target.x, 0, target.z);
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3();
const LUP = new THREE.Vector3();
const SNAP = new THREE.Vector3();
