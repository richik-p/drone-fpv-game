import { describe, expect, it } from 'vitest';
import { FREESTYLE_5IN, GRAVITY, TINY_WHOOP } from '../src/sim/params';
import { airborne, DT, flatWorld, makeQuad, run, sticks } from './helpers';

const DEG = 180 / Math.PI;

/** Closed-loop throttle that holds altitude, for tests that need a hover. */
function altHold(q: ReturnType<typeof makeQuad>, target: number, base: number) {
  return () => {
    const err = target - q.pos.y;
    return Math.max(0, Math.min(1, base + err * 0.25 - q.vel.y * 0.12));
  };
}

describe('5" freestyle preset', () => {
  it('thrust-to-weight is in the 8-10.5:1 band', () => {
    const p = FREESTYLE_5IN;
    const twr = (p.maxThrust * 4) / (p.mass * GRAVITY);
    expect(twr).toBeGreaterThan(8);
    expect(twr).toBeLessThan(10.5);
  });

  it('hovers at 22-35% throttle', () => {
    const w = flatWorld();
    const q = makeQuad({ mode: 'angle' });
    airborne(q, 30);
    const thr = altHold(q, 30, 0.28);
    let sum = 0;
    let n = 0;
    run(q, w, 6, () => sticks(thr()), (t) => {
      if (t > 3) {
        sum += thr();
        n++;
      }
    });
    const hover = sum / n;
    expect(Math.abs(q.pos.y - 30)).toBeLessThan(0.5);
    expect(hover).toBeGreaterThan(0.22);
    expect(hover).toBeLessThan(0.35);
  });

  it('tops out between 130 and 175 km/h in level flight', () => {
    const w = flatWorld();
    let best = 0;
    // Hold a fixed nose-down angle at full throttle; the angle whose climb rate
    // is closest to zero is level top speed.
    let bestVv = Infinity;
    for (const angle of [70, 74, 78, 81, 84]) {
      const q = makeQuad({ mode: 'angle', angleLimit: angle });
      q.battery.infinite = true;
      airborne(q, 300);
      run(q, w, 9, () => sticks(1, 0, 1, 0));
      const vh = Math.hypot(q.vel.x, q.vel.z);
      if (Math.abs(q.vel.y) < bestVv) {
        bestVv = Math.abs(q.vel.y);
        best = vh;
      }
    }
    const kmh = best * 3.6;
    expect(kmh).toBeGreaterThan(130);
    expect(kmh).toBeLessThan(175);
  });

  it('free-falls with a sane terminal velocity when disarmed', () => {
    const w = flatWorld();
    const q = makeQuad();
    q.reset(0, 2000, 0);
    run(q, w, 12, () => sticks(0));
    const v = -q.vel.y;
    expect(v).toBeGreaterThan(20);
    expect(v).toBeLessThan(45);
  });
});

describe('rate controller', () => {
  for (const throttle of [0.25, 0.5, 0.9]) {
    it(`tracks a 400 deg/s roll step at ${throttle * 100}% throttle`, () => {
      const w = flatWorld();
      const q = makeQuad({ rcSmoothingHz: 400 });
      q.battery.infinite = true;
      airborne(q, 500);
      // settle
      run(q, w, 0.3, () => sticks(throttle));
      // stick for 400 deg/s on default Actual rates: solve 70 s + 600 s^2 = 400
      const s = (-70 + Math.sqrt(70 * 70 + 4 * 600 * 400)) / (2 * 600);
      let t90 = -1;
      let peak = 0;
      run(q, w, 0.35, () => sticks(throttle, s), (t) => {
        const rate = q.gyroDeg.roll;
        if (t90 < 0 && rate >= 360) t90 = t;
        if (rate > peak) peak = rate;
      });
      expect(t90).toBeGreaterThan(0);
      expect(t90).toBeLessThan(0.08);
      expect(peak).toBeLessThan(400 * 1.12);
      // steady state
      expect(Math.abs(q.gyroDeg.roll - 400)).toBeLessThan(15);
    });
  }

  it('tracks pitch and yaw steps without cross-coupling', () => {
    const w = flatWorld();
    const q = makeQuad();
    q.battery.infinite = true;
    airborne(q, 500);
    run(q, w, 0.3, () => sticks(0.4));
    run(q, w, 0.4, () => sticks(0.4, 0, 0.5, 0));
    expect(q.gyroDeg.pitch).toBeGreaterThan(170);
    expect(q.gyroDeg.pitch).toBeLessThan(200);
    expect(Math.abs(q.gyroDeg.roll)).toBeLessThan(8);
    airborne(q, 500);
    run(q, w, 0.3, () => sticks(0.4));
    run(q, w, 0.6, () => sticks(0.4, 0, 0, 0.5));
    expect(q.gyroDeg.yaw).toBeGreaterThan(165);
    expect(q.gyroDeg.yaw).toBeLessThan(205);
    expect(Math.abs(q.gyroDeg.roll)).toBeLessThan(8);
    expect(Math.abs(q.gyroDeg.pitch)).toBeLessThan(8);
  });

  it('holds attitude hands-off in acro (no drift)', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 100);
    run(q, w, 3, () => sticks(0.29));
    expect(Math.abs(q.attitude.roll * DEG)).toBeLessThan(0.5);
    expect(Math.abs(q.attitude.pitch * DEG)).toBeLessThan(0.5);
  });

  it('angle mode levels out and limits tilt', () => {
    const w = flatWorld();
    const q = makeQuad({ mode: 'angle', angleLimit: 40 });
    airborne(q, 200);
    run(q, w, 1.5, () => sticks(0.35, 1, 0, 0));
    expect(q.attitude.roll * DEG).toBeGreaterThan(36);
    expect(q.attitude.roll * DEG).toBeLessThan(44);
    run(q, w, 1.5, () => sticks(0.35));
    expect(Math.abs(q.attitude.roll * DEG)).toBeLessThan(2);
  });

  it('is stable at zero throttle thanks to airmode', () => {
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 800);
    run(q, w, 0.5, () => sticks(0.5));
    // chop throttle and ask for a flip
    run(q, w, 0.5, () => sticks(0, 0.8));
    expect(q.gyroDeg.roll).toBeGreaterThan(350);
    run(q, w, 0.6, () => sticks(0));
    expect(Math.abs(q.gyroDeg.roll)).toBeLessThan(20);
  });
});

describe('whoop preset', () => {
  it('hovers and tracks rates too (gains derive from the airframe)', () => {
    const w = flatWorld();
    const q = makeQuad({ mode: 'acro' }, TINY_WHOOP);
    q.battery.infinite = true;
    airborne(q, 50);
    run(q, w, 0.3, () => sticks(0.5));
    run(q, w, 0.4, () => sticks(0.5, 0.5));
    expect(q.gyroDeg.roll).toBeGreaterThan(165);
    expect(q.gyroDeg.roll).toBeLessThan(205);
    const twr = (TINY_WHOOP.maxThrust * 4) / (TINY_WHOOP.mass * GRAVITY);
    expect(twr).toBeGreaterThan(2.8);
    expect(twr).toBeLessThan(5);
  });
});

describe('determinism', () => {
  it('same inputs give the same trajectory', () => {
    const fly = () => {
      const w = flatWorld();
      const q = makeQuad();
      airborne(q, 50);
      run(q, w, 2, (t) => sticks(0.4 + 0.2 * Math.sin(t * 3), 0.3 * Math.sin(t * 5), 0.2, 0.1));
      return [q.pos.x, q.pos.y, q.pos.z, q.quat.w];
    };
    expect(fly()).toEqual(fly());
  });
});

export { DT };

describe('acro trainer', () => {
  it('lets the pilot fly rate mode but stops the tilt at the limit', () => {
    const w = flatWorld();
    const q = makeQuad({ mode: 'acro', acroTrainerLimit: 30 });
    q.battery.infinite = true;
    airborne(q, 300);
    let maxRoll = 0;
    run(q, w, 2, () => sticks(0.4, 1, 0, 0), () => {
      maxRoll = Math.max(maxRoll, q.attitude.roll * DEG);
    });
    expect(maxRoll).toBeGreaterThan(26);
    expect(maxRoll).toBeLessThan(36);
    // releasing the stick does NOT self-level: it is still rate mode
    run(q, w, 1, () => sticks(0.4));
    expect(q.attitude.roll * DEG).toBeGreaterThan(24);
  });
});
