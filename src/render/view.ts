/**
 * Owns the three.js scene and draws one frame from simulation state.
 * Nothing here advances the simulation.
 */

import * as THREE from 'three';
import type { QuadParams } from '../sim/params';
import type { Scenery } from '../sim/map';
import type { WindConfig, World } from '../sim/world';
import type { MissionRuntime } from '../game/missionTypes';
import type { ResolvedLayout } from '../training/types';
import { CourseView, type CourseState } from './course';
import { Effects } from './effects';
import { Environment, SKY_PRESETS, type SkyPreset } from './environment';
import { Grass } from './grass';
import { OpsView } from './ops';
import { lensModel, PostChain, projectThroughLens, type LensModel } from './post';
import { Props } from './props';
import { QuadModel } from './quadModel';
import { Structures, Windsock } from './scenery';
import { Terrain } from './terrain';
import { Trees } from './vegetation';

export type ViewMode = 'fpv' | 'chase' | 'los';
export type QualityName = 'low' | 'medium' | 'high';

interface Quality {
  maxPixelRatio: number;
  /** Most pixels the canvas may have. Frame rate matters more than sharpness in a trainer. */
  maxPixels: number;
  shadowMap: number;
  shadowRange: number;
  bloom: boolean;
  samples: number;
  /** Extra internal resolution allowed for the lens remap. */
  supersample: number;
  treeLod: number;
  chromatic: number;
  /** Fraction of the grass blades drawn (0 = none). */
  grass: number;
}

const QUALITY: Record<QualityName, Quality> = {
  low: { maxPixelRatio: 1, maxPixels: 1.3e6, shadowMap: 1024, shadowRange: 45, bloom: false, samples: 0, supersample: 1, treeLod: 110, chromatic: 0, grass: 0 },
  medium: { maxPixelRatio: 1.5, maxPixels: 2.2e6, shadowMap: 2048, shadowRange: 70, bloom: true, samples: 2, supersample: 1.2, treeLod: 190, chromatic: 0.001, grass: 0.45 },
  high: { maxPixelRatio: 2, maxPixels: 3.8e6, shadowMap: 4096, shadowRange: 95, bloom: true, samples: 4, supersample: 1.4, treeLod: 300, chromatic: 0.0014, grass: 1 },
};

export interface CameraSettings {
  /** FPV camera uptilt (deg). */
  tilt: number;
  /** Horizontal field of view of the FPV image (deg). */
  fov: number;
  /** 0 = flat (rectilinear) image, 1 = strong fisheye. */
  fisheye: number;
}

export interface FrameState {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  propAngle: ArrayLike<number>;
  motorOmega: ArrayLike<number>;
  armed: boolean;
  /** Seconds since start, for animation. */
  time: number;
  dt: number;
  /** Video link degradation 0..1 (FPV only). */
  linkNoise: number;
  /** 1 = normal, 0 = black (fades between screens). */
  fade: number;
  course: CourseState | null;
  wind: WindConfig;
  ghost: { pos: THREE.Vector3; quat: THREE.Quaternion } | null;
  /** Camera shake 0..1 (a blast nearby). */
  shake: number;
}

const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const HIT = { depth: 0, nx: 0, ny: 0, nz: 0 };
const NO_COURSE: CourseState = { activeGate: -1, nextGate: -1, activeZone: -1, activePad: -1, inZone: false };

export class GameView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly env: Environment;
  mode: ViewMode = 'fpv';

  private readonly terrain: Terrain;
  private readonly trees: Trees;
  private readonly grass: Grass;
  private readonly windsock: Windsock;
  private readonly effects: Effects;
  private readonly course = new CourseView();
  private readonly ops = new OpsView();
  private readonly world: World;
  private quad: QuadModel;
  private ghost: QuadModel;
  private readonly camera = new THREE.PerspectiveCamera(90, 16 / 9, 0.04, 14000);
  private readonly post: PostChain;
  private lens: LensModel = lensModel(120, 0.6, 16 / 9);
  private settings: CameraSettings = { tilt: 25, fov: 120, fisheye: 0.6 };
  private quality: Quality = QUALITY.high;
  private width = 1280;
  private height = 720;
  private chaseYaw = 0;
  private chaseDist = 0.85;
  private chaseReady = false;
  private readonly lastPos = new THREE.Vector3();
  private readonly pilot = new THREE.Vector3(0, 1.7, 6);

  constructor(canvas: HTMLCanvasElement, world: World, scenery: Scenery, params: QuadParams, quality: QualityName) {
    this.world = world;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.env = new Environment(this.renderer, this.scene);
    // Keep the sky box inside the far plane.
    this.env.sky.scale.setScalar(15000);

    this.terrain = new Terrain(world, scenery.warzone);
    this.scene.add(this.terrain.group);
    this.trees = new Trees(scenery.trees, world.size);
    this.scene.add(this.trees.group);
    this.grass = new Grass(world, this.terrain.detail, this.terrain.marks, 130000);
    this.scene.add(this.grass.mesh);
    this.scene.add(new Structures(scenery).group);
    this.scene.add(new Props(scenery.warzone).mesh);
    this.effects = new Effects(scenery.warzone.smokes);
    this.scene.add(this.effects.group);
    this.windsock = new Windsock(scenery.windsock);
    this.scene.add(this.windsock.group);
    this.scene.add(this.course.group);
    this.scene.add(this.ops.group);

    this.quad = new QuadModel(params);
    this.scene.add(this.quad.group);
    this.ghost = new QuadModel(params, { ghost: true });
    this.ghost.group.visible = false;
    this.scene.add(this.ghost.group);

    this.scene.add(this.camera);
    this.post = new PostChain(this.renderer, this.scene, this.camera, { bloom: true, samples: 4 });
    this.setQuality(quality);
    this.applySky(SKY_PRESETS.afternoon!);
  }

  private applySky(preset: SkyPreset): void {
    this.env.apply(preset);
    // Smoke is lit by hand: roughly what a matt surface would get from this sun and sky.
    const c = new THREE.Color(preset.sunColor);
    const k = preset.sunIntensity / Math.PI;
    const sky = preset.envIntensity * 0.9;
    this.effects.setLight(c.r * k + sky, c.g * k + sky, c.b * k + sky * 1.05);
  }

  /** Flash, fire and smoke at a point. `burn` leaves a fire there until the mission ends. */
  explode(x: number, y: number, z: number, big: boolean, burn = false): void {
    this.effects.explode(x, y, z, big);
    if (burn) this.effects.ignite(x, y, z);
  }

  /** Show a mission's targets, towers and masts. Null removes them and puts out its fires. */
  setMission(mission: MissionRuntime | null): void {
    this.ops.build(mission, this.world);
    if (!mission) this.effects.extinguish();
  }

  setQuality(name: QualityName): void {
    this.quality = QUALITY[name];
    this.env.setShadowQuality(this.quality.shadowMap, this.quality.shadowRange);
    this.trees.setLodDistance(this.quality.treeLod);
    this.grass.setDensity(this.quality.grass);
    this.post.setOptions({ bloom: this.quality.bloom, samples: this.quality.samples });
    this.resize(this.width, this.height);
  }

  setSky(name: string): void {
    const preset = SKY_PRESETS[name];
    if (preset) this.applySky(preset);
  }

  setCameraSettings(s: CameraSettings): void {
    this.settings = { ...s };
    this.updateLens();
  }

  setMode(mode: ViewMode): void {
    this.mode = mode;
    this.chaseReady = false;
    this.updateLens();
  }

  /** Swap the airframe model (5-inch or whoop). */
  setQuad(params: QuadParams): void {
    this.scene.remove(this.quad.group, this.ghost.group);
    this.quad = new QuadModel(params);
    this.ghost = new QuadModel(params, { ghost: true });
    this.ghost.group.visible = false;
    this.scene.add(this.quad.group, this.ghost.group);
  }

  setLayout(layout: ResolvedLayout | null, guides: boolean): void {
    this.course.build(layout, guides);
    this.grass.setClearings(layout ? layout.pads : []);
    if (layout) {
      // The pilot stands a few steps behind the launch pad, facing it.
      const h = layout.spawn.heading;
      this.pilot.set(layout.spawn.x + Math.sin(h) * 6, layout.spawn.y + 1.65, layout.spawn.z + Math.cos(h) * 6);
    }
  }

  setPilotPosition(x: number, y: number, z: number): void {
    this.pilot.set(x, y, z);
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(this.width, this.height, false);
    this.updateLens();
  }

  /** Device pixel ratio, limited by the quality setting and its pixel budget. */
  private pixelRatio(): number {
    const q = this.quality;
    const fit = Math.sqrt(q.maxPixels / (this.width * this.height));
    return Math.max(0.5, Math.min(window.devicePixelRatio || 1, q.maxPixelRatio, fit));
  }

  private updateLens(): void {
    const aspect = this.width / this.height;
    if (this.mode === 'fpv') {
      this.lens = lensModel(this.settings.fov, this.settings.fisheye, aspect);
    } else {
      const vfov = this.mode === 'chase' ? 66 : 36;
      const fovH = (2 * Math.atan(Math.tan((vfov * Math.PI) / 360) * aspect) * 180) / Math.PI;
      this.lens = lensModel(fovH, 0, aspect);
    }
    this.camera.aspect = aspect;
    this.camera.fov = this.lens.renderVFov;
    this.camera.updateProjectionMatrix();
    // The lens remap magnifies the middle of the image, so the scene is drawn a
    // little larger than the canvas to keep the middle sharp.
    const scale = Math.min(this.quality.supersample, Math.max(1, this.lens.centreMagnification));
    this.post.setSize(this.width, this.height, this.pixelRatio(), scale);
  }

  render(f: FrameState): void {
    this.quad.group.position.copy(f.pos);
    this.quad.group.quaternion.copy(f.quat);
    this.quad.update(f.propAngle, f.motorOmega, f.armed, f.time);
    this.quad.setFirstPerson(this.mode === 'fpv');
    this.quad.group.updateMatrixWorld(true);

    if (f.ghost) {
      this.ghost.group.visible = true;
      this.ghost.group.position.copy(f.ghost.pos);
      this.ghost.group.quaternion.copy(f.ghost.quat);
      this.ghost.update(GHOST_PROPS, GHOST_OMEGA, true, f.time);
    } else {
      this.ghost.group.visible = false;
    }

    const cam = this.camera;
    if (this.mode === 'fpv') {
      this.quad.cameraMount.getWorldPosition(cam.position);
      tmpQ.setFromAxisAngle(X_AXIS, (this.settings.tilt * Math.PI) / 180);
      cam.quaternion.copy(f.quat).multiply(tmpQ);
      if (f.shake > 0.001) {
        const a = f.shake * 0.045;
        tmpE.set((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, (Math.random() - 0.5) * a);
        cam.quaternion.multiply(tmpQ.setFromEuler(tmpE));
      }
    } else if (this.mode === 'chase') {
      // Third person: close behind and a little above, turning with the quad's
      // heading only, so rolls and flips do not spin the world. The quad sits in
      // the lower part of the picture and the view looks where it is going.
      tmpE.setFromQuaternion(f.quat, 'YXZ');
      const yaw = tmpE.y;
      const speed = f.dt > 1e-4 && this.chaseReady ? Math.min(60, this.lastPos.distanceTo(f.pos) / f.dt) : 0;
      this.lastPos.copy(f.pos);
      if (!this.chaseReady) {
        this.chaseYaw = yaw;
        this.chaseDist = 0.85;
        this.chaseReady = true;
      } else {
        let d = yaw - this.chaseYaw;
        d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
        this.chaseYaw += d * (1 - Math.exp(-f.dt * 9));
        // Drop back a little with speed.
        this.chaseDist += (0.85 + Math.min(0.9, speed * 0.035) - this.chaseDist) * (1 - Math.exp(-f.dt * 3));
      }
      const sy = Math.sin(this.chaseYaw);
      const cy = Math.cos(this.chaseYaw);
      const ox = sy * this.chaseDist;
      const oy = 0.3;
      const oz = cy * this.chaseDist;
      // Come in closer rather than look through a wall or the ground.
      let clear = 1;
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        const x = f.pos.x + ox * t;
        const y = f.pos.y + oy * t;
        const z = f.pos.z + oz * t;
        if (y < this.world.heightAt(x, z) + 0.12 || this.world.collide(x, y, z, 0.12, HIT)) {
          clear = Math.max(0.15, (i - 1) / 8);
          break;
        }
      }
      cam.position.set(f.pos.x + ox * clear, f.pos.y + oy * clear, f.pos.z + oz * clear);
      const floor = this.world.heightAt(cam.position.x, cam.position.z) + 0.2;
      if (cam.position.y < floor) cam.position.y = floor;
      cam.lookAt(tmpV.set(f.pos.x - sy * 9, f.pos.y + 0.35, f.pos.z - cy * 9));
    } else {
      cam.position.copy(this.pilot);
      cam.lookAt(f.pos);
    }
    cam.updateMatrixWorld(true);

    this.env.follow(f.pos, f.time);
    this.terrain.update(f.time);
    this.trees.update(cam.position, f.time, f.wind);
    this.grass.update(cam.position, f.time, f.wind);
    this.effects.update(f.dt, f.wind, cam.position);
    this.windsock.update(f.wind, f.time);
    this.course.update(f.course ?? NO_COURSE, f.time);
    this.ops.update(f.time);

    const fpv = this.mode === 'fpv';
    this.post.setLens(this.lens, {
      chromatic: fpv ? this.quality.chromatic : 0,
      vignette: fpv ? 0.34 : 0.1,
      grain: fpv ? 0.16 : 0.05,
      noise: fpv ? f.linkNoise : 0,
      fade: f.fade,
      time: f.time,
    });
    this.post.render(f.dt);
  }

  /**
   * Screen position of a world point in CSS pixels, through the current lens.
   * `visible` is false when the point is behind the camera or outside the lens.
   */
  project(x: number, y: number, z: number, out: { x: number; y: number; visible: boolean }): void {
    tmpV.set(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
    const ok = projectThroughLens(this.lens, tmpV.x, tmpV.y, tmpV.z, out);
    out.visible = ok;
    out.x = (out.x * 0.5 + 0.5) * this.width;
    out.y = (-out.y * 0.5 + 0.5) * this.height;
  }
}

const GHOST_PROPS = [0, 0.7, 1.4, 2.1];
const GHOST_OMEGA = [1500, 1500, 1500, 1500];
