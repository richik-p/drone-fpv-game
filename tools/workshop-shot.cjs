// Screenshots of the workshop screen in each of its states, for looking at, plus a few checks of its layout.
// usage: BASE_URL=http://127.0.0.1:5173/ node tools/workshop-shot.cjs <output-dir> [group ...]
//   groups: full (everything unlocked), new (a new pilot), big (1920x1080), small (1024x700), xp (the after-flight panel)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

(async () => {
  const out = process.argv[2] || 'shots';
  const only = process.argv.slice(3);
  const want = (group) => only.length === 0 || only.includes(group);
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const errors = [];
  const failures = [];
  const check = (ok, text) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
    if (!ok) failures.push(text);
  };

  /** A fresh visitor: nothing stored, the game loaded, the title screen up. */
  const visit = async (width, height) => {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.addInitScript(() => {
      try {
        if (!localStorage.getItem('sticktime.settings.v1')) localStorage.setItem('sticktime.settings.v1', JSON.stringify({ scenes: false, quality: 'low', autoQuality: false, schema: 2, opsAssist: 'easy', freeAssist: 'easy' }));
        // Automated checks go past the pilot-name gate and send nothing.
        localStorage.setItem('sticktime.nogate', '1');
      } catch {}
    });
    await page.goto(process.env.BASE_URL || 'http://127.0.0.1:5173/', { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => !!window.__sticktime, null, { timeout: 240000 });
    await page.waitForTimeout(1200);
    await page.addStyleTag({ content: '.perf{display:none!important}' });
    return { context, page };
  };

  /** Esc, as the pilot presses it: the game reads keys once a frame, so give it a few. */
  const esc = async (page) => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
  };

  const shot = async (page, name) => {
    await page.waitForTimeout(450);
    const file = path.join(out, `${name}.png`);
    await page.screenshot({ path: file });
    console.log(`     ${file}`);
  };

  /** Nothing may hang out of the window, and the tags must not sit on each other or on the docks. */
  const layout = async (page, label) => {
    const r = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      const root = document.querySelector('.screen.workshop');
      const problems = [];
      if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight) problems.push('the page scrolls');
      if (root.scrollWidth > root.clientWidth + 1 || root.scrollHeight > root.clientHeight + 1) problems.push('the screen overflows');
      for (const sel of ['.ws-top', '.ws-bottom']) {
        const el = root.querySelector(sel);
        if (el.scrollWidth > el.clientWidth + 1) problems.push(`${sel} is too wide by ${el.scrollWidth - el.clientWidth}px`);
      }
      const tags = [...root.querySelectorAll('.ws-tag')].map(box);
      const docks = [...root.querySelectorAll('.ws-dock, .ws-top, .ws-bottom')].map(box);
      const caption = box(root.querySelector('.ws-caption'));
      const hint = box(root.querySelector('.ws-hint'));
      tags.forEach((t, i) => {
        tags.forEach((u, j) => {
          if (j > i && hit(t, u)) problems.push(`tags ${i} and ${j} overlap`);
        });
        if (docks.some((d) => hit(t, d))) problems.push(`tag ${i} sits on a dock`);
        if (hit(t, caption)) problems.push(`tag ${i} sits on the caption`);
        if (hit(t, hint)) problems.push(`tag ${i} sits on the hint`);
      });
      const stage = box(root.querySelector('.ws-stage'));
      const free = stage.width - 2 * (tags[0] ? tags[0].width + 12 : 0);
      return { problems, free: Math.round(free), stage: Math.round(stage.width) };
    });
    check(r.problems.length === 0, `${label}: layout holds${r.problems.length ? ` (${r.problems.join('; ')})` : ''}; ${r.free}px clear for the drone in a ${r.stage}px stage`);
  };

  // ----- everything unlocked, 1280 x 720
  if (want('full')) {
    const { context, page } = await visit(1280, 720);
    await page.evaluate(() => window.__sticktime.debugWorkshop('freestyle5', 5000));
    await page.waitForSelector('.screen.workshop .ws-tag');
    await layout(page, 'overview');
    await shot(page, 'full-01-overview');

    await page.click('.ws-tags-left button.ws-tag:nth-child(5)'); // battery
    await page.waitForSelector('.ws-card');
    await page.mouse.move(640, 360);
    await layout(page, 'slot open');
    await shot(page, 'full-02-slot-open');
    check((await page.locator('.ws-card.fitted').count()) === 1, 'one card is the fitted one');

    await page.hover('.ws-card:not(.fitted) >> nth=3');
    await shot(page, 'full-03-card-hover');
    const during = await page.evaluate(() => ({ deltas: [...document.querySelectorAll('.ws-bar-delta')].filter((e) => e.textContent).length, figs: [...document.querySelectorAll('.ws-fig-delta')].filter((e) => e.textContent).length }));
    check(during.deltas > 0 && during.figs > 0, `hovering a card previews it on the bars (${during.deltas}) and the figures (${during.figs})`);

    const name = await page.locator('.ws-card:not(.fitted) >> nth=3').locator('.ws-card-name').textContent();
    await page.click('.ws-card:not(.fitted) >> nth=3');
    await page.waitForTimeout(120);
    check((await page.locator('.ws-card.fitted .ws-card-name').textContent()) === name, `clicking fits the part (${name})`);
    await page.mouse.move(640, 360);
    await shot(page, 'full-04-fitted');
    const after = await page.evaluate(() => [...document.querySelectorAll('.ws-bar-delta, .ws-fig-delta')].filter((e) => e.textContent).length);
    check(after === 0, 'with nothing hovered the figures show no change');

    await esc(page);
    check((await page.locator('.ws-slot').count()) === 9 && (await page.locator('.screen.workshop').count()) === 1, 'Esc steps out of the slot, back to the nine slots, and stays in the workshop');

    await page.click('.ws-sheet-toggle');
    await shot(page, 'full-05-spec-sheet');
    check((await page.locator('.ws-sheet dt').count()) >= 14, 'the spec sheet lists every figure');
    await page.click('.ws-sheet-toggle');

    await page.click('.ws-menu-btn >> nth=0');
    await shot(page, 'full-06-blueprints');
    await page.click('.ws-pop-item >> nth=0'); // stock
    await page.waitForTimeout(150);

    await page.click('.ws-finish-btn');
    await shot(page, 'full-07-finish');
    await esc(page);
    check((await page.locator('.ws-pop').count()) === 0, 'Esc closes a menu');

    await page.click('.ws-tab.locked >> nth=0');
    await shot(page, 'full-08-locked-airframe');
    check((await page.locator('.ws-caption.locked').count()) === 1, 'a locked airframe says what opens it');

    // The keyboard reaches the tags and the cards.
    await page.focus('.ws-tags-right button.ws-tag >> nth=0');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ws-card');
    await page.keyboard.press('Tab');
    await shot(page, 'full-09-keyboard-focus');
    check(await page.evaluate(() => document.activeElement.classList.contains('ws-card')), 'Tab moves through the cards');
    await esc(page);

    await page.evaluate(() => window.__sticktime.debugWorkshop('whoop75', 5000));
    await page.waitForSelector('.screen.workshop .ws-tag');
    await layout(page, 'whoop');
    await shot(page, 'full-10-whoop');
    check((await page.locator('.ws-tag.fixed').count()) === 3, 'the whoop shows its three fixed slots as fixed');
    await context.close();
  }

  // ----- a new pilot: almost everything locked
  if (want('new')) {
    const { context, page } = await visit(1280, 720);
    await page.evaluate(() => window.__sticktime.debugWorkshop());
    await page.waitForSelector('.screen.workshop .ws-tag');
    await shot(page, 'new-01-overview');
    await page.click('.ws-slot >> nth=0'); // motors
    await page.waitForSelector('.ws-card');
    await page.hover('.ws-card.locked >> nth=0');
    await shot(page, 'new-02-slot-locked');
    const before = await page.locator('.ws-card.fitted .ws-card-name').textContent();
    await page.click('.ws-card.locked >> nth=0', { force: true });
    await page.waitForTimeout(100);
    check((await page.locator('.ws-card.fitted .ws-card-name').textContent()) === before, 'a locked part cannot be fitted');
    await esc(page);
    await page.click('.ws-menu-btn >> nth=0');
    await shot(page, 'new-03-blueprints');
    await esc(page);
    // A few levels arrive: the dots that say something is new.
    await page.evaluate(() => {
      window.__sticktime.debugAward(400);
      window.__sticktime.debugWorkshop();
    });
    await page.waitForSelector('.screen.workshop .ws-tag');
    await shot(page, 'new-04-after-levels');
    await page.click('.ws-slot >> nth=2'); // battery
    await page.waitForSelector('.ws-card');
    await page.mouse.move(640, 360);
    await shot(page, 'new-05-new-parts');
    await context.close();
  }

  // ----- a big window
  if (want('big')) {
    const { context, page } = await visit(1920, 1080);
    await page.evaluate(() => window.__sticktime.debugWorkshop('freestyle5', 5000));
    await page.waitForSelector('.screen.workshop .ws-tag');
    await layout(page, '1920 overview');
    await shot(page, 'big-01-overview');
    await page.click('.ws-tags-left button.ws-tag:nth-child(2)'); // props
    await page.waitForSelector('.ws-card');
    await page.hover('.ws-card:not(.fitted) >> nth=1');
    await layout(page, '1920 slot open');
    await shot(page, 'big-02-slot-hover');
    await context.close();
  }

  // ----- a small window
  if (want('small')) {
    const { context, page } = await visit(1024, 700);
    await page.evaluate(() => window.__sticktime.debugWorkshop('freestyle5', 5000));
    await page.waitForSelector('.screen.workshop .ws-tag');
    await layout(page, '1024 overview');
    await shot(page, 'small-01-overview');
    await page.click('.ws-slot >> nth=5'); // video
    await page.waitForSelector('.ws-card');
    await page.hover('.ws-card:not(.fitted) >> nth=2');
    await layout(page, '1024 slot open');
    await shot(page, 'small-02-slot-hover');
    await context.close();
  }

  // ----- the panel shown after a flight, on its own in a card
  if (want('xp')) {
    const { context, page } = await visit(1280, 720);
    await page.evaluate(async () => {
      const m = await import('/src/ui/workshop.ts');
      const card = document.createElement('div');
      card.id = 'xp-test';
      card.style.cssText = 'position:fixed;left:40px;top:30px;width:480px;z-index:99;display:flex;flex-direction:column;gap:14px;padding:24px;background:#0f171f;border:1px solid rgba(160,184,204,.2)';
      const base = { airframe: 'freestyle5', airframeName: 'Freestyle 5″' };
      const awards = [
        { ...base, gained: 240, levelBefore: 4, levelAfter: 5, progress: 0.35, toNext: 156, unlocked: [
          { kind: 'part', id: 'b6s-1800', name: '6S · 1800 mAh', where: 'Battery' },
          { kind: 'part', id: 'aerial-omni', name: 'Circular omni', where: 'Aerials' },
          { kind: 'finish', id: 'lime', name: 'Lime finish', where: '' },
          { kind: 'airframe', id: 'racer5', name: 'Racer 5″', where: '' },
        ] },
        { ...base, gained: 85, levelBefore: 5, levelAfter: 5, progress: 0.62, toNext: 91, unlocked: [] },
        { ...base, airframeName: 'Whoop 75 mm', gained: 60, levelBefore: 8, levelAfter: 8, progress: 1, toNext: 0, unlocked: [] },
      ];
      for (const a of awards) card.append(m.xpPanel(a));
      if (m.xpPanel(null) !== null || m.xpPanel({ ...base, gained: 0, levelBefore: 1, levelAfter: 1, progress: 0, toNext: 80, unlocked: [] }) !== null) card.append('xpPanel should have returned null');
      document.body.append(card);
    });
    await page.waitForTimeout(900);
    const file = path.join(out, 'xp-panel.png');
    await page.locator('#xp-test').screenshot({ path: file });
    console.log(`     ${file}`);
    check((await page.locator('#xp-test .xp-panel').count()) === 3 && !(await page.locator('#xp-test').textContent()).includes('should have'), 'the panel draws for an award and is left out when there is nothing to show');
    await context.close();
  }

  await browser.close();
  const real = errors.filter((e) => !/favicon|ERR_NAME_NOT_RESOLVED|Failed to load resource/.test(e));
  check(real.length === 0, `no errors on the page${real.length ? `: ${real.slice(0, 3).join(' | ')}` : ''}`);
  if (failures.length) {
    console.log(`\n${failures.length} failed`);
    process.exit(1);
  }
  console.log('\nall good');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
