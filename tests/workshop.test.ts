/**
 * The workshop's progress, and what a build's functional parts do in flight.
 */
import { describe, expect, it } from 'vitest';
import { MissionSession, DELIVER_REST_TIME, HOOK_HEIGHT, POINTS_DELIVERY, RESCUE_HOLD, RESCUE_HOME, TAG_RANGE } from '../src/game/mission';
import { RESCUE_MIN_HEIGHT, rescueSticks } from '../src/game/rescue';
import { missionLoad, type MissionDef } from '../src/game/missionTypes';
import { buildMissions } from '../src/game/missions';
import { BUILD_SLOTS, LEVEL_XP, WORKSHOP_KEY, Workshop, xpForFreeFlight, xpForLesson, xpForOperation } from '../src/game/workshop';
import { addSceneryColliders, buildScenery } from '../src/sim/map';
import { AIRFRAMES, AIRFRAME_ORDER, BLUEPRINTS, FINISHES, SLOT_ORDER, buildQuad, stockLoadout } from '../src/sim/parts';
import { Quad } from '../src/sim/quad';
import { World } from '../src/sim/world';
import type { KeyValueStore } from '../src/training/types';
import { flatWorld } from './helpers';

function memory(initial: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

function fresh(done: string[] = [], store = memory()) {
  const w = new Workshop(store, { operationDone: (id) => done.includes(id) });
  return { w, store, done };
}

describe('workshop progress', () => {
  it('starts with two airframes, each stock, at level 1', () => {
    const { w } = fresh();
    expect(w.airframe).toBe('freestyle5');
    expect(w.openAirframes()).toEqual(['freestyle5', 'whoop75']);
    for (const id of AIRFRAME_ORDER) {
      expect(w.level(id)).toBe(1);
      expect(w.builds(id)).toHaveLength(BUILD_SLOTS);
      expect(w.current(id).parts).toEqual(stockLoadout(id));
    }
    expect(w.build().stock).toBe(true);
    expect(w.airframeRequirement('cine35')).toBe('Complete Open House');
    expect(w.airframeRequirement('freestyle5')).toBe('');
  });

  it('levels an airframe with experience and says what each level opened', () => {
    const { w } = fresh();
    const a = w.award('freestyle5', 100);
    expect(a.levelBefore).toBe(1);
    expect(a.levelAfter).toBe(2);
    expect(a.gained).toBe(100);
    expect(a.unlocked.map((u) => u.id)).toEqual(expect.arrayContaining(['b4s-1500', 'guard-skids', 'orange']));
    expect(a.toNext).toBe(LEVEL_XP[2]! - 100);
    expect(a.progress).toBeCloseTo((100 - LEVEL_XP[1]!) / (LEVEL_XP[2]! - LEVEL_XP[1]!), 6);
    // Another airframe is untouched.
    expect(w.level('whoop75')).toBe(1);
    // Nothing new without a new level.
    expect(w.award('freestyle5', 10).unlocked).toEqual([]);
    // Several levels at once open everything in between, once.
    const big = w.award('freestyle5', 1000);
    expect(big.levelAfter).toBeGreaterThan(5);
    expect(new Set(big.unlocked.map((u) => u.id)).size).toBe(big.unlocked.length);
    expect(big.unlocked.some((u) => u.kind === 'airframe' && u.id === 'racer5')).toBe(true);
  });

  it('stops at the airframe top level', () => {
    const { w } = fresh();
    const a = w.award('whoop75', 100000);
    expect(a.levelAfter).toBe(AIRFRAMES.whoop75.maxLevel);
    expect(a.progress).toBe(1);
    expect(a.toNext).toBe(0);
    expect(w.progress('whoop75').fraction).toBe(1);
    for (const slot of SLOT_ORDER) for (const [pid] of AIRFRAMES.whoop75.pool[slot]) expect(w.partUnlocked('whoop75', slot, pid)).toBe(true);
  });

  it('opens airframes by what the pilot has done', () => {
    const done: string[] = [];
    const { w } = fresh(done);
    expect(w.airframeUnlocked('cine35')).toBe(false);
    expect(w.setAirframe('cine35')).toBe(false);
    const before = w.openAirframes();
    done.push('open-house');
    expect(w.airframesOpenedSince(before).map((u) => u.id)).toEqual(['cine35']);
    expect(w.setAirframe('cine35')).toBe(true);
    expect(w.airframe).toBe('cine35');
    expect(w.airframeUnlocked('racer5')).toBe(false);
    w.award('freestyle5', LEVEL_XP[4]!);
    expect(w.airframeUnlocked('racer5')).toBe(true);
    expect(w.airframeUnlocked('longrange7')).toBe(false);
    done.push('eyes-on');
    expect(w.airframeUnlocked('longrange7')).toBe(true);
  });

  it('fits only parts that are open and that fit', () => {
    const { w } = fresh();
    expect(w.equip('freestyle5', 'battery', 'b4s-1500')).toBe(false);
    expect(w.equip('freestyle5', 'battery', 'b1s-450')).toBe(false);
    w.award('freestyle5', LEVEL_XP[1]!);
    expect(w.isFresh('freestyle5', 'b4s-1500')).toBe(true);
    expect(w.freshCount('freestyle5')).toBe(2);
    expect(w.freshCount('freestyle5', 'battery')).toBe(1);
    expect(w.equip('freestyle5', 'battery', 'b4s-1500')).toBe(true);
    expect(w.build().parts.battery).toBe('b4s-1500');
    expect(w.build().stock).toBe(false);
    w.markSeen('freestyle5', 'battery');
    expect(w.isFresh('freestyle5', 'b4s-1500')).toBe(false);
    expect(w.freshCount('freestyle5')).toBe(1);
    expect(w.setFinish('freestyle5', 'gold')).toBe(false);
    expect(w.setFinish('freestyle5', 'orange')).toBe(true);
    expect(w.build().look.accent).toBe(FINISHES.find((f) => f.id === 'orange')!.accent);
    w.resetBuild('freestyle5');
    expect(w.build().stock).toBe(true);
  });

  it('keeps five builds per airframe, and remembers them', () => {
    const store = memory();
    const { w } = fresh([], store);
    w.award('freestyle5', 5000);
    w.selectBuild('freestyle5', 2);
    w.rename('freestyle5', 2, '  Close quarters build with a long name  ');
    expect(w.current('freestyle5').name.length).toBeLessThanOrEqual(18);
    expect(w.applyBlueprint('freestyle5', 'bando')).toBe(true);
    expect(w.current('freestyle5').parts.guard).toBe('guard-props');
    w.selectBuild('freestyle5', 0);
    expect(w.build().stock).toBe(true);
    // A new session reads it all back.
    const again = new Workshop(store, { operationDone: () => false });
    expect(again.level('freestyle5')).toBe(12);
    expect(again.activeIndex('freestyle5')).toBe(0);
    again.selectBuild('freestyle5', 2);
    expect(again.build().parts.guard).toBe('guard-props');
    expect(again.build().parts.arms).toBe('arms-heavy');
  });

  it('offers a blueprint only once every part in it is open', () => {
    const { w } = fresh();
    const bando = BLUEPRINTS.freestyle5.find((b) => b.id === 'bando')!;
    expect(w.blueprintMissing('freestyle5', bando)).not.toBeNull();
    expect(w.applyBlueprint('freestyle5', 'bando')).toBe(false);
    expect(w.blueprintMissing('freestyle5', BLUEPRINTS.freestyle5[0]!)).toBeNull();
    w.award('freestyle5', 5000);
    expect(w.blueprintMissing('freestyle5', bando)).toBeNull();
  });

  it('survives stored data that is broken, old or tampered with', () => {
    for (const bad of ['', 'not json', '[]', '{"v":1,"airframe":"spaceship","frames":{"freestyle5":{"xp":"lots","builds":"none","active":99}}}']) {
      const { w } = fresh([], memory({ [WORKSHOP_KEY]: bad }));
      expect(w.airframe).toBe('freestyle5');
      expect(w.level('freestyle5')).toBe(1);
      expect(w.build().stock).toBe(true);
    }
    // A part the catalogue no longer has, and one from another airframe, go back to stock; the rest of the build is kept.
    const saved = { v: 1, airframe: 'freestyle5', fresh: [], frames: { freestyle5: { xp: 5000, active: 0, builds: [{ name: 'Mine', finish: 'nope', parts: { ...stockLoadout('freestyle5'), motors: 'gone', battery: 'b1s-450', props: 'p50-40-2' } }] } } };
    const { w } = fresh([], memory({ [WORKSHOP_KEY]: JSON.stringify(saved) }));
    const b = w.current('freestyle5');
    expect(b.name).toBe('Mine');
    expect(b.parts.motors).toBe('m2207-1950');
    expect(b.parts.battery).toBe('b6s-1300');
    expect(b.parts.props).toBe('p50-40-2');
    expect(b.finish).toBe('cyan');
    expect(w.builds('freestyle5')).toHaveLength(BUILD_SLOTS);
    // An airframe saved as active but no longer earned falls back to the five-inch.
    const locked = fresh([], memory({ [WORKSHOP_KEY]: JSON.stringify({ v: 1, airframe: 'longrange7', frames: {}, fresh: [] }) }));
    expect(locked.w.airframe).toBe('freestyle5');
  });

  it('pays for trying, more for finishing, more for finishing well', () => {
    expect(xpForOperation({ completed: false, stars: 0, score: 900 })).toBe(25);
    const one = xpForOperation({ completed: true, stars: 1, score: 1000 });
    const three = xpForOperation({ completed: true, stars: 3, score: 3000 });
    expect(one).toBeGreaterThan(100);
    expect(three).toBeGreaterThan(one);
    expect(xpForOperation({ completed: true, stars: 3, score: 1e9 })).toBeLessThanOrEqual(60 + 120 + 200);
    // The guided first flight is worth the first level, exactly once round.
    expect(xpForOperation({ completed: true, stars: 3, score: 0 }, true)).toBeGreaterThanOrEqual(LEVEL_XP[1]!);
    expect(xpForLesson('gold')).toBeGreaterThan(xpForLesson('silver'));
    expect(xpForLesson('silver')).toBeGreaterThan(xpForLesson('bronze'));
    expect(xpForLesson('none')).toBeGreaterThan(0);
    expect(xpForFreeFlight(0)).toBe(0);
    expect(xpForFreeFlight(40)).toBe(10);
    expect(xpForFreeFlight(1e6)).toBe(60);
  });

  it('the campaign alone takes a pilot most of the way up the five-inch', () => {
    // One clean two-star pass of the ten operations and the guided flight.
    let xp = xpForOperation({ completed: true, stars: 2, score: 0 }, true);
    for (let i = 0; i < 10; i++) xp += xpForOperation({ completed: true, stars: 2, score: 1800 });
    const { w } = fresh();
    w.award('freestyle5', xp);
    expect(w.level('freestyle5')).toBeGreaterThanOrEqual(9);
    expect(w.level('freestyle5')).toBeLessThan(12);
  });
});

describe('what parts do in flight', () => {
  const world = flatWorld();

  /** Fly at a wall at a set speed and say whether the airframe broke. */
  function hitsWall(parts: Record<string, string>, speed: number): boolean {
    const w = new World({ flat: 0 });
    w.addBox({ cx: 0, cy: 20, cz: -6, hx: 30, hy: 20, hz: 0.3, yaw: 0 });
    const b = buildQuad('freestyle5', parts);
    const q = new Quad(b.params, { mode: 'angle', altHold: true });
    q.effects.wind = false;
    q.reset(0, 10, 0);
    q.forceArm();
    q.vel.set(0, 0, -speed);
    for (let i = 0; i < 2500 && !q.crashed; i++) {
      // Hold the speed until the wall, as a pilot flying into it would.
      if (q.pos.z > -5) q.vel.z = -speed;
      q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }, w);
    }
    return q.crashed;
  }

  it('prop guards survive a knock that breaks a bare airframe', () => {
    expect(hitsWall({}, 3.4)).toBe(true);
    expect(hitsWall({ guard: 'guard-props' }, 3.4)).toBe(false);
    expect(hitsWall({ guard: 'guard-props' }, 6)).toBe(true);
    expect(hitsWall({ arms: 'arms-light' }, 2.4)).toBe(true);
    expect(hitsWall({}, 2.4)).toBe(false);
  });

  /** Fly forward on the Easy assist, let go, and report how far it went after that and how fast it is still drifting. */
  function letGo(posHold: boolean, wind = 0): { coast: number; speed: number; drift: number } {
    const w = new World({ flat: 0 });
    w.windConfig = { speed: wind, heading: 1.2, gust: 0 };
    const b = buildQuad('freestyle5', { avionics: posHold ? 'av-gps' : 'av-baro' });
    const q = new Quad(b.params, { mode: 'angle', altHold: true, angleLimit: 30, posHold: b.features.posHold });
    q.reset(0, 12, 0);
    q.forceArm();
    for (let i = 0; i < 3000; i++) q.step(0.001, { roll: 0, pitch: 0.8, yaw: 0, throttle: 0.5 }, w);
    const at = q.pos.clone();
    for (let i = 0; i < 6000; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }, w);
    const stopped = q.pos.clone();
    for (let i = 0; i < 8000; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }, w);
    return { coast: Math.hypot(stopped.x - at.x, stopped.z - at.z), speed: Math.hypot(q.vel.x, q.vel.z), drift: Math.hypot(q.pos.x - stopped.x, q.pos.z - stopped.z) };
  }

  it('GPS: let go of the stick on the Easy assist and it stops, and stays, even in wind', () => {
    const without = letGo(false);
    const withGps = letGo(true);
    expect(withGps.coast).toBeLessThan(without.coast * 0.6);
    expect(withGps.speed).toBeLessThan(0.15);
    const windy = letGo(true, 5);
    expect(windy.speed).toBeLessThan(0.3);
    expect(windy.drift).toBeLessThan(1.5);
    expect(letGo(false, 5).drift).toBeGreaterThan(10);
    expect(buildQuad('freestyle5').features.posHold).toBe(false);
  });

  it('position hold does nothing while the stick is held, on the ground, or without height hold', () => {
    const b = buildQuad('freestyle5', { avionics: 'av-gps' });
    const fly = (posHold: boolean): number => {
      const q = new Quad(b.params, { mode: 'angle', altHold: true, angleLimit: 30, posHold });
      q.effects.wind = false;
      q.reset(0, 12, 0);
      q.forceArm();
      for (let i = 0; i < 4000; i++) q.step(0.001, { roll: 0.2, pitch: 0.7, yaw: 0, throttle: 0.5 }, world);
      return Math.hypot(q.pos.x, q.pos.z);
    };
    expect(fly(true)).toBe(fly(false));
  });

  const def: MissionDef = {
    ...buildMissions(buildScenery(new World()))[0]!,
    id: 'hook-test',
    launch: { x: 0, z: 0, heading: 0 },
    targets: [],
    lookouts: [],
    jammers: [],
    stages: [{ type: 'deliver', text: 'Resupply', drops: [{ x: 30, z: 0, radius: 3, label: 'Aid post' }] }],
  };

  function hover(hook: boolean, height: number, speed = 0): number {
    const w = new World({ flat: 0 });
    const s = new MissionSession(def, w, { cameraTilt: 0, assist: 'easy', hook });
    const q = new Quad(buildQuad('freestyle5').params);
    const n = Math.round((DELIVER_REST_TIME + 0.2) / 0.001);
    for (let i = 0; i < n; i++) {
      q.pos.set(30, height, 0);
      q.vel.set(speed, 0, 0);
      q.armed = true;
      q.onGround = false;
      q.agl = height;
      s.step(0.001, q, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
    }
    return s.ops.score;
  }

  it('a cargo hook delivers from a low, slow hover; without one the drone must land', () => {
    expect(hover(false, 1.5)).toBe(0);
    expect(hover(true, 1.5)).toBe(POINTS_DELIVERY);
    expect(hover(true, HOOK_HEIGHT + 1)).toBe(0);
    expect(hover(true, 1.5, 4)).toBe(0);
  });

  it('a camera marks from further away, by exactly what the part says', () => {
    const w = new World({ flat: 0 });
    expect(new MissionSession(def, w, { cameraTilt: 0, assist: 'easy' }).tagRange).toBe(TAG_RANGE);
    const cam = buildQuad('freestyle5', { payload: 'pay-cam' });
    expect(new MissionSession(def, w, { cameraTilt: 0, assist: 'easy', tagRange: cam.features.tagRange }).tagRange).toBeCloseTo(TAG_RANGE * 1.25, 6);
  });

  it('a link is a rule about range and lateness: more power reaches further, digital is later, none shrugs off a jammer', () => {
    const stock = buildQuad('freestyle5').link;
    expect(stock.range).toBe(320);
    expect(stock.delayMs).toBe(15);
    expect(stock.jamScale).toBe(1);
    expect(stock.digital).toBe(false);
    const strong = buildQuad('freestyle5', { video: 'vtx-a1600', aerial: 'aerial-omni' }).link;
    expect(strong.range).toBeCloseTo(800, 6);
    expect(strong.jamScale).toBeLessThan(1);
    expect(strong.jamScale).toBeGreaterThanOrEqual(0.72);
    const hd = buildQuad('freestyle5', { video: 'vtx-dhd' }).link;
    expect(hd.digital).toBe(true);
    expect(hd.delayMs).toBeGreaterThan(stock.delayMs);
    const patch = buildQuad('freestyle5', { aerial: 'aerial-patch' }).link;
    expect(patch.range).toBeGreaterThan(stock.range);
    expect(patch.rangeBehind).toBeLessThan(stock.range);
  });

  // ------------------------------------------------------------------ GPS return

  const jammed: MissionDef = { ...def, id: 'jam-test', jammers: [{ x: 200, z: 0, radius: 60 }], stages: [{ type: 'route', text: 'Go', checkpoints: [{ x: 400, z: 0, agl: 10, radius: 6 }] }] };

  /** Hold a drone at a spot for a while, as the mission sees it. */
  function sit(s: MissionSession, q: Quad, x: number, seconds: number): void {
    for (let i = 0; i < Math.round(seconds / 0.01); i++) {
      q.pos.set(x, 15, 0);
      q.armed = true;
      q.agl = 15;
      s.step(0.01, q, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
    }
  }

  it('a jammed drone with a GPS is not lost: it returns by itself, once', () => {
    const w = new World({ flat: 0 });
    const q = new Quad(buildQuad('freestyle5').params);
    const s = new MissionSession(jammed, w, { cameraTilt: 0, assist: 'easy', rescue: true });
    expect(s.rescuing).toBe(false);
    // In the middle of the jammer until the picture has been gone too long.
    sit(s, q, 200, 6);
    expect(s.rescuing).toBe(true);
    expect(s.awaitingRespawn).toBe(false);
    expect(s.events.filter((e) => e.type === 'rescue')).toEqual([{ type: 'rescue', on: true }]);
    expect(s.events.some((e) => e.type === 'droneLost')).toBe(false);
    // Still in there, it stays in the drone's hands however long it takes.
    sit(s, q, 200, 8);
    expect(s.rescuing).toBe(true);
    // Clear of the jammer, the picture holds for a moment and the pilot has it back.
    sit(s, q, 60, RESCUE_HOLD + 0.5);
    expect(s.rescuing).toBe(false);
    expect(s.events.filter((e) => e.type === 'rescue')).toEqual([
      { type: 'rescue', on: true },
      { type: 'rescue', on: false },
    ]);
    // The same drone, jammed again, is lost: it had its one return.
    sit(s, q, 200, 6);
    expect(s.rescuing).toBe(false);
    expect(s.events.some((e) => e.type === 'droneLost' && e.reason === 'jammed')).toBe(true);
    // Lost in the middle of a return, the return is closed in the events, so a recording never shows one left open across two drones.
    const s2 = new MissionSession(jammed, w, { cameraTilt: 0, assist: 'easy', rescue: true });
    sit(s2, q, 200, 6);
    expect(s2.rescuing).toBe(true);
    s2.events.length = 0;
    q.crashed = true;
    q.crashReason = 'obstacle';
    q.armed = false;
    s2.step(0.01, q, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 });
    q.crashed = false;
    q.crashReason = null;
    expect(s2.rescuing).toBe(false);
    expect(s2.events.filter((e) => e.type === 'rescue')).toEqual([{ type: 'rescue', on: false }]);
    // The next drone has its own.
    s.notifyRespawn();
    s.events.length = 0;
    sit(s, q, 200, 6);
    expect(s.rescuing).toBe(true);
  });

  it('without a GPS, or on an assist that cannot fly itself, a jammed drone is lost as before', () => {
    const w = new World({ flat: 0 });
    const q = new Quad(buildQuad('freestyle5').params);
    const s = new MissionSession(jammed, w, { cameraTilt: 0, assist: 'easy' });
    sit(s, q, 200, 6);
    expect(s.rescuing).toBe(false);
    expect(s.events.some((e) => e.type === 'droneLost' && e.reason === 'jammed')).toBe(true);
  });

  it('the return also ends at the pad', () => {
    const w = new World({ flat: 0 });
    const q = new Quad(buildQuad('freestyle5').params);
    // A jammer that covers the pad itself: the picture never comes back.
    const s = new MissionSession({ ...jammed, jammers: [{ x: 0, z: 0, radius: 500 }] }, w, { cameraTilt: 0, assist: 'easy', rescue: true });
    sit(s, q, 100, 6);
    expect(s.rescuing).toBe(true);
    sit(s, q, RESCUE_HOME - 2, 0.2);
    expect(s.rescuing).toBe(false);
  });

  /** Let a drone fly itself to the origin from a spot, in a world, and report how it went. */
  function flyHome(w: World, x: number, z: number, heading: number, height = 6): { q: Quad; seconds: number; top: number } {
    const b = buildQuad('freestyle5', { avionics: 'av-gps' });
    const q = new Quad(b.params, { mode: 'angle', altHold: true, angleLimit: 30, posHold: true });
    q.effects.wind = false;
    q.reset(x, w.heightAt(x, z) + height, z, heading);
    q.forceArm();
    const hit = { depth: 0, nx: 0, ny: 0, nz: 0 };
    // What the game tells the drone is in its way: ground or anything solid near the point.
    const blocked = (px: number, py: number, pz: number): boolean => py < w.heightAt(px, pz) + 2 || w.collide(px, py, pz, 1.6, hit, true);
    const sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
    let top = 0;
    let t = 0;
    for (; t < 90 && !q.crashed && Math.hypot(q.pos.x, q.pos.z) > RESCUE_HOME; t += 0.001) {
      rescueSticks(q, { x: 0, z: 0 }, sticks, blocked);
      q.step(0.001, sticks, w);
      if (q.agl > top) top = q.agl;
    }
    return { q, seconds: t, top };
  }

  it('the drone flies itself home on the Easy assist from anywhere, facing any way, and keeps low', () => {
    const w = new World({ flat: 0 });
    for (const [x, z, heading] of [[150, 80, 0], [-120, -60, 2.4], [40, -200, -1.3], [0, 90, 3.1]] as const) {
      const { q, seconds, top } = flyHome(w, x, z, heading);
      expect(q.crashed, `from ${x}, ${z}`).toBe(false);
      expect(Math.hypot(q.pos.x, q.pos.z), `from ${x}, ${z}: home in ${seconds.toFixed(0)} s`).toBeLessThanOrEqual(RESCUE_HOME);
      expect(seconds).toBeLessThan(45);
      // Over open ground it has no reason to climb where a sentry could see it.
      expect(top).toBeGreaterThan(RESCUE_MIN_HEIGHT - 1);
      expect(top).toBeLessThan(RESCUE_MIN_HEIGHT + 5);
    }
  });

  it('rises over a building in its way instead of flying into it', () => {
    const w = new World({ flat: 0 });
    // A block 18 m high and 60 m wide across the way home.
    w.addBox({ cx: 0, cy: 9, cz: 60, hx: 30, hy: 9, hz: 6, yaw: 0 });
    const { q, seconds, top } = flyHome(w, 0, 130, 0);
    expect(q.crashed, `crashed: ${q.crashReason}`).toBe(false);
    expect(Math.hypot(q.pos.x, q.pos.z), `home in ${seconds.toFixed(0)} s`).toBeLessThanOrEqual(RESCUE_HOME);
    expect(top).toBeGreaterThan(18);
    expect(top).toBeLessThan(30);
  });

  it('flies home over the real map from the jammer of each operation that has one', () => {
    const w = new World();
    const scenery = buildScenery(w);
    for (const m of buildMissions(scenery)) {
      if (m.jammers.length === 0) continue;
      w.clearColliders();
      addSceneryColliders(w, scenery);
      const j = m.jammers[0]!;
      const b = buildQuad('freestyle5', { avionics: 'av-gps' });
      const q = new Quad(b.params, { mode: 'angle', altHold: true, angleLimit: 30, posHold: true });
      q.effects.wind = false;
      // Beside the mast, not on it.
      q.reset(j.x + 5, w.heightAt(j.x + 5, j.z + 5) + 9, j.z + 5, 1);
      q.forceArm();
      const hit = { depth: 0, nx: 0, ny: 0, nz: 0 };
      const leaf = { depth: 0, radius: 0, nx: 0, ny: 0, nz: 0, tag: -1 };
      const blocked = (px: number, py: number, pz: number): boolean => py < w.heightAt(px, pz) + 2 || w.collide(px, py, pz, 1.6, hit, true) || w.foliage(px, py, pz, 1.6, leaf);
      const sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
      const far = Math.hypot(q.pos.x - m.launch.x, q.pos.z - m.launch.z);
      let t = 0;
      // As far as it would have to go for the picture to hold again: clear of the jammer.
      for (; t < 120 && !q.crashed && Math.hypot(q.pos.x - j.x, q.pos.z - j.z) < j.radius * 1.1; t += 0.001) {
        rescueSticks(q, m.launch, sticks, blocked);
        q.step(0.001, sticks, w);
      }
      expect(q.crashed, `${m.id}: ${q.crashReason} after ${t.toFixed(0)} s`).toBe(false);
      expect(Math.hypot(q.pos.x - j.x, q.pos.z - j.z), `${m.id}: out of the jammer in ${t.toFixed(0)} s`).toBeGreaterThanOrEqual(j.radius * 1.1);
      expect(Math.hypot(q.pos.x - m.launch.x, q.pos.z - m.launch.z)).toBeLessThan(far);
    }
  });

  // ------------------------------------------------------------------ flow sensor and rangefinder

  /** An Easy-assist quad on a build, hovering at a spot. */
  function easyQuad(avionics: string, x: number, y: number, z: number): Quad {
    const b = buildQuad('freestyle5', { avionics });
    const q = new Quad(b.params, { mode: 'angle', altHold: true, angleLimit: 30, posHold: b.features.posHold, posHoldMaxAgl: b.features.posHoldMax, surfaceHold: b.features.surface, landDisarm: b.features.surface });
    q.effects.wind = false;
    q.reset(x, y, z);
    q.forceArm();
    return q;
  }
  const HOLD = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };

  it('a rangefinder keeps its distance from a roof as height hold does from the ground', () => {
    const roofed = (): World => {
      const w = new World({ flat: 0 });
      // A flat roof 6 m up, 30 m square.
      w.addBox({ cx: 0, cy: 3, cz: 0, hx: 15, hy: 3, hz: 15, yaw: 0 });
      return w;
    };
    // Half a metre over the roof: too close for height hold, if it knows the roof is there.
    const withIt = easyQuad('av-flow', 0, 6.5, 0);
    const without = easyQuad('av-baro', 0, 6.5, 0);
    const w1 = roofed();
    const w2 = roofed();
    for (let i = 0; i < 4000; i++) {
      withIt.step(0.001, HOLD, w1);
      without.step(0.001, HOLD, w2);
    }
    expect(withIt.pos.y).toBeGreaterThan(6 + 1.0);
    expect(withIt.pos.y).toBeLessThan(6 + 1.8);
    // The barometer measures to the ground, six and a half metres down: nothing to correct.
    expect(Math.abs(without.pos.y - 6.5)).toBeLessThan(0.3);
    expect(withIt.crashed || without.crashed).toBe(false);
  });

  it('a flow sensor holds position near a surface and not high above it', () => {
    const coast = (avionics: string, height: number): number => {
      const w = new World({ flat: 0 });
      const q = easyQuad(avionics, 0, height, 0);
      for (let i = 0; i < 3000; i++) q.step(0.001, { roll: 0, pitch: 0.8, yaw: 0, throttle: 0.5 }, w);
      const at = q.pos.clone();
      for (let i = 0; i < 5000; i++) q.step(0.001, HOLD, w);
      return Math.hypot(q.pos.x - at.x, q.pos.z - at.z);
    };
    const low = coast('av-flow', 5);
    const high = coast('av-flow', 25);
    const none = coast('av-baro', 5);
    expect(low).toBeLessThan(none * 0.6);
    // High up it sees nothing going by: the same as having no sensor.
    expect(high).toBeGreaterThan(none * 0.9);
    // A GPS has no such ceiling.
    expect(coast('av-gps', 25)).toBeLessThan(none * 0.6);
  });

  it('held down after a landing, the motors stop by themselves; without the sensor they idle', () => {
    const land = (avionics: string): Quad => {
      const w = new World({ flat: 0 });
      const q = easyQuad(avionics, 0, 3, 0);
      for (let i = 0; i < 8000; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0 }, w);
      return q;
    };
    const a = land('av-flow');
    expect(a.onGround).toBe(true);
    expect(a.armed).toBe(false);
    expect(a.crashed).toBe(false);
    expect(Math.max(...a.motorOmega)).toBeLessThan(5);
    const b = land('av-baro');
    expect(b.fc.landed).toBe(true);
    expect(b.armed).toBe(true);
    // Not while it is still coming down: only once it is down.
    const w = new World({ flat: 0 });
    const q = easyQuad('av-flow', 0, 30, 0);
    for (let i = 0; i < 3000; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0 }, w);
    expect(q.agl).toBeGreaterThan(5);
    expect(q.armed).toBe(true);
  });

  it('each avionics part does its own things and not the others', () => {
    const f = (avionics: string) => buildQuad('freestyle5', { avionics }).features;
    expect(f('av-baro')).toMatchObject({ posHold: false, rescue: false, surface: false });
    expect(f('av-gps')).toMatchObject({ posHold: true, rescue: true, surface: false });
    expect(f('av-gps').posHoldMax).toBeGreaterThan(1e6);
    expect(f('av-flow')).toMatchObject({ posHold: true, posHoldMax: 8, rescue: false, surface: true });
    // The limit is a plain number, so it survives being stored with a recording.
    expect(JSON.parse(JSON.stringify(f('av-gps'))).posHoldMax).toBe(f('av-gps').posHoldMax);
  });

  // ------------------------------------------------------------------ supplies have weight

  it('a load makes the aircraft heavier in every way that weight shows', () => {
    const b = buildQuad('freestyle5');
    const w = new World({ flat: 0 });
    /** Vertical acceleration on a thrust stand at full throttle, and height lost in a second with the motors off. */
    const measure = (load: number): { punch: number; drop: number } => {
      const q = new Quad(b.params, { mode: 'acro' });
      q.effects.wind = false;
      q.effects.groundEffect = false;
      q.reset(0, 50, 0);
      q.load = load;
      q.forceArm();
      let punch = 0;
      for (let i = 0; i < 400; i++) {
        const before = q.vel.y;
        q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 1 }, w);
        if (i === 399) punch = (q.vel.y - before) / 0.001;
        q.vel.set(0, 0, 0);
        q.pos.set(0, 50, 0);
      }
      const f = new Quad(b.params, { mode: 'acro' });
      f.reset(0, 50, 0);
      f.load = load;
      for (let i = 0; i < 1000; i++) f.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0 }, w);
      return { punch, drop: 50 - f.pos.y };
    };
    const empty = measure(0);
    const loaded = measure(0.36);
    // The same thrust moves more mass: (a + g) goes with one over the mass.
    expect((loaded.punch + 9.80665) / (empty.punch + 9.80665)).toBeCloseTo(b.params.mass / (b.params.mass + 0.36), 2);
    // Things fall alike whatever they weigh.
    expect(loaded.drop).toBeCloseTo(empty.drop, 1);
  });

  it('the Easy assist still holds its height with a load on, and a fresh drone carries nothing', () => {
    const b = buildQuad('freestyle5');
    const w = new World({ flat: 0 });
    const q = new Quad(b.params, { mode: 'angle', altHold: true, angleLimit: 30 });
    q.effects.wind = false;
    q.reset(0, 12, 0);
    q.load = 0.36;
    q.forceArm();
    for (let i = 0; i < 6000; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }, w);
    expect(Math.abs(q.pos.y - 12)).toBeLessThan(0.8);
    expect(Math.abs(q.vel.y)).toBeLessThan(0.1);
    // Setting it down in the air (a hook) does not throw the drone upward for long.
    q.load = 0;
    for (let i = 0; i < 4000; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }, w);
    expect(Math.abs(q.pos.y - 12)).toBeLessThan(1.5);
    expect(Math.abs(q.vel.y)).toBeLessThan(0.1);
    q.load = 0.36;
    q.reset(0, 12, 0);
    expect(q.load).toBe(0);
  });

  it('every operation that carries supplies can be flown on the stock five-inch with thrust to spare', () => {
    const stock = buildQuad('freestyle5');
    const twr = (4 * stock.params.maxThrust) / (stock.params.mass * 9.80665);
    let carrying = 0;
    for (const m of buildMissions(buildScenery(new World()))) {
      const kg = missionLoad(m);
      if (kg === 0) continue;
      carrying++;
      expect(kg, m.id).toBeLessThan(0.6);
      expect((twr * stock.params.mass) / (stock.params.mass + kg), `${m.id} with ${kg} kg`).toBeGreaterThan(4);
    }
    expect(carrying).toBeGreaterThan(0);
  });

  it('a loaded drone takes off from the pad on the Easy assist', () => {
    /** Height reached this many seconds after the climb stick is pushed, from rest on the ground. */
    const takeOff = (load: number, seconds: number): Quad => {
      const w = new World({ flat: 0 });
      const q = new Quad(buildQuad('freestyle5').params, { mode: 'angle', altHold: true, angleLimit: 30 });
      q.effects.wind = false;
      q.reset(0, 0.06, 0);
      for (let i = 0; i < 500; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }, w);
      q.load = load;
      expect(q.arm({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 })).toBeNull();
      // Armed with the stick at rest it sits on the pad with the motors idling.
      for (let i = 0; i < 300; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }, w);
      expect(q.fc.landed).toBe(true);
      expect(q.onGround).toBe(true);
      for (let i = 0; i < seconds * 1000; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 1 }, w);
      return q;
    };
    // Empty, and with one, two and three deliveries on board: all of them leave the ground and climb at the rate asked.
    for (const load of [0, 0.12, 0.24, 0.36]) {
      const q = takeOff(load, 2);
      expect(q.agl, `${load} kg: ${q.agl.toFixed(2)} m after two seconds`).toBeGreaterThan(3);
      expect(q.vel.y, `${load} kg`).toBeGreaterThan(3);
      expect(q.vel.y, `${load} kg`).toBeLessThan(5);
      expect(q.crashed).toBe(false);
    }
    // And it is prompt: a metre up within a second of asking, loaded or not.
    expect(takeOff(0, 1).agl).toBeGreaterThan(1);
    expect(takeOff(0.36, 1).agl).toBeGreaterThan(1);
  });
});
