// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/pageflow.test.ts
// Moving from page to page, the new way (24 Dec 2026): the numbers in core/pageflow.ts, and the rule that a move does no work per frame
// but transform and opacity. The drawing code (views/pageflow.ts) runs here against a small stand in page that counts every read,
// every style it is given and every element it touches. Nothing is started: no browser, no sound.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const F = await import("../src/core/pageflow.ts");
let n = 0; const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);
const room = { wide: 1710, col: 868, open: false }, WAYS = ["wave", "depth", "turn"] as const;

ok("at rest a page is exactly where it belongs, in every way", () => { for (const w of WAYS) for (const list of [true, false]) for (const k of [-1, 0, 1]) for (const leaving of [true, false]) { const p = F.pose(w, list, 0, room, k, leaving); near(p.x, 0); near(p.s, 1); near(p.r, 0); near(p.z, 0); near(p.o, 1); } });
ok("the tasks go one to one with the fingers from the first pixel", () => { for (const px of [1, 2, 5, 40, 400]) near(F.pose("wave", true, -px / 868, room).x, -px, 1e-6); });
ok("every panel starts with the first pixel and has arrived with the last, whatever its place in the wave", () => { for (const k of [-1, -.4, 0, .6, 1]) { assert.ok(F.waved(.01, k) > .005); assert.equal(F.waved(0, k), 0); near(F.waved(1, k), 1); let was = 0; for (let u = 0; u <= 1; u += .02) { const v = F.waved(u, k); assert.ok(v >= was - 1e-12); was = v; } } assert.ok(F.waved(.4, -1) > F.waved(.4, 1), "the first ones are ahead"); });
ok("a page a whole page away does not show, and the panels of two pages never both show in full", () => { for (const w of WAYS) { assert.ok(F.pose(w, false, 1, room, 0).o < .001); for (let p = 0; p <= 1; p += .05) assert.ok(F.pose(w, false, -p, room, 0, true).o + F.pose(w, false, 1 - p, room, 0, false).o < 1.25, `${w} ${p}`); } });
ok("panels never travel across the tasks: at most a fifth of the screen", () => { for (const w of WAYS) for (let d = -1; d <= 1; d += .05) assert.ok(Math.abs(F.pose(w, false, d, room, 1, true).x) <= 1710 / 5); });
ok("letting go: never longer than 0.3 s, it starts where the fingers were with their speed, and stands still at the end", () => {
  assert.ok(F.HOME_MS <= 300); assert.ok(F.homeMs(868, 868) <= F.HOME_MS); assert.ok(F.homeMs(30, 868) < F.homeMs(600, 868));
  for (const [x0, v0] of [[-300, -1.5], [-300, 0], [-600, -.4], [-100, -6]] as const) {
    const ms = F.homeMs(-868 - x0, 868); near(F.glideAt(0, x0, v0, -868, ms), x0); assert.equal(F.glideAt(ms, x0, v0, -868, ms), -868);
    if (Math.abs(v0) < 3) near(F.glideV(0, x0, v0, -868, ms), v0, Math.max(.35, Math.abs(v0) * .35) + Math.abs(-868 - x0) * 8.2 / ms * 8.2 / ms);
    let was = x0; for (let t = 0; t <= ms; t += 4) { const x = F.glideAt(t, x0, v0, -868, ms); assert.ok(x <= was + .5 && x >= -868 - .5, `no bounce, never past its place: ${x} at ${t}`); was = x; }
    assert.ok(Math.abs(F.glideAt(ms - 17, x0, v0, -868, ms) + 868) < 6, "no jump in the last frame");
  }
});
ok("turned back: a flick back goes back even from far; short stays; a third goes on", () => {
  assert.equal(F.goesTo(2, 5, -700, 1, 868), 2); assert.equal(F.goesTo(2, 5, -700, 0, 868), 3); assert.equal(F.goesTo(2, 5, -100, 0, 868), 2); assert.equal(F.goesTo(2, 5, -60, -1, 868), 3); assert.equal(F.goesTo(0, 5, 700, 1, 868), 0); });
ok("the list's scroll place: the day's top stays, and past it the new page starts at its own top", () => { assert.equal(F.landScroll(0, 380, 2000), 0); assert.equal(F.landScroll(200, 380, 2000), 200); assert.equal(F.landScroll(1500, 380, 2000), 356); assert.equal(F.landScroll(1500, 380, 0), 0); });

// ---------- no work per frame that is not needed ----------
let reads = 0, writes: string[] = [], anims = 0;
class El {
  children: El[] = []; dataset: Record<string, string> = {}; kind: string; style: Record<string, unknown>; parentElement: El | null = null; offsetLeft = 0; offsetWidth = 22;
  classList = { add: () => { writes.push("class"); }, remove: () => { writes.push("class"); } }; ownerDocument = { documentElement: { hasAttribute: () => true } };
  box: { left: number; top: number; width: number; height: number };
  constructor(kind: string, box = { left: 0, top: 0, width: 200, height: 100 }) { this.kind = kind; this.box = box;
    this.style = new Proxy({ setProperty: (k: string) => { writes.push(k); }, removeProperty: (k: string) => { writes.push(k); }, getPropertyValue: () => "" } as Record<string, unknown>, { set: (o, k, v) => { writes.push(String(k)); o[k as string] = v; return true; }, get: (o, k) => o[k as string] ?? "" }); }
  add(...c: El[]) { for (const x of c) { x.parentElement = this; this.children.push(x); } return this; }
  getBoundingClientRect() { reads++; return this.box; }
  getAnimations() { return []; }
  animate(f: Record<string, unknown>[]) { anims++; for (const k of new Set(f.flatMap((x) => Object.keys(x)))) assert.ok(k === "transform" || k === "opacity", `an animation of ${k}`); return { cancel() {}, finished: Promise.resolve(), currentTime: 0 }; }
  all(): El[] { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(q: string) { reads++; return this.all().filter((e) => q.split(",").some((s) => s.includes(e.kind) && (!s.includes("data-park") || e.dataset.park !== undefined))); }
  querySelector(q: string) { return this.querySelectorAll(q)[0] ?? null; }
}
(globalThis as Record<string, unknown>).HTMLElement = El;
(globalThis as Record<string, unknown>).window = { innerWidth: 1710, innerHeight: 1107 };
(globalThis as Record<string, unknown>).getComputedStyle = () => { reads++; return { opacity: "1", transform: "none", visibility: "visible" }; };
const V = await import("../src/views/pageflow.ts").catch(async () => {
  // The app's own imports have no file endings: give this one file the ending and load it from its text.
  const t = readFileSync(new URL("../src/views/pageflow.ts", import.meta.url), "utf8").replace('"../core/pageflow"', JSON.stringify(new URL("../src/core/pageflow.ts", import.meta.url).href));
  const { stripTypeScriptTypes } = await import("node:module"); return import("data:text/javascript," + encodeURIComponent(stripTypeScriptTypes(t))) as Promise<typeof import("../src/views/pageflow.ts")>;
});
const page = () => {
  const root = new El(".tm-overlay"), pager = new El(".tl-pager"), track = new El(".tl-track"), dots = new El(".tl-dots"), ids = ["a", "b", "c"];
  for (const id of ids) { const l = new El(".tl-page", { left: 421, top: 400, width: 868, height: 3000 }); l.dataset.page = id; track.add(l); }
  root.add(pager.add(track), dots.add(new El(".tl-pill"), ...ids.map(() => new El(".tl-dot"))), new El(".tl-strip"), new El(".pf-light"));
  for (const [i, id] of ids.entries()) for (let k = 0; k < 14; k++) { const s = new El(".ed-slot"); s.dataset.pg = id; if (i !== 1) s.dataset.park = ""; root.add(s.add(new El("panel", { left: k % 2 ? 40 : 1400, top: 60 + 70 * k, width: 260, height: 60 }))); }
  return { root, track, ids };
};
ok("a frame under the fingers reads nothing and writes only transform and opacity", () => {
  for (const way of WAYS) {
    const { root, track, ids } = page(), f = V.flowBegin(way, root as never, track as never, ids, 1, () => true, 868, () => 0, false);
    assert.equal(f.parts.length, 3 + 3 * 14); V.flowPaint(f, 1); reads = 0; writes = [];
    for (let x = 1; x <= 60; x++) V.flowPaint(f, 1 + x / 120);
    assert.equal(reads, 0, `${way}: ${reads} reads in 60 frames`); assert.deepEqual([...new Set(writes)].sort(), ["opacity", "transform"], way);
    assert.ok(writes.length <= 60 * (f.parts.length * 2 + 4)); writes = []; V.flowPaint(f, 1.5); V.flowPaint(f, 1.5); assert.ok(writes.length <= f.parts.length * 0 + 8, `a frame where nothing moved writes nothing to the parts (${writes.length})`);
  }
});
ok("letting go is one animation for each part, and then not one line of ours runs until it stands still", () => {
  const { root, track, ids } = page(), f = V.flowBegin("wave", root as never, track as never, ids, 1, () => true, 868, () => 0, false); V.flowPaint(f, 1.3); reads = 0; anims = 0;
  let asked = 0; V.flowRun(f, (t) => { asked++; return 1.3 + 0.7 * t / 300; }, 300, 2);
  assert.equal(reads, 0); assert.ok(anims > 20 && anims <= f.parts.length + 3); assert.ok(asked <= 20, "worked out once, before it plays");
  V.flowEnd(f); assert.ok(f.parts.every((p) => (p.el.style as unknown as Record<string, unknown>).transform === "" && (p.el.style as unknown as Record<string, unknown>).willChange === ""), "every element as it was");
});
ok("a move draws nothing with React: the pages beside are built in a quiet moment, the page lands after it stands still", () => {
  const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1"), lp = strip(readFileSync(new URL("../src/views/ListPager.tsx", import.meta.url), "utf8"));
  const cut = (a: string, b: string) => { const i = lp.indexOf(a), j = lp.indexOf(b, i); assert.ok(i > 0 && j > i, a); return lp.slice(i, j); };
  assert.doesNotMatch(cut("const flowFrame =", "const catchGlide ="), /flushSync|setPark|setFresh|setActive|getBoundingClientRect|getComputedStyle|querySelector/);
  assert.doesNotMatch(cut("const flowHome =", "const flowLand ="), /flushSync|setPark|setFresh|setActive|getBoundingClientRect|getComputedStyle/);
  assert.match(cut("const later =", "const scroller ="), /st\.current\.moving\) \{ later\(\); return; \}[\s\S]*startTransition/);
  assert.match(strip(readFileSync(new URL("../src/master.ts", import.meta.url), "utf8")), /opening === false && st\.unlocked && holdWhileMoving/, "new data waits for the end of a move, a lock does not");
});
console.log(`\n${n} passed`);
