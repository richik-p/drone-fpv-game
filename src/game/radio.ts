/**
 * The radio: four people who talk to the pilot during an operation.
 *
 * Nobody is shown. They are voices: one who gives the tasks, one who looks
 * after the aircraft, one who watches from the hill, and another pilot. What
 * sets a line off is something the mission logic already knows (a stage
 * beginning, a sentry seeing the drone, the picture going, a drone lost), so
 * the radio adds nothing to the rules: it says what is happening.
 *
 * Pure logic, and deterministic: which of several wordings is used comes from
 * a seed, not from chance. The radio runs on the frame clock and changes
 * nothing in the flight, so a recording flies again the same with or without it.
 */

export type Speaker = 'ops' | 'bench' | 'kestrel' | 'rook';

export const CAST: Record<Speaker, { name: string; role: string; hue: number }> = {
  ops: { name: 'Ops', role: 'Gives the tasks', hue: 28 },
  bench: { name: 'Bench', role: 'Looks after the aircraft', hue: 160 },
  kestrel: { name: 'Kestrel', role: 'Watches from the hill', hue: 200 },
  rook: { name: 'Rook', role: 'The other pilot', hue: 275 },
};

export const SPEAKERS: Speaker[] = ['ops', 'bench', 'kestrel', 'rook'];

export type Cue =
  /** Motors started for the first time. */
  | 'launch'
  /** A stage begins (other than the first). */
  | 'stage'
  | 'checkpoint'
  | 'marked'
  | 'delivered'
  /** A sentry post has just seen the drone. */
  | 'spotted'
  /** It has kept seeing it: the bar is past sixty per cent. */
  | 'exposed'
  /** Out of its sight again. */
  | 'clear'
  /** The picture is below half: a jammer, or distance. */
  | 'weak'
  /** The drone is flying itself out on its GPS, and has handed back. */
  | 'rescue'
  | 'rescueOff'
  | 'lostCrash'
  | 'lostJammed'
  | 'lostShot'
  | 'lostBattery'
  /** A fresh drone is on the pad. */
  | 'fresh'
  /** And it is the last one. */
  | 'lastDrone'
  /** Thirty seconds left. */
  | 'clock'
  /** A quarter of the battery left. */
  | 'battery'
  /** The battery has reached the turn-back point the pilot set in the plan. */
  | 'bingo'
  /** Nothing done for a while: a hint. */
  | 'idle'
  | 'won'
  | 'failed';

export interface RadioLine {
  who: Speaker;
  text: string;
}

/**
 * An operation's own lines. A cue it gives lines for uses them in place of
 * the general ones; `stages[i]` is said when stage i begins (stage 0 at launch).
 */
export type RadioScript = Partial<Record<Cue, RadioLine[]>> & { stages?: (RadioLine | null)[] };

const L = (who: Speaker, ...texts: string[]): RadioLine[] => texts.map((text) => ({ who, text }));

/** What is said when an operation has nothing of its own for a cue. */
export const LINES: Record<Cue, RadioLine[]> = {
  launch: [...L('ops', 'You are clear to lift.', 'Away you go.', 'Airborne when you like.'), ...L('bench', 'She is all yours. Bring her back.')],
  stage: L('ops', 'Good. Next part.', 'That is done. On to the next.', 'Right. Next.'),
  checkpoint: [...L('rook', 'Tidy.', 'Nice line.', 'Through. Keep it moving.'), ...L('kestrel', 'I have you. Looking good.')],
  marked: [...L('ops', 'Marked. We have it.', 'Got it on the map.', 'That one is recorded.'), ...L('rook', 'Good eyes.')],
  delivered: [...L('ops', 'They have it. Thank you.', 'Delivered. Off you go.'), ...L('bench', 'Load is off. She will feel lighter.')],
  spotted: L('kestrel', 'A post has seen you. Get behind something.', 'They have eyes on you. Break their line.', 'You are seen. Put a building between you.'),
  exposed: L('kestrel', 'Still on you. Move now.', 'It is tracking. You have seconds.', 'Out of there. Now.'),
  clear: [...L('kestrel', 'They have lost you.', 'You are clear of it.'), ...L('rook', 'Close one.')],
  weak: [...L('kestrel', 'You are near their jammer. Do not hang about.', 'Picture is going. Come away from it.'), ...L('bench', 'Your link is thin there. Back off or lose it.')],
  rescue: L('bench', 'Picture is gone. The GPS has her: hands off, she is coming out.', 'She is flying herself back. Let her.'),
  rescueOff: L('bench', 'You have the picture again. She is yours.', 'Back with you. Carry on.'),
  lostCrash: [...L('bench', 'That one is down. I will ready another.', 'She is finished. Next one is going on the pad.'), ...L('rook', 'Happens to all of us.')],
  lostJammed: L('bench', 'Link is gone and she with it. Stay out of the middle of that thing.', 'Lost her to the jammer. Next one is coming.'),
  lostShot: L('kestrel', 'They got that one. It saw you for too long.', 'Shot down. Use the cover next time.'),
  lostBattery: L('bench', 'Flat. She came down empty. Watch the volts.', 'Out of battery. Leave more to get home on.'),
  fresh: L('bench', 'Fresh one on the pad.', 'Next drone is ready.', 'On the pad and ready.'),
  lastDrone: L('bench', 'That is the last one I have. Look after her.', 'Last drone. No more after this.'),
  clock: L('ops', 'Thirty seconds.', 'Half a minute left.'),
  battery: L('bench', 'A quarter of the battery left.', 'Battery is getting low. Think about home.'),
  bingo: L('bench', 'That is your turn-back point. Head for home.', 'Battery is where you said to turn back.'),
  idle: [...L('ops', 'The marker on your screen is where to go.', 'Follow the arrow at the edge of the picture.'), ...L('rook', 'Lost? Climb a little and look for the marker.')],
  won: [...L('ops', 'That is the job done. Well flown.', 'Done. Good work.'), ...L('rook', 'Not bad at all.')],
  failed: L('ops', 'That is it. We will go again.', 'Called off. Take a breath and try it again.'),
};

/** How much a cue matters. A line is only cut short by one that matters more. */
const WEIGHT: Record<Cue, number> = {
  launch: 2,
  stage: 2,
  checkpoint: 1,
  marked: 1,
  delivered: 1,
  spotted: 3,
  exposed: 3,
  clear: 1,
  weak: 2,
  rescue: 3,
  rescueOff: 2,
  lostCrash: 3,
  lostJammed: 3,
  lostShot: 3,
  lostBattery: 3,
  fresh: 2,
  lastDrone: 2,
  clock: 2,
  battery: 2,
  bingo: 2,
  idle: 1,
  won: 4,
  failed: 4,
};

/** A cue is not said again within this long of the last time (s). Left out: 8. */
const REST: Partial<Record<Cue, number>> = { checkpoint: 20, marked: 6, delivered: 4, spotted: 12, exposed: 9, clear: 25, weak: 18, idle: 45, stage: 2, fresh: 2, launch: 1e9, clock: 1e9 };

/** Longest a waiting line stays worth saying (s). After that the moment has passed. */
const STALE = 4;
/** Lines that are still true, and still wanted, a good while after their moment. */
const KEEPS: Partial<Record<Cue, number>> = { fresh: 15, lastDrone: 25, stage: 9, launch: 9, rescueOff: 7, clock: 8, battery: 10, bingo: 10 };
/** Silence between two lines (s). */
const GAP = 0.45;

export interface RadioNow extends RadioLine {
  cue: Cue;
  /** Seconds it has been on the air, and how long it stays. */
  age: number;
  seconds: number;
  /** True on the one step in which it began: the moment for the click, and for noting it in the recording. */
  began: boolean;
  /** How many lines have been said before this one. */
  index: number;
}

/** What the radio needs to know of the flight to speak up by itself. */
export interface RadioWatch {
  /** 0..1: how close the sentries are to shooting the drone down, and whether one sees it now. */
  exposure: number;
  seen: boolean;
  /** 1 = clean picture. */
  signal: number;
  timeLeft: number;
  /** 0..1 of the battery left. */
  battery: number;
  /** Counts up whenever something is done (a marker, a mark, a delivery, a stage). */
  progress: number;
  /** In the air under the pilot's own control. */
  flying: boolean;
  /** Battery fraction at which to call the turn back; 0 for none. */
  bingo: number;
}

/** How long a line stays up: long enough to read, never long enough to be in the way. */
export function lineSeconds(text: string): number {
  const words = text.trim().split(/\s+/).length;
  return Math.max(2.2, Math.min(6.5, 1.5 + words * 0.34));
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export class Radio {
  /** Everything said so far, oldest first. */
  readonly log: { at: number; cue: Cue; who: Speaker; text: string }[] = [];
  /** Turn the chatter down: only what matters (weight 2 and up) is said. */
  quiet = false;

  private readonly script: RadioScript;
  private readonly seed: number;
  private readonly used = new Map<Cue, number>();
  private readonly lastAt = new Map<Cue, number>();
  private waiting: { cue: Cue; line: RadioLine; at: number }[] = [];
  private now: RadioNow | null = null;
  private clock = 0;
  private silentUntil = 0;
  // What `watch` remembers.
  private called = false;
  private wasExposed = false;
  private wasSeen = 0;
  private wasWeak = false;
  private saidClock = false;
  private saidBattery = false;
  private saidBingo = false;
  private lastProgress = -1;
  private sinceProgress = 0;
  private idleAfter = 25;

  /** `key` and `attempt` pick the wordings: the same flight of the same operation hears the same lines. */
  constructor(script: RadioScript | undefined, key: string, attempt = 0) {
    this.script = script ?? {};
    this.seed = hash(key) + attempt * 7;
  }

  private pick(cue: Cue): RadioLine | null {
    const pool = this.script[cue] ?? LINES[cue];
    if (!pool || pool.length === 0) return null;
    const n = this.used.get(cue) ?? 0;
    this.used.set(cue, n + 1);
    return pool[(this.seed + hash(cue) + n) % pool.length]!;
  }

  /** Something happened. `stage` is the index of the stage that has begun, for 'stage' and 'launch'. */
  cue(cue: Cue, stage?: number): void {
    if (this.quiet && WEIGHT[cue] < 2) return;
    const last = this.lastAt.get(cue);
    if (last !== undefined && this.clock - last < (REST[cue] ?? 8)) return;
    let line: RadioLine | null = null;
    if ((cue === 'stage' || cue === 'launch') && stage !== undefined) line = this.script.stages?.[stage] ?? null;
    line ??= this.pick(cue);
    if (!line) return;
    this.lastAt.set(cue, this.clock);
    // A fresh drone makes the once-per-drone calls due again.
    if (cue === 'fresh' || cue === 'lastDrone') {
      this.saidBattery = false;
      this.saidBingo = false;
      this.sinceProgress = 0;
    }
    const w = WEIGHT[cue];
    // The end of the operation is the last word: nothing waits behind it.
    if (w >= 4) this.waiting = [];
    // What matters more goes to the front; of two that matter alike, the earlier is said first.
    let i = this.waiting.length;
    while (i > 0 && WEIGHT[this.waiting[i - 1]!.cue] < w) i--;
    this.waiting.splice(i, 0, { cue, line, at: this.clock });
    if (this.waiting.length > 3) this.waiting.length = 3;
  }

  /** Speak up about what the flight's own numbers show. Call once a frame while flying. */
  watch(dt: number, s: RadioWatch): void {
    // A post has the drone in view and its bar has begun to fill: said once for each time it happens.
    if (s.seen && s.exposure >= 0.12 && !this.called) {
      this.called = true;
      this.cue('spotted');
    } else if (!s.seen && s.exposure < 0.05) this.called = false;

    if (s.exposure > 0.6 && !this.wasExposed) {
      this.wasExposed = true;
      this.cue('exposed');
    } else if (s.exposure < 0.3) this.wasExposed = false;

    if (s.seen) this.wasSeen = Math.min(3, this.wasSeen + dt);
    else if (this.wasSeen > 0) {
      // Seen for a good second and now not: worth saying, once it has stayed that way a moment.
      this.wasSeen -= dt * 2;
      if (this.wasSeen <= 0) {
        this.wasSeen = 0;
        if (s.flying && s.exposure > 0.12) this.cue('clear');
      }
    }

    if (s.signal < 0.5 && !this.wasWeak) {
      this.wasWeak = true;
      if (s.flying) this.cue('weak');
    } else if (s.signal > 0.8) this.wasWeak = false;

    if (s.timeLeft < 30 && s.timeLeft > 0 && !this.saidClock) {
      this.saidClock = true;
      this.cue('clock');
    }
    if (s.flying && s.bingo > 0 && s.battery <= s.bingo && !this.saidBingo) {
      this.saidBingo = true;
      // (If the turn-back point is at or below a quarter, this is the low-battery call too.)
      if (s.bingo <= 0.27) this.saidBattery = true;
      this.cue('bingo');
    }
    if (s.flying && s.battery < 0.25 && !this.saidBattery) {
      this.saidBattery = true;
      this.cue('battery');
    }

    if (s.progress !== this.lastProgress) {
      this.lastProgress = s.progress;
      this.sinceProgress = 0;
      this.idleAfter = 25;
    } else if (s.flying && !s.seen) {
      this.sinceProgress += dt;
      if (this.sinceProgress > this.idleAfter) {
        this.sinceProgress = 0;
        this.idleAfter = 45;
        this.cue('idle');
      }
    }
  }

  /** Advance the clock. Returns what is on the air, or null for silence. */
  step(dt: number): RadioNow | null {
    this.clock += dt;
    let cur = this.now;
    if (cur) {
      cur.age += dt;
      cur.began = false;
      const next = this.waiting[0];
      // Finished, or something that matters more is waiting.
      if (cur.age >= cur.seconds || (next && WEIGHT[next.cue] > WEIGHT[cur.cue] && cur.age > 0.6)) {
        this.now = cur = null;
        this.silentUntil = this.clock + GAP;
      }
    }
    if (!cur && this.clock >= this.silentUntil) {
      // Drop what has gone stale while it waited, except what must be heard whenever it comes.
      while (this.waiting.length > 0 && this.clock - this.waiting[0]!.at > (KEEPS[this.waiting[0]!.cue] ?? STALE) && WEIGHT[this.waiting[0]!.cue] < 3) this.waiting.shift();
      const next = this.waiting.shift();
      if (next) {
        this.now = cur = { ...next.line, cue: next.cue, age: 0, seconds: lineSeconds(next.line.text), began: true, index: this.log.length };
        this.log.push({ at: this.clock, cue: next.cue, who: next.line.who, text: next.line.text });
      }
    }
    return cur;
  }

  /** Nothing on the air and nothing waiting. */
  get silent(): boolean {
    return this.now === null && this.waiting.length === 0;
  }
}
