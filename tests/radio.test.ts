/**
 * The radio: who speaks, when, and that it never gets in the way.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { buildMissions } from '../src/game/missions';
import { ACTS, briefLine, type MissionDef } from '../src/game/missionTypes';
import { CAST, LINES, lineSeconds, Radio, SPEAKERS, type Cue, type RadioWatch } from '../src/game/radio';
import { buildScenery } from '../src/sim/map';
import { World } from '../src/sim/world';

/** Run the radio for a while and return what came on the air, in order. */
function listen(r: Radio, seconds: number, dt = 0.05): string[] {
  const out: string[] = [];
  for (let t = 0; t < seconds; t += dt) {
    const now = r.step(dt);
    if (now?.began) out.push(now.text);
  }
  return out;
}

const CALM: RadioWatch = { exposure: 0, seen: false, signal: 1, timeLeft: 200, battery: 1, progress: 0, flying: true, bingo: 0 };

describe('a line on the radio', () => {
  it('stays up long enough to read and no longer', () => {
    expect(lineSeconds('Tidy.')).toBe(2.2);
    expect(lineSeconds('A post has seen you. Get behind something.')).toBeGreaterThan(3);
    expect(lineSeconds('word '.repeat(60))).toBe(6.5);
  });

  it('is said once, with a click, and then the air is clear', () => {
    const r = new Radio(undefined, 'op', 0);
    r.cue('spotted');
    const first = r.step(0.05)!;
    expect(first.began).toBe(true);
    expect(first.who).toBe('kestrel');
    expect(r.step(0.05)!.began).toBe(false);
    listen(r, 8);
    expect(r.silent).toBe(true);
    expect(r.log).toHaveLength(1);
  });

  it('comes out the same for the same flight, and not always the same on another attempt', () => {
    const say = (attempt: number): string[] => {
      const r = new Radio(undefined, 'first-light', attempt);
      const heard: string[] = [];
      for (const c of ['launch', 'checkpoint', 'spotted', 'clear', 'won'] as Cue[]) {
        r.cue(c);
        heard.push(...listen(r, 9));
      }
      return heard;
    };
    expect(say(0)).toEqual(say(0));
    expect(say(0)).toHaveLength(5);
    const others = [1, 2, 3, 4].map((a) => say(a).join('|'));
    expect(others.some((o) => o !== say(0).join('|'))).toBe(true);
  });
});

describe('who gets to speak', () => {
  it('lets what matters cut in, and nothing else', () => {
    const r = new Radio(undefined, 'op', 0);
    r.cue('checkpoint');
    expect(r.step(0.05)!.cue).toBe('checkpoint');
    listen(r, 0.8);
    // A sentry seeing the drone will not wait for praise to finish.
    r.cue('spotted');
    listen(r, 0.1);
    const heard = listen(r, 1.2);
    expect(heard).toHaveLength(1);
    expect(r.log[1]!.cue).toBe('spotted');
    expect(r.log[1]!.at - r.log[0]!.at).toBeLessThan(2);

    // Praise does not cut into praise: the second waits, and by then the moment has passed.
    const q = new Radio(undefined, 'op', 0);
    q.cue('marked');
    listen(q, 0.2);
    q.cue('delivered');
    listen(q, 1);
    expect(q.log).toHaveLength(1);
  });

  it('does not say the same thing twice in a row', () => {
    const r = new Radio(undefined, 'op', 0);
    r.cue('spotted');
    listen(r, 5);
    r.cue('spotted');
    listen(r, 5);
    expect(r.log).toHaveLength(1);
    // Later, it may be said again, in other words.
    listen(r, 8);
    r.cue('spotted');
    listen(r, 5);
    expect(r.log).toHaveLength(2);
    expect(r.log[1]!.text).not.toBe(r.log[0]!.text);
  });

  it('drops what has gone stale while it waited, but never the loss of a drone', () => {
    const r = new Radio(undefined, 'op', 0);
    r.cue('won');
    listen(r, 0.1);
    r.cue('checkpoint');
    r.cue('lostCrash');
    listen(r, 12);
    expect(r.log.map((l) => l.cue)).toEqual(['won', 'lostCrash']);
  });

  it('still announces the fresh drone after a queue of bad news', () => {
    const r = new Radio(undefined, 'op', 0);
    r.cue('exposed');
    listen(r, 0.2);
    r.cue('lostShot');
    listen(r, 1.8);
    // Put on the pad while two lines are still to be heard: it waits its turn and is not forgotten.
    r.cue('fresh');
    listen(r, 14);
    expect(r.log.map((l) => l.cue)).toEqual(['exposed', 'lostShot', 'fresh']);
  });

  it('gives the end of the operation the last word', () => {
    const r = new Radio(undefined, 'op', 0);
    r.cue('checkpoint');
    listen(r, 0.1);
    r.cue('marked');
    r.cue('won');
    listen(r, 10);
    expect(r.log.map((l) => l.cue)).toEqual(['checkpoint', 'won']);
  });

  it('keeps to what matters when asked to be quiet', () => {
    const r = new Radio(undefined, 'op', 0);
    r.quiet = true;
    r.cue('checkpoint');
    r.cue('idle');
    r.cue('battery');
    listen(r, 6);
    expect(r.log.map((l) => l.cue)).toEqual(['battery']);
  });

  it('uses the operation\'s own lines where it has them', () => {
    const r = new Radio({ stages: [{ who: 'ops', text: 'Stage nought.' }, { who: 'kestrel', text: 'Stage one.' }], won: [{ who: 'rook', text: 'Ours.' }] }, 'op', 0);
    r.cue('launch', 0);
    expect(listen(r, 4)).toEqual(['Stage nought.']);
    r.cue('stage', 1);
    expect(listen(r, 4)).toEqual(['Stage one.']);
    // A stage it has no line for gets a general one.
    r.cue('stage', 2);
    const general = listen(r, 4);
    expect(LINES.stage.map((l) => l.text)).toContain(general[0]);
    r.cue('won');
    expect(listen(r, 4)).toEqual(['Ours.']);
  });
});

describe('what the radio notices by itself', () => {
  const run = (r: Radio, seconds: number, s: Partial<RadioWatch>): void => {
    for (let t = 0; t < seconds; t += 0.05) {
      r.watch(0.05, { ...CALM, ...s });
      r.step(0.05);
    }
  };

  it('calls each sighting by a sentry, not only the first', () => {
    const r = new Radio(undefined, 'op', 0);
    run(r, 1, { exposure: 0.05, seen: true });
    expect(r.log).toHaveLength(0);
    run(r, 4, { exposure: 0.2, seen: true });
    expect(r.log.map((l) => l.cue)).toEqual(['spotted']);
    // Behind cover until the bar has emptied, then seen again a while later.
    run(r, 14, { exposure: 0, seen: false });
    run(r, 4, { exposure: 0.2, seen: true });
    expect(r.log.filter((l) => l.cue === 'spotted')).toHaveLength(2);
  });

  it('says so when a sentry keeps seeing the drone, once, until it has been clear', () => {
    const r = new Radio(undefined, 'op', 0);
    run(r, 3, { exposure: 0.7, seen: true });
    run(r, 6, { exposure: 0.9, seen: true });
    expect(r.log.filter((l) => l.cue === 'exposed')).toHaveLength(1);
    // Out of sight: "they have lost you".
    run(r, 8, { exposure: 0.2, seen: false });
    expect(r.log.some((l) => l.cue === 'clear')).toBe(true);
    run(r, 12, { exposure: 0.8, seen: true });
    expect(r.log.filter((l) => l.cue === 'exposed')).toHaveLength(2);
  });

  it('calls the weak picture, thirty seconds and the battery once each', () => {
    const r = new Radio(undefined, 'op', 0);
    run(r, 5, { signal: 0.3 });
    run(r, 5, { signal: 0.3, timeLeft: 25 });
    run(r, 8, { battery: 0.2, timeLeft: 20 });
    const cues = r.log.map((l) => l.cue);
    expect(cues.filter((c) => c === 'weak')).toHaveLength(1);
    expect(cues.filter((c) => c === 'clock')).toHaveLength(1);
    expect(cues.filter((c) => c === 'battery')).toHaveLength(1);
    // A fresh drone has a fresh battery to run down.
    r.cue('fresh');
    run(r, 6, { battery: 0.9 });
    run(r, 6, { battery: 0.2 });
    expect(r.log.filter((l) => l.cue === 'battery')).toHaveLength(2);
  });

  it('calls the turn-back point the pilot set, and does not then nag about the battery', () => {
    const r = new Radio(undefined, 'op', 0);
    run(r, 5, { battery: 0.5, bingo: 0.4 });
    expect(r.log).toHaveLength(0);
    run(r, 6, { battery: 0.39, bingo: 0.4 });
    expect(r.log.map((l) => l.cue)).toEqual(['bingo']);
    const low = new Radio(undefined, 'op', 0);
    run(low, 6, { battery: 0.24, bingo: 0.25 });
    expect(low.log.map((l) => l.cue)).toEqual(['bingo']);
  });

  it('gives a hint when nothing has been done for a while, and not while the pilot is busy being seen', () => {
    const r = new Radio(undefined, 'op', 0);
    run(r, 20, {});
    expect(r.log).toHaveLength(0);
    run(r, 8, {});
    expect(r.log.map((l) => l.cue)).toEqual(['idle']);
    // Progress resets the wait.
    run(r, 20, { progress: 1 });
    expect(r.log).toHaveLength(1);
    const seen = new Radio(undefined, 'op', 0);
    run(seen, 60, { seen: true, exposure: 0.2 });
    expect(seen.log.some((l) => l.cue === 'idle')).toBe(false);
    // Nor on the ground waiting for a drone.
    const down = new Radio(undefined, 'op', 0);
    run(down, 60, { flying: false });
    expect(down.log).toHaveLength(0);
  });
});

describe('the lines themselves', () => {
  let missions: MissionDef[];
  beforeAll(() => {
    const world = new World();
    missions = buildMissions(buildScenery(world));
  });

  const everyLine = (): { where: string; who: string; text: string }[] => {
    const out: { where: string; who: string; text: string }[] = [];
    for (const [cue, pool] of Object.entries(LINES)) for (const l of pool) out.push({ where: `general ${cue}`, ...l });
    for (const m of missions) {
      for (const [cue, pool] of Object.entries(m.radio ?? {})) {
        if (cue === 'stages') continue;
        for (const l of pool as { who: string; text: string }[]) out.push({ where: `${m.id} ${cue}`, ...l });
      }
      for (const l of m.radio?.stages ?? []) if (l) out.push({ where: `${m.id} stage`, ...l });
      for (const b of m.briefing) out.push({ where: `${m.id} briefing`, ...briefLine(b) });
    }
    return out;
  };

  it('have a general wording for every cue, from people in the cast', () => {
    for (const [cue, pool] of Object.entries(LINES)) expect(pool.length, cue).toBeGreaterThan(0);
    for (const l of everyLine()) expect(SPEAKERS, l.where).toContain(l.who);
    expect(Object.keys(CAST)).toEqual(SPEAKERS);
  });

  it('fit on the strip: a radio line is one short sentence or two', () => {
    for (const l of everyLine()) {
      if (l.where.endsWith('briefing')) continue;
      expect(l.text.length, `${l.where}: ${l.text}`).toBeLessThanOrEqual(92);
      expect(l.text.trim()).toBe(l.text);
      expect(/[.?!]$/.test(l.text), l.text).toBe(true);
    }
  });

  it('keep to the fiction: nobody is named, shown or hurt, and nothing is said of real weapons', () => {
    for (const l of everyLine()) {
      expect(l.text, l.where).not.toMatch(/\b(kill|killed|dead|enemy|enemies|soldier|troops|casualt|munition|warhead|bomb|missile|shell)\b/i);
    }
  });

  it('give every operation an act, a line for its first stage, and no line for a stage it does not have', () => {
    for (const m of missions) {
      expect(m.act, m.id).toBeGreaterThanOrEqual(1);
      expect(m.act, m.id).toBeLessThanOrEqual(ACTS.length);
      expect(m.radio?.stages?.[0], m.id).toBeTruthy();
      expect((m.radio?.stages ?? []).length, m.id).toBeLessThanOrEqual(m.stages.length);
      expect(m.radio?.won?.length, m.id).toBeGreaterThan(0);
    }
    // The acts run in order through the campaign.
    const acts = missions.map((m) => m.act!);
    expect([...acts].sort((a, b) => a - b)).toEqual(acts);
  });

  it('have someone other than Ops speak in most briefings, and point at the map', () => {
    let others = 0;
    let pointing = 0;
    for (const m of missions) {
      const lines = m.briefing.map(briefLine);
      if (lines.some((l) => l.who !== 'ops')) others++;
      pointing += lines.filter((l) => l.show).length;
      // A line that points at sentries or jammers is in an operation that has some.
      for (const l of lines) {
        if (l.show === 'sentries') expect(m.lookouts.length, m.id).toBeGreaterThan(0);
        if (l.show === 'jammers') expect(m.jammers.length, m.id).toBeGreaterThan(0);
        if (l.show === 'targets') expect(m.targets.length, m.id).toBeGreaterThan(0);
      }
    }
    expect(others).toBeGreaterThanOrEqual(9);
    expect(pointing).toBeGreaterThanOrEqual(20);
  });
});
