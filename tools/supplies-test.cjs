// Supplies have weight, in the real game: the briefing says what is carried, the drone is loaded on the pad,
// the recording holds the load, and a loaded flight flown again from its controls is the same flight.
// usage: node tools/supplies-test.cjs <output-dir>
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

  // ----- the briefing
  await g(() => window.__sticktime.debugBriefing('courier'));
  await page.waitForTimeout(600);
  const brief = await page.locator('.screen .card').innerText();
  const said = /(\d+) g of supplies to carry/i.exec(brief);
  check(!!said, `the briefing says what is to be carried (${said ? said[1] + ' g' : 'nothing found'})`);
  await page.screenshot({ path: `${out}/supplies-briefing.png` });

  // ----- on the pad, then in the air
  await g(() => window.__sticktime.debugStart('courier'));
  await page.waitForTimeout(900);
  const pad = await g(() => window.__sticktime.debugQuad);
  check(said && Math.abs(pad.load * 1000 - Number(said[1])) < 1, `the drone on the pad carries it (${Math.round(pad.load * 1000)} g)`);
  const hudLoad = /LOAD (\d+) g/.exec(await page.locator('body').innerText());
  check(said && hudLoad && hudLoad[1] === said[1], `the flight display says what is on board (${hudLoad ? hudLoad[0] : 'nothing found'})`);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__sticktime.debugQuad.agl > 3, null, { timeout: 300000 });
  await page.keyboard.up('KeyW');
  const t0 = await g(() => window.__sticktime.debugRun.header.ticks);
  await page.keyboard.down('ArrowUp');
  await page.waitForFunction((t) => window.__sticktime.debugRun.header.ticks > t + 3000, t0, { timeout: 480000 });
  await page.keyboard.up('ArrowUp');
  const air = await g(() => ({ ...window.__sticktime.debugQuad, ...window.__sticktime.debugState }));
  check(!air.crashed && air.agl > 1.5, `loaded, it climbs and flies on the Easy assist (${air.agl.toFixed(1)} m up)`);
  const run = await g(() => window.__sticktime.debugRun);
  const loads = run.events.filter((e) => e.type === 'load');
  check(loads.length === 1 && Math.abs(loads[0].kg - pad.load) < 1e-9, `the recording holds the load (${loads.map((e) => `${Math.round(e.kg * 1000)} g at tick ${e.tick}`).join(', ')})`);
  const err = await g(() => window.__sticktime.debugReflyError);
  check(err !== null && err <= 0.002, `flown again from its controls, loaded, it ends where the live flight is (difference ${err})`);

  // ----- an operation without supplies carries nothing
  await g(() => window.__sticktime.debugStart('first-light'));
  await page.waitForTimeout(900);
  const none = await g(() => window.__sticktime.debugQuad);
  check(none.load === 0, 'an operation with nothing to deliver carries nothing');

  console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
  if (errors.length) failures.push('page errors');
  console.log(failures.length ? `FAILED (${failures.length}):\n - ${failures.join('\n - ')}` : 'PASS');
  await browser.close();
  process.exit(failures.length ? 1 : 0);
})();
