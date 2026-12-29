// node tests/cake-nebula-page-test.mjs [evidence dir]. Master 1.90 Nebula start scene (ui/nebula.html) against a stand in for
// Cake.swift's WK bridge. Only the installed Brave, headless, muted, in a throwaway profile, every host blocked, driven over
// its debugging port (headless --dump-dom hangs on this Mac). Master is never started; no sound; nothing is sent anywhere.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const BRAVE = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const evidence = process.argv[2];
const scratch = mkdtempSync(path.join(tmpdir(), 'cake-nebula-'));
const html = path.join(scratch, 'nebula.html');
copyFileSync(path.join(root, 'ui/nebula.html'), html);
const PORT = 9400 + Math.floor(Math.random() * 400);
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
const ok = (name, cond, detail) => { assert.ok(cond, name + (detail ? ': ' + JSON.stringify(detail) : '')); passed++; console.log('ok - ' + name); };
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

  // The bridge Cake.swift gives the page, scripted per scenario: how it answers aim and built, and when it skips.
  const bridge = s => {
    const t0 = () => window.__t0 ?? performance.now();
    const log = window.log = { messages: [], at: {}, snaps: {}, frames: [] };
    let finish; window.finished = new Promise(r => { finish = r; });
    const rect = id => { const e = document.getElementById(id); const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, o: +getComputedStyle(e).opacity }; };
    window.snap = tag => { log.snaps[tag] = { island: rect('island'), orb: rect('orb'), body: +getComputedStyle(document.body).opacity }; };
    window.webkit = { messageHandlers: { cake: { postMessage(json) {
      const m = JSON.parse(json);
      log.messages.push(m.type);
      log.at[m.type] = performance.now() - t0();
      if (m.type === 'aim') setTimeout(() => window.__cake.aimed(s.aim === undefined ? { target: s.target } : s.aim), 40);
      if (m.type === 'built') {
        window.snap('built');
        setTimeout(() => { window.snap('held'); window.__cake.land(s.land ?? { real: true, signIn: false, target: s.target }); }, s.hold ?? 30);
      }
      if (m.type === 'exit') window.snap('exit');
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
      if (m.method === 'Network.requestWillBeSent' && !m.params.request.url.startsWith('file:')) network.push(m.params.request.url);
    };
    listeners.push(watch);
    await S('Page.enable'); await S('Runtime.enable'); await S('Network.enable');
    await S('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    const vp = s.viewport ?? { width: 1280, height: 800 };
    await S('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: false });
    await S('Page.addScriptToEvaluateOnNewDocument', { source: `(${bridge})(${JSON.stringify(s)})` });
    await S('Page.navigate', { url: pathToFileURL(html).href });
    const ev = async expr => (await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
    for (let i = 0; i < 40 && !(await ev('!!window.__cake')); i++) await sleep(50);
    const options = { mode: 'boot', scene: 10, afterUpdate: !!s.update, reduce: !!s.reduce, quiet: !!s.quiet || !!s.reduce,
                      seconds: s.seconds, target: s.initial === undefined ? s.target : s.initial, notch: false, orb: s.orb };
    await ev(`(() => { window.__t0 = performance.now(); window.__cake.play(${JSON.stringify(options)});
      requestAnimationFrame(() => requestAnimationFrame(() => window.snap('start'))); })()`);
    if (s.skipAt !== undefined) { await sleep(s.skipAt); await ev('window.__cake.skip()'); }
    if (evidence && s.frames) {
      const dir = path.join(evidence, s.name.replace(/\W+/g, '-'));
      mkdirSync(dir, { recursive: true });
      const start = Date.now();
      for (const at of s.frames) {
        await sleep(Math.max(0, at - (Date.now() - start)));
        const { data } = await S('Page.captureScreenshot', { format: 'png' });
        writeFileSync(path.join(dir, `${String(at).padStart(5, '0')}ms.png`), Buffer.from(data, 'base64'));
      }
    }
    await ev(`Promise.race([window.finished, new Promise((_, j) => setTimeout(() => j(new Error('timed out')), 20000))])`);
    const media = await ev("document.querySelectorAll('audio,video').length");
    const log = await ev('window.log');
    listeners.splice(listeners.indexOf(watch), 1);
    await send('Target.closeTarget', { targetId });
    assert.deepEqual(errors, [], s.name + ' errors');
    assert.equal(log.error, undefined, s.name + ' page error');
    assert.equal(media, 0, 'no audio or video elements');
    assert.ok(!log.messages.includes('sfx'), 'Nebula never asks for a sound');
    assert.equal(log.snaps.done.body, 0, s.name + ' faded away');
    assert.equal(log.transparent, true, s.name + ' leaves the desktop showing');
    return log;
  }

  const W = 1280, H = 800, near = (a, b, d = 0.75) => Math.abs(a - b) <= d;
  const at = (snap, t) => near(snap.x, t.x + t.w / 2) && near(snap.y, t.y + t.h / 2) && near(snap.w, t.w) && near(snap.h, t.h);
  const upperRight = { x: 1010, y: 8, w: 220, h: 34 }, lowerLeft = { x: 40, y: 700, w: 270, h: 30 };

  // 1. An ordinary start or relaunch: brief, from the centre to the real saved place, then the real island takes over.
  let log = await scenario({ name: 'brief start', target: upperRight, seconds: 0.85, frames: [0, 200, 420, 640, 900] });
  ok('brief: ready, aim, built, exit, done', JSON.stringify(log.messages) === JSON.stringify(['ready', 'aim', 'built', 'exit', 'done']), log.messages);
  ok('brief: the island forms at the centre of the screen', near(log.snaps.start.island.x, W / 2, 2) && near(log.snaps.start.island.y, H / 2, 70), log.snaps.start.island);
  ok('brief: built after its own 0.85 s', log.at.built >= 840 && log.at.built < 1100, log.at.built);
  ok('brief: the island arrives exactly on the real saved place', at(log.snaps.built.island, upperRight), log.snaps.built.island);
  ok('brief: handoff fades in about 0.35 s', log.at.done - log.at.exit >= 300 && log.at.done - log.at.exit < 650, log.at);

  // 2. After a successful update: the fuller sequence of the same scene, the orb docked in the island.
  log = await scenario({ name: 'after update docked', update: true, target: upperRight, seconds: 5.8, orb: { docked: true },
                         frames: [100, 1000, 2000, 2800, 3600, 4400, 5200, 6000] });
  ok('update: built after its own 5.8 s', log.at.built >= 5790 && log.at.built < 6200, log.at.built);
  ok('update: arrives on the real saved place', at(log.snaps.built.island, upperRight), log.snaps.built.island);
  ok('update: the docked orb rests in the island\'s pocket', log.snaps.built.orb.o > 0.9
     && near(log.snaps.built.orb.x, upperRight.x + upperRight.h / 2, 1) && near(log.snaps.built.orb.y, upperRight.y + upperRight.h / 2, 1), log.snaps.built.orb);

  // 3. The orb out at its own spot: the scene's orb ends where the real one is, the same size.
  const spot = { x: 260, y: 560, d: 56 };
  log = await scenario({ name: 'orb out', target: upperRight, seconds: 0.85, orb: spot });
  ok('orb out: ends at the real orb\'s spot and size', near(log.snaps.built.orb.x, spot.x, 1) && near(log.snaps.built.orb.y, spot.y, 1) && near(log.snaps.built.orb.w, 56, 1), log.snaps.built.orb);
  // 4. No orb on screen: the island forms from it and it is gone into the island.
  log = await scenario({ name: 'no orb', target: lowerLeft, seconds: 0.85 });
  ok('no orb: the orb melts into the island', log.snaps.built.orb.o < 0.01, log.snaps.built.orb);
  ok('lower left saved place is honoured too', at(log.snaps.built.island, lowerLeft), log.snaps.built.island);

  // 5. The island moved before the flight: the aim answer (the latest real place) wins over the first guess.
  log = await scenario({ name: 'moved before flight', initial: lowerLeft, target: upperRight, seconds: 0.85 });
  ok('aim answer: arrives at the latest real place', at(log.snaps.built.island, upperRight), log.snaps.built.island);

  // 6. No real place known at the start (never a made up notch): it waits at the centre, then glides to the island born.
  log = await scenario({ name: 'place only known at landing', initial: null, aim: {}, seconds: 0.85,
                         land: { real: true, signIn: false, target: upperRight } });
  ok('unknown place: holds at the centre, no fabricated target', near(log.snaps.built.island.x, W / 2, 1) && near(log.snaps.built.island.y, H / 2, 1), log.snaps.built.island);
  ok('unknown place: glides onto the real island before the handoff', at(log.snaps.exit.island, upperRight), log.snaps.exit.island);

  // 7. Signed out, no island: no flight anywhere, the Sign in window follows.
  log = await scenario({ name: 'no island', initial: null, aim: {}, seconds: 0.85, land: { real: false, signIn: true } });
  ok('no island: never flies to a made up place', near(log.snaps.exit.island.x, W / 2, 1) && near(log.snaps.exit.island.y, H / 2, 1), log.snaps.exit.island);

  // 8. Master still loading: the calm loop holds on the real place until the Mac answers, never ending early.
  log = await scenario({ name: 'calm hold', target: upperRight, seconds: 0.85, hold: 1500 });
  ok('hold: no exit until Master is ready', log.at.exit - log.at.built >= 1490, log.at);
  ok('hold: the island stays on its place while held', at(log.snaps.held.island, upperRight), log.snaps.held.island);

  // 9. Esc or a click early: fades at once, no built, the Mac hands off itself.
  log = await scenario({ name: 'early skip', target: upperRight, seconds: 5.8, update: true, skipAt: 150 });
  ok('early skip: ready, aim, done (nothing else)', JSON.stringify(log.messages) === JSON.stringify(['ready', 'aim', 'done']), log.messages);
  ok('early skip: gone within about 0.3 s', log.at.done < 700, log.at);
  // 10. Skip while holding for Master.
  log = await scenario({ name: 'skip in hold', target: upperRight, seconds: 0.85, hold: 5000, skipAt: 1300 });
  ok('skip in hold: done straight away, no exit from the page', log.messages.at(-1) === 'done' && !log.messages.includes('exit') && log.at.done < 1800, log);

  // 11. Reduce Motion and Low Power: the quiet 180 ms fade at the saved places, no flight, no aim, start or update.
  for (const s of [{ name: 'reduce motion', reduce: true }, { name: 'low power after update', quiet: true, update: true }]) {
    log = await scenario({ ...s, target: upperRight, seconds: 0.18, orb: spot });
    ok(`${s.name}: ready, built, exit, done (no aim, no flight)`, JSON.stringify(log.messages) === JSON.stringify(['ready', 'built', 'exit', 'done']), log.messages);
    ok(`${s.name}: in place from the first frame`, at(log.snaps.start.island, upperRight) && near(log.snaps.start.orb.x, spot.x, 1), log.snaps.start);
    ok(`${s.name}: built after 180 ms`, log.at.built >= 170 && log.at.built < 420, log.at);
    ok(`${s.name}: fades in 180 ms`, log.at.done - log.at.exit < 400, log.at);
  }
  // 12. A small display with the island low down.
  const small = { x: 410, y: 362, w: 220, h: 32 };
  log = await scenario({ name: 'small display', viewport: { width: 640, height: 400 }, target: small, seconds: 0.85 });
  ok('small display: arrives on the real place', at(log.snaps.built.island, small), log.snaps.built.island);

  ok('nothing left this Mac: no network request at all', network.length === 0, network);
  const page = readFileSync(path.join(root, 'ui/nebula.html'), 'utf8');
  ok('the page asks for no sound and loads nothing from outside', !/sfx|<audio|<video|https?:\/\//.test(page.replace(/<!--[\s\S]*?-->/g, '')));
  ok('no em or en dashes in the page', !/[\u2013\u2014]/.test(page));
  console.log(`\n${passed} passed`);
} finally {
  try { ws?.close(); } catch {}
  brave.kill('SIGTERM');
  await sleep(400);
  if (brave.exitCode === null) brave.kill('SIGKILL');
  rmSync(scratch, { recursive: true, force: true });
}
