// Screenshot an operation with the quad placed somewhere on the map.
// usage: node tools/mission-shot.cjs <mission-id|free> <x> <agl> <z> <headingDeg> <pitchDeg> <out.png> [quality] [camera: fpv|chase|los]
const { chromium } = require('playwright');

(async () => {
  const [, , id, x, agl, z, heading, pitch, out, quality = 'high', camera = 'fpv'] = process.argv;
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  await page.addInitScript((q) => {
    try {
      localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: q, autoQuality: false, opsAssist: 'acro', freeAssist: 'acro', showSticks: false, schema: 2 }));
      // Automated checks go past the pilot-name gate and send nothing.
      localStorage.setItem('sticktime.nogate', '1');
    } catch {}
  }, quality);
  await page.goto(process.env.BASE_URL || 'http://127.0.0.1:5173/', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(1500);
  // Software rendering here is slow; the frame-rate note would be in every picture.
  await page.addStyleTag({ content: '.perf{display:none!important}' });
  await page.evaluate(
    ([mid, px, pa, pz, ph, pp]) => {
      const g = window.__sticktime;
      g.debugStart(mid === 'free' ? null : mid);
      g.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.31 };
      g.debugTeleport(px, pa, pz, ph, pp);
    },
    [id, Number(x), Number(agl), Number(z), Number(heading), Number(pitch)],
  );
  if (camera !== 'fpv') await page.keyboard.press('KeyC');
  if (camera === 'los') await page.keyboard.press('KeyC');
  // Keep putting it back so it has not drifted when the picture is taken.
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(1200);
    await page.evaluate(([px, pa, pz, ph, pp]) => window.__sticktime.debugTeleport(px, pa, pz, ph, pp), [Number(x), Number(agl), Number(z), Number(heading), Number(pitch)]);
  }
  await page.waitForTimeout(400);
  await page.screenshot({ path: out });
  console.log(`saved ${out}`);
  await browser.close();
})();
