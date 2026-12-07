/**
 * The quadcopter, built from primitives to the airframe's real dimensions:
 * carbon X frame, motors, three-blade props, flight stack, battery, camera.
 *
 * Body frame matches the physics: +X right, +Y up, -Z forward.
 */

import * as THREE from 'three';
import type { QuadParams } from '../sim/params';
import type { QuadLook, SlotId } from '../sim/parts';
import { discTexture } from './textures';

function carbonTexture(): THREE.CanvasTexture {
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
  return t;
}

function bladeGeometry(radius: number): THREE.BufferGeometry {
  // One blade along +X: a twisted, tapered strip.
  const segs = 8;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const r = radius * (0.14 + 0.86 * t);
    const chord = radius * (0.11 + 0.16 * Math.sin(Math.min(1, t * 1.15) * Math.PI) ** 0.8) * (1 - 0.55 * t * t);
    const twist = 0.62 - 0.45 * t;
    const dy = Math.sin(twist) * chord * 0.5;
    const dz = Math.cos(twist) * chord * 0.5;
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

/**
 * CONTRACT (stub): where a slot's part sits on the model, in the body frame
 * (m), for the workshop's callouts and its camera. To be made true to the
 * model that is drawn.
 */
export function slotAnchor(params: QuadParams, _look: QuadLook | undefined, slot: SlotId): { x: number; y: number; z: number } {
  const m = params.motors[1]!;
  switch (slot) {
    case 'motors':
      return { x: m.x, y: 0, z: m.z };
    case 'props':
      return { x: -m.x, y: 0.02, z: m.z };
    case 'battery':
      return { x: 0, y: 0.04, z: 0 };
    default:
      return { x: 0, y: 0, z: 0 };
  }
}

export class QuadModel {
  readonly group = new THREE.Group();
  /** Where the FPV camera sits, in the body frame. Rotate about X for uptilt. */
  readonly cameraMount = new THREE.Group();
  private readonly props: THREE.Group[] = [];
  private readonly blades: THREE.Mesh[] = [];
  private readonly discs: THREE.Mesh[] = [];
  private readonly spins: number[] = [];
  private readonly bladeMat: THREE.MeshStandardMaterial;
  private readonly led: THREE.MeshStandardMaterial;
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

  constructor(params: QuadParams, opts: QuadModelOptions = {}) {
    this.maxOmega = params.maxOmega;
    const accent = opts.accent ?? opts.look?.accent ?? 0x19c8ff;
    const ghost = opts.ghost ?? false;
    const std = (o: THREE.MeshStandardMaterialParameters) => {
      const m = new THREE.MeshStandardMaterial(o);
      this.mats.push({ m, clear: ghost || o.transparent === true });
      if (ghost) {
        m.transparent = true;
        m.opacity = 0.32;
        m.depthWrite = false;
        m.color.lerp(new THREE.Color(0x8fe6ff), 0.75);
        m.emissive.setHex(0x1a6f8f);
        m.emissiveIntensity = 0.6;
        m.map = null;
      }
      return m;
    };
    const carbon = std({ map: carbonTexture(), roughness: 0.38, metalness: 0.25, color: 0xffffff });
    const alu = std({ color: 0x9aa0a8, roughness: 0.32, metalness: 0.9 });
    const dark = std({ color: 0x18191c, roughness: 0.6, metalness: 0.3 });
    const copper = std({ color: 0xb46a32, roughness: 0.45, metalness: 0.8 });
    const lipo = std({ color: 0x23262c, roughness: 0.55, metalness: 0.1 });
    const label = std({ color: accent, roughness: 0.5, metalness: 0.1 });
    const lens = std({ color: 0x06080c, roughness: 0.08, metalness: 0.2 });
    this.bladeMat = std({ color: accent, roughness: 0.42, metalness: 0.05, side: THREE.DoubleSide, transparent: true });
    this.led = std({ color: 0x111111, emissive: 0xff2a1a, emissiveIntensity: 2.5 });

    // Scale every dimension from the motor spacing, so the whoop preset gets a whoop.
    const m0 = params.motors[0]!;
    const arm = Math.hypot(m0.x, m0.z);
    const k = arm / 0.1125; // 1.0 for a 225 mm 5-inch
    const propR = params.propDiameter / 2;
    // The physics origin is the centre of mass; the frame's underside sits about 3 cm below it.
    const body = new THREE.Group();
    body.position.y = -0.03 * k;
    this.group.add(body);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = body) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = !ghost;
      mesh.receiveShadow = !ghost;
      parent.add(mesh);
      this.all.push(mesh);
      return mesh;
    };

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
    const disc = discTexture();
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

  /** Hide the parts that would sit inside the camera in first-person view. */
  setFirstPerson(on: boolean): void {
    for (const o of this.nose) o.visible = !on;
  }

  setShadows(on: boolean): void {
    for (const m of this.all) m.castShadow = on;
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
