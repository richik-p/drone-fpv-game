// Writes the `learn` folder of a dataset: the tables made for training a control policy,
// the aircraft each flight was flown on, and the task each was flown in.
// Used by the export (flights from the database) and by the demo (flights flown by a script).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const csv = (rows, columns) => `${columns.join(',')}\n${rows.map((r) => columns.map((c) => cell(r[c])).join(',')).join('\n')}\n`;
const cell = (v) => {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(Number.isInteger(v) ? v : Number(v.toPrecision(7))) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * @param out    the dataset folder; `learn` is made inside it
 * @param mods   { learn, ds, rf }: the game's own modules (telemetry/learn, telemetry/dataset, telemetry/refly)
 * @param arena  the world the flights are flown again in
 * @param rate   rows a second
 */
export function learnWriter(out, mods, arena, rate) {
  const { learn, ds, rf } = mods;
  if (!learn.LEARN_RATES.includes(rate)) throw new Error(`--learn-rate must be one of ${learn.LEARN_RATES.join(', ')}`);
  const dir = join(out, 'learn');
  for (const d of ['flights', 'aircraft', 'tasks']) mkdirSync(join(dir, d), { recursive: true });
  const index = [];
  const episodes = [];
  const aircraft = new Set();
  const tasks = new Set();
  let bytes = 0;

  return {
    /** One flight. `meta` is what the index says of it (pilot, attempt, score and so on); only `id` is needed. */
    add(run, def, meta) {
      const table = learn.learnTable(run, def, arena, rate);
      // Only a flight that flies again as it was flown: otherwise these are the numbers of some other flight.
      if (!table || table.reflyError > ds.REFLY_CLOSE) return false;
      const h = run.header;
      const file = ds.npy(table);
      writeFileSync(join(dir, 'flights', `${meta.id}.npy`), file);
      bytes += file.byteLength;

      const code = h.quad;
      if (!aircraft.has(code)) {
        const params = rf.runParams(h);
        if (params) {
          writeFileSync(join(dir, 'aircraft', `${code}.json`), `${JSON.stringify(learn.aircraftCard(code, params, h.controller), null, 1)}\n`);
          aircraft.add(code);
        }
      }
      const task = learn.taskName(h.kind, h.task);
      if (!tasks.has(task)) {
        // The operation as it is defined: a flight may have been launched from another of its pads.
        const t = learn.taskFile(run, h.kind === 'operation' ? arena.mission(h.task) : def, arena);
        if (t) {
          writeFileSync(join(dir, 'tasks', `${task}.json`), `${JSON.stringify(t.json)}\n`);
          writeFileSync(join(dir, 'tasks', `${task}.terrain.npy`), ds.npy(t.terrain));
          tasks.add(task);
        }
      }
      for (const e of learn.episodes(table, rate)) {
        episodes.push({ id: meta.id, episode: e.episode, row_from: e.from, row_to: e.to, seconds: e.seconds, end: e.end });
      }
      index.push({
        id: meta.id,
        file: `flights/${meta.id}.npy`,
        rows: table.rows,
        rate,
        aircraft: aircraft.has(code) ? `aircraft/${code}.json` : '',
        task_file: tasks.has(task) ? `tasks/${task}.json` : '',
        pilot: meta.pilot ?? '',
        attempt: meta.attempt ?? '',
        kind: h.kind,
        task: h.task ?? '',
        assist: h.assist ?? '',
        mode: h.controller.mode ?? 'acro',
        height_hold: h.controller.altHold ? 1 : 0,
        input: h.input,
        pad: h.plan ? h.plan.pad : 0,
        planned: h.plan ? 1 : 0,
        wind_speed: h.wind.speed,
        completed: meta.completed ?? '',
        score: meta.score ?? '',
        stars: meta.stars ?? '',
        medal: meta.medal ?? '',
        refly_error_m: table.reflyError,
      });
      return true;
    },
    finish(when, build) {
      writeFileSync(join(dir, 'index.csv'), csv(index, ['id', 'file', 'rows', 'rate', 'aircraft', 'task_file', 'pilot', 'attempt', 'kind', 'task', 'assist', 'mode', 'height_hold', 'input', 'pad', 'planned', 'wind_speed', 'completed', 'score', 'stars', 'medal', 'refly_error_m']));
      writeFileSync(join(dir, 'episodes.csv'), csv(episodes, ['id', 'episode', 'row_from', 'row_to', 'seconds', 'end']));
      writeFileSync(join(dir, 'columns.json'), `${JSON.stringify(learn.LEARN_COLUMNS, null, 2)}\n`);
      writeFileSync(join(dir, 'README.md'), learn.learnSheet(rate, index.length, when, build));
      return { flights: index.length, episodes: episodes.length, aircraft: aircraft.size, tasks: tasks.size, bytes };
    },
  };
}
