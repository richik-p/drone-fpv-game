// Pilot name, sending flights, and the leaderboard, in a real browser.
//
// By default the flight database is a stand-in inside this script (requests to it are intercepted),
// so nothing is written to the real one. With LIVE=1 the requests go to the real project and the
// pilot is "zz-test-<time>": use that once to prove the real database accepts what the game sends.
//
// usage: node tools/upload-test.cjs <output-dir>
const { chromium } = require('playwright');
const fs = require('fs');
const zlib = require('zlib');

const LIVE = process.env.LIVE === '1';
const HOST = 'https://izuovhkqdbjavbvhshzi.supabase.co';

(async () => {
  const out = process.argv[2] || 'shots';
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // A failed request is reported by the browser as a console error; those are part of the test.
    if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text());
  });

  // ----- the stand-in database
  const db = { pilots: new Set(['kestrel']), files: new Map(), runs: [], down: false, calls: [], asks: true };
  if (!LIVE) {
    await context.route(`${HOST}/**`, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      db.calls.push(`${req.method()} ${path}`);
      if (db.down) return route.abort('internetdisconnected');
      const key = req.headers()['apikey'];
      if (!key) return route.fulfill({ status: 401, json: { message: 'No API key found in request' } });
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
      const cors = { 'access-control-allow-origin': '*' };
      if (path === '/rest/v1/rpc/pilot_exists' && req.method() === 'POST') {
        // A database set up before the question existed has no such function.
        if (!db.asks) return route.fulfill({ status: 404, headers: cors, json: { code: 'PGRST202', message: 'Could not find the function public.pilot_exists(name) in the schema cache' } });
        return route.fulfill({ status: 200, headers: cors, json: db.pilots.has(String(JSON.parse(req.postData() || '{}').name).toLowerCase()) });
      }
      if (path === '/rest/v1/pilots' && req.method() === 'POST') {
        const { username } = JSON.parse(req.postData());
        if (!/^[a-z0-9_-]{3,20}$/.test(username)) return route.fulfill({ status: 400, headers: cors, json: { code: '23514', message: 'violates check constraint "pilots_username_check"' } });
        if (db.pilots.has(username)) return route.fulfill({ status: 409, headers: cors, json: { code: '23505', message: 'duplicate key value' } });
        db.pilots.add(username);
        return route.fulfill({ status: 201, headers: cors, body: '' });
      }
      if (path.startsWith('/storage/v1/object/runs/') && req.method() === 'POST') {
        const name = path.slice('/storage/v1/object/runs/'.length);
        if (db.files.has(name)) return route.fulfill({ status: 400, headers: cors, json: { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' } });
        db.files.set(name, req.postDataBuffer());
        return route.fulfill({ status: 200, headers: cors, json: { Key: `runs/${name}` } });
      }
      if (path === '/rest/v1/runs' && req.method() === 'POST') {
        const row = JSON.parse(req.postData());
        if (!db.pilots.has(row.username)) return route.fulfill({ status: 409, headers: cors, json: { code: '23503', message: 'violates foreign key constraint' } });
        if (db.runs.some((r) => r.id === row.id)) return route.fulfill({ status: 409, headers: cors, json: { code: '23505', message: 'duplicate key value' } });
        db.runs.push(row);
        return route.fulfill({ status: 201, headers: cors, body: '' });
      }
      if (path === '/rest/v1/leaderboard' && req.method() === 'GET') {
        const task = (url.searchParams.get('task') || '').replace(/^eq\./, '');
        const best = new Map();
        for (const r of db.runs) {
          if (r.kind !== 'operation' || !r.completed || r.task !== task || r.score === null) continue;
          const b = best.get(r.username);
          if (!b || r.score > b.score) best.set(r.username, { username: r.username, score: r.score, stars: r.stars, time: r.task_time, assist: r.assist });
        }
        // Two other pilots, so there is a table to look at.
        if (task === 'first-light') {
          best.set('kestrel', { username: 'kestrel', score: 2140, stars: 3, time: 88, assist: 'acro' });
          best.set('p014', { username: 'p014', score: 980, stars: 1, time: 201, assist: 'easy' });
        }
        const rows = [...best.values()].sort((a, b) => b.score - a.score || a.time - b.time);
        return route.fulfill({ status: 200, headers: cors, json: rows });
      }
      return route.fulfill({ status: 404, headers: cors, json: { message: `stand-in has no ${req.method()} ${path}` } });
    });
  }

  await page.addInitScript(() => {
    try {
      if (!localStorage.getItem('sticktime.settings.v1')) localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: 'low', autoQuality: false, schema: 2 }));
    } catch {}
  });
  const open = async () => {
    await page.goto(process.env.BASE_URL || 'http://127.0.0.1:5173/', { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
    await page.waitForTimeout(1200);
    await page.addStyleTag({ content: '.perf{display:none!important}' });
  };
  await open();
  const g = (f, a) => page.evaluate(f, a);
  const failures = [];
  const check = (ok, text) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
    if (!ok) failures.push(text);
  };
  const chip = () => g(() => [...document.querySelectorAll('.chips .chip')][0].innerText.replace(/\s+/g, ' ').trim());
  const upload = () => g(() => window.__sticktime.debugUpload);
  const settle = async () => {
    // Give a hand-over a moment to begin, then wait for the uploader to come to rest.
    await page.waitForTimeout(400);
    await page.waitForFunction(() => !window.__sticktime.debugUpload.busy, null, { timeout: 60000 });
    await page.waitForTimeout(300);
  };
  /** A short flight flown with real keys in free flight, then left by the pause menu. */
  const hop = async (ms) => {
    await g(() => window.__sticktime.debugStart(null));
    await page.waitForTimeout(600);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await page.keyboard.down('KeyW');
    await page.waitForFunction((t) => window.__sticktime.debugRun.header.ticks > t, ms, { timeout: 300000 });
    await page.keyboard.up('KeyW');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await g(() => [...document.querySelectorAll('button')].find((b) => /Back to the menu/.test(b.textContent)).click());
    await page.waitForTimeout(500);
    // A free flight ends on its own screen; the checks that follow read the title screen.
    await g(() => window.__sticktime.showMenu());
    await page.waitForTimeout(300);
  };

  const state = () => g(() => window.__sticktime.debugState.state);
  /** Type a name at the gate as a new or a returning pilot and wait for the gate's answer. */
  const tryName = async (mode, typed) => {
    await page.click(`.gate-modes [data-mode="${mode}"]`);
    await page.fill('.pilot-input', typed);
    await page.keyboard.press('Enter');
    // The answer is read in the same breath as it is waited for: after a welcome the gate is gone within a second.
    const answer = await page.waitForFunction(() => { const t = document.querySelector('.pilot-status'); return t && t.textContent && !/Checking/.test(t.textContent) ? t.textContent : false; }, null, { timeout: 30000 });
    return answer.jsonValue();
  };

  // ----- 1. The gate: nobody reaches the game without a pilot name.
  check((await state()) === 'gate' && (await page.locator('.screen.title').count()) === 0, 'a new visitor is met by the gate, not the title screen');
  check(!/recorded|research study/.test(await page.locator('.screen.gate').innerText()), 'the gate does not carry the recording notice');
  if (!LIVE) check(db.calls.length === 0, `nothing has been sent yet (${db.calls.length} requests)`);
  await page.screenshot({ path: `${out}/upload-1-gate.png` });
  const bad = await tryName('create', 'no');
  check(/cannot be a pilot name/.test(bad), `a two-letter name is turned down: "${bad}"`);

  // ----- 2. A new pilot cannot take a name in use; a returning pilot cannot use a name nobody has.
  const pilot = LIVE ? `zz-test-${Date.now().toString(36)}`.slice(0, 20) : 'Fox_7';
  if (!LIVE) {
    const taken = await tryName('create', 'Kestrel');
    check(/taken/.test(taken) && /I already have a name/.test(taken) && (await state()) === 'gate', `a new pilot is refused a name in use: "${taken}"`);
    const unknown = await tryName('login', 'nobody_here');
    check(/no pilot called nobody_here/.test(unknown) && (await state()) === 'gate', `a returning pilot is told when the name is not known: "${unknown}"`);
    check(db.pilots.size === 1, 'and neither attempt created a pilot');
    await page.screenshot({ path: `${out}/upload-1-refused.png` });
  }
  const welcome = await tryName('create', pilot);
  const name = pilot.toLowerCase();
  check(new RegExp(`Welcome, ${name}`).test(welcome), `a free name is accepted: "${welcome}"`);
  await page.waitForSelector('.screen.title', { timeout: 30000 });
  if (!LIVE) check(db.pilots.has(name), 'the name is in the database, in small letters');
  await page.screenshot({ path: `${out}/upload-2-welcome.png` });
  await page.waitForTimeout(400);
  check(new RegExp(`PILOT ${name}`, 'i').test(await chip()), `title screen says: "${await chip()}"`);
  await page.locator('.chips .chip').first().click();
  await page.waitForTimeout(300);
  check(/recorded under your pilot name/.test(await page.locator('.screen').innerText()), 'the pilot screen says that flights are recorded');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.screen.title', { timeout: 30000 });

  // ----- 3. A free flight is sent when it is left.
  await hop(3300);
  await settle();
  let u = await upload();
  check(u.sent === 1 && u.waiting === 0, `free flight sent: ${JSON.stringify({ sent: u.sent, waiting: u.waiting, problem: u.problem })}`);
  if (!LIVE) {
    const row = db.runs[0] || {};
    check(row.id && row.username === name && row.kind === 'free' && row.ended === 'free' && row.task === null && row.input === 'keyboard' && row.assist === 'easy', `row: ${row.id ? `${row.kind}/${row.ended}, ${row.ticks} ticks, ${row.bytes} bytes, assist ${row.assist}, game ${row.game}, browser ${row.browser}` : 'none'}`);
    const file = db.files.get(row.file) || zlib.gzipSync(Buffer.from('none'));
    const bytes = zlib.gunzipSync(file);
    const isRun = bytes.subarray(0, 4).toString('latin1') === 'STKR';
    const meta = isRun ? JSON.parse(bytes.subarray(8, 8 + bytes.readUInt32LE(4)).toString('utf8')) : { header: {}, events: [] };
    check(isRun && meta.header.id === row.id && file.length === row.bytes, `the file is the recording of that flight (${file.length} bytes gzipped, ${bytes.length} raw), stored as ${row.file}`);
    check(meta.events.some((e) => e.type === 'arm'), 'and it holds the arming and the controls');
  }

  // ----- 4. A completed operation: sent at the after-action screen, and on the leaderboard.
  await g(() => {
    const s = window.__sticktime;
    s.debugSendScripted = true;
    s.debugStart('basic');
  });
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const m = await g(() => window.__sticktime.debugMission);
  const place = (x, agl, z) =>
    g(([px, pa, pz]) => {
      const s = window.__sticktime;
      s.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
      s.debugTeleport(px, pa, pz, 0, 0);
    }, [x, agl, z]);
  for (const q of m.gates) {
    await place(q.x, q.y - q.ground, q.z);
    await page.waitForTimeout(1600);
  }
  await place(m.launch.x + 0.3, 1.6, m.launch.z);
  await page.waitForTimeout(800);
  await g(() => (window.__sticktime.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 }));
  await page.waitForFunction(() => window.__sticktime.debugQuad.onGround && Math.abs(window.__sticktime.debugQuad.vy) < 0.2, null, { timeout: 180000 });
  await g(() => window.__sticktime.debugArm(false));
  await page.waitForFunction(() => window.__sticktime.debugState.state === 'mdebrief', null, { timeout: 180000 });
  await settle();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/upload-3-debrief.png` });
  const line = await g(() => [...document.querySelectorAll('.card p.label')].map((p) => p.textContent).find((t) => /Recorded|Not recorded/.test(t)) || '');
  check(new RegExp(`Recorded as ${name}`).test(line), `after-action screen says: "${line}"`);
  u = await upload();
  check(u.sent === 2 && u.waiting === 0, `operation sent: ${JSON.stringify({ sent: u.sent, waiting: u.waiting, problem: u.problem })}`);
  if (!LIVE) {
    const row = db.runs[1];
    check(row && row.kind === 'operation' && row.task === 'basic' && row.ended === 'completed' && row.completed === true && row.score > 0 && row.stars >= 1 && row.inexact === true, `row: ${row ? `${row.task} ${row.ended}, score ${row.score}, ${row.stars} stars, inexact ${row.inexact}` : 'none'}`);
  }
  // Coming back to this screen (from a replay, say) must not send it again.
  await g(() => [...document.querySelectorAll('button')].find((b) => /Watch replay/.test(b.textContent)).click());
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  await settle();
  check((await upload()).sent === 2, 'returning from the replay does not send the flight a second time');

  // ----- 5. The leaderboard.
  if (!LIVE) {
    // A completed run of operation 1 under this name, straight into the stand-in.
    db.runs.push({ id: 'x', username: name, kind: 'operation', task: 'first-light', completed: true, score: 1510, stars: 2, task_time: 143, assist: 'easy' });
  }
  await g(() => window.__sticktime.showMenu());
  await page.waitForTimeout(400);
  await g(() => [...document.querySelectorAll('button')].find((b) => /^Leaderboard/.test(b.textContent.trim())).click());
  await page.waitForFunction(() => document.querySelector('.lb-body table') || document.querySelector('.lb-body .note'), null, { timeout: 30000 });
  await page.selectOption('.lb-select', 'first-light');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/upload-4-leaderboard.png` });
  const table = await g(() => [...document.querySelectorAll('.lb-body tbody tr')].map((tr) => ({ me: tr.classList.contains('me'), cells: [...tr.children].map((td) => td.textContent) })));
  if (!LIVE) {
    check(table.length === 3 && table[0].cells[1] === 'kestrel' && table[1].cells[1] === name && table[1].me && table[2].cells[1] === 'p014', `leaderboard: ${table.map((r) => `${r.cells[0]}. ${r.cells[1]} ${r.cells[2]}${r.me ? ' (you)' : ''}`).join(' | ')}`);
    check(table[1].cells[5] === 'Easy' && table[0].cells[4] === '01:28', `assist and time are shown in words: ${table[0].cells[4]}, ${table[1].cells[5]}`);
  } else {
    console.log(`     live leaderboard for first-light: ${table.length} rows`);
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  // ----- 6. No connection: the flight waits in the browser, survives a reload, and goes when the line is back.
  if (!LIVE) {
    db.down = true;
    await hop(3300);
    await settle();
    u = await upload();
    check(u.waiting === 1 && /kept here and sent later/.test(u.problem || ''), `offline: ${u.waiting} waiting, "${u.problem}"`);
    check(new RegExp(`${name} · 1 to send`, 'i').test(await chip()), `title screen says: "${await chip()}"`);
    await open();
    await settle();
    u = await upload();
    check(u.pilot === name && u.waiting === 1, `after a reload the name and the waiting flight are still there (${u.pilot}, ${u.waiting} waiting)`);
    db.down = false;
    await g(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(() => window.__sticktime.debugUpload.waiting === 0, null, { timeout: 60000 });
    check(db.runs.filter((r) => r.kind === 'free').length === 2, 'back online, it is sent');
  }

  // ----- 7. Change pilot: back to the gate, and in again as a returning pilot.
  const toGate = async () => {
    await g(() => window.__sticktime.showMenu());
    await page.waitForTimeout(300);
    await g(() => [...document.querySelectorAll('.chips .chip')][0].click());
    await page.waitForTimeout(300);
    await g(() => [...document.querySelectorAll('button')].find((b) => /Change pilot|Enter a pilot name/.test(b.textContent)).click());
    await page.waitForTimeout(300);
  };
  await toGate();
  check((await state()) === 'gate', '"Change pilot" leads back to the gate');
  const back = await tryName('login', pilot);
  check(new RegExp(`Welcome back, ${name}`).test(back), `the same name gets the pilot back in: "${back}"`);
  await page.waitForSelector('.screen.title', { timeout: 30000 });
  check(new RegExp(name, 'i').test(await chip()), `title screen says: "${await chip()}"`);

  if (!LIVE) {
    // ----- 8. A database that cannot say whether a name exists (set up before the gate): the pilot is told what happened.
    await toGate();
    db.asks = false;
    const made = await tryName('login', 'typo_7');
    check(/no pilot called typo_7 until now/.test(made) && db.pilots.has('typo_7'), `on an older database a mistyped name is created, and the pilot is told: "${made}"`);
    await page.waitForSelector('.screen.title', { timeout: 30000 });
    db.asks = true;

    // ----- 9. The database cannot be reached: retry, or fly without recording.
    await toGate();
    db.down = true;
    const down = await tryName('login', pilot);
    check(/could not be reached/.test(down) && (await state()) === 'gate', `with the database unreachable nobody is let in under a name: "${down}"`);
    check(await page.locator('.gate-offline').isVisible(), 'and the gate offers to fly without recording');
    await page.screenshot({ path: `${out}/upload-9-unreachable.png` });
    await page.getByRole('button', { name: /Fly without recording/ }).click();
    await page.waitForSelector('.screen.title', { timeout: 30000 });
    check(/NOT RECORDING/i.test(await chip()), `title screen says: "${await chip()}"`);
    db.down = false;
    const before = db.calls.length;
    await hop(3300);
    await settle();
    check(db.calls.length === before, 'and a flight flown that way sends nothing');
  }

  if (!LIVE) console.log(`     requests seen by the stand-in: ${db.calls.length}; rows ${db.runs.length - 1}; files ${db.files.size}`);
  else console.log(`     LIVE: pilot ${name} and its flights are now in the real database`);
  console.log(errors.length ? `page errors: ${JSON.stringify(errors)}` : 'no page errors');
  console.log(failures.length || errors.length ? `FAILED: ${failures.join(' | ')}` : 'PASS');
  await browser.close();
  process.exit(failures.length || errors.length ? 1 : 0);
})();
