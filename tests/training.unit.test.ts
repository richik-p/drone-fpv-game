import { describe, expect, it } from 'vitest';
import {
  classifyGateCrossing,
  decodeGhost,
  encodeGhost,
  evaluateMetric,
  lessonById,
  LESSON_FIELD_RADIUS,
  LESSONS,
  lowestMedal,
  METRIC_IDS,
  METRIC_INFO,
  metricResult,
  metricScore,
  nextLesson,
  ProgressStore,
  sampleGhost,
  STAGES,
  tipForMetric,
  tipsFor,
  TrickDetector,
  type GhostTrack,
  type KeyValueStore,
  type LessonResult,
  type ResolvedGate,
  type TrickKind,
} from '../src/training';
import { airborne, flatWorld, makeQuad, run, sticks } from './helpers';

function memoryStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

function result(lessonId: string, over: Partial<LessonResult> = {}): LessonResult {
  return {
    lessonId,
    completed: true,
    failReason: null,
    medal: 'bronze',
    score: 60,
    metrics: [],
    tips: [],
    duration: 30,
    crashes: 0,
    lapTimes: [],
    isPersonalBest: false,
    ...over,
  };
}

describe('metric scoring', () => {
  const lower = { bronze: 2, silver: 1.2, gold: 0.7 };
  const higher = { bronze: 50, silver: 70, gold: 85 };

  it('awards medals for lower-is-better metrics', () => {
    expect(evaluateMetric('touchdownSpeed', 0.5, lower)).toBe('gold');
    expect(evaluateMetric('touchdownSpeed', 0.7, lower)).toBe('gold');
    expect(evaluateMetric('touchdownSpeed', 1.0, lower)).toBe('silver');
    expect(evaluateMetric('touchdownSpeed', 1.9, lower)).toBe('bronze');
    expect(evaluateMetric('touchdownSpeed', 2.1, lower)).toBe('none');
  });

  it('awards medals for higher-is-better metrics', () => {
    expect(evaluateMetric('zoneTimePct', 90, higher)).toBe('gold');
    expect(evaluateMetric('zoneTimePct', 72, higher)).toBe('silver');
    expect(evaluateMetric('zoneTimePct', 55, higher)).toBe('bronze');
    expect(evaluateMetric('zoneTimePct', 20, higher)).toBe('none');
  });

  it('gives nothing for a metric that could not be measured', () => {
    expect(evaluateMetric('landingOffset', Number.NaN, lower)).toBe('none');
    expect(metricScore('landingOffset', Number.NaN, lower)).toBe(0);
  });

  it('scores 100 at gold, 80 at silver, 60 at bronze, and falls steadily in between', () => {
    expect(metricScore('touchdownSpeed', 0.7, lower)).toBe(100);
    expect(metricScore('touchdownSpeed', 1.2, lower)).toBeCloseTo(80, 6);
    expect(metricScore('touchdownSpeed', 2.0, lower)).toBeCloseTo(60, 6);
    let prev = 101;
    for (let v = 0.5; v <= 5; v += 0.1) {
      const s = metricScore('touchdownSpeed', v, lower);
      expect(s).toBeLessThanOrEqual(prev);
      expect(s).toBeGreaterThanOrEqual(0);
      prev = s;
    }
    expect(metricScore('zoneTimePct', 85, higher)).toBe(100);
    expect(metricScore('zoneTimePct', 60, higher)).toBeCloseTo(70, 6);
  });

  it('a lesson medal is the lowest medal among the scored metrics', () => {
    const a = metricResult('touchdownSpeed', 0.5, lower);
    const b = metricResult('zoneTimePct', 55, higher);
    const unscored = metricResult('time', 12);
    expect(lowestMedal([a, b, unscored])).toBe('bronze');
    expect(lowestMedal([a, unscored])).toBe('gold');
    expect(unscored.thresholds).toBeUndefined();
    expect(a.display).toBe('0.5 m/s');
  });
});

describe('gate crossing', () => {
  // Travel is toward -Z (heading 0). Opening 2 m wide, 1.5 m high, centred 2 m up.
  const gate: ResolvedGate = { x: 0, z: 0, agl: 2, heading: 0, width: 2, height: 1.5, kind: 'square', cx: 0, cy: 2, cz: 0, ground: 0 };

  it('counts a pass through the opening in the direction of travel', () => {
    expect(classifyGateCrossing(gate, 0, 2, 0.5, 0, 2, -0.5)).toBe('pass');
    expect(classifyGateCrossing(gate, 0.9, 2.6, 0.5, 0.9, 2.6, -0.5)).toBe('pass');
  });

  it('flags going through backwards', () => {
    expect(classifyGateCrossing(gate, 0, 2, -0.5, 0, 2, 0.5)).toBe('wrongWay');
  });

  it('counts a miss when the plane is crossed just outside the opening', () => {
    expect(classifyGateCrossing(gate, 2, 2, 0.5, 2, 2, -0.5)).toBe('miss');
    expect(classifyGateCrossing(gate, 0, 3.4, 0.5, 0, 3.4, -0.5)).toBe('miss');
  });

  it('ignores a crossing far to the side and movement that does not cross', () => {
    expect(classifyGateCrossing(gate, 30, 2, 0.5, 30, 2, -0.5)).toBe('none');
    expect(classifyGateCrossing(gate, 0, 2, 3, 0, 2, 2)).toBe('none');
  });

  it('uses a circle for a hoop and follows the gate heading', () => {
    const hoop: ResolvedGate = { ...gate, kind: 'round', width: 2, height: 2 };
    expect(classifyGateCrossing(hoop, 0.8, 2.8, 0.5, 0.8, 2.8, -0.5)).toBe('miss'); // in the square's corner, outside the circle
    // A gate turned to face -X (heading +90 degrees): travel is toward -X.
    const west: ResolvedGate = { ...gate, heading: Math.PI / 2 };
    expect(classifyGateCrossing(west, 0.5, 2, 0, -0.5, 2, 0)).toBe('pass');
    expect(classifyGateCrossing(west, -0.5, 2, 0, 0.5, 2, 0)).toBe('wrongWay');
  });
});

describe('trick detection on the real flight model', () => {
  function fly(pilot: (t: number) => ReturnType<typeof sticks>, seconds: number): TrickKind[] {
    const world = flatWorld();
    const q = makeQuad();
    airborne(q, 60);
    const det = new TrickDetector();
    const seen: TrickKind[] = [];
    run(q, world, seconds, pilot, () => {
      det.step(0.001, q);
      for (let k = det.poll(); k !== null; k = det.poll()) seen.push(k);
    });
    return seen;
  }

  it('sees a roll', () => {
    const seen = fly((t) => sticks(t < 0.75 ? 0.35 : 0.3, t > 0.1 && t < 0.75 ? 1 : 0, 0, 0), 1.6);
    expect(seen).toContain('roll');
    expect(seen).not.toContain('flip');
  });

  it('sees a flip', () => {
    const seen = fly((t) => sticks(t < 0.75 ? 0.35 : 0.3, 0, t > 0.1 && t < 0.75 ? -1 : 0, 0), 1.6);
    expect(seen).toContain('flip');
    expect(seen).not.toContain('roll');
  });

  it('sees a yaw spin and nothing else', () => {
    const seen = fly((t) => sticks(0.3, 0, 0, t > 0.1 && t < 1.4 ? 0.8 : 0), 2);
    expect(seen).toEqual(['yawSpin']);
  });

  it('does not call a banked turn a trick', () => {
    const seen = fly((t) => sticks(0.45, t < 0.25 ? 0.5 : 0, t > 0.3 ? -0.18 : 0, t > 0.3 ? 0.2 : 0), 4);
    expect(seen).toEqual([]);
  });
});

describe('progress store', () => {
  const first = LESSONS[0]!;
  const second = LESSONS[1]!;

  it('starts empty, with only the first lesson open', () => {
    const p = new ProgressStore(memoryStore());
    expect(p.get(first.id)).toEqual({ attempts: 0, bestMedal: 'none', bestScore: 0, bestTime: null, streak: 0 });
    expect(p.isUnlocked(first)).toBe(true);
    expect(p.isUnlocked(second)).toBe(second.unlock === 'none');
  });

  it('records attempts, the best medal, personal bests and the pass streak', () => {
    const p = new ProgressStore(memoryStore());
    const r1 = result(first.id, { medal: 'bronze', score: 62, duration: 40 });
    p.record(r1);
    expect(r1.isPersonalBest).toBe(true);
    const r2 = result(first.id, { medal: 'silver', score: 81, duration: 45 });
    p.record(r2);
    expect(r2.isPersonalBest).toBe(true);
    const r3 = result(first.id, { medal: 'bronze', score: 70, duration: 20 });
    p.record(r3);
    expect(r3.isPersonalBest).toBe(false);
    expect(p.get(first.id)).toMatchObject({ attempts: 3, bestMedal: 'silver', bestScore: 81, bestTime: 20, streak: 3 });
    const fail = result(first.id, { completed: false, medal: 'none', score: 10, failReason: 'Crashed' });
    p.record(fail);
    expect(fail.isPersonalBest).toBe(false);
    expect(p.get(first.id)).toMatchObject({ attempts: 4, bestMedal: 'silver', streak: 0 });
  });

  it('opens the next lesson once the one before has the medal it asks for', () => {
    const p = new ProgressStore(memoryStore());
    const gated = LESSONS.find((l, i) => i > 0 && l.unlock !== 'none')!;
    const before = LESSONS[LESSONS.indexOf(gated) - 1]!;
    expect(p.isUnlocked(gated)).toBe(false);
    p.record(result(before.id, { completed: false, medal: 'none' }));
    expect(p.isUnlocked(gated)).toBe(false);
    p.record(result(before.id, { medal: gated.unlock }));
    expect(p.isUnlocked(gated)).toBe(true);
    expect(p.stageProgress(before.stage).done).toBe(1);
  });

  it('survives a reload and ignores a damaged save', () => {
    const store = memoryStore();
    new ProgressStore(store).record(result(first.id, { medal: 'gold', score: 100 }));
    expect(new ProgressStore(store).get(first.id).bestMedal).toBe('gold');
    store.map.set('sticktime.progress.v1', '{not json');
    expect(new ProgressStore(store).get(first.id).attempts).toBe(0);
    store.map.set('sticktime.progress.v1', JSON.stringify({ [first.id]: { attempts: 'many', bestMedal: 'platinum', bestScore: 1e9 } }));
    expect(new ProgressStore(store).get(first.id)).toEqual({ attempts: 0, bestMedal: 'none', bestScore: 100, bestTime: null, streak: 0 });
  });

  it('stores ghosts and forgets everything on reset', () => {
    const store = memoryStore();
    const p = new ProgressStore(store);
    const track: GhostTrack = { rate: 25, count: 2, data: new Float32Array([0, 1, 2, 0, 0, 0, 1, 3, 4, 5, 0, 0, 0, 1]) };
    expect(p.saveGhost(first.id, track)).toBe(true);
    expect(p.loadGhost(first.id)?.count).toBe(2);
    p.record(result(first.id));
    p.reset();
    expect(p.loadGhost(first.id)).toBeNull();
    expect(p.get(first.id).attempts).toBe(0);
    expect(new ProgressStore(store).get(first.id).attempts).toBe(0);
  });

  it('keeps working when storage throws', () => {
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const p = new ProgressStore(broken);
    p.record(result(first.id, { medal: 'silver' }));
    expect(p.get(first.id).bestMedal).toBe('silver');
    expect(p.saveGhost(first.id, { rate: 25, count: 0, data: new Float32Array(0) })).toBe(false);
    expect(p.loadGhost(first.id)).toBeNull();
  });
});

describe('ghost encoding', () => {
  it('round-trips a track and replays it', () => {
    const track: GhostTrack = { rate: 25, count: 3, data: new Float32Array([0, 1, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 2, 1, 0, 0, 0, 0, 1]) };
    const back = decodeGhost(encodeGhost(track));
    expect(back).not.toBeNull();
    expect(Array.from(back!.data)).toEqual(Array.from(track.data));
    const pos = { x: 0, y: 0, z: 0 };
    const quat = { x: 0, y: 0, z: 0, w: 1 };
    expect(sampleGhost(back!, 0.02, pos, quat)).toBe(true);
    expect(pos.x).toBeCloseTo(0.5, 5);
    expect(sampleGhost(back!, 5, pos, quat)).toBe(false);
  });

  it('rejects anything that is not a ghost', () => {
    expect(decodeGhost(null)).toBeNull();
    expect(decodeGhost('')).toBeNull();
    expect(decodeGhost('not base64 at all!')).toBeNull();
    expect(decodeGhost('AAAAAAAAAAAAAAAA')).toBeNull();
    const good = encodeGhost({ rate: 25, count: 1, data: new Float32Array([0, 0, 0, 0, 0, 0, 1]) });
    expect(decodeGhost(good.slice(0, good.length - 8))).toBeNull();
  });
});

describe('coaching', () => {
  const lesson = LESSONS[0]!;

  it('has a tip for every metric', () => {
    for (const id of METRIC_IDS) {
      const tip = tipForMetric(metricResult(id, 3, { bronze: 2, silver: 1, gold: 0.5 }), lesson);
      expect(tip.metric).toBe(id);
      expect(tip.title.length).toBeGreaterThan(3);
      expect(tip.body.length).toBeGreaterThan(20);
    }
  });

  it('leads with the crash, then the weakest scored metric', () => {
    const metrics = [metricResult('touchdownSpeed', 3, { bronze: 2, silver: 1.2, gold: 0.7 }), metricResult('landingOffset', 0.1, { bronze: 2, silver: 1.2, gold: 0.6 })];
    const tips = tipsFor({ completed: false, failKind: 'crash', failReason: 'Crashed', metrics }, lesson);
    expect(tips).toHaveLength(2);
    expect(tips[0]!.title).toMatch(/crash/i);
    expect(tips[1]!.metric).toBe('touchdownSpeed');
  });

  it('tells a pilot with gold everywhere to repeat it, and says nothing to one who quit', () => {
    const gold = [metricResult('landingOffset', 0.1, { bronze: 2, silver: 1.2, gold: 0.6 })];
    expect(tipsFor({ completed: true, metrics: gold }, lesson)[0]!.title).toMatch(/gold/i);
    expect(tipsFor({ completed: false, failKind: 'abort', metrics: gold }, lesson)).toEqual([]);
  });
});

describe('curriculum data', () => {
  it('has unique ids, valid stages and a lookup that finds every lesson', () => {
    const ids = new Set(LESSONS.map((l) => l.id));
    expect(ids.size).toBe(LESSONS.length);
    for (const l of LESSONS) {
      expect(l.stage).toBeGreaterThanOrEqual(0);
      expect(l.stage).toBeLessThan(STAGES.length);
      expect(lessonById(l.id)).toBe(l);
    }
    // Stages never go backwards through the list.
    for (let i = 1; i < LESSONS.length; i++) expect(LESSONS[i]!.stage).toBeGreaterThanOrEqual(LESSONS[i - 1]!.stage);
    expect(nextLesson(LESSONS[0]!.id)).toBe(LESSONS[1]);
    expect(nextLesson(LESSONS[LESSONS.length - 1]!.id)).toBeUndefined();
  });

  it('only refers to gates, zones and pads that exist, inside the flying field', () => {
    for (const l of LESSONS) {
      const L = l.layout;
      for (const o of l.objectives) {
        if (o.type === 'hover') expect(L.zones[o.zone], `${l.id} zone`).toBeDefined();
        if (o.type === 'land') expect(L.pads[o.pad], `${l.id} pad`).toBeDefined();
        if (o.type === 'gates') for (const g of o.order) expect(L.gates[g], `${l.id} gate ${g}`).toBeDefined();
      }
      for (const p of [...L.gates, ...L.pads, ...L.zones, ...L.pylons, L.spawn]) {
        expect(Math.hypot(p.x, p.z), `${l.id} object distance`).toBeLessThanOrEqual(LESSON_FIELD_RADIUS);
      }
    }
  });

  it('starts by arming, ends by disarming, and has thresholds in the right order', () => {
    for (const l of LESSONS) {
      expect(l.objectives[0]!.type, l.id).toBe('arm');
      expect(l.objectives[l.objectives.length - 1]!.type, l.id).toBe('disarm');
      expect(l.briefing.length, l.id).toBeGreaterThan(0);
      expect(l.metrics.length, l.id).toBeGreaterThan(0);
      for (const m of l.metrics) {
        const t = m.thresholds;
        if (METRIC_INFO[m.id].better === 'lower') {
          expect(t.gold, `${l.id} ${m.id}`).toBeLessThanOrEqual(t.silver);
          expect(t.silver, `${l.id} ${m.id}`).toBeLessThanOrEqual(t.bronze);
        } else {
          expect(t.gold, `${l.id} ${m.id}`).toBeGreaterThanOrEqual(t.silver);
          expect(t.silver, `${l.id} ${m.id}`).toBeGreaterThanOrEqual(t.bronze);
        }
      }
    }
  });
});
