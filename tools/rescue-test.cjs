// GPS return in a real operation: a drone with a GPS is put in the middle of an operation's jammer on the Easy
// assist with nobody on the sticks. It should not be lost: it should fly itself out and hand back.
// usage: node tools/rescue-test.cjs <output-dir> [operation: needle (default, no sentry) | blackout | long-reach]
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
      if (!localStorage.getItem('sticktime.settings.v1')) localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: 'low', autoQuality: false, schema: 2, opsAssist: 'easy', freeAssist: 'easy', camera: 'chase' }));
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
  const mission = () => g(() => window.__sticktime.debugMission);
  const quad = () => g(() => ({ ...window.__sticktime.debugQuad, ...window.__sticktime.debugState }));
  // "needle" has a jammer and no sentry: the return on its own. "blackout" has a sentry watching its jammer.
  const OPERATION = process.argv[3] || 'needle';
  console.log(`operation: ${OPERATION}`);

  /** Start Blackout and put the drone, armed and hovering, in the middle of its jammer. Returns what the mission says of it. */
  const intoTheJammer = async (id = OPERATION) => {
    await g((op) => window.__sticktime.debugStart(op), id);
    await page.waitForTimeout(700);
    const m = await mission();
    const j = m.jammers[0];
    await g(([x, z]) => window.__sticktime.debugTeleport(x + 5, 9, z + 5, 30), [j.x, j.z]);
    return { j, launch: m.launch };
  };

  // ----- with a GPS
  await g(() => window.__sticktime.debugWorkshop('freestyle5', 5000));
  await page.waitForTimeout(400);
  const fitted = await g(() => window.__sticktime.debugEquip({ avionics: 'av-gps' }));
  check(fitted.posHold === true, 'a GPS is fitted');
  const { j, launch } = await intoTheJammer();
  await page.waitForFunction(() => window.__sticktime.debugMission.rescuing === true, null, { timeout: 480000 });
  const a = await quad();
  const m0 = await mission();
  check(m0.awaiting === false && !a.crashed, `picture gone (signal ${m0.signal.toFixed(2)}) and the drone is not lost: it is returning on its GPS`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/rescue-returning.png` });
  await page.waitForFunction(() => window.__sticktime.debugMission.rescuing === false, null, { timeout: 900000 });
  const b = await quad();
  const m1 = await mission();
  const run = await g(() => window.__sticktime.debugRun);
  const all = run.events.filter((e) => e.type === 'note').map((e) => `${e.name}${e.value !== undefined ? ':' + e.value : ''}`);
  console.log(`     notes in the recording: ${all.join(', ')}`);
  const fromJammer = Math.hypot(b.x - j.x, b.z - j.z);
  const closer = Math.hypot(a.x - launch.x, a.z - launch.z) - Math.hypot(b.x - launch.x, b.z - launch.z);
  check(!all.includes('lost:jammed'), 'the jammer did not take it');
  // The return keeps low, but the jammer of this operation stands in a sentry's field: being shot on the way out is the game working, not the return failing.
  const shot = all.includes('lost:shotDown');
  if (shot) console.log('     a sentry saw the returning drone and shot it down (the return keeps low; it does not make a drone invisible)');
  else {
    check(!b.crashed && m1.awaiting === false && b.armed, 'it hands back in the air, armed and whole');
    check(fromJammer > j.radius * 0.5 && closer > 10, `it flew itself ${closer.toFixed(0)} m nearer the pad, to ${fromJammer.toFixed(0)} m from a jammer of radius ${j.radius.toFixed(0)} m (signal ${m1.signal.toFixed(2)})`);
  }
  check(!all.includes('lost:crash'), 'it flew into nothing on the way');
  const notes = run.events.filter((e) => e.type === 'note' && e.name === 'rescue').map((e) => e.value);
  check(notes.join(',') === 'on,off', `the recording marks the stretch the drone flew itself (${notes.join(', ')})`);
  check(run.header.controller.posHold === true && run.header.build.parts.avionics === 'av-gps', 'and says it was a build with a GPS on the Easy assist');
  await page.screenshot({ path: `${out}/rescue-handed-back.png` });

  // ----- without one
  await g(() => window.__sticktime.debugWorkshop('freestyle5'));
  await page.waitForTimeout(400);
  const bare = await g(() => window.__sticktime.debugEquip({ avionics: 'av-baro' }));
  check(bare.posHold === false, 'the GPS is taken off again');
  await intoTheJammer();
  await page.waitForFunction(() => window.__sticktime.debugMission.awaiting === true || window.__sticktime.debugMission.rescuing === true, null, { timeout: 480000 });
  const m2 = await mission();
  check(m2.awaiting === true && m2.rescuing === false, 'without a GPS the same drone in the same place is lost to the jammer, as before');

  console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
  if (errors.length) failures.push('page errors');
  console.log(failures.length ? `FAILED (${failures.length}):\n - ${failures.join('\n - ')}` : 'PASS');
  await browser.close();
  process.exit(failures.length ? 1 : 0);
})();
