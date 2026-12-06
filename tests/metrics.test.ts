/**
 * Each scoring metric on a synthetic flight whose right answer is known in
 * advance. The flights are written straight into the recorder: no physics.
 */
import { describe, expect, it } from 'vitest';
import {
  altitudeRmsMetric,
  batteryReserveMetric,
  bestLapMetric,
  crashesMetric,
  emptyLog,
  FlightRecorder,
  gatesMissedMetric,
  landingOffsetMetric,
  lapConsistencyMetric,
  maxTiltMetric,
  positionRmsMetric,
  stickSmoothnessMetric,
  throttleSmoothnessMetric,
  timeMetric,
  touchdownSpeedMetric,
  zoneTimePctMetric,
  type HoverWindow,
  type SessionLog,
} from '../src/training';
import { makeQuad } from './helpers';

const DT = 0.02; // one recorder sample per call

interface Frame {
  x?: number;
  y?: number;
  z?: number;
  vy?: number;
  /** Tilt from level about the body X axis (deg). */
  tilt?: number;
  agl?: number;
  armed?: boolean;
  throttle?: number;
  roll?: number;
  pitch?: number;
  yaw?: number;
}

/** Record `seconds` of flight described by `at(t)`. */
function record(seconds: number, at: (t: number) => Frame): FlightRecorder {
  const rec = new FlightRecorder(50, seconds + 1);
  const q = makeQuad();
  const n = Math.round(seconds / DT);
  for (let i = 1; i <= n; i++) {
    const f = at(i * DT);
    q.pos.set(f.x ?? 0, f.y ?? 2, f.z ?? 0);
    q.vel.set(0, f.vy ?? 0, 0);
    const half = ((f.tilt ?? 0) * Math.PI) / 360;
    q.quat.set(Math.sin(half), 0, 0, Math.cos(half));
    q.agl = f.agl ?? q.pos.y;
    q.armed = f.armed ?? true;
    rec.step(DT, q, { throttle: f.throttle ?? 0.3, roll: f.roll ?? 0, pitch: f.pitch ?? 0, yaw: f.yaw ?? 0 });
  }
  return rec;
}

function log(over: Partial<SessionLog> = {}): SessionLog {
  return { ...emptyLog(), ...over };
}

const zone: HoverWindow = { zone: 0, t0: 1, t1: 5, cx: 0, cy: 2, cz: 0, radius: 1, halfHeight: 0.5 };
const still = record(1, () => ({}));

describe('metrics read from the event log', () => {
  it('time, crashes and missed gates are the logged values', () => {
    const l = log({ duration: 42.5, crashes: 2, gatesMissed: 3 });
    expect(timeMetric(still, l)).toBe(42.5);
    expect(crashesMetric(still, l)).toBe(2);
    expect(gatesMissedMetric(still, l)).toBe(3);
  });

  it('best lap is the fastest lap; lap spread is the sample standard deviation', () => {
    const l = log({ lapTimes: [12, 10, 14] });
    expect(bestLapMetric(still, l)).toBe(10);
    expect(lapConsistencyMetric(still, l)).toBeCloseTo(2, 9);
    expect(lapConsistencyMetric(still, log({ lapTimes: [11, 11, 11] }))).toBe(0);
  });

  it('lap metrics have no value without enough laps', () => {
    expect(bestLapMetric(still, log())).toBeNaN();
    expect(lapConsistencyMetric(still, log({ lapTimes: [10] }))).toBeNaN();
  });

  it('landing offset is the worst landing of the run', () => {
    const landings = [
      { pad: 0, touchdownT: 1, restT: 2, offset: 0.4, batteryPct: 60 },
      { pad: 1, touchdownT: 5, restT: 6, offset: 1.1, batteryPct: 35 },
    ];
    expect(landingOffsetMetric(still, log({ landings }))).toBe(1.1);
    expect(landingOffsetMetric(still, log())).toBeNaN();
  });

  it('battery reserve is the charge at the last landing, or at the end if there was none', () => {
    const landings = [
      { pad: 0, touchdownT: 1, restT: 2, offset: 0, batteryPct: 60 },
      { pad: 0, touchdownT: 5, restT: 6, offset: 0, batteryPct: 35 },
    ];
    expect(batteryReserveMetric(still, log({ landings, batteryPct: 20 }))).toBe(35);
    expect(batteryReserveMetric(still, log({ batteryPct: 20 }))).toBe(20);
  });
});

describe('hover metrics', () => {
  it('measure height and position error against the zone, inside the hover window only', () => {
    // Far away before and after the window; 0.6 m to the side and 0.3 m high during it.
    const rec = record(6, (t) => (t >= 1 && t <= 5 ? { x: 0.6, y: 2.3 } : { x: 40, y: 20 }));
    const l = log({ hovers: [zone] });
    expect(altitudeRmsMetric(rec, l)).toBeCloseTo(0.3, 3);
    expect(positionRmsMetric(rec, l)).toBeCloseTo(0.6, 3);
    expect(zoneTimePctMetric(rec, l)).toBeCloseTo(100, 6);
  });

  it('count time outside the zone against the pilot', () => {
    // In the zone for the first half of the window, 3 m out for the second half.
    const rec = record(6, (t) => ({ x: t <= 3 ? 0 : 3, y: 2 }));
    const pct = zoneTimePctMetric(rec, log({ hovers: [zone] }));
    expect(pct).toBeGreaterThan(48);
    expect(pct).toBeLessThan(52);
    // Too high is outside as well.
    const high = record(6, () => ({ y: 2.8 }));
    expect(zoneTimePctMetric(high, log({ hovers: [zone] }))).toBe(0);
  });

  it('have no value when there was no hover window', () => {
    expect(altitudeRmsMetric(still, log())).toBeNaN();
    expect(positionRmsMetric(still, log())).toBeNaN();
    expect(zoneTimePctMetric(still, log())).toBeNaN();
  });
});

describe('smoothness metrics', () => {
  it('score a still hand as zero', () => {
    const rec = record(5, () => ({ throttle: 0.31, roll: 0.1 }));
    expect(throttleSmoothnessMetric(rec, log())).toBeCloseTo(0, 6);
    expect(stickSmoothnessMetric(rec, log())).toBeCloseTo(0, 6);
  });

  it('score a sine of amplitude A at f Hz as about 400 A f percent per second', () => {
    const rec = record(10, (t) => ({ throttle: 0.5 + 0.2 * Math.sin(2 * Math.PI * 1 * t), roll: 0.3 * Math.sin(2 * Math.PI * 0.5 * t) }));
    const thr = throttleSmoothnessMetric(rec, log());
    expect(thr).toBeGreaterThan(74);
    expect(thr).toBeLessThan(82);
    const stick = stickSmoothnessMetric(rec, log());
    expect(stick).toBeGreaterThan(56);
    expect(stick).toBeLessThan(62);
  });

  it('cut gimbal jitter to a fifth', () => {
    // 0.2 % of travel flipping every sample (25 Hz), a noisy gimbal. Raw, that is 20 %/s of
    // stick speed; the 0.1 s average leaves 4 %/s, small beside any medal threshold.
    let flip = 1;
    const rec = record(5, () => ({ throttle: 0.4 + 0.002 * (flip = -flip) }));
    const v = throttleSmoothnessMetric(rec, log());
    expect(v).toBeGreaterThan(3);
    expect(v).toBeLessThan(5);
  });

  it('only look at the part of the flight that is in the air', () => {
    const ground = record(5, (t) => ({ y: 0.05, agl: 0.05, throttle: 0.5 + 0.4 * Math.sin(20 * t) }));
    expect(throttleSmoothnessMetric(ground, log())).toBeNaN();
    const disarmed = record(5, (t) => ({ armed: false, throttle: 0.5 + 0.4 * Math.sin(20 * t) }));
    expect(throttleSmoothnessMetric(disarmed, log())).toBeNaN();
  });
});

describe('landing and attitude metrics', () => {
  it('touchdown speed is the sink rate just before first contact', () => {
    // Sinking at 1.5 m/s until contact at t = 4, then stopped by the ground.
    const rec = record(6, (t) => (t < 4 ? { y: 0.05 + (4 - t) * 1.5, vy: -1.5 } : { y: 0.05, agl: 0.05, vy: 0 }));
    const landings = [{ pad: 0, touchdownT: 4, restT: 4.8, offset: 0.2, batteryPct: 80 }];
    expect(touchdownSpeedMetric(rec, log({ landings }))).toBeCloseTo(1.5, 5);
  });

  it('touchdown speed takes the worst landing and ignores climbing', () => {
    const rec = record(10, (t) => {
      if (t < 3) return { vy: -0.4 };
      if (t < 6) return { vy: 2 };
      if (t < 8) return { vy: -2.2 };
      return { y: 0.05, agl: 0.05, vy: 0 };
    });
    const landings = [
      { pad: 0, touchdownT: 3, restT: 3.5, offset: 0, batteryPct: 80 },
      { pad: 0, touchdownT: 8, restT: 8.6, offset: 0, batteryPct: 70 },
    ];
    expect(touchdownSpeedMetric(rec, log({ landings }))).toBeCloseTo(2.2, 5);
    expect(touchdownSpeedMetric(rec, log())).toBeNaN();
  });

  it('steepest tilt is measured in the air only', () => {
    // 30 degrees in flight; lying at 80 degrees on the ground afterwards must not count.
    const rec = record(6, (t) => (t < 4 ? { tilt: t > 1 && t < 2 ? 30 : 5 } : { y: 0.05, agl: 0.05, tilt: 80 }));
    expect(maxTiltMetric(rec, log())).toBeCloseTo(30, 2);
    expect(maxTiltMetric(record(2, () => ({ y: 0.05, agl: 0.05 })), log())).toBeNaN();
  });
});
