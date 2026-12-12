// Record a flight, check the recording against the live flight, replay it and save it to a file.
// usage: node tools/replay-test.cjs <output-dir>
const { chromium } = require('playwright');
const fs = require('fs');
const zlib = require('zlib');

(async () => {
  const out = process.argv[2] || 'shots';
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: 'low', autoQuality: false, schema: 2, opsAssist: 'easy', freeAssist: 'easy' }));
      // Automated checks go past the pilot-name gate and send nothing.
      localStorage.setItem('sticktime.nogate', '1');
    } catch {}
  });
  await page.goto(process.env.BASE_URL || 'http://127.0.0.1:5173/', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(1200);
  await page.addStyleTag({ content: '.perf{display:none!important}' });
  const g = (f, a) => page.evaluate(f, a);
  const failures = [];
  const check = (ok, text) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
    if (!ok) failures.push(text);
  };

  // ----- 1. Free flight in Easy, flown with real key presses.
  await g(() => window.__sticktime.debugStart(null));
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__sticktime.debugQuad.agl > 2.5, null, { timeout: 180000 });
  await page.keyboard.up('KeyW');
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(6000);
  await page.keyboard.up('KeyD');
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(5000);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(2500);

  const run = await g(() => window.__sticktime.debugRun);
  console.log(`     recorded ${run.header.ticks} ticks (${(run.header.ticks / 1000).toFixed(1)} s of flight), ${run.controls} control records, ${run.states} state samples, ${run.bytes} bytes, ${run.header.fps} fps, game ${run.header.game}`);
  check(run.header.kind === 'free' && run.header.assist === 'easy' && run.header.input === 'keyboard', `header: ${run.header.kind}, assist ${run.header.assist}, input ${run.header.input}, quad ${run.header.quad}`);
  check(run.events[0].type === 'spawn' && run.events.some((e) => e.type === 'arm'), `events: ${run.events.map((e) => (e.type === 'note' ? e.name : e.type)).join(', ')}`);
  check(run.states === Math.floor(run.header.ticks / 20) + 1, 'one state sample every 20 ticks');
  check(run.controls > 20, 'the stick movements were recorded');
  check(run.header.inexact === false, 'the recording is marked exact');
  const err = await g(() => window.__sticktime.debugReflyError);
  check(err === 0, `flown again from its controls, the flight ends exactly where the live one is (difference ${err})`);

  // ----- 2. Replay from the pause menu.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  const hasButton = await g(() => [...document.querySelectorAll('button')].some((b) => /Watch replay/.test(b.textContent)));
  check(hasButton, 'the pause menu offers a replay');
  await g(() => [...document.querySelectorAll('button')].find((b) => /Watch replay/.test(b.textContent)).click());
  await page.waitForTimeout(1500);
  let r = await g(() => window.__sticktime.debugReplay);
  check(r && r.playing && r.duration > 1, `replay is playing: ${JSON.stringify(r)}`);
  await page.screenshot({ path: `${out}/replay-1-start.png` });
  // Half way, paused.
  await page.keyboard.press('Space');
  await g(() => { const s = window.__sticktime; s.seekReplay(s.debugReplay.duration * 0.6); });
  await page.waitForTimeout(900);
  r = await g(() => window.__sticktime.debugReplay);
  check(!r.playing && Math.abs(r.time - r.duration * 0.6) < 0.05, `paused at 60 percent: ${r.time.toFixed(2)} of ${r.duration.toFixed(2)} s, drone at (${r.x.toFixed(1)}, ${r.y.toFixed(1)}, ${r.z.toFixed(1)})`);
  await page.screenshot({ path: `${out}/replay-2-chase.png` });
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}/replay-3-fpv.png` });
  check((await g(() => window.__sticktime.debugReplay.view)) === 'fpv', 'C switches the replay to first person');
  // Arrow keys step through it.
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(300);
  const back5 = await g(() => window.__sticktime.debugReplay.time);
  check(Math.abs(back5 - Math.max(0, r.time - 5)) < 0.05, `Left arrow goes back five seconds (${back5.toFixed(2)})`);

  // ----- 3. Save to a file and read it back here.
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    g(() => [...document.querySelectorAll('button')].find((b) => /Save to a file/.test(b.textContent)).click()),
  ]);
  const file = `${out}/${download.suggestedFilename()}`;
  await download.saveAs(file);
  let bytes = fs.readFileSync(file);
  const packed = bytes.length;
  if (file.endsWith('.gz')) bytes = zlib.gunzipSync(bytes);
  const magic = bytes.subarray(0, 4).toString('latin1');
  const jsonLength = bytes.readUInt32LE(4);
  const meta = JSON.parse(bytes.subarray(8, 8 + jsonLength).toString('utf8'));
  check(magic === 'STKR' && meta.header.id === run.header.id, `saved ${download.suggestedFilename()}: ${packed} bytes on disk, ${bytes.length} unpacked, run id matches`);
  const seconds = meta.header.ticks / 1000;
  console.log(`     ${(packed / seconds / 1000).toFixed(2)} kB per second of flight compressed, ${(bytes.length / seconds / 1000).toFixed(2)} kB raw`);
  await page.waitForTimeout(400);
  console.log('     ', await g(() => document.querySelector('.rp-saved').textContent));

  // ----- 4. Back to the pause menu, and the flight carries on.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  check((await g(() => window.__sticktime.debugState.state)) === 'paused', 'Esc returns to the pause menu');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  const after = await g(() => ({ state: window.__sticktime.debugState.state, ticks: window.__sticktime.debugRun.header.ticks, err: window.__sticktime.debugReflyError }));
  check(after.state === 'flying' && after.ticks > run.header.ticks && after.err === 0, `resumed: ${after.ticks} ticks, still exact (difference ${after.err})`);

  // ----- 5. An operation in full acro with a crash and a fresh drone: still exact, and replay from the debrief.
  await g(() => {
    const s = window.__sticktime;
    s.settings.opsAssist = 'acro';
    s.debugStart('first-light');
  });
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  // Full throttle and hard over: it will not end well.
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(2500);
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => window.__sticktime.debugState.crashed, null, { timeout: 240000 });
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  // Wait for the next drone, then fly it a little.
  await page.waitForFunction(() => !window.__sticktime.debugState.crashed && window.__sticktime.debugRun.events.filter((e) => e.type === 'spawn').length >= 2, null, { timeout: 240000 });
  await page.keyboard.press('KeyX');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(1500);
  const op = await g(() => ({ run: window.__sticktime.debugRun, err: window.__sticktime.debugReflyError }));
  const names = op.run.events.map((e) => (e.type === 'note' ? `${e.name}${e.value !== undefined ? `:${e.value}` : ''}` : e.type));
  console.log(`     operation run: ${op.run.header.ticks} ticks, events: ${names.join(', ')}`);
  check(op.run.header.kind === 'operation' && op.run.header.task === 'first-light' && op.run.header.assist === 'acro', 'header names the operation and the assist');
  check(names.includes('crash:ground') || names.some((n) => n.startsWith('crash:')), 'the crash and its cause are noted');
  check(names.filter((n) => n === 'spawn').length >= 2, 'the fresh drone is recorded');
  check(op.err === 0, `through a crash and a fresh drone, flown again it is still exact (difference ${op.err})`);

  console.log(errors.length ? `page errors: ${JSON.stringify(errors)}` : 'no page errors');
  console.log(failures.length || errors.length ? `FAILED: ${failures.join(' | ')}` : 'PASS');
  await browser.close();
  process.exit(failures.length || errors.length ? 1 : 0);
})();
