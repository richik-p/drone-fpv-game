/**
 * What a mission adds to the scene: its targets, sentry towers and jammer
 * masts, and the rings on the ground that mark them out.
 */

import * as THREE from 'three';
import { JAMMER_MAST_HEIGHT, TARGET_SHAPE, type MissionRuntime, type TargetKind, type TargetState } from '../game/missionTypes';
import { jammerMesh, targetMesh, towerMesh, vehicleMesh } from './props';

interface HeightSource {
  heightAt(x: number, z: number): number;
}

interface TargetView {
  state: TargetState;
  mesh: THREE.Object3D;
  wreck: THREE.Object3D | null;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
}

const WRECK_OF: Partial<Record<TargetKind, 'truck' | 'car' | 'tanker'>> = { truck: 'truck', car: 'car', fuel: 'tanker' };

function groundRing(inner: number, outer: number, color: number, opacity: number): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 64), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 3;
  return { mesh, mat };
}

export class OpsView {
  readonly group = new THREE.Group();
  private targets: TargetView[] = [];
  private lamps: THREE.Mesh[] = [];
  private pulses: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; base: number }[] = [];

  /** Throw away the last mission's objects and build this one's. Null clears the scene. */
  build(mission: MissionRuntime | null, world: HeightSource): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        // Prop materials are shared; only the per-mission ring and lamp materials are ours to free.
        if (o.material instanceof THREE.MeshBasicMaterial) o.material.dispose();
      }
    });
    this.group.clear();
    this.targets = [];
    this.lamps = [];
    this.pulses = [];
    if (!mission) return;

    for (const state of mission.targets) {
      const kind = state.def.kind;
      const mesh = targetMesh(kind);
      const shape = TARGET_SHAPE[kind];
      const { mesh: ring, mat: ringMat } = groundRing(Math.max(shape.hx, shape.hz) + 0.9, Math.max(shape.hx, shape.hz) + 1.25, 0xff6a00, 0.85);
      const wreckKind = WRECK_OF[kind];
      const wreck = wreckKind ? vehicleMesh(wreckKind, [0.07, 0.085, 0.045], 1) : null;
      if (wreck) wreck.visible = false;
      this.group.add(mesh, ring);
      if (wreck) this.group.add(wreck);
      this.targets.push({ state, mesh, wreck, ring, ringMat });
    }

    for (const l of mission.def.lookouts) {
      const y = world.heightAt(l.x, l.z);
      const tower = towerMesh(l.height);
      tower.position.set(l.x, y - 0.2, l.z);
      this.group.add(tower);
      // A red lamp on the roof marks it as a threat from a long way off.
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false }));
      lamp.position.set(l.x, y + l.height + 1.0, l.z);
      this.group.add(lamp);
      this.lamps.push(lamp);
    }

    for (const j of mission.def.jammers) {
      const y = world.heightAt(j.x, j.z);
      // A mast target standing on the same spot already draws the mast.
      const shared = mission.targets.some((t) => t.def.kind === 'mast' && Math.hypot(t.def.x - j.x, t.def.z - j.z) < 1);
      if (!shared) {
        const mast = jammerMesh(JAMMER_MAST_HEIGHT);
        mast.position.set(j.x, y - 0.1, j.z);
        this.group.add(mast);
      }
      // The ground inside the inner ring is where the link dies.
      const core = groundRing(j.radius * 0.3 - 0.35, j.radius * 0.3, 0xc03cff, 0.7);
      core.mesh.position.set(j.x, y + 0.12, j.z);
      const edge = groundRing(j.radius - 0.25, j.radius, 0xc03cff, 0.25);
      edge.mesh.position.set(j.x, y + 0.12, j.z);
      this.group.add(core.mesh, edge.mesh);
      this.pulses.push({ mesh: core.mesh, mat: core.mat, base: 0.7 });
    }
  }

  update(time: number): void {
    for (const t of this.targets) {
      const s = t.state;
      t.mesh.position.set(s.x, s.y, s.z);
      t.mesh.rotation.y = s.heading;
      t.mesh.visible = !s.destroyed;
      if (t.wreck) {
        t.wreck.visible = s.destroyed;
        t.wreck.position.set(s.x, s.y - 0.05, s.z);
        t.wreck.rotation.y = s.heading;
      }
      t.ring.visible = s.active && !s.done;
      if (t.ring.visible) {
        t.ring.position.set(s.x, s.y + 0.15, s.z);
        // Steady orange; brightens and turns green as a mark completes.
        t.ringMat.color.setRGB(1 - 0.8 * s.progress, 0.42 + 0.5 * s.progress, 0.05 + 0.3 * s.progress);
        t.ringMat.opacity = 0.6 + 0.3 * Math.sin(time * 4);
      }
    }
    const blink = Math.sin(time * 5) > 0 ? 1 : 0.15;
    for (const lamp of this.lamps) (lamp.material as THREE.MeshBasicMaterial).color.setRGB(1 * blink * 3, 0.15 * blink, 0.1 * blink);
    for (const p of this.pulses) p.mat.opacity = p.base * (0.6 + 0.4 * Math.sin(time * 3));
  }
}
