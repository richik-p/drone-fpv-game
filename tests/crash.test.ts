/**
 * Water and trees as the quad meets them.
 *
 * Water is a surface: going in ends the flight, the wreck sinks slowly.
 * A tree is a hard trunk inside soft foliage: the edge of a crown can be
 * clipped, the middle or a fast run breaks the quad.
 */
import { describe, expect, it } from 'vitest';
import { MissionSession, sightClear } from '../src/game/mission';
import type { MissionDef } from '../src/game/missionTypes';
import { EASY_ANGLE_LIMIT } from '../src/sim/controller';
import { treeColliders, type TreeInst } from '../src/sim/map';
import { FOLIAGE_BREAK_SPEED, FOLIAGE_CORE_SPEED, WATER_DROWN, type Quad, type QuadEvent } from '../src/sim/quad';
import { WATER_LEVEL, World, type ContactOut, type FoliageOut } from '../src/sim/world';
import { airborne, DT, flatWorld, makeQuad, run, sticks } from './helpers';

const EASY = { mode: 'angle' as const, altHold: true, angleLimit: EASY_ANGLE_LIMIT };
const HOLD = 0.5;
/** Throttle a little under the hover point: a steady, gentle sink. */
const SINKING = 0.26;

/** A lake everywhere: the bed 4.8 m under the surface. */
function lake(): World {
  return new World({ flat: WATER_LEVEL - 4.8 });
}

function events(q: Quad, type: QuadEvent['type']): QuadEvent[] {
  return q.events.filter((e) => e.type === type);
}

describe('water', () => {
  it('ends the flight of a quad that drops into it', () => {
    const w = lake();
    const q = makeQuad({ mode: 'angle' });
    airborne(q, WATER_LEVEL + 4);
    run(q, w, 3, () => sticks(0));
    expect(q.crashed).toBe(true);
    expect(q.crashReason).toBe('water');
    expect(q.armed).toBe(false);
    const splash = events(q, 'splash');
    expect(splash.length).toBeGreaterThanOrEqual(1);
    expect(splash.some((e) => e.crash)).toBe(true);
    // It went in fast, and the event says how fast.
    expect(Math.max(...splash.map((e) => e.speed))).toBeGreaterThan(5);
    expect(splash[0]!.y).toBeCloseTo(WATER_LEVEL, 6);
  });

  it('ends the flight of a quad that settles into it gently, once the motors are under', () => {
    const w = lake();
    const q = makeQuad({ mode: 'angle' });
    airborne(q, WATER_LEVEL + 0.4);
    // The water gives the same cushion as the ground does (the quad's height is measured from the surface),
    // which at this throttle would hold it just clear. The test is about the water rule, so take the cushion out.
    q.effects.groundEffect = false;
    let depthAtCrash = NaN;
    run(q, w, 6, () => sticks(SINKING), () => {
      if (q.crashed && Number.isNaN(depthAtCrash)) depthAtCrash = WATER_LEVEL - (q.pos.y - 0.03);
    });
    expect(q.crashReason).toBe('water');
    // Not at the first touch: only when the underside was a few centimetres down.
    expect(depthAtCrash).toBeGreaterThan(WATER_DROWN - 0.001);
    expect(depthAtCrash).toBeLessThan(WATER_DROWN + 0.03);
  });

  it('leaves alone a quad that skims a centimetre above the surface', () => {
    const w = lake();
    const q = makeQuad({ mode: 'angle' });
    airborne(q, WATER_LEVEL + 0.04);
    q.vel.set(9, 0, 0);
    // Held on rails one centimetre clear of the water (the underside is 3 cm below the centre).
    run(q, w, 3, () => sticks(0.29), () => {
      q.pos.y = WATER_LEVEL + 0.04;
      q.vel.y = 0;
    });
    expect(q.crashed).toBe(false);
    expect(q.submerged).toBe(0);
    expect(q.events.length).toBe(0);
  });

  it('lets a low pass over the lake go by', () => {
    const w = lake();
    const q = makeQuad(EASY);
    airborne(q, WATER_LEVEL + 1.5);
    run(q, w, 8, () => sticks(HOLD, 0, 0.8, 0));
    expect(q.crashed).toBe(false);
    expect(Math.hypot(q.vel.x, q.vel.z)).toBeGreaterThan(6);
    expect(events(q, 'splash').length).toBe(0);
  });

  it('lets a hull that only kisses the surface at speed carry on', () => {
    const w = lake();
    const q = makeQuad({ mode: 'angle' });
    // Underside half a centimetre up, moving fast and sinking a little: it touches.
    airborne(q, WATER_LEVEL + 0.035);
    q.vel.set(7, -0.3, 0);
    let deepest = 0;
    run(q, w, 1.5, () => sticks(0.31), () => {
      deepest = Math.max(deepest, q.submerged);
    });
    expect(deepest).toBeGreaterThan(0);
    expect(q.crashed).toBe(false);
    const splash = events(q, 'splash');
    expect(splash.length).toBeGreaterThanOrEqual(1);
    expect(splash.every((e) => !e.crash)).toBe(true);
    // The water took some of its speed.
    expect(Math.hypot(q.vel.x, q.vel.z)).toBeLessThan(7);
  });

  it('sinks the wreck slowly to the bed instead of dropping it like a stone', () => {
    const w = lake();
    const q = makeQuad({ mode: 'angle' });
    airborne(q, WATER_LEVEL + 6);
    let entered = -1;
    let onBed = -1;
    let fastestSink = 0;
    run(q, w, 30, () => sticks(0), (t) => {
      if (entered < 0 && q.crashed) entered = t;
      // Half a second after going in, the plunge is over and it is just sinking.
      if (entered >= 0 && t > entered + 0.5 && onBed < 0) {
        fastestSink = Math.max(fastestSink, -q.vel.y);
        if (q.onGround) onBed = t;
      }
    });
    expect(entered).toBeGreaterThan(0);
    expect(fastestSink).toBeLessThan(0.7);
    expect(fastestSink).toBeGreaterThan(0.15);
    // 4.8 m of water: free fall would take one second.
    expect(onBed - entered).toBeGreaterThan(7);
    expect(q.agl).toBeLessThan(0.3);
    expect(q.pos.y).toBeLessThan(WATER_LEVEL - 4);
  });

  it('is the end of a quad that falls in with its motors already off', () => {
    const w = lake();
    const q = makeQuad({ mode: 'angle' });
    airborne(q, WATER_LEVEL + 2);
    q.disarm();
    run(q, w, 3, () => sticks(0));
    expect(q.crashed).toBe(true);
    expect(q.crashReason).toBe('water');
  });

  it('costs an operation its drone, like any other crash', () => {
    const w = lake();
    const def: MissionDef = {
      id: 'wet',
      title: 'Wet',
      summary: '',
      briefing: [],
      launch: { x: 0, z: 0, heading: 0 },
      drones: 3,
      timeLimit: 600,
      parTime: 60,
      targets: [],
      stages: [{ type: 'route', text: 'Fly', checkpoints: [{ x: 0, z: -200, agl: 20, radius: 5 }] }],
      jammers: [],
      lookouts: [],
      stars: [1000, 5000],
    };
    const session = new MissionSession(def, w, { cameraTilt: 20, assist: 'acro' });
    const q = makeQuad({ mode: 'angle' });
    airborne(q, WATER_LEVEL + 3);
    const lost: string[] = [];
    for (let i = 0; i < 3000; i++) {
      q.step(DT, sticks(0), w);
      session.step(DT, q, sticks(0));
      for (const e of session.events) if (e.type === 'droneLost') lost.push(e.reason);
      session.events.length = 0;
    }
    expect(q.crashReason).toBe('water');
    expect(lost).toEqual(['crash']);
    expect(session.ops.dronesLeft).toBe(2);
    expect(session.awaitingRespawn).toBe(true);
  });

  it('does nothing over dry ground, however low the quad flies or lands', () => {
    const w = flatWorld();
    const q = makeQuad(EASY);
    airborne(q, 0.4);
    // A low pass, a stop, then down onto the ground.
    run(q, w, 2, () => sticks(HOLD, 0, 0.6, 0));
    run(q, w, 4, () => sticks(HOLD, 0, -0.3, 0));
    run(q, w, 3, () => sticks(HOLD));
    run(q, w, 5, () => sticks(0));
    expect(q.crashed).toBe(false);
    expect(q.onGround).toBe(true);
    expect(q.submerged).toBe(0);
    expect(events(q, 'splash').length).toBe(0);
  });

  it('treats ground a hand under the surface as a wet shore, not as water', () => {
    const w = new World({ flat: WATER_LEVEL - 0.08 });
    const q = makeQuad(EASY);
    airborne(q, WATER_LEVEL + 1);
    run(q, w, 5, () => sticks(0));
    expect(q.onGround).toBe(true);
    expect(q.crashed).toBe(false);
  });
});

// ------------------------------------------------------------------ trees

/** A broadleaf 10 m tall at the origin: crown centred about 6.7 m up, 2.9 m in radius. */
const OAK: TreeInst = { x: 0, y: 0, z: 0, height: 10, radius: 3.6, kind: 1, rot: 0, tint: 0 };
const CROWN_Y = 6.7;
const CROWN_R = OAK.radius * 0.8;

function grove(): World {
  const w = flatWorld();
  for (const c of treeColliders(OAK, 0)) w.addCapsule(c);
  return w;
}

/** Fly level along +X at `speed` from 8 m short of the tree, `offset` metres to the side of its axis. */
function flyAt(w: World, y: number, offset: number, speed: number, seconds: number, each?: (q: Quad, t: number) => void): Quad {
  const q = makeQuad(EASY);
  // Heading -90 degrees faces +X.
  q.reset(-8, y, offset, -Math.PI / 2);
  q.armed = true;
  const hover = Math.sqrt((q.params.mass * 9.80665) / 4 / (q.params.maxThrust / q.params.maxOmega ** 2));
  q.motorOmega.fill(hover);
  q.fc.engageAirmode();
  q.vel.set(speed, 0, 0);
  // Enough forward stick to hold roughly that speed in clear air.
  const pitch = Math.min(1, speed / 17);
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    q.step(DT, sticks(HOLD, 0, pitch, 0), w);
    each?.(q, i * DT);
  }
  return q;
}

describe('trees', () => {
  it('still count as solid cover for anything that asks the world what is in the way', () => {
    const w = grove();
    const hit: ContactOut = { depth: 0, nx: 0, ny: 1, nz: 0 };
    // A point in the outer foliage, well away from the trunk.
    expect(w.collide(2, CROWN_Y, 0, 0.1, hit)).toBe(true);
    expect(hit.tag).toBe(0);
    // The quad's own contacts ask for hard things only, and find none there.
    expect(w.collide(2, CROWN_Y, 0, 0.1, hit, true)).toBe(false);
    // The trunk is hard for everyone.
    expect(w.collide(0.2, 2, 0, 0.1, hit, true)).toBe(true);
    expect(hit.tag).toBe(0);
    const f: FoliageOut = { depth: 0, radius: 0, nx: 0, ny: 0, nz: 0, tag: -1 };
    expect(w.foliage(2, CROWN_Y, 0, 0.1, f)).toBe(true);
    expect(f.tag).toBe(0);
    expect(f.radius).toBeCloseTo(CROWN_R, 6);
    expect(w.foliage(2, 2, 0, 0.1, f)).toBe(false);
    // A sentry looking through the crown sees nothing; one looking under it does.
    expect(sightClear(w, -20, CROWN_Y, 0.5, 20, CROWN_Y, 0.5, 0, 0)).toBe(false);
    expect(sightClear(w, -20, 2, 3, 20, 2, 3, 0, 0)).toBe(true);
  });

  it('break a quad that hits the trunk', () => {
    const q = flyAt(grove(), 2.5, 0, 6, 2.5);
    expect(q.crashed).toBe(true);
    expect(q.crashReason).toBe('tree');
    const hit = q.events.find((e) => e.type === 'impact' && e.crash);
    expect(hit).toBeDefined();
    expect(hit!.surface).toBe('tree');
    expect(hit!.tag).toBe(0);
    expect(hit!.speed).toBeGreaterThan(2.6);
  });

  it('slow a quad that brushes through the edge of the crown, and let it out the other side', () => {
    // A chord a quarter of the way into the crown.
    const offset = CROWN_R * 0.78;
    let slowest = Infinity;
    let thickest = 0;
    let upset = 0;
    const q = flyAt(grove(), CROWN_Y, offset, 5, 6, (quad) => {
      if (quad.foliage > 0) {
        slowest = Math.min(slowest, quad.vel.length());
        thickest = Math.max(thickest, quad.foliage);
        upset = Math.max(upset, quad.omega.length());
      }
    });
    expect(q.crashed).toBe(false);
    expect(thickest).toBeGreaterThan(0.2);
    expect(slowest).toBeLessThan(4);
    // Knocked about, but not thrown over.
    expect(upset).toBeGreaterThan(0.2);
    expect(q.foliage).toBe(0);
    expect(q.pos.x).toBeGreaterThan(CROWN_R);
    const brushes = events(q, 'brush');
    expect(brushes.length).toBeGreaterThan(2);
    expect(brushes.every((e) => e.surface === 'tree' && e.tag === 0 && !e.crash)).toBe(true);
  });

  it('break a quad that goes into the crown fast, and drop the wreck through the branches', () => {
    let speedAtCrash = 0;
    const q = flyAt(grove(), CROWN_Y, 0.9, FOLIAGE_BREAK_SPEED + 3, 8, (quad) => {
      if (quad.crashed && speedAtCrash === 0) speedAtCrash = quad.vel.length();
    });
    expect(q.crashed).toBe(true);
    expect(q.crashReason).toBe('tree');
    expect(speedAtCrash).toBeGreaterThan(FOLIAGE_BREAK_SPEED * 0.8);
    const hit = q.events.find((e) => e.type === 'impact' && e.crash);
    expect(hit?.surface).toBe('tree');
    // It did not stay hung up in the foliage.
    expect(q.agl).toBeLessThan(0.4);
    expect(q.foliage).toBe(0);
  });

  it('break a quad that pushes into the boughs in the middle, but not one that noses in gently', () => {
    // 7 m/s is under the speed that strips props in the leaves, yet still quick when it reaches the boughs.
    const fast = flyAt(grove(), CROWN_Y, 0.9, 7, 4);
    expect(fast.crashed).toBe(true);
    expect(fast.crashReason).toBe('tree');
    // Walking pace: the foliage stops it or lets it through, and nothing breaks.
    const gentle = flyAt(grove(), CROWN_Y, 0.9, FOLIAGE_CORE_SPEED - 1.5, 6);
    expect(gentle.crashed).toBe(false);
  });
});
