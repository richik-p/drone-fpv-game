// Browser check of the campaign: menu, briefing with its map, then the first operation flown by
// placing the quad where each task needs it (route markers, marking targets, landing at home),
// and a strike and a sentry from a later operation.
// usage: node tools/campaign-test.cjs <out-dir>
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
      localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: 'low', autoQuality: false, opsAssist: 'acro', schema: 2 }));
      // Automated checks go past the pilot-name gate and send nothing.
      localStorage.setItem('sticktime.nogate', '1');
    } catch {}
  });
  const t0 = Date.now();
  const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  const mission = () => page.evaluate(() => window.__sticktime.debugMission);
  const brief = (m) => m && `stage ${m.stage} "${m.text}" ${m.progress} score ${m.score} drones ${m.drones} exposure ${m.exposure.toFixed(2)} signal ${m.signal.toFixed(2)}`;
  const shot = async (name) => {
    await page.screenshot({ path: `${outDir}/${name}.png` });
    console.log(`${stamp()} ${name}`);
  };
  const waitFor = async (test, seconds) => {
    for (let i = 0; i < seconds * 4; i++) {
      if (await test()) return true;
      await page.waitForTimeout(250);
    }
    return false;
  };

  await page.goto(process.env.BASE_URL || 'http://127.0.0.1:5173/', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(2500);
  await shot('c1-menu');
  await page.click('.nav .btn.primary');
  await page.waitForTimeout(1500);
  await shot('c2-briefing');
  await page.click('.actions .btn.primary');
  await page.waitForTimeout(3000);
  await shot('c3-launch');
  console.log(`${stamp()} ${brief(await mission())}`);

  // Hold the quad still wherever it is put: sticks centred, hover throttle.
  await page.evaluate(() => (window.__sticktime.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.3 }));

  // ---- route: put the quad in each marker in turn
  let m = await mission();
  for (let i = 0; i < m.gates.length; i++) {
    const g = m.gates[i];
    await page.evaluate(([x, agl, z]) => window.__sticktime.debugTeleport(x, agl, z, 0), [g.x, g.y - g.ground, g.z]);
    await waitFor(async () => (await mission()).stage > 0 || Number((await mission()).progress.split(' ')[0]) > i, 12);
    console.log(`${stamp()} marker ${i + 1}: ${brief(await mission())}`);
  }
  await shot('c4-at-roadblock');

  // ---- mark: from 32 m away, nose down by the camera tilt so the picture's centre is on the target
  m = await mission();
  for (const t of m.targets) {
    const h = t.heading + Math.PI / 2; // stand off to its side
    const x = t.x - Math.sin(h) * -32;
    const z = t.z - Math.cos(h) * -32;
    const headingDeg = (Math.atan2(-(t.x - x), -(t.z - z)) * 180) / Math.PI;
    await page.evaluate(([px, pz, hd]) => window.__sticktime.debugTeleport(px, 1.5, pz, hd, -20), [x, z, headingDeg]);
    await page.waitForTimeout(700);
    if (t === m.targets[0]) await shot('c5-marking');
    const ok = await waitFor(async () => (await mission()).targets.find((q) => q.id === t.id).done, 20);
    console.log(`${stamp()} mark ${t.id}: ${ok} ${brief(await mission())}`);
  }

  // ---- home: set it down on the pad and disarm
  m = await mission();
  await page.evaluate(([x, z]) => {
    const g = window.__sticktime;
    g.debugTeleport(x, 0.4, z, 0);
    g.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
  }, [m.launch.x, m.launch.z]);
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.__sticktime.debugArm(false));
  const done = await waitFor(async () => (await page.evaluate(() => window.__sticktime.debugState.state)) === 'mdebrief', 30);
  console.log(`${stamp()} debrief shown: ${done}`);
  await shot('c6-debrief');
  console.log(`stored: ${await page.evaluate(() => localStorage.getItem('sticktime.campaign.v1'))}`);

  // ---- a strike from a later operation: dive the quad into the fuel truck at the road block
  await page.evaluate(() => {
    const g = window.__sticktime;
    g.debugStart('blackout');
    g.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.3 };
  });
  await page.waitForTimeout(2500);
  m = await mission();
  await shot('c7-blackout-launch');
  const fuel = m.targets.find((q) => q.id === 'fuel');
  {
    const h = fuel.heading + Math.PI / 2;
    const x = fuel.x + Math.sin(h) * 11;
    const z = fuel.z + Math.cos(h) * 11;
    const headingDeg = (Math.atan2(-(fuel.x - x), -(fuel.z - z)) * 180) / Math.PI;
    await page.evaluate(([px, pz, hd]) => {
      const g = window.__sticktime;
      // Nose well down, with the throttle worked to hold 1.4 m: a level run at the side of the truck.
      g.debugTeleport(px, 1.4, pz, hd, -35);
      const s = { roll: 0, pitch: 0, yaw: 0, throttle: 0.34 };
      g.debugSticks = s;
      const hold = () => {
        const q = g.debugQuad;
        if (!q.armed) return;
        s.throttle = Math.max(0.1, Math.min(0.6, 0.34 + 0.25 * (1.4 - q.agl) - 0.12 * q.vy));
        requestAnimationFrame(hold);
      };
      requestAnimationFrame(hold);
    }, [x, z, headingDeg]);
    await page.waitForTimeout(250);
    await shot('c8-strike-run');
    const hit = await waitFor(async () => (await mission()).targets.find((q) => q.id === 'fuel').done, 25);
    console.log(`${stamp()} fuel truck hit: ${hit} ${brief(await mission())}`);
    await page.waitForTimeout(500);
    await shot('c9-after-hit');
    await page.evaluate(() => (window.__sticktime.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 }));
    await waitFor(async () => (await page.evaluate(() => window.__sticktime.debugState.armed === false && window.__sticktime.debugQuad.agl < 0.2)), 12);
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(600);
  }

  // ---- a sentry: hover in plain view of one and watch the meter fill
  m = await mission();
  const post = m.lookouts[0];
  await page.evaluate(([x, z]) => {
    const g = window.__sticktime;
    g.debugTeleport(x, 14, z, 0);
    g.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.3 };
  }, [post.x + 45, post.z + 20]);
  await page.waitForTimeout(2500);
  console.log(`${stamp()} in view of a sentry: ${brief(await mission())}`);
  await shot('c10-sentry');
  const shotDown = await waitFor(async () => (await mission()).drones < 4, 40);
  console.log(`${stamp()} shot down: ${shotDown} ${brief(await mission())}`);

  console.log('--- console');
  for (const l of logs.filter((x) => !/ReadPixels|vite/.test(x)).slice(0, 40)) console.log(l);
  await browser.close();
})();
