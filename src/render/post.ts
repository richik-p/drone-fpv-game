/**
 * Post-processing: bloom, the FPV lens and the output transform.
 *
 * An FPV camera has a very wide lens. Rendering 130 degrees with a normal
 * (rectilinear) projection stretches the edges until speed and distance are
 * unreadable, so the scene is rendered rectilinear and then remapped to a
 * fisheye-like projection, the way a real lens would form the image.
 *
 * Projection family: image radius = f * tan(k * angle) / k.
 *   k = 1    ordinary rectilinear
 *   k = 0.5  stereographic (close to action-camera lenses)
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export interface LensModel {
  /** Projection shape, 1 = rectilinear .. 0.5 = stereographic. */
  k: number;
  /** Output focal length, in units of half the image height. */
  fOut: number;
  /** Focal length of the rectilinear render, same units. */
  fRender: number;
  /** Vertical field of view the scene camera must render (deg). */
  renderVFov: number;
  aspect: number;
  /** How much the centre of the render is magnified on screen (>1 means it is upsampled). */
  centreMagnification: number;
}

const MAX_RENDER_ANGLE = (78 * Math.PI) / 180;

/**
 * @param fovH horizontal field of view of the final image (deg)
 * @param fisheye 0 = rectilinear, 1 = stereographic
 */
export function lensModel(fovH: number, fisheye: number, aspect: number): LensModel {
  const k = 1 - 0.5 * Math.min(1, Math.max(0, fisheye));
  const half = (Math.min(175, Math.max(40, fovH)) * Math.PI) / 360;
  const g = Math.tan(k * half) / k;
  const fOut = aspect / g;
  const corner = Math.hypot(aspect, 1);
  const thetaCorner = Math.min(MAX_RENDER_ANGLE, Math.atan((k * corner) / fOut) / k);
  // Cover the corner if the lens can; otherwise cover the horizontal edge and let the corners go dark.
  const thetaEdge = Math.min(MAX_RENDER_ANGLE, half);
  const tanHalf = Math.max(Math.tan(thetaCorner) / corner, Math.tan(thetaEdge) / aspect / 1.0001, 0.2);
  const renderVFov = Math.min(150, (2 * Math.atan(tanHalf) * 180) / Math.PI);
  const fRender = 1 / Math.tan((renderVFov * Math.PI) / 360);
  return { k, fOut, fRender, renderVFov, aspect, centreMagnification: fOut / fRender };
}

/**
 * Where a direction in camera space lands on screen, in normalised device
 * coordinates (-1..1). Returns false when it is behind the camera.
 * Inverse of the lens shader, so HUD markers sit exactly on their targets.
 */
export function projectThroughLens(lens: LensModel, x: number, y: number, z: number, out: { x: number; y: number }): boolean {
  // Camera looks down -Z.
  const fwd = -z;
  const lateral = Math.hypot(x, y);
  const theta = Math.atan2(lateral, fwd);
  const limit = Math.min(Math.PI * 0.97, (Math.PI / 2 / lens.k) * 0.98);
  const visible = theta < limit;
  const rho = (lens.fOut * Math.tan(lens.k * Math.min(theta, limit))) / lens.k;
  if (lateral < 1e-9) {
    out.x = 0;
    out.y = 0;
    return fwd > 0;
  }
  out.x = ((x / lateral) * rho) / lens.aspect;
  out.y = (y / lateral) * rho;
  return visible;
}

const LensShader = {
  name: 'FpvLensShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uAspect: { value: 16 / 9 },
    uK: { value: 1 },
    uFout: { value: 1 },
    uFrender: { value: 1 },
    uCA: { value: 0 },
    uVignette: { value: 0 },
    uGrain: { value: 0 },
    uNoise: { value: 0 },
    uTime: { value: 0 },
    uFade: { value: 1 },
    uMurk: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uAspect;
    uniform float uK;
    uniform float uFout;
    uniform float uFrender;
    uniform float uCA;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uNoise;
    uniform float uTime;
    uniform float uFade;
    uniform float uMurk;
    varying vec2 vUv;

    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    float lensAngle(float rho) {
      return atan(uK * rho / uFout) / uK;
    }

    vec2 lensUv(vec2 p, float scale) {
      float rho = length(p);
      if (rho < 1e-5) return vec2(0.5);
      float theta = lensAngle(rho);
      float rr = tan(min(theta, 1.45)) * uFrender * scale;
      vec2 q = p / rho * rr;
      return vec2(q.x / uAspect, q.y) * 0.5 + 0.5;
    }

    float inside(vec2 uv) {
      vec2 e = smoothstep(vec2(0.0), vec2(0.004), uv) * smoothstep(vec2(0.0), vec2(0.004), 1.0 - uv);
      return e.x * e.y;
    }

    void main() {
      vec2 uv = vUv;
      float n = uNoise;
      if (uMurk > 0.001) {
        // Under water the picture swims.
        uv.x += sin(uv.y * 31.0 + uTime * 2.3) * 0.007 * uMurk;
        uv.y += sin(uv.x * 23.0 - uTime * 1.9) * 0.005 * uMurk;
      }
      if (n > 0.001) {
        // Analog video break-up: line jitter, then whole bands tearing sideways.
        float frame = floor(uTime * 60.0);
        float row = floor(uv.y * 270.0);
        float jitter = hash(vec2(row, frame)) - 0.5;
        float band = floor(uv.y * 18.0 + hash(vec2(frame, 3.0)) * 18.0);
        float tear = step(1.0 - n * 0.55, hash(vec2(band, floor(uTime * 24.0))));
        uv.x += jitter * 0.010 * n * n + tear * (hash(vec2(band, frame)) - 0.5) * 0.09 * n;
        // Lost vertical hold at very poor signal.
        uv.y = fract(uv.y + step(0.82, n) * fract(uTime * 0.9) * 0.6);
      }
      vec2 p = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
      vec2 uvG = lensUv(p, 1.0);
      vec3 col;
      if (uCA > 0.0001) {
        col.r = texture2D(tDiffuse, lensUv(p, 1.0 + uCA)).r;
        col.g = texture2D(tDiffuse, uvG).g;
        col.b = texture2D(tDiffuse, lensUv(p, 1.0 - uCA)).b;
      } else {
        col = texture2D(tDiffuse, uvG).rgb;
      }
      float rho = length(p);
      float theta = lensAngle(rho);
      col *= inside(uvG) * step(theta, 1.44);

      // Natural light fall-off toward the edge of a wide lens.
      float fall = pow(max(cos(min(theta, 1.5)), 0.0), 1.4);
      col *= mix(1.0, fall, uVignette);

      if (uMurk > 0.001) {
        // Lake water: green-brown, darker with every hand's width, nothing sharp in it.
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        vec3 water = vec3(0.016, 0.070, 0.058) + vec3(0.05, 0.19, 0.15) * l;
        float motes = hash(floor(uv * vec2(190.0, 107.0)) + floor(uTime * 7.0)) * 0.03;
        col = mix(col, water + motes, uMurk * 0.9);
        col *= 1.0 - 0.55 * uMurk * smoothstep(0.2, 1.3, rho);
      }

      // Sensor grain, stronger in the shadows.
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float g = hash(uv * vec2(1711.0, 963.0) + fract(uTime * 3.7) * 217.0) - 0.5;
      col += g * uGrain * (0.035 + 0.25 * sqrt(max(lum, 0.0)));

      if (n > 0.001) {
        float snow = hash(uv * vec2(520.0, 292.0) + fract(uTime * 9.1) * 431.0);
        col = mix(col, vec3(lum), n * 0.65);
        col = mix(col, vec3(snow * snow) * 1.6, clamp(n * n * 0.85, 0.0, 0.92));
        float bar = smoothstep(0.0, 0.07, abs(fract(uv.y - uTime * 0.31) - 0.5));
        col *= mix(1.0, 0.7 + 0.3 * bar, n);
      }
      gl_FragColor = vec4(max(col, 0.0) * uFade, 1.0);
    }
  `,
};

export interface PostOptions {
  bloom: boolean;
  /** MSAA samples for the scene render (0 = off). */
  samples: number;
}

export class PostChain {
  readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly bloom: UnrealBloomPass;
  private readonly lens: ShaderPass;
  private readonly renderer: THREE.WebGLRenderer;
  private target: THREE.WebGLRenderTarget;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, opts: PostOptions) {
    this.renderer = renderer;
    this.target = this.makeTarget(opts.samples);
    this.composer = new EffectComposer(renderer, this.target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.085, 0.5, 3.2);
    this.bloom.enabled = opts.bloom;
    this.composer.addPass(this.bloom);
    this.lens = new ShaderPass(LensShader);
    this.composer.addPass(this.lens);
    this.composer.addPass(new OutputPass());
  }

  private makeTarget(samples: number): THREE.WebGLRenderTarget {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), {
      type: THREE.HalfFloatType,
      samples,
      depthBuffer: true,
    });
  }

  setOptions(opts: PostOptions): void {
    this.bloom.enabled = opts.bloom;
    if (this.target.samples !== opts.samples) {
      const size = new THREE.Vector2(this.target.width, this.target.height);
      this.target.dispose();
      this.target = this.makeTarget(opts.samples);
      this.composer.reset(this.target);
      this.composer.setSize(size.x, size.y);
    }
  }

  setCamera(camera: THREE.Camera): void {
    this.renderPass.camera = camera;
  }

  /** @param scale internal resolution multiplier (supersampling for the lens remap). */
  setSize(width: number, height: number, pixelRatio: number, scale = 1): void {
    this.composer.setPixelRatio(pixelRatio * scale);
    this.composer.setSize(width, height);
  }

  setLens(lens: LensModel, o: { chromatic: number; vignette: number; grain: number; noise: number; fade: number; time: number; murk?: number }): void {
    const u = this.lens.uniforms;
    u.uAspect!.value = lens.aspect;
    u.uK!.value = lens.k;
    u.uFout!.value = lens.fOut;
    u.uFrender!.value = lens.fRender;
    u.uCA!.value = o.chromatic;
    u.uVignette!.value = o.vignette;
    u.uGrain!.value = o.grain;
    u.uNoise!.value = o.noise;
    u.uFade!.value = o.fade;
    u.uTime!.value = o.time;
    u.uMurk!.value = o.murk ?? 0;
  }

  render(dt: number): void {
    this.composer.render(dt);
  }
}
