/**
 * Development page: draws the world with the quad parked at a chosen pose so
 * the scene can be screenshotted without flying. Not part of the game build.
 *
 * URL parameters: x, y (height above ground), z, heading (deg), pitch (deg),
 * mode (fpv | chase | los), sky, quality, tilt, fov, fisheye, noise, lesson.
 */
import * as THREE from 'three';
import { FREESTYLE_5IN } from '../sim/params';
import { addSceneryColliders, buildScenery } from '../sim/map';
import { World } from '../sim/world';
import { GameView, type QualityName, type ViewMode } from '../render/view';
import { resolveLayout } from '../training/layout';
import type { LessonLayout } from '../training/types';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);

const world = new World();
const scenery = buildScenery(world);
addSceneryColliders(world, scenery);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const view = new GameView(canvas, world, scenery, FREESTYLE_5IN, (q.get('quality') as QualityName) ?? 'high');
view.setSky(q.get('sky') ?? 'afternoon');
view.setMode((q.get('mode') as ViewMode) ?? 'fpv');
view.setCameraSettings({ tilt: num('tilt', 25), fov: num('fov', 120), fisheye: num('fisheye', 0.6) });
view.resize(window.innerWidth, window.innerHeight);

const demo: LessonLayout = {
  spawn: { x: 0, z: 0, heading: 0 },
  gates: [
    { x: 0, z: -22, agl: 1.6, heading: 0, width: 2.2, height: 1.6, kind: 'square' },
    { x: -14, z: -44, agl: 2.2, heading: 0.6, width: 2.4, height: 2.4, kind: 'round' },
    { x: 10, z: -60, agl: 0, heading: -0.5, width: 3, height: 3.2, kind: 'flags' },
    { x: 26, z: -34, agl: 4, heading: -2.2, width: 3, height: 3, kind: 'checkpoint' },
  ],
  pads: [{ x: 0, z: 0, radius: 1.2 }, { x: 8, z: -8, radius: 0.9 }],
  zones: [{ x: 0, z: -8, agl: 2, radius: 1.5, halfHeight: 0.8 }],
  pylons: [{ x: -8, z: -14, height: 2.5 }],
};
if (q.get('lesson') !== '0') view.setLayout(resolveLayout(demo, world), true);

const x = num('x', 0);
const z = num('z', 4);
const pos = new THREE.Vector3(x, world.heightAt(x, z) + num('y', 1.6), z);
const quat = new THREE.Quaternion().setFromEuler(
  new THREE.Euler((num('pitch', 0) * Math.PI) / 180, (num('heading', 0) * Math.PI) / 180, (num('roll', 0) * Math.PI) / 180, 'YXZ'),
);
const omega = [1650, 1650, 1650, 1650];
const angles = [0, 0, 0, 0];
let frames = 0;
const t0 = performance.now();
function frame(): void {
  const t = (performance.now() - t0) / 1000;
  for (let i = 0; i < 4; i++) angles[i] = (angles[i]! + 0.3) % 6.283;
  view.render({
    pos,
    quat,
    propAngle: angles,
    motorOmega: omega,
    armed: true,
    time: t,
    dt: 1 / 60,
    linkNoise: num('noise', 0),
    fade: 1,
    course: { activeGate: 0, nextGate: 1, activeZone: 0, activePad: 1, inZone: false },
    wind: { speed: num('wind', 4), heading: 0.6, gust: 0.3 },
    ghost: null,
    shake: 0,
  });
  frames++;
  (window as unknown as { __frames: number }).__frames = frames;
  requestAnimationFrame(frame);
}
window.addEventListener('resize', () => view.resize(window.innerWidth, window.innerHeight));
frame();
