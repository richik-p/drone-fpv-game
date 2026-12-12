// Cut scenes, in the real game: the launch scene the first time an operation is launched (a title, the
// route, the drone on its pad) and not on a retry; skipping one; a lost drone seen from outside; and the
// ending scene played over the recording. The simulation must not run during any of it.
// usage: node tools/scene-test.cjs <output-dir>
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
      // Scenes on: they are what is being looked at.
      if (!localStorage.getItem('sticktime.settings.v1')) localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: true, quality: 'low', autoQuality: false, schema: 2, opsAssist: 'easy', freeAssist: 'easy' }));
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
      await page.waitForTimeout(200);
    }
    return false;
  };
  const state = () => g(() => window.__sticktime.debugState.state);

  // ----- the launch scene
  await g(() => window.__sticktime.debugBriefing('first-light'));
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /^launch/i }).click();
  await page.waitForTimeout(700);
  const sc = await g(() => window.__sticktime.debugScene);
  check((await state()) === 'scene' && sc && sc.kind === 'launch', `launching an operation for the first time plays a scene (${sc ? sc.shots.map((s) => s.kind).join(', ') : 'none'}; ${sc ? sc.seconds.toFixed(1) : 0} s)`);
  check(sc && sc.shots[0].title === 'First Light' && sc.shots.some((s) => s.kind === 'path') && sc.shots[sc.shots.length - 1].kind === 'orbit', 'a title over the place, the route, then the drone on its pad');
  const title = await page.locator('.cine-card').innerText().catch(() => '');
  check(/act 1/i.test(title) && /first light/i.test(title), `the title card says the act and the operation (${title.replace(/\s+/g, ' ')})`);
  check(await page.locator('.hud').first().isHidden().catch(() => true), 'the flight display is out of the way');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/scene-1-title.png` });
  // (The renderer here is software and far slower than real time on a wide view: follow the scene, not the clock.)
  const shotIs = (n) => waitFor(async () => {
    const d = await g(() => window.__sticktime.debugScene);
    return !d || d.shot >= n;
  }, 240);
  await shotIs(1);
  await page.waitForTimeout(2500);
  const caption = await page.locator('.cine-caption').innerText().catch(() => '');
  check(/route/i.test(caption), `the second shot is labelled (${caption})`);
  await page.screenshot({ path: `${out}/scene-2-route.png` });
  await shotIs(2);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/scene-3-pad.png` });
  const flying = await waitFor(async () => (await state()) === 'flying', 240);
  check(flying, 'then the flight begins');
  const ticks = await g(() => window.__sticktime.debugRun.header.ticks);
  const st = await g(() => window.__sticktime.debugState);
  check(ticks < 400 && !st.armed, `and nothing was flown while the scene played (${ticks} ticks recorded, motors off)`);
  check(await page.locator('.cine').isHidden(), 'the bars are gone');

  // ----- a retry goes straight to the pad
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(900);
  check((await state()) === 'flying' && (await g(() => window.__sticktime.debugScene)) === null, 'starting it again does not play the scene again');

  // ----- skipping
  await g(() => window.__sticktime.debugBriefing('courier'));
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /^launch/i }).click();
  await page.waitForTimeout(900);
  check((await state()) === 'scene', 'another operation has its own scene');
  await page.keyboard.press('Enter');
  const skipped = await waitFor(async () => (await state()) === 'flying', 3);
  check(skipped, 'and Enter skips it');
  await page.waitForTimeout(500);
  check((await g(() => window.__sticktime.debugState.armed)) === false, 'without also starting the motors');

  // ----- a lost drone, from outside
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__sticktime.debugQuad.agl > 4, null, { timeout: 300000 });
  await page.keyboard.up('KeyW');
  const post = await g(() => window.__sticktime.debugMission.lookouts[0]);
  await g((p) => {
    window.__sticktime.debugTeleport(p.x + 40, 25, p.z, 0);
    window.__sticktime.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
  }, post);
  const lost = await waitFor(async () => (await g(() => window.__sticktime.debugMission.awaiting)) === true, 90);
  check(lost, 'left in a sentry\'s view, the drone is shot down');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/scene-4-lost.png` });
  const back = await waitFor(async () => (await g(() => window.__sticktime.debugMission.awaiting)) === false, 120);
  check(back, 'and a fresh one is put down after a moment');

  // ----- the ending scene, over the recording
  await g(() => window.__sticktime.debugStart('first-light'));
  await page.waitForTimeout(800);
  await g(() => (window.__sticktime.debugSticks = null));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__sticktime.debugQuad.agl > 4.5, null, { timeout: 300000 });
  await page.keyboard.up('KeyW');
  await page.keyboard.down('ArrowUp');
  const passed = await waitFor(async () => (await g(() => window.__sticktime.debugRun.events.some((e) => e.type === 'note' && e.name === 'checkpoint'))), 240);
  // On for a second and a half of flight past it (of the game's time: this renderer is far slower than real time).
  await page.waitForFunction(() => {
    const r = window.__sticktime.debugRun;
    const cp = r.events.find((e) => e.type === 'note' && e.name === 'checkpoint');
    return cp && r.header.ticks > cp.tick + 1500;
  }, null, { timeout: 300000 });
  await page.keyboard.up('ArrowUp');
  check(passed, 'a marker is flown through');
  const before = await g(() => window.__sticktime.debugRun.header.ticks);
  const shots = await g(() => window.__sticktime.debugEnding());
  await page.waitForTimeout(900);
  const end = await g(() => window.__sticktime.debugScene);
  check(shots >= 1 && end && end.kind === 'ending' && /marker 1 at \d+ km\/h/i.test(end.shots[0].caption || ''), `the ending scene shows it again from outside (${end ? end.shots.map((s) => s.caption).join('; ') : 'nothing'})`);
  await page.waitForTimeout(1300);
  await page.screenshot({ path: `${out}/scene-5-ending.png` });
  const over = await waitFor(async () => (await state()) !== 'scene', 120);
  check(over, 'and ends by itself');

  console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
  console.log(failures.length || errors.length ? 'FAIL' : 'PASS');
  await browser.close();
  process.exit(failures.length || errors.length ? 1 : 0);
})();
