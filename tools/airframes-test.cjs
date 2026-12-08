// Every airframe, test-flown in a real browser from the workshop: arm, climb, fly forward, let go, in third person.
// usage: node tools/airframes-test.cjs <output-dir> [airframe ...]
const { chromium } = require('playwright');
const fs = require('fs');

const ALL = ['freestyle5', 'whoop75', 'cine35', 'racer5', 'longrange7'];

(async () => {
  const out = process.argv[2] || 'shots';
  const which = process.argv.length > 3 ? process.argv.slice(3) : ALL;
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
      if (!localStorage.getItem('sticktime.settings.v1')) localStorage.setItem('sticktime.settings.v1', JSON.stringify({ quality: 'low', autoQuality: false, schema: 2, opsAssist: 'easy', freeAssist: 'easy', camera: 'chase' }));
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
  const ticks = () => g(() => window.__sticktime.debugRun.header.ticks);
  const waitTicks = async (n) => {
    const t = await ticks();
    await page.waitForFunction((t0) => window.__sticktime.debugRun.header.ticks > t0, t + n, { timeout: 600000 });
  };

  let first = true;
  for (const id of which) {
    await g(([a, xp]) => window.__sticktime.debugWorkshop(a, xp), [id, first ? 5000 : 0]);
    first = false;
    await page.waitForSelector('.screen.workshop .ws-slot');
    await page.waitForTimeout(700);
    const name = (await page.locator('.ws-tab.on .ws-tab-name').count()) > 0 ? await page.locator('.ws-tab.on .ws-tab-name').innerText() : id;
    await page.screenshot({ path: `${out}/${id}-bench.png` });
    await page.getByRole('button', { name: /Test flight/ }).click();
    await page.waitForFunction(() => window.__sticktime.debugState.state === 'flying', null, { timeout: 60000 });
    await page.waitForTimeout(600);
    const header = await g(() => window.__sticktime.debugRun.header);
    check(header.quad.startsWith(id) && header.build && header.build.airframe === id, `${name}: the test flight is on this airframe (${header.quad})`);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await page.keyboard.down('KeyW');
    let up = true;
    try {
      await page.waitForFunction(() => window.__sticktime.debugQuad.agl > 3, null, { timeout: 300000 });
    } catch {
      up = false;
    }
    await page.keyboard.up('KeyW');
    const afterClimb = await g(() => ({ ...window.__sticktime.debugQuad, ...window.__sticktime.debugState }));
    check(up && !afterClimb.crashed, `${name}: arms and climbs on the Easy assist (${afterClimb.agl.toFixed(1)} m up)`);
    if (up) {
      const a = await g(() => window.__sticktime.debugQuad);
      await page.keyboard.down('ArrowUp');
      await waitTicks(3000);
      await page.screenshot({ path: `${out}/${id}-flying.png` });
      await page.keyboard.up('ArrowUp');
      const b = await g(() => ({ ...window.__sticktime.debugQuad, ...window.__sticktime.debugState }));
      const went = Math.hypot(b.x - a.x, b.z - a.z);
      check(went > 4 && !b.crashed && b.agl > 1.5, `${name}: flies forward and holds its height (${went.toFixed(1)} m in 3 s, ${b.agl.toFixed(1)} m up)`);
      await waitTicks(2500);
      const c = await g(() => ({ ...window.__sticktime.debugQuad, ...window.__sticktime.debugState }));
      check(!c.crashed && Math.abs(c.vy) < 0.5, `${name}: let go, it settles (climbing at ${c.vy.toFixed(2)} m/s)`);
      const err = await g(() => window.__sticktime.debugReflyError);
      check(err !== null && err <= 0.002, `${name}: the recording re-flies to within ${err} m`);
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__sticktime.debugState.state === 'paused', null, { timeout: 60000 });
    await page.locator('.screen .btn.quiet').last().click();
    await page.waitForTimeout(400);
  }
  console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
  if (errors.length) failures.push('page errors');
  console.log(failures.length ? `FAILED (${failures.length}):\n - ${failures.join('\n - ')}` : 'PASS');
  await browser.close();
  process.exit(failures.length ? 1 : 0);
})();
