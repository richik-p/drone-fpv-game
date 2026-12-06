import { describe, expect, it } from 'vitest';
import { airborne, flatWorld, makeQuad, run, sticks } from './helpers';
import { World } from '../src/sim/world';
import { FREESTYLE_5IN } from '../src/sim/params';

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
  it('ground effect follows 1 + k (R/4z)^2: quantitatively, at two heights, and vanishes by 1 m', () => {
    // Hover with a P-D altitude loop and report the mean motor command and the
    // mean height actually held (the loop has a small steady-state offset).
    const hover = (alt: number, ge: boolean) => {
      const w = flatWorld();
      const q = makeQuad({ mode: 'angle' });
      q.effects.groundEffect = ge;
      q.battery.infinite = true;
      airborne(q, alt);
      let thr = 0.27;
      let cmd = 0;
      let agl = 0;
      let n = 0;
      run(
        q,
        w,
        6,
        () => {
          thr = Math.max(0, Math.min(1, 0.27 + (alt - q.pos.y) * 0.6 - q.vel.y * 0.2));
          return sticks(thr);
        },
        (t) => {
          if (t > 4) {
            cmd += (q.fc.motorOut[0]! + q.fc.motorOut[1]! + q.fc.motorOut[2]! + q.fc.motorOut[3]!) / 4;
            agl += q.agl;
            n++;
          }
        },
      );
      expect(q.crashed).toBe(false);
      return { cmd: cmd / n, agl: agl / n };
    };
    const R = FREESTYLE_5IN.propDiameter / 2;
    // Same constants as src/sim/quad.ts (GE_GAIN 3, GE_CAP 0.35, rotor 0.02 m above origin).
    const gain = (agl: number) => 1 + Math.min(0.35, 3 * (R / (4 * Math.max(agl + 0.02, R / 2))) ** 2);

    const free = hover(5, true);
    expect(gain(free.agl)).toBeLessThan(1.0002);
    for (const alt of [0.07, 0.14]) {
      const low = hover(alt, true);
      // Thrust goes with command squared, so the command needed scales with 1/sqrt(gain).
      const predicted = free.cmd / Math.sqrt(gain(low.agl));
      expect(low.cmd).toBeLessThan(free.cmd);
      expect(Math.abs(low.cmd - predicted) / predicted).toBeLessThan(0.02);
    }
    // Close to the ground the cushion is worth several percent of thrust...
    expect(gain(0.07)).toBeGreaterThan(1.08);
    // ...and it is gone by a metre up.
    const oneMetre = hover(1, true);
    expect(Math.abs(oneMetre.cmd - free.cmd) / free.cmd).toBeLessThan(0.004);
    // Switched off, low hover needs the same command as high hover.
    const off = hover(0.07, false);
    expect(Math.abs(off.cmd - free.cmd) / free.cmd).toBeLessThan(0.004);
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

  it('battery endurance: hover 7-11 min, freestyle 3-5 min, race pace 2-3 min', () => {
    const w = flatWorld();
    const usable = (q: ReturnType<typeof makeQuad>) => (q.params.battery.capacityMah * 0.8) / 1000;
    const minutes = (mode: 'hover' | 'freestyle' | 'race') => {
      const q = makeQuad({ mode: 'angle', angleLimit: 60 });
      airborne(q, 300);
      let cur = 0;
      let thrSum = 0;
      let n = 0;
      run(
        q,
        w,
        12,
        (t) => {
          if (mode === 'hover') return sticks(Math.max(0, Math.min(1, 0.28 + (300 - q.pos.y) * 0.25 - q.vel.y * 0.12)));
          if (mode === 'freestyle') {
            // Cruise a little above hover, with a 0.5 s punch to 90% every 4 s.
            const punch = t % 4 < 0.5 ? 0.9 : 0;
            return sticks(Math.max(punch, 0.31 + 0.07 * Math.sin(t * 1.3)), 0, 0.55);
          }
          // Race pace: throttle swinging 15-95%, mean 55%.
          return sticks(0.55 + 0.4 * Math.sin(t * 2.2), 0, 0.6);
        },
        (t) => {
          if (t > 2) {
            cur += q.battery.current;
            thrSum += q.fc.motorOut[0]!;
            n++;
          }
        },
      );
      return { min: (usable(q) / (cur / n)) * 60, amps: cur / n };
    };
    const hover = minutes('hover');
    const freestyle = minutes('freestyle');
    const race = minutes('race');
    expect(hover.min).toBeGreaterThan(7);
    expect(hover.min).toBeLessThan(11);
    expect(freestyle.min).toBeGreaterThan(3);
    expect(freestyle.min).toBeLessThan(5);
    expect(race.min).toBeGreaterThan(2);
    expect(race.min).toBeLessThan(3);
    expect(hover.amps).toBeLessThan(freestyle.amps);
    expect(freestyle.amps).toBeLessThan(race.amps);
  });
});
