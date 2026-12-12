// Fly the tutorial from the pad to the landing and check the coach's instruction at each step.
// The drone is placed with the test hooks rather than flown key by key: headless rendering
// here runs the simulation far slower than real time.
// usage: node tools/tutorial-test.cjs <output-dir>
const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  const out = process.argv[2] || 'shots';
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: 'low', autoQuality: false, schema: 2 }));
      // Automated checks go past the pilot-name gate and send nothing.
      localStorage.setItem('sticktime.nogate', '1');
    } catch {}
  });
  await page.goto(process.env.BASE_URL || 'http://127.0.0.1:5173/', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(1200);
  await page.addStyleTag({ content: '.perf{display:none!important}' });

  const g = (f, a) => page.evaluate(f, a);
  const id = await g(() => {
    const s = window.__sticktime;
    const m = s.missions.find((q) => q.tutorial);
    if (!m) return null;
    s.debugStart(m.id);
    return m.id;
  });
  if (!id) {
    console.log('FAIL: the campaign has no tutorial mission');
    await browser.close();
    process.exit(1);
  }
  await page.waitForTimeout(800);

  const coach = () =>
    g(() => {
      const c = document.querySelector('.coach');
      return c && !c.hidden ? c.querySelector('h4').textContent : '(hidden)';
    });
  const failures = [];
  const expectStep = async (name, title) => {
    const got = await coach();
    await page.screenshot({ path: `${out}/tutorial-${name}.png` });
    const ok = got === title;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: "${got}"${ok ? '' : ` (wanted "${title}")`}`);
    if (!ok) failures.push(name);
  };
  const hold = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
  const place = (x, agl, z, heading) =>
    g(([px, pa, pz, ph, st]) => {
      const s = window.__sticktime;
      s.debugSticks = st;
      s.debugTeleport(px, pa, pz, ph, 0);
    }, [x, agl, z, heading, hold]);

  const m = await g(() => window.__sticktime.debugMission);
  const launch = m.launch;
  const headingDeg = (launch.heading * 180) / Math.PI;
  console.log(`tutorial "${id}": ${m.gates.length} markers, assist mode ${await g(() => window.__sticktime.hf.modeText)}`);

  await expectStep('1-arm', 'Start the motors');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  await expectStep('2-climb', 'Climb');

  // In the air above the pad, hands off: the climb step is done once it has held there a moment.
  await place(launch.x, 3, launch.z, headingDeg);
  await page.waitForTimeout(3500);
  await expectStep('3-forward', 'Fly forward');

  // The first marker must be ahead of the launch heading, or "fly forward" would be wrong.
  const g0 = m.gates[0];
  const fx = -Math.sin(launch.heading);
  const fz = -Math.cos(launch.heading);
  const dx = g0.x - launch.x;
  const dz = g0.z - launch.z;
  const off = (Math.acos((dx * fx + dz * fz) / Math.hypot(dx, dz)) * 180) / Math.PI;
  console.log(`${off < 12 ? 'ok  ' : 'FAIL'} first marker is ${off.toFixed(1)} degrees off the nose at launch, ${Math.hypot(dx, dz).toFixed(0)} m away`);
  if (off >= 12) failures.push('first-marker-ahead');

  // Through marker 1, keeping the launch heading: the next one should need a turn.
  await place(g0.x, g0.y - g0.ground, g0.z, headingDeg);
  await page.waitForTimeout(2500);
  await expectStep('4-turn', 'Turn');
  console.log('     ', await g(() => document.querySelector('.coach p').textContent));

  // Face the second marker.
  const g1 = m.gates[1];
  const face = (Math.atan2(-(g1.x - g0.x), -(g1.z - g0.z)) * 180) / Math.PI;
  await place(g0.x, g0.y - g0.ground, g0.z, face);
  await page.waitForTimeout(3000);
  await expectStep('5-follow', 'Follow the markers');

  // The rest of the markers.
  for (let i = 1; i < m.gates.length; i++) {
    const q = m.gates[i];
    await place(q.x, q.y - q.ground, q.z, face);
    await page.waitForTimeout(1800);
  }
  const after = await g(() => window.__sticktime.debugMission);
  console.log(`      after the markers: stage ${after.stage}, "${after.text}"`);
  // Somewhere away from the pad first.
  await place(launch.x + 14, 3, launch.z + 10, headingDeg);
  await page.waitForTimeout(1500);
  await expectStep('6-home', 'Go home');

  await place(launch.x + 0.4, 2.2, launch.z - 0.3, headingDeg);
  await page.waitForTimeout(1500);
  await expectStep('7-land', 'Land');

  // Hold the descent until it is on the ground.
  await g(() => (window.__sticktime.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 }));
  await page.waitForFunction(() => window.__sticktime.debugQuad.onGround && Math.abs(window.__sticktime.debugQuad.vy) < 0.2, null, { timeout: 120000 });
  await g(() => (window.__sticktime.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }));
  await page.waitForTimeout(1200);
  await expectStep('8-stop', 'Stop the motors');
  const down = await g(() => window.__sticktime.debugQuad);
  console.log(`      touched down ${Math.hypot(down.x - launch.x, down.z - launch.z).toFixed(2)} m from the pad centre, agl ${down.agl.toFixed(2)}`);

  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__sticktime.debugMission === null || window.__sticktime.debugMission.result !== null, null, { timeout: 120000 }).catch(() => undefined);
  const end = await g(() => window.__sticktime.debugMission);
  const result = end ? end.result : null;
  if (result && result.completed) {
    console.log(`ok   completed: ${result.score} points, ${result.stars} of 3 stars, assist ${result.assist}`);
    await expectStep('9-done', 'Training complete');
  } else {
    console.log('FAIL: the tutorial did not complete', JSON.stringify(result));
    failures.push('complete');
  }

  // The after-action screen follows by itself.
  await page.waitForFunction(() => window.__sticktime.debugState.state === 'mdebrief', null, { timeout: 60000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/tutorial-debrief.png` });
  console.log(`      screen after the flight: ${await g(() => window.__sticktime.debugState.state)}`);

  console.log(errors.length ? `page errors: ${JSON.stringify(errors)}` : 'no page errors');
  console.log(failures.length || errors.length ? `FAILED: ${failures.join(', ')}` : 'PASS');
  await browser.close();
  process.exit(failures.length || errors.length ? 1 : 0);
})();
