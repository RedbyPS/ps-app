// node tests/cake-master-page-test.mjs. Master 1.91 Dr. Vogel start scene (ui/master.html) against a stand in for Cake.swift's
// WK bridge, with the developer's logo (ui/master-logo.png) handed over as Cake.swift does (a data URL). Only the installed Brave,
// headless, muted, offline, in a throwaway profile, every host blocked, driven over its debugging port, as the 1.90
// Nebula page test. No window on screen, Master is never started, no sound, nothing is sent anywhere.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const BRAVE = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const scratch = mkdtempSync(path.join(tmpdir(), 'cake-master-'));
const html = path.join(scratch, 'master.html');
copyFileSync(path.join(root, 'ui/master.html'), html);
const LOGO = 'data:image/png;base64,' + readFileSync(path.join(root, 'ui/master-logo.png')).toString('base64');
const PORT = 9800 + Math.floor(Math.random() * 150);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const brave = spawn(BRAVE, [
  '--headless=new', '--mute-audio', `--user-data-dir=${path.join(scratch, 'profile')}`, `--remote-debugging-port=${PORT}`,
  '--remote-allow-origins=*', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
  '--disable-background-networking', '--disable-component-update', '--use-mock-keychain',
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--window-size=1280,800', 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });
let braveLog = '';
brave.stderr.on('data', d => { braveLog += d; });

let ws, passed = 0;
const ok = (name, cond, detail) => { assert.ok(cond, name + (detail === undefined ? '' : ': ' + JSON.stringify(detail))); passed++; console.log('ok - ' + name); };
try {
  let url;
  for (let i = 0; i < 80 && !url; i++) {
    try { url = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl; } catch { await sleep(250); }
  }
  if (!url) throw new Error('Brave did not start: ' + braveLog.slice(0, 300));
  ws = new WebSocket(url);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const waits = new Map(), listeners = [];
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.id && waits.has(m.id)) { const w = waits.get(m.id); waits.delete(m.id); m.error ? w.rej(new Error(JSON.stringify(m.error))) : w.res(m.result); }
    else if (m.method) listeners.forEach(f => f(m));
  });
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const id = ++seq; waits.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  // The Mac's side, scripted per scenario: when it answers built with land (hold, or never), and what it records.
  const bridge = s => {
    const log = window.log = { messages: [], clock: {}, at: {}, phases: [], snaps: {} };
    let finish; window.finished = new Promise(r => { finish = r; });
    const clock = () => window.__cake ? window.__cake.clock() : -1;
    // the paper bird (bright, as the preview's own check) and the pink wash, read off the canvas
    window.snap = tag => {
      const c = document.getElementById('flight'), pen = c.getContext('2d');
      const bytes = pen.getImageData(0, 0, c.width, c.height).data;
      let bright = 0, pink = 0, any = 0, total = 0;
      for (let i = 0; i < bytes.length; i += 64) {
        total++;
        if (bytes[i + 3] > 0) any++;
        if (bytes[i + 1] > 175 && bytes[i + 2] > 200 && bytes[i + 3] > 210) bright++;
        if (bytes[i] > 200 && bytes[i + 1] < 110 && bytes[i + 2] > 100 && bytes[i + 2] < 150 && bytes[i + 3] > 240) pink++;
      }
      const names = document.getElementById('names');
      log.snaps[tag] = { bright, pink: pink / total, any, total, clock: clock(), phase: c.dataset.phase,
        canvasOpacity: +getComputedStyle(c).opacity, body: +getComputedStyle(document.body).opacity, names: +getComputedStyle(names).opacity,
        app: document.getElementById('app').textContent, release: document.getElementById('release').textContent,
        version: document.getElementById('version').textContent };
    };
    addEventListener('DOMContentLoaded', () => new MutationObserver(() => log.phases.push([document.getElementById('flight').dataset.phase, Math.round(clock())]))
      .observe(document.getElementById('flight'), { attributes: true, attributeFilter: ['data-phase'] }));
    window.webkit = { messageHandlers: { cake: { postMessage(json) {
      const m = JSON.parse(json);
      log.messages.push(m.type);
      log.clock[m.type] = Math.round(clock());
      log.at[m.type] = performance.now();
      if (m.type === 'shown') window.snap('shown');
      if (m.type === 'built') {
        window.snap('built');
        if (s.hold !== null) setTimeout(() => { log.clock.land = Math.round(clock()); window.snap('held'); window.__cake.land({ real: true, signIn: false }); }, s.hold ?? 0);
      }
      if (m.type === 'exit') { window.snap('exit'); setTimeout(() => window.snap('sweep'), s.reduce ? 60 : 900); setTimeout(() => window.snap('names'), s.reduce ? 600 : 2000); }
      if (m.type === 'done') {
        window.snap('done');
        log.transparent = [document.documentElement, document.body].every(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)');
        finish();
      }
      if (m.type === 'error') { log.error = m.why; finish(); }
    } } } };
  };

  const network = [];
  async function scenario(s) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const S = (m, p) => send(m, p, sessionId);
    const errors = [];
    const watch = m => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(JSON.stringify(m.params.args));
      if (m.method === 'Network.requestWillBeSent' && !/^(file|data):/.test(m.params.request.url)) network.push(m.params.request.url);
    };
    listeners.push(watch);
    await S('Page.enable'); await S('Runtime.enable'); await S('Network.enable');
    await S('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    const vp = s.viewport ?? { width: 1280, height: 800 };
    await S('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: false });
    await S('Page.addScriptToEvaluateOnNewDocument', { source: `(${bridge})(${JSON.stringify(s)})` });
    await S('Page.navigate', { url: pathToFileURL(html).href });
    const ev = async expr => (await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
    for (let i = 0; i < 40 && !(await ev('!!window.__cake && !!window.log')); i++) await sleep(50);
    const options = { mode: 'boot', scene: 11, afterUpdate: !!s.update, reduce: !!s.reduce, quiet: !!s.reduce || !!s.quiet,
                      headline: 'Dr. Vogel', ver: 'Master 1.91', app: s.app ?? 'Master', version: '1.91', shown: false };
    const plays = s.plays ?? 1;
    for (let i = 0; i < plays; i++) await ev(`window.__cake.play(${JSON.stringify(options)})`);
    if (s.logo !== false) await S('Runtime.evaluate', { expression: `window.__cake.logo(${JSON.stringify(s.logo ?? LOGO)})` });
    if (s.skipAt !== undefined) {
      for (let i = 0; i < 100 && !(await ev("window.log.messages.includes('shown')")); i++) await sleep(20);
      await sleep(s.skipAt); await ev('window.__cake.skip()');
    }
    const limit = s.wait ?? 20000;
    const outcome = await ev(`Promise.race([window.finished.then(() => 'finished'), new Promise(r => setTimeout(() => r('waiting'), ${limit}))])`);
    if (outcome === 'waiting' && s.skipAfterWait) { await ev('window.snap("late")'); await ev('window.__cake.skip()'); await ev('window.finished'); }
    const log = await ev('window.log');
    log.outcome = outcome;
    log.media = await ev("document.querySelectorAll('audio,video,img').length");
    listeners.splice(listeners.indexOf(watch), 1);
    await send('Target.closeTarget', { targetId });
    assert.deepEqual(errors, [], s.name + ' errors');
    assert.equal(log.media, 0, 'no audio, video or image elements (the logo is drawn into the canvas only)');
    assert.ok(!log.messages.includes('sfx'), 'Master never asks for a sound');
    return log;
  }

  const order = log => JSON.stringify(log.messages);
  // The phase the preview's flight.js gives at scene time t for a reveal at `reveal` (ms). Frames come when the renderer
  // gives them (headless software drawing skips some), so every frame drawn is checked against its own time instead.
  const expected = (t, reveal) => t < 625 ? 'flapping' : t < 1530 ? 'departing' : t < reveal + 120 ? 'waiting' : t < reveal + 1520 ? 'foreground-flight' : 'complete';
  const offPhase = (log, reveal, slack = 20) => log.phases.filter(([p, t]) => t >= 0
    && p !== expected(t, reveal) && p !== expected(t - slack, reveal) && p !== expected(t + slack, reveal));
  const first = (log, phase) => (log.phases.find(([p, t]) => p === phase && t >= 0) ?? [])[1];
  const done = (name, log) => {
    ok(`${name}: faded away and cleared`, log.snaps.done.body === 0 && log.snaps.done.any === 0, log.snaps.done);
    ok(`${name}: leaves the desktop showing (transparent page)`, log.transparent === true);
  };

  // 1. Master ready as soon as the bird is off the screen: centred and flapping, down left off the screen, the sweep, the names.
  let log = await scenario({ name: 'ready at once', hold: 0 });
  ok('ready at once: ready, shown, built, exit, done', order(log) === JSON.stringify(['ready', 'shown', 'built', 'exit', 'done']), log.messages);
  ok('the first frame is already the pink and the bird at the centre when the window is asked in (shown), never white',
     log.snaps.shown.pink > 0.6 && log.snaps.shown.bright > 100 && log.snaps.shown.bright / log.snaps.shown.total < 0.2 && log.snaps.shown.phase === 'flapping', log.snaps.shown);
  ok('the window fades in from nothing (canvas opacity 0 when shown)', log.snaps.shown.canvasOpacity === 0, log.snaps.shown);
  const sweep = first(log, 'foreground-flight'), complete = first(log, 'complete');
  const gaps = log.phases.slice(1).map(([, t], i) => t - log.phases[i][1]).filter(g => g > 0);
  console.log(`# ${log.phases.length} frames recorded, longest gap ${Math.max(...gaps)} ms (headless software drawing)`);
  ok('every frame is in the preview\'s phase for its time: flapping to 625, departing to 1530, waiting, the sweep, complete',
     offPhase(log, Math.max(1530, log.clock.land)).length === 0 && log.phases.some(([p]) => p === 'departing'), offPhase(log, Math.max(1530, log.clock.land)).slice(0, 4));
  ok('off the screen at 1530 ms, and only then asks if Master is ready', log.clock.built >= 1530 && log.clock.built < 1600, log.clock);
  ok('waiting: the pink is fully up and no bird on screen', log.snaps.built.pink > 0.95 && log.snaps.built.bright === 0, log.snaps.built);
  ok('the reveal comes when the Mac answers (exit), not before', log.clock.exit >= log.clock.land && log.clock.exit < log.clock.land + 60, log.clock);
  ok('the sweep starts 120 ms after the reveal and lasts 1400 ms', sweep >= log.clock.land + 120 && sweep < log.clock.land + 190 && complete - sweep >= 1390 && complete - sweep < 1460, { sweep, complete, clock: log.clock });
  ok('in the sweep the bird is close and big over the app, the pink gone', log.snaps.sweep.phase === 'foreground-flight' && log.snaps.sweep.bright > 300 && log.snaps.sweep.pink < 0.05, log.snaps.sweep);
  ok('then the names: the app as Master, the release Dr. Vogel, the version 1.91',
     log.snaps.names.names > 0.99 && log.snaps.names.app === 'Master' && log.snaps.names.release === 'Dr. Vogel' && log.snaps.names.version === '1.91' && log.snaps.names.bright === 0, log.snaps.names);
  const tail = log.at.done - log.at.exit;
  ok('gone 3.36 s after the reveal (120 ms, the 1.4 s sweep, the names 1.84 s)', tail >= 3300 && tail < 3700, tail);
  done('ready at once', log);

  // 2. Master slow to be ready: the bird waits off screen, the pink stays up, no sweep before the Mac answers.
  log = await scenario({ name: 'Master slow', hold: 2500 });
  ok('slow: exit only after the Mac answers', log.messages.indexOf('exit') > log.messages.indexOf('built') && log.clock.exit >= log.clock.built + 2450, log.clock);
  ok('slow: still waiting off screen while held, pink up', log.snaps.held.phase === 'waiting' && log.snaps.held.pink > 0.95 && log.snaps.held.bright === 0, log.snaps.held);
  ok('slow: no sweep before the reveal', log.phases.every(([p, t]) => p !== 'foreground-flight' || t >= log.clock.land + 120), log.phases.filter(([p]) => p === 'foreground-flight').slice(0, 2));
  ok('slow: every frame in the preview\'s phase for its time with the late reveal', offPhase(log, log.clock.land).length === 0, offPhase(log, log.clock.land).slice(0, 4));
  done('Master slow', log);

  // 3. Master never answers (the Mac's holdMax and guard take the window away): the page never sweeps or exits by itself.
  log = await scenario({ name: 'never ready', hold: null, wait: 5000, skipAfterWait: true });
  ok('never ready: no exit, no sweep in 5 s, still waiting off screen', log.outcome === 'waiting' && !log.messages.slice(0, -1).includes('exit')
     && !log.phases.some(([p]) => p === 'foreground-flight') && log.snaps.late.phase === 'waiting' && log.snaps.late.pink > 0.95, { m: log.messages, late: log.snaps.late });
  ok('never ready: the skip still takes it away', log.messages.at(-1) === 'done');

  // 4. Reduce Motion: calm, no flight. The still bird at the centre on the pink until Master is ready, then a 240 ms fade.
  log = await scenario({ name: 'reduce motion', reduce: true, hold: 300 });
  ok('reduce: ready, shown, built, exit, done', order(log) === JSON.stringify(['ready', 'shown', 'built', 'exit', 'done']), log.messages);
  ok('reduce: no flight at all (only waiting, then complete)', log.phases.every(([p]) => p === 'waiting' || p === 'complete'), log.phases);
  ok('reduce: asks if Master is ready at once', log.clock.built < 100, log.clock);
  ok('reduce: the still bird is at the centre', log.snaps.built.bright > 100, log.snaps.built);
  ok('reduce: the names show without motion, then it fades', log.snaps.names.names > 0.99 && log.snaps.names.release === 'Dr. Vogel', log.snaps.names);
  done('reduce motion', log);

  // 5. Esc or a click early: fades at once, nothing else asked.
  log = await scenario({ name: 'early skip', hold: 0, skipAt: 300 });
  ok('early skip: ready, shown, done (no built, no exit)', order(log) === JSON.stringify(['ready', 'shown', 'done']), log.messages);
  done('early skip', log);

  // 6. A logo that is not a PNG data URL, or no logo at all: an error at once, or nothing ever shown (the Mac's 3 s wait).
  log = await scenario({ name: 'bad logo', logo: 'data:text/plain;base64,AAAA' });
  ok('bad logo: an error, never shown', log.error && !log.messages.includes('shown'), log);
  log = await scenario({ name: 'broken png', logo: 'data:image/png;base64,AAAA' });
  ok('broken png: an error, never shown', log.error && !log.messages.includes('shown'), log);
  log = await scenario({ name: 'no logo', logo: false, wait: 1500 });
  ok('no logo: nothing drawn, never asks to be shown', log.outcome === 'waiting' && JSON.stringify(log.messages) === JSON.stringify(['ready']), log.messages);

  // 7. A second start into the same page (a replay, a reload of the scene): one clean run, the same order.
  log = await scenario({ name: 'second start', hold: 0, plays: 2 });
  ok('second start: one run only', order(log) === JSON.stringify(['ready', 'shown', 'built', 'exit', 'done']), log.messages);
  done('second start', log);

  // 8. A small display, and a renamed app keeps its own name.
  log = await scenario({ name: 'small display', hold: 0, viewport: { width: 640, height: 400 }, app: 'My Lists' });
  ok('small display: the same order and the person\'s own app name', order(log) === JSON.stringify(['ready', 'shown', 'built', 'exit', 'done']) && log.snaps.names.app === 'My Lists', log.snaps.names);

  ok('nothing left this Mac: no network request at all', network.length === 0, network);
  const page = readFileSync(path.join(root, 'ui/master.html'), 'utf8');
  ok('the page asks for no sound and loads nothing from outside', !/sfx|<audio|<video|<img|https?:\/\//.test(page.replace(/<!--[\s\S]*?-->/g, '')));
  ok('the page only takes images from a data URL', /img-src data:;/.test(page) && /default-src 'none'/.test(page));
  ok('no em or en dashes in the page', !/[\u2013\u2014]/.test(page));
  console.log(`\n${passed} passed`);
} finally {
  try { ws?.close(); } catch {}
  brave.kill('SIGTERM');
  await sleep(400);
  if (brave.exitCode === null) brave.kill('SIGKILL');
  rmSync(scratch, { recursive: true, force: true });
}
