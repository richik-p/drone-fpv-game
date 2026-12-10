/**
 * Flight recording: the file format, and the promise the whole design rests
 * on: a run flown again from its recorded controls is the same flight.
 */
import { describe, expect, it } from 'vitest';
import { EASY_ANGLE_LIMIT, type ControllerConfig, type Sticks } from '../src/sim/controller';
import { addSceneryColliders, buildScenery } from '../src/sim/map';
import { FREESTYLE_5IN, TINY_WHOOP, type QuadParams } from '../src/sim/params';
import { Quad } from '../src/sim/quad';
import { DEFAULT_RATES } from '../src/sim/rates';
import { World, type WindConfig } from '../src/sim/world';
import { RunRecorder, type RunStart } from '../src/telemetry/recorder';
import { refly, runParams } from '../src/telemetry/refly';
import { AIRFRAMES, AIRFRAME_ORDER, BLUEPRINTS, CATALOGUE_VERSION, buildQuad, stockLoadout, type Build } from '../src/sim/parts';
import { runRow } from '../src/telemetry/upload';
import {
  blankStateSample,
  decodeRun,
  encodeRun,
  FLAG_ARMED,
  FLAG_CRASHED,
  Q_QUAT,
  Q_VEL,
  runSeconds,
  sampleState,
  sampleSticks,
  STATE_EVERY,
  type Run,
} from '../src/telemetry/run';

const TICK = 0.001;
const CALM: WindConfig = { speed: 0, heading: 0, gust: 0 };

function start(controller: Partial<ControllerConfig>, wind: WindConfig = CALM, quad = 'freestyle5'): RunStart {
  return {
    game: 'test',
    id: 'run-1',
    startedAt: '2026-12-07T00:00:00.000Z',
    kind: 'free',
    task: null,
    assist: 'acro',
    quad,
    controller,
    cameraTilt: 20,
    wind,
    batteryDrain: true,
    input: 'gamepad',
    view: 'fpv',
  };
}

/** What the pilot does in one frame, and what the game does to the quad before it. */
interface Frame {
  sticks: Sticks;
  arm?: boolean;
  disarm?: boolean;
  /** Put a fresh quad on the pad here before this frame. */
  spawn?: { x: number; y: number; z: number; heading: number };
}

/**
 * A stand-in for the game's flight loop: frames of uneven length, controls
 * rounded to 32 bits as the game rounds them, the recorder fed the same way.
 */
function fly(world: World, params: QuadParams, s: RunStart, seconds: number, pilot: (t: number, quad: Quad) => Frame, fps = 60): { run: Run; quad: Quad } {
  const quad = new Quad(params, s.controller);
  world.windConfig = s.wind;
  const rec = new RunRecorder(s);
  const sticks: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
  let ticks = 0;
  let carry = 0;
  let frame = 0;
  const first = pilot(0, quad).spawn ?? { x: 0, y: world.heightAt(0, 0) + 0.06, z: 0, heading: 0 };
  quad.reset(first.x, first.y, first.z, first.heading);
  rec.spawn(quad, first.heading);
  while (ticks < seconds * 1000) {
    // Frame times wobble, as they do in a browser.
    const dt = (1 / fps) * (1 + 0.3 * Math.sin(frame * 1.7));
    frame++;
    const f = pilot(ticks * TICK, quad);
    sticks.roll = Math.fround(f.sticks.roll);
    sticks.pitch = Math.fround(f.sticks.pitch);
    sticks.yaw = Math.fround(f.sticks.yaw);
    sticks.throttle = Math.fround(f.sticks.throttle);
    const rate = Math.round(1 / dt);
    quad.fc.setInputRate(rate);
    if (f.spawn && ticks > 0) {
      quad.reset(f.spawn.x, f.spawn.y, f.spawn.z, f.spawn.heading);
      rec.spawn(quad, f.spawn.heading);
    }
    if (f.arm) quad.arm(sticks);
    if (f.disarm) quad.disarm();
    rec.frame(sticks, rate);
    carry += dt * 1000;
    const n = Math.floor(carry);
    carry -= n;
    for (let i = 0; i < n; i++) {
      rec.beforeTick(quad);
      quad.step(TICK, sticks, world);
      rec.afterTick(quad);
      ticks++;
    }
  }
  rec.finish({ completed: true, score: 1234, stars: 2, medal: null, time: seconds, reason: null });
  return { run: rec.snapshot(), quad };
}

/**
 * A pilot that takes off and wanders about: enough stick movement to excite
 * everything, gentle enough to stay in the air in rate mode too (`size` scales
 * roll and pitch).
 */
function wanderer(size = 1, armAt = 0.3): (t: number) => Frame {
  return (t) => ({
    arm: t >= armAt && t < armAt + 0.03,
    sticks: {
      throttle: t < armAt + 0.1 ? 0 : 0.34 + 0.05 * Math.sin(t * 1.3),
      roll: 0.25 * size * Math.sin(t * 2.1),
      pitch: 0.3 * size * Math.sin(t * 0.9 + 1),
      yaw: 0.4 * Math.sin(t * 0.7),
    },
  });
}

function expectSame(a: Quad, b: Quad): void {
  // Exactly the same, not nearly: every number of the state.
  expect([b.pos.x, b.pos.y, b.pos.z]).toEqual([a.pos.x, a.pos.y, a.pos.z]);
  expect([b.vel.x, b.vel.y, b.vel.z]).toEqual([a.vel.x, a.vel.y, a.vel.z]);
  expect([b.quat.x, b.quat.y, b.quat.z, b.quat.w]).toEqual([a.quat.x, a.quat.y, a.quat.z, a.quat.w]);
  expect([b.omega.x, b.omega.y, b.omega.z]).toEqual([a.omega.x, a.omega.y, a.omega.z]);
  expect(Array.from(b.motorOmega)).toEqual(Array.from(a.motorOmega));
  expect(b.battery.usedMah).toBe(a.battery.usedMah);
  expect(b.armed).toBe(a.armed);
  expect(b.crashed).toBe(a.crashed);
  expect(b.crashReason).toBe(a.crashReason);
}

describe('run file', () => {
  const world = new World({ flat: 0 });
  const { run } = fly(world, FREESTYLE_5IN, start({ mode: 'angle', rates: DEFAULT_RATES }), 6, wanderer());

  it('survives being written and read back, bit for bit', () => {
    const bytes = encodeRun(run);
    const back = decodeRun(bytes);
    expect(back.header).toEqual(run.header);
    expect(back.events).toEqual(run.events);
    expect(back.controls.count).toBe(run.controls.count);
    expect(Array.from(back.controls.tick)).toEqual(Array.from(run.controls.tick));
    expect(Array.from(back.controls.sticks)).toEqual(Array.from(run.controls.sticks));
    expect(Array.from(back.controls.rate)).toEqual(Array.from(run.controls.rate));
    expect(back.state.count).toBe(run.state.count);
    for (const k of ['pos', 'quat', 'vel', 'rates', 'motors', 'volts', 'flags'] as const) expect(Array.from(back.state[k]), k).toEqual(Array.from(run.state[k]));
    // And writing it again gives the same bytes.
    expect(Array.from(encodeRun(back))).toEqual(Array.from(bytes));
  });

  it('holds 50 state samples a second and one control record per change', () => {
    expect(run.header.ticks).toBeGreaterThanOrEqual(6000);
    expect(runSeconds(run)).toBeCloseTo(run.header.ticks / 1000, 9);
    expect(run.state.count).toBe(Math.floor(run.header.ticks / STATE_EVERY) + 1);
    // About 60 frames a second were flown, and the sticks moved in nearly every one.
    expect(run.header.fps).toBeGreaterThan(50);
    expect(run.header.fps).toBeLessThan(70);
    expect(run.controls.count).toBeGreaterThan(300);
    expect(run.controls.count).toBeLessThanOrEqual(Math.ceil(run.header.fps * 6) + 2);
    for (let i = 1; i < run.controls.count; i++) expect(run.controls.tick[i]!).toBeGreaterThan(run.controls.tick[i - 1]!);
  });

  it('is small: under 4 kB a second before compression', () => {
    const bytes = encodeRun(run);
    // 39 bytes of state 50 times a second, and 22 bytes of controls for every frame in which a stick moved.
    expect(bytes.byteLength / runSeconds(run)).toBeLessThan(4000);
  });

  it('refuses a file that is not a run, is cut short, or is from another format', () => {
    expect(() => decodeRun(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow(/not a Sticktime run/);
    const bytes = encodeRun(run);
    expect(() => decodeRun(bytes.subarray(0, bytes.byteLength - 10))).toThrow(/cut short/);
    const other = encodeRun({ ...run, header: { ...run.header, format: 99 } });
    expect(() => decodeRun(other)).toThrow(/format 99/);
  });

  it('records the arming and the result', () => {
    expect(run.events[0]).toMatchObject({ tick: 0, type: 'spawn', x: 0, z: 0 });
    const arm = run.events.find((e) => e.type === 'arm');
    expect(arm).toBeDefined();
    expect(arm!.tick).toBeGreaterThan(250);
    expect(arm!.tick).toBeLessThan(400);
    expect(run.header.result).toMatchObject({ completed: true, score: 1234, stars: 2 });
    expect(run.header.inexact).toBe(false);
  });

  it('reads back the state and the sticks at any moment', () => {
    const s = blankStateSample();
    sampleState(run, 0, s);
    expect(s.armed).toBe(false);
    expect(s.y).toBeLessThan(0.2);
    sampleState(run, 4, s);
    expect(s.armed).toBe(true);
    expect(Math.hypot(s.qx, s.qy, s.qz, s.qw)).toBeCloseTo(1, 6);
    // Between two samples it lies between them.
    const a = blankStateSample();
    const b = blankStateSample();
    sampleState(run, 4, a);
    sampleState(run, 4.02, b);
    sampleState(run, 4.01, s);
    expect(s.x).toBeCloseTo((a.x + b.x) / 2, 5);
    const k = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
    sampleSticks(run, 4, k);
    expect(k.throttle).toBeCloseTo(0.34 + 0.08 * Math.sin(4 * 1.3), 1);
    sampleSticks(run, -1, k);
    expect(k.throttle).toBe(0);
  });
});

describe('flying a run again from its controls', () => {
  it('reproduces a wandering acro flight exactly', () => {
    const world = new World({ flat: 0 });
    const s = start({ mode: 'acro', rates: DEFAULT_RATES, throttleMid: 0.29, throttleExpo: 0.45 });
    const { run, quad } = fly(world, FREESTYLE_5IN, s, 12, wanderer(0.12));
    expect(quad.pos.y).toBeGreaterThan(1);
    expect(quad.crashed).toBe(false);
    const again = refly(decodeRun(encodeRun(run)), world, FREESTYLE_5IN);
    expectSame(quad, again);
  });

  it('reproduces it at 30 and at 144 frames a second too', () => {
    for (const fps of [30, 144]) {
      const world = new World({ flat: 0 });
      const { run, quad } = fly(world, FREESTYLE_5IN, start({ mode: 'angle', rates: DEFAULT_RATES }), 8, wanderer(), fps);
      expectSame(quad, refly(run, world, FREESTYLE_5IN));
    }
  });

  it('reproduces an Easy flight over the real terrain in a gusty wind, on both airframes', () => {
    for (const [name, params] of [['freestyle5', FREESTYLE_5IN], ['whoop', TINY_WHOOP]] as const) {
      const world = new World();
      const wind: WindConfig = { speed: 4, heading: 0.6, gust: 0.4 };
      const s = start({ mode: 'angle', altHold: true, angleLimit: EASY_ANGLE_LIMIT, rates: DEFAULT_RATES }, wind, name);
      const pad = { x: 0, y: world.heightAt(0, 40) + 0.06, z: 40, heading: 0 };
      const { run, quad } = fly(world, params, s, 14, (t) => ({
        spawn: t === 0 ? pad : undefined,
        arm: t > 0.3 && t < 0.33,
        sticks: { throttle: t < 0.5 ? 0.5 : t < 2.5 ? 1 : t > 11 ? 0 : 0.5, roll: 0.3 * Math.sin(t), pitch: t > 3 && t < 10 ? 0.8 : 0, yaw: 0.3 * Math.sin(t * 0.5) },
      }));
      expect(Math.hypot(quad.pos.x, quad.pos.z - 40), name).toBeGreaterThan(10);
      const again = refly(run, world, params);
      expectSame(quad, again);
    }
  });

  it('reproduces a flight on any build from the workshop, from the numbers stored with the recording', () => {
    const record = (b: Build) => ({ airframe: b.airframe, parts: { ...b.parts }, finish: b.finish, catalogue: CATALOGUE_VERSION, params: JSON.parse(JSON.stringify(b.params)) as QuadParams, link: { ...b.link }, features: { ...b.features } });
    for (const id of AIRFRAME_ORDER) {
      // The most changed build of each airframe: its last blueprint.
      const bp = BLUEPRINTS[id]![BLUEPRINTS[id]!.length - 1]!;
      const build = buildQuad(id, { ...stockLoadout(id), ...bp.parts });
      expect(build.stock, id).toBe(false);
      const world = new World();
      const wind: WindConfig = { speed: 3, heading: 0.6, gust: 0.3 };
      const s: RunStart = { ...start({ mode: 'angle', altHold: true, angleLimit: EASY_ANGLE_LIMIT, rates: DEFAULT_RATES, posHold: build.features.posHold }, wind, build.code), build: record(build) };
      const pad = { x: 0, y: world.heightAt(0, 40) + 0.06, z: 40, heading: 0 };
      const { run, quad } = fly(world, build.params, s, 12, (t) => ({
        spawn: t === 0 ? pad : undefined,
        arm: t > 0.3 && t < 0.33,
        sticks: { throttle: t < 0.5 ? 0.5 : t < 2.5 ? 1 : 0.5, roll: t > 8 ? 0 : 0.3 * Math.sin(t), pitch: t > 3 && t < 8 ? 0.8 : 0, yaw: 0.3 * Math.sin(t * 0.5) },
      }));
      expect(quad.crashed, id).toBe(false);
      expect(Math.hypot(quad.pos.x, quad.pos.z - 40), id).toBeGreaterThan(5);

      // Through the file and back: the aircraft comes out of the recording, not out of the catalogue.
      const stored = decodeRun(encodeRun(run));
      expect(stored.header.quad).toBe(build.code);
      expect(stored.header.build?.airframe).toBe(id);
      const params = runParams(stored.header)!;
      expect(params).toEqual(build.params);
      expectSame(quad, refly(stored, world, params));

      // The catalogue changing afterwards changes nothing about an old recording.
      const af = AIRFRAMES[id];
      const kept = af.baseMass;
      af.baseMass += 40;
      try {
        expect(buildQuad(id, build.parts).params.mass).not.toBe(build.params.mass);
        expectSame(quad, refly(stored, world, runParams(stored.header)!));
      } finally {
        af.baseMass = kept;
      }

      // The database row names the exact build in the column it already has.
      const row = runRow(stored, 'p001', 'free', 100, 'stkr.gz', 'chrome');
      expect(row.quad).toBe(build.code);
      expect(row.quad.length).toBeLessThanOrEqual(40);
    }
    // A reference aircraft, and every recording made before builds existed, still names a preset.
    expect(runParams({ ...start({}), build: undefined } as never)).toBe(FREESTYLE_5IN);
    expect(runParams({ ...start({}, CALM, 'whoop') } as never)).toBe(TINY_WHOOP);
    expect(runParams({ ...start({}, CALM, 'no-such') } as never)).toBeUndefined();
  });

  it('reproduces a flight on a rangefinder over a roof, down to the motors stopping by themselves', () => {
    const world = new World({ flat: 0 });
    world.addBox({ cx: 0, cy: 3, cz: -30, hx: 12, hy: 3, hz: 12, yaw: 0 });
    const build = buildQuad('freestyle5', { avionics: 'av-flow' });
    const s: RunStart = start({ mode: 'angle', altHold: true, angleLimit: EASY_ANGLE_LIMIT, rates: DEFAULT_RATES, posHold: true, posHoldMaxAgl: build.features.posHoldMax, surfaceHold: true, landDisarm: true }, CALM, build.code);
    const { run, quad } = fly(world, build.params, s, 22, (t) => ({
      arm: t > 0.3 && t < 0.33,
      // Up, forward over the roof, let go, then down onto it and hold down.
      sticks: { throttle: t < 0.5 ? 0.5 : t < 3.2 ? 1 : t < 9.5 ? 0.5 : 0, roll: 0, pitch: t > 3.4 && t < 7 ? 0.7 : 0, yaw: 0 },
    }));
    // It ended on the roof (not on the ground beside it), stopped, with the motors off by themselves.
    expect(quad.pos.y).toBeGreaterThan(5.9);
    expect(quad.crashed).toBe(false);
    expect(quad.armed).toBe(false);
    // The drone stopped its own motors: that is part of the flight, not something done to it, so it is not an event of the recording.
    expect(run.events.some((e) => e.type === 'disarm')).toBe(false);
    expectSame(quad, refly(decodeRun(encodeRun(run)), world, build.params));
  });

  it('reproduces a flight that takes a load on and sets it down', () => {
    const world = new World({ flat: 0 });
    const s = start({ mode: 'angle', altHold: true, angleLimit: EASY_ANGLE_LIMIT, rates: DEFAULT_RATES });
    let heavy: Quad | null = null;
    const { run, quad } = fly(world, FREESTYLE_5IN, s, 12, (t, q) => {
      // The game changes what the drone carries between frames: 240 g from just after the start, half of it gone at 6 s, the rest at 9 s.
      q.load = t < 0.1 ? 0 : t < 6 ? 0.24 : t < 9 ? 0.12 : 0;
      heavy = q;
      return { arm: t > 0.3 && t < 0.33, sticks: { throttle: t < 0.5 ? 0.5 : t < 2.5 ? 1 : 0.5, roll: 0.2 * Math.sin(t), pitch: t > 3 ? 0.5 : 0, yaw: 0 } };
    });
    expect(heavy).toBe(quad);
    const loads = run.events.filter((e) => e.type === 'load');
    expect(loads.map((e) => (e as { kg: number }).kg)).toEqual([0.24, 0.12, 0]);
    expect(quad.crashed).toBe(false);
    // Through the file and back, and flown again: the same flight, loads and all.
    const again = refly(decodeRun(encodeRun(run)), world, FREESTYLE_5IN);
    expectSame(quad, again);
    expect(again.load).toBe(0);
    // Flown again without the loads it is a different flight: the weight was really in it.
    const light = refly({ ...run, events: run.events.filter((e) => e.type !== 'load') }, world, FREESTYLE_5IN);
    expect(Math.hypot(light.pos.x - quad.pos.x, light.pos.y - quad.pos.y, light.pos.z - quad.pos.z)).toBeGreaterThan(0.05);
  });

  it('reproduces a crash, a fresh drone on the pad, and the flight after it', () => {
    const world = new World({ flat: 0 });
    // A wall to fly into.
    world.addBox({ cx: 0, cy: 30, cz: -14, hx: 40, hy: 30, hz: 0.3, yaw: 0 });
    const s = start({ mode: 'angle', rates: DEFAULT_RATES });
    let crashedAt = -1;
    const { run, quad } = fly(world, FREESTYLE_5IN, s, 12, (t, q) => {
      if (q.crashed && crashedAt < 0) crashedAt = t;
      const respawn = crashedAt >= 0 && t >= crashedAt + 1.5 && t < crashedAt + 1.53 && q.crashed;
      const since = crashedAt >= 0 ? t - (crashedAt + 1.5) : -1;
      return {
        spawn: respawn ? { x: 3, y: 0.06, z: 5, heading: 0.4 } : undefined,
        arm: (t > 0.3 && t < 0.33) || (since > 0.3 && since < 0.33),
        // First drone: up and hard forward into the wall. Second: a calm hover.
        sticks: crashedAt < 0 ? { throttle: t < 0.5 ? 0 : 0.42, roll: 0, pitch: t > 1.2 ? 0.7 : 0, yaw: 0 } : { throttle: since > 0.5 ? 0.33 : 0, roll: 0.1, pitch: 0, yaw: 0.2 },
      };
    });
    expect(crashedAt).toBeGreaterThan(1);
    expect(run.events.filter((e) => e.type === 'spawn').length).toBe(2);
    expect(run.events.some((e) => e.type === 'note' && e.name === 'crash')).toBe(true);
    expect(quad.crashed).toBe(false);
    expect(quad.armed).toBe(true);
    expectSame(quad, refly(decodeRun(encodeRun(run)), world, FREESTYLE_5IN));
  });

  it('reproduces a disarm in the air by the game (a lost drone) and the fall after it', () => {
    const world = new World({ flat: 0 });
    const { run, quad } = fly(world, FREESTYLE_5IN, start({ mode: 'angle', rates: DEFAULT_RATES }), 7, (t) => ({
      arm: t > 0.3 && t < 0.33,
      disarm: t > 4 && t < 4.03,
      sticks: { throttle: t < 0.5 ? 0 : 0.4, roll: 0, pitch: 0.2, yaw: 0 },
    }));
    expect(run.events.some((e) => e.type === 'disarm')).toBe(true);
    expectSame(quad, refly(run, world, FREESTYLE_5IN));
  });

  it('reproduces a flight through trees and into the lake on the real map', () => {
    const world = new World();
    const scenery = buildScenery(world);
    addSceneryColliders(world, scenery);
    // Low and fast from the field toward the nearest tree, then on until something stops it.
    const tree = scenery.trees.reduce((best, t) => (Math.hypot(t.x, t.z - 40) < Math.hypot(best.x, best.z - 40) && Math.hypot(t.x, t.z - 40) > 30 ? t : best), scenery.trees[0]!);
    const heading = Math.atan2(-(tree.x - 0), -(tree.z - 40));
    const pad = { x: 0, y: world.heightAt(0, 40) + 0.06, z: 40, heading };
    const s = start({ mode: 'angle', altHold: true, angleLimit: EASY_ANGLE_LIMIT, rates: DEFAULT_RATES });
    const { run, quad } = fly(world, FREESTYLE_5IN, s, 16, (t) => ({
      spawn: t === 0 ? pad : undefined,
      arm: t > 0.3 && t < 0.33,
      sticks: { throttle: t < 0.5 ? 0.5 : t < 1.6 ? 1 : 0.5, roll: 0, pitch: t > 1.6 ? 1 : 0, yaw: 0 },
    }));
    // It met the tree one way or another: slowed by leaves or broken.
    const met = quad.crashed || run.events.some((e) => e.type === 'note');
    expect(met || Math.hypot(quad.pos.x, quad.pos.z - 40) > 50).toBe(true);
    expectSame(quad, refly(run, world, FREESTYLE_5IN));
  });

  it('agrees with the stored state track along the way, within what the packing allows', () => {
    const world = new World({ flat: 0 });
    const { run } = fly(world, FREESTYLE_5IN, start({ mode: 'acro', rates: DEFAULT_RATES }), 10, wanderer(0.12));
    let checked = 0;
    let worstPos = 0;
    let worstVel = 0;
    let worstQuat = 0;
    refly(run, world, FREESTYLE_5IN, (ticks, q) => {
      if (ticks % STATE_EVERY !== 0) return;
      const i = ticks / STATE_EVERY;
      const st = run.state;
      worstPos = Math.max(worstPos, Math.abs(st.pos[i * 3]! - q.pos.x), Math.abs(st.pos[i * 3 + 1]! - q.pos.y), Math.abs(st.pos[i * 3 + 2]! - q.pos.z));
      worstVel = Math.max(worstVel, Math.abs(st.vel[i * 3]! / Q_VEL - q.vel.x), Math.abs(st.vel[i * 3 + 1]! / Q_VEL - q.vel.y));
      worstQuat = Math.max(worstQuat, Math.abs(st.quat[i * 4 + 3]! / Q_QUAT - q.quat.w));
      expect((st.flags[i]! & FLAG_ARMED) !== 0).toBe(q.armed);
      expect((st.flags[i]! & FLAG_CRASHED) !== 0).toBe(q.crashed);
      checked++;
    });
    expect(checked).toBe(run.state.count - 1);
    // 32-bit positions, centimetres a second, 15-bit attitude.
    expect(worstPos).toBeLessThan(1e-4);
    expect(worstVel).toBeLessThan(0.006);
    expect(worstQuat).toBeLessThan(1 / Q_QUAT);
  });

  it('drifts if the controls are disturbed, so an exact match means something', () => {
    const world = new World({ flat: 0 });
    const { run, quad } = fly(world, FREESTYLE_5IN, start({ mode: 'angle', rates: DEFAULT_RATES }), 8, wanderer());
    expect(quad.pos.y).toBeGreaterThan(1);
    expect(run.controls.count).toBeGreaterThan(300);
    const bent: Run = { ...run, controls: { ...run.controls, sticks: run.controls.sticks.map((v, i) => (i === 801 ? v + 0.01 : v)) /* the pitch stick of record 200 */ } };
    const again = refly(bent, world, FREESTYLE_5IN);
    expect(Math.hypot(again.pos.x - quad.pos.x, again.pos.y - quad.pos.y, again.pos.z - quad.pos.z)).toBeGreaterThan(1e-6);
  });
});
