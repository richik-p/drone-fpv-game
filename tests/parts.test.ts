/**
 * The workshop's catalogue and the build function: behaviour a pilot would
 * recognise, not the inputs. See specs/workshop-plan.md.
 */
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { BAR_ORDER, bench, compare, type SpecSheet } from '../src/sim/bench';
import { FREESTYLE_5IN, GRAVITY, TINY_WHOOP, type QuadParams } from '../src/sim/params';
import { AIRFRAMES, AIRFRAME_ORDER, BLUEPRINTS, FINISHES, PARTS, SLOT_ORDER, buildCode, buildQuad, cleanLoadout, partLevel, partPerks, stockLoadout, type AirframeId, type Loadout } from '../src/sim/parts';
import { Quad } from '../src/sim/quad';
import { flatWorld } from './helpers';

const NUMERIC: (keyof QuadParams)[] = ['mass', 'propDiameter', 'maxThrust', 'maxOmega', 'nominalVoltage', 'torqueRatio', 'rotorInertia', 'motorTauUp', 'motorTauDown', 'idle', 'zeroThrustAdvance', 'rotorDrag', 'angularDrag', 'maxMotorCurrent', 'idleCurrent'];

/** The numbers of a build that only differ from the reference in the last bit of a float. */
function roundTrip(p: QuadParams): Partial<QuadParams> {
  const out: Record<string, unknown> = {};
  for (const k of NUMERIC) out[k] = p[k];
  out.inertia = p.inertia;
  out.dragArea = p.dragArea;
  return out as Partial<QuadParams>;
}

function close(a: number, b: number, rel = 1e-9): void {
  expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.abs(b) * rel + 1e-15);
}

/** Every loadout that differs from stock in exactly one slot. */
function singleSwaps(id: AirframeId): { slot: string; part: string; parts: Loadout }[] {
  const out: { slot: string; part: string; parts: Loadout }[] = [];
  for (const slot of SLOT_ORDER) for (const [part] of AIRFRAMES[id].pool[slot].slice(1)) out.push({ slot, part, parts: { ...stockLoadout(id), [slot]: part } });
  return out;
}

describe('catalogue', () => {
  it('every part an airframe lists exists, sits in the right slot and has a level', () => {
    for (const id of AIRFRAME_ORDER) {
      const af = AIRFRAMES[id];
      for (const slot of SLOT_ORDER) {
        const pool = af.pool[slot];
        expect(pool.length, `${id} ${slot}`).toBeGreaterThan(0);
        expect(pool[0]![1], `${id} ${slot}: the stock part is open from the start`).toBe(1);
        for (const [pid, level] of pool) {
          const p = PARTS[pid];
          expect(p, `${id} lists ${pid}`).toBeDefined();
          expect(p!.slot).toBe(slot);
          expect(level).toBeGreaterThanOrEqual(1);
          expect(level).toBeLessThanOrEqual(af.maxLevel);
        }
        expect(new Set(pool.map((x) => x[0])).size, `${id} ${slot}: no part twice`).toBe(pool.length);
      }
    }
  });

  it('every level of every airframe opens something', () => {
    for (const id of AIRFRAME_ORDER) {
      const af = AIRFRAMES[id];
      const levels = new Set<number>();
      for (const slot of SLOT_ORDER) for (const [, level] of af.pool[slot]) levels.add(level);
      for (const f of FINISHES) levels.add(f.level);
      for (let l = 2; l <= af.maxLevel; l++) expect(levels.has(l), `${id} level ${l}`).toBe(true);
    }
  });

  it('names nothing that is or carries a weapon', () => {
    const text = Object.values(PARTS).map((p) => `${p.name} ${p.note}`).join(' ').toLowerCase();
    for (const word of ['bomb', 'warhead', 'munition', 'explosive', 'grenade', 'missile', 'gun']) expect(text.includes(word), word).toBe(false);
  });

  it('blueprints only use parts that fit their airframe', () => {
    for (const id of AIRFRAME_ORDER) {
      expect(BLUEPRINTS[id]![0]!.id).toBe('stock');
      for (const bp of BLUEPRINTS[id]!) for (const slot of SLOT_ORDER) if (bp.parts[slot]) expect(partLevel(id, slot, bp.parts[slot]!), `${id} ${bp.id} ${slot}`).toBeGreaterThan(0);
    }
  });
});

describe('buildQuad', () => {
  it('the stock loadouts of the reference aircraft give the reference aircraft back', () => {
    for (const [id, ref] of [['freestyle5', FREESTYLE_5IN], ['whoop75', TINY_WHOOP]] as const) {
      const b = buildQuad(id);
      expect(b.stock).toBe(true);
      expect(b.code).toBe(id);
      for (const k of NUMERIC) close(b.params[k] as number, ref[k] as number);
      for (const ax of ['x', 'y', 'z'] as const) {
        close(b.params.inertia[ax], ref.inertia[ax]);
        close(b.params.dragArea[ax], ref.dragArea[ax]);
      }
      expect(b.params.motors).toEqual(ref.motors);
      expect(b.params.contactPoints).toEqual(ref.contactPoints);
      expect(b.params.toughness).toBeUndefined();
      expect(b.params.name).toBe(ref.name);
      expect(b.params.battery.cells).toBe(ref.battery.cells);
      expect(b.params.battery.capacityMah).toBe(ref.battery.capacityMah);
    }
    // The five-inch is the reference aircraft in every number.
    expect(buildQuad('freestyle5').params).toEqual({ ...FREESTYLE_5IN, ...roundTrip(buildQuad('freestyle5').params) });
    expect(buildQuad('freestyle5').params.battery).toEqual(FREESTYLE_5IN.battery);
    expect(buildQuad('freestyle5').params.motorEfficiency).toBeUndefined();
    // The workshop's whoop flies like the reference whoop but is honest about what a whoop wastes: about six minutes, not fourteen.
    const whoop = buildQuad('whoop75');
    expect(whoop.params.motorEfficiency).toBeCloseTo(0.33, 6);
    expect(bench(whoop).sheet.hoverMin).toBeGreaterThan(4);
    expect(bench(whoop).sheet.hoverMin).toBeLessThan(8);
  });

  it('is pure, and replaces parts that do not fit with stock ones', () => {
    const a = buildQuad('freestyle5', { battery: 'b6s-1800' });
    const b = buildQuad('freestyle5', { battery: 'b6s-1800' });
    expect(a.params).toEqual(b.params);
    expect(a.code).toBe(b.code);
    expect(a.code).not.toBe('freestyle5');
    expect(a.code.length).toBeLessThanOrEqual(40);
    const odd = buildQuad('freestyle5', { battery: 'b1s-450', motors: 'no-such-motor', props: 'p70-35-2' });
    expect(odd.parts).toEqual(stockLoadout('freestyle5'));
    expect(cleanLoadout('whoop75', { battery: 'b6s-1300' }).battery).toBe('b1s-450');
    expect(buildCode('freestyle5', stockLoadout('freestyle5'))).toBe('freestyle5');
  });

  it('every stock build, every blueprint and every single swap can fly', () => {
    for (const id of AIRFRAME_ORDER) {
      const all: Partial<Loadout>[] = [stockLoadout(id), ...BLUEPRINTS[id]!.map((b) => ({ ...stockLoadout(id), ...b.parts })), ...singleSwaps(id).map((s) => s.parts)];
      for (const parts of all) {
        const b = buildQuad(id, parts);
        expect(b.flyable, `${id} ${JSON.stringify(parts)}: ${b.problems.map((p) => p.text).join('; ')}`).toBe(true);
        const s = bench(b).sheet;
        expect(s.twr, b.code).toBeGreaterThan(1.9);
        expect(s.hoverThrottle, b.code).toBeLessThan(0.7);
        expect(s.hoverMin, b.code).toBeGreaterThan(2.5);
        for (const k of BAR_ORDER) expect(Number.isFinite(bench(b).bars[k])).toBe(true);
        for (const k of NUMERIC) expect((b.params[k] as number) > 0, `${b.code} ${k}`).toBe(true);
      }
    }
  });

  it('grounds a build that cannot lift itself', () => {
    // Nothing in the catalogue does this on its own; the rule is checked with an invented airframe weight.
    const af = AIRFRAMES.whoop75;
    const kept = af.baseMass;
    af.baseMass = 70;
    try {
      const b = buildQuad('whoop75');
      expect(b.flyable).toBe(false);
      expect(b.problems[0]!.level).toBe('error');
    } finally {
      af.baseMass = kept;
    }
  });

  it('the airframes are what they say they are', () => {
    const s = Object.fromEntries(AIRFRAME_ORDER.map((id) => [id, bench(buildQuad(id))])) as Record<AirframeId, ReturnType<typeof bench>>;
    // The racer is the fastest and the hottest; the cinewhoop the toughest; the long-range one stays up longest.
    for (const id of AIRFRAME_ORDER) {
      if (id !== 'racer5') {
        expect(s.racer5.sheet.topSpeed).toBeGreaterThan(s[id].sheet.topSpeed);
        expect(s.racer5.sheet.twr).toBeGreaterThan(s[id].sheet.twr);
      }
      if (id !== 'cine35') expect(s.cine35.sheet.toughness).toBeGreaterThan(s[id].sheet.toughness);
      if (id !== 'longrange7') expect(s.longrange7.sheet.hoverMin).toBeGreaterThan(s[id].sheet.hoverMin);
    }
    expect(s.freestyle5.character).toBe('Hot');
    expect(s.racer5.character).toBe('Very hot');
    expect(s.cine35.character).toBe('Calm');
    expect(s.whoop75.character).toBe('Calm');
    // Published figures for the classes (specs/workshop-plan.md): a small ducted camera ship carries its camera at 3 to 4 to 1; long-range cells fly for about half an hour.
    const camera = bench(buildQuad('cine35', { payload: 'pay-camfull' })).sheet;
    expect(camera.twr).toBeGreaterThan(2.8);
    expect(camera.twr).toBeLessThan(4.2);
    const far = bench(buildQuad('longrange7', { battery: 'b6s-li4000' })).sheet;
    expect(far.hoverMin).toBeGreaterThan(20);
    expect(far.hoverMin).toBeLessThan(34);
  });
});

describe('trade-offs', () => {
  const sheet = (id: AirframeId, parts: Partial<Loadout>): SpecSheet => bench(buildQuad(id, parts)).sheet;

  it('a bigger pack of the same kind flies longer and pulls less for its weight', () => {
    const order = ['b6s-1100', 'b6s-1300', 'b6s-1800', 'b6s-2200'];
    for (let i = 1; i < order.length; i++) {
      const a = sheet('freestyle5', { battery: order[i - 1]! });
      const b = sheet('freestyle5', { battery: order[i]! });
      expect(b.hoverMin).toBeGreaterThan(a.hoverMin);
      expect(b.twr).toBeLessThan(a.twr);
      expect(b.weight).toBeGreaterThan(a.weight);
    }
  });

  it('more KV on the same stator and prop: more thrust, more current, a twitchier throttle', () => {
    const lo = buildQuad('freestyle5', { motors: 'm2207-1750' });
    const mid = buildQuad('freestyle5');
    const hi = buildQuad('freestyle5', { motors: 'm2207-2050' });
    expect(mid.params.maxThrust).toBeGreaterThan(lo.params.maxThrust);
    expect(hi.params.maxThrust).toBeGreaterThan(mid.params.maxThrust);
    expect(hi.params.maxMotorCurrent).toBeGreaterThan(mid.params.maxMotorCurrent);
    expect(mid.params.maxMotorCurrent).toBeGreaterThan(lo.params.maxMotorCurrent);
    expect(bench(hi).sheet.sensitivity).toBeGreaterThan(bench(lo).sheet.sensitivity);
  });

  it('pitch buys speed and costs flight time; fewer blades are lighter on their feet', () => {
    const stock = sheet('freestyle5', {});
    const steep = sheet('freestyle5', { props: 'p51-51-3' });
    const flat = sheet('freestyle5', { props: 'p51-31-3' });
    const two = sheet('freestyle5', { props: 'p50-40-2' });
    expect(steep.topSpeed).toBeGreaterThan(stock.topSpeed);
    expect(steep.hoverMin).toBeLessThan(stock.hoverMin);
    expect(flat.topSpeed).toBeLessThan(stock.topSpeed);
    expect(flat.sensitivity).toBeLessThan(stock.sensitivity);
    expect(two.rollMs).toBeLessThan(stock.rollMs);
    expect(two.twr).toBeLessThan(stock.twr);
  });

  it('two cells fewer tame the aircraft', () => {
    const s = sheet('freestyle5', {});
    const t = sheet('freestyle5', { battery: 'b4s-1500' });
    expect(t.twr).toBeLessThan(s.twr * 0.7);
    expect(t.sensitivity).toBeLessThan(s.sensitivity * 0.8);
    expect(bench(buildQuad('freestyle5', { battery: 'b4s-1500' })).character).toBe('Calm');
  });

  it('Li-ion flies far longer and cannot punch', () => {
    const s = sheet('freestyle5', {});
    const l = sheet('freestyle5', { battery: 'b6s-li3000' });
    expect(l.hoverMin).toBeGreaterThan(s.hoverMin * 1.7);
    expect(l.twr).toBeLessThan(s.twr * 0.65);
    expect(buildQuad('freestyle5', { battery: 'b6s-li3000' }).problems.some((p) => p.level === 'warn')).toBe(true);
  });

  it('protection survives more and costs weight; power buys range by its square root', () => {
    const s = sheet('freestyle5', {});
    const g = sheet('freestyle5', { guard: 'guard-props' });
    expect(g.toughness).toBeGreaterThan(s.toughness + 1);
    expect(g.weight).toBeGreaterThan(s.weight);
    expect(g.hoverMin).toBeLessThan(s.hoverMin);
    expect(g.topSpeed).toBeLessThan(s.topSpeed);
    const far = sheet('freestyle5', { video: 'vtx-a1600' });
    expect(far.range / s.range).toBeCloseTo(2, 5);
    expect(sheet('freestyle5', { aerial: 'aerial-patch' }).rangeBehind).toBeLessThan(s.range);
  });

  it('no part is better than another of its slot in every way', () => {
    // "Every way": each figure a pilot is shown, and whatever the part does that no figure shows.
    const keys: [keyof SpecSheet, 1 | -1][] = [['twr', 1], ['sensitivity', -1], ['hoverMin', 1], ['topSpeed', 1], ['rollMs', -1], ['toughness', 1], ['landing', 1], ['range', 1], ['rangeBehind', 1], ['delay', -1]];
    for (const id of AIRFRAME_ORDER) {
      for (const slot of SLOT_ORDER) {
        const pool = AIRFRAMES[id].pool[slot];
        const sheets = pool.map(([pid]) => sheet(id, { [slot]: pid }));
        for (let a = 0; a < pool.length; a++) {
          for (let b = 0; b < pool.length; b++) {
            if (a === b) continue;
            const perksB = partPerks(PARTS[pool[b]![0]]!).filter((p) => p.good).length;
            const perksA = partPerks(PARTS[pool[a]![0]]!).filter((p) => p.good).length;
            if (perksB > perksA) continue;
            let never = true;
            let once = false;
            for (const [k, sense] of keys) {
              const d = (sheets[a]![k] - sheets[b]![k]) * sense;
              const tiny = Math.abs(sheets[b]![k]) * 0.004;
              if (d < -tiny) never = false;
              if (d > tiny) once = true;
            }
            expect(never && once, `${id} ${slot}: ${pool[a]![0]} beats ${pool[b]![0]} at everything`).toBe(false);
          }
        }
      }
    }
  });

  it('a card for a part names what it gains and what it costs', () => {
    for (const id of AIRFRAME_ORDER) {
      const base = bench(buildQuad(id)).sheet;
      for (const s of singleSwaps(id)) {
        const d = compare(base, bench(buildQuad(id, s.parts)).sheet);
        const perks = partPerks(PARTS[s.part]!);
        expect(d.some((x) => x.better) || perks.some((x) => x.good), `${id} ${s.part} gains something`).toBe(true);
        expect(d.some((x) => !x.better) || perks.some((x) => !x.good), `${id} ${s.part} costs something`).toBe(true);
      }
    }
  });
});

describe('bench against the simulation', () => {
  const world = flatWorld();

  /** A thrust stand: full throttle with the airframe held still, so the props see no airspeed. Thrust over weight once the pack has sagged. */
  function punch(p: QuadParams): { twr: number } {
    const q = new Quad(p, { mode: 'acro' });
    q.effects.groundEffect = false;
    q.effects.propWash = false;
    q.effects.wind = false;
    q.reset(0, 50, 0);
    q.forceArm();
    const sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 1 };
    for (let i = 0; i < 500; i++) {
      q.step(0.001, sticks, world);
      q.vel.set(0, 0, 0);
      q.omega.set(0, 0, 0);
      q.pos.set(0, 50, 0);
    }
    let thrust = 0;
    for (let i = 0; i < 4; i++) thrust += q.motorThrust[i]!;
    return { twr: thrust / (p.mass * GRAVITY) };
  }

  /** Hover on height hold and report the mean current. */
  function hoverAmps(p: QuadParams): number {
    const q = new Quad(p, { mode: 'angle', altHold: true });
    q.effects.groundEffect = false;
    q.effects.wind = false;
    q.reset(0, 30, 0);
    q.forceArm();
    const sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 6000; i++) {
      q.step(0.001, sticks, world);
      if (i >= 3000) {
        sum += q.battery.current;
        n++;
      }
    }
    expect(Math.abs(q.vel.y)).toBeLessThan(0.3);
    return sum / n;
  }

  const cases: [AirframeId, Partial<Loadout>][] = [
    ['freestyle5', {}],
    ['freestyle5', { battery: 'b4s-1500', props: 'p51-31-3' }],
    ['freestyle5', { battery: 'b6s-li3000' }],
    ['racer5', {}],
    ['cine35', { payload: 'pay-camfull' }],
    ['longrange7', { battery: 'b6s-li4000' }],
    ['whoop75', {}],
  ];

  it('thrust to weight is what a standing punch gives', () => {
    for (const [id, parts] of cases) {
      const b = buildQuad(id, parts);
      const flown = punch(b.params).twr;
      const said = bench(b).sheet.twr;
      expect(Math.abs(flown - said) / said, `${b.code}: bench ${said.toFixed(2)}, flown ${flown.toFixed(2)}`).toBeLessThan(0.08);
    }
  });

  it('hover time follows from the current a hover really draws', () => {
    for (const [id, parts] of cases) {
      const b = buildQuad(id, parts);
      const amps = hoverAmps(b.params);
      const flown = ((b.params.battery.capacityMah / 1000) * 0.88 * 60) / amps;
      const said = bench(b).sheet.hoverMin;
      expect(Math.abs(flown - said) / said, `${b.code}: bench ${said.toFixed(1)} min, flown ${flown.toFixed(1)} min`).toBeLessThan(0.1);
    }
  });

  it('every stock build holds a hover and answers the sticks', () => {
    for (const id of AIRFRAME_ORDER) {
      const b = buildQuad(id);
      const q = new Quad(b.params, { mode: 'angle', altHold: true });
      q.effects.wind = false;
      q.reset(0, 20, 0);
      q.forceArm();
      const start = new Vector3().copy(q.pos);
      for (let i = 0; i < 3000; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }, world);
      expect(q.crashed, id).toBe(false);
      expect(Math.abs(q.pos.y - start.y), `${id} holds height`).toBeLessThan(1.5);
      for (let i = 0; i < 1500; i++) q.step(0.001, { roll: 0, pitch: 0.6, yaw: 0, throttle: 0.5 }, world);
      expect(Math.hypot(q.vel.x, q.vel.z), `${id} moves off when asked`).toBeGreaterThan(2);
      expect(q.crashed, id).toBe(false);
    }
  });

  it('every stock build and blueprint takes off from its pad on the Easy assist and lands again', () => {
    for (const id of AIRFRAME_ORDER) {
      for (const bp of BLUEPRINTS[id]!) {
        const b = buildQuad(id, { ...stockLoadout(id), ...bp.parts });
        const q = new Quad(b.params, { mode: 'angle', altHold: true, angleLimit: 30 });
        q.reset(0, 0.06, 0);
        for (let i = 0; i < 500; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }, world);
        expect(q.arm({ roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }), `${b.code} arms`).toBeNull();
        for (let i = 0; i < 2500; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 1 }, world);
        expect(q.agl, `${id} ${bp.id} climbs`).toBeGreaterThan(2);
        for (let i = 0; i < 12000; i++) q.step(0.001, { roll: 0, pitch: 0, yaw: 0, throttle: 0 }, world);
        expect(q.crashed, `${id} ${bp.id} lands`).toBe(false);
        expect(q.fc.landed, `${id} ${bp.id} is down`).toBe(true);
      }
    }
  });
});
