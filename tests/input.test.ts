import { describe, expect, it } from 'vitest';
import {
  centredAxis,
  climbFromProfile,
  fullAxis,
  MappingWizard,
  readSwitch,
  standardGamepadProfile,
  sticksFromProfile,
  type AxisMap,
} from '../src/input/profile';
import { maxRate } from '../src/sim/rates';
import { importBetaflightRates } from '../src/sim/ratesImport';

const sticks = () => ({ roll: 0, pitch: 0, yaw: 0, throttle: 0 });

describe('axis mapping', () => {
  const plain: AxisMap = { index: 0, lo: -1, hi: 1, center: 0 };
  const inverted: AxisMap = { index: 0, lo: 1, hi: -1, center: 0 };

  it('maps a centred axis to -1..1 and clamps', () => {
    expect(centredAxis(0, plain, 0)).toBe(0);
    expect(centredAxis(0.5, plain, 0)).toBeCloseTo(0.5, 6);
    expect(centredAxis(-1, plain, 0)).toBeCloseTo(-1, 6);
    expect(centredAxis(1.4, plain, 0)).toBe(1);
  });

  it('honours an inverted axis', () => {
    expect(centredAxis(-1, inverted, 0)).toBeCloseTo(1, 6);
    expect(centredAxis(0.25, inverted, 0)).toBeCloseTo(-0.25, 6);
  });

  it('uses the measured centre and each side separately', () => {
    const lopsided: AxisMap = { index: 0, lo: -0.9, hi: 0.8, center: 0.1 };
    expect(centredAxis(0.1, lopsided, 0)).toBe(0);
    expect(centredAxis(0.8, lopsided, 0)).toBeCloseTo(1, 6);
    expect(centredAxis(-0.9, lopsided, 0)).toBeCloseTo(-1, 6);
    expect(centredAxis(0.45, lopsided, 0)).toBeCloseTo(0.5, 6);
  });

  it('applies a deadzone without a step at its edge', () => {
    expect(centredAxis(0.05, plain, 0.08)).toBe(0);
    expect(centredAxis(0.081, plain, 0.08)).toBeLessThan(0.01);
    expect(centredAxis(1, plain, 0.08)).toBeCloseTo(1, 6);
  });

  it('maps a full-travel throttle to 0..1', () => {
    const t: AxisMap = { index: 0, lo: -1, hi: 1, center: 0 };
    expect(fullAxis(-1, t)).toBe(0);
    expect(fullAxis(0, t)).toBeCloseTo(0.5, 6);
    expect(fullAxis(1, t)).toBe(1);
    expect(fullAxis(1, { index: 0, lo: 1, hi: -1, center: 0 })).toBe(0);
  });

  it('reads button and axis switches', () => {
    expect(readSwitch(null, [], [])).toBe(false);
    expect(readSwitch({ kind: 'button', index: 1 }, [], [{ pressed: false }, { pressed: true }])).toBe(true);
    expect(readSwitch({ kind: 'axis', index: 0, onAbove: true, threshold: 0 }, [0.9], [])).toBe(true);
    expect(readSwitch({ kind: 'axis', index: 0, onAbove: false, threshold: 0 }, [0.9], [])).toBe(false);
  });
});

describe('standard gamepad profile', () => {
  const p = standardGamepadProfile('pad');

  it('is Mode 2 with stick-up as positive', () => {
    // axes: left X, left Y, right X, right Y; up reads -1.
    const s = sticksFromProfile(p, [1, 0, 0, -1], sticks());
    expect(s.yaw).toBeCloseTo(1, 6);
    expect(s.pitch).toBeCloseTo(1, 6);
    expect(s.roll).toBe(0);
  });

  it('has a centre-up throttle: centre and below are zero', () => {
    expect(sticksFromProfile(p, [0, 0, 0, 0], sticks()).throttle).toBe(0);
    expect(sticksFromProfile(p, [0, 1, 0, 0], sticks()).throttle).toBe(0);
    expect(sticksFromProfile(p, [0, -1, 0, 0], sticks()).throttle).toBeCloseTo(1, 6);
    expect(sticksFromProfile(p, [0, -0.54, 0, 0], sticks()).throttle).toBeCloseTo(0.5, 2);
  });
});

/** Drive the wizard with a scripted controller. `pose(t)` returns the axes at time t within a phase. */
function run(w: MappingWizard, seconds: number, pose: (t: number) => number[], buttons: { pressed: boolean }[] = []): void {
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) w.update(dt, pose(t), buttons);
}

describe('climb control for height hold', () => {
  it('reads a spring-centred stick as up, hold and down', () => {
    const p = standardGamepadProfile('pad');
    // Left stick Y is axis 1; up reads -1.
    expect(climbFromProfile(p, [0, 0, 0, 0])).toBe(0);
    expect(climbFromProfile(p, [0, -1, 0, 0])).toBeCloseTo(1, 6);
    expect(climbFromProfile(p, [0, 1, 0, 0])).toBeCloseTo(-1, 6);
    // Inside the deadzone it is still "hold".
    expect(climbFromProfile(p, [0, -0.05, 0, 0])).toBe(0);
  });

  it('reads a throttle that stays put as hold at half travel', () => {
    const p = standardGamepadProfile('radio');
    p.throttleMode = 'full';
    p.axes.throttle = { index: 1, lo: -1, hi: 1, center: 0 };
    expect(climbFromProfile(p, [0, 0, 0, 0])).toBeCloseTo(0, 6);
    expect(climbFromProfile(p, [0, 1, 0, 0])).toBeCloseTo(1, 6);
    expect(climbFromProfile(p, [0, -1, 0, 0])).toBeCloseTo(-1, 6);
  });
});

describe('mapping wizard', () => {
  it('works out a radio: any axis order, throttle that stays put, a switch for arming', () => {
    // A radio that reports roll, pitch, throttle, yaw, switch. Pitch reads negative when pushed forward.
    const w = new MappingWizard('radio');
    const rest = [0, 0, -1, 0, -1];
    run(w, 3.2, (t) => [Math.sin(t * 9), Math.cos(t * 9), Math.sin(t * 7), Math.cos(t * 7), -1]);
    expect(w.step).toBe('rest');
    run(w, 1.4, () => rest);
    expect(w.step).toBe('throttle');
    run(w, 0.6, () => [0, 0, 1, 0, -1]);
    expect(w.step).toBe('yaw');
    run(w, 0.3, () => rest);
    run(w, 0.6, () => [0, 0, -1, 1, -1]);
    expect(w.step).toBe('pitch');
    run(w, 0.3, () => rest);
    run(w, 0.6, () => [0, -1, -1, 0, -1]);
    expect(w.step).toBe('roll');
    run(w, 0.3, () => rest);
    run(w, 0.6, () => [1, 0, -1, 0, -1]);
    expect(w.step).toBe('arm');
    run(w, 0.3, () => rest);
    run(w, 0.2, () => [0, 0, -1, 0, 1]);
    expect(w.step).toBe('done');

    const p = w.result();
    expect(p).not.toBeNull();
    if (!p) return;
    expect(p.throttleMode).toBe('full');
    expect(p.deadzone).toBe(0);
    expect([p.axes.roll.index, p.axes.pitch.index, p.axes.throttle.index, p.axes.yaw.index]).toEqual([0, 1, 2, 3]);
    expect(p.arm).toEqual({ kind: 'axis', index: 4, onAbove: true, threshold: 0 });

    const low = sticksFromProfile(p, [0, 0, -1, 0, -1], sticks());
    expect(low.throttle).toBeCloseTo(0, 2);
    const mid = sticksFromProfile(p, [0.5, -0.5, 0, -0.5, -1], sticks());
    expect(mid.throttle).toBeCloseTo(0.5, 2);
    expect(mid.roll).toBeCloseTo(0.5, 2);
    expect(mid.pitch).toBeCloseTo(0.5, 2); // forward is positive, although the raw axis is negative
    expect(mid.yaw).toBeCloseTo(-0.5, 2);
    expect(sticksFromProfile(p, [0, 0, 1, 0, -1], sticks()).throttle).toBeCloseTo(1, 2);
  });

  it('recognises a spring-centred throttle and a button for arming', () => {
    const w = new MappingWizard('pad');
    const rest = [0.02, -0.01, 0.01, 0];
    const up = { pressed: false };
    run(w, 3.2, (t) => [Math.sin(t * 9), Math.cos(t * 9), Math.sin(t * 7), Math.cos(t * 7)], [up]);
    run(w, 1.4, () => rest, [up]);
    run(w, 0.6, () => [0, -1, 0, 0], [up]); // throttle: left stick up
    run(w, 0.3, () => rest, [up]);
    run(w, 0.6, () => [1, 0, 0, 0], [up]); // yaw right
    run(w, 0.3, () => rest, [up]);
    run(w, 0.6, () => [0, 0, 0, -1], [up]); // pitch forward
    run(w, 0.3, () => rest, [up]);
    run(w, 0.6, () => [0, 0, 1, 0], [up]); // roll right
    run(w, 0.3, () => rest, [up]);
    expect(w.step).toBe('arm');
    run(w, 0.1, () => rest, [{ pressed: true }]);
    expect(w.step).toBe('done');
    const p = w.result();
    expect(p).not.toBeNull();
    if (!p) return;
    expect(p.throttleMode).toBe('centerUp');
    expect(p.deadzone).toBeGreaterThan(0);
    expect(p.arm).toEqual({ kind: 'button', index: 0 });
    expect(sticksFromProfile(p, rest, sticks()).throttle).toBe(0);
    expect(sticksFromProfile(p, [0, -1, 0, 0], sticks()).throttle).toBeCloseTo(1, 2);
    expect(sticksFromProfile(p, [0, 1, 0, 0], sticks()).throttle).toBe(0);
  });

  it('gives full travel both ways even if the sweep missed a corner', () => {
    // The sweep reaches only -0.5 on roll; the roll step itself reaches +1.
    const w = new MappingWizard('radio');
    const rest = [0, 0, -1, 0];
    run(w, 3.2, (t) => [Math.max(-0.5, Math.sin(t * 9)), Math.cos(t * 9), Math.sin(t * 7), Math.cos(t * 7)]);
    run(w, 1.4, () => rest);
    run(w, 0.6, () => [0, 0, 1, 0]);
    run(w, 0.3, () => rest);
    run(w, 0.6, () => [0, 0, -1, 1]);
    run(w, 0.3, () => rest);
    run(w, 0.6, () => [0, 1, -1, 0]);
    run(w, 0.3, () => rest);
    run(w, 0.6, () => [1, 0, -1, 0]);
    run(w, 0.3, () => rest);
    w.skip();
    const p = w.result();
    expect(p).not.toBeNull();
    if (!p) return;
    expect(sticksFromProfile(p, [-1, 0, -1, 0], sticks()).roll).toBeCloseTo(-1, 6);
    expect(sticksFromProfile(p, [-0.5, 0, -1, 0], sticks()).roll).toBeCloseTo(-0.5, 6);
    expect(sticksFromProfile(p, [1, 0, -1, 0], sticks()).roll).toBeCloseTo(1, 6);
    expect(p.arm).toBeNull();
  });

  it('gives no profile until every stick has been found', () => {
    const w = new MappingWizard('x');
    expect(w.result()).toBeNull();
    w.skip(); // only skips the arm step
    expect(w.step).toBe('sweep');
  });
});

describe('Betaflight CLI rates import', () => {
  it('reads Actual rates in tens of degrees per second', () => {
    const r = importBetaflightRates(
      ['# profile', 'set rates_type = ACTUAL', 'set roll_rc_rate = 7', 'set roll_srate = 67', 'set roll_expo = 0', 'set yaw_srate = 50', 'set pitch_expo = 30'].join('\n'),
    );
    expect(r).not.toBeNull();
    if (!r) return;
    expect(r.profile.type).toBe('actual');
    expect(r.profile.roll).toEqual({ a: 70, b: 670, expo: 0 });
    expect(r.profile.yaw.b).toBe(500);
    expect(r.profile.pitch.expo).toBeCloseTo(0.3, 6);
    expect(r.warnings).toHaveLength(0);
    expect(maxRate(r.profile.roll, r.profile.type)).toBeCloseTo(670, 6);
  });

  it('assumes Actual when a diff leaves the type out, and says so', () => {
    const r = importBetaflightRates('set roll_srate = 80\nset pitch_srate = 80');
    expect(r?.profile.type).toBe('actual');
    expect(r?.profile.roll.b).toBe(800);
    expect(r?.warnings.join(' ')).toMatch(/Actual rates were assumed/);
  });

  it('reads old-style numbers as Betaflight rates and warns', () => {
    const r = importBetaflightRates('set roll_rc_rate = 100\nset roll_srate = 70\nset roll_expo = 10');
    expect(r?.profile.type).toBe('betaflight');
    expect(r?.profile.roll.a).toBeCloseTo(1, 6);
    expect(r?.profile.roll.b).toBeCloseTo(0.7, 6);
    expect(r?.warnings.join(' ')).toMatch(/older Betaflight type/);
  });

  it('refuses a rates type it does not implement', () => {
    const r = importBetaflightRates('set rates_type = KISS\nset roll_rc_rate = 100');
    expect(r?.warnings.join(' ')).toMatch(/not supported/);
    expect(r?.profile.type).toBe('actual');
  });

  it('returns null when the text has no rate settings', () => {
    expect(importBetaflightRates('hello\nset motor_pwm_protocol = DSHOT600')).toBeNull();
  });
});
