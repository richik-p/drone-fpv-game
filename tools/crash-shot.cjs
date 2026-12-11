// Pictures and checks of crashes, water and trees.
// usage: node tools/crash-shot.cjs <scenario> <out-dir> [quality]
//   scenarios: water | splash | splash-fpv | tree | brush | ground | wall | wall-hard | sounds
// Set BASE_URL to test another address. Needs the dev server (the sounds check imports a source module from it).
const { chromium } = require('playwright');
const fs = require('fs');

const [, , scenario = 'water', out = 'shots', quality = 'medium'] = process.argv;
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173/';

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  const fpv = scenario === 'water' || scenario === 'wall' || scenario === 'wall-hard' || scenario === 'splash-fpv';
  await page.addInitScript(
    ([q, cam, flat]) => {
      try {
        const s = { quality: q, autoQuality: false, schema: 2, opsAssist: 'acro', freeAssist: 'acro', showSticks: false, camera: cam, sound: true };
        // Beauty shots of the water: a level camera with an ordinary lens.
        if (flat) Object.assign(s, { cameraTilt: 0, fov: 100, fisheye: 0 });
        localStorage.setItem('sticktime.settings.v1', JSON.stringify(s));
        // Automated checks go past the pilot-name gate and send nothing.
        localStorage.setItem('sticktime.nogate', '1');
      } catch {}
    },
    [quality, fpv ? 'fpv' : 'chase', scenario === 'water'],
  );
  await page.goto(BASE, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
  await page.waitForTimeout(1500);
  await page.addStyleTag({ content: '.perf{display:none!important}' });

  if (scenario === 'sounds') {
    const report = await page.evaluate(async () => {
      const m = await import('/src/audio/impacts.ts');
      const rows = [];
      for (const [name, play] of Object.entries(m.IMPACT_SOUNDS)) {
        try {
          const rate = 44100;
          const ctx = new OfflineAudioContext(1, rate * 3, rate);
          play(ctx, ctx.destination, 0.05);
          const buf = await ctx.startRendering();
          const d = buf.getChannelData(0);
          let peak = 0;
          let sum = 0;
          let first = -1;
          let last = -1;
          let bad = 0;
          for (let i = 0; i < d.length; i++) {
            const v = Math.abs(d[i]);
            if (!Number.isFinite(d[i])) bad++;
            if (v > peak) peak = v;
            sum += d[i] * d[i];
            if (v > 0.002) {
              if (first < 0) first = i;
              last = i;
            }
          }
          rows.push({ name, peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4), from: +(first / rate).toFixed(3), to: +(last / rate).toFixed(3), bad });
        } catch (err) {
          rows.push({ name, error: String(err) });
        }
      }
      // The game's own audio object: every entry point must run without throwing.
      const g = window.__sticktime;
      const live = [];
      try {
        g.audio.start();
        for (const surface of ['ground', 'hard', 'tree', 'water']) {
          g.audio.impact(surface, 1.2, false, 0);
          g.audio.impact(surface, 8, true, 0);
          g.audio.impact(surface, 8, true, 60);
        }
        g.audio.rustle(5, 0);
        g.audio.rustle(5, 40);
        live.push(`live audio calls ran; context state: ${g.audio.running ? 'running' : 'not running'}`);
      } catch (err) {
        live.push(`live audio call threw: ${err}`);
      }
      return { rows, live };
    });
    for (const r of report.rows) console.log(r.error ? `FAIL ${r.name}: ${r.error}` : `${r.peak > 0.02 && r.bad === 0 ? 'ok  ' : 'FAIL'} ${r.name.padEnd(32)} peak ${r.peak}  rms ${r.rms}  sounding ${r.from}-${r.to} s${r.bad ? `  non-finite samples: ${r.bad}` : ''}`);
    for (const l of report.live) console.log(l);
    console.log('errors:', JSON.stringify(errors));
    await browser.close();
    return;
  }

  await page.evaluate(() => window.__sticktime.debugStart(null));
  await page.waitForTimeout(600);

  // Helpers living in the page.
  await page.evaluate(() => {
    const g = window.__sticktime;
    window.__fx = {
      water: g.world.waterLevel,
      hover(q) {
        return Math.sqrt((q.params.mass * 9.80665) / 4 / (q.params.maxThrust / q.params.maxOmega ** 2));
      },
      /** Put the quad in the air, armed, moving at (vx, vy, vz), facing `headingDeg`. */
      place(x, y, z, headingDeg, vx, vy, vz, throttle) {
        const q = g.quad;
        q.reset(x, y, z, (headingDeg * Math.PI) / 180);
        q.armed = true;
        q.motorOmega.fill(this.hover(q));
        q.fc.engageAirmode();
        q.vel.set(vx, vy, vz);
        g.history.reset(q.pos, q.quat);
        g.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle };
      },
      state() {
        const q = g.quad;
        return {
          x: +q.pos.x.toFixed(1),
          y: +q.pos.y.toFixed(2),
          z: +q.pos.z.toFixed(1),
          speed: +q.vel.length().toFixed(1),
          crashed: q.crashed,
          why: q.crashReason,
          foliage: +q.foliage.toFixed(2),
          submerged: +q.submerged.toFixed(2),
          maxImpact: +q.maxImpact.toFixed(1),
          status: g.hf.status.replace(/\n/g, ' / '),
        };
      },
    };
  });

  const series = async (name, count, every) => {
    for (let i = 0; i < count; i++) {
      await page.waitForTimeout(every);
      const file = `${out}/${name}-${String(i).padStart(2, '0')}.png`;
      await page.screenshot({ path: file });
      const st = await page.evaluate(() => window.__fx.state());
      console.log(`${file}  ${JSON.stringify(st)}`);
    }
  };

  if (scenario === 'water') {
    // Three fixed viewpoints on the lake, the same in any build.
    const views = await page.evaluate(() => {
      const g = window.__sticktime;
      const w = g.world;
      const level = w.waterLevel ?? -3.2;
      // Walk west from the middle of the lake to the shore.
      let sx = 300;
      const sz = -250;
      while (w.heightAt(sx, sz) < level && sx > -200) sx -= 1;
      return [
        // From the bank, across the water.
        { name: 'lake-wide', x: sx - 14, y: level + 6, z: sz + 6, heading: -90, pitch: -9 },
        // Low over the water, looking along it.
        { name: 'lake-low', x: sx + 10, y: level + 1.1, z: sz - 4, heading: -75, pitch: -3 },
        // Above the shoreline, looking down at it.
        { name: 'lake-shore', x: sx - 2, y: level + 7, z: sz - 12, heading: -100, pitch: -52 },
      ];
    });
    for (const v of views) {
      // Hold the quad still at the viewpoint while the picture settles.
      for (let i = 0; i < 4; i++) {
        await page.evaluate((p) => {
          const g = window.__sticktime;
          g.debugSticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.29 };
          g.debugTeleport(p.x, p.y - g.world.heightAt(p.x, p.z), p.z, p.heading, p.pitch);
        }, v);
        await page.waitForTimeout(900);
      }
      await page.evaluate((p) => {
        const g = window.__sticktime;
        g.debugTeleport(p.x, p.y - g.world.heightAt(p.x, p.z), p.z, p.heading, p.pitch);
      }, v);
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${out}/${v.name}.png` });
      console.log(`saved ${out}/${v.name}.png`, JSON.stringify(v));
    }
  } else if (scenario === 'splash' || scenario === 'splash-fpv') {
    // Dropped into the deep part of the lake from 7 m, moving forward.
    await page.evaluate(() => window.__fx.place(300, window.__fx.water + 7, -250, 0, 0, -3, -5, 0));
    await series(scenario, scenario === 'splash' ? 34 : 14, scenario === 'splash' ? 300 : 220);
  } else if (scenario === 'tree' || scenario === 'brush') {
    const run = await page.evaluate((brush) => {
      const g = window.__sticktime;
      const trees = g.scenery.trees;
      // A good-sized broadleaf not far from the field, with clear air on the side we come from.
      let best = null;
      for (let i = 0; i < trees.length; i++) {
        const t = trees[i];
        const d = Math.hypot(t.x, t.z);
        if (t.kind !== 1 || t.height < 10.5 || d > 210) continue;
        if (!best || d < best.d) best = { i, d, t };
      }
      const t = best.t;
      const ux = t.x / best.d;
      const uz = t.z / best.d;
      const crownY = t.y + t.height * 0.67;
      const crownR = t.radius * 0.8;
      // Sideways offset from the trunk: a chord through the outer foliage, or just off the middle.
      const off = brush ? crownR * 0.78 : 0.8;
      const px = -uz * off;
      const pz = ux * off;
      const speed = brush ? 5 : 12.5;
      const back = brush ? 7 : 11;
      const heading = (Math.atan2(-ux, -uz) * 180) / Math.PI;
      window.__fx.place(t.x - ux * back + px, crownY, t.z - uz * back + pz, heading, ux * speed, 0, uz * speed, 0.3);
      return { tree: best.i, x: t.x, z: t.z, height: t.height, crownY, crownR, heading, speed };
    }, scenario === 'brush');
    console.log('run:', JSON.stringify(run));
    await series(scenario, 22, 250);
  } else if (scenario === 'ground') {
    // Into the field at about 12 m/s.
    await page.evaluate(() => {
      const g = window.__sticktime;
      window.__fx.place(24, g.world.heightAt(24, 30) + 6, 30, 0, 0, -8.5, -6, 0);
    });
    await series('ground', 26, 250);
  } else if (scenario === 'wall' || scenario === 'wall-hard') {
    // Into the side of the stacked containers east of the field.
    const run = await page.evaluate((hard) => {
      const g = window.__sticktime;
      const boxes = g.scenery.boxes.map((b) => b.box);
      // The nearest big box to the container yard.
      let best = null;
      for (const b of boxes) {
        const d = Math.hypot(b.cx - 138, b.cz + 30);
        if (b.hy < 1 || b.hy > 2 || d > 12) continue;
        if (!best || d < best.d) best = { d, b };
      }
      const b = best.b;
      // Come at its long side, square on: the side faces along the box's local z axis.
      const nx = Math.sin(b.yaw);
      const nz = Math.cos(b.yaw);
      const dist = hard ? 12 : 9;
      const speed = hard ? 15 : 7;
      // Whichever side has clear air all the way in.
      const hit = { depth: 0, nx: 0, ny: 0, nz: 0 };
      let side = 1;
      for (const sgn of [1, -1]) {
        let clear = true;
        for (let d = 1.2; d <= dist; d += 0.4) {
          if (g.world.collide(b.cx + nx * sgn * (b.hz + d), b.cy + 0.2, b.cz + nz * sgn * (b.hz + d), 0.4, hit)) clear = false;
        }
        if (clear) {
          side = sgn;
          break;
        }
      }
      const x = b.cx + nx * side * (b.hz + dist);
      const z = b.cz + nz * side * (b.hz + dist);
      const heading = (Math.atan2(nx * side, nz * side) * 180) / Math.PI;
      window.__fx.place(x, b.cy + 0.2, z, heading, -nx * side * speed, 0, -nz * side * speed, 0.3);
      return { box: b, heading, speed, side };
    }, scenario === 'wall-hard');
    console.log('run:', JSON.stringify(run));
    await series(scenario, 22, 250);
  }
  console.log('errors:', JSON.stringify(errors));
  await browser.close();
})();
