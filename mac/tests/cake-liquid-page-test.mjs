// node tests/cake-liquid-page-test.mjs. Exercise the bundled page against a stand-in
// for Cake's WK bridge, using only the installed Brave in a temporary profile.
import assert from 'node:assert/strict';
import { mkdtemp, copyFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const playwright = process.env.PLAYWRIGHT_CORE || path.join(homedir(), 'Projects/lbj-verify/node_modules/playwright-core');
const { chromium } = await import(pathToFileURL(path.join(playwright, 'index.mjs')));
const scratch = await mkdtemp(path.join(tmpdir(), 'cake-liquid-'));
let browser;
try {
  const html = path.join(scratch, 'update-scenes.html');
  await copyFile(path.join(root, 'ui/update-scenes.html'), html);
  await copyFile(path.join(root, 'icon/hatch-1024.png'), path.join(scratch, 'hatch-icon.png'));
  browser = await chromium.launch({
    executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    headless: true,
    args: ['--mute-audio', '--disable-background-networking']   // never heard on the developer's Mac
  });

  const left = { x: 6, y: 2, w: 220, h: 32 }, right = { ...left, x: 1054 };
  const nearNotch = { ...left, x: 369, y: 3 };
  for (const scenario of [
    { name: 'upper left', target: left },
    { name: 'upper right after update', update: true, target: right },
    { name: 'beside notch', target: nearNotch },
    { name: 'repositioned during flight', target: left, retry: right },
    { name: 'small display, lower edge', viewport: { width: 640, height: 400 }, target: { x: 410, y: 362, w: 220, h: 32 } },
    { name: 'no island' },
    { name: 'Reduce Motion', reduce: true, target: right },
    { name: 'Esc while waiting for aim', skip: true }
  ]) {
    const page = await browser.newPage({ viewport: scenario.viewport || { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(s => {
      const log = window.log = { messages: [], arrivals: [], moving: false };
      let finish;
      window.finished = new Promise(resolve => { finish = resolve; });
      const aim = target => target ? { target, diameter: 30, from: {
        x: (target.x + target.w / 2 < innerWidth / 2) ? 1 : -1,
        y: (target.y + target.h / 2 < innerHeight / 2) ? 1 : -1
      } } : {};
      window.webkit = { messageHandlers: { cake: { postMessage(json) {
        const m = JSON.parse(json);
        log.messages.push(m.type);
        if (m.type === 'aim') {
          if (s.skip) setTimeout(() => window.__cake.skip(), 50);
          else setTimeout(() => window.__cake.aimed(aim(s.target)), 50);
        }
        if (m.type === 'built') {
          const drop = document.querySelector('.liquid-drop');
          const r = drop?.getBoundingClientRect();
          log.arrivals.push(r ? { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height,
            flew: drop.getAnimations().length > 0 } : null);
          const retry = s.retry && log.arrivals.length === 1;
          log.moving = !!document.querySelector('canvas,.a3,.liquid-drop');
          setTimeout(() => window.__cake.land(retry ? { retry: aim(s.retry) } :
            { real: !!s.target, signIn: !s.target, target: s.retry || s.target }), 30);
        }
        if (m.type === 'done') {
          log.fade = getComputedStyle(document.body).opacity;
          log.transparent = [document.documentElement, document.body].every(el =>
            getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)');
        }
        if (m.type === 'error') log.error = m.why;
        if (['error', 'done'].includes(m.type)) finish();
      } } } };
    }, scenario);
    await page.goto(pathToFileURL(html).href);
    await page.evaluate(s => { window.__cake.play({ mode: 'boot', scene: 7, headline: 'Liquid',
      ver: 'Master 1.85', afterUpdate: !!s.update, reduce: !!s.reduce }); }, scenario);
    if (!scenario.reduce) {
      await page.waitForSelector('.back .bl');
      assert.equal(await page.locator('.back .bl').textContent(), scenario.update ? 'Updated to Master 1.85' : 'Master 1.85');
    }
    if (process.argv[2] && scenario.name === 'upper left') {
      await page.waitForTimeout(1580);
      await page.screenshot({ path: path.join(process.argv[2], 'filling.png') });
      await page.waitForSelector('.liquid-drop');
      await page.waitForTimeout(520);
      await page.screenshot({ path: path.join(process.argv[2], 'swoop.png') });
    }
    await page.evaluate(() => Promise.race([window.finished,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Liquid scene timed out')), 20000))]));
    const result = await page.evaluate(() => window.log);
    await page.close();
    assert.deepEqual(errors, [], scenario.name);
    assert.equal(result.error, undefined, scenario.name);
    assert.equal(result.fade, '0');
    assert.equal(result.transparent, true);
    assert.deepEqual(result.messages.filter(k => k !== 'sfx'), ['ready', ...(scenario.reduce ? [] : ['aim']),
      ...(scenario.skip ? [] : [...(scenario.retry ? ['built'] : []), 'built', 'exit']), 'done'], scenario.name);
    assert.equal(result.messages.includes('sfx'), !!scenario.update);
    if (scenario.reduce) assert.equal(result.moving, false);
    else if (!scenario.skip) {
      const targets = scenario.retry ? [scenario.target, scenario.retry] : [scenario.target];
      targets.forEach((t, i) => {
        const r = result.arrivals[i];
        if (!t) return assert.equal(r.flew, false, 'no flight to a fabricated island');
        assert.ok(Math.abs(r.x - t.x - t.w / 2) < .5 && Math.abs(r.y - t.y - t.h / 2) < .5, scenario.name);
        assert.ok(Math.abs(r.w - 30) < .5 && Math.abs(r.h - 30) < .5, 'matches native birth diameter');
      });
    }
    console.log('ok - ' + scenario.name);
  }
} finally {
  await browser?.close();
  await rm(scratch, { recursive: true, force: true });
}
