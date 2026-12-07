/**
 * Saved campaign progress: best score, stars and time per mission, which
 * missions are open, and the pilot's rank from the total of the best scores.
 *
 * Storage is injected, as in training/progress.ts, and anything unreadable in
 * it counts as "no progress": a damaged save must never stop the game.
 */

import type { KeyValueStore } from '../training/types';
import type { CampaignProgress, MissionDef, MissionResult } from './missionTypes';

export const CAMPAIGN_KEY = 'sticktime.campaign.v1';

/** Ranks by total of best mission scores. Ordinary words, no real organisation's ladder. */
export const RANKS: { name: string; score: number }[] = [
  { name: 'Trainee', score: 0 },
  { name: 'Spotter', score: 1000 },
  { name: 'Pilot', score: 2500 },
  { name: 'Senior Pilot', score: 5000 },
  { name: 'Flight Lead', score: 8000 },
  { name: 'Veteran', score: 12000 },
  { name: 'Ace', score: 16000 },
  { name: 'Legend', score: 21000 },
];

export interface Rank {
  index: number;
  name: string;
  /** Score at which this rank starts. */
  floor: number;
  /** Score at which the next rank starts, or null at the top. */
  next: number | null;
}

export function rankFor(score: number): Rank {
  const s = Number.isFinite(score) ? score : 0;
  let index = 0;
  for (let i = 0; i < RANKS.length; i++) if (s >= RANKS[i].score) index = i;
  const next = RANKS[index + 1];
  return { index, name: RANKS[index].name, floor: RANKS[index].score, next: next ? next.score : null };
}

function blank(): CampaignProgress {
  return { attempts: 0, bestScore: 0, bestStars: 0, bestTime: null };
}

/** Rebuild one stored entry, keeping only what is well formed. */
function sanitise(raw: unknown): CampaignProgress {
  const p = blank();
  if (typeof raw !== 'object' || raw === null) return p;
  const r = raw as Record<string, unknown>;
  if (typeof r.attempts === 'number' && Number.isFinite(r.attempts) && r.attempts > 0) p.attempts = Math.floor(r.attempts);
  if (typeof r.bestScore === 'number' && Number.isFinite(r.bestScore) && r.bestScore > 0) p.bestScore = Math.round(r.bestScore);
  if (typeof r.bestStars === 'number' && Number.isFinite(r.bestStars)) p.bestStars = Math.max(0, Math.min(3, Math.floor(r.bestStars)));
  if (typeof r.bestTime === 'number' && Number.isFinite(r.bestTime) && r.bestTime > 0) p.bestTime = r.bestTime;
  return p;
}

export class CampaignStore {
  private readonly store: KeyValueStore;
  private readonly missions: MissionDef[];
  private data: Record<string, CampaignProgress>;

  /**
   * @param store    where to keep the data
   * @param missions campaign order, used for unlocking
   */
  constructor(store: KeyValueStore, missions: MissionDef[]) {
    this.store = store;
    this.missions = missions;
    this.data = this.load();
  }

  /** Progress for a mission. Returns a copy; a mission never flown reads as zero attempts. */
  get(id: string): CampaignProgress {
    const p = this.data[id];
    return p ? { ...p } : blank();
  }

  /**
   * Record a finished mission and save. Sets `result.isBest`: true for the
   * first completed run of a mission and for a completed run that beats the
   * stored best score. A failed run never counts as a best.
   */
  record(result: MissionResult): CampaignProgress {
    const p = this.data[result.missionId] ?? blank();
    p.attempts++;
    let best = false;
    if (result.completed) {
      best = p.bestStars < 1 || result.score > p.bestScore;
      if (result.score > p.bestScore) p.bestScore = result.score;
      if (result.stars > p.bestStars) p.bestStars = Math.max(0, Math.min(3, Math.floor(result.stars)));
      if (p.bestTime === null || result.time < p.bestTime) p.bestTime = result.time;
    }
    result.isBest = best;
    this.data[result.missionId] = p;
    this.save();
    return { ...p };
  }

  /**
   * The first mission is always open. Any other opens once the mission before
   * it in campaign order has been completed (one star or more). Two things
   * never lock: a mission already completed (so adding missions to the
   * campaign cannot take earned progress away), and the mission after a
   * tutorial (the tutorial is offered first, but it is never in the way).
   * A mission that is not part of the campaign is not gated.
   */
  isUnlocked(mission: MissionDef): boolean {
    const i = this.missions.findIndex((m) => m.id === mission.id);
    if (i <= 0) return true;
    if (this.get(mission.id).bestStars >= 1) return true;
    const before = this.missions[i - 1];
    if (before.tutorial) return true;
    return this.get(before.id).bestStars >= 1;
  }

  /** Sum of the best scores of the campaign's missions. */
  totalScore(): number {
    let sum = 0;
    for (const m of this.missions) sum += this.get(m.id).bestScore;
    return sum;
  }

  /** Total stars earned, out of three per mission. */
  totalStars(): { earned: number; possible: number } {
    let earned = 0;
    for (const m of this.missions) earned += this.get(m.id).bestStars;
    return { earned, possible: this.missions.length * 3 };
  }

  /** Forget all campaign progress. */
  reset(): void {
    this.data = {};
    this.save();
  }

  private load(): Record<string, CampaignProgress> {
    const out: Record<string, CampaignProgress> = {};
    let text: string | null = null;
    try {
      text = this.store.getItem(CAMPAIGN_KEY);
    } catch {
      return out;
    }
    if (!text) return out;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return out;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return out;
    for (const [id, raw] of Object.entries(parsed as Record<string, unknown>)) out[id] = sanitise(raw);
    return out;
  }

  private save(): void {
    try {
      this.store.setItem(CAMPAIGN_KEY, JSON.stringify(this.data));
    } catch {
      // Storage full or unavailable: keep going with what is in memory.
    }
  }
}
