// The radio and the cast, in the real game: the briefing as people talking, with the map ringing what a
// line is about; the strip on the flight display when somebody speaks; Kestrel calling a sentry; the last
// word on the debrief; and the lines noted in the recording.
// usage: node tools/voices-test.cjs <output-dir>
const { chromium } = require('playwright');
const fs = require('fs');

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
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.addInitScript(() => {
    try {
      if (!localStorage.getItem('sticktime.settings.v1')) localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: 'low', autoQuality: false, schema: 2, opsAssist: 'easy', freeAssist: 'easy' }));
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
  const waitFor = async (f, seconds) => {
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
      if (await f()) return true;
      await page.waitForTimeout(250);
    }
    return false;
  };

  // ----- the briefing: people, not a numbered list
  await g(() => window.__sticktime.debugBriefing('courier'));
  await page.waitForTimeout(700);
  const who = await page.locator('.orders .voice').allInnerTexts();
  check(who.length === 5 && who.some((w) => /kestrel/i.test(w)) && who.some((w) => /bench/i.test(w)) && who.some((w) => /ops/i.test(w)), `every order has its speaker (${who.join(', ')})`);
  await page.screenshot({ path: `${out}/voices-briefing.png` });
  const before = await page.locator('canvas.opmap').screenshot();
  await page.locator('.orders .order.points').nth(1).hover();
  await page.waitForTimeout(300);
  const after = await page.locator('canvas.opmap').screenshot();
  check(!before.equals(after), 'pointing at a line about the sentry post changes the map (it rings the post)');
  await page.screenshot({ path: `${out}/voices-briefing-pointing.png` });
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  const back = await page.locator('canvas.opmap').screenshot();
  check(!after.equals(back), 'and moving off it takes the ring away again');

  // ----- in the air: Ops at the start
  await g(() => window.__sticktime.debugStart('courier'));
  await page.waitForTimeout(900);
  check(await page.locator('.radio').isHidden(), 'nobody speaks before the motors start');
  await page.keyboard.press('Enter');
  await waitFor(async () => (await g(() => window.__sticktime.debugRadio.length)) > 0, 20);
  const first = (await g(() => window.__sticktime.debugRadio))[0];
  check(first && first.cue === 'launch' && first.who === 'ops' && /farm first/i.test(first.text), `Ops speaks as the motors start, with this operation's own words ("${first && first.text}")`);
  await page.waitForTimeout(250);
  const strip = await page.locator('.radio').innerText();
  check(/ops/i.test(strip) && /farm first/i.test(strip), `the strip on the flight display shows who and what (${strip.replace(/\s+/g, ' ')})`);
  await page.screenshot({ path: `${out}/voices-launch.png` });

  // ----- up, and into the view of the post at the silos: Kestrel
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__sticktime.debugQuad.agl > 4, null, { timeout: 300000 });
  await page.keyboard.up('KeyW');
  // A line has been said and noted, and the flight still flies again from its controls.
  await page.waitForTimeout(400);
  const err = await g(() => window.__sticktime.debugReflyError);
  check(err !== null && err <= 0.002, `with the radio talking, the flight still flies again exactly (difference ${err})`);
  const post = await g(() => {
    const m = window.__sticktime.debugMission;
    return m.lookouts ? m.lookouts[0] : null;
  });
  const spot = post || (await g(() => window.__sticktime.debugLookout));
  await g((p) => {
    const s = window.__sticktime;
    // Forty metres from the post, well up, in the open.
    s.debugTeleport(p.x + 40, 25, p.z, 0);
    s.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
  }, spot);
  const seen = await waitFor(async () => (await g(() => window.__sticktime.debugRadio)).some((l) => l.cue === 'spotted'), 60);
  const log = await g(() => window.__sticktime.debugRadio);
  const call = log.find((l) => l.cue === 'spotted');
  check(seen && call.who === 'kestrel' && /silos/i.test(call.text), `Kestrel calls the post that has seen the drone ("${call ? call.text : 'nothing'}")`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/voices-spotted.png` });
  // Left there, it is shot down: somebody says so, and a fresh drone is announced.
  const lost = await waitFor(async () => (await g(() => window.__sticktime.debugRadio)).some((l) => l.cue === 'lostShot'), 90);
  check(lost, 'the loss of the drone is said on the radio');
  const fresh = await waitFor(async () => (await g(() => window.__sticktime.debugRadio)).some((l) => l.cue === 'fresh' || l.cue === 'lastDrone'), 60);
  check(fresh, 'and so is the fresh one on the pad');
  const cues = (await g(() => window.__sticktime.debugRadio)).map((l) => `${l.who}:${l.cue}`);
  console.log(`     said so far: ${cues.join(' ')}`);

  // ----- the recording holds what was said
  const notes = await g(() => window.__sticktime.debugRun.events.filter((e) => e.type === 'note' && e.name === 'radio').map((e) => e.value));
  check(notes.includes('launch') && notes.includes('spotted'), `the recording notes each line as it is said (${notes.join(', ')})`);

  // ----- called off: the last word is on the debrief
  await g(() => {
    window.__sticktime.debugSticks = null;
    window.__sticktime.debugCallOff();
  });
  const done = await waitFor(async () => (await g(() => window.__sticktime.debugState.state)) === 'mdebrief', 40);
  check(done, 'the operation ends on the debrief');
  const quote = done ? await page.locator('.quote').innerText().catch(() => '') : '';
  check(/ops/i.test(quote) && quote.length > 12, `with the last word from the radio on it (${quote.replace(/\s+/g, ' ')})`);
  await page.screenshot({ path: `${out}/voices-debrief.png` });

  console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
  console.log(failures.length || errors.length ? 'FAIL' : 'PASS');
  await browser.close();
  process.exit(failures.length || errors.length ? 1 : 0);
})();
