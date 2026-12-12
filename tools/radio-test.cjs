// Drive the controller-setup wizard and a short flight with a fake radio injected through
// navigator.getGamepads. The fake reports axes in the order roll, pitch, throttle, yaw, switch,
// with pitch negative when pushed forward and a throttle that rests at the bottom.
// usage: node tools/radio-test.cjs <out-dir>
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
    const pad = {
      id: 'Fake Radio TX16 Joystick (Vendor: 1209 Product: 4f54)',
      index: 0,
      connected: true,
      mapping: '',
      timestamp: 0,
      axes: [0, 0, -1, 0, -1, 0, 0, 0],
      buttons: Array.from({ length: 24 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    window.__pad = pad;
    window.__sweep = false;
    navigator.getGamepads = () => [pad, null, null, null];
    setInterval(() => {
      if (!window.__sweep) return;
      const t = performance.now() / 1000;
      pad.axes[0] = Math.sin(t * 5);
      pad.axes[1] = Math.cos(t * 5);
      pad.axes[2] = Math.sin(t * 4);
      pad.axes[3] = Math.cos(t * 4);
    }, 8);
  });
  const t0 = Date.now();
  const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  const axes = (a) => page.evaluate((v) => v.forEach((x, i) => (window.__pad.axes[i] = x)), a);
  const title = () => page.evaluate(() => document.querySelector('.card h2[style]')?.textContent ?? document.querySelector('.card h2')?.textContent ?? '');
  const waitTitle = async (text) => {
    for (let i = 0; i < 300; i++) {
      if ((await title()).includes(text)) return true;
      await page.waitForTimeout(100);
    }
    console.log(`${stamp()} TIMEOUT waiting for "${text}", title is "${await title()}"`);
    return false;
  };
  const REST = [0, 0, -1, 0, -1];

  await page.goto((process.env.BASE_URL || 'http://127.0.0.1:5173/'), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(2500);
  console.log(`${stamp()} menu status: ${await page.evaluate(() => document.querySelector(".chip")?.textContent)}`);
  await page.click('.util .btn:has-text("Controller")');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/r1-setup-idle.png` });
  await page.click('.actions .btn.primary');
  await page.evaluate(() => (window.__sweep = true));
  await waitTitle('Let go');
  await page.evaluate(() => (window.__sweep = false));
  await axes(REST);
  await waitTitle('throttle all the way up');
  await page.screenshot({ path: `${outDir}/r2-wizard.png` });
  await axes([0, 0, 1, 0, -1]);
  await waitTitle('yaw stick');
  await axes(REST);
  await page.waitForTimeout(400);
  await axes([0, 0, -1, 1, -1]);
  await waitTitle('pitch stick');
  await axes(REST);
  await page.waitForTimeout(400);
  await axes([0, -1, -1, 0, -1]);
  await waitTitle('roll stick');
  await axes(REST);
  await page.waitForTimeout(400);
  await axes([1, 0, -1, 0, -1]);
  await waitTitle('Flip the switch');
  await axes(REST);
  await page.waitForTimeout(400);
  await axes([0, 0, -1, 0, 1]);
  await waitTitle('Check the sticks');
  await axes([0.5, -0.5, 0, -0.5, 1]);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${outDir}/r3-check.png` });
  await axes(REST);
  await page.click('.actions .btn.primary'); // Save
  await page.waitForTimeout(600);
  const stored = await page.evaluate(() => localStorage.getItem('sticktime.inputProfiles.v1'));
  console.log(`${stamp()} saved profile: ${stored}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  console.log(`${stamp()} menu status: ${await page.evaluate(() => document.querySelector(".chip")?.textContent)}`);

  // ---- fly with the radio: switch must be cycled, throttle low to arm
  await page.evaluate(() => window.__sticktime.debugStart(null));
  await page.waitForTimeout(1500);
  await axes([0, 0, 0, 0, 1]); // switch on with throttle at half: must refuse
  await page.waitForTimeout(700);
  console.log(`${stamp()} arm with throttle up -> ${JSON.stringify(await page.evaluate(() => window.__sticktime.debugState))}`);
  console.log(`${stamp()} osd: ${await page.evaluate(() => document.querySelector('.osd.tc')?.textContent)}`);
  await axes([0, 0, -1, 0, -1]);
  await page.waitForTimeout(500);
  await axes([0, 0, -1, 0, 1]);
  await page.waitForTimeout(700);
  console.log(`${stamp()} arm with throttle low -> ${JSON.stringify(await page.evaluate(() => window.__sticktime.debugState))}`);
  await axes([0, 0, -0.1, 0, 1]); // 45 % throttle
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(500);
    if ((await page.evaluate(() => window.__sticktime.debugQuad.agl)) > 2) break;
  }
  console.log(`${stamp()} climbing -> ${JSON.stringify(await page.evaluate(() => window.__sticktime.debugQuad))}`);
  await page.screenshot({ path: `${outDir}/r4-flying.png` });
  await axes([0, 0, -1, 0, -1]); // switch off
  await page.waitForTimeout(600);
  console.log(`${stamp()} switch off -> ${JSON.stringify(await page.evaluate(() => window.__sticktime.debugState))}`);
  console.log('--- console');
  for (const l of logs.filter((x) => !/ReadPixels|vite/.test(x)).slice(0, 40)) console.log(l);
  await browser.close();
})();
