/**
 * Sending recorded flights to the lab's database, and reading the leaderboard.
 *
 * A flight is first put in a queue kept in the browser, then sent: pilot name,
 * recording file, then the row that describes it. Whatever fails for lack of
 * a connection stays queued and is tried again later, so a flight flown
 * offline or during an outage is not lost.
 *
 * The database is talked to over its plain REST interface with `fetch`; the
 * queue and `fetch` are passed in, so all of this runs in tests without a
 * browser or a network.
 */

import type { Backend } from './config';
import { encodeRun, type Run } from './run';

/** How a flight came to an end. `free` is a free flight, which has no task to complete. */
export type RunEnding = 'completed' | 'failed' | 'abandoned' | 'free';

/** The row of the `runs` table. Column for column; see supabase/schema.sql. */
export interface RunRow {
  id: string;
  username: string;
  started_at: string;
  game: string;
  format: number;
  kind: string;
  task: string | null;
  assist: string | null;
  quad: string;
  input: string;
  view: string;
  browser: string;
  ticks: number;
  fps: number;
  inexact: boolean;
  ended: RunEnding;
  completed: boolean;
  score: number | null;
  stars: number | null;
  medal: string | null;
  task_time: number | null;
  reason: string | null;
  crashes: number;
  bytes: number;
  file: string;
}

export interface LeaderRow {
  username: string;
  score: number;
  stars: number | null;
  time: number | null;
  assist: string | null;
  /** The aircraft: a reference aircraft's key or a build's code. Absent from a database that does not publish it yet. */
  quad?: string | null;
}

/** Thrown when the board asked for is not in the database (yet): the owner has a small script to run. */
export class NoSuchBoard extends Error {}

export interface QueuedRun {
  id: string;
  row: RunRow;
  file: Uint8Array;
  contentType: string;
  tries: number;
}

export interface RunQueue {
  put(item: QueuedRun): Promise<void>;
  all(): Promise<QueuedRun[]>;
  remove(id: string): Promise<void>;
}

/** A queue that lasts as long as the page: for tests, and where the browser offers no storage. */
export class MemoryQueue implements RunQueue {
  private readonly items = new Map<string, QueuedRun>();
  async put(item: QueuedRun): Promise<void> {
    this.items.set(item.id, item);
  }
  async all(): Promise<QueuedRun[]> {
    return [...this.items.values()];
  }
  async remove(id: string): Promise<void> {
    this.items.delete(id);
  }
}

/** The pilot name as the database wants it (lower case, 3 to 20 of a-z 0-9 _ -), or null if it cannot be one. */
export function pilotName(typed: string): string | null {
  const name = typed.trim().toLowerCase();
  return /^[a-z0-9_-]{3,20}$/.test(name) ? name : null;
}

const cut = (s: string | null, n: number): string | null => (s === null ? null : s.length > n ? s.slice(0, n) : s);

/** The database row for a recorded flight. */
export function runRow(run: Run, username: string, ended: RunEnding, bytes: number, extension: string, browser: string): RunRow {
  const h = run.header;
  const r = h.result;
  let crashes = 0;
  for (const e of run.events) if (e.type === 'note' && e.name === 'crash') crashes++;
  return {
    id: h.id,
    username,
    started_at: h.startedAt,
    game: cut(h.game, 40)!,
    format: h.format,
    kind: h.kind,
    task: cut(h.task, 60),
    assist: cut(h.assist, 20),
    quad: cut(h.quad, 40)!,
    input: h.input,
    view: cut(h.view, 12)!,
    browser: cut(browser, 24)!,
    ticks: h.ticks,
    fps: h.fps,
    inexact: h.inexact,
    ended,
    completed: r !== null && r.completed,
    score: r && r.score !== null ? Math.round(r.score) : null,
    stars: r ? r.stars : null,
    medal: r ? cut(r.medal, 12) : null,
    task_time: r ? r.time : null,
    reason: r ? cut(r.reason, 160) : null,
    crashes,
    bytes,
    file: `${username}/${h.id}.${extension}`,
  };
}

/** "chrome", "firefox", "safari", "edge" or "other": the family only, nothing that identifies a machine. */
export function browserFamily(userAgent: string): string {
  if (/Edg\//.test(userAgent)) return 'edge';
  if (/Firefox\//.test(userAgent)) return 'firefox';
  if (/Chrome\//.test(userAgent)) return 'chrome';
  if (/Safari\//.test(userAgent)) return 'safari';
  return 'other';
}

export interface UploadStatus {
  /** Flights in the queue, not yet in the database. */
  waiting: number;
  /** Flights sent since the page was opened. */
  sent: number;
  /** Flights the database refused for good (they are dropped, not retried). */
  refused: number;
  busy: boolean;
  /** The last thing that went wrong, in plain words, or null. */
  problem: string | null;
}

export type Compress = (bytes: Uint8Array) => Promise<{ bytes: Uint8Array; gzip: boolean }>;
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Thrown inside a send when the database says no for a reason that trying again will not change. */
class Refused extends Error {}

export class Uploader {
  readonly status: UploadStatus = { waiting: 0, sent: 0, refused: 0, busy: false, problem: null };
  /** Called whenever `status` changes. */
  onChange: (() => void) | null = null;
  private flushing: Promise<void> | null = null;
  /** Flights being packed for the queue right now. */
  private adding = 0;
  /** Pilot names this page has already put in the database (or found there). */
  private readonly known = new Set<string>();

  constructor(
    private readonly backend: Backend,
    private readonly queue: RunQueue,
    private readonly fetchImpl: Fetch,
    private readonly compress: Compress,
    private readonly browser: string,
  ) {}

  private headers(extra: Record<string, string>): Record<string, string> {
    return { apikey: this.backend.key, Authorization: `Bearer ${this.backend.key}`, ...extra };
  }

  private changed(): void {
    this.onChange?.();
  }

  /**
   * Put a pilot name in the database. The name is the account, so "already
   * there" is not an error: it is the same pilot coming back.
   * @returns 'new' or 'exists'
   */
  async registerPilot(username: string): Promise<'new' | 'exists'> {
    const res = await this.fetchImpl(`${this.backend.url}/rest/v1/pilots`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
      body: JSON.stringify({ username }),
    });
    if (res.status === 409) {
      this.known.add(username);
      return 'exists';
    }
    if (!res.ok) throw await this.failure(res, 'the pilot name');
    this.known.add(username);
    return 'new';
  }

  /**
   * Is there a pilot by this name? Asks without creating one.
   * @returns true or false, or null when this database cannot say: it was set
   * up before the question existed (supabase/pilot-exists.sql adds it).
   */
  async pilotExists(username: string): Promise<boolean | null> {
    const res = await this.fetchImpl(`${this.backend.url}/rest/v1/rpc/pilot_exists`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', Accept: 'application/json' }),
      body: JSON.stringify({ name: username }),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw await this.failure(res, 'the question whether that pilot exists');
    const there = (await res.json()) === true;
    if (there) this.known.add(username);
    return there;
  }

  /** Queue a recorded flight for sending, and start sending. Resolves once it is safely in the queue. */
  async add(run: Run, username: string, ended: RunEnding): Promise<void> {
    // Busy from the moment the flight is handed over, not only once it is on the wire.
    this.adding++;
    this.status.busy = true;
    this.changed();
    try {
      const packed = await this.compress(encodeRun(run));
      const row = runRow(run, username, ended, packed.bytes.byteLength, packed.gzip ? 'stkr.gz' : 'stkr', this.browser);
      await this.queue.put({ id: row.id, row, file: packed.bytes, contentType: packed.gzip ? 'application/gzip' : 'application/octet-stream', tries: 0 });
      this.status.waiting = (await this.queue.all()).length;
    } finally {
      this.adding--;
    }
    this.changed();
    void this.flush();
  }

  /** Send everything in the queue. Safe to call at any time; calls made while one is running share it. */
  flush(): Promise<void> {
    if (!this.flushing) {
      this.flushing = this.sendAll().finally(() => {
        this.flushing = null;
      });
    }
    return this.flushing;
  }

  private async sendAll(): Promise<void> {
    const s = this.status;
    s.busy = true;
    this.changed();
    try {
      const items = await this.queue.all();
      s.waiting = items.length;
      for (const item of items) {
        try {
          await this.send(item);
          await this.queue.remove(item.id);
          s.sent++;
          s.problem = null;
        } catch (e) {
          if (e instanceof Refused) {
            // Trying again cannot help (the row breaks a rule of the database): keep the queue moving.
            await this.queue.remove(item.id);
            s.refused++;
            s.problem = e.message;
          } else {
            // No connection, or the service is down: leave it queued and stop for now.
            item.tries++;
            await this.queue.put(item);
            s.problem = 'No connection to the flight database. Flights are kept here and sent later.';
            break;
          }
        }
        s.waiting = (await this.queue.all()).length;
        this.changed();
      }
      s.waiting = (await this.queue.all()).length;
    } finally {
      s.busy = this.adding > 0;
      this.changed();
    }
  }

  private async send(item: QueuedRun): Promise<void> {
    const b = this.backend;
    const row = item.row;
    // 1. The pilot, unless this page has already seen the name go in.
    if (!this.known.has(row.username)) await this.registerPilot(row.username);

    // 2. The recording. "Already exists" means an earlier try got this far.
    const up = await this.fetchImpl(`${b.url}/storage/v1/object/${b.bucket}/${row.file}`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': item.contentType, 'x-upsert': 'false' }),
      body: item.file as BodyInit,
    });
    if (!up.ok && !(await isDuplicate(up))) throw await this.failure(up, 'the recording');

    // 3. The row that describes it. Last, so that a row never points at a file that is not there.
    const res = await this.fetchImpl(`${b.url}/rest/v1/runs`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
      body: JSON.stringify(row),
    });
    if (!res.ok && res.status !== 409) throw await this.failure(res, 'the flight');
  }

  /** Turn a failed response into the right kind of error: refused for good, or try again later. */
  private async failure(res: Response, what: string): Promise<Error> {
    let detail = '';
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      detail = body.message ?? body.error ?? '';
    } catch {
      /* no JSON body */
    }
    const text = `The flight database did not accept ${what} (${res.status}${detail ? `: ${detail}` : ''})`;
    // Refused for good only when the request itself is at fault and will be next time too: a row that
    // breaks a rule (400, 422) or a file that is too big (413). Everything else is "later": no service,
    // too many requests, and also a database that is not set up yet or a key it does not accept (401,
    // 403, 404), which is the owner's to fix and must not cost the pilot their flights.
    if (res.status === 400 || res.status === 413 || res.status === 422) return new Refused(text);
    return new Error(text);
  }

  /**
   * The best completed flight of each pilot on one operation, best first.
   * With `stockOnly`, counting only flights on the stock five-inch.
   *
   * A database set up before the workshop existed has no aircraft column and
   * no stock board until its owner runs supabase/leaderboard-builds.sql. The
   * main board then comes back without aircraft; the stock board is refused
   * with NoSuchBoard.
   */
  async leaderboard(task: string, limit = 20, stockOnly = false): Promise<LeaderRow[]> {
    const view = stockOnly ? 'leaderboard_stock' : 'leaderboard';
    const ask = (columns: string): Promise<Response> =>
      this.fetchImpl(`${this.backend.url}/rest/v1/${view}?select=${columns}&task=eq.${encodeURIComponent(task)}&order=score.desc,time.asc&limit=${limit}`, { headers: this.headers({ Accept: 'application/json' }) });
    let res = await ask('username,score,stars,time,assist,quad');
    if (stockOnly && (res.status === 404 || res.status === 400)) throw new NoSuchBoard('The stock-only board is not set up in the flight database yet.');
    // An older database: the same board, without the aircraft.
    if (res.status === 400) res = await ask('username,score,stars,time,assist');
    if (!res.ok) throw await this.failure(res, 'the request for the leaderboard');
    return (await res.json()) as LeaderRow[];
  }
}

/** Storage answers a second upload of the same file with a 400 or 409 whose body says "Duplicate" / 409. */
async function isDuplicate(res: Response): Promise<boolean> {
  if (res.status === 409) return true;
  if (res.status !== 400) return false;
  try {
    const body = (await res.clone().json()) as { statusCode?: string | number; error?: string; message?: string };
    return String(body.statusCode) === '409' || /duplicate|already exists/i.test(`${body.error ?? ''} ${body.message ?? ''}`);
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ browser pieces

/** gzip where the browser can; otherwise the bytes as they are. */
export const browserCompress: Compress = async (bytes) => {
  try {
    if (typeof CompressionStream !== 'undefined') {
      const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
      return { bytes: new Uint8Array(await new Response(stream).arrayBuffer()), gzip: true };
    }
  } catch {
    /* fall through to uncompressed */
  }
  return { bytes, gzip: false };
};

/** The queue kept in the browser's IndexedDB, so flights waiting to be sent survive a reload. */
export class BrowserQueue implements RunQueue {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise((resolve, reject) => {
        const req = indexedDB.open('sticktime-telemetry', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('queue', { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB could not be opened'));
      });
    }
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('queue', mode);
      const req = work(tx.objectStore('queue'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  async put(item: QueuedRun): Promise<void> {
    await this.run('readwrite', (s) => s.put(item));
  }
  async all(): Promise<QueuedRun[]> {
    return this.run('readonly', (s) => s.getAll() as IDBRequest<QueuedRun[]>);
  }
  async remove(id: string): Promise<void> {
    await this.run('readwrite', (s) => s.delete(id));
  }
}

/**
 * The best queue this browser allows: IndexedDB, and if that turns out to be
 * blocked (private windows, some embedded pages), memory from then on.
 */
export function makeQueue(): RunQueue {
  if (typeof indexedDB === 'undefined') return new MemoryQueue();
  const disk = new BrowserQueue();
  const memory = new MemoryQueue();
  let broken = false;
  const use = async <R>(onDisk: () => Promise<R>, inMemory: () => Promise<R>): Promise<R> => {
    if (broken) return inMemory();
    try {
      return await onDisk();
    } catch {
      broken = true;
      return inMemory();
    }
  };
  return {
    put: (item) => use(() => disk.put(item), () => memory.put(item)),
    all: () => use(() => disk.all(), () => memory.all()),
    remove: (id) => use(() => disk.remove(id), () => memory.remove(id)),
  };
}
