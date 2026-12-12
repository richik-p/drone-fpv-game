// Fly the first lesson through the real game loop with a scripted pilot, and check that
// the run is scored and the debrief appears. Also screenshots the other menu screens.
// usage: node tools/fly-lesson.cjs <out-dir>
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
      localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: 'low', autoQuality: false }));
      // Automated checks go past the pilot-name gate and send nothing.
      localStorage.setItem('sticktime.nogate', '1');
    } catch {}
  });
  const t0 = Date.now();
  const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  await page.goto((process.env.BASE_URL || 'http://127.0.0.1:5173/'), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(2500);

  // ---- menu screens
  const screenState = () => page.evaluate(() => window.__sticktime.debugState.state);
  // Open a screen from the title by its button, screenshot it, and press Esc until the title is back.
  const open = async (labels, name) => {
    for (const label of labels) {
      await page.click(`.screen .btn:has-text("${label}")`);
      await page.waitForTimeout(900);
    }
    await page.screenshot({ path: `${outDir}/${name}.png` });
    console.log(`${stamp()} ${name} (${await screenState()})`);
    for (let i = 0; i < 3 && (await screenState()) !== 'menu'; i++) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(700);
    }
    if ((await screenState()) !== 'menu') console.log(`${stamp()} FAILED to return to the title from ${name}`);
  };
  await page.screenshot({ path: `${outDir}/m0-title.png` });
  await open(['Free flight'], 'm1-free');
  await open(['Controller'], 'm2-setup');
  await open(['Settings'], 'm3-settings');
  await open(['Flight school', 'Before your first real pack'], 'm4-checklist');
  await open(['Operations'], 'm7-operations');
  await open(['Flight school'], 'm8-school');
  await open(['How it works'], 'm9-info');

  // ---- fly "first hop" with a scripted pilot
  await page.evaluate(() => {
    const g = window.__sticktime;
    g.debugStart('first-hop');
    const s = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
    g.debugSticks = s;
    let phase = 'wait';
    let t = 0;
    let last = performance.now();
    window.__pilot = { phase };
    const tick = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      t += dt;
      const q = g.debugQuad;
      let target = null;
      if (phase === 'wait' && t > 1) {
        g.debugArm(true);
        phase = 'climb';
        t = 0;
      } else if (phase === 'climb') {
        target = 0.9;
        if (t > 9) {
          phase = 'descend';
          t = 0;
        }
      } else if (phase === 'descend') {
        target = Math.max(-0.2, 0.9 - t * 0.25);
        if (q.onGround && t > 2) {
          phase = 'rest';
          t = 0;
        }
      } else if (phase === 'rest') {
        s.throttle = 0;
        if (t > 2.5) {
          g.debugArm(false);
          phase = 'done';
        }
      }
      if (target !== null) s.throttle = Math.max(0, Math.min(0.7, 0.3 + 0.35 * (target - q.agl) - 0.22 * q.vy));
      window.__pilot.phase = phase;
      if (phase !== 'done') requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  let state = null;
  for (let i = 0; i < 140; i++) {
    await page.waitForTimeout(1000);
    state = await page.evaluate(() => ({ ...window.__sticktime.debugState, pilot: window.__pilot.phase, q: window.__sticktime.debugQuad }));
    if (i % 6 === 0) console.log(`${stamp()} ${JSON.stringify(state)}`);
    if (state.state === 'debrief') break;
  }
  const result = await page.evaluate(() => window.__sticktime.debugResult);
  console.log(`${stamp()} final state ${state && state.state}`);
  console.log(JSON.stringify(result, null, 1).slice(0, 1800));
  await page.screenshot({ path: `${outDir}/m5-debrief.png` });
  const stored = await page.evaluate(() => localStorage.getItem('sticktime.progress.v1'));
  console.log('stored progress:', stored);
  // ---- second attempt: stay on the pad and watch the ghost of the first run lift off
  await page.evaluate(() => {
    const g = window.__sticktime;
    g.debugStart('first-hop');
    g.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
  });
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__sticktime.debugArm(true));
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(9000);
  await page.screenshot({ path: `${outDir}/m6-ghost.png` });
  console.log(`${stamp()} ghost run: ${JSON.stringify(await page.evaluate(() => window.__sticktime.debugState))}`);
  console.log('--- console');
  for (const l of logs.filter((x) => !/ReadPixels|vite/.test(x)).slice(0, 40)) console.log(l);
  await browser.close();
})();
