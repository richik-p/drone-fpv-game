/**
 * R-1: the simulation advances in fixed 1 ms ticks whatever the display rate,
 * and frame-rate stick input does not make the controller rough.
 */
import { describe, expect, it } from 'vitest';
import { FixedStepper } from '../src/sim/stepper';
import type { Sticks } from '../src/sim/controller';
import { airborne, flatWorld, makeQuad, sticks } from './helpers';

const DEG = 180 / Math.PI;

/** Fly `seconds` the way the game loop will: one stick sample per frame. */
function flyAtFps(fps: number, seconds: number, pilot: (t: number) => Sticks, onTick?: (q: ReturnType<typeof makeQuad>) => void) {
  const w = flatWorld();
  const q = makeQuad();
  q.battery.infinite = true;
  q.fc.setInputRate(fps);
  airborne(q, 400);
  const stepper = new FixedStepper(0.001);
  const total = Math.round(seconds * 1000);
  let ticks = 0;
  let frames = 0;
  while (ticks < total) {
    const input = pilot(ticks * 0.001);
    let n = stepper.advance(1 / fps);
    if (ticks + n > total) n = total - ticks;
    for (let i = 0; i < n; i++) {
      q.step(0.001, input, w);
      onTick?.(q);
    }
    ticks += n;
    frames++;
  }
  return { q, ticks, frames };
}

describe('fixed-step loop (R-1)', () => {
  it('runs the same number of ticks per second at any frame rate', () => {
    for (const fps of [24, 30, 59.94, 60, 75, 120, 144, 240]) {
      const s = new FixedStepper(0.001);
      let ticks = 0;
      const frames = Math.round(fps * 10);
      for (let i = 0; i < frames; i++) ticks += s.advance(1 / fps);
      const simulated = ticks * 0.001;
      const real = frames / fps;
      expect(Math.abs(simulated - real)).toBeLessThan(0.0011);
      expect(s.alpha).toBeGreaterThanOrEqual(0);
      expect(s.alpha).toBeLessThan(1);
    }
  });

  it('drops a long stall instead of spiralling', () => {
    const s = new FixedStepper(0.001);
    expect(s.advance(3)).toBe(50);
    expect(s.advance(0)).toBe(0);
    expect(s.advance(-1)).toBe(0);
    expect(s.advance(Number.NaN)).toBe(0);
  });

  it('with held sticks the trajectory is identical at 30, 60 and 144 fps', () => {
    const held = () => sticks(0.42, 0.12, 0.2, -0.05);
    const ref = flyAtFps(1000, 3, held).q;
    for (const fps of [30, 60, 144]) {
      const { q, ticks } = flyAtFps(fps, 3, held);
      expect(ticks).toBe(3000);
      // The only frame-rate dependence is the stick-smoothing cutoff, which
      // acts on the first few tens of milliseconds as the held value arrives.
      expect(q.pos.distanceTo(ref.pos)).toBeLessThan(0.35);
      expect(Math.abs(q.vel.length() - ref.vel.length())).toBeLessThan(0.25);
    }
    // And with smoothing pinned, it is exact.
    const exact = (fps: number) => {
      const w = flatWorld();
      const q = makeQuad({ rcSmoothingHz: 50 });
      q.battery.infinite = true;
      airborne(q, 400);
      const st = new FixedStepper(0.001);
      let ticks = 0;
      while (ticks < 3000) {
        let n = st.advance(1 / fps);
        if (ticks + n > 3000) n = 3000 - ticks;
        for (let i = 0; i < n; i++) q.step(0.001, held(), w);
        ticks += n;
      }
      return [q.pos.x, q.pos.y, q.pos.z, q.quat.x, q.quat.y, q.quat.z, q.quat.w];
    };
    expect(exact(30)).toEqual(exact(144));
    expect(exact(60)).toEqual(exact(144));
  });

  it('with moving sticks, lower frame rates differ only by input delay', () => {
    // A gentle weave: 0.5 Hz roll, 0.3 Hz pitch.
    const pilot = (t: number) => sticks(0.4, 0.25 * Math.sin(t * Math.PI), 0.15 * Math.sin(t * 0.6 * Math.PI), 0);
    const ref = flyAtFps(1000, 4, pilot).q;
    let prev = 0;
    for (const fps of [144, 60, 30]) {
      const { q } = flyAtFps(fps, 4, pilot);
      const err = q.pos.distanceTo(ref.pos);
      // Bounded, and it grows as the frame rate falls: that is latency, not instability.
      expect(err).toBeLessThan(6);
      expect(err).toBeGreaterThanOrEqual(prev - 0.05);
      prev = err;
      expect(q.crashed).toBe(false);
    }
  });
});

describe('stick smoothing follows the input rate', () => {
  it('sizes the cutoff as 0.375 x input rate (the Betaflight rule) with a 30 Hz floor', () => {
    const q = makeQuad();
    q.fc.setInputRate(144);
    expect(q.fc.smoothingCutoff).toBeCloseTo(54, 6);
    q.fc.setInputRate(240);
    expect(q.fc.smoothingCutoff).toBeCloseTo(90, 6);
    q.fc.setInputRate(60);
    expect(q.fc.smoothingCutoff).toBe(30);
    q.fc.setInputRate(30);
    expect(q.fc.smoothingCutoff).toBe(30);
    q.fc.setInputRate(1000);
    expect(q.fc.smoothingCutoff).toBe(120);
    q.fc.setInputRate(Number.NaN);
    expect(q.fc.smoothingCutoff).toBe(120);
    expect(makeQuad({ rcSmoothingHz: 80 }).fc.smoothingCutoff).toBe(80);
  });

  it('frame-rate input: no motor kicks, no visible shake, and battery drain does not depend on frame rate', () => {
    // Smooth 1.5 Hz stick motion, sampled once per frame. 2.0 s analysis
    // window = whole periods of the stick motion and of every frame rate.
    const pilot = (t: number) => sticks(0.5, 0.6 * Math.sin(t * 2 * Math.PI * 1.5));
    const measure = (fps: number, smoothing: number) => {
      const w = flatWorld();
      const q = makeQuad({ rcSmoothingHz: smoothing });
      q.effects.propWash = false;
      q.fc.setInputRate(fps);
      airborne(q, 600);
      const stepper = new FixedStepper(0.001);
      const prev = [NaN, NaN, NaN, NaN];
      const gyro: number[] = [];
      let kick = 0;
      let current = 0;
      let ticks = 0;
      while (ticks < 2400) {
        const input = pilot(ticks * 0.001);
        let k = stepper.advance(1 / fps);
        if (ticks + k > 2400) k = 2400 - ticks;
        for (let j = 0; j < k; j++) {
          q.step(0.001, input, w);
          ticks++;
          for (let i = 0; i < 4; i++) {
            const c = q.fc.motorOut[i]!;
            if (ticks > 400 && Number.isFinite(prev[i]!)) kick = Math.max(kick, Math.abs(c - prev[i]!));
            prev[i] = c;
          }
          if (ticks > 400) {
            current += q.battery.current;
            gyro.push(q.gyroDeg.roll);
          }
        }
      }
      // Amplitude of the body-rate component at exactly the frame frequency.
      let re = 0;
      let im = 0;
      for (let i = 0; i < gyro.length; i++) {
        const a = 2 * Math.PI * fps * i * 0.001;
        re += gyro[i]! * Math.cos(a);
        im += gyro[i]! * Math.sin(a);
      }
      return { kick, current: current / gyro.length, ripple: (2 / gyro.length) * Math.hypot(re, im) };
    };
    const ideal = measure(1000, 0);
    for (const fps of [30, 60, 144]) {
      const auto = measure(fps, 0);
      const raw = measure(fps, 400);
      // The problem is real: unsmoothed frame-rate input kicks the motors every frame.
      expect(raw.kick).toBeGreaterThan(0.04);
      // The airframe never visibly shakes at the frame rate (0.1 deg/s on a ~240 deg/s move).
      expect(auto.ripple).toBeLessThan(0.1);
      if (fps >= 60) {
        // No tick moves a motor by 1% of its range, and the pack drains within
        // 2% of what an ideal continuous stick would draw.
        expect(auto.kick).toBeLessThan(0.01);
        expect(Math.abs(auto.current / ideal.current - 1)).toBeLessThan(0.02);
      } else {
        // Known degradation at 30 fps: the 30 Hz floor trades ripple for
        // latency. Bounded here so it cannot get worse unnoticed.
        expect(auto.kick).toBeLessThan(0.025);
        expect(auto.current / ideal.current).toBeLessThan(1.08);
      }
      // Smoothing must always beat no smoothing.
      expect(auto.kick).toBeLessThan(raw.kick / 3);
      expect(auto.current).toBeLessThan(raw.current);
    }
  });

  it('60 fps input responds within the filter-limited time plus one frame', () => {
    // A 400 deg/s roll step. Unsmoothed, frame-aligned t90 is 46 ms; the 30 Hz
    // filter may add at most 3 ms, and sampling adds between zero and one frame.
    const s = (-70 + Math.sqrt(70 * 70 + 4 * 600 * 400)) / (2 * 600);
    const t90For = (stepAt: number) => {
      let t90 = -1;
      let peak = 0;
      let tick = 0;
      flyAtFps(60, stepAt + 0.5, (t) => sticks(0.4, t >= stepAt ? s : 0), (q) => {
        tick++;
        const t = tick * 0.001 - stepAt;
        if (t < 0) return;
        if (t90 < 0 && q.gyroDeg.roll >= 360) t90 = t;
        peak = Math.max(peak, q.gyroDeg.roll);
      });
      expect(peak).toBeLessThan(400 * 1.12);
      return t90;
    };
    // 0.400 s is exactly on a 60 fps frame boundary: no sampling delay.
    const aligned = t90For(0.4);
    expect(aligned).toBeGreaterThan(0.03);
    expect(aligned).toBeLessThanOrEqual(0.049);
    // Steps landing mid-frame and just after a frame wait for the next sample.
    const mid = t90For(0.408);
    const late = t90For(0.401);
    expect(mid).toBeGreaterThan(aligned + 0.004);
    expect(late).toBeGreaterThan(mid);
    expect(late).toBeLessThanOrEqual(aligned + 0.0175);
  });
});

describe('rate loop stability', () => {
  for (const throttle of [0.25, 0.5, 0.9, 1.0]) {
    it(`holds a 400 deg/s roll without oscillating at ${throttle * 100}% throttle`, () => {
      const w = flatWorld();
      const q = makeQuad({ rcSmoothingHz: 400 });
      q.battery.infinite = true;
      airborne(q, 900);
      const s = (-70 + Math.sqrt(70 * 70 + 4 * 600 * 400)) / (2 * 600);
      for (let i = 0; i < 300; i++) q.step(0.001, sticks(throttle), w);
      let sum = 0;
      let sum2 = 0;
      let n = 0;
      for (let i = 0; i < 700; i++) {
        q.step(0.001, sticks(throttle, s), w);
        if (i >= 350) {
          sum += q.gyroDeg.roll;
          sum2 += q.gyroDeg.roll ** 2;
          n++;
        }
      }
      const mean = sum / n;
      const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
      expect(Math.abs(mean - 400)).toBeLessThan(3);
      expect(std).toBeLessThan(1.5);
    });
  }

  it('rejects a 300 deg/s knock, then restores the attitude it had', () => {
    // In a rate loop the I-term integrates rate error, i.e. angle. After a
    // knock it should stop the rotation quickly and then roll the quad back.
    const w = flatWorld();
    const q = makeQuad();
    airborne(q, 300);
    for (let i = 0; i < 300; i++) q.step(0.001, sticks(0.3), w);
    q.omega.z -= 300 / DEG; // sudden roll-right disturbance
    let stoppedAt = -1;
    let peakAngle = 0;
    let rateAt600 = 0;
    let angleAt500 = 0;
    for (let i = 1; i <= 800; i++) {
      q.step(0.001, sticks(0.3), w);
      const angle = q.attitude.roll * DEG;
      if (stoppedAt < 0 && q.gyroDeg.roll <= 0) stoppedAt = i;
      if (angle > peakAngle) peakAngle = angle;
      if (i === 500) angleAt500 = angle;
      if (i === 600) rateAt600 = q.gyroDeg.roll;
    }
    // Rotation arrested within 60 ms...
    expect(stoppedAt).toBeGreaterThan(0);
    expect(stoppedAt).toBeLessThan(60);
    // ...having deflected only a few degrees...
    expect(peakAngle).toBeLessThan(8);
    // ...then returned to where it was, and settled.
    expect(Math.abs(angleAt500)).toBeLessThan(1);
    expect(Math.abs(rateAt600)).toBeLessThan(3);
  });
});
