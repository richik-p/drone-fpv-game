// Screenshot a page of the dev server in headless Chromium.
// usage: node tools/shot.cjs <url-path> <out.png> [width] [height] [waitFrames] [deviceScaleFactor]
const { chromium } = require('playwright');

(async () => {
  const [, , path = '/scene-check.html', out = 'shot.png', w = '1280', h = '720', frames = '4', scale = '1'] = process.argv;
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: Number(w), height: Number(h) }, deviceScaleFactor: Number(scale) });
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:5173${path}`, { waitUntil: 'load', timeout: 120000 });
  try {
    await page.waitForFunction((n) => (window.__frames ?? 0) >= n, Number(frames), { timeout: 240000 });
  } catch (e) {
    logs.push(`[wait] ${e.message.split('\n')[0]}`);
  }
  await page.screenshot({ path: out });
  console.log(`saved ${out} after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const l of logs.slice(0, 40)) console.log(l);
  await browser.close();
})();
