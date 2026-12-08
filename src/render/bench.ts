/**
 * The workshop's bench: one drone on a turntable, close up, on a plain deck
 * set down in the field. The sun and sky that light a flight light it here.
 *
 * The drone turns (the camera does not), so the lit side is always the one
 * being looked at. A drag turns it and tips the view; left alone it turns
 * slowly by itself. Asking for a slot brings that part round to the camera
 * and moves in on it.
 */

import * as THREE from 'three';
import type { QuadParams } from '../sim/params';
import type { QuadLook, SlotId } from '../sim/parts';
import { QuadModel, modelExtent, slotAnchor } from './quadModel';

/** Vertical field of view of the bench camera (deg): long enough that the drone is not distorted. */
export const BENCH_VFOV = 28;
/** Radius of the deck (m). */
const DECK_RADIUS = 3.4;
/** Seconds the drone stays where a drag left it before it starts to turn again. */
const HOLD_AFTER_DRAG = 4;
/** Idle turn (rad/s). */
const IDLE_TURN = 0.22;
const PULSE_TIME = 0.34;
/** Camera distance in units of the model's reach, at zoom 1. */
const FRAMING = 5.4;

function ease(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-dt * rate));
}

function wrap(a: number): number {
  return a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;
}

function deckTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5b646c';
  g.fillRect(0, 0, 512, 512);
  // A little unevenness, so it reads as a surface and not a flat colour.
  let s = 4711;
  for (let i = 0; i < 2600; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const x = (s >>> 8) % 512;
    s = (s * 1664525 + 1013904223) >>> 0;
    const y = (s >>> 8) % 512;
    g.fillStyle = (s & 1) === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    g.fillRect(x, y, 2 + ((s >>> 4) & 3), 2 + ((s >>> 6) & 3));
  }
  // One tile is 10 cm: fine lines every 2 cm, a stronger one round the edge.
  g.strokeStyle = 'rgba(20,26,32,0.22)';
  g.lineWidth = 1;
  for (let i = 1; i < 5; i++) {
    const p = Math.round((i / 5) * 512) + 0.5;
    g.beginPath();
    g.moveTo(p, 0);
    g.lineTo(p, 512);
    g.moveTo(0, p);
    g.lineTo(512, p);
    g.stroke();
  }
  g.strokeStyle = 'rgba(16,22,28,0.5)';
  g.lineWidth = 3;
  g.strokeRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export class Bench {
  /** Everything of the bench. In the scene only while the bench is shown. */
  readonly group = new THREE.Group();
  /** Centre of the drone on its stand, in the world. */
  readonly centre = new THREE.Vector3();

  private readonly pivot = new THREE.Group();
  private readonly table: THREE.Mesh;
  private readonly rim: THREE.Mesh;
  private readonly post: THREE.Mesh;
  private readonly cradle: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private model: QuadModel | null = null;
  private params: QuadParams | null = null;
  private look: QuadLook | null = null;
  private key = '';

  /** Size of what is on the bench. */
  private reach = 0.18;
  private standH = 0.08;
  private modelY = 0.1;

  private yaw = 0.7;
  private yawGoal: number | null = null;
  private elev = 0.42;
  private elevGoal: number | null = 0.42;
  private zoom = 1;
  private focus: SlotId | null = null;
  private focusK = 0;
  private sinceDrag = HOLD_AFTER_DRAG;
  private turn = 0;
  private readonly target = new THREE.Vector3();
  private dist = 1;
  private settled = false;

  private pulseSlot: SlotId | null = null;
  private pulseT = PULSE_TIME;
  private spin = 0;
  private readonly propAngle = [0, 1.1, 2.3, 0.6];
  private readonly propOmega = [0, 0, 0, 0];

  constructor() {
    const deckMap = deckTexture();
    deckMap.repeat.set(DECK_RADIUS * 20, DECK_RADIUS * 20);
    const deck = new THREE.Mesh(new THREE.CircleGeometry(DECK_RADIUS, 72), new THREE.MeshStandardMaterial({ map: deckMap, roughness: 0.86, metalness: 0.02 }));
    deck.rotation.x = -Math.PI / 2;
    deck.receiveShadow = true;
    this.group.add(deck);
    // The side of the deck, down to the ground and a bit below it for a slope.
    const side = new THREE.Mesh(new THREE.CylinderGeometry(DECK_RADIUS, DECK_RADIUS, 2.4, 72, 1, true), new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: 0.8, metalness: 0.1 }));
    side.position.y = -1.2;
    side.receiveShadow = true;
    this.group.add(side);

    const metal = new THREE.MeshStandardMaterial({ color: 0x22272d, roughness: 0.34, metalness: 0.75 });
    this.table = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 64), metal);
    this.table.castShadow = true;
    this.table.receiveShadow = true;
    this.pivot.add(this.table);
    this.rim = new THREE.Mesh(new THREE.RingGeometry(0.93, 0.985, 64), new THREE.MeshBasicMaterial({ color: 0xff6a00, toneMapped: true }));
    this.rim.rotation.x = -Math.PI / 2;
    this.pivot.add(this.rim);
    // A mark on the turntable, so that it can be seen to turn.
    const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.02, 0.1), new THREE.MeshBasicMaterial({ color: 0xff6a00, toneMapped: true }));
    // (The rim lies flat; in its own frame "up the screen" is forward on the turntable.)
    tick.position.set(0, -0.86, 0.0006);
    this.rim.add(tick);
    this.post = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.25, 1, 12), metal);
    this.post.castShadow = true;
    this.pivot.add(this.post);
    this.cradle = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.7, 1, 16), metal);
    this.cradle.castShadow = true;
    this.pivot.add(this.cradle);
    this.group.add(this.pivot);

    this.ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 40), this.ringMat);
    this.ring.renderOrder = 10;
    this.ring.visible = false;
    this.group.add(this.ring);
  }

  /** Stand the deck at a place in the world: `y` is the height of its surface. */
  place(x: number, y: number, z: number): void {
    this.group.position.set(x, y, z);
    this.group.updateMatrixWorld(true);
    this.centre.set(x, y + this.modelY, z);
  }

  get shown(): boolean {
    return this.model !== null;
  }

  /** Put a build on the stand. The same build again costs nothing. */
  show(params: QuadParams, look: QuadLook): void {
    const m0 = params.motors[0]!;
    const key = `${JSON.stringify(look)}|${m0.x}|${m0.z}|${params.propDiameter}`;
    if (key === this.key && this.model) return;
    const first = this.model === null;
    this.key = key;
    this.params = params;
    this.look = look;
    this.model?.dispose();
    const model = new QuadModel(params, { look });
    this.model = model;
    this.pivot.add(model.group);

    const e = modelExtent(params, look);
    // The stage is sized to the drone, eased, so a whoop is not lost on a five-inch turntable.
    const reach = e.reach;
    if (first) this.reach = reach;
    this.reachGoal = reach;
    this.belly = e.belly;
    this.layoutStage();
    this.ringMat.color.setHex(look.accent);
    if (first) {
      this.settled = false;
      this.focusK = this.focus ? 1 : 0;
    }
  }

  private reachGoal = 0.18;
  private belly = -0.03;

  /** Size the turntable and the stand to what is on them. */
  private layoutStage(): void {
    const r = this.reach;
    const t = 0.006;
    this.table.scale.set(r * 1.18, t, r * 1.18);
    this.table.position.y = t / 2;
    this.rim.scale.setScalar(r * 1.18);
    this.rim.position.y = t + 0.0004;
    this.standH = Math.max(0.035, r * 0.5);
    this.post.scale.set(Math.max(0.0025, r * 0.022), this.standH, Math.max(0.0025, r * 0.022));
    this.post.position.y = t + this.standH / 2;
    const cr = Math.max(0.005, r * 0.07);
    this.cradle.scale.set(cr, cr * 0.5, cr);
    this.cradle.position.y = t + this.standH - cr * 0.25;
    this.modelY = t + this.standH - this.belly;
    if (this.model) this.model.group.position.y = this.modelY;
    this.centre.set(this.group.position.x, this.group.position.y + this.modelY, this.group.position.z);
  }

  /** Take the drone off the stand and free it. */
  clear(): void {
    this.model?.dispose();
    this.model = null;
    this.key = '';
  }

  setFocus(slot: SlotId | null): void {
    if (slot === this.focus) return;
    this.focus = slot;
    if (!slot) {
      this.yawGoal = null;
      this.elevGoal = 0.42;
      return;
    }
    if (!this.params || !this.look) return;
    const a = slotAnchor(this.params, this.look, slot);
    const off = Math.hypot(a.x, a.z);
    // Parts under the frame are looked at from low down; the rest from a little above.
    this.elevGoal = a.y < -0.02 && off < this.reach * 0.3 ? 0.14 : 0.5;
    this.pendingFocus = true;
  }

  private pendingFocus = false;

  orbit(dx: number, dy: number): void {
    this.yaw = wrap(this.yaw + dx * 0.0075);
    this.elev = Math.max(0.05, Math.min(1.25, this.elev + dy * 0.005));
    this.yawGoal = null;
    this.elevGoal = null;
    this.pendingFocus = false;
    this.sinceDrag = 0;
    this.turn = 0;
  }

  zoomBy(delta: number): void {
    this.zoom = Math.max(0.55, Math.min(1.7, this.zoom * Math.pow(1.12, delta)));
  }

  pulse(slot: SlotId): void {
    this.pulseSlot = slot;
    this.pulseT = 0;
    if (slot === 'motors' || slot === 'props') this.spin = 1;
  }

  /** Where a slot's part is in the world, this frame. */
  anchor(slot: SlotId, out: THREE.Vector3): boolean {
    if (!this.params || !this.look || !this.model) return false;
    const a = slotAnchor(this.params, this.look, slot);
    out.set(a.x, a.y, a.z);
    this.model.group.localToWorld(out);
    return true;
  }

  /**
   * Advance the bench and aim the camera.
   * @param azimuth where the camera stands, as an angle round the bench (rad)
   */
  update(dt: number, time: number, camera: THREE.PerspectiveCamera, azimuth: number): void {
    const model = this.model;
    if (!model || !this.params || !this.look) return;
    const step = Math.min(dt, 0.1);

    // ----- stage size follows the drone
    if (Math.abs(this.reachGoal - this.reach) > 1e-5) {
      this.reach = this.settled ? ease(this.reach, this.reachGoal, 9, step) : this.reachGoal;
      this.layoutStage();
    }

    // ----- turning
    this.sinceDrag += step;
    if (this.pendingFocus && this.focus) {
      // Bring the part round to the camera's side, a little off straight on so it is seen in the round.
      const a = slotAnchor(this.params, this.look, this.focus);
      if (Math.hypot(a.x, a.z) > this.reach * 0.12) {
        const at = Math.atan2(a.x, a.z);
        const left = wrap(azimuth - 0.5 - at - this.yaw);
        const right = wrap(azimuth + 0.5 - at - this.yaw);
        this.yawGoal = this.yaw + (Math.abs(left) < Math.abs(right) ? left : right);
      }
      this.pendingFocus = false;
    }
    if (this.yawGoal !== null) {
      this.yaw = ease(this.yaw, this.yawGoal, 5.5, step);
      if (Math.abs(this.yawGoal - this.yaw) < 0.002) {
        this.yaw = wrap(this.yawGoal);
        this.yawGoal = null;
      }
    } else {
      const idle = !this.focus && this.sinceDrag > HOLD_AFTER_DRAG;
      this.turn = ease(this.turn, idle ? IDLE_TURN : 0, 2, step);
      this.yaw = wrap(this.yaw + this.turn * step);
    }
    if (this.elevGoal !== null) this.elev = ease(this.elev, this.elevGoal, 4.5, step);
    this.pivot.rotation.y = this.yaw;

    // ----- props: just ticking over, with a burst when motors or props are fitted
    this.spin = Math.max(0, this.spin - step * 1.3);
    const omega = this.spin > 0 ? 80 + 1300 * this.spin * this.spin : 0;
    for (let i = 0; i < 4; i++) {
      const dir = this.params.motors[i]?.spin ?? 1;
      this.propAngle[i] = (this.propAngle[i]! + (omega + 0.9) * step * dir) % (Math.PI * 2);
      this.propOmega[i] = omega;
    }
    model.update(this.propAngle, this.propOmega, false, time);

    // ----- the flourish
    if (this.pulseSlot) {
      this.pulseT += step;
      const k = this.pulseT / PULSE_TIME;
      if (k >= 1) {
        model.setPulse(null, 0);
        this.ring.visible = false;
        this.pulseSlot = null;
      } else {
        // Out fast, back slower.
        model.setPulse(this.pulseSlot, 0.22 * Math.sin(Math.PI * Math.pow(k, 0.6)));
      }
    }
    this.group.updateMatrixWorld(true);

    // ----- camera
    this.focusK = ease(this.focusK, this.focus ? 1 : 0, 5, step);
    const cx = this.group.position.x;
    const cz = this.group.position.z;
    // The whole drone: look a little below it, so it sits just above the middle of the screen and its stand shows.
    WHOLE.set(cx, this.group.position.y + this.modelY - this.reach * 0.16, cz);
    let goalDist = this.reach * FRAMING * this.zoom;
    GOAL.copy(WHOLE);
    if (this.focus && this.anchor(this.focus, PART)) {
      // Not all the way: the part comes to the middle, but its neighbours stay in the picture.
      GOAL.lerp(PART, 0.72);
      goalDist *= 0.56;
    }
    if (!this.settled) {
      this.target.copy(GOAL);
      this.dist = goalDist;
      this.settled = true;
    } else {
      const k = 1 - Math.exp(-step * 5);
      this.target.lerp(GOAL, k);
      this.dist += (goalDist - this.dist) * k;
    }
    const ce = Math.cos(this.elev);
    camera.position.set(this.target.x + Math.sin(azimuth) * ce * this.dist, this.target.y + Math.sin(this.elev) * this.dist, this.target.z + Math.cos(azimuth) * ce * this.dist);
    camera.lookAt(this.target);
    camera.updateMatrixWorld(true);

    if (this.pulseSlot && this.anchor(this.pulseSlot, PART)) {
      const k = this.pulseT / PULSE_TIME;
      this.ring.visible = true;
      // The ring lives in the bench's own frame.
      this.ring.position.copy(PART);
      this.group.worldToLocal(this.ring.position);
      this.ring.quaternion.copy(camera.quaternion);
      this.ring.scale.setScalar(this.reach * (0.12 + 0.5 * Math.pow(k, 0.7)));
      this.ringMat.opacity = 0.85 * (1 - k) * (1 - k);
    }
  }
}

const WHOLE = new THREE.Vector3();
const GOAL = new THREE.Vector3();
const PART = new THREE.Vector3();
