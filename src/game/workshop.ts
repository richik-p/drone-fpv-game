/**
 * The workshop's progress: which airframes a pilot has, how far each has been
 * levelled by flying it, which parts that has opened, and the builds saved on
 * each. Kept in the browser; nothing here is bought and nothing waits on a
 * clock.
 *
 * An airframe earns experience when it is flown: operations and free flight on
 * the active build, lessons on the reference aircraft they are flown on. A
 * level opens parts for that airframe (the catalogue says which). Airframes
 * themselves are earned by what the pilot has done.
 */

import type { KeyValueStore } from '../training/types';
import { AIRFRAMES, AIRFRAME_ORDER, BLUEPRINTS, FINISHES, PARTS, SLOT_ORDER, buildQuad, cleanLoadout, finishOf, partLevel, stockLoadout, type AirframeId, type Blueprint, type Build, type Loadout, type SlotId } from '../sim/parts';

export const WORKSHOP_KEY = 'sticktime.workshop.v1';
/** Builds kept per airframe. */
export const BUILD_SLOTS = 5;
/** Experience at which each level is reached: LEVEL_XP[n - 1] for level n. */
export const LEVEL_XP = [0, 80, 200, 360, 560, 800, 1100, 1450, 1850, 2300, 2800, 3400];

export interface SavedBuild {
  name: string;
  parts: Loadout;
  finish: string;
}

interface FrameSave {
  xp: number;
  builds: SavedBuild[];
  active: number;
}

interface WorkshopSave {
  v: 1;
  airframe: AirframeId;
  frames: Partial<Record<AirframeId, FrameSave>>;
  /** Parts and finishes opened by a level and not yet looked at: "airframe:id". */
  fresh: string[];
}

/** What the workshop needs to know about the rest of the game. */
export interface UnlockContext {
  /** An operation has been completed at least once. */
  operationDone(id: string): boolean;
}

export interface Unlocked {
  kind: 'part' | 'finish' | 'airframe';
  /** Part or finish id, or the airframe's id. */
  id: string;
  name: string;
  /** Slot name for a part ("Battery"); empty otherwise. */
  where: string;
}

/** What a flight earned, for the screen that follows it. */
export interface XpAward {
  airframe: AirframeId;
  airframeName: string;
  gained: number;
  levelBefore: number;
  levelAfter: number;
  /** 0..1 along the bar of the level it ended in (1 at the top level). */
  progress: number;
  /** Experience still needed for the next level; 0 at the top. */
  toNext: number;
  unlocked: Unlocked[];
}

export interface LevelProgress {
  level: number;
  max: number;
  xp: number;
  /** Experience into the current level and the size of that level; both 0 at the top. */
  into: number;
  span: number;
  /** 0..1 along the current level's bar (1 at the top level). */
  fraction: number;
}

function levelFor(xp: number, max: number): number {
  let level = 1;
  for (let i = 1; i < LEVEL_XP.length && i < max; i++) if (xp >= LEVEL_XP[i]!) level = i + 1;
  return level;
}

/** Experience for an operation: something for trying, more for finishing, more for finishing well. */
export function xpForOperation(result: { completed: boolean; stars: number; score: number }, tutorial = false): number {
  if (tutorial) return result.completed ? 100 : 20;
  if (!result.completed) return 25;
  return 60 + 40 * Math.max(0, Math.min(3, Math.floor(result.stars))) + Math.min(200, Math.max(0, Math.round(result.score / 20)));
}

/** Experience for a lesson, by its medal. */
export function xpForLesson(medal: string | null | undefined): number {
  return medal === 'gold' ? 80 : medal === 'silver' ? 50 : medal === 'bronze' ? 30 : 10;
}

/** Experience for free flight: a little for time in the air, with a ceiling so that leaving it hovering is not a plan. */
export function xpForFreeFlight(airborneSeconds: number): number {
  return Math.max(0, Math.min(60, Math.floor(airborneSeconds / 4)));
}

export class Workshop {
  private readonly store: KeyValueStore;
  private readonly ctx: UnlockContext;
  private data: WorkshopSave;

  constructor(store: KeyValueStore, ctx: UnlockContext) {
    this.store = store;
    this.ctx = ctx;
    this.data = this.load();
  }

  // ------------------------------------------------------------------ airframes

  /** The airframe operations and free flight are flown on. */
  get airframe(): AirframeId {
    return this.airframeUnlocked(this.data.airframe) ? this.data.airframe : 'freestyle5';
  }

  setAirframe(id: AirframeId): boolean {
    if (!this.airframeUnlocked(id)) return false;
    this.data.airframe = id;
    this.save();
    return true;
  }

  airframeUnlocked(id: AirframeId): boolean {
    const u = AIRFRAMES[id].unlock;
    if (u.type === 'open') return true;
    if (u.type === 'operation') return this.ctx.operationDone(u.id);
    return this.level(u.airframe) >= u.level;
  }

  /** What an airframe still locked asks for, in words; empty for one that is open. */
  airframeRequirement(id: AirframeId): string {
    const u = AIRFRAMES[id].unlock;
    return u.type === 'open' || this.airframeUnlocked(id) ? '' : u.text;
  }

  // ------------------------------------------------------------------ levels

  xp(id: AirframeId): number {
    return this.frame(id).xp;
  }

  level(id: AirframeId): number {
    return levelFor(this.frame(id).xp, AIRFRAMES[id].maxLevel);
  }

  progress(id: AirframeId): LevelProgress {
    const xp = this.frame(id).xp;
    const max = AIRFRAMES[id].maxLevel;
    const level = levelFor(xp, max);
    if (level >= max) return { level, max, xp, into: 0, span: 0, fraction: 1 };
    const from = LEVEL_XP[level - 1]!;
    const to = LEVEL_XP[level]!;
    return { level, max, xp, into: xp - from, span: to - from, fraction: (xp - from) / (to - from) };
  }

  /** Add experience to an airframe and report what it opened. */
  award(id: AirframeId, gained: number): XpAward {
    const f = this.frame(id);
    const af = AIRFRAMES[id];
    const before = levelFor(f.xp, af.maxLevel);
    const openBefore = AIRFRAME_ORDER.filter((a) => this.airframeUnlocked(a));
    f.xp += Math.max(0, Math.round(gained));
    const after = levelFor(f.xp, af.maxLevel);
    const unlocked: Unlocked[] = [];
    if (after > before) {
      for (const slot of SLOT_ORDER) {
        for (const [pid, level] of af.pool[slot]) {
          if (level > before && level <= after) {
            unlocked.push({ kind: 'part', id: pid, name: PARTS[pid]!.name, where: slotName(slot) });
            this.data.fresh.push(`${id}:${pid}`);
          }
        }
      }
      for (const fin of FINISHES) {
        if (fin.level > before && fin.level <= after) {
          unlocked.push({ kind: 'finish', id: fin.id, name: `${fin.name} finish`, where: '' });
          this.data.fresh.push(`${id}:finish:${fin.id}`);
        }
      }
    }
    for (const a of AIRFRAME_ORDER) if (!openBefore.includes(a) && this.airframeUnlocked(a)) unlocked.push({ kind: 'airframe', id: a, name: AIRFRAMES[a].name, where: '' });
    this.save();
    const p = this.progress(id);
    return { airframe: id, airframeName: af.name, gained: Math.max(0, Math.round(gained)), levelBefore: before, levelAfter: after, progress: p.fraction, toNext: p.span > 0 ? p.span - p.into : 0, unlocked };
  }

  /** Airframes that opened because of something outside the workshop (an operation completed), since `before` was taken. */
  airframesOpenedSince(before: AirframeId[]): Unlocked[] {
    return AIRFRAME_ORDER.filter((a) => !before.includes(a) && this.airframeUnlocked(a)).map((a) => ({ kind: 'airframe' as const, id: a, name: AIRFRAMES[a].name, where: '' }));
  }

  openAirframes(): AirframeId[] {
    return AIRFRAME_ORDER.filter((a) => this.airframeUnlocked(a));
  }

  // ------------------------------------------------------------------ parts

  partUnlocked(id: AirframeId, slot: SlotId, part: string): boolean {
    const level = partLevel(id, slot, part);
    return level > 0 && this.level(id) >= level;
  }

  finishUnlocked(id: AirframeId, finish: string): boolean {
    const f = FINISHES.find((x) => x.id === finish);
    return f !== undefined && this.level(id) >= f.level;
  }

  /** Opened by a level and not yet looked at. */
  isFresh(id: AirframeId, part: string): boolean {
    return this.data.fresh.includes(`${id}:${part}`);
  }

  /** How many parts of a slot are new; with no slot, of the whole airframe. */
  freshCount(id: AirframeId, slot?: SlotId): number {
    let n = 0;
    for (const key of this.data.fresh) {
      const [a, pid] = key.split(':') as [string, string];
      if (a !== id || pid === 'finish') continue;
      if (!slot || PARTS[pid]?.slot === slot) n++;
    }
    return n;
  }

  /** The pilot has looked at a slot's parts (or, with no slot, at the finishes). */
  markSeen(id: AirframeId, slot?: SlotId): void {
    const before = this.data.fresh.length;
    this.data.fresh = this.data.fresh.filter((key) => {
      const [a, pid, fin] = key.split(':') as [string, string, string | undefined];
      if (a !== id) return true;
      if (!slot) return !(pid === 'finish' && fin !== undefined);
      return PARTS[pid]?.slot !== slot;
    });
    if (this.data.fresh.length !== before) this.save();
  }

  // ------------------------------------------------------------------ builds

  builds(id: AirframeId): SavedBuild[] {
    return this.frame(id).builds;
  }

  activeIndex(id: AirframeId): number {
    return this.frame(id).active;
  }

  selectBuild(id: AirframeId, index: number): void {
    const f = this.frame(id);
    if (index < 0 || index >= f.builds.length) return;
    f.active = index;
    this.save();
  }

  /** The saved build an airframe is set to. */
  current(id: AirframeId = this.airframe): SavedBuild {
    const f = this.frame(id);
    return f.builds[f.active]!;
  }

  /** Fit a part to the airframe's current build. False if it is locked or does not fit. */
  equip(id: AirframeId, slot: SlotId, part: string): boolean {
    if (!this.partUnlocked(id, slot, part)) return false;
    this.current(id).parts[slot] = part;
    this.save();
    return true;
  }

  setFinish(id: AirframeId, finish: string): boolean {
    if (!this.finishUnlocked(id, finish)) return false;
    this.current(id).finish = finish;
    this.save();
    return true;
  }

  rename(id: AirframeId, index: number, name: string): void {
    const b = this.frame(id).builds[index];
    if (!b) return;
    const clean = name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 18);
    b.name = clean || `Build ${index + 1}`;
    this.save();
  }

  /** Put the current build back to the parts the airframe came with. */
  resetBuild(id: AirframeId): void {
    const b = this.current(id);
    b.parts = stockLoadout(id);
    this.save();
  }

  blueprints(id: AirframeId): Blueprint[] {
    return BLUEPRINTS[id];
  }

  /** A blueprint is offered once every part in it is open. Returns the first part still locked, or null. */
  blueprintMissing(id: AirframeId, bp: Blueprint): { slot: SlotId; part: string; level: number } | null {
    for (const slot of SLOT_ORDER) {
      const part = bp.parts[slot];
      if (part && !this.partUnlocked(id, slot, part)) return { slot, part, level: partLevel(id, slot, part) };
    }
    return null;
  }

  applyBlueprint(id: AirframeId, blueprintId: string): boolean {
    const bp = BLUEPRINTS[id].find((b) => b.id === blueprintId);
    if (!bp || this.blueprintMissing(id, bp)) return false;
    this.current(id).parts = { ...stockLoadout(id), ...bp.parts } as Loadout;
    this.save();
    return true;
  }

  /** The aircraft for a saved build. A build that cannot fly (it should not be possible to save one) falls back to stock. */
  build(id: AirframeId = this.airframe): Build {
    const b = this.current(id);
    const built = buildQuad(id, b.parts, b.finish);
    return built.flyable ? built : buildQuad(id, null, b.finish);
  }

  /** What would be flown if the current build had one part changed. For the bench's preview. */
  preview(id: AirframeId, slot: SlotId, part: string): Build {
    const b = this.current(id);
    return buildQuad(id, { ...b.parts, [slot]: part }, b.finish);
  }

  reset(): void {
    this.data = blank();
    this.save();
  }

  // ------------------------------------------------------------------ storage

  private frame(id: AirframeId): FrameSave {
    let f = this.data.frames[id];
    if (!f) {
      f = blankFrame(id);
      this.data.frames[id] = f;
    }
    return f;
  }

  private load(): WorkshopSave {
    let raw: unknown = null;
    try {
      const text = this.store.getItem(WORKSHOP_KEY);
      if (text) raw = JSON.parse(text);
    } catch {
      raw = null;
    }
    const out = blank();
    if (!raw || typeof raw !== 'object') return out;
    const r = raw as Partial<WorkshopSave>;
    if (typeof r.airframe === 'string' && r.airframe in AIRFRAMES) out.airframe = r.airframe;
    if (Array.isArray(r.fresh)) out.fresh = r.fresh.filter((x): x is string => typeof x === 'string').slice(-200);
    if (r.frames && typeof r.frames === 'object') {
      for (const id of AIRFRAME_ORDER) {
        const f = (r.frames as Record<string, Partial<FrameSave> | undefined>)[id];
        if (!f || typeof f !== 'object') continue;
        const frame = blankFrame(id);
        if (typeof f.xp === 'number' && Number.isFinite(f.xp) && f.xp > 0) frame.xp = Math.floor(f.xp);
        if (Array.isArray(f.builds)) {
          for (let i = 0; i < BUILD_SLOTS; i++) {
            const b = f.builds[i] as Partial<SavedBuild> | undefined;
            if (!b || typeof b !== 'object') continue;
            frame.builds[i] = {
              name: typeof b.name === 'string' && b.name.trim() ? b.name.slice(0, 18) : `Build ${i + 1}`,
              // A part the catalogue no longer has, or that no longer fits, goes back to stock.
              parts: cleanLoadout(id, b.parts),
              finish: finishOf(b.finish).id,
            };
          }
        }
        if (typeof f.active === 'number' && f.active >= 0 && f.active < BUILD_SLOTS) frame.active = Math.floor(f.active);
        out.frames[id] = frame;
      }
    }
    return out;
  }

  private save(): void {
    try {
      this.store.setItem(WORKSHOP_KEY, JSON.stringify(this.data));
    } catch {
      // Storage full or unavailable: the workshop still works for this visit.
    }
  }
}

function slotName(slot: SlotId): string {
  const names: Record<SlotId, string> = { motors: 'Motors', props: 'Props', battery: 'Battery', arms: 'Arms', guard: 'Protection', video: 'Video link', aerial: 'Aerials', avionics: 'Avionics', payload: 'Payload' };
  return names[slot];
}

function blankFrame(id: AirframeId): FrameSave {
  const builds: SavedBuild[] = [];
  for (let i = 0; i < BUILD_SLOTS; i++) builds.push({ name: `Build ${i + 1}`, parts: stockLoadout(id), finish: FINISHES[0]!.id });
  return { xp: 0, builds, active: 0 };
}

function blank(): WorkshopSave {
  return { v: 1, airframe: 'freestyle5', frames: {}, fresh: [] };
}
