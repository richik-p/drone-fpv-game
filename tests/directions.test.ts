/**
 * Absolute control directions, in world terms. The other physics tests only
 * prove the controller and the plant agree with each other; these prove that
 * agreement points the right way for a Mode 2 pilot.
 *
 * Quad spawns facing -Z ("north"). +X is the pilot's right, +Y is up.
 */
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { airborne, flatWorld, makeQuad, run, sticks } from './helpers';

const HOVER = 0.28;

function axes(q: ReturnType<typeof makeQuad>) {
  return {
    fwd: new Vector3(0, 0, -1).applyQuaternion(q.quat),
    right: new Vector3(1, 0, 0).applyQuaternion(q.quat),
    up: new Vector3(0, 1, 0).applyQuaternion(q.quat),
  };
}

describe('control directions (Mode 2, acro)', () => {
  it('spawns level, facing -Z', () => {
    const q = makeQuad();
    airborne(q, 50);
    const a = axes(q);
    expect(a.fwd.z).toBeCloseTo(-1, 6);
    expect(a.right.x).toBeCloseTo(1, 6);
    expect(a.up.y).toBeCloseTo(1, 6);
  });

  it('roll stick right: right side drops and the quad slides toward +X', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 50);
    run(q, w, 0.25, () => sticks(HOVER, 0.3, 0, 0));
    const a = axes(q);
    expect(a.right.y).toBeLessThan(-0.1);
    run(q, w, 0.6, () => sticks(HOVER));
    expect(q.vel.x).toBeGreaterThan(0.5);
    expect(Math.abs(q.vel.z)).toBeLessThan(0.3);
  });

  it('roll stick left: slides toward -X', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 50);
    run(q, w, 0.25, () => sticks(HOVER, -0.3, 0, 0));
    run(q, w, 0.6, () => sticks(HOVER));
    expect(q.vel.x).toBeLessThan(-0.5);
  });

  it('pitch stick forward: nose drops and the quad accelerates toward -Z', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 50);
    run(q, w, 0.25, () => sticks(HOVER, 0, 0.3, 0));
    const a = axes(q);
    expect(a.fwd.y).toBeLessThan(-0.1);
    run(q, w, 0.6, () => sticks(HOVER));
    expect(q.vel.z).toBeLessThan(-0.5);
    expect(Math.abs(q.vel.x)).toBeLessThan(0.3);
  });

  it('pitch stick back: nose rises and the quad backs toward +Z', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 50);
    run(q, w, 0.25, () => sticks(HOVER, 0, -0.3, 0));
    expect(axes(q).fwd.y).toBeGreaterThan(0.1);
    run(q, w, 0.6, () => sticks(HOVER));
    expect(q.vel.z).toBeGreaterThan(0.5);
  });

  it('yaw stick right: nose swings toward +X (clockwise seen from above)', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 50);
    run(q, w, 0.4, () => sticks(HOVER, 0, 0, 0.3));
    const a = axes(q);
    expect(a.fwd.x).toBeGreaterThan(0.2);
    // still level: yaw must not leak into roll or pitch
    expect(a.up.y).toBeGreaterThan(0.995);
  });

  it('yaw stick left: nose swings toward -X', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 50);
    run(q, w, 0.4, () => sticks(HOVER, 0, 0, -0.3));
    expect(axes(q).fwd.x).toBeLessThan(-0.2);
  });

  it('throttle up climbs, throttle down sinks', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 50);
    run(q, w, 0.5, () => sticks(0.6));
    expect(q.vel.y).toBeGreaterThan(1);
    airborne(q, 50);
    run(q, w, 0.5, () => sticks(0.05));
    expect(q.vel.y).toBeLessThan(-1);
  });

  it('reset heading: positive heading turns the nose left (toward -X)', () => {
    const q = makeQuad();
    q.reset(0, 10, 0, Math.PI / 2);
    const a = axes(q);
    expect(a.fwd.x).toBeCloseTo(-1, 6);
    expect(a.fwd.z).toBeCloseTo(0, 6);
  });

  it('reported attitude and gyro use the pilot sign convention', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 50);
    let sawRoll = 0;
    run(q, w, 0.2, () => sticks(HOVER, 0.3, 0, 0), () => {
      sawRoll = Math.max(sawRoll, q.gyroDeg.roll);
    });
    expect(sawRoll).toBeGreaterThan(50);
    expect(q.attitude.roll).toBeGreaterThan(0.05);
    airborne(q, 50);
    run(q, w, 0.2, () => sticks(HOVER, 0, 0.3, 0));
    expect(q.attitude.pitch).toBeGreaterThan(0.05);
  });
});

describe('motor layout matches Betaflight quad-X, props in', () => {
  it('each stick raises the motors Betaflight raises', () => {
    // M1 rear-right, M2 front-right, M3 rear-left, M4 front-left
    // mixer rows {roll, pitch, yaw}: M1 {-1,+1,-1} M2 {-1,-1,+1} M3 {+1,+1,+1} M4 {+1,-1,-1}
    const expectHigher = (stick: [number, number, number], high: number[], low: number[]) => {
      const w = flatWorld();
      const q = makeQuad({ rcSmoothingHz: 400 });
      airborne(q, 50);
      run(q, w, 0.2, () => sticks(0.5));
      run(q, w, 0.012, () => sticks(0.5, stick[0], stick[1], stick[2]));
      const m = q.fc.motorOut;
      for (const h of high) for (const l of low) expect(m[h]!).toBeGreaterThan(m[l]!);
    };
    expectHigher([0.5, 0, 0], [2, 3], [0, 1]); // roll right: left motors up
    expectHigher([0, 0.5, 0], [0, 2], [1, 3]); // pitch forward: rear motors up
    expectHigher([0, 0, 0.5], [1, 2], [0, 3]); // yaw right: M2 and M3 up
  });

  it('motor positions and spin directions are as documented', () => {
    const p = makeQuad().params;
    // rear = +Z, right = +X
    expect(p.motors[0]!.x).toBeGreaterThan(0);
    expect(p.motors[0]!.z).toBeGreaterThan(0);
    expect(p.motors[1]!.x).toBeGreaterThan(0);
    expect(p.motors[1]!.z).toBeLessThan(0);
    expect(p.motors[2]!.x).toBeLessThan(0);
    expect(p.motors[2]!.z).toBeGreaterThan(0);
    expect(p.motors[3]!.x).toBeLessThan(0);
    expect(p.motors[3]!.z).toBeLessThan(0);
    // props in: front-left and rear-right spin clockwise seen from above
    expect(p.motors[0]!.spin).toBe(-1);
    expect(p.motors[3]!.spin).toBe(-1);
    expect(p.motors[1]!.spin).toBe(1);
    expect(p.motors[2]!.spin).toBe(1);
  });
});
