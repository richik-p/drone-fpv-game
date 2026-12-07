/**
 * The Easy assist: height hold on top of self-levelling. The throttle stick at
 * half holds the height, above half climbs, below half descends.
 */
import { describe, expect, it } from 'vitest';
import { EASY_ANGLE_LIMIT } from '../src/sim/controller';
import { TINY_WHOOP } from '../src/sim/params';
import { World } from '../src/sim/world';
import { airborne, flatWorld, makeQuad, run, sticks } from './helpers';

const EASY = { mode: 'angle' as const, altHold: true, angleLimit: EASY_ANGLE_LIMIT };
const HOLD = 0.5;

/** A quad sitting on flat ground, armed, in Easy. */
function onThePad(params = undefined as Parameters<typeof makeQuad>[1]) {
  const w = flatWorld();
  const q = makeQuad(EASY, params);
  q.reset(0, 0.06, 0);
  // Let it settle on its feet before arming.
  run(q, w, 0.5, () => sticks(HOLD));
  expect(q.arm(sticks(HOLD))).toBeNull();
  return { q, w };
}

describe('Easy assist: height hold', () => {
  it('arms with the stick at rest in the middle, and refuses while a climb is held', () => {
    const w = flatWorld();
    const q = makeQuad(EASY);
    q.reset(0, 0.06, 0);
    run(q, w, 0.3, () => sticks(HOLD));
    expect(q.arm(sticks(1))).toMatch(/climb/i);
    expect(q.arm(sticks(HOLD))).toBeNull();
    // Without height hold the same stick position is refused, as before.
    const manual = makeQuad({ mode: 'angle' });
    manual.reset(0, 0.06, 0);
    expect(manual.arm(sticks(HOLD))).toMatch(/throttle/i);
  });

  it('stays on the ground, motors at idle, until a climb is asked for', () => {
    const { q, w } = onThePad();
    run(q, w, 3, () => sticks(HOLD));
    expect(q.agl).toBeLessThan(0.15);
    expect(q.fc.landed).toBe(true);
    expect(q.crashed).toBe(false);
    // Idle motors: a small fraction of the thrust that would lift it.
    const thrust = q.motorThrust.reduce((a, b) => a + b, 0);
    expect(thrust).toBeLessThan(q.params.mass * 9.80665 * 0.2);
  });

  it('climbs at the set rate, then holds its height when the stick is let go', () => {
    const { q, w } = onThePad();
    let vyAtTwo = 0;
    run(q, w, 2.5, () => sticks(1), (t) => {
      if (Math.abs(t - 2) < 0.0006) vyAtTwo = q.vel.y;
    });
    expect(vyAtTwo).toBeGreaterThan(3.2);
    expect(vyAtTwo).toBeLessThan(4.6);
    const top = q.pos.y;
    expect(top).toBeGreaterThan(5);

    let lo = Infinity;
    let hi = -Infinity;
    run(q, w, 6, () => sticks(HOLD), (t) => {
      if (t > 2) {
        lo = Math.min(lo, q.pos.y);
        hi = Math.max(hi, q.pos.y);
      }
    });
    // It stops within about a metre of where the stick was let go and then stays put.
    expect(Math.abs((lo + hi) / 2 - top)).toBeLessThan(1.5);
    expect(hi - lo).toBeLessThan(0.15);
    expect(Math.abs(q.vel.y)).toBeLessThan(0.1);
  });

  it('holds its height while flying forward, turning and stopping', () => {
    const w = flatWorld();
    const q = makeQuad(EASY);
    airborne(q, 20);
    run(q, w, 2, () => sticks(HOLD));
    const y0 = q.pos.y;
    let worst = 0;
    const track = (): void => {
      worst = Math.max(worst, Math.abs(q.pos.y - y0));
    };
    run(q, w, 4, () => sticks(HOLD, 0, 1, 0), track); // full forward
    expect(Math.hypot(q.vel.x, q.vel.z)).toBeGreaterThan(8);
    run(q, w, 3, () => sticks(HOLD, 0.8, 0.6, 0.7), track); // banked turn
    run(q, w, 3, () => sticks(HOLD, 0, -1, 0), track); // hard stop and back up
    run(q, w, 3, () => sticks(HOLD), track);
    expect(worst).toBeLessThan(1.2);
    expect(Math.abs(q.pos.y - y0)).toBeLessThan(0.3);
  });

  it('descends at the set rate and lands without breaking anything', () => {
    const w = flatWorld();
    const q = makeQuad(EASY);
    airborne(q, 12);
    run(q, w, 1.5, () => sticks(HOLD));
    let vyMid = 0;
    run(q, w, 8, () => sticks(0), (t) => {
      if (Math.abs(t - 2) < 0.0006) vyMid = q.vel.y;
    });
    expect(vyMid).toBeLessThan(-2.3);
    expect(vyMid).toBeGreaterThan(-3.5);
    expect(q.crashed).toBe(false);
    expect(q.onGround).toBe(true);
    expect(q.fc.landed).toBe(true);
    expect(q.maxImpact).toBeLessThan(4);
    // And it stays down with the stick let go.
    run(q, w, 2, () => sticks(HOLD));
    expect(q.agl).toBeLessThan(0.15);
  });

  it('stays down if the stick is let go at the moment of touchdown', () => {
    const w = flatWorld();
    const q = makeQuad(EASY);
    airborne(q, 4);
    let touched = -1;
    // Full descent, and the stick released a moment after the feet first touch: the bounce must not become a hover.
    run(q, w, 8, (t) => sticks(touched >= 0 && t > touched + 0.03 ? HOLD : 0), (t) => {
      if (touched < 0 && q.onGround) touched = t;
    });
    expect(touched).toBeGreaterThan(0);
    expect(q.fc.landed).toBe(true);
    expect(q.agl).toBeLessThan(0.15);
    expect(q.crashed).toBe(false);
  });

  it('hovers no lower than a safe height when the stick is let go near the ground', () => {
    const { q, w } = onThePad();
    // A short tap of climb, then hands off.
    run(q, w, 0.15, () => sticks(1));
    run(q, w, 5, () => sticks(HOLD));
    expect(q.agl).toBeGreaterThan(1);
    expect(q.agl).toBeLessThan(1.6);
    expect(Math.abs(q.vel.y)).toBeLessThan(0.1);
  });

  it('climbs over rising ground instead of flying into it', () => {
    // The real terrain, without trees or buildings: fly straight lines out from the field, hands off the height.
    const w = new World();
    let climbed = 0;
    for (const heading of [0, 0.9, 1.8, 2.7, 3.6, 4.5, 5.4]) {
      const q = makeQuad(EASY);
      q.reset(0, w.heightAt(0, 40) + 3, 40, heading);
      q.armed = true;
      q.fc.engageAirmode();
      let lowest = Infinity;
      const groundAtStart = w.heightAt(0, 40);
      let highestGround = groundAtStart;
      run(q, w, 30, () => sticks(HOLD, 0, 1, 0), () => {
        lowest = Math.min(lowest, q.agl);
        highestGround = Math.max(highestGround, w.heightAt(q.pos.x, q.pos.z));
      });
      expect(q.crashed, `heading ${heading}`).toBe(false);
      expect(lowest, `heading ${heading}`).toBeGreaterThan(0.8);
      climbed = Math.max(climbed, highestGround - groundAtStart);
    }
    // At least one of those lines really went uphill, or the test proves nothing.
    expect(climbed).toBeGreaterThan(8);
  });

  it('catches itself if it leaves the ground while landed', () => {
    const { q, w } = onThePad();
    run(q, w, 1, () => sticks(HOLD));
    expect(q.fc.landed).toBe(true);
    // Knocked 6 m into the air with the stick at rest (in play: sliding off a roof, a blast).
    q.pos.y += 6;
    run(q, w, 4, () => sticks(HOLD));
    expect(q.fc.landed).toBe(false);
    expect(q.crashed).toBe(false);
    expect(q.agl).toBeGreaterThan(1);
    expect(Math.abs(q.vel.y)).toBeLessThan(0.2);
  });

  it('lands without tipping over when the descent is held while still moving', () => {
    for (const speed of [3, 6, 10, 15]) {
      for (const sideways of [false, true]) {
        const w = flatWorld();
        const q = makeQuad(EASY);
        airborne(q, 4);
        if (sideways) q.vel.set(speed, 0, 0);
        else q.vel.set(0, 0, -speed);
        // Hands off everything but the descent, as a beginner would.
        run(q, w, 12, () => sticks(0));
        const what = `${speed} m/s ${sideways ? 'sideways' : 'forward'}`;
        expect(q.crashed, what).toBe(false);
        expect(q.fc.landed, what).toBe(true);
        expect(Math.hypot(q.vel.x, q.vel.z), what).toBeLessThan(0.3);
        // Still the right way up.
        expect(Math.abs(q.attitude.roll), what).toBeLessThan(0.3);
        expect(Math.abs(q.attitude.pitch), what).toBeLessThan(0.3);
      }
    }
  });

  it('lands without tipping over with the forward key still held', () => {
    const w = flatWorld();
    const q = makeQuad(EASY);
    airborne(q, 5);
    run(q, w, 2, () => sticks(HOLD, 0, 1, 0));
    // Descent and full forward together, all the way down.
    run(q, w, 12, () => sticks(0, 0, 1, 0));
    expect(q.crashed).toBe(false);
    expect(q.onGround).toBe(true);
  });

  it('slows the last part of a descent', () => {
    const w = flatWorld();
    const q = makeQuad(EASY);
    airborne(q, 10);
    let atTwo = 0;
    let touch = 0;
    run(q, w, 12, () => sticks(0), () => {
      if (atTwo === 0 && q.agl < 2) atTwo = -q.vel.y;
      if (touch === 0 && q.onGround) touch = q.maxImpact;
    });
    expect(atTwo).toBeGreaterThan(1.5);
    expect(q.maxImpact).toBeLessThan(1.5);
  });

  it('treats the lake as the ground: hands-off it stays above the water', () => {
    const w = new World();
    // Somewhere in the lake: the lowest ground on a coarse grid, which must be under water.
    let wx = 0;
    let wz = 0;
    let low = Infinity;
    for (let x = -450; x <= 450; x += 15) {
      for (let z = -450; z <= 450; z += 15) {
        const hgt = w.heightAt(x, z);
        if (hgt < low) {
          low = hgt;
          wx = x;
          wz = z;
        }
      }
    }
    expect(low).toBeLessThan(w.waterLevel - 0.5);
    const q = makeQuad(EASY);
    q.reset(wx, w.waterLevel + 0.6, wz);
    q.armed = true;
    q.fc.engageAirmode();
    run(q, w, 5, () => sticks(HOLD));
    expect(q.crashed).toBe(false);
    // Height above the water, and at least the usual safe height.
    expect(q.agl).toBeCloseTo(q.pos.y - w.waterLevel, 3);
    expect(q.agl).toBeGreaterThan(1);
  });

  it('counts a roof as somewhere to land', () => {
    const w = flatWorld();
    // A flat roof 3 m up.
    w.addBox({ cx: 0, cy: 2.85, cz: 0, hx: 4, hy: 0.15, hz: 4, yaw: 0 });
    const q = makeQuad(EASY);
    airborne(q, 6);
    run(q, w, 10, () => sticks(0));
    expect(q.crashed).toBe(false);
    expect(q.pos.y).toBeGreaterThan(2.9);
    expect(q.pos.y).toBeLessThan(3.3);
    expect(q.fc.landed).toBe(true);
    // And it stays there with the stick let go.
    run(q, w, 2, () => sticks(HOLD));
    expect(q.pos.y).toBeLessThan(3.3);
    expect(q.fc.landed).toBe(true);
  });

  it('takes off again after landing', () => {
    const w = flatWorld();
    const q = makeQuad(EASY);
    airborne(q, 3);
    run(q, w, 4, () => sticks(0));
    expect(q.fc.landed).toBe(true);
    run(q, w, 2, () => sticks(1));
    expect(q.agl).toBeGreaterThan(3);
    expect(q.crashed).toBe(false);
  });

  it('holds against a gusty wind', () => {
    const w = flatWorld();
    w.windConfig = { speed: 6, heading: 0.4, gust: 0.5 };
    const q = makeQuad(EASY);
    airborne(q, 25);
    run(q, w, 2, () => sticks(HOLD));
    const y0 = q.pos.y;
    let worst = 0;
    run(q, w, 10, () => sticks(HOLD), () => {
      worst = Math.max(worst, Math.abs(q.pos.y - y0));
    });
    expect(worst).toBeLessThan(0.8);
  });

  it('works on the small whoop too', () => {
    const { q, w } = onThePad(TINY_WHOOP);
    run(q, w, 2, () => sticks(1));
    expect(q.agl).toBeGreaterThan(2);
    const top = q.pos.y;
    run(q, w, 5, () => sticks(HOLD));
    expect(Math.abs(q.pos.y - top)).toBeLessThan(1.5);
    expect(Math.abs(q.vel.y)).toBeLessThan(0.15);
    run(q, w, 8, () => sticks(0));
    expect(q.crashed).toBe(false);
    expect(q.fc.landed).toBe(true);
  });

  it('keeps holding as the battery sags', () => {
    const w = flatWorld();
    const q = makeQuad(EASY);
    airborne(q, 15);
    q.battery.usedMah = q.params.battery.capacityMah * 0.75;
    run(q, w, 2, () => sticks(HOLD));
    const y0 = q.pos.y;
    run(q, w, 20, () => sticks(HOLD));
    expect(Math.abs(q.pos.y - y0)).toBeLessThan(0.4);
  });
});
