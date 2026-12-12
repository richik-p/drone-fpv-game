// Keyboard-only flight in the real game: arm, take off, cycle the cameras, land, disarm.
// Also screenshots the "bad video" lesson's link noise.
// usage: node tools/keyboard-test.cjs <out-dir>
const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  const [, , outDir = 'shots'] = process.argv;
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.addInitScript(() => {
    try {
      localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: 'low', autoQuality: false, freeAssist: 'acro', schema: 2 }));
      // Automated checks go past the pilot-name gate and send nothing.
      localStorage.setItem('sticktime.nogate', '1');
    } catch {}
  });
  const t0 = Date.now();
  const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  const quad = () => page.evaluate(() => window.__sticktime.debugQuad);
  const state = () => page.evaluate(() => window.__sticktime.debugState);

  await page.goto((process.env.BASE_URL || 'http://127.0.0.1:5173/'), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(2000);
  await page.click('.nav .btn:has-text("Free flight")');
  await page.waitForTimeout(800);
  await page.click('.actions .btn.primary');
  await page.waitForTimeout(2500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  console.log(`${stamp()} armed: ${JSON.stringify(await state())}`);

  // A keyboard pilot inside the page: taps W and S to hold a height, the only way a keyboard can.
  // It keeps flying while screenshots are taken.
  await page.evaluate(() => {
    const kb = { alt: 3, on: true, held: '' };
    window.__kb = kb;
    const press = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true }));
    const hold = (code) => {
      if (kb.held === code) return;
      if (kb.held) press(kb.held, false);
      kb.held = code;
      if (code) press(code, true);
    };
    const tick = () => {
      if (!kb.on) {
        hold('');
        return;
      }
      const q = window.__sticktime.debugQuad;
      const want = Math.max(-0.7, Math.min(1.0, 0.8 * (kb.alt - q.agl)));
      hold(q.vy < want ? 'KeyW' : 'KeyS');
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const waitFor = async (test, limit) => {
    for (let i = 0; i < limit; i++) {
      if (test(await quad())) return true;
      await page.waitForTimeout(250);
    }
    return false;
  };
  const up = await waitFor((q) => Math.abs(q.agl - 3) < 0.5 && Math.abs(q.vy) < 0.6, 160);
  console.log(`${stamp()} holding 3 m: ${up} ${JSON.stringify(await quad())}`);
  await page.screenshot({ path: `${outDir}/k1-fpv.png` });
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${outDir}/k2-chase.png` });
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${outDir}/k3-los.png` });
  await page.keyboard.press('KeyC');
  console.log(`${stamp()} after camera cycle: ${JSON.stringify(await state())} ${JSON.stringify(await quad())}`);
  await page.evaluate(() => (window.__kb.alt = -1));
  const down = await waitFor((q) => q.onGround, 240);
  await page.evaluate(() => (window.__kb.on = false));
  await page.waitForTimeout(300);
  console.log(`${stamp()} touched down: ${down} ${JSON.stringify(await state())} ${JSON.stringify(await quad())}`);
  await page.keyboard.press('KeyX');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  console.log(`${stamp()} after disarm: ${JSON.stringify(await state())}`);
  await page.screenshot({ path: `${outDir}/k4-landed.png` });

  await page.evaluate(() => window.__sticktime.debugStart('bad-video'));
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${outDir}/k5-bad-video.png` });
  console.log('--- console');
  for (const l of logs.filter((x) => !/ReadPixels|vite/.test(x)).slice(0, 40)) console.log(l);
  await browser.close();
})();
