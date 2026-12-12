/**
 * Owns the three.js scene and draws one frame from simulation state.
 * Nothing here advances the simulation.
 */

import * as THREE from 'three';
import type { QuadParams } from '../sim/params';
import type { Scenery, TreeInst } from '../sim/map';
import type { QuadEvent } from '../sim/quad';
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
import { Bench, BENCH_VFOV } from './bench';
import { QuadModel } from './quadModel';
import type { QuadLook, SlotId } from '../sim/parts';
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
  /**
   * A camera of its own, for a cut scene: where it stands and what it looks
   * at. Set, it takes the place of the view mode for this frame and the drone
   * is drawn whole, as from outside. Left out or null: the view mode as usual.
   */
  cine?: { pos: { x: number; y: number; z: number }; look: { x: number; y: number; z: number }; fov?: number } | null;
}

/** The bench has no weather. */
const BENCH_WIND: WindConfig = { speed: 0, heading: 0, gust: 0 };
/** Half-width of the sun's shadow box round the bench (m): small, so a drone's shadow has its props in it. */
const BENCH_SHADOW = 2.4;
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
  /** Field of view of the cut-scene lens in use (deg), or null while the lens is the view mode's own. */
  private lensFov: number | null = null;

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
  private readonly treeList: TreeInst[];
  /** What a crash has done to the quad, for this frame only: see `setCrashLook`. */
  private readonly look = { damage: 0, seed: 0, smoking: false };
  /** 0..1: how far the third-person camera has drawn back to look at a wreck. */
  private wreckView = 0;
  /** The workshop's bench, and whether it is what is being drawn. */
  private readonly bench = new Bench();
  private benchOn = false;
  private benchPlaced = false;
  private benchLens: LensModel | null = null;
  private readonly scenery: Scenery;

  constructor(canvas: HTMLCanvasElement, world: World, scenery: Scenery, params: QuadParams, quality: QualityName) {
    this.world = world;
    this.scenery = scenery;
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
    this.treeList = scenery.trees;
    this.effects = new Effects(scenery.warzone.smokes, { heightAt: (x, z) => world.heightAt(x, z), waterLevel: world.waterLevel });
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

  /**
   * Show what the quad just ran into: dust from soil, sparks from anything
   * hard, leaves and a shaking crown from a tree, a splash from water; and
   * bits of the airframe if the hit broke it. `vel` is how the quad was moving.
   */
  impactFx(e: QuadEvent, vel: { x: number; y: number; z: number }): void {
    const fx = this.effects;
    const strength = Math.max(0.1, Math.min(1, e.speed / (e.crash ? 9 : 7)));
    switch (e.surface) {
      case 'water':
        fx.splash(e.x, e.y, e.z, e.speed, e.crash);
        return;
      case 'ground':
        // The bed of the lake throws up no dust.
        if (e.y > this.world.waterLevel) fx.dust(e.x, e.y, e.z, e.nx, e.ny, e.nz, strength);
        break;
      case 'hard':
        fx.sparks(e.x, e.y, e.z, e.nx, e.ny, e.nz, strength);
        break;
      case 'tree': {
        const tree = this.treeList[e.tag];
        const conifer = tree ? tree.kind === 0 : false;
        fx.leaves(e.x, e.y, e.z, vel.x, vel.y, vel.z, Math.round(e.crash ? 22 + 30 * strength : 5 + 6 * strength), conifer, Math.round(e.crash ? 5 + 7 * strength : 1));
        if (tree) {
          this.trees.shake(tree.x, tree.z, e.crash ? 1 : 0.35 + 0.4 * strength);
          // Leaves shaken loose from higher up come down after it.
          if (e.crash) fx.leaves(tree.x, tree.y + tree.height * 0.68, tree.z, 0, 0, 0, 16, conifer, 0, tree.radius * 0.55);
        }
        break;
      }
    }
    if (e.crash) fx.debris(e.x, e.y, e.z, vel.x, vel.y, vel.z, strength);
  }

  /** The quad is pushing through foliage: a few leaves come away and the tree stirs. */
  brushFx(e: QuadEvent, vel: { x: number; y: number; z: number }): void {
    const tree = this.treeList[e.tag];
    const conifer = tree ? tree.kind === 0 : false;
    this.effects.leaves(e.x, e.y, e.z, vel.x, vel.y, vel.z, Math.min(8, 2 + Math.round(e.speed * 0.6)), conifer, e.speed > 5 ? 1 : 0);
    if (tree) this.trees.shake(tree.x, tree.z, Math.max(0.1, Math.min(0.45, e.speed / 14)));
  }

  /**
   * How a crashed quad should look in the next frame: how broken its props
   * are (0..1; `seed` picks which), and whether the wreck is smoking. Call it
   * before every `render` while it applies; a frame without it shows an
   * undamaged quad.
   */
  setCrashLook(damage: number, seed: number, smoking: boolean): void {
    this.look.damage = damage;
    this.look.seed = seed;
    this.look.smoking = smoking;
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

  /** Swap the airframe model. With a look, the model shows the build's parts; without, the plain airframe. */
  setQuad(params: QuadParams, look?: QuadLook): void {
    this.scene.remove(this.quad.group, this.ghost.group);
    this.quad = new QuadModel(params, { look });
    this.ghost = new QuadModel(params, { ghost: true, look });
    this.ghost.group.visible = false;
    this.scene.add(this.quad.group, this.ghost.group);
  }

  // ------------------------------------------------------------------ the workshop's bench
  // The workshop screen shows one drone, still, close up, and turns it. These
  // are the calls the game makes; the bench itself is in bench.ts.

  /** The build on the bench. Called whenever the shown build changes, previews included: the same build again costs nothing. */
  benchShow(params: QuadParams, look: QuadLook): void {
    this.bench.show(params, look);
  }

  /** Bring a slot's part to the front and move in on it; null for the whole drone. */
  benchFocus(slot: SlotId | null): void {
    this.bench.setFocus(slot);
  }

  /** Turn the drone by a drag, in CSS pixels. */
  benchOrbit(dx: number, dy: number): void {
    this.bench.orbit(dx, dy);
  }

  /** Move in (negative) or out (positive), in wheel notches. */
  benchZoom(delta: number): void {
    this.bench.zoomBy(delta);
  }

  /** A part was fitted to this slot: a short flourish on it. */
  benchPulse(slot: SlotId): void {
    this.bench.pulse(slot);
  }

  /** Where a slot's part is on screen, in CSS pixels from the top left of the canvas. `visible` is false when it is off screen or nothing is on the bench. */
  benchAnchor(slot: SlotId, out: { x: number; y: number; visible: boolean }): void {
    if (!this.benchOn || !this.bench.anchor(slot, tmpV)) {
      out.x = this.width / 2;
      out.y = this.height / 2;
      out.visible = false;
      return;
    }
    this.project(tmpV.x, tmpV.y, tmpV.z, out);
    if (out.x < 0 || out.y < 0 || out.x > this.width || out.y > this.height) out.visible = false;
  }

  /** Draw the bench instead of a flight. */
  renderBench(dt: number, time: number): void {
    if (!this.benchOn) this.enterBench();
    const cam = this.camera;
    // A resize or a change of settings puts the flight lens back: take the bench's again.
    const aspect = this.width / this.height;
    if (this.lens !== this.benchLens || this.benchLens.aspect !== aspect) {
      const fovH = (2 * Math.atan(Math.tan((BENCH_VFOV * Math.PI) / 360) * aspect) * 180) / Math.PI;
      this.benchLens = lensModel(fovH, 0, aspect);
      this.lens = this.benchLens;
      cam.aspect = aspect;
      cam.fov = this.lens.renderVFov;
      cam.updateProjectionMatrix();
    }
    // The same for the shadows: a change of quality gives the sun its wide box back.
    const sh = this.env.sun.shadow;
    if (sh.camera.right !== BENCH_SHADOW) {
      sh.camera.left = -BENCH_SHADOW;
      sh.camera.right = BENCH_SHADOW;
      sh.camera.top = BENCH_SHADOW;
      sh.camera.bottom = -BENCH_SHADOW;
      sh.camera.updateProjectionMatrix();
      sh.bias = -0.00012;
      sh.normalBias = 0.0016;
    }

    // The camera stands with the sun over one shoulder, so the side it sees is the lit one.
    const sun = this.env.sunDir;
    this.bench.update(dt, time, cam, Math.atan2(sun.x, sun.z) + 0.85);

    this.env.follow(this.bench.centre, time);
    this.terrain.update(time, BENCH_WIND);
    this.trees.update(cam.position, time, BENCH_WIND);
    this.grass.update(cam.position, time, BENCH_WIND);
    this.effects.update(dt, BENCH_WIND, cam.position);
    this.windsock.update(BENCH_WIND, time);
    this.post.setLens(this.lens, { chromatic: 0, vignette: 0.14, grain: 0.03, noise: 0, fade: 1, time, murk: 0 });
    this.post.render(dt);
  }

  /** Stand the bench in the field and put away what belongs to a flight. */
  private enterBench(): void {
    this.benchOn = true;
    if (!this.benchPlaced) {
      const at = this.benchSite();
      this.bench.place(at.x, at.y, at.z);
      this.benchPlaced = true;
    }
    this.scene.add(this.bench.group);
    this.quad.group.visible = false;
    this.ghost.group.visible = false;
    this.course.group.visible = false;
    this.ops.group.visible = false;
    this.effects.setWreck(0, 0, 0, false);
  }

  /** Back to flying: called by `render` when the bench was what was last drawn. */
  private leaveBench(): void {
    this.benchOn = false;
    this.scene.remove(this.bench.group);
    this.bench.clear();
    this.quad.group.visible = true;
    this.course.group.visible = true;
    this.ops.group.visible = true;
    this.benchLens = null;
    const sh = this.env.sun.shadow;
    sh.bias = -0.00025;
    sh.normalBias = 0.035;
    this.env.setShadowQuality(this.quality.shadowMap, this.quality.shadowRange);
    this.updateLens();
  }

  /**
   * Where the bench goes: the flattest open ground near the flying field, away
   * from trees and buildings, with the deck a step above the grass.
   */
  private benchSite(): { x: number; y: number; z: number } {
    const w = this.world;
    const r = 3.6;
    let best = { x: 0, z: 40, score: Infinity, top: w.heightAt(0, 40) };
    for (let x = -72; x <= 72; x += 6) {
      for (let z = -32; z <= 112; z += 6) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = 0; i < 9; i++) {
          const a = (i / 8) * Math.PI * 2;
          const k = i === 8 ? 0 : 1;
          const h = w.heightAt(x + Math.cos(a) * r * k, z + Math.sin(a) * r * k);
          if (h < lo) lo = h;
          if (h > hi) hi = h;
        }
        if (lo < w.waterLevel + 0.5) continue;
        let near = Infinity;
        for (const t of this.treeList) near = Math.min(near, Math.hypot(t.x - x, t.z - z) - t.radius);
        for (const b of this.scenery.boxes) near = Math.min(near, Math.hypot(b.box.cx - x, b.box.cz - z) - Math.hypot(b.box.hx, b.box.hz));
        for (const c of this.scenery.cylinders) near = Math.min(near, Math.hypot(c.x - x, c.z - z) - c.radius);
        if (near < 14) continue;
        // Flat first; then close to the middle of the field.
        const score = (hi - lo) * 3 + Math.hypot(x, z - 40) * 0.01;
        if (score < best.score) best = { x, z, score, top: hi };
      }
    }
    return { x: best.x, y: best.top + 0.3, z: best.z };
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

  /** The lens for the view mode, or, given a field of view (deg, vertical), a plain lens of that angle for a cut scene. */
  private updateLens(cine: number | null = null): void {
    const aspect = this.width / this.height;
    // From one cut-scene angle to another (a camera zooming) nothing but the angle changes: the picture's buffers stay.
    const zoomOnly = cine !== null && this.lensFov !== null;
    this.lensFov = cine;
    if (cine === null && this.mode === 'fpv') {
      this.lens = lensModel(this.settings.fov, this.settings.fisheye, aspect);
    } else {
      const vfov = cine ?? (this.mode === 'chase' ? 66 : 36);
      const fovH = (2 * Math.atan(Math.tan((vfov * Math.PI) / 360) * aspect) * 180) / Math.PI;
      this.lens = lensModel(fovH, 0, aspect);
    }
    this.camera.aspect = aspect;
    // (The lens model will not go narrower than forty degrees across. A cut scene's long lens is plain, with
    // nothing to remap, so the camera can simply be given the angle asked for.)
    this.camera.fov = cine !== null ? Math.min(cine, this.lens.renderVFov) : this.lens.renderVFov;
    this.camera.updateProjectionMatrix();
    // The lens remap magnifies the middle of the image, so the scene is drawn a
    // little larger than the canvas to keep the middle sharp.
    if (zoomOnly) return;
    const scale = Math.min(this.quality.supersample, Math.max(1, this.lens.centreMagnification));
    this.post.setSize(this.width, this.height, this.pixelRatio(), scale);
  }

  render(f: FrameState): void {
    if (this.benchOn) this.leaveBench();
    this.quad.group.position.copy(f.pos);
    this.quad.group.quaternion.copy(f.quat);
    this.quad.update(f.propAngle, f.motorOmega, f.armed, f.time);
    const cine = f.cine ?? null;
    // A cut scene has a lens of its own; when it ends, the flight's comes back.
    const wantFov = cine ? (cine.fov ?? 46) : null;
    if (wantFov !== this.lensFov) this.updateLens(wantFov);
    this.quad.setFirstPerson(this.mode === 'fpv' && !cine);
    this.quad.setDamage(this.look.damage, this.look.seed);
    this.effects.setWreck(f.pos.x, f.pos.y, f.pos.z, this.look.smoking);
    this.wreckView += ((this.look.damage > 0 ? 1 : 0) - this.wreckView) * (1 - Math.exp(-f.dt * 2.2));
    this.look.damage = 0;
    this.look.smoking = false;
    const water = this.world.waterLevel;
    // How far under the surface of the lake the quad is; hugely negative over dry land.
    const depth = this.world.heightAt(f.pos.x, f.pos.z) < water ? water - f.pos.y : -1e9;
    this.quad.setSubmerged(depth);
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
    if (cine) {
      cam.position.set(cine.pos.x, cine.pos.y, cine.pos.z);
      cam.lookAt(tmpV.set(cine.look.x, cine.look.y, cine.look.z));
      // The chase camera, when it comes back, starts from where the drone is then.
      this.chaseReady = false;
    } else if (this.mode === 'fpv') {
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
      // After a crash the camera draws back and up, and looks at what is left.
      const wv = this.wreckView;
      const dist = this.chaseDist + 0.45 * wv;
      const ox = sy * dist;
      const oy = 0.3 + 0.5 * wv;
      const oz = cy * dist;
      // Come in closer rather than look through a wall or the ground.
      let clear = 1;
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        const x = f.pos.x + ox * t;
        const y = f.pos.y + oy * t;
        const z = f.pos.z + oz * t;
        // (Leaves are not a wall: the camera stays back and looks through them.)
        if (y < this.world.heightAt(x, z) + 0.12 || this.world.collide(x, y, z, 0.12, HIT, true)) {
          clear = Math.max(0.15, (i - 1) / 8);
          break;
        }
      }
      cam.position.set(f.pos.x + ox * clear, f.pos.y + oy * clear, f.pos.z + oz * clear);
      const floor = this.world.heightAt(cam.position.x, cam.position.z) + 0.2;
      if (cam.position.y < floor) cam.position.y = floor;
      if (depth > -0.1) {
        // The quad is in the lake: stand back above the surface and watch it go down.
        const back = 1.5 + Math.min(1.2, Math.max(0, depth) * 0.5);
        cam.position.set(f.pos.x + sy * back, water + 0.9 + Math.min(1.6, Math.max(0, depth) * 0.6), f.pos.z + cy * back);
        cam.lookAt(f.pos);
      } else {
        const ahead = 9 * (1 - wv);
        cam.lookAt(tmpV.set(f.pos.x - sy * ahead, f.pos.y + 0.35 * (1 - wv), f.pos.z - cy * ahead));
      }
      if (f.shake > 0.001) {
        // A knock jolts the picture in this view too, less than the on-board camera.
        const a = f.shake * 0.02;
        tmpE.set((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, (Math.random() - 0.5) * a);
        cam.quaternion.multiply(tmpQ.setFromEuler(tmpE));
      }
    } else {
      cam.position.copy(this.pilot);
      cam.lookAt(f.pos);
    }
    cam.updateMatrixWorld(true);

    this.env.follow(f.pos, f.time);
    this.terrain.update(f.time, f.wind);
    this.trees.update(cam.position, f.time, f.wind);
    this.grass.update(cam.position, f.time, f.wind);
    this.effects.update(f.dt, f.wind, cam.position);
    this.windsock.update(f.wind, f.time);
    this.course.update(f.course ?? NO_COURSE, f.time);
    this.ops.update(f.time);

    const fpv = this.mode === 'fpv' && !cine;
    // A camera that has gone under the surface of the lake sees lake.
    const under = water - cam.position.y;
    const murk = under > 0 && this.world.heightAt(cam.position.x, cam.position.z) < water ? Math.min(1, under / 0.12) : 0;
    this.post.setLens(this.lens, {
      chromatic: fpv ? this.quality.chromatic : 0,
      vignette: fpv ? 0.34 : 0.1,
      grain: fpv ? 0.16 : 0.05,
      noise: fpv ? f.linkNoise : 0,
      fade: f.fade,
      time: f.time,
      murk,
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
