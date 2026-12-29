// Run: node --experimental-strip-types tests/overlay-layout.test.ts
// The floating Tab list never piles up (V1.44 #9). The developer: "this thing still keeps breaking sometimes, i go away from this
// view with tab, go back and that fixes it every time": Coming up over the task list, the Priorities header and a task
// under each other, Keep overlay and Hover mode sitting on a task.
//
// These are the plain rules only. The part that drew the real list used Playwright's WebKit, which cannot be muted and is not
// Brave, so it was taken out on 23 Dec 2026 (the developer: "make sure it's muted so no volume"). No test may start such a browser
// (tests/silent-preload.mjs). What it looked at, for a check by eye: the list hidden and shown again at many sizes, a sideways
// trackpad move, and the list scrolled down, with nothing overlapping a side panel, the top right buttons or the Keep overlay bar.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("ok -", name); };
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

// ---------- the rules ----------
const { tucked, TUCKED, topBand } = await import("../src/ui/relayout.ts");
await ok("a window under 200 x 200 is Master's tucked one pixel window: nothing is measured there", () => {
  assert.equal(TUCKED, 200);
  assert.ok(tucked(1, 1) && tucked(1710, 1) && tucked(150, 900) && tucked(NaN, 900));
  assert.ok(!tucked(200, 200) && !tucked(1710, 1112) && !tucked(800, 500));
});
await ok("the top band is the lowest top bar piece over the list column, plus a gap; none over it: no band", () => {
  const list = { left: 405, right: 1305 };
  assert.equal(topBand([{ left: 724, right: 986, bottom: 81 }, { left: 1162, right: 1686, bottom: 99 }], list), 105);
  assert.equal(topBand([{ left: 1400, right: 1686, bottom: 150 }], list), 0, "only beside the list (the row under the bar)");
  assert.equal(topBand([{ left: 0, right: 0, bottom: 300 }], list), 0, "a hidden one (no width)");
  assert.equal(topBand([], list), 0);
});
await ok("the source keeps to it: no measuring while tucked, a measure on every size, screen, font and show", () => {
  const tm = src("views/TaskMap.tsx"), ps = src("master.ts"), fit = src("ui/popfit.ts"), css = src("views/taskmap.css");
  assert.match(tm, /if \(tucked\(\)\) return;\s*\/\/ Master's hidden one pixel window/, "the glass bar keeps its last good place while hidden");
  assert.match(tm, /onRelayout\(place\)/, "and is placed again on every relayout, at once, not on a later frame");
  assert.doesNotMatch(tm.slice(tm.indexOf("function useGlassPlace"), tm.indexOf("function GlassBar")), /requestAnimationFrame/);
  assert.match(fit, /if \(tucked\(\)\) return;/);
  assert.match(ps, /relayoutNow\(\);\s*\/\/ shown again/);
  const rl = src("ui/relayout.ts");
  for (const ev of ["resize", "master-screen", "tm-relayout", "pageshow", "visibilitychange"]) assert.match(rl, new RegExp(`"${ev}"`), ev);
  assert.match(rl, /document\.fonts/, "fonts that arrive late");
  assert.match(css, /\.tm-scroll \{ position: absolute; inset: 0; overflow-x: hidden; overflow-y: auto;/, "the list box never scrolls sideways");
  assert.match(tm, /if \(el\.scrollLeft\) el\.scrollLeft = 0;/);
});

console.log(`overlay-layout: ${n} passed`);
