// Prove the export works on this machine without touching the real database.
//
// It flies a few scripted flights with the game's own code, serves them from a stand-in
// database on this computer, runs the real export against that, and checks what comes out.
//
//   npm run export:selftest
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createServer } from 'vite';
import { main } from './export-dataset.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'selftest-secret';
let failures = 0;
const check = (ok, text) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
  if (!ok) failures++;
};

// ----- 1. flights, flown and recorded by the game's own code
console.log('Flying scripted flights ...');
const vite = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
const rows = [];
const files = new Map();
let columns;
try {
  const ds = await vite.ssrLoadModule('/src/telemetry/dataset.ts');
  const fx = await vite.ssrLoadModule('/tests/flights.ts');
  const { encodeRun } = await vite.ssrLoadModule('/src/telemetry/run.ts');
  const { runRow } = await vite.ssrLoadModule('/src/telemetry/upload.ts');
  const build = (await vite.ssrLoadModule('/src/telemetry/build.ts')).GAME_VERSION;
  columns = ds.COLUMNS.length;
  const arena = new ds.Arena();
  const basic = arena.mission('basic');
  const add = (run, pilot, ended, minute) => {
    const packed = gzipSync(Buffer.from(encodeRun(run)));
    const row = { ...runRow(run, pilot, ended, packed.length, 'stkr.gz', 'chrome'), created_at: `2026-12-07T10:${String(minute).padStart(2, '0')}:30Z` };
    rows.push(row);
    files.set(row.file, packed);
  };
  const id = (n) => `5e1f7e57-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const at = (m) => `2026-12-07T10:${String(m).padStart(2, '0')}:00.000Z`;
  // A pilot's first try at the tutorial, left half way; then a clean one. Another pilot. A free flight.
  add(fx.flyOperation(arena.world, arena.scenery, basic, { id: id(1), seconds: 240, leaveAt: 20, sloppy: 1, startedAt: at(1), game: build }), 'p001', 'abandoned', 1);
  add(fx.flyOperation(arena.world, arena.scenery, basic, { id: id(2), seconds: 240, startedAt: at(5), game: build }), 'p001', 'completed', 5);
  add(fx.flyOperation(arena.world, arena.scenery, basic, { id: id(3), seconds: 240, sloppy: 0.5, startedAt: at(9), game: build }), 'fox_2', 'completed', 9);
  add(fx.flyFree(arena.world, arena.scenery, { id: id(4), seconds: 8, startedAt: at(12), game: build }), 'fox_2', 'free', 12);
  // An operation that is all strike: it must come out listed, with no table.
  add(fx.flyOperation(arena.world, arena.scenery, arena.mission('blackout'), { id: id(5), seconds: 60, leaveAt: 6, startedAt: at(15), game: build }), 'p001', 'abandoned', 15);
  // A test pilot: left out unless asked for.
  add(fx.flyFree(arena.world, arena.scenery, { id: id(6), seconds: 5, startedAt: at(18), game: build }), 'zz-test-self', 'free', 18);
  // A row whose recording is missing: the export must list it and carry on.
  const lost = { ...rows[3], id: id(7), file: `fox_2/${id(7)}.stkr.gz`, created_at: '2026-12-07T10:20:30Z', started_at: at(20) };
  rows.push(lost);
} finally {
  await vite.close();
}
console.log(`  ${rows.length} flights in the stand-in database, ${[...files.values()].reduce((s, f) => s + f.length, 0)} bytes of recordings`);

// ----- 2. a stand-in for the database, on this computer only
const asked = [];
const http = createHttp((req, res) => {
  const url = new URL(req.url, 'http://x');
  asked.push(`${req.method} ${url.pathname}`);
  const json = (code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  // Like the real one: a key that is not the secret one is shown nothing.
  const secret = req.headers.apikey === SECRET;
  if (url.pathname === '/rest/v1/runs') {
    if (!secret) return json(200, []);
    let list = rows.slice();
    for (const [k, v] of url.searchParams) {
      if (k === 'username' && v === 'not.like.zz-test-*') list = list.filter((r) => !r.username.startsWith('zz-test-'));
      else if (v.startsWith('eq.')) list = list.filter((r) => String(r[k]) === v.slice(3));
      else if (v.startsWith('gte.')) list = list.filter((r) => r[k] >= v.slice(4));
    }
    list.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    const offset = Number(url.searchParams.get('offset') ?? 0);
    return json(200, list.slice(offset, offset + Number(url.searchParams.get('limit') ?? 1000)));
  }
  if (url.pathname.startsWith('/storage/v1/object/runs/')) {
    const f = secret ? files.get(decodeURIComponent(url.pathname.slice('/storage/v1/object/runs/'.length))) : undefined;
    if (!f) return json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
    res.writeHead(200, { 'Content-Type': 'application/gzip' });
    return res.end(f);
  }
  json(404, { message: 'not in the stand-in' });
});
await new Promise((r) => http.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${http.address().port}`;

// ----- 3. the real export, against it
const out = mkdtempSync(join(tmpdir(), 'sticktime-export-'));
try {
  process.env.SUPABASE_SECRET_KEY = SECRET;
  console.log('\nRunning the export ...');
  const code = await main(['--url', base, '--out', out]);
  check(code === 0, `the export finished (exit ${code})`);

  const index = readFileSync(join(out, 'index.csv'), 'utf8').trim().split('\n');
  const head = index[0].split(',');
  const lines = index.slice(1).map((l) => Object.fromEntries(l.split(',').map((v, i) => [head[i], v])));
  const by = (n) => lines.find((l) => l.id.endsWith(String(n).padStart(12, '0')));
  check(lines.length === 6, `index.csv lists the 6 flights that are not a test pilot's (${lines.length})`);
  check(!lines.some((l) => l.pilot.startsWith('zz-test-')), 'the test pilot is left out');
  check(by(1).attempt === '1' && by(2).attempt === '2' && by(3).attempt === '1', `attempts are numbered per pilot and task: p001 ${by(1).attempt}, ${by(2).attempt}; fox_2 ${by(3).attempt}`);
  check(by(1).ended === 'abandoned' && by(1).completed === 'false' && by(2).completed === 'true', 'the abandoned first try and the completed second are both there');
  check(by(5).file === '' && /strike operation/.test(by(5).left_out), `the strike operation has no table: "${by(5).left_out}"`);
  check(by(7).file === '' && /could not be downloaded/.test(by(7).left_out), `the flight with a missing recording is listed and did not stop the export`);
  check([1, 2, 3, 4].every((n) => by(n).refly === 'exact'), `every flight flew again exactly: ${[1, 2, 3, 4].map((n) => `${by(n).refly} (${by(n).refly_error_m} m)`).join(', ')}`);

  const flights = readdirSync(join(out, 'flights'));
  check(flights.length === 4, `flights/ holds 4 tables (${flights.length})`);
  let shapes = true;
  for (const n of [1, 2, 3, 4]) {
    const b = readFileSync(join(out, by(n).file));
    const headerLength = b.readUInt16LE(8);
    const shape = /'shape': \((\d+), (\d+)\)/.exec(b.subarray(10, 10 + headerLength).toString('latin1'));
    const ok = b.subarray(1, 6).toString('latin1') === 'NUMPY' && shape && Number(shape[1]) === Number(by(n).rows) && Number(shape[2]) === columns && b.length === 10 + headerLength + Number(shape[1]) * columns * 4;
    if (!ok) shapes = false;
  }
  check(shapes, `each table is rows x ${columns} float32, with the row count the index gives`);
  check(existsSync(join(out, 'README.md')) && /never exported/.test(readFileSync(join(out, 'README.md'), 'utf8')), 'README.md is the data sheet');
  check(JSON.parse(readFileSync(join(out, 'columns.json'), 'utf8')).length === columns, 'columns.json lists the columns');

  // numpy, if this machine has it: the reader the files are meant for.
  try {
    const py = `
import sys, json, numpy as np
cols = [c["name"] for c in json.load(open(sys.argv[1] + "/columns.json"))]
out = []
for f in sys.argv[2:]:
    a = np.load(sys.argv[1] + "/" + f)
    assert a.dtype == np.float32 and a.ndim == 2 and a.shape[1] == len(cols), (a.dtype, a.shape)
    state = a[:, cols.index("px"):cols.index("crashed") + 1]
    act = a[:, cols.index("a_roll"):]
    assert np.isfinite(state).all() and np.isfinite(act).all()
    q = a[:, cols.index("qx"):cols.index("qw") + 1]
    assert abs(np.linalg.norm(q, axis=1) - 1).max() < 1e-3
    assert (np.diff(a[:, cols.index("t")]) > 0).all()
    out.append("%dx%d" % a.shape)
print(" ".join(out))
`;
    const shapesSeen = execFileSync('python3', ['-c', py, out, ...[1, 2, 3, 4].map((n) => by(n).file)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    check(true, `numpy loads them: ${shapesSeen}; states and actions finite, quaternions unit length, time increasing`);
  } catch (e) {
    const text = String(e.stderr || e.message);
    if (/No module named|ENOENT|not found/.test(text)) console.log('      (python3 with numpy is not on this machine: that check was skipped)');
    else check(false, `numpy could not read the tables: ${text.trim().split('\n').pop()}`);
  }

  // ----- the full-rate tables: every quantity of the flight model, made by flying each recording again
  console.log('\nRunning the export with --full ...');
  const outFull = join(out, 'with-full');
  const codeFull = await main(['--url', base, '--out', outFull, '--full']);
  check(codeFull === 0, `the export with --full finished (exit ${codeFull})`);
  const indexFull = readFileSync(join(outFull, 'index.csv'), 'utf8').trim().split('\n');
  const headFull = indexFull[0].split(',');
  const linesFull = indexFull.slice(1).map((l) => Object.fromEntries(l.split(',').map((v, i) => [headFull[i], v])));
  const withFull = linesFull.filter((l) => l.file_full);
  check(withFull.length === 4 && readdirSync(join(outFull, 'flights_full')).length === 4, `the four flights that have a table also have a full-rate one (${withFull.length})`);
  check(linesFull.filter((l) => !l.file).every((l) => !l.file_full), 'a flight with no table has no full-rate table either (the strike operation among them)');
  const colsFull = JSON.parse(readFileSync(join(outFull, 'columns_full.json'), 'utf8')).map((c) => c.name);
  check(['w1', 'thrust1', 'fy', 'roll', 'pitch', 'heading', 'amps'].every((c) => colsFull.includes(c)), `columns_full.json lists rotor speeds, thrust, specific force, angles and current among its ${colsFull.length} columns`);
  check(/recomputed, not measured/.test(readFileSync(join(outFull, 'README.md'), 'utf8')) && /It is simulator data/.test(readFileSync(join(outFull, 'README.md'), 'utf8')), 'the data sheet says what the full tables are, and what the data is not');
  try {
    const py = `
import sys, json, numpy as np
cols = [c["name"] for c in json.load(open(sys.argv[1] + "/columns_full.json"))]
i = cols.index
out = []
for f in sys.argv[2:]:
    a = np.load(sys.argv[1] + "/" + f)
    assert a.dtype == np.float32 and a.ndim == 2 and a.shape[1] == len(cols), (a.dtype, a.shape)
    dt = np.diff(a[:, i("t")])
    assert (dt > 0).all()
    q = a[:, i("qx"):i("qw") + 1]
    assert abs(np.linalg.norm(q, axis=1) - 1).max() < 1e-4
    thrust = a[:, i("thrust1"):i("thrust4") + 1].sum(axis=1)
    assert (thrust >= 0).all() and np.isfinite(a[:, i("w1"):i("w4") + 1]).all()
    air = (a[:, i("armed")] == 1) & (a[:, i("on_ground")] == 0) & (a[:, i("agl")] > 1.5) & np.isfinite(a[:, i("fy")])
    if air.sum() > 50:
        # In the air an accelerometer reads thrust over mass along the thrust axis, but for a little drag.
        err = np.abs(a[air, i("fy")] - thrust[air] / a[air, i("mass")])
        assert np.median(err) < 0.5, np.median(err)
    out.append("%dx%d" % a.shape)
print(" ".join(out))
`;
    const seen = execFileSync('python3', ['-c', py, outFull, ...withFull.map((l) => l.file_full)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    check(true, `numpy loads the full-rate tables: ${seen}; in the air the accelerometer column agrees with thrust over mass`);
  } catch (e) {
    const text = String(e.stderr || e.message);
    if (/No module named|ENOENT|not found/.test(text)) console.log('      (python3 with numpy is not on this machine: that check was skipped)');
    else check(false, `numpy could not read the full-rate tables: ${text.trim().split('\n').pop()}`);
  }

  // ----- the learning tables: robotics axes, the command as thrust and body rates, the aircraft and the task
  console.log('\nRunning the export with --learn ...');
  const outLearn = join(out, 'with-learn');
  const codeLearn = await main(['--url', base, '--out', outLearn, '--learn']);
  check(codeLearn === 0, `the export with --learn finished (exit ${codeLearn})`);
  const learnDir = join(outLearn, 'learn');
  const learnIndex = readFileSync(join(learnDir, 'index.csv'), 'utf8').trim().split('\n');
  const learnHead = learnIndex[0].split(',');
  const learnLines = learnIndex.slice(1).map((l) => Object.fromEntries(l.split(',').map((v, i) => [learnHead[i], v])));
  check(learnLines.length === 4 && readdirSync(join(learnDir, 'flights')).length === 4, `the four flights that have a table have a learning table (${learnLines.length}); the strike operation has none`);
  check(existsSync(join(learnDir, 'aircraft', 'freestyle5.json')) && existsSync(join(learnDir, 'tasks', 'operation-basic.json')) && existsSync(join(learnDir, 'tasks', 'operation-basic.terrain.npy')), 'the aircraft and the task are written beside them');
  check(!readdirSync(join(learnDir, 'tasks')).some((f) => /blackout/.test(f)), 'no task file for the strike operation');
  const card = JSON.parse(readFileSync(join(learnDir, 'aircraft', 'freestyle5.json'), 'utf8'));
  check(card.rotors.length === 4 && card.controller.gains.length === 3 && card.mass > 0.3, `the aircraft file has the rotors, the mass and the inner loop's gains (${card.name}, ${card.mass} kg)`);
  const episodesCsv = readFileSync(join(learnDir, 'episodes.csv'), 'utf8').trim().split('\n');
  check(episodesCsv.length - 1 >= 4, `episodes.csv lists the stretches of unbroken flight (${episodesCsv.length - 1})`);
  check(/next\*\* row/.test(readFileSync(join(learnDir, 'README.md'), 'utf8')), 'its README says which row a command belongs to');
  try {
    const py = `
import sys, json, numpy as np
cols = [c["name"] for c in json.load(open(sys.argv[1] + "/columns.json"))]
i = cols.index
out = []
for f in sys.argv[2:]:
    a = np.load(sys.argv[1] + "/" + f)
    assert a.dtype == np.float32 and a.ndim == 2 and a.shape[1] == len(cols), (a.dtype, a.shape)
    q = a[:, i("qw"):i("qz") + 1]
    assert abs(np.linalg.norm(q, axis=1) - 1).max() < 1e-4
    air = (a[:, i("armed")] == 1) & (a[:, i("free_air")] == 1) & (a[:, i("agl")] > 1.5)
    if air.sum() > 200:
        # In steady flight the thrust asked for is near one g, and z is up: the drone is above the ground.
        assert 7 < np.median(a[air, i("act_thrust")]) < 14, np.median(a[air, i("act_thrust")])
        assert (a[air, i("pz")] > -5).all()
    out.append("%dx%d" % a.shape)
print(" ".join(out))
`;
    const seen = execFileSync('python3', ['-c', py, learnDir, ...learnLines.map((l) => l.file)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    check(true, `numpy loads the learning tables: ${seen}; in the air the thrust asked for is about one g`);
  } catch (e) {
    const text = String(e.stderr || e.message);
    if (/No module named|ENOENT|not found/.test(text)) console.log('      (python3 with numpy is not on this machine: that check was skipped)');
    else check(false, `numpy could not read the learning tables: ${text.trim().split('\n').pop()}`);
  }

  // Nothing to export is said in the right words for each reason.
  const say = async (argv) => {
    const lines = [];
    const log = console.log;
    console.log = (...a) => lines.push(a.join(' '));
    let exit;
    try {
      exit = await main(argv);
    } finally {
      console.log = log;
    }
    return { exit, text: lines.join('\n') };
  };
  const none = await say(['--url', base, '--out', join(out, 'none'), '--pilot', 'nobody']);
  check(none.exit === 1 && /none passes the filter/.test(none.text), 'a filter that fits no flight is reported as that');
  const kept = rows.splice(0, rows.length, ...rows.filter((r) => r.username.startsWith('zz-test-')));
  const tests = await say(['--url', base, '--out', join(out, 'tests')]);
  check(tests.exit === 1 && /only flights in the database are from test pilots/.test(tests.text) && /--include-test/.test(tests.text), 'a database with only test pilots is reported as that, with the option that exports them');
  const withTests = await say(['--url', base, '--out', join(out, 'with-tests'), '--include-test']);
  check(withTests.exit === 0 && existsSync(join(out, 'with-tests', 'index.csv')), 'and --include-test exports them');
  rows.splice(0, rows.length, ...kept);

  // And with the wrong key nothing comes out.
  process.env.SUPABASE_SECRET_KEY = 'some-other-key';
  console.log('\nRunning the export with a key that is not the secret one ...');
  const denied = await main(['--url', base, '--out', join(out, 'denied')]);
  check(denied === 1 && !existsSync(join(out, 'denied', 'index.csv')), 'it says no flights came back, and writes nothing');
} finally {
  http.close();
  rmSync(out, { recursive: true, force: true });
}
console.log(failures ? `\nFAILED: ${failures}` : '\nPASS');
process.exit(failures ? 1 : 0);
