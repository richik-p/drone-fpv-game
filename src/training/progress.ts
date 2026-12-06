/**
 * Saved progress: best medal, score and time per lesson, the pass streak that
 * backs the "N clean runs in a row" standards, mastery gating, and the ghost
 * of each personal best.
 *
 * Storage is injected (`window.localStorage` in the game, a Map-backed stub in
 * tests). Anything unreadable in storage is treated as "no progress" rather
 * than an error: a corrupt save must never stop the game from starting.
 */

import { LESSONS } from './lessons';
import { medalRank } from './math';
import { decodeGhost, encodeGhost, type GhostTrack } from './recorder';
import type { KeyValueStore, LessonDef, LessonProgress, LessonResult, Medal } from './types';

export const PROGRESS_KEY = 'sticktime.progress.v1';
export const GHOST_KEY_PREFIX = 'sticktime.ghost.v1.';

/** A run counts as a pass, for streaks and stage progress, from this medal up. */
export const PASS_MEDAL: Medal = 'bronze';

const MEDALS: Medal[] = ['none', 'bronze', 'silver', 'gold'];

function blank(): LessonProgress {
  return { attempts: 0, bestMedal: 'none', bestScore: 0, bestTime: null, streak: 0 };
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

/** Rebuild one stored entry, keeping only what is well formed. */
function sanitise(raw: unknown): LessonProgress {
  const p = blank();
  if (typeof raw !== 'object' || raw === null) return p;
  const r = raw as Record<string, unknown>;
  p.attempts = count(r.attempts);
  if (typeof r.bestMedal === 'string' && (MEDALS as string[]).includes(r.bestMedal)) p.bestMedal = r.bestMedal as Medal;
  if (typeof r.bestScore === 'number' && Number.isFinite(r.bestScore)) p.bestScore = Math.max(0, Math.min(100, r.bestScore));
  if (typeof r.bestTime === 'number' && Number.isFinite(r.bestTime) && r.bestTime > 0) p.bestTime = r.bestTime;
  p.streak = count(r.streak);
  return p;
}

export class ProgressStore {
  private readonly store: KeyValueStore;
  private readonly lessons: LessonDef[];
  private data: Record<string, LessonProgress>;

  /**
   * @param store   where to keep the data
   * @param lessons curriculum order used for unlocking (defaults to LESSONS)
   */
  constructor(store: KeyValueStore, lessons: LessonDef[] = LESSONS) {
    this.store = store;
    this.lessons = lessons;
    this.data = this.load();
  }

  /** Progress for a lesson. Returns a copy; a lesson never flown reads as zero attempts. */
  get(lessonId: string): LessonProgress {
    const p = this.data[lessonId];
    return p ? { ...p } : blank();
  }

  /**
   * Record a finished run. Updates attempts, best medal, best score, best
   * time and the pass streak, saves, and sets `result.isPersonalBest`.
   *
   * A personal best is a completed run that beats the stored best: a higher
   * medal, else a higher score, else the same score in less time. The first
   * completed run of a lesson is always one.
   */
  record(result: LessonResult): LessonProgress {
    const p = this.data[result.lessonId] ?? blank();
    p.attempts++;

    const passed = result.completed && medalRank(result.medal) >= medalRank(PASS_MEDAL);
    p.streak = passed ? p.streak + 1 : 0;

    let best = false;
    if (result.completed) {
      const rank = medalRank(result.medal);
      const bestRank = medalRank(p.bestMedal);
      if (p.bestTime === null) best = true;
      else if (rank !== bestRank) best = rank > bestRank;
      else if (result.score !== p.bestScore) best = result.score > p.bestScore;
      else best = result.duration < p.bestTime;

      if (rank > bestRank) p.bestMedal = result.medal;
      if (result.score > p.bestScore) p.bestScore = result.score;
      if (p.bestTime === null || result.duration < p.bestTime) p.bestTime = result.duration;
    }
    result.isPersonalBest = best;

    this.data[result.lessonId] = p;
    this.save();
    return { ...p };
  }

  /**
   * The first lesson is always open. Any other lesson opens when the lesson
   * before it in curriculum order has a best medal of at least `lesson.unlock`.
   * A lesson that is not part of the curriculum is not gated.
   */
  isUnlocked(lesson: LessonDef): boolean {
    const i = this.lessons.findIndex((l) => l.id === lesson.id);
    if (i <= 0) return true;
    const previous = this.lessons[i - 1];
    return medalRank(this.get(previous.id).bestMedal) >= medalRank(lesson.unlock);
  }

  /** How many lessons of a stage have been passed (bronze or better), out of how many. */
  stageProgress(stage: number): { done: number; total: number } {
    let done = 0;
    let total = 0;
    for (const l of this.lessons) {
      if (l.stage !== stage) continue;
      total++;
      if (medalRank(this.get(l.id).bestMedal) >= medalRank(PASS_MEDAL)) done++;
    }
    return { done, total };
  }

  /** Store the ghost of a run. Returns false if storage refused it (for example, it is full). */
  saveGhost(lessonId: string, track: GhostTrack): boolean {
    try {
      this.store.setItem(GHOST_KEY_PREFIX + lessonId, encodeGhost(track));
      return true;
    } catch {
      return false;
    }
  }

  /** The stored ghost for a lesson, or null if there is none or it cannot be read. */
  loadGhost(lessonId: string): GhostTrack | null {
    try {
      return decodeGhost(this.store.getItem(GHOST_KEY_PREFIX + lessonId));
    } catch {
      return null;
    }
  }

  /** Forget all progress and all ghosts. */
  reset(): void {
    // The store has no delete, so ghosts are overwritten with an empty value.
    const ids = new Set<string>(Object.keys(this.data));
    for (const l of this.lessons) ids.add(l.id);
    for (const id of ids) {
      try {
        if (this.store.getItem(GHOST_KEY_PREFIX + id)) this.store.setItem(GHOST_KEY_PREFIX + id, '');
      } catch {
        // Nothing useful to do: the progress reset below still goes ahead.
      }
    }
    this.data = {};
    this.save();
  }

  private load(): Record<string, LessonProgress> {
    const out: Record<string, LessonProgress> = {};
    let text: string | null = null;
    try {
      text = this.store.getItem(PROGRESS_KEY);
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
      this.store.setItem(PROGRESS_KEY, JSON.stringify(this.data));
    } catch {
      // Storage full or unavailable: keep going with what is in memory.
    }
  }
}
