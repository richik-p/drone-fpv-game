// The plan screen, in the real game: the suggested route and what it costs, adding and removing points on
// the map, another launch pad, the height and the turn-back call; then the flight from the chosen pad with
// the small map, the plan in the recording, and plan against flown on the debrief.
// usage: node tools/plan-test.cjs <output-dir>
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
  const state = () => g(() => window.__sticktime.debugPlanState);

  // ----- from the briefing to the plan
  await g(() => window.__sticktime.debugBriefing('courier'));
  await page.waitForTimeout(600);
  const button = page.getByRole('button', { name: /plan the flight/i });
  check((await button.count()) === 1, 'the briefing offers to plan the flight');
  await button.click();
  await page.waitForTimeout(900);
  check((await g(() => window.__sticktime.debugState.state)) === 'plan', 'which opens the plan screen');
  let s = await state();
  check(s.plan.waypoints.length === 3 && s.stats.length > 300, `it starts with a suggested route: ${s.plan.waypoints.length} points, ${Math.round(s.stats.length)} m, ${Math.round(s.stats.seconds)} s, ${Math.round(s.stats.battery * 100)} % of the battery`);
  const figures = await page.locator('.plan-figures').innerText();
  check(/Length/.test(figures) && /Battery/.test(figures) && /In view/.test(figures), `and says what it costs (${figures.replace(/\s+/g, ' ')})`);
  const notes0 = await page.locator('.plan-notes').innerText();
  console.log(`     notes: ${notes0.replace(/\n+/g, ' | ')}`);
  await page.screenshot({ path: `${out}/plan-suggested.png` });

  // ----- a point added by a click, moved by a drag, removed by a double-click
  const map = page.locator('canvas.planmap');
  const box = await map.boundingBox();
  const before = s.stats.length;
  await page.mouse.click(box.x + box.width * 0.82, box.y + box.height * 0.2);
  await page.waitForTimeout(300);
  s = await state();
  check(s.plan.waypoints.length === 4 && s.stats.length > before + 20, `a click on the map adds a point (${s.plan.waypoints.length} points, ${Math.round(s.stats.length)} m)`);
  const longer = s.stats.length;
  await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  s = await state();
  check(s.plan.waypoints.length === 4 && Math.abs(s.stats.length - longer) > 10, `dragging it moves it (${Math.round(longer)} m became ${Math.round(s.stats.length)} m)`);
  await page.mouse.dblclick(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await page.waitForTimeout(300);
  s = await state();
  check(s.plan.waypoints.length === 3 && Math.abs(s.stats.length - before) < 1, 'and a double-click takes it out again');

  // ----- height, the call home, another pad
  const seenLow = s.stats.seen.reduce((a, b) => a + b, 0);
  await page.locator('.plan-right .seg').first().getByRole('radio', { name: '40 m' }).click();
  await page.waitForTimeout(300);
  s = await state();
  const seenHigh = s.stats.seen.reduce((a, b) => a + b, 0);
  check(s.plan.height === 40 && seenHigh >= seenLow, `planned higher, a sentry sees more of it (${seenLow.toFixed(1)} s at 6 m, ${seenHigh.toFixed(1)} s at 40 m)`);
  await page.screenshot({ path: `${out}/plan-high.png` });
  await page.locator('.plan-right .seg').first().getByRole('radio', { name: '6 m', exact: true }).click();
  await page.getByRole('radio', { name: '40 %' }).click();
  const home = s.launch;
  await page.locator('.plan-pads .pad').nth(1).click();
  await page.waitForTimeout(500);
  s = await state();
  check(s.plan.launch === 1 && s.plan.bingo === 0.4 && Math.hypot(s.launch.x - home.x, s.launch.z - home.z) > 50, `another pad can be chosen (${(await page.locator('.plan-pads .pad.on').innerText()).trim()})`);
  const last = s.plan.waypoints[s.plan.waypoints.length - 1];
  check(Math.hypot(last.x - s.launch.x, last.z - s.launch.z) < 1, 'and the way home now ends on it');
  await page.screenshot({ path: `${out}/plan-other-pad.png` });
  const stored = await g(() => JSON.parse(localStorage.getItem('sticktime.plans.v1') || '{}'));
  check(stored.courier && stored.courier.launch === 1 && stored.courier.bingo === 0.4, 'the plan is kept for next time');

  // ----- launch: from that pad, with the small map, and the plan in the recording
  await page.getByRole('button', { name: /^launch/i }).click();
  await waitFor(async () => (await g(() => window.__sticktime.debugState.state)) === 'flying', 20);
  await page.waitForTimeout(900);
  const q = await g(() => window.__sticktime.debugQuad);
  check(Math.hypot(q.x - s.launch.x, q.z - s.launch.z) < 1, `the drone is on the chosen pad (${q.x.toFixed(0)}, ${q.z.toFixed(0)})`);
  check(await page.locator('.minimap').isVisible(), 'the small map is on the flight display');
  const header = await g(() => window.__sticktime.debugRun.header);
  check(header.plan && header.plan.pad === 1 && header.plan.waypoints.length === 3 && header.plan.bingo === 0.4, `the recording holds the plan (pad ${header.plan && header.plan.pad}, ${header.plan && header.plan.waypoints.length} points, call home at ${header.plan && header.plan.bingo})`);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__sticktime.debugQuad.agl > 4, null, { timeout: 300000 });
  await page.keyboard.up('KeyW');
  await page.keyboard.down('ArrowUp');
  const t0 = await g(() => window.__sticktime.debugRun.header.ticks);
  await page.waitForFunction((t) => window.__sticktime.debugRun.header.ticks > t + 4000, t0, { timeout: 480000 });
  await page.keyboard.up('ArrowUp');
  await page.screenshot({ path: `${out}/plan-flying.png` });
  const err = await g(() => window.__sticktime.debugReflyError);
  check(err !== null && err <= 0.002, `launched from another pad, the flight still flies again exactly (difference ${err})`);

  // ----- the debrief: plan against flown
  await g(() => window.__sticktime.debugCallOff());
  await waitFor(async () => (await g(() => window.__sticktime.debugState.state)) === 'mdebrief', 40);
  await page.waitForTimeout(600);
  const table = await page.locator('.planned-box').innerText().catch(() => '');
  check(/Planned/i.test(table) && /Flown/i.test(table) && /Distance/i.test(table) && /In view of a sentry/i.test(table), `the debrief sets the plan beside the flight (${table.replace(/\s+/g, ' ').slice(0, 150)})`);
  await page.locator('.planned-box').scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/plan-debrief.png` });

  console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
  console.log(failures.length || errors.length ? 'FAIL' : 'PASS');
  await browser.close();
  process.exit(failures.length || errors.length ? 1 : 0);
})();
