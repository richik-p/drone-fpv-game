// Export the recorded flights from the lab's database as a dataset for training.
//
//   npm run export                       everything, into ./dataset
//   npm run export -- --out dataset-dec  somewhere else (names starting with "dataset" are ignored by git)
//   npm run export -- --pilot p001       one pilot
//   npm run export -- --task first-light --since 2026-12-01
//   npm run export -- --no-refly         skip the check that flies each flight again (faster)
//   npm run export -- --full             also write full-rate tables (250 rows a second) with rotor speeds,
//                                        thrust per rotor, accelerations, angles and current, made by flying
//                                        each recording again
//   npm run export -- --full --full-rate 1000   the same at every tick of the physics (1000, 500, 250, 200, 125, 100 or 50)
//   npm run export -- --learn            also write a `learn` folder for training control policies: tables in
//                                        robotics axes with the command as thrust and body rates, the aircraft as
//                                        numbers another simulator can be set up with, and each task's geometry
//   npm run export -- --learn --learn-rate 1000   the same at every tick (default 100 rows a second)
//
// It needs the project's SECRET key, which can read everything and must never be
// committed or put in the game. Give it in one of two ways:
//   - a file named .env.export next to package.json, with the line
//       SUPABASE_SECRET_KEY=your-secret-key
//     (the file is ignored by git), or
//   - the environment variable SUPABASE_SECRET_KEY.
//
// What it writes is described in the README.md it puts in the output folder.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { learnWriter } from './learn-writer.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const out = { out: 'dataset', refly: true, includeTest: false, full: 0, learn: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--out') out.out = next();
    else if (a === '--pilot') out.pilot = next().toLowerCase();
    else if (a === '--task') out.task = next();
    else if (a === '--kind') out.kind = next();
    else if (a === '--since') out.since = new Date(next()).toISOString();
    else if (a === '--limit') out.limit = Number(next());
    else if (a === '--url') out.url = next().replace(/\/+$/, '');
    else if (a === '--no-refly') out.refly = false;
    else if (a === '--full') out.full = out.full || 250;
    else if (a === '--full-rate') out.full = Number(next());
    else if (a === '--learn') out.learn = out.learn || 100;
    else if (a === '--learn-rate') out.learn = Number(next());
    else if (a === '--include-test') out.includeTest = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  return out;
}

/** The key out of the text of a .env.export file, or null. Quotes, spaces, an "export " in front and a comment after are all fine. */
export function keyFromFile(text) {
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?SUPABASE_SECRET_KEY\s*=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[1].trim();
    const quoted = /^(["'])(.*)\1/.exec(v);
    if (quoted) v = quoted[2];
    else v = v.replace(/\s+#.*$/, '');
    v = v.trim();
    if (v) return v;
  }
  return null;
}

function secretKey() {
  if (process.env.SUPABASE_SECRET_KEY) return process.env.SUPABASE_SECRET_KEY.trim().replace(/^(["'])(.*)\1$/, '$2');
  // Notepad likes to add ".txt"; accept that rather than send someone hunting for a hidden extension.
  for (const name of ['.env.export', '.env.export.txt']) {
    const file = join(root, name);
    if (existsSync(file)) {
      const key = keyFromFile(readFileSync(file, 'utf8'));
      if (key) return key;
    }
  }
  return null;
}

/** Does this look like a key that can read everything: Supabase's new secret key, or an old service_role token? */
function looksSecret(key) {
  if (key.startsWith('sb_secret_')) return true;
  try {
    const payload = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return payload.role === 'service_role';
  } catch {
    return false;
  }
}

const HOW_TO_KEY = `
The export needs your Supabase project's SECRET key.

  1. In the Supabase dashboard open your project, then Project Settings, then API Keys.
     Copy the secret key (it starts with "sb_secret_"; on older projects it is called "service_role").
  2. Next to package.json, make a file named .env.export with this one line:

       SUPABASE_SECRET_KEY=paste-the-key-here

     The file is ignored by git. Do not put the key anywhere else: it can read and delete everything.
`;

export async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(`${e.message}\nSee the top of tools/export-dataset.mjs for the options.`);
    return 2;
  }
  if (args.help) {
    console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
    return 0;
  }
  const key = secretKey();
  if (!key) {
    console.error(HOW_TO_KEY);
    return 2;
  }
  if (key.startsWith('sb_publishable_')) {
    console.error(`That is the publishable key, the one the game uses. It cannot read flights.\n${HOW_TO_KEY}`);
    return 2;
  }

  // The game's own TypeScript, loaded through Vite: the same code that recorded the flights reads them.
  const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    const ds = await server.ssrLoadModule('/src/telemetry/dataset.ts');
    const cfg = await server.ssrLoadModule('/src/telemetry/config.ts');
    const build = (await server.ssrLoadModule('/src/telemetry/build.ts')).GAME_VERSION;
    const src = { url: args.url ?? cfg.BACKEND.url, key, bucket: cfg.BACKEND.bucket };
    const filter = { pilot: args.pilot, task: args.task, kind: args.kind, since: args.since, includeTest: args.includeTest, limit: args.limit };
    const out = resolve(process.cwd(), args.out);
    if (out.startsWith(root) && !/^dataset/.test(out.slice(root.length + 1))) {
      console.log(`Note: ${args.out} is inside the repository and git does not ignore it. Do not commit it: it will hold pilots' flight data.`);
    }

    console.log(`Reading the list of flights from ${src.url} ...`);
    const rows = await ds.listRuns(src, fetch, filter);
    if (rows.length === 0) {
      // Say which kind of "nothing" this is: an empty database, only test flights, a filter that fits none, or a key that is shown none.
      const anyone = await ds.listRuns(src, fetch, { includeTest: true, limit: 1 });
      const real = anyone.length === 0 ? [] : await ds.listRuns(src, fetch, { limit: 1 });
      if (anyone.length === 0) {
        if (looksSecret(key)) console.log('The database has no flights yet. Flights are recorded only for people who entered a pilot name in the game (the chip on the title screen), and only once a flight has ended.');
        else console.log('No flights came back. Check that the key in .env.export is the SECRET key: the publishable one is shown none.');
      } else if (real.length === 0) {
        console.log('The only flights in the database are from test pilots (names starting with "zz-test-"), which the export leaves out.\nTo export those anyway, for instance to try the export:  npm run export -- --include-test');
      } else {
        console.log('The database has flights, but none passes the filter you gave. Run it without --pilot, --task, --kind and --since to see everything.');
      }
      return 1;
    }
    console.log(`${rows.length} flights. Building the map ...`);
    const arena = new ds.Arena();
    const attempt = ds.attempts(rows);
    mkdirSync(join(out, 'flights'), { recursive: true });
    if (args.full) {
      if (!ds.FULL_RATES.includes(args.full)) throw new Error(`--full-rate must be one of ${ds.FULL_RATES.join(', ')}`);
      mkdirSync(join(out, 'flights_full'), { recursive: true });
    }

    let learnOut = null;
    if (args.learn) {
      const learn = await server.ssrLoadModule('/src/telemetry/learn.ts');
      const rf = await server.ssrLoadModule('/src/telemetry/refly.ts');
      learnOut = learnWriter(out, { learn, ds, rf }, arena, args.learn);
    }

    const index = [];
    let bytes = 0;
    let bytesFull = 0;
    const started = Date.now();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const more = learnOut ? (run, def, ix) => learnOut.add(run, def, ix) : undefined;
      const flight = await ds.exportFlight(row, attempt.get(row.id) ?? 1, src, fetch, arena, build, args.refly, args.full, more);
      if (flight.file) {
        writeFileSync(join(out, flight.index.file), flight.file);
        bytes += flight.file.byteLength;
      }
      if (flight.fileFull) {
        writeFileSync(join(out, flight.index.file_full), flight.fileFull);
        bytesFull += flight.fileFull.byteLength;
      }
      index.push(flight.index);
      if ((i + 1) % 10 === 0 || i + 1 === rows.length) process.stdout.write(`\r  ${i + 1} / ${rows.length} flights`);
    }
    process.stdout.write('\n');

    writeFileSync(join(out, 'index.csv'), ds.indexCsv(index));
    writeFileSync(join(out, 'columns.json'), `${JSON.stringify(ds.COLUMNS, null, 2)}\n`);
    if (args.full) writeFileSync(join(out, 'columns_full.json'), `${JSON.stringify(ds.FULL_COLUMNS, null, 2)}\n`);
    writeFileSync(join(out, 'README.md'), ds.dataSheet(index, build, new Date().toISOString().slice(0, 10), filter, args.full, args.learn));

    const kept = index.filter((r) => r.file);
    const count = (list, f) => list.filter(f).length;
    console.log(`\nWrote ${out}`);
    const size = bytes < 1e6 ? `${Math.round(bytes / 1e3)} kB` : `${(bytes / 1e6).toFixed(1)} MB`;
    console.log(`  ${kept.length} flights with a table (${size}), ${index.length - kept.length} listed without one`);
    if (args.full) {
      const withFull = index.filter((r) => r.file_full);
      const sizeFull = bytesFull < 1e6 ? `${Math.round(bytesFull / 1e3)} kB` : `${(bytesFull / 1e6).toFixed(1)} MB`;
      console.log(`  ${withFull.length} of them also have a full-rate table at ${args.full} rows a second (${sizeFull}); the others did not fly again closely enough to be recomputed`);
    }
    if (learnOut) {
      const l = learnOut.finish(new Date().toISOString().slice(0, 10), build);
      const sizeLearn = l.bytes < 1e6 ? `${Math.round(l.bytes / 1e3)} kB` : `${(l.bytes / 1e6).toFixed(1)} MB`;
      console.log(`  learn/: ${l.flights} flights as learning tables at ${args.learn} rows a second (${sizeLearn}), in ${l.episodes} stretches of unbroken flight; ${l.aircraft} aircraft and ${l.tasks} tasks described. Read ${join(args.out, 'learn', 'README.md')}; python/README.md says what to do with them`);
    }
    console.log(`  ${new Set(kept.map((r) => r.pilot)).size} pilots; ${count(kept, (r) => r.completed)} completed, ${count(kept, (r) => !r.completed)} not`);
    if (args.refly) console.log(`  re-fly check: ${count(kept, (r) => r.refly === 'exact')} exact, ${count(kept, (r) => r.refly === 'close')} close, ${count(kept, (r) => r.refly === 'diverged')} diverged, ${count(kept, (r) => r.refly === 'skipped')} not flown`);
    const reasons = new Map();
    for (const r of index) if (!r.file) reasons.set(r.left_out, (reasons.get(r.left_out) ?? 0) + 1);
    for (const [why, n] of reasons) console.log(`  left out, ${n}: ${why}`);
    console.log(`  ${((Date.now() - started) / 1000).toFixed(0)} s. Read ${join(args.out, 'README.md')} first.`);
    console.log('\nThis folder holds pilots\' flight data. Keep it out of the repository and out of anything public.');
    return 0;
  } finally {
    await server.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`\nThe export stopped: ${e.message}`);
      process.exit(1);
    },
  );
}
