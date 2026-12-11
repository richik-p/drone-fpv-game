/** Sending flights to the database: the order of requests, what counts as done, what is retried, what is dropped. */
import { describe, expect, it } from 'vitest';
import type { Backend } from '../src/telemetry/config';
import { RunRecorder } from '../src/telemetry/recorder';
import { decodeRun, type Run } from '../src/telemetry/run';
import { browserFamily, MemoryQueue, NoSuchBoard, pilotName, runRow, Uploader, type Compress } from '../src/telemetry/upload';
import { DEFAULT_RATES } from '../src/sim/rates';
import { World } from '../src/sim/world';
import { makeQuad, sticks } from './helpers';

const BACKEND: Backend = { url: 'https://db.example', key: 'pk_test', bucket: 'runs' };
const plain: Compress = async (bytes) => ({ bytes, gzip: false });

/** A short real recording: a quad armed on the pad and flown for a moment. */
function recording(id: string, completed = true): Run {
  const world = new World({ flat: 0 });
  const q = makeQuad({ mode: 'angle', rates: DEFAULT_RATES });
  const rec = new RunRecorder({
    game: '0.1.0+test',
    id,
    startedAt: '2026-12-07T10:00:00.000Z',
    kind: 'operation',
    task: 'first-light',
    assist: 'easy',
    quad: 'freestyle5',
    controller: { mode: 'angle' },
    cameraTilt: 20,
    wind: { speed: 0, heading: 0, gust: 0 },
    batteryDrain: true,
    input: 'keyboard',
    view: 'fpv',
  });
  q.reset(0, 0.06, 0);
  rec.spawn(q, 0);
  q.arm(sticks(0));
  const s = sticks(0.4);
  rec.frame(s, 60);
  for (let i = 0; i < 400; i++) {
    rec.beforeTick(q);
    q.step(0.001, s, world);
    rec.afterTick(q);
  }
  rec.note('crash', 'ground');
  rec.finish({ completed, score: 1234.4, stars: 2, medal: null, time: 61.5, reason: completed ? null : 'Out of drones' });
  return rec.snapshot();
}

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A stand-in for the database: answers by a script, and remembers what it was asked. */
function server(answer: (c: Call, n: number) => Response | Error = () => new Response(null, { status: 201 })) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const call: Call = { method: init?.method ?? 'GET', url, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body };
    calls.push(call);
    const a = answer(call, calls.length);
    if (a instanceof Error) throw a;
    return a;
  };
  return { calls, fetchImpl };
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const paths = (calls: Call[]): string[] => calls.map((c) => `${c.method} ${c.url.replace(BACKEND.url, '')}`);

describe('pilot names', () => {
  it('are lower case, 3 to 20 of a-z 0-9 _ -', () => {
    expect(pilotName('  Fox_2 ')).toBe('fox_2');
    expect(pilotName('P001')).toBe('p001');
    expect(pilotName('ab')).toBeNull();
    expect(pilotName('has space')).toBeNull();
    expect(pilotName('x'.repeat(21))).toBeNull();
    expect(pilotName('émile')).toBeNull();
    expect(pilotName('')).toBeNull();
  });

  it('names the browser family and nothing more', () => {
    expect(browserFamily('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36')).toBe('chrome');
    expect(browserFamily('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0')).toBe('edge');
    expect(browserFamily('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')).toBe('safari');
    expect(browserFamily('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('firefox');
    expect(browserFamily('curl/8')).toBe('other');
  });
});

describe('the row for a flight', () => {
  it('carries what was flown and how it ended', () => {
    const run = recording('11111111-1111-4111-8111-111111111111');
    const row = runRow(run, 'p001', 'completed', 4321, 'stkr.gz', 'chrome');
    expect(row).toMatchObject({
      id: '11111111-1111-4111-8111-111111111111',
      username: 'p001',
      started_at: '2026-12-07T10:00:00.000Z',
      game: '0.1.0+test',
      format: 1,
      kind: 'operation',
      task: 'first-light',
      assist: 'easy',
      quad: 'freestyle5',
      input: 'keyboard',
      view: 'fpv',
      browser: 'chrome',
      ticks: 400,
      inexact: false,
      ended: 'completed',
      completed: true,
      score: 1234,
      stars: 2,
      medal: null,
      task_time: 61.5,
      reason: null,
      crashes: 1,
      bytes: 4321,
      file: 'p001/11111111-1111-4111-8111-111111111111.stkr.gz',
    });
  });

  it('keeps text within what the database allows', () => {
    const run = recording('22222222-2222-4222-8222-222222222222', false);
    run.header.result!.reason = 'x'.repeat(500);
    expect(runRow(run, 'p001', 'failed', 10, 'stkr', 'chrome').reason).toHaveLength(160);
  });
});

describe('sending a flight', () => {
  it('sends the pilot, then the recording, then the row, with the public key on each', async () => {
    const s = server();
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    const run = recording('33333333-3333-4333-8333-333333333333');
    await up.add(run, 'p001', 'completed');
    await up.flush();
    expect(paths(s.calls)).toEqual(['POST /rest/v1/pilots', 'POST /storage/v1/object/runs/p001/33333333-3333-4333-8333-333333333333.stkr', 'POST /rest/v1/runs']);
    for (const c of s.calls) {
      expect(c.headers.apikey).toBe('pk_test');
      expect(c.headers.Authorization).toBe('Bearer pk_test');
    }
    expect(JSON.parse(s.calls[0]!.body as string)).toEqual({ username: 'p001' });
    // Never an upsert, and never asking for rows back: the key has no right to read.
    expect(s.calls[0]!.headers.Prefer).toBe('return=minimal');
    expect(s.calls[2]!.headers.Prefer).toBe('return=minimal');
    expect(s.calls[1]!.headers['x-upsert']).toBe('false');
    // The file is the recording itself.
    const sent = decodeRun(s.calls[1]!.body as Uint8Array);
    expect(sent.header.id).toBe(run.header.id);
    expect(sent.state.count).toBe(run.state.count);
    const row = JSON.parse(s.calls[2]!.body as string) as { id: string; bytes: number; file: string };
    expect(row.id).toBe(run.header.id);
    expect(row.bytes).toBe((s.calls[1]!.body as Uint8Array).byteLength);
    expect(up.status).toMatchObject({ waiting: 0, sent: 1, refused: 0, busy: false, problem: null });
  });

  it('registers a pilot once per page, however many flights follow', async () => {
    const s = server();
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    await up.add(recording('44444444-4444-4444-8444-444444444441'), 'p001', 'completed');
    await up.flush();
    await up.add(recording('44444444-4444-4444-8444-444444444442'), 'p001', 'failed');
    await up.flush();
    expect(paths(s.calls).filter((p) => p.endsWith('/pilots'))).toHaveLength(1);
    expect(up.status.sent).toBe(2);
  });

  it('takes "already there" as done at every step', async () => {
    // The pilot exists, the file was uploaded by an earlier try, and so was the row.
    const s = server((c) => {
      if (c.url.endsWith('/pilots')) return json(409, { code: '23505', message: 'duplicate key value violates unique constraint "pilots_pkey"' });
      if (c.url.includes('/storage/')) return json(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
      return json(409, { code: '23505', message: 'duplicate key value violates unique constraint "runs_pkey"' });
    });
    const q = new MemoryQueue();
    const up = new Uploader(BACKEND, q, s.fetchImpl, plain, 'chrome');
    await up.add(recording('55555555-5555-4555-8555-555555555555'), 'p001', 'completed');
    await up.flush();
    expect(s.calls).toHaveLength(3);
    expect(await q.all()).toHaveLength(0);
    expect(up.status).toMatchObject({ waiting: 0, sent: 1, refused: 0, problem: null });
  });

  it('keeps a flight when there is no connection, and sends it later', async () => {
    let online = false;
    const s = server(() => (online ? new Response(null, { status: 201 }) : new TypeError('Failed to fetch')));
    const q = new MemoryQueue();
    const up = new Uploader(BACKEND, q, s.fetchImpl, plain, 'chrome');
    await up.add(recording('66666666-6666-4666-8666-666666666661'), 'p001', 'completed');
    await up.flush();
    await up.add(recording('66666666-6666-4666-8666-666666666662'), 'p001', 'abandoned');
    await up.flush();
    expect(up.status.waiting).toBe(2);
    expect(up.status.sent).toBe(0);
    expect(up.status.problem).toMatch(/kept here and sent later/);
    expect((await q.all()).map((i) => i.tries).sort()).toEqual([0, 2]);
    online = true;
    await up.flush();
    expect(up.status).toMatchObject({ waiting: 0, sent: 2, problem: null });
    expect(await q.all()).toHaveLength(0);
  });

  it('tries again later when the service is down (a 5xx)', async () => {
    let up5 = true;
    const s = server(() => (up5 ? json(503, { message: 'unavailable' }) : new Response(null, { status: 201 })));
    const q = new MemoryQueue();
    const up = new Uploader(BACKEND, q, s.fetchImpl, plain, 'chrome');
    await up.add(recording('77777777-7777-4777-8777-777777777777'), 'p001', 'completed');
    await up.flush();
    expect(await q.all()).toHaveLength(1);
    up5 = false;
    await up.flush();
    expect(await q.all()).toHaveLength(0);
    expect(up.status.sent).toBe(1);
  });

  it('keeps flights while the database is not set up or does not accept the key', async () => {
    // What the service answers before the owner has run the schema script, and with a wrong key.
    for (const answer of [json(404, { code: 'PGRST205', message: "Could not find the table 'public.pilots' in the schema cache" }), json(401, { message: 'Invalid API key' }), json(403, { message: 'permission denied' })]) {
      const s = server(() => answer.clone());
      const q = new MemoryQueue();
      const up = new Uploader(BACKEND, q, s.fetchImpl, plain, 'chrome');
      await up.add(recording('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'p001', 'completed');
      await up.flush();
      expect(await q.all(), String(answer.status)).toHaveLength(1);
      expect(up.status.refused).toBe(0);
      expect(up.status.waiting).toBe(1);
    }
  });

  it('drops a flight the database refuses for good, says why, and carries on with the next', async () => {
    const s = server((c) => {
      if (c.url.endsWith('/runs') && (c.body as string).includes('88888888-8888-4888-8888-888888888881')) return json(400, { code: '23514', message: 'new row violates check constraint "runs_bytes_check"' });
      return new Response(null, { status: 201 });
    });
    const q = new MemoryQueue();
    const up = new Uploader(BACKEND, q, s.fetchImpl, plain, 'chrome');
    await up.add(recording('88888888-8888-4888-8888-888888888881'), 'p001', 'completed');
    await up.add(recording('88888888-8888-4888-8888-888888888882'), 'p001', 'completed');
    await up.flush();
    await up.flush();
    expect(await q.all()).toHaveLength(0);
    expect(up.status.refused).toBe(1);
    expect(up.status.sent).toBe(1);
  });

  it('does not send a flight twice when two sends overlap', async () => {
    const s = server();
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    await up.add(recording('99999999-9999-4999-8999-999999999999'), 'p001', 'completed');
    await Promise.all([up.flush(), up.flush(), up.flush()]);
    expect(paths(s.calls).filter((p) => p.endsWith('/runs'))).toHaveLength(1);
  });

  it('tells its listener as things change', async () => {
    const s = server();
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    const seen: number[] = [];
    up.onChange = () => seen.push(up.status.waiting);
    await up.add(recording('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'p001', 'completed');
    await up.flush();
    // Told at the hand-over, when the flight is in the queue, and when it has gone.
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...seen)).toBe(1);
    expect(seen[seen.length - 1]).toBe(0);
    expect(up.status.busy).toBe(false);
  });
});

describe('signing in with a name', () => {
  it('says whether the pilot is new or coming back', async () => {
    let n = 0;
    const s = server(() => (n++ === 0 ? new Response(null, { status: 201 }) : json(409, { code: '23505' })));
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    expect(await up.registerPilot('fox_2')).toBe('new');
    expect(await up.registerPilot('fox_2')).toBe('exists');
  });

  it('fails loudly when the database refuses the name', async () => {
    const s = server(() => json(400, { message: 'violates check constraint "pilots_username_check"' }));
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    await expect(up.registerPilot('Bad Name')).rejects.toThrow(/did not accept the pilot name \(400: violates check/);
  });
});

describe('asking whether a pilot exists', () => {
  it('asks the database function and passes its answer on', async () => {
    for (const there of [true, false]) {
      const s = server(() => json(200, there));
      const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
      expect(await up.pilotExists('fox_2')).toBe(there);
      expect(s.calls[0]!.method).toBe('POST');
      expect(s.calls[0]!.url).toBe('https://db.example/rest/v1/rpc/pilot_exists');
      expect(JSON.parse(String(s.calls[0]!.body))).toEqual({ name: 'fox_2' });
    }
  });

  it('says it cannot tell on a database without the function, and fails loudly on anything else', async () => {
    const old = server(() => json(404, { code: 'PGRST202', message: 'Could not find the function public.pilot_exists(name) in the schema cache' }));
    expect(await new Uploader(BACKEND, new MemoryQueue(), old.fetchImpl, plain, 'chrome').pilotExists('fox_2')).toBeNull();
    const broken = server(() => json(503, { message: 'no' }));
    await expect(new Uploader(BACKEND, new MemoryQueue(), broken.fetchImpl, plain, 'chrome').pilotExists('fox_2')).rejects.toThrow(/whether that pilot exists/);
  });
});

describe('the leaderboard', () => {
  it('asks for one operation, best first, and returns the rows', async () => {
    const rows = [
      { username: 'p001', score: 1800, stars: 3, time: 120, assist: 'acro' },
      { username: 'fox_2', score: 1650, stars: 2, time: 80, assist: 'easy' },
    ];
    const s = server(() => json(200, rows));
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    expect(await up.leaderboard('first-light', 10)).toEqual(rows);
    expect(s.calls[0]!.method).toBe('GET');
    expect(s.calls[0]!.url).toBe('https://db.example/rest/v1/leaderboard?select=username,score,stars,time,assist,quad&task=eq.first-light&order=score.desc,time.asc&limit=10');
  });

  it('asks the stock five-inch board when told to', async () => {
    const rows = [{ username: 'p001', score: 1500, stars: 2, time: 130, assist: 'easy', quad: 'freestyle5' }];
    const s = server(() => json(200, rows));
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    expect(await up.leaderboard('first-light', 10, true)).toEqual(rows);
    expect(s.calls[0]!.url).toBe('https://db.example/rest/v1/leaderboard_stock?select=username,score,stars,time,assist,quad&task=eq.first-light&order=score.desc,time.asc&limit=10');
  });

  it('still reads the board of a database that does not publish the aircraft yet', async () => {
    const rows = [{ username: 'p001', score: 1800, stars: 3, time: 120, assist: 'acro' }];
    // PostgREST answers a column the view does not have with a 400.
    const s = server((call) => (call.url.includes(',quad') ? json(400, { code: '42703', message: 'column leaderboard.quad does not exist' }) : json(200, rows)));
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    expect(await up.leaderboard('first-light', 10)).toEqual(rows);
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]!.url).toBe('https://db.example/rest/v1/leaderboard?select=username,score,stars,time,assist&task=eq.first-light&order=score.desc,time.asc&limit=10');
  });

  it('says so when the stock board is not set up yet, and does not pass another board off as it', async () => {
    const s = server(() => json(404, { code: 'PGRST205', message: "Could not find the table 'public.leaderboard_stock' in the schema cache" }));
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    await expect(up.leaderboard('first-light', 10, true)).rejects.toBeInstanceOf(NoSuchBoard);
    expect(s.calls).toHaveLength(1);
  });

  it('reports a failure in plain words', async () => {
    const s = server(() => json(404, { message: "Could not find the table 'public.leaderboard' in the schema cache" }));
    const up = new Uploader(BACKEND, new MemoryQueue(), s.fetchImpl, plain, 'chrome');
    await expect(up.leaderboard('first-light')).rejects.toThrow(/did not accept the request for the leaderboard \(404/);
  });
});
