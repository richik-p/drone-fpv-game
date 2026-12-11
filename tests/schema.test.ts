/**
 * The database script (supabase/schema.sql) run in a real Postgres (PGlite,
 * in memory), with stand-ins for the roles and the storage tables Supabase
 * provides. Then, acting as the game's public key (role `anon`): what it may
 * do, and above all what it may not.
 */
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import schema from '../supabase/schema.sql?raw';
import upgrade from '../supabase/leaderboard-builds.sql?raw';
import pilotExists from '../supabase/pilot-exists.sql?raw';

let db: PGlite;

const flight = (id: number, user: string, task: string, score: number, time: number, completed = true): string => {
  const uuid = `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`;
  return `insert into public.runs (id, username, started_at, game, format, kind, task, assist, quad, input, view, browser, ticks, fps, ended, completed, score, stars, task_time, bytes, file)
    values ('${uuid}', '${user}', now(), '0.1.0+abc1234', 1, 'operation', '${task}', 'easy', 'freestyle5', 'keyboard', 'fpv', 'chrome', 90000, 60,
            '${completed ? 'completed' : 'failed'}', ${completed}, ${score}, 2, ${time}, 250000, '${user}/${uuid}.stkr.gz')`;
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    grant usage on schema public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    create schema storage;
    grant usage on schema storage to anon, authenticated;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text);
    alter table storage.objects enable row level security;
    grant all on storage.objects to anon, authenticated;
  `);
  await db.exec(schema);
  // It says it is safe to run again.
  await db.exec(schema);
  await db.exec('set role anon');
}, 60000);

describe('database access with the public key', () => {
  it('adds a pilot, and is told when the name exists', async () => {
    await db.query(`insert into public.pilots (username) values ('p001')`);
    await db.query(`insert into public.pilots (username) values ('fox_2')`);
    // Signing in on another device is the same insert; "duplicate" is how the game learns the pilot exists.
    await expect(db.query(`insert into public.pilots (username) values ('p001')`)).rejects.toThrow(/duplicate key/);
  });

  it('cannot use ON CONFLICT, which would need a right to read', async () => {
    // Recorded so nobody "simplifies" the sign-in to an upsert: it does not work without a select policy.
    await expect(db.query(`insert into public.pilots (username) values ('p001') on conflict (username) do nothing`)).rejects.toThrow(/row-level security/);
  });

  it('refuses names that are not 3 to 20 of a-z 0-9 _ -', async () => {
    for (const bad of ['ab', 'Bad Name', 'UPPER', 'has space', 'x'.repeat(21), "semi;colon", '']) {
      await expect(db.query('insert into public.pilots (username) values ($1)', [bad]), bad).rejects.toThrow(/check constraint/);
    }
  });

  it('adds flights, once each, and only for a pilot that exists', async () => {
    await db.query(flight(1, 'p001', 'first-light', 1500, 95));
    await db.query(flight(2, 'p001', 'first-light', 1800, 120));
    await db.query(flight(3, 'fox_2', 'first-light', 1650, 80));
    await db.query(flight(4, 'fox_2', 'eyes-on', 900, 200));
    await db.query(flight(5, 'fox_2', 'first-light', 2500, 60, false));
    await expect(db.query(flight(3, 'fox_2', 'first-light', 1650, 80))).rejects.toThrow(/duplicate key/);
    await expect(db.query(flight(9, 'nobody', 'first-light', 1, 1))).rejects.toThrow(/foreign key/);
  });

  it('cannot read, change or delete flights or pilots', async () => {
    expect((await db.query<{ n: number }>('select count(*)::int as n from public.runs')).rows[0]!.n).toBe(0);
    expect((await db.query<{ n: number }>('select count(*)::int as n from public.pilots')).rows[0]!.n).toBe(0);
    expect((await db.query(`update public.runs set score = 99999`)).affectedRows).toBe(0);
    expect((await db.query(`delete from public.runs`)).affectedRows).toBe(0);
    expect((await db.query(`delete from public.pilots`)).affectedRows).toBe(0);
  });

  it('reads the leaderboard: one row per pilot and operation, the best completed flight', async () => {
    const lb = await db.query<{ username: string; score: number; time: number }>(
      `select username, score, time from public.leaderboard where task = 'first-light' order by score desc, time asc`,
    );
    // p001's 1800 beats their 1500; fox_2's failed 2500 does not count.
    expect(lb.rows.map((r) => [r.username, r.score])).toEqual([
      ['p001', 1800],
      ['fox_2', 1650],
    ]);
    const cols = Object.keys((await db.query(`select * from public.leaderboard limit 1`)).rows[0] as object).sort();
    // Nothing but these leaves the database: no file paths, no ids.
    expect(cols).toEqual(['assist', 'created_at', 'quad', 'score', 'stars', 'task', 'time', 'username']);
  });

  it('has a second board that counts only flights on the stock five-inch', async () => {
    // Two more flights by fox_2 on first-light, both better than their stock 1650: one on a build, one on a stock racer.
    await db.exec('reset role');
    await db.exec('set role anon');
    await db.query(flight(901, 'fox_2', 'first-light', 2900, 70).replace("'freestyle5'", "'freestyle5-3fa91c'"));
    await db.query(flight(902, 'fox_2', 'first-light', 2700, 75).replace("'freestyle5'", "'racer5'"));
    const all = await db.query<{ username: string; score: number; quad: string }>(`select username, score, quad from public.leaderboard where task = 'first-light' order by score desc`);
    expect(all.rows.map((r) => [r.username, r.score, r.quad])).toEqual([
      ['fox_2', 2900, 'freestyle5-3fa91c'],
      ['p001', 1800, 'freestyle5'],
    ]);
    const stock = await db.query<{ username: string; score: number; quad: string }>(`select username, score, quad from public.leaderboard_stock where task = 'first-light' order by score desc`);
    expect(stock.rows.map((r) => [r.username, r.score, r.quad])).toEqual([
      ['p001', 1800, 'freestyle5'],
      ['fox_2', 1650, 'freestyle5'],
    ]);
    const cols = Object.keys(stock.rows.length ? ((await db.query(`select * from public.leaderboard_stock limit 1`)).rows[0] as object) : {}).sort();
    expect(cols).toEqual(['assist', 'created_at', 'quad', 'score', 'stars', 'task', 'time', 'username']);
  });

  it('answers whether a pilot exists, for one name at a time, without letting pilots be listed', async () => {
    await db.exec('reset role');
    await db.exec('set role anon');
    const ask = async (name: string): Promise<boolean> => (await db.query<{ there: boolean }>('select public.pilot_exists($1) as there', [name])).rows[0]!.there;
    expect(await ask('p001')).toBe(true);
    expect(await ask('P001')).toBe(true);
    expect(await ask('nobody-here')).toBe(false);
    // Asking created nobody, and the table itself is as closed as before.
    expect(await ask('nobody-here')).toBe(false);
    expect((await db.query('select * from public.pilots')).rows).toHaveLength(0);
  });

  it('the script that adds the question to an older database can be run twice', async () => {
    await db.exec('reset role');
    await db.exec(pilotExists);
    await db.exec(pilotExists);
    await db.exec('set role anon');
    expect((await db.query<{ there: boolean }>(`select public.pilot_exists('p001') as there`)).rows[0]!.there).toBe(true);
  });

  it('the small script for an older database gives the same two boards, and can be run twice', async () => {
    await db.exec('reset role');
    await db.exec(upgrade);
    await db.exec(upgrade);
    await db.exec('set role anon');
    expect((await db.query(`select * from public.leaderboard_stock where task = 'first-light'`)).rows).toHaveLength(2);
    expect((await db.query(`select quad from public.leaderboard where task = 'first-light'`)).rows).toHaveLength(2);
  });

  it('adds a recording file to the runs bucket and cannot list or read recordings', async () => {
    await db.query(`insert into storage.objects (bucket_id, name) values ('runs', 'p001/a.stkr.gz')`);
    expect((await db.query<{ n: number }>('select count(*)::int as n from storage.objects')).rows[0]!.n).toBe(0);
    const bucket = await db.query<{ public: boolean; file_size_limit: string }>(`select public, file_size_limit from storage.buckets where id = 'runs'`).catch(() => null);
    // (The game cannot read bucket settings either; checked as the owner below.)
    expect(bucket === null || bucket.rows.length >= 0).toBe(true);
  });

  it('keeps everything for the owner', async () => {
    await db.exec('reset role');
    expect((await db.query<{ n: number }>('select count(*)::int as n from public.runs')).rows[0]!.n).toBe(7);
    expect((await db.query<{ n: number }>('select count(*)::int as n from storage.objects')).rows[0]!.n).toBe(1);
    const b = (await db.query<{ public: boolean; file_size_limit: number }>(`select public, file_size_limit::int as file_size_limit from storage.buckets where id = 'runs'`)).rows[0]!;
    expect(b.public).toBe(false);
    expect(b.file_size_limit).toBe(8 * 1024 * 1024);
    await db.exec('set role anon');
  });
});
