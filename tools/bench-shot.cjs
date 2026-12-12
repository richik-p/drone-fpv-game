// Screenshots of the workshop's bench: every airframe, some loaded builds, the camera moved in on a few slots.
// usage: node tools/bench-shot.cjs <output-dir> [only]
//   only: a comma-separated list of shot names, to take just those
//   SIZE=1920x1080 QUALITY=high BASE_URL=http://127.0.0.1:5173/ to change the picture, the quality or the server
// The page over the bench is hidden, so the pictures show what the renderer draws and nothing else.
const { chromium } = require('playwright');
const fs = require('fs');

const SHOTS = [
  // name, airframe, parts, focus, finish
  ['stock-freestyle5', 'freestyle5', null, null, null],
  ['stock-whoop75', 'whoop75', null, null, null],
  ['stock-cine35', 'cine35', null, null, null],
  ['stock-racer5', 'racer5', null, null, null],
  ['stock-longrange7', 'longrange7', null, null, null],
  ['loaded-freestyle5', 'freestyle5', { guard: 'guard-props', payload: 'pay-camfull', avionics: 'av-gps', aerial: 'aerial-omni', battery: 'b6s-li3000', arms: 'arms-heavy' }, null, 'orange'],
  ['skids-digital-freestyle5', 'freestyle5', { guard: 'guard-skids', video: 'vtx-dhd', payload: 'pay-hook', props: 'p50-40-2', battery: 'b6s-2200' }, null, 'lime'],
  ['cine-five-blade', 'cine35', { props: 'p35-28-5', payload: 'pay-camfull', video: 'vtx-dll', avionics: 'av-gps' }, null, 'magenta'],
  ['longrange-liion', 'longrange7', { battery: 'b6s-li8000', avionics: 'av-gps', aerial: 'aerial-omni', props: 'p70-40-3', payload: 'pay-cam' }, null, 'white'],
  ['whoop-brute', 'whoop75', { motors: 'm1002-18000', props: 'p40-3s', battery: 'b1s-550' }, null, 'gold'],
  ['focus-motors', 'freestyle5', null, 'motors', null],
  ['focus-battery', 'freestyle5', { battery: 'b6s-li3000' }, 'battery', null],
  ['focus-payload', 'freestyle5', { payload: 'pay-hook' }, 'payload', null],
  ['focus-guard', 'cine35', null, 'guard', null],
  ['focus-avionics', 'longrange7', { avionics: 'av-gps' }, 'avionics', null],
  ['focus-props-whoop', 'whoop75', null, 'props', null],
];

(async () => {
  const out = process.argv[2] || 'shots';
  const only = process.argv[3] ? process.argv[3].split(',') : null;
  const size = (process.env.SIZE || '1280x720').split('x').map(Number);
  const quality = process.env.QUALITY || 'medium';
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.addInitScript((q) => {
    try {
      localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: q, autoQuality: false, schema: 2, opsAssist: 'easy', freeAssist: 'easy' }));
      // Automated checks go past the pilot-name gate and send nothing.
      localStorage.setItem('sticktime.nogate', '1');
    } catch {}
  }, quality);
  await page.goto(process.env.BASE_URL || 'http://127.0.0.1:5181/', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(1200);
  await page.addStyleTag({ content: '.perf{display:none!important} #ui.bench-shot{visibility:hidden!important}' });
  const g = (f, a) => page.evaluate(f, a);
  await g(() => document.getElementById('ui').classList.add('bench-shot'));

  for (const [name, airframe, parts, focus, finish] of SHOTS) {
    if (only && !only.includes(name)) continue;
    await g(([a, p, f, c]) => {
      const s = window.__sticktime;
      s.debugBench(a, p, null, c);
      // Always from the same side, so one picture can be compared with the next. (A drag also stops it turning.)
      s.view.benchOrbit(0, 0);
      s.view.bench.yaw = 0.75;
      if (f) s.view.benchFocus(f);
    }, [airframe, parts, focus, finish]);
    // The camera eases in; SwiftShader draws only a few frames a second.
    await page.waitForTimeout(focus ? 5200 : 3200);
    const anchors = await g(() => {
      const s = window.__sticktime;
      const o = { x: 0, y: 0, visible: false };
      const res = {};
      for (const slot of ['motors', 'props', 'battery', 'arms', 'guard', 'video', 'aerial', 'avionics', 'payload']) {
        s.view.benchAnchor(slot, o);
        res[slot] = `${Math.round(o.x)},${Math.round(o.y)}${o.visible ? '' : ' (off)'}`;
      }
      return res;
    });
    await page.screenshot({ path: `${out}/${name}.png` });
    console.log(name, JSON.stringify(anchors));
  }

  if (!only || only.includes('pulse')) {
    // The flourish, caught part way.
    await g(() => {
      const s = window.__sticktime;
      s.debugBench('freestyle5', null, null, null);
      s.view.benchOrbit(0, 0);
      s.view.bench.yaw = 0.75;
    });
    await page.waitForTimeout(2500);
    await g(() => {
      const b = window.__sticktime.view.bench;
      window.__sticktime.view.benchPulse('props');
      // Hold it part way for the picture.
      b.pulseT = 0.1;
      const u = b.update.bind(b);
      b.update = (dt, t, c, a) => u(0, t, c, a);
    });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${out}/pulse.png` });
    console.log('pulse');
  }

  if (!only || only.includes('flight')) {
    // A normal flight afterwards: the flying model, the lens and the shadows must be as they were.
    await g(() => document.getElementById('ui').classList.remove('bench-shot'));
    await g(() => window.__sticktime.debugStart(null));
    await page.waitForTimeout(1500);
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${out}/flight.png` });
    console.log('flight', JSON.stringify(await g(() => window.__sticktime.debugState)));
  }

  console.log(errors.length ? `errors: ${errors.join(' | ')}` : 'no page errors');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})();
