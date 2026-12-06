import { describe, expect, it } from 'vitest';
import { airborne, flatWorld, makeQuad, run, sticks } from './helpers';
import { World } from '../src/sim/world';

describe('contacts', () => {
  it('rests on the ground without jitter or sinking', () => {
    const w = flatWorld();
    const q = makeQuad();
    q.reset(0, 0.2, 0);
    run(q, w, 3, () => sticks(0));
    expect(q.vel.length()).toBeLessThan(0.01);
    expect(q.omega.length()).toBeLessThan(0.02);
    expect(q.pos.y).toBeGreaterThan(0.01);
    expect(q.pos.y).toBeLessThan(0.08);
    expect(q.onGround).toBe(true);
    expect(q.crashed).toBe(false);
  });

  it('sits armed at idle on the pad without creeping', () => {
    const w = flatWorld();
    const q = makeQuad();
    q.reset(0, 0.06, 0);
    run(q, w, 0.5, () => sticks(0));
    expect(q.arm(sticks(0))).toBeNull();
    const x0 = q.pos.x;
    const z0 = q.pos.z;
    run(q, w, 3, () => sticks(0));
    expect(q.crashed).toBe(false);
    expect(Math.hypot(q.pos.x - x0, q.pos.z - z0)).toBeLessThan(0.05);
    expect(q.pos.y).toBeLessThan(0.1);
  });

  it('refuses to arm with throttle up, like Betaflight', () => {
    const q = makeQuad();
    q.reset(0, 0.06, 0);
    expect(q.arm(sticks(0.3))).toMatch(/throttle/i);
    expect(q.armed).toBe(false);
  });

  it('survives a 1 m/s landing', () => {
    const w = flatWorld();
    const q = makeQuad({ mode: 'angle' });
    airborne(q, 1.0);
    q.vel.y = -1;
    run(q, w, 2.5, () => sticks(q.pos.y > 0.12 ? 0.255 : 0));
    expect(q.crashed).toBe(false);
    expect(q.onGround).toBe(true);
    expect(q.maxImpact).toBeLessThan(2.5);
  });

  it('crashes when it hits the ground at 12 m/s', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 3);
    q.vel.y = -12;
    run(q, w, 1, () => sticks(0.1));
    expect(q.crashed).toBe(true);
    expect(q.crashReason).toBe('ground');
    expect(q.armed).toBe(false);
  });

  it('crashes into a gate post at 10 m/s and does not tunnel through it', () => {
    const w = flatWorld();
    w.addCapsule({ ax: 0, ay: 0, az: -5, bx: 0, by: 4, bz: -5, r: 0.04 });
    const q = makeQuad({ mode: 'angle' });
    airborne(q, 2);
    q.vel.z = -10;
    let minZ = Infinity;
    run(q, w, 0.9, () => sticks(0.28), () => {
      if (q.pos.z < minZ) minZ = q.pos.z;
    });
    expect(q.crashed).toBe(true);
    expect(q.crashReason).toBe('obstacle');
    // CG never gets past the post
    expect(minZ).toBeGreaterThan(-5.2);
  });

  it('stops at a wall even at 40 m/s', () => {
    const w = flatWorld();
    w.addBox({ cx: 0, cy: 5, cz: -30, hx: 10, hy: 5, hz: 0.15, yaw: 0.3 });
    const q = makeQuad();
    airborne(q, 4);
    q.vel.z = -40;
    run(q, w, 1.2, () => sticks(0.28));
    expect(q.crashed).toBe(true);
    expect(q.pos.z).toBeGreaterThan(-31);
  });

  it('flags a flip on the ground', () => {
    const w = flatWorld();
    const q = makeQuad();
    q.reset(0, 0.3, 0);
    q.quat.setFromAxisAngle({ x: 0, y: 0, z: 1 } as never, Math.PI);
    q.armed = true;
    run(q, w, 1.5, () => sticks(0));
    expect(q.crashed).toBe(true);
    expect(q.crashReason).toBe('flipped');
  });
});

describe('secondary effects', () => {
  it('ground effect: hovering low needs less throttle than hovering high', () => {
    const hoverThrottle = (alt: number, ge: boolean) => {
      const w = flatWorld();
      const q = makeQuad({ mode: 'angle' });
      q.effects.groundEffect = ge;
      q.battery.infinite = true;
      airborne(q, alt);
      let thr = 0.28;
      let sum = 0;
      let n = 0;
      run(
        q,
        w,
        5,
        () => {
          thr = Math.max(0, Math.min(1, 0.27 + (alt - q.pos.y) * 0.6 - q.vel.y * 0.2));
          return sticks(thr);
        },
        (t) => {
          if (t > 3) {
            sum += thr;
            n++;
          }
        },
      );
      return sum / n;
    };
    const low = hoverThrottle(0.12, true);
    const high = hoverThrottle(5, true);
    const lowOff = hoverThrottle(0.12, false);
    expect(low).toBeLessThan(high - 0.01);
    expect(Math.abs(lowOff - high)).toBeLessThan(0.004);
  });

  it('prop wash: a vertical descent shakes the quad, a forward descent does not', () => {
    const shake = (forward: number, enabled: boolean) => {
      const w = flatWorld();
      const q = makeQuad({ mode: 'acro' });
      q.effects.propWash = enabled;
      airborne(q, 400);
      q.vel.set(0, -6, -forward);
      let sum = 0;
      let n = 0;
      let peakWash = 0;
      run(q, w, 2, () => sticks(0.22), (t) => {
        if (t > 0.3) {
          sum += q.gyroDeg.roll ** 2 + q.gyroDeg.pitch ** 2;
          n++;
        }
        peakWash = Math.max(peakWash, q.propWash);
      });
      return { rms: Math.sqrt(sum / n), peakWash };
    };
    const vertical = shake(0, true);
    const moving = shake(18, true);
    const off = shake(0, false);
    expect(vertical.peakWash).toBeGreaterThan(0.6);
    expect(vertical.rms).toBeGreaterThan(4);
    expect(moving.rms).toBeLessThan(vertical.rms * 0.35);
    expect(off.rms).toBeLessThan(1);
  });

  it('wind pushes a hovering quad downwind', () => {
    const w = new World({ flat: 0 });
    w.windConfig = { speed: 6, heading: 0, gust: 0 };
    const q = makeQuad({ mode: 'angle' });
    airborne(q, 20);
    run(q, w, 4, () => sticks(Math.max(0, Math.min(1, 0.28 + (20 - q.pos.y) * 0.25 - q.vel.y * 0.12))));
    expect(q.pos.x).toBeGreaterThan(3);
    expect(Math.abs(q.pos.z)).toBeLessThan(1);
  });

  it('battery sag: a punch-out late in the pack is weaker than a fresh one', () => {
    const punch = (usedMah: number) => {
      const w = flatWorld();
      const q = makeQuad({ mode: 'angle' });
      airborne(q, 50);
      q.battery.usedMah = usedMah;
      run(q, w, 0.5, () => sticks(0.28));
      const v0 = q.vel.y;
      run(q, w, 0.6, () => sticks(1));
      return q.vel.y - v0;
    };
    const fresh = punch(0);
    const tired = punch(1050);
    expect(tired).toBeLessThan(fresh * 0.9);
  });

  it('battery endurance: hover lasts 7-11 min, flat-out 1.5-4.5 min', () => {
    const w = flatWorld();
    const q = makeQuad({ mode: 'angle' });
    airborne(q, 30);
    let cur = 0;
    let n = 0;
    run(q, w, 4, () => sticks(Math.max(0, Math.min(1, 0.28 + (30 - q.pos.y) * 0.25 - q.vel.y * 0.12))), (t) => {
      if (t > 2) {
        cur += q.battery.current;
        n++;
      }
    });
    const hoverMin = ((q.params.battery.capacityMah * 0.8) / 1000 / (cur / n)) * 60;
    expect(hoverMin).toBeGreaterThan(7);
    expect(hoverMin).toBeLessThan(11);
    // Hard flying averages roughly 45% throttle with frequent punches.
    const q2 = makeQuad({ mode: 'angle', angleLimit: 60 });
    airborne(q2, 200);
    cur = 0;
    n = 0;
    run(q2, w, 6, (t) => sticks(0.55 + 0.4 * Math.sin(t * 2.2), 0, 0.6), () => {
      cur += q2.battery.current;
      n++;
    });
    const hardMin = ((q2.params.battery.capacityMah * 0.8) / 1000 / (cur / n)) * 60;
    expect(hardMin).toBeGreaterThan(1.5);
    expect(hardMin).toBeLessThan(4.5);
  });
});
