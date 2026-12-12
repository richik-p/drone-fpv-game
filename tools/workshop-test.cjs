// The workshop loop, end to end, in a real browser: open it from the title, find parts locked for a new pilot,
// fit parts once they are open, test-fly the build, and check what was recorded, what re-flies and what was earned.
// usage: node tools/workshop-test.cjs <output-dir>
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
  const state = () => g(() => window.__sticktime.debugState.state);
  const build = () => g(() => window.__sticktime.debugEquip({}));
  /** Open a slot from the list in the left dock, by its name. */
  const openSlot = async (name) => {
    if ((await page.locator('.ws-card').count()) > 0) await page.keyboard.press('Escape');
    await page.locator('.ws-slot', { hasText: name }).first().click();
    await page.waitForSelector('.ws-card');
  };
  const card = (name) => page.locator('.ws-card', { hasText: name }).first();

  // ----- 1. A new pilot: the workshop is on the title screen, and almost everything is locked.
  const title = await page.locator('.screen.title').innerText();
  check(/workshop/i.test(title) && /freestyle 5/i.test(title), 'the title screen offers the workshop and names what is on the bench');
  await page.getByRole('button', { name: /Workshop/ }).first().click();
  await page.waitForSelector('.screen.workshop .ws-slot');
  check((await state()) === 'workshop', 'the button opens the workshop');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/01-new-pilot.png` });
  check(/Level 1 of 12/.test(await page.locator('.ws-top').innerText()), 'a new pilot starts at level 1 of 12');
  await openSlot('Battery');
  const lockedCount = await page.locator('.ws-card.locked').count();
  check(lockedCount >= 4, `a new pilot finds the other batteries locked (${lockedCount} locked cards)`);
  await page.locator('.ws-card.locked').first().click({ force: true });
  await page.waitForTimeout(250);
  check((await build()).code === 'freestyle5', 'clicking a locked part fits nothing: the build is still stock');
  const lockedText = await page.locator('.ws-card.locked').first().innerText();
  check(/level \d+/i.test(lockedText) && /[+−]/.test(lockedText), 'a locked card still says its level and what it would change');
  await page.screenshot({ path: `${out}/02-locked.png` });

  // ----- 2. One level: the guided first flight's worth of experience opens the 4S pack.
  const award = await g(() => window.__sticktime.debugAward(100));
  check(award.levelAfter === 2 && award.unlocked.some((u) => u.id === 'b4s-1500'), `100 experience is level 2 and opens ${award.unlocked.map((u) => u.name).join(', ')}`);

  // ----- 3. Everything open: fit a calm, protected build with a GPS.
  await g(() => window.__sticktime.debugWorkshop('freestyle5', 5000));
  await page.waitForSelector('.screen.workshop .ws-slot');
  const hot = await page.locator('.ws-right').innerText();
  check(/Hot/i.test(hot), 'the stock five-inch reads as hot');
  await openSlot('Battery');
  await card('4S · 1500 mAh').hover();
  await page.waitForTimeout(250);
  const preview = await page.locator('.ws-right').innerText();
  check(/Calm/i.test(preview) && /[+−]\d/.test(preview), 'hovering the 4S pack previews a calm aircraft, with the changes on the figures');
  await page.screenshot({ path: `${out}/03-preview.png` });
  await card('4S · 1500 mAh').click();
  await openSlot('Protection');
  await card('Prop guards').click();
  await openSlot('Avionics');
  await card('GPS').click();
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.mouse.move(640, 300);
  await page.waitForTimeout(900);
  const fitted = await build();
  check(fitted.parts.battery === 'b4s-1500' && fitted.parts.guard === 'guard-props' && fitted.parts.avionics === 'av-gps', `fitted by clicking cards: ${fitted.parts.battery}, ${fitted.parts.guard}, ${fitted.parts.avionics}`);
  check(fitted.code !== 'freestyle5' && fitted.posHold === true, `the build has its own code (${fitted.code}) and position hold`);
  check(/Calm/i.test(await page.locator('.ws-right').innerText()), 'the bench now reads calm');
  await page.screenshot({ path: `${out}/04-built.png` });

  // The build survives a reload.
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(800);
  await page.addStyleTag({ content: '.perf{display:none!important}' });
  check((await build()).code === fitted.code, 'after a reload the build is still on the bench');

  // ----- 4. Test flight: the build is what flies, and what is recorded.
  await g(() => window.__sticktime.debugWorkshop());
  await page.waitForSelector('.screen.workshop .ws-slot');
  await page.getByRole('button', { name: /Test flight/ }).click();
  await page.waitForFunction(() => window.__sticktime.debugState.state === 'flying', null, { timeout: 60000 });
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__sticktime.debugQuad.agl > 3, null, { timeout: 240000 });
  await page.keyboard.up('KeyW');
  const start = await g(() => window.__sticktime.debugQuad);
  await page.keyboard.down('ArrowUp');
  await page.waitForFunction((s) => Math.hypot(window.__sticktime.debugQuad.x - s.x, window.__sticktime.debugQuad.z - s.z) > 14, start, { timeout: 240000 });
  await page.keyboard.up('ArrowUp');
  await page.screenshot({ path: `${out}/05-flying.png` });
  // Let go: with a GPS on the Easy assist it stops and stays. Time here is the simulation's, which a software renderer runs slowly.
  const ticks = () => g(() => window.__sticktime.debugRun.header.ticks);
  const t0 = await ticks();
  await page.waitForFunction((t) => window.__sticktime.debugRun.header.ticks > t + 5000, t0, { timeout: 480000 });
  const a = await g(() => window.__sticktime.debugQuad);
  const t1 = await ticks();
  await page.waitForFunction((t) => window.__sticktime.debugRun.header.ticks > t + 2000, t1, { timeout: 480000 });
  const b = await g(() => window.__sticktime.debugQuad);
  const drift = Math.hypot(b.x - a.x, b.z - a.z);
  check(drift < 0.5 && b.agl > 1.5, `stick let go: two seconds later it has moved ${drift.toFixed(2)} m and is still ${b.agl.toFixed(1)} m up`);

  const run = await g(() => window.__sticktime.debugRun);
  check(run.header.quad === fitted.code && run.header.build && run.header.build.airframe === 'freestyle5', `the recording names the build: quad ${run.header.quad}`);
  check(run.header.build.parts.guard === 'guard-props' && Math.abs(run.header.build.params.mass - fitted.mass) < 1e-9 && run.header.build.params.battery.cells === 4, `and carries its parts and its numbers (${(run.header.build.params.mass * 1000).toFixed(0)} g, 4 cells)`);
  check(run.header.controller.posHold === true && run.header.controller.altHold === true, 'the controller settings recorded include position hold');
  const err = await g(() => window.__sticktime.debugReflyError);
  check(err !== null && err <= 0.002, `flown again from its controls on the stored numbers, it ends where the live flight is (difference ${err})`);

  // ----- 5. End the flight: the airframe earned experience, and the next screen says so.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__sticktime.debugState.state === 'paused', null, { timeout: 60000 });
  await page.locator('.screen .btn.quiet').last().click();
  await page.waitForTimeout(600);
  const earned = await g(() => window.__sticktime.debugLastAward);
  check(earned && earned.gained > 0 && earned.airframe === 'freestyle5', `free flight earned the airframe ${earned ? earned.gained : 0} experience`);
  check((await state()) === 'workshop', 'a test flight ends back in the workshop');
  await page.screenshot({ path: `${out}/06-back-on-the-bench.png` });
  // The free flight screen names the build and says what the last flight earned.
  await page.getByRole('button', { name: /^Back/ }).first().click();
  await page.waitForSelector('.screen.title');
  await page.getByRole('button', { name: /Free flight/ }).first().click();
  await page.waitForSelector('.aircraft');
  check(/freestyle 5/i.test(await page.locator('.aircraft').innerText()), 'the free flight screen names the build that will fly');
  check((await page.locator('.xp-panel').count()) === 1, 'and shows what the last flight earned');
  await page.screenshot({ path: `${out}/06-free-flight-screen.png` });

  // ----- 6. Operations fly the build; the guided first flight and the school do not.
  await g(() => window.__sticktime.debugStart('first-light'));
  await page.waitForTimeout(500);
  const op = await g(() => window.__sticktime.debugRun.header);
  check(op.kind === 'operation' && op.quad === fitted.code && !!op.build, `an operation is flown on the build (${op.quad})`);
  await g(() => window.__sticktime.debugStart('basic'));
  await page.waitForTimeout(500);
  const tut = await g(() => window.__sticktime.debugRun.header);
  check(tut.quad === 'freestyle5' && !tut.build, 'the guided first flight is on the reference five-inch');
  await g(() => window.__sticktime.debugStart('first-hop'));
  await page.waitForTimeout(500);
  const lesson = await g(() => window.__sticktime.debugRun.header);
  check(lesson.kind === 'lesson' && lesson.quad === 'freestyle5' && !lesson.build, 'a lesson is on the reference five-inch');

  // ----- 7. The briefing names the aircraft and offers the workshop.
  await g(() => window.__sticktime.debugBriefing && window.__sticktime.debugBriefing('roadblock'));
  await page.waitForTimeout(500);
  const brief = (await page.locator('.aircraft').count()) > 0 ? await page.locator('.aircraft').innerText() : '';
  check(/freestyle 5/i.test(brief) && /workshop/i.test(brief), 'the briefing names the build and offers the workshop');
  check(/picture is clear to/i.test(brief), 'and says so when the build is short of picture range for the operation');
  await page.screenshot({ path: `${out}/07-briefing.png` });

  // ----- 8. The study link: the lab pins a pilot to the stock five-inch, whatever is on the bench.
  const base = process.env.BASE_URL || 'http://127.0.0.1:5173/';
  const open = async (query) => {
    await page.goto(base + query, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
    await page.waitForTimeout(900);
    await page.addStyleTag({ content: '.perf{display:none!important}' });
  };
  await open('?study=stock');
  check((await build()).code === fitted.code, 'the pilot still has a built drone saved on the bench');
  const studyTitle = await page.locator('.screen.title').innerText();
  check(!/workshop/i.test(studyTitle) && /study flights/i.test(studyTitle), 'with the study link the title has no workshop and says these are study flights');
  await page.screenshot({ path: `${out}/08-study-title.png` });
  await g(() => window.__sticktime.debugStart(null));
  await page.waitForTimeout(500);
  const pinnedFree = await g(() => window.__sticktime.debugRun.header);
  check(pinnedFree.quad === 'freestyle5' && pinnedFree.study === 'stock' && pinnedFree.build.params.battery.cells === 6, `a free flight is on the stock five-inch and the recording says it is a study flight (quad ${pinnedFree.quad}, study ${pinnedFree.study})`);
  await g(() => window.__sticktime.debugStart('first-light'));
  await page.waitForTimeout(500);
  const pinnedOp = await g(() => window.__sticktime.debugRun.header);
  check(pinnedOp.quad === 'freestyle5' && pinnedOp.study === 'stock', 'so is an operation');
  await g(() => window.__sticktime.debugWorkshop());
  await page.waitForTimeout(400);
  check((await state()) !== 'workshop', 'the workshop cannot be opened');
  // The setting stays without the link, and the other link undoes it.
  await open('');
  await g(() => window.__sticktime.debugStart(null));
  await page.waitForTimeout(500);
  check((await g(() => window.__sticktime.debugRun.header.study)) === 'stock', 'it stays set when the game is opened again without the link');
  await open('?study=off');
  await g(() => window.__sticktime.debugStart(null));
  await page.waitForTimeout(500);
  const freed = await g(() => window.__sticktime.debugRun.header);
  check(freed.quad === fitted.code && freed.study === undefined, `?study=off gives the pilot their own build back (${freed.quad})`);
  await g(() => window.__sticktime.debugWorkshop());
  await page.waitForTimeout(400);
  check((await state()) === 'workshop', 'and the workshop opens again');

  console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
  if (errors.length) failures.push('page errors');
  console.log(failures.length ? `FAILED (${failures.length}):\n - ${failures.join('\n - ')}` : 'PASS');
  await browser.close();
  process.exit(failures.length ? 1 : 0);
})();
