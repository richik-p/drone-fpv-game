/** Which operations are open: the order rule, and the two cases that never lock. */
import { describe, expect, it } from 'vitest';
import { CampaignStore } from '../src/game/campaign';
import type { MissionDef, MissionResult } from '../src/game/missionTypes';

function mission(id: string, tutorial = false): MissionDef {
  return {
    id,
    title: id,
    summary: '',
    tutorial,
    briefing: [],
    launch: { x: 0, z: 0, heading: 0 },
    drones: 3,
    timeLimit: 100,
    parTime: 50,
    targets: [],
    stages: [],
    jammers: [],
    lookouts: [],
    stars: [100, 200],
  };
}

function memory(): { getItem(k: string): string | null; setItem(k: string, v: string): void } {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

function done(id: string): MissionResult {
  return { missionId: id, completed: true, failReason: null, score: 500, stars: 1, time: 60, dronesLost: 0, spotted: false, assist: 'easy', breakdown: [], isBest: false };
}

describe('campaign unlocking', () => {
  const list = [mission('basic', true), mission('one'), mission('two'), mission('three')];

  it('opens the tutorial and the first operation from the start, and nothing further', () => {
    const c = new CampaignStore(memory(), list);
    expect(c.isUnlocked(list[0]!)).toBe(true);
    expect(c.isUnlocked(list[1]!)).toBe(true);
    expect(c.isUnlocked(list[2]!)).toBe(false);
    expect(c.isUnlocked(list[3]!)).toBe(false);
  });

  it('opens each operation when the one before it is completed', () => {
    const c = new CampaignStore(memory(), list);
    c.record(done('one'));
    expect(c.isUnlocked(list[2]!)).toBe(true);
    expect(c.isUnlocked(list[3]!)).toBe(false);
    // Finishing the tutorial opens nothing beyond what was already open.
    c.record(done('basic'));
    expect(c.isUnlocked(list[3]!)).toBe(false);
  });

  it('keeps a completed operation open when new ones are put in front of it', () => {
    const store = memory();
    const before = [mission('one'), mission('three')];
    const old = new CampaignStore(store, before);
    old.record(done('one'));
    old.record(done('three'));
    // The campaign grows: a tutorial at the head and a new operation in the middle.
    const c = new CampaignStore(store, list);
    expect(c.isUnlocked(list[3]!)).toBe(true);
    expect(c.isUnlocked(list[2]!)).toBe(true);
    expect(c.get('three').bestStars).toBe(1);
  });
});
