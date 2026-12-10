/**
 * The quadcopter, built from primitives to the airframe's real dimensions:
 * carbon X frame, motors, props, flight stack, battery, camera.
 *
 * Two ways in. Without a `look` it is the plain airframe the flight school
 * flies, scaled from its motor spacing. With a `look` (a build from the
 * workshop, src/sim/parts.ts) it shows that build's parts: the frame and its
 * arms, ducts and guards, the motors and props, the pack, the video link and
 * its aerial, the GPS, whatever is on the payload mount.
 *
 * Body frame matches the physics: +X right, +Y up, -Z forward.
 */

import * as THREE from 'three';
import type { QuadParams } from '../sim/params';
import type { QuadLook, SlotId } from '../sim/parts';
import { discTexture } from './textures';

let carbonShared: THREE.CanvasTexture | null = null;
let discShared: THREE.Texture | null = null;

/** One carbon weave for every model: it never changes, and a bench swaps models many times a minute. */
function carbonTexture(): THREE.CanvasTexture {
  if (carbonShared) return carbonShared;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#15171a';
  g.fillRect(0, 0, 64, 64);
  // 2x2 twill weave
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const over = ((x + y) >> 1) % 2 === 0;
      g.fillStyle = over ? '#24272c' : '#0f1012';
      g.fillRect(x * 8, y * 8, 8, 8);
      g.fillStyle = over ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.2)';
      g.fillRect(x * 8, y * 8, 8, 1);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.repeat.set(6, 6);
  carbonShared = t;
  return t;
}

function sharedDisc(): THREE.Texture {
  if (!discShared) discShared = discTexture();
  return discShared;
}

/**
 * One blade along +X: a twisted, tapered strip.
 * @param twist  1 = the standard blade; more for a steeper pitch
 * @param chord  1 = the standard blade; less for the slimmer blades of a prop with many
 */
function bladeGeometry(radius: number, twist = 1, chord = 1): THREE.BufferGeometry {
  const segs = 8;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const r = radius * (0.14 + 0.86 * t);
    const c = radius * (0.11 + 0.16 * Math.sin(Math.min(1, t * 1.15) * Math.PI) ** 0.8) * (1 - 0.55 * t * t) * chord;
    const tw = (0.62 - 0.45 * t) * twist;
    const dy = Math.sin(tw) * c * 0.5;
    const dz = Math.cos(tw) * c * 0.5;
    pos.push(r, dy, -dz, r, -dy, dz);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface QuadModelOptions {
  /** The build's parts, for a model that shows them. Left out: the plain airframe, as before. */
  look?: QuadLook;
  /** Colour of the props and accents. Left out: the look's, or the default. */
  accent?: number;
  /** Render as a translucent ghost. */
  ghost?: boolean;
}

// ---------------------------------------------------------------------------------- where things are on a build

/** Frame dimensions by class (m), in the body group's own coordinates: y = 0 is the middle of the arms. */
interface FrameDims {
  /** How far the body group sits below the centre of mass. */
  bodyY: number;
  bodyL: number;
  bodyW: number;
  /** Middle of the bottom and top plates. */
  plateLo: number;
  plateHi: number;
  plateT: number;
  /** Arm width and thickness for light, standard and heavy carbon. */
  armW: [number, number, number];
  armT: [number, number, number];
  /** Camera pod: size, and how far in front of the body its lens sits. */
  pod: number;
  /** Height of a built-in duct; 0 for none. */
  duct: number;
}

const FRAMES: Record<QuadLook['frame'], FrameDims> = {
  freestyle: { bodyY: -0.03, bodyL: 0.15, bodyW: 0.042, plateLo: 0.004, plateHi: 0.032, plateT: 0.003, armW: [0.016, 0.02, 0.025], armT: [0.004, 0.005, 0.0068], pod: 0.03, duct: 0 },
  race: { bodyY: -0.022, bodyL: 0.112, bodyW: 0.034, plateLo: 0.004, plateHi: 0.024, plateT: 0.0025, armW: [0.011, 0.014, 0.018], armT: [0.004, 0.005, 0.0068], pod: 0.024, duct: 0 },
  long: { bodyY: -0.032, bodyL: 0.19, bodyW: 0.046, plateLo: 0.004, plateHi: 0.034, plateT: 0.003, armW: [0.018, 0.022, 0.027], armT: [0.0045, 0.0055, 0.0072], pod: 0.03, duct: 0 },
  cine: { bodyY: -0.026, bodyL: 0.122, bodyW: 0.045, plateLo: 0.004, plateHi: 0.03, plateT: 0.003, armW: [0.015, 0.018, 0.023], armT: [0.004, 0.005, 0.0068], pod: 0.028, duct: 0.027 },
  whoop: { bodyY: -0.012, bodyL: 0.034, bodyW: 0.03, plateLo: 0.003, plateHi: 0.003, plateT: 0.0016, armW: [0.0045, 0.0055, 0.0065], armT: [0.002, 0.0026, 0.0032], pod: 0.012, duct: 0.013 },
};

const ARM_INDEX: Record<QuadLook['arms'], number> = { light: 0, std: 1, heavy: 2 };

/** Every position and size a build's model is drawn from. One source for the model and for the workshop's callouts. */
interface Layout {
  f: FrameDims;
  whoop: boolean;
  /** Distance from the centre to a motor. */
  arm: number;
  propR: number;
  armW: number;
  armT: number;
  /** Motor: scale against a 22 mm stator, the two cylinders, and the height of the prop hub. */
  ms: number;
  rBell: number;
  hBase: number;
  hBell: number;
  yBase: number;
  yBell: number;
  hubY: number;
  /** Ring round the prop (a duct or a guard): radius and height, 0 for none. */
  ringR: number;
  ringH: number;
  ringY: number;
  /** Pack: middle and size. */
  packY: number;
  packZ: number;
  packL: number;
  packW: number;
  packH: number;
  slung: boolean;
  /** Top of whatever the pack does not cover: where things mount. */
  deckY: number;
  /** Video transmitter: middle and size. */
  vtx: { y: number; z: number; w: number; h: number; l: number };
  /** Stack: middle. */
  stackY: number;
  stackZ: number;
  /** Aerial: its foot, how long it is and how far it leans back. */
  aerial: { x: number; y: number; z: number; len: number; lean: number };
  /** GPS puck. */
  gps: { x: number; y: number; z: number };
  /** Payload: middle and size of what is on the mount (a camera), or the mount itself. */
  pay: { y: number; z: number; w: number; h: number; l: number };
  hookLen: number;
  /** Lowest point under the middle and under an arm end, and the highest point: in the body group's coordinates. */
  belly: number;
  feet: number;
  top: number;
  /** Furthest anything reaches from the centre, horizontally. */
  reach: number;
}

function layoutOf(params: QuadParams, look: QuadLook): Layout {
  const f = FRAMES[look.frame];
  const whoop = look.frame === 'whoop';
  const m0 = params.motors[0]!;
  const arm = Math.hypot(m0.x, m0.z);
  const propR = params.propDiameter / 2;
  const ai = ARM_INDEX[look.arms];
  const armW = f.armW[ai]!;
  const armT = f.armT[ai]!;

  const ms = Math.max(0.3, Math.min(1.3, look.motor.d / 22));
  const rBell = (look.motor.d * 0.66) / 1000;
  const hBase = 0.008 * ms;
  const hBell = (look.motor.h + 5 * Math.min(1, ms)) / 1000;
  const yBase = armT / 2 + hBase / 2;
  const yBell = armT / 2 + hBase + hBell / 2;
  const hubY = armT / 2 + hBase + hBell + 0.0035 * ms;

  let ringR = 0;
  let ringH = 0;
  if (look.ducts) {
    ringR = propR * 1.06 + 0.002;
    ringH = f.duct;
  } else if (look.guards === 'guards') {
    ringR = propR + 0.007;
    ringH = 0.006;
  }
  const ringY = look.ducts ? hubY - ringH * 0.22 : hubY;

  const slung = look.packHeight < 0;
  const packL = look.pack.l;
  const packW = look.pack.w;
  const packH = look.pack.h;
  const top = f.plateHi + f.plateT / 2;
  const under = whoop ? -armT / 2 : f.plateLo - f.plateT / 2;
  const packY = slung ? under - packH / 2 - 0.0008 : top + packH / 2 + 0.0008;

  // A camera on the mount sits at the front of the top plate; the pack moves back to make room for it.
  const cam = look.payload === 'cam' || look.payload === 'camFull';
  const pw = look.payload === 'camFull' ? 0.062 : 0.034;
  const ph = look.payload === 'camFull' ? 0.044 : 0.03;
  const pl = look.payload === 'camFull' ? 0.03 : 0.024;
  const camZ = -f.bodyL / 2 + pl / 2 + 0.003;
  const packZ = slung ? 0 : cam ? Math.max(0.006, camZ + pl / 2 + 0.006 + packL / 2) : 0.006;
  const pay =
    look.payload === 'hook'
      ? { y: under - 0.004, z: -0.022, w: 0.012, h: 0.008, l: 0.012 }
      : cam
        ? { y: top + 0.005 + ph / 2, z: camZ, w: pw, h: ph, l: pl }
        : { y: top + 0.002, z: -f.bodyL / 2 + 0.016, w: 0.02, h: 0.004, l: 0.02 };
  const hookLen = 0.045;

  const digital = look.video === 'digital';
  const vtx = whoop
    ? { y: f.plateHi + 0.004, z: 0.006, w: 0.014, h: 0.003, l: 0.012 }
    : digital
      ? { y: f.plateLo + f.plateT / 2 + 0.0065, z: -f.bodyL * 0.27, w: f.bodyW * 0.82, h: 0.012, l: Math.min(0.04, f.bodyL * 0.3) }
      : { y: f.plateLo + f.plateT / 2 + 0.0045, z: -f.bodyL * 0.27, w: f.bodyW * 0.7, h: 0.008, l: Math.min(0.03, f.bodyL * 0.24) };
  const stackY = whoop ? f.plateHi : f.plateLo + f.plateT / 2 + 0.0085;
  const stackZ = whoop ? 0 : 0.005;

  // Aerial at the back; with a GPS it moves to one side and the puck takes the other.
  const rear = f.bodyL / 2;
  const aerial = whoop
    ? { x: 0.006, y: f.plateHi + 0.002, z: rear * 0.7, len: 0.03, lean: 0.75 }
    : { x: look.gps ? -0.013 : 0, y: top, z: rear - 0.004, len: look.aerial === 'omni' ? 0.05 : 0.085 * Math.max(0.75, Math.min(1.15, arm / 0.1125)), lean: look.aerial === 'omni' ? 0.38 : 0.5 };
  const gps = { x: 0.012, y: top + 0.04, z: rear + 0.012 };

  const skid = look.guards === 'bumpers' ? 0.016 * Math.max(0.8, Math.min(1.3, arm / 0.1125)) : 0;
  // (A hook hangs lower still, but in front of the middle: the stand goes behind it.)
  const belly = Math.min(-armT / 2, slung ? packY - packH / 2 : 0);
  const feet = -armT / 2 - skid;
  const high = Math.max(slung ? top + (whoop ? 0.02 : 0) : packY + packH / 2, cam ? pay.y + ph / 2 : 0, look.gps ? gps.y + 0.004 : 0, aerial.y + aerial.len * Math.cos(aerial.lean) + 0.012);
  const reach = arm + Math.max(propR, ringR + (look.ducts ? 0.003 : 0.004));

  return { f, whoop, arm, propR, armW, armT, ms, rBell, hBase, hBell, yBase, yBell, hubY, ringR, ringH, ringY, packY, packZ, packL, packW, packH, slung, deckY: top, vtx, stackY, stackZ, aerial, gps, pay, hookLen, belly, feet, top: high, reach };
}

/**
 * Where a slot's part sits on the model, in the body frame (m): for the
 * workshop's callouts and its camera. With a look it is the position on the
 * model that look draws; without, on the plain airframe.
 */
export function slotAnchor(params: QuadParams, look: QuadLook | undefined, slot: SlotId): { x: number; y: number; z: number } {
  if (!look) return plainAnchor(params, slot);
  const L = layoutOf(params, look);
  const y0 = L.f.bodyY;
  // Motor order: 0 rear right, 1 front right, 2 rear left, 3 front left.
  const at = (i: number) => params.motors[i]!;
  switch (slot) {
    case 'motors': {
      const m = at(1);
      return { x: m.x, y: y0 + L.yBell, z: m.z };
    }
    case 'props': {
      const m = at(3);
      return { x: m.x, y: y0 + L.hubY, z: m.z };
    }
    case 'battery':
      return { x: 0, y: y0 + L.packY + (L.slung ? -L.packH / 2 : L.packH / 2), z: L.packZ + L.packL * 0.2 };
    case 'arms': {
      const m = at(0);
      return { x: m.x * 0.55, y: y0, z: m.z * 0.55 };
    }
    case 'guard': {
      const m = at(2);
      const out = L.ringR > 0 ? L.ringR : look.guards === 'bumpers' ? 0.012 : 0.004;
      const k = 1 + out / L.arm;
      return { x: m.x * k, y: y0 + (L.ringR > 0 ? L.ringY : look.guards === 'bumpers' ? L.feet * 0.5 : 0), z: m.z * k };
    }
    case 'video':
      return { x: L.vtx.w / 2, y: y0 + L.vtx.y, z: L.vtx.z };
    case 'aerial': {
      const a = L.aerial;
      return { x: a.x, y: y0 + a.y + a.len * Math.cos(a.lean), z: a.z + a.len * Math.sin(a.lean) };
    }
    case 'avionics':
      return look.gps ? { x: L.gps.x, y: y0 + L.gps.y, z: L.gps.z } : look.flow && !L.whoop ? { x: 0, y: y0 + L.belly - 0.004, z: L.stackZ } : { x: -L.f.bodyW / 2, y: y0 + L.stackY, z: L.stackZ };
    case 'payload':
      return look.payload === 'hook' ? { x: 0, y: y0 + L.pay.y - L.hookLen, z: L.pay.z } : { x: 0, y: y0 + L.pay.y + L.pay.h / 2, z: L.pay.z };
  }
}

/** Anchors on the plain airframe: the same places, scaled from the motor spacing as that model is. */
function plainAnchor(params: QuadParams, slot: SlotId): { x: number; y: number; z: number } {
  const m0 = params.motors[0]!;
  const k = Math.hypot(m0.x, m0.z) / 0.1125;
  const y0 = -0.03 * k;
  const bodyL = 0.15 * k;
  const at = (i: number) => params.motors[i]!;
  switch (slot) {
    case 'motors':
      return { x: at(1).x, y: y0 + 0.0165 * k, z: at(1).z };
    case 'props':
      return { x: at(3).x, y: y0 + 0.026 * k, z: at(3).z };
    case 'battery':
      return { x: 0, y: y0 + 0.0675 * k, z: 0.02 * k };
    case 'arms':
      return { x: at(0).x * 0.55, y: y0, z: at(0).z * 0.55 };
    case 'guard':
      return { x: at(2).x * 1.04, y: y0, z: at(2).z * 1.04 };
    case 'video':
      return { x: 0.015 * k, y: y0 + 0.012 * k, z: -0.04 * k };
    case 'aerial':
      return { x: 0, y: y0 + 0.097 * k, z: bodyL * 0.52 + 0.02 * k };
    case 'avionics':
      return { x: -0.021 * k, y: y0 + 0.016 * k, z: 0.005 * k };
    case 'payload':
      return { x: 0, y: y0 + 0.034 * k, z: -bodyL / 2 + 0.016 * k };
  }
}

/** How big a model is, for whoever frames it: reach from the centre, and how far it goes below and above the centre of mass (m). */
export function modelExtent(params: QuadParams, look: QuadLook | undefined): { reach: number; belly: number; feet: number; top: number } {
  if (!look) {
    const m0 = params.motors[0]!;
    const arm = Math.hypot(m0.x, m0.z);
    const k = arm / 0.1125;
    return { reach: arm + params.propDiameter / 2, belly: -0.0325 * k, feet: -0.0325 * k, top: 0.07 * k };
  }
  const L = layoutOf(params, look);
  return { reach: L.reach, belly: L.f.bodyY + L.belly, feet: L.f.bodyY + L.feet, top: L.f.bodyY + L.top };
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const ROD = new THREE.Vector3();

export class QuadModel {
  readonly group = new THREE.Group();
  /** Where the FPV camera sits, in the body frame. Rotate about X for uptilt. */
  readonly cameraMount = new THREE.Group();
  private readonly props: THREE.Group[] = [];
  private readonly blades: THREE.Mesh[] = [];
  private readonly discs: THREE.Mesh[] = [];
  private readonly spins: number[] = [];
  private bladeMat!: THREE.MeshStandardMaterial;
  private led!: THREE.MeshStandardMaterial;
  /** Meshes that sit in front of the lens and are hidden in FPV. */
  private readonly nose: THREE.Object3D[] = [];
  private readonly all: THREE.Mesh[] = [];
  private readonly maxOmega: number;
  /** Blades that have snapped off (by index into `blades`). */
  private readonly broken: boolean[] = [];
  private damage = 0;
  private damageSeed = -1;
  /** Every material of this model, with whether it was see-through to begin with. */
  private readonly mats: { m: THREE.MeshStandardMaterial; clear: boolean }[] = [];
  /** 1 in the air; less the deeper the model is under water. */
  private sunk = 1;
  /** What was drawn for each slot of a build, with the scale it was drawn at: for the workshop's flourish. */
  private readonly parts = new Map<SlotId, { o: THREE.Object3D; s: THREE.Vector3 }[]>();
  private pulsed: SlotId | null = null;
  private readonly ghost: boolean;
  /** The body group, and the slot that what is being added belongs to. */
  private body!: THREE.Group;
  private slot: SlotId | null = null;

  constructor(params: QuadParams, opts: QuadModelOptions = {}) {
    this.maxOmega = params.maxOmega;
    this.ghost = opts.ghost ?? false;
    const accent = opts.accent ?? opts.look?.accent ?? 0x19c8ff;
    if (opts.look) this.buildLook(params, opts.look, accent);
    else this.buildPlain(params, accent);
  }

  private std(o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial(o);
    this.mats.push({ m, clear: this.ghost || o.transparent === true });
    if (this.ghost) {
      m.transparent = true;
      m.opacity = 0.32;
      m.depthWrite = false;
      m.color.lerp(new THREE.Color(0x8fe6ff), 0.75);
      m.emissive.setHex(0x1a6f8f);
      m.emissiveIntensity = 0.6;
      m.map = null;
    }
    return m;
  }

  private add(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.body): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = !this.ghost;
    mesh.receiveShadow = !this.ghost;
    parent.add(mesh);
    this.all.push(mesh);
    if (this.slot && parent === this.body) this.note(mesh);
    return mesh;
  }

  /** Remember an object as part of the slot being built. */
  private note(o: THREE.Object3D): void {
    if (!this.slot) return;
    let list = this.parts.get(this.slot);
    if (!list) {
      list = [];
      this.parts.set(this.slot, list);
    }
    list.push({ o, s: new THREE.Vector3() });
  }

  /** A thin cylinder from one point to another. */
  private rod(mat: THREE.Material, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, sides = 6): THREE.Mesh {
    ROD.set(bx - ax, by - ay, bz - az);
    const len = ROD.length();
    const mesh = this.add(new THREE.CylinderGeometry(r, r, len, sides), mat, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    mesh.quaternion.setFromUnitVectors(Y_AXIS, ROD.normalize());
    return mesh;
  }

  // ------------------------------------------------------------------ the plain airframe

  /** The airframe as the flight school flies it: every dimension scaled from the motor spacing, so the whoop preset gets a small one. */
  private buildPlain(params: QuadParams, accent: number): void {
    const std = (o: THREE.MeshStandardMaterialParameters) => this.std(o);
    const carbon = std({ map: carbonTexture(), roughness: 0.38, metalness: 0.25, color: 0xffffff });
    const alu = std({ color: 0x9aa0a8, roughness: 0.32, metalness: 0.9 });
    const dark = std({ color: 0x18191c, roughness: 0.6, metalness: 0.3 });
    const copper = std({ color: 0xb46a32, roughness: 0.45, metalness: 0.8 });
    const lipo = std({ color: 0x23262c, roughness: 0.55, metalness: 0.1 });
    const label = std({ color: accent, roughness: 0.5, metalness: 0.1 });
    const lens = std({ color: 0x06080c, roughness: 0.08, metalness: 0.2 });
    this.bladeMat = std({ color: accent, roughness: 0.42, metalness: 0.05, side: THREE.DoubleSide, transparent: true });
    this.led = std({ color: 0x111111, emissive: 0xff2a1a, emissiveIntensity: 2.5 });

    const m0 = params.motors[0]!;
    const arm = Math.hypot(m0.x, m0.z);
    const k = arm / 0.1125; // 1.0 for a 225 mm 5-inch
    const propR = params.propDiameter / 2;
    // The physics origin is the centre of mass; the frame's underside sits about 3 cm below it.
    const body = new THREE.Group();
    body.position.y = -0.03 * k;
    this.group.add(body);
    this.body = body;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = body) => this.add(geo, mat, x, y, z, parent);

    // Arms: one plate per motor from the centre.
    for (const m of params.motors) {
      const len = Math.hypot(m.x, m.z);
      const a = add(new THREE.BoxGeometry(0.02 * k, 0.005 * k, len), carbon, m.x / 2, 0, m.z / 2);
      a.rotation.y = Math.atan2(m.x, m.z);
    }
    // Body plates and standoffs.
    const bodyL = 0.15 * k;
    const bodyW = 0.042 * k;
    add(new THREE.BoxGeometry(bodyW, 0.003 * k, bodyL), carbon, 0, 0.004 * k, 0);
    add(new THREE.BoxGeometry(bodyW, 0.003 * k, bodyL), carbon, 0, 0.032 * k, 0);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 0, 1]) {
        add(new THREE.CylinderGeometry(0.0028 * k, 0.0028 * k, 0.028 * k, 8), alu, sx * bodyW * 0.42, 0.018 * k, sz * bodyL * 0.44);
      }
    }
    // Flight stack and VTX.
    add(new THREE.BoxGeometry(0.034 * k, 0.016 * k, 0.034 * k), dark, 0, 0.016 * k, 0.005 * k);
    add(new THREE.BoxGeometry(0.03 * k, 0.008 * k, 0.03 * k), copper, 0, 0.012 * k, -0.04 * k);
    // Battery on top with strap and a coloured label.
    const batL = 0.078 * k;
    add(new THREE.BoxGeometry(0.037 * k, 0.033 * k, batL), lipo, 0, 0.051 * k, 0.006 * k);
    add(new THREE.BoxGeometry(0.0372 * k, 0.02 * k, batL * 0.55), label, 0, 0.051 * k, 0.006 * k);
    add(new THREE.BoxGeometry(0.04 * k, 0.036 * k, 0.016 * k), dark, 0, 0.051 * k, 0.006 * k);
    // Antenna tube and rear LED bar.
    const ant = add(new THREE.CylinderGeometry(0.0016 * k, 0.0016 * k, 0.085 * k, 6), dark, 0, 0.06 * k, bodyL * 0.52);
    ant.rotation.x = 0.5;
    add(new THREE.BoxGeometry(0.036 * k, 0.006 * k, 0.003 * k), this.led, 0, 0.018 * k, bodyL * 0.5);
    // Camera pod at the nose.
    const pod = add(new THREE.BoxGeometry(0.03 * k, 0.03 * k, 0.022 * k), dark, 0, 0.02 * k, -bodyL * 0.5 - 0.006 * k);
    const glass = add(new THREE.CylinderGeometry(0.009 * k, 0.011 * k, 0.012 * k, 16), lens, 0, 0.02 * k, -bodyL * 0.5 - 0.022 * k);
    glass.rotation.x = Math.PI / 2;
    this.nose.push(pod, glass);
    this.cameraMount.position.set(0, 0.022 * k, -bodyL * 0.5 - 0.03 * k);
    body.add(this.cameraMount);

    // Motors and props.
    const blade = bladeGeometry(propR);
    const disc = sharedDisc();
    for (const m of params.motors) {
      add(new THREE.CylinderGeometry(0.0145 * k, 0.0145 * k, 0.008 * k, 20), dark, m.x, 0.0065 * k, m.z);
      add(new THREE.CylinderGeometry(0.0138 * k, 0.0145 * k, 0.012 * k, 20), alu, m.x, 0.0165 * k, m.z);
      add(new THREE.CylinderGeometry(0.0125 * k, 0.0125 * k, 0.0125 * k, 20), copper, m.x, 0.016 * k, m.z).scale.set(1.02, 0.6, 1.02);
      const hub = new THREE.Group();
      hub.position.set(m.x, 0.026 * k, m.z);
      body.add(hub);
      add(new THREE.CylinderGeometry(0.006 * k, 0.006 * k, 0.007 * k, 12), alu, 0, 0, 0, hub);
      for (let b = 0; b < 3; b++) {
        const mesh = add(blade, this.bladeMat, 0, 0, 0, hub);
        mesh.rotation.y = (b / 3) * Math.PI * 2;
        // Blades are mirrored for the opposite rotation so the pitch faces the right way.
        if (m.spin < 0) mesh.scale.z = -1;
        this.blades.push(mesh);
        this.broken.push(false);
      }
      const d = new THREE.Mesh(
        new THREE.CircleGeometry(propR, 40),
        new THREE.MeshBasicMaterial({
          map: disc,
          color: accent,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: true,
        }),
      );
      d.rotation.x = -Math.PI / 2;
      d.position.set(m.x, 0.027 * k, m.z);
      d.renderOrder = 3;
      body.add(d);
      this.discs.push(d);
      this.props.push(hub);
      this.spins.push(m.spin);
    }
  }

  // ------------------------------------------------------------------ a build

  private buildLook(params: QuadParams, look: QuadLook, accent: number): void {
    const L = layoutOf(params, look);
    const f = L.f;
    const std = (o: THREE.MeshStandardMaterialParameters) => this.std(o);
    const carbon = std({ map: carbonTexture(), roughness: 0.38, metalness: 0.25, color: 0xffffff });
    const alu = std({ color: 0x9aa0a8, roughness: 0.32, metalness: 0.9 });
    const dark = std({ color: 0x18191c, roughness: 0.6, metalness: 0.3 });
    const copper = std({ color: 0xb46a32, roughness: 0.45, metalness: 0.8 });
    const lipo = std({ color: 0x23262c, roughness: 0.55, metalness: 0.1 });
    const label = std({ color: accent, roughness: 0.5, metalness: 0.1 });
    const lens = std({ color: 0x06080c, roughness: 0.08, metalness: 0.2 });
    // Moulded plastic: ducts, guards, skids, mounts.
    const plastic = std({ color: 0x2b2f36, roughness: 0.72, metalness: 0.05, side: THREE.DoubleSide });
    const pale = std({ color: 0xd9dde1, roughness: 0.5, metalness: 0.05 });
    this.bladeMat = std({ color: accent, roughness: 0.42, metalness: 0.05, side: THREE.DoubleSide, transparent: true });
    this.led = std({ color: 0x111111, emissive: 0xff2a1a, emissiveIntensity: 2.5 });

    const body = new THREE.Group();
    body.position.y = f.bodyY;
    this.group.add(body);
    this.body = body;
    const box = (w: number, h: number, l: number) => new THREE.BoxGeometry(w, h, l);
    const cyl = (r: number, h: number, sides = 12, rTop = r) => new THREE.CylinderGeometry(rTop, r, h, sides);

    // ----- arms
    this.slot = 'arms';
    for (const m of params.motors) {
      const a = this.add(box(L.armW, L.armT, L.arm), L.whoop ? plastic : carbon, m.x / 2, 0, m.z / 2);
      a.rotation.y = Math.atan2(m.x, m.z);
    }
    this.slot = null;

    // ----- centre section
    if (L.whoop) {
      // One board carries everything; a canopy covers the camera.
      this.slot = 'avionics';
      this.add(box(0.027, 0.0016, 0.027), dark, 0, f.plateHi, 0);
      this.add(box(0.008, 0.002, 0.008), copper, -0.006, f.plateHi + 0.0018, 0.004);
      this.slot = 'video';
      this.add(box(L.vtx.w, L.vtx.h, L.vtx.l), look.video === 'digital' ? pale : copper, 0.004, L.vtx.y, L.vtx.z);
      this.slot = null;
      const canopy = this.add(new THREE.SphereGeometry(0.013, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), label, 0, f.plateHi + 0.001, -0.004);
      canopy.scale.set(1, 0.95, 1.25);
      const glass = this.add(cyl(0.0035, 0.006, 12, 0.0042), lens, 0, f.plateHi + 0.007, -0.019);
      glass.rotation.x = Math.PI / 2 - 0.35;
      this.nose.push(canopy, glass);
      this.cameraMount.position.set(0, f.plateHi + 0.008, -0.024);
      this.add(box(0.012, 0.002, 0.002), this.led, 0, f.plateHi + 0.002, 0.0135);
    } else {
      this.add(box(f.bodyW, f.plateT, f.bodyL), carbon, 0, f.plateLo, 0);
      this.add(box(f.bodyW, f.plateT, f.bodyL), carbon, 0, f.plateHi, 0);
      const gap = f.plateHi - f.plateLo;
      for (const sx of [-1, 1]) for (const sz of [-1, 0, 1]) this.add(cyl(0.0028, gap, 8), alu, sx * f.bodyW * 0.42, (f.plateLo + f.plateHi) / 2, sz * f.bodyL * 0.44);
      this.slot = 'avionics';
      this.add(box(Math.min(0.034, f.bodyW * 0.82), Math.min(0.016, gap * 0.62), 0.034), dark, 0, L.stackY, L.stackZ);
      this.slot = 'video';
      this.add(box(L.vtx.w, L.vtx.h, L.vtx.l), look.video === 'digital' ? pale : copper, 0, L.vtx.y, L.vtx.z);
      if (look.video === 'digital') this.add(box(L.vtx.w * 0.6, 0.002, L.vtx.l * 0.6), dark, 0, L.vtx.y + L.vtx.h / 2 + 0.001, L.vtx.z);
      this.slot = null;
      // Rear light and the camera pod at the nose.
      this.add(box(f.bodyW * 0.86, 0.006, 0.003), this.led, 0, (f.plateLo + f.plateHi) / 2, f.bodyL * 0.5);
      const podY = Math.min(0.02, (f.plateLo + f.plateHi) / 2 + 0.002);
      const pod = this.add(box(f.pod, Math.min(f.pod, gap + 0.004), 0.022), dark, 0, podY, -f.bodyL * 0.5 - 0.006);
      const glass = this.add(cyl(0.011 * (f.pod / 0.03), 0.012, 16, 0.009 * (f.pod / 0.03)), lens, 0, podY, -f.bodyL * 0.5 - 0.022);
      glass.rotation.x = Math.PI / 2;
      this.nose.push(pod, glass);
      this.cameraMount.position.set(0, podY + 0.002, -f.bodyL * 0.5 - 0.03);
    }
    body.add(this.cameraMount);

    // ----- pack
    this.slot = 'battery';
    if (look.pack.chem === 'liion') {
      // Round cells in clear wrap: rows of them, end caps showing.
      const cell = std({ color: 0x1f6f86, roughness: 0.35, metalness: 0.25 });
      const rows = Math.max(1, Math.round(L.packH / 0.02));
      const d = L.packH / rows;
      const across = Math.max(1, Math.round(L.packW / d));
      const along = Math.max(1, Math.round(L.packL / 0.072));
      const len = L.packL / along;
      const cellGeo = cyl(d * 0.48, len * 0.94, 12);
      const capGeo = cyl(d * 0.3, len * 0.985, 8);
      for (let a = 0; a < along; a++) {
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < across; c++) {
            const x = (c - (across - 1) / 2) * (L.packW / across);
            const y = L.packY + (r - (rows - 1) / 2) * d;
            const z = L.packZ + (a - (along - 1) / 2) * len;
            this.add(cellGeo, cell, x, y, z).rotation.x = Math.PI / 2;
            this.add(capGeo, alu, x, y, z).rotation.x = Math.PI / 2;
          }
        }
      }
      for (const s of [-0.28, 0.28]) this.add(box(L.packW + 0.003, L.packH + 0.003, 0.012), dark, 0, L.packY, L.packZ + s * L.packL);
    } else {
      this.add(box(L.packW, L.packH, L.packL), lipo, 0, L.packY, L.packZ);
      this.add(box(L.packW + 0.0002, L.packH * 0.6, L.packL * 0.55), label, 0, L.packY, L.packZ);
      if (L.whoop) {
        // The cell slides into a holder under the frame.
        for (const s of [-0.22, 0.22]) this.add(box(L.packW + 0.003, L.packH + 0.002, 0.004), plastic, 0, L.packY, L.packZ + s * L.packL);
      } else {
        this.add(box(L.packW + 0.003, L.packH + 0.003, 0.016), dark, 0, L.packY, L.packZ);
      }
    }
    this.slot = null;

    // ----- aerial
    this.slot = 'aerial';
    {
      const a = L.aerial;
      const mush = look.aerial === 'omni';
      const pair = look.video === 'digital' && !L.whoop;
      const r = L.whoop ? 0.0006 : 0.0016;
      const one = (x: number, splay: number, len: number) => {
        const tx = x + Math.sin(splay) * len * 0.55;
        const ty = a.y + Math.cos(a.lean) * len;
        const tz = a.z + Math.sin(a.lean) * len;
        this.rod(dark, x, a.y, a.z, tx, ty, tz, r);
        if (mush) {
          const cap = this.add(cyl(0.0095, 0.009, 14, 0.0085), label, tx, ty + 0.003, tz);
          const dome = this.add(new THREE.SphereGeometry(0.0085, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), label, tx, ty + 0.0075, tz);
          cap.scale.set(1, 1, 1);
          dome.scale.set(1, 0.55, 1);
        } else if (pair) {
          this.add(cyl(0.0026, 0.012, 8), pale, tx, ty, tz).quaternion.setFromUnitVectors(Y_AXIS, ROD.set(tx - x, ty - a.y, tz - a.z).normalize());
        }
      };
      if (pair) {
        // A digital transmitter has two aerials, splayed.
        one(a.x - 0.008, -0.5, a.len * (mush ? 1 : 0.6));
        one(a.x + 0.008, 0.5, a.len * (mush ? 1 : 0.6));
      } else {
        one(a.x, 0, a.len);
      }
    }
    this.slot = null;

    // ----- GPS: a puck on a mast, behind and clear of the carbon
    if (look.gps && !L.whoop) {
      this.slot = 'avionics';
      const g = L.gps;
      this.add(box(0.014, 0.004, 0.02), plastic, g.x, L.deckY - 0.001, g.z - 0.006);
      this.rod(dark, g.x, L.deckY, g.z, g.x, g.y - 0.003, g.z, 0.0022, 8);
      this.add(cyl(0.012, 0.006, 16), pale, g.x, g.y, g.z);
      this.add(cyl(0.0125, 0.002, 16), dark, g.x, g.y - 0.004, g.z);
      this.slot = null;
    }

// ----- flow sensor and rangefinder: a small module under the frame, looking down
    if (look.flow && !L.whoop) {
      this.slot = 'avionics';
      const fy = L.belly - 0.004;
      this.add(box(0.02, 0.007, 0.026), plastic, 0, fy, L.stackZ);
      // Its two eyes: the flow camera and the rangefinder's window.
      this.add(cyl(0.0042, 0.003, 12), lens, -0.004, fy - 0.004, L.stackZ - 0.006);
      this.add(cyl(0.0032, 0.003, 12), lens, 0.004, fy - 0.004, L.stackZ + 0.006);
      this.slot = null;
    }

        // ----- payload
    this.slot = 'payload';
    if (look.payload === 'cam' || look.payload === 'camFull') {
      const p = L.pay;
      const tilt = 0.32;
      const holder = new THREE.Group();
      holder.position.set(0, p.y, p.z);
      holder.rotation.x = tilt;
      body.add(holder);
      this.note(holder);
      this.add(box(p.w, p.h, p.l), dark, 0, 0, 0, holder);
      const big = look.payload === 'camFull';
      const eye = this.add(cyl(big ? 0.012 : 0.008, 0.006, 16, big ? 0.0105 : 0.007), lens, big ? -p.w * 0.22 : 0, big ? p.h * 0.12 : 0, -p.l / 2 - 0.003, holder);
      eye.rotation.x = Math.PI / 2;
      this.add(box(p.w * 0.3, p.h * 0.16, 0.001), label, big ? p.w * 0.22 : 0, -p.h * 0.3, -p.l / 2 - 0.0006, holder);
      // The printed mount it sits in.
      this.add(box(p.w * 0.8, 0.006, p.l + 0.006), plastic, 0, L.deckY + 0.003, p.z);
    } else if (look.payload === 'hook') {
      const p = L.pay;
      this.add(box(p.w, p.h, p.l), plastic, 0, p.y, p.z);
      this.rod(alu, 0, p.y, p.z, 0, p.y - L.hookLen + 0.008, p.z, 0.0009, 5);
      const hook = this.add(new THREE.TorusGeometry(0.008, 0.0016, 6, 14, Math.PI * 1.45), alu, 0, p.y - L.hookLen, p.z);
      hook.rotation.z = Math.PI * 0.8;
      hook.rotation.y = Math.PI / 2;
    }
    this.slot = null;

    // ----- motors, props, and what goes round them
    const blade = bladeGeometry(L.propR, Math.max(0.55, Math.min(1.4, look.pitchRatio / 0.843)), Math.pow(3 / Math.max(2, look.blades), 0.3));
    const disc = sharedDisc();
    const baseGeo = cyl(L.rBell, L.hBase, 20);
    const bellGeo = cyl(L.rBell, L.hBell, 20, L.rBell * 0.95);
    const windGeo = cyl(L.rBell * 0.86, L.hBell, 20);
    const hubGeo = cyl(0.006 * L.ms, 0.007 * L.ms, 12);
    const ringGeo = L.ringR > 0 ? (look.ducts ? new THREE.CylinderGeometry(L.ringR, L.ringR, L.ringH, 36, 1, true) : new THREE.TorusGeometry(L.ringR, 0.003, 6, 36)) : null;
    const lipGeo = look.ducts ? new THREE.TorusGeometry(L.ringR, L.whoop ? 0.0009 : 0.0022, 6, 36) : null;
    const skidGeo = look.guards === 'bumpers' ? box(0.012, -L.feet - L.armT / 2, 0.012) : null;
    for (let i = 0; i < params.motors.length; i++) {
      const m = params.motors[i]!;
      this.slot = 'motors';
      this.add(baseGeo, dark, m.x, L.yBase, m.z);
      this.add(bellGeo, alu, m.x, L.yBell, m.z);
      this.add(windGeo, copper, m.x, L.yBell - L.hBell * 0.04, m.z).scale.set(1.02, 0.6, 1.02);
      this.slot = null;

      const hub = new THREE.Group();
      hub.position.set(m.x, L.hubY, m.z);
      body.add(hub);
      this.slot = 'props';
      this.note(hub);
      this.slot = null;
      this.add(hubGeo, alu, 0, 0, 0, hub);
      for (let b = 0; b < look.blades; b++) {
        const mesh = this.add(blade, this.bladeMat, 0, 0, 0, hub);
        mesh.rotation.y = (b / look.blades) * Math.PI * 2;
        // Blades are mirrored for the opposite rotation so the pitch faces the right way.
        if (m.spin < 0) mesh.scale.z = -1;
        this.blades.push(mesh);
        this.broken.push(false);
      }
      const d = new THREE.Mesh(
        new THREE.CircleGeometry(L.propR, 40),
        new THREE.MeshBasicMaterial({ map: disc, color: accent, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: true }),
      );
      d.rotation.x = -Math.PI / 2;
      d.position.set(m.x, L.hubY + 0.001, m.z);
      d.renderOrder = 3;
      body.add(d);
      this.discs.push(d);
      this.props.push(hub);
      this.spins.push(m.spin);

      // Away from the centre, and across the arm.
      const ox = m.x / L.arm;
      const oz = m.z / L.arm;
      this.slot = 'guard';
      if (ringGeo && look.ducts) {
        this.add(ringGeo, plastic, m.x, L.ringY, m.z);
        this.add(lipGeo!, L.whoop ? plastic : label, m.x, L.ringY + L.ringH / 2, m.z).rotation.x = Math.PI / 2;
        this.add(lipGeo!, plastic, m.x, L.ringY - L.ringH / 2, m.z).rotation.x = Math.PI / 2;
        // Struts from the motor mount out to the duct.
        for (const a of [0.9, 2.2, -0.9, -2.2]) {
          const c = Math.cos(a);
          const s = Math.sin(a);
          const dx = ox * c - oz * s;
          const dz = ox * s + oz * c;
          this.rod(plastic, m.x + dx * L.rBell, 0, m.z + dz * L.rBell, m.x + dx * L.ringR, L.ringY - L.ringH * 0.4, m.z + dz * L.ringR, L.whoop ? 0.0009 : 0.0022, 5);
        }
      } else if (ringGeo) {
        this.add(ringGeo, label, m.x, L.ringY, m.z).rotation.x = Math.PI / 2;
        // Three spokes from under the motor up to the ring.
        for (const a of [0, 2.2, -2.2]) {
          const c = Math.cos(a);
          const s = Math.sin(a);
          const dx = ox * c - oz * s;
          const dz = ox * s + oz * c;
          this.rod(plastic, m.x + dx * L.rBell * 0.9, 0, m.z + dz * L.rBell * 0.9, m.x + dx * L.ringR, L.ringY, m.z + dz * L.ringR, 0.0022, 5);
        }
      }
      if (skidGeo) {
        this.add(skidGeo, plastic, m.x, (L.feet - L.armT / 2) / 2, m.z);
        this.add(box(0.018, 0.003, 0.018), plastic, m.x, L.feet + 0.0015, m.z);
        // A bumper on the end of the arm.
        const tip = this.add(box(L.armW + 0.006, L.armT + 0.007, 0.012), label, m.x + ox * (L.rBell + 0.006), 0, m.z + oz * (L.rBell + 0.006));
        tip.rotation.y = Math.atan2(m.x, m.z);
      }
      this.slot = null;
    }

    // A cinewhoop's ducts are one piece: beams join each to the next.
    if (look.ducts && !L.whoop) {
      this.slot = 'guard';
      const ms = params.motors;
      for (let i = 0; i < ms.length; i++) {
        for (let j = i + 1; j < ms.length; j++) {
          const a = ms[i]!;
          const b = ms[j]!;
          // Neighbours share a side of the frame; the two diagonals do not.
          if (Math.sign(a.x) !== Math.sign(b.x) && Math.sign(a.z) !== Math.sign(b.z)) continue;
          const dist = Math.hypot(b.x - a.x, b.z - a.z);
          const span = dist - 2 * L.ringR + 0.004;
          if (span <= 0.002) continue;
          const beam = this.add(box(0.012, L.ringH * 0.7, span), plastic, (a.x + b.x) / 2, L.ringY, (a.z + b.z) / 2);
          beam.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
        }
      }
      this.slot = null;
    }

    for (const list of this.parts.values()) for (const p of list) p.s.copy(p.o.scale);
  }

  // ------------------------------------------------------------------ after it is built

  /** Hide the parts that would sit inside the camera in first-person view. */
  setFirstPerson(on: boolean): void {
    for (const o of this.nose) o.visible = !on;
  }

  setShadows(on: boolean): void {
    for (const m of this.all) m.castShadow = on;
  }

  /**
   * The workshop's flourish: swell the parts of one slot. `amount` 0 puts
   * everything back. Only a model built from a look knows its slots.
   */
  setPulse(slot: SlotId | null, amount: number): void {
    if (this.pulsed && (this.pulsed !== slot || amount <= 0)) {
      for (const p of this.parts.get(this.pulsed) ?? []) p.o.scale.copy(p.s);
      this.pulsed = null;
    }
    if (!slot || amount <= 0) return;
    const list = this.parts.get(slot);
    if (!list) return;
    this.pulsed = slot;
    for (const p of list) p.o.scale.copy(p.s).multiplyScalar(1 + amount);
  }

  /** Slots this model drew something for. */
  hasSlot(slot: SlotId): boolean {
    return (this.parts.get(slot)?.length ?? 0) > 0;
  }

  /** Free what this model made. The carbon weave and the prop disc are shared and stay. */
  dispose(): void {
    const geos = new Set<THREE.BufferGeometry>();
    for (const m of this.all) geos.add(m.geometry);
    for (const d of this.discs) {
      geos.add(d.geometry);
      (d.material as THREE.Material).dispose();
    }
    for (const g of geos) g.dispose();
    for (const { m } of this.mats) m.dispose();
    this.group.removeFromParent();
  }

  /**
   * The model is `depth` metres under the surface of the lake (0 or less: not
   * at all). Water is drawn before it and the model is laid over the top,
   * fainter the deeper it is, which is how a thing sinking out of sight looks
   * from above.
   */
  setSubmerged(depth: number): void {
    const k = depth <= 0 ? 1 : Math.max(0, Math.min(1, Math.exp(-depth * 1.1) * 0.85));
    if (k === this.sunk) return;
    const was = this.sunk;
    this.sunk = k;
    for (const { m, clear } of this.mats) {
      if (m === this.bladeMat) continue;
      m.opacity = clear ? Math.min(m.opacity, 1) : k;
      if (!clear && (was === 1) !== (k === 1)) {
        m.transparent = k < 1;
        m.depthWrite = k === 1;
        m.needsUpdate = true;
      }
    }
    if ((was === 1) !== (k === 1)) for (const mesh of this.all) mesh.renderOrder = k < 1 ? 2 : 0;
  }

  /**
   * Show what a crash did to the props. `level` 0 = intact, 1 = wrecked: blades
   * snapped off, the ones left bent, a prop knocked askew. `seed` picks which,
   * so the same crash always looks the same.
   */
  setDamage(level: number, seed = 0): void {
    const d = Math.max(0, Math.min(1, level));
    if (d === this.damage && seed === this.damageSeed) return;
    this.damage = d;
    this.damageSeed = seed;
    let a = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
    const rnd = (): number => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < this.blades.length; i++) {
      const b = this.blades[i]!;
      const gone = d > 0 && rnd() < d * 0.8;
      const bend = rnd();
      this.broken[i] = gone;
      // A blade that stayed on is folded up or down at the root.
      b.rotation.z = !gone && d > 0 && bend < d * 0.9 ? (bend < d * 0.45 ? 1 : -1) * (0.35 + bend * 1.1) : 0;
    }
    for (let i = 0; i < this.props.length; i++) {
      const hub = this.props[i]!;
      const tilt = rnd();
      const dir = rnd() * 6.283;
      const lean = d > 0.5 && tilt < d * 0.7 ? 0.25 + tilt * 0.5 : 0;
      hub.rotation.x = Math.cos(dir) * lean;
      hub.rotation.z = Math.sin(dir) * lean;
    }
    // At least one blade has to go for a crash to read as one.
    if (d > 0.25 && !this.broken.some((x) => x) && this.broken.length > 0) this.broken[Math.floor(rnd() * this.broken.length)] = true;
  }

  /**
   * @param propAngle rotor angles from the physics (rad)
   * @param motorOmega rotor speeds (rad/s)
   */
  update(propAngle: ArrayLike<number>, motorOmega: ArrayLike<number>, armed: boolean, time: number): void {
    let meanBlur = 0;
    for (let i = 0; i < this.props.length; i++) {
      const w = Math.abs(motorOmega[i] ?? 0);
      // Above a few hundred rad/s individual blades are a blur on any display.
      const blur = Math.min(1, Math.max(0, (w - 120) / 500));
      meanBlur += blur;
      this.props[i]!.rotation.y = propAngle[i] ?? 0;
      (this.discs[i]!.material as THREE.MeshBasicMaterial).opacity = blur * (0.16 + 0.12 * Math.min(1, w / this.maxOmega));
    }
    meanBlur /= Math.max(1, this.props.length);
    this.bladeMat.opacity = (1 - meanBlur * 0.93) * this.sunk;
    for (let i = 0; i < this.blades.length; i++) this.blades[i]!.visible = meanBlur < 0.995 && !this.broken[i];
    // Rear LED: solid when armed, slow blink when disarmed.
    this.led.emissiveIntensity = armed ? 3 : Math.sin(time * 6) > 0 ? 2.2 : 0.15;
  }
}
