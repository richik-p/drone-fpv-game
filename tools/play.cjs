// Smoke test of the real game in headless Chromium: menu -> briefing -> fly -> arm -> throttle -> pause.
// usage: node tools/play.cjs <out-dir> [quality] [lessonId]
const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  const [, , outDir = 'shots', quality = 'low', lessonId = ''] = process.argv;
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.addInitScript((q) => {
    try {
      if (!localStorage.getItem('sticktime.settings.v1')) localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: q }));
      // Automated checks go past the pilot-name gate and send nothing.
      localStorage.setItem('sticktime.nogate', '1');
    } catch {}
  }, quality);
  const t0 = Date.now();
  const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  const state = () => page.evaluate(() => window.__sticktime && window.__sticktime.debugState);
  const shot = async (name) => {
    await page.screenshot({ path: `${outDir}/${name}.png` });
    console.log(`${stamp()} ${name}: ${JSON.stringify(await state())}`);
  };

  await page.goto((process.env.BASE_URL || 'http://127.0.0.1:5173/'), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(4000);
  await shot('1-menu');

  if (lessonId) {
    await page.evaluate((id) => window.__sticktime.debugStart(id), lessonId);
  } else {
    await page.click('.nav .btn.primary');
    await page.waitForTimeout(1500);
    await shot('2-briefing');
    await page.click('.actions .btn.primary');
  }
  await page.waitForTimeout(5000);
  await shot('3-on-pad');

  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  await shot('4-armed');

  await page.keyboard.down('KeyW');
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(700);
    const s = await state();
    if (s && s.agl > 1.2) break;
  }
  await page.keyboard.up('KeyW');
  await shot('5-airborne');
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(3000);
  await page.keyboard.up('ArrowUp');
  await shot('6-forward');

  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  await shot('7-paused');

  console.log('--- console');
  for (const l of logs.slice(0, 60)) console.log(l);
  await browser.close();
})();
