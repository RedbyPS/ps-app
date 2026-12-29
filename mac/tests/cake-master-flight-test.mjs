// node tests/cake-master-flight-test.mjs. Master 1.91 Dr. Vogel: the page's flight (ui/master.html, between flight:begin and
// flight:end) against the approved preview's flight.js (a frozen copy, tests/fixtures/vogel-preview-flight.js, its hash
// checked). Both run in plain Node against a recording stand in for the canvas: every drawing call at every sampled
// time must be the same, call for call, number for number. Then the timing table and the readiness rules. No browser,
// no window, no network, nothing started.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const PREVIEW_SHA = '9a66dbef428e43e4d07035cf84feceadd39a6390033b8dd06645e243958fc543';
let passed = 0;
const ok = (name, cond, detail) => { assert.ok(cond, name + (detail === undefined ? '' : ': ' + JSON.stringify(detail))); passed++; console.log('ok - ' + name); };

const previewText = readFileSync(root + 'tests/fixtures/vogel-preview-flight.js', 'utf8');
ok('the preview copy is the verified flight.js, unchanged', createHash('sha256').update(previewText).digest('hex') === PREVIEW_SHA);
const page = readFileSync(root + 'ui/master.html', 'utf8');
const mine = page.slice(page.indexOf('*/', page.indexOf('/* flight:begin')) + 2, page.indexOf('/* flight:end */'));
const theirs = previewText.slice(previewText.indexOf('const dimensions'), previewText.indexOf('function complete()'));
ok('both flight sections found', mine.includes('function paint(time)') && theirs.includes('function paint(time)'));

// A canvas that records what is drawn. Layers are named stand ins (the pixels are the logo's own, checked elsewhere).
function stage(src, { w, h, dpr, quiet, preview }) {
  const calls = [];
  let grad = 0;
  const gradient = (...a) => { const id = 'g' + (++grad); calls.push(['gradient', id, ...a]); return { id, addColorStop: (...s) => calls.push(['stop', id, ...s]) }; };
  const ctx = {};
  for (const m of ['setTransform', 'clearRect', 'save', 'restore', 'translate', 'rotate', 'scale', 'fillRect']) ctx[m] = (...a) => calls.push([m, ...a]);
  ctx.drawImage = (layer, ...a) => calls.push(['drawImage', layer.name, ...a]);
  ctx.createRadialGradient = gradient;
  Object.defineProperty(ctx, 'globalAlpha', { set: v => calls.push(['globalAlpha', v]) });
  Object.defineProperty(ctx, 'fillStyle', { set: v => calls.push(['fillStyle', v.id ?? v]) });
  const canvas = { width: 0, height: 0, dataset: {} };
  const win = { innerWidth: w, innerHeight: h, devicePixelRatio: dpr };
  const doc = { createElement() { throw new Error('not used'); } };
  const reduce = { matches: quiet };
  const tail = preview
    ? 'return { paint, resize, ready(v) { readyAt = v; }, layers(v) { layers = v; } };'
    : 'return { paint, resize, ready(v) { readyAt = v; }, layers(v) { layers = v; }, quiet(v) { quiet = v; } };';
  const scene = new Function('ctx', 'canvas', 'window', 'document', 'reduce', 'still', src + '\n' + tail)(ctx, canvas, win, doc, reduce, null);
  scene.layers({ paper: { name: 'paper' }, far: { name: 'far' }, near: { name: 'near' }, body: { name: 'body' } });
  if (!preview) scene.quiet(quiet);
  scene.resize();
  return {
    at(time, readyAt) { scene.ready(readyAt); calls.length = 0; grad = 0; const finished = scene.paint(time); return { calls: JSON.stringify(calls), raw: calls.slice(), phase: canvas.dataset.phase, finished }; }
  };
}

// 1. Call for call against the preview: four screens, nine ready moments (never, early, at the edge, the preview's own,
// late), every 5 ms for 7 s, the full flight and the quiet one.
const screens = [{ w: 1710, h: 1112, dpr: 2 }, { w: 1280, h: 800, dpr: 1 }, { w: 2560, h: 1440, dpr: 2 }, { w: 640, h: 400, dpr: 1 }];
const readies = [undefined, 0, 200, 900, 1529, 1530, 1710, 2600, 4000];
let frames = 0;
const mismatches = [];
for (const screen of screens) for (const quiet of [false, true]) {
  const a = stage(mine, { ...screen, quiet, preview: false });
  const b = stage(theirs, { ...screen, quiet, preview: true });
  for (const readyAt of readies) for (let t = 0; t <= 7000; t += 5) {
    const x = a.at(t, readyAt), y = b.at(t, readyAt);
    frames++;
    if (x.calls !== y.calls || x.phase !== y.phase || x.finished !== y.finished) mismatches.push({ screen, quiet, readyAt, t, mine: x.phase, preview: y.phase });
  }
}
ok(`every frame draws exactly what the preview draws (${frames} frames)`, mismatches.length === 0, mismatches.slice(0, 3));

// 2. The timing table, read off the page's own phases (1280 x 800).
function transitions(quiet, readyAt, until = 8000) {
  const s = stage(mine, { w: 1280, h: 800, dpr: 1, quiet, preview: false });
  const out = [];
  let last;
  for (let t = 0; t <= until; t += 1) {
    const { phase } = s.at(t, readyAt);
    if (phase !== last) { out.push([phase, t]); last = phase; }
  }
  return out;
}
const table = {};
for (const readyAt of [undefined, 900, 1530, 1710, 4000]) table[`ready ${readyAt ?? 'never'}`] = transitions(false, readyAt);
table['quiet ready 200'] = transitions(true, 200);
console.log('# phase transitions (ms on the scene clock)');
for (const [k, v] of Object.entries(table)) console.log(`#   ${k}: ${v.map(([p, t]) => `${p}@${t}`).join(' ')}`);
const same = (got, want) => JSON.stringify(got) === JSON.stringify(want);
ok('ready at the preview\'s 1710 ms: flapping 0, departing 625, waiting 1530, sweep 1830, complete 3230',
   same(table['ready 1710'], [['flapping', 0], ['departing', 625], ['waiting', 1530], ['foreground-flight', 1830], ['complete', 3230]]), table['ready 1710']);
ok('ready early (900 ms, the bird still flying): the reveal waits for the bird to be off screen, sweep at 1650',
   same(table['ready 900'], [['flapping', 0], ['departing', 625], ['waiting', 1530], ['foreground-flight', 1650], ['complete', 3050]]), table['ready 900']);
ok('ready exactly as the bird leaves: sweep at 1650', same(table['ready 1530'], table['ready 900']), table['ready 1530']);
ok('ready late (4000 ms): waits off screen, sweep at 4120, complete 5520',
   same(table['ready 4000'], [['flapping', 0], ['departing', 625], ['waiting', 1530], ['foreground-flight', 4120], ['complete', 5520]]), table['ready 4000']);
ok('never ready: no sweep, ever (waits off screen)', same(table['ready never'], [['flapping', 0], ['departing', 625], ['waiting', 1530]]), table['ready never']);
ok('quiet: no flight at all, the calm still bird until ready, then a 240 ms fade', same(table['quiet ready 200'], [['waiting', 0], ['complete', 440]]), table['quiet ready 200']);

// 3. Readiness ordering frame by frame: before the reveal the pink is fully up and no bird is near the bottom.
const curtainAlpha = raw => { const i = raw.findIndex(c => c[0] === 'fillRect' && c[3] > 2); const a = raw.slice(0, i).reverse().find(c => c[0] === 'globalAlpha'); return i < 0 ? 0 : a ? a[1] : 1; };
let early = [];
for (const readyAt of [undefined, 900, 1710, 4000]) {
  const s = stage(mine, { w: 1280, h: 800, dpr: 1, quiet: false, preview: false });
  const reveal = Math.max(1530, readyAt ?? Infinity);
  for (let t = 0; t <= 9000; t += 5) {
    const f = s.at(t, readyAt);
    if (t < reveal && curtainAlpha(f.raw) !== 1) early.push({ readyAt, t, why: 'pink lifted early' });
    if (t < reveal + 120 && f.phase === 'foreground-flight') early.push({ readyAt, t, why: 'swept early' });
    if (t >= 1530 && t < reveal + 120 && f.raw.some(c => c[0] === 'drawImage')) early.push({ readyAt, t, why: 'bird on screen while waiting' });
  }
}
ok('no lift and no sweep before Master is ready, and none before the bird is off screen', early.length === 0, early.slice(0, 3));
const s1 = stage(mine, { w: 1280, h: 800, dpr: 1, quiet: false, preview: false });
const lift = [1710, 1780, 1850, 1900, 1995, 2000].map(t => +curtainAlpha(s1.at(t, 1710).raw).toFixed(3));
ok('the pink lifts over 285 ms from the reveal', lift[0] === 1 && lift[1] > 0 && lift[1] < 1 && lift[4] === 0 && lift[5] === 0, lift);

// 4. No white flash, no white impact: the only fills are the pink wash and the dark shadow, never white or near white.
const colours = new Set();
for (const quiet of [false, true]) {
  const s = stage(mine, { w: 1280, h: 800, dpr: 1, quiet, preview: false });
  for (let t = 0; t <= 6000; t += 10) for (const c of s.at(t, 1710).raw) if (c[0] === 'stop') colours.add(c[3]);
}
const white = [...colours].filter(c => /^#f{3,6}$/i.test(c) || /rgba?\(\s*2[4-5]\d\s*,\s*2[4-5]\d\s*,\s*2[4-5]\d/.test(c));
ok('fills are the pink wash and the dark shadow only', white.length === 0 && [...colours].every(c => /^#(eb587f|e64a78|d94372)$/.test(c) || /^rgba\(91, 0, 43, /.test(c)), [...colours]);
const code = page.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
ok('the page never fills white anywhere (no flash, no impact)', !/#fff\b|#ffffff|white|rgba?\(255, ?255, ?255/i.test(code));

// 5. The words come from the Mac, never typed into the page; only the names, the version and the page title.
ok('no product, release or version words are written into the page', !/Master|1\.91|Dr\./.test(page.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')));
ok('no em or en dashes in the page or this test', !/[\u2013\u2014]/.test(page) && !/[\u2013\u2014]/.test(readFileSync(fileURLToPath(import.meta.url), 'utf8')));
console.log(`\n${passed} passed`);
