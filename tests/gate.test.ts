/**
 * The rules for a pilot name at the start of the game: a new pilot takes a
 * name nobody has, a returning pilot gives the name they have.
 */
import { describe, expect, it } from 'vitest';
import { enterAs, type PilotBook } from '../src/telemetry/gate';

/** A flight database with these pilots in it. `asks` is false for one set up before it could be asked whether a name exists. */
function book(pilots: string[], asks = true): PilotBook & { pilots: string[]; calls: string[] } {
  const calls: string[] = [];
  return {
    pilots,
    calls,
    async registerPilot(name) {
      calls.push(`add ${name}`);
      if (pilots.includes(name)) return 'exists';
      pilots.push(name);
      return 'new';
    },
    async pilotExists(name) {
      calls.push(`ask ${name}`);
      return asks ? pilots.includes(name) : null;
    },
  };
}

const down: PilotBook = {
  registerPilot: async () => {
    throw new Error('offline');
  },
  pilotExists: async () => {
    throw new Error('offline');
  },
};

describe('a new pilot', () => {
  it('takes a name nobody has', async () => {
    const b = book(['fox_2']);
    const r = await enterAs(b, 'create', 'Kestrel');
    expect(r).toMatchObject({ ok: true, name: 'kestrel' });
    expect(b.pilots).toEqual(['fox_2', 'kestrel']);
  });

  it('is refused a name that is taken, and told both ways on', async () => {
    const b = book(['fox_2']);
    const r = await enterAs(b, 'create', 'fox_2');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.suggest).toBe('login');
    expect(r.text).toMatch(/taken/);
    expect(r.text).toMatch(/I already have a name/);
    expect(r.text).toMatch(/different/);
    expect(r.unreachable).toBeUndefined();
    // Nothing was added, and the pilot is not let in under someone else's name.
    expect(b.pilots).toEqual(['fox_2']);
  });

  it('is refused a name that cannot be one, without the database being asked', async () => {
    const b = book([]);
    for (const bad of ['', 'ab', 'has space', 'way-too-long-for-a-pilot-name', 'émile']) {
      const r = await enterAs(b, 'create', bad);
      expect(r.ok, bad).toBe(false);
    }
    expect(b.calls).toEqual([]);
  });
});

describe('a returning pilot', () => {
  it('comes in under the name they have, however they capitalise it', async () => {
    const b = book(['fox_2']);
    expect(await enterAs(b, 'login', 'FOX_2')).toMatchObject({ ok: true, name: 'fox_2' });
    // Asked, not added.
    expect(b.calls).toEqual(['ask fox_2']);
  });

  it('is told when no pilot has that name, and no pilot is created by the asking', async () => {
    const b = book(['fox_2']);
    const r = await enterAs(b, 'login', 'fox_3');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.suggest).toBe('create');
    expect(r.text).toMatch(/no pilot called fox_3/);
    expect(b.pilots).toEqual(['fox_2']);
  });

  it('on a database that cannot be asked, is let in if the name is there', async () => {
    const b = book(['fox_2'], false);
    expect(await enterAs(b, 'login', 'fox_2')).toMatchObject({ ok: true, name: 'fox_2' });
  });

  it('on a database that cannot be asked, is told plainly when the name was not there and now is', async () => {
    const b = book(['fox_2'], false);
    const r = await enterAs(b, 'login', 'fox_3');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.text).toMatch(/no pilot called fox_3 until now/);
    expect(r.text).toMatch(/mistyped/);
  });
});

describe('when the database cannot be reached', () => {
  it('nobody is let in under a name, and the game is told it may be flown unrecorded', async () => {
    for (const mode of ['create', 'login'] as const) {
      const r = await enterAs(down, mode, 'kestrel');
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.unreachable).toBe(true);
      expect(r.text).toMatch(/could not be reached/);
    }
  });
});
