/**
 * Draws a lesson's gates, pads, hover zones and pylons.
 *
 * Solid parts are built from the same capsules the physics collides with
 * (`gateColliders`), at the same radius, so a bar that looks clear is clear.
 * Cloth (flag banners) and light (zone outlines, entry curtains) are the only
 * things drawn without a collider.
 */

import * as THREE from 'three';
import type { Capsule } from '../sim/world';
import { gateColliders, pylonCollider } from '../training/layout';
import type { ResolvedGate, ResolvedLayout } from '../training/types';
import { gateTexture, padTexture } from './textures';

const ACTIVE = new THREE.Color(0xff6a00);
const NEXT = new THREE.Color(0x1f8fff);
const IDLE = new THREE.Color(0x000000);
const ZONE_IN = new THREE.Color(0x35e0a1);
const ZONE_OUT = new THREE.Color(0xffb020);

const UP = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

function capsuleMesh(c: Capsule, mat: THREE.Material, uvMetres: number): THREE.Mesh {
  tmpA.set(c.ax, c.ay, c.az);
  tmpB.set(c.bx, c.by, c.bz);
  const len = tmpA.distanceTo(tmpB);
  const geo = new THREE.CapsuleGeometry(c.r, len, 4, 12);
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, (uv.getY(i) * (len + 2 * c.r)) / uvMetres);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(tmpA).add(tmpB).multiplyScalar(0.5);
  if (len > 1e-6) mesh.quaternion.setFromUnitVectors(UP, tmpB.sub(tmpA).normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function chevronTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(255,255,255,0.9)';
  g.lineWidth = 9;
  g.lineJoin = 'round';
  for (const y of [34, 64, 94]) {
    g.beginPath();
    g.moveTo(34, y + 12);
    g.lineTo(64, y - 12);
    g.lineTo(94, y + 12);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function bannerTexture(a: string, b: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = a;
  g.fillRect(0, 0, 32, 128);
  g.fillStyle = b;
  g.beginPath();
  g.moveTo(0, 128);
  g.lineTo(32, 78);
  g.lineTo(32, 128);
  g.fill();
  g.fillRect(0, 18, 32, 9);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface GateView {
  mats: THREE.MeshStandardMaterial[];
  curtain: THREE.Mesh | null;
  marker: THREE.Mesh | null;
}

export interface CourseState {
  activeGate: number;
  nextGate: number;
  activeZone: number;
  activePad: number;
  inZone: boolean;
}

export class CourseView {
  readonly group = new THREE.Group();
  private gates: GateView[] = [];
  private zones: { group: THREE.Group; mats: (THREE.LineBasicMaterial | THREE.MeshBasicMaterial)[] }[] = [];
  private padRings: THREE.Mesh[] = [];
  private guides = true;
  private readonly foam = gateTexture('#f2f0ea', '#e2401c');
  private readonly foamAlt = gateTexture('#f2f0ea', '#1463c8');
  private readonly pad = padTexture();
  private readonly chevrons = chevronTexture();
  private readonly banner = bannerTexture('#e2401c', '#f2f0ea');

  /** Replace the drawn course. Pass null for free flight. */
  build(layout: ResolvedLayout | null, guides: boolean): void {
    this.clear();
    this.guides = guides;
    if (!layout) return;
    layout.gates.forEach((g, i) => this.gates.push(this.buildGate(g, i)));

    for (const p of layout.pads) {
      const mat = new THREE.MeshStandardMaterial({ map: this.pad, roughness: 0.9, metalness: 0 });
      const side = new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.9 });
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(p.radius, p.radius, 0.05, 48), [side, mat, side]);
      mesh.position.set(p.x, p.y + 0.012, p.z);
      mesh.receiveShadow = true;
      this.group.add(mesh);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(p.radius * 1.04, p.radius * 1.04 + 0.12, 64),
        new THREE.MeshBasicMaterial({ color: ACTIVE, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(p.x, p.y + 0.06, p.z);
      ring.renderOrder = 2;
      this.group.add(ring);
      this.padRings.push(ring);
    }

    for (const z of layout.zones) {
      const group = new THREE.Group();
      const line = new THREE.LineBasicMaterial({ color: ZONE_OUT, transparent: true, opacity: 0.9 });
      const wall = new THREE.MeshBasicMaterial({
        color: ZONE_OUT,
        transparent: true,
        opacity: 0.07,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      const pts: THREE.Vector3[] = [];
      const seg = 48;
      for (const y of [-z.halfHeight, z.halfHeight]) {
        for (let i = 0; i < seg; i++) {
          const a0 = (i / seg) * Math.PI * 2;
          const a1 = ((i + 1) / seg) * Math.PI * 2;
          pts.push(new THREE.Vector3(Math.cos(a0) * z.radius, y, Math.sin(a0) * z.radius));
          pts.push(new THREE.Vector3(Math.cos(a1) * z.radius, y, Math.sin(a1) * z.radius));
        }
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * z.radius, -z.halfHeight, Math.sin(a) * z.radius));
        pts.push(new THREE.Vector3(Math.cos(a) * z.radius, z.halfHeight, Math.sin(a) * z.radius));
      }
      group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), line));
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(z.radius, z.radius, z.halfHeight * 2, 48, 1, true), wall);
      cyl.renderOrder = 2;
      group.add(cyl);
      group.position.set(z.x, z.cy, z.z);
      group.visible = false;
      this.group.add(group);
      this.zones.push({ group, mats: [line, wall] });
    }

    const pylonMat = new THREE.MeshStandardMaterial({ map: this.foam, roughness: 0.7 });
    for (const p of layout.pylons) {
      this.group.add(capsuleMesh(pylonCollider(p), pylonMat, 0.6));
    }
  }

  private buildGate(g: ResolvedGate, index: number): GateView {
    const view: GateView = { mats: [], curtain: null, marker: null };
    const mat = new THREE.MeshStandardMaterial({
      map: index % 2 === 0 ? this.foam : this.foamAlt,
      roughness: 0.75,
      metalness: 0,
      emissive: 0x000000,
      emissiveIntensity: 1,
    });
    view.mats.push(mat);
    for (const c of gateColliders(g)) this.group.add(capsuleMesh(c, mat, 0.5));

    const fx = -Math.sin(g.heading);
    const fz = -Math.cos(g.heading);
    const rx = Math.cos(g.heading);
    const rz = -Math.sin(g.heading);

    if (g.kind === 'flags') {
      // Feather banners on the outside of each pole. Cloth: drawn, not collided.
      const cloth = new THREE.MeshStandardMaterial({ map: this.banner, side: THREE.DoubleSide, roughness: 0.85 });
      for (const side of [-1, 1]) {
        const geo = new THREE.PlaneGeometry(0.55, g.height * 0.72, 1, 6);
        const p = geo.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
          const y = p.getY(i) / (g.height * 0.72) + 0.5;
          // Taper to a point at the top, like a feather flag.
          p.setX(i, p.getX(i) * (1 - 0.75 * y * y) + 0.275 * (1 - 0.75 * y * y));
        }
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, cloth);
        const off = g.width / 2 + 0.08;
        m.position.set(g.cx + rx * off * side, g.ground + g.height * 0.62, g.cz + rz * off * side);
        // Plane's +X points outward from the opening.
        m.rotation.y = Math.atan2(-rz * side, rx * side);
        m.castShadow = true;
        this.group.add(m);
      }
    }

    if (g.kind === 'checkpoint') {
      // An air marker: a ring of light, shown only while it is the target.
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(g.width / 2, 0.06, 8, 48),
        new THREE.MeshBasicMaterial({ color: ACTIVE, transparent: true, opacity: 0.85, depthWrite: false }),
      );
      ring.position.set(g.cx, g.cy, g.cz);
      ring.lookAt(g.cx + fx, g.cy, g.cz + fz);
      ring.visible = false;
      ring.renderOrder = 2;
      this.group.add(ring);
      view.marker = ring;
    }

    // Entry curtain: faint chevrons seen only from the approach side.
    const round = g.kind === 'round' || g.kind === 'checkpoint';
    const geo = round ? new THREE.CircleGeometry(g.width / 2, 40) : new THREE.PlaneGeometry(g.width, g.height);
    const curtain = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        map: this.chevrons,
        color: ACTIVE,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
        side: THREE.FrontSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    curtain.position.set(g.cx, g.cy, g.cz);
    // The plane's front face (+Z) looks back along the approach.
    curtain.lookAt(g.cx - fx, g.cy, g.cz - fz);
    curtain.visible = false;
    curtain.renderOrder = 2;
    this.group.add(curtain);
    view.curtain = curtain;
    return view;
  }

  update(s: CourseState, time: number): void {
    const pulse = 0.5 + 0.5 * Math.sin(time * 5);
    this.gates.forEach((g, i) => {
      const active = i === s.activeGate;
      const next = i === s.nextGate && !active;
      for (const m of g.mats) {
        m.emissive.copy(active ? ACTIVE : next ? NEXT : IDLE);
        m.emissiveIntensity = active ? 0.9 + 0.5 * pulse : next ? 0.45 : 0;
      }
      if (g.curtain) {
        g.curtain.visible = active && this.guides;
        (g.curtain.material as THREE.MeshBasicMaterial).opacity = 0.14 + 0.1 * pulse;
      }
      if (g.marker) {
        g.marker.visible = active || next;
        const mm = g.marker.material as THREE.MeshBasicMaterial;
        mm.color.copy(active ? ACTIVE : NEXT);
        mm.opacity = active ? 0.7 + 0.25 * pulse : 0.4;
      }
    });
    this.zones.forEach((z, i) => {
      z.group.visible = i === s.activeZone;
      const c = s.inZone ? ZONE_IN : ZONE_OUT;
      for (const m of z.mats) m.color.copy(c);
    });
    this.padRings.forEach((r, i) => {
      (r.material as THREE.MeshBasicMaterial).opacity = i === s.activePad ? 0.45 + 0.4 * pulse : 0;
    });
  }

  private clear(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.group.clear();
    this.gates = [];
    this.zones = [];
    this.padRings = [];
  }
}
