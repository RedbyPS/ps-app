// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/master-gym.test.ts
// The Master Gym (23 Dec 2026): it is only on behind the phone's switch, the old screen stays as it was for the website and
// the Mac, every old thing still has a place, and the shared look touches nothing without its class. Reads the source only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const rd = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const css = (p: string) => rd(p).replace(/\/\*[\s\S]*?\*\//g, "");
const live = rd("fitness/live.ts"), screen = rd("gos/master/GymLive.tsx"), home = rd("gos/master/GymHome.tsx"), app = rd("fitness/FitnessApp.tsx"), parts = rd("gos/master/GymParts.tsx");

ok("only the phone's pop up, and only with the switch on", () => {
  assert.match(app, /const mx = MASTER_GYM && !!chrome && !desk;/);
  assert.match(rd("fitness/FitMini.tsx"), /MASTER_GYM \? " gym-look" : ""/);
});
ok("the shared look does nothing without the class gym-look or a gy- part", () => {
  for (const sel of css("fitness/gym-look.css").matchAll(/(^|})\s*([^{}@]+)\{/g)) for (const s of sel[2].split(/,(?![^()]*\))/)) assert.match(s, /gym-look|\.gy-/, s.trim());
});
ok("the phone's layout does nothing to another screen", () => {
  const body = css("gos/master/gym.css");
  for (const sel of body.matchAll(/(^|})\s*([^{}@]+)\{/g)) for (const s of sel[2].split(/,(?![^()]*\))/)) assert.match(s, /\.gx|gym-look|html\[data-master-gym\]|\.gy-/, s.trim());
});
ok("saving goes only through the store, and the rest only through rest.ts", () => {
  for (const f of [live, screen, home, parts]) { assert.doesNotMatch(f, /core\/vault/); assert.doesNotMatch(f, /gosPost|endsAt/); }
  assert.match(live, /rest\.start\(\{ sec: restFor\(e, v\.prefs\)/);
  assert.match(live, /if \(more && !s\.drop\) rest\.start/);   // a drop set never starts a rest
});
ok("a double tap on Log is one set", () => assert.match(live, /if \(now - logged\.current < LOG_GAP\) return;/));
ok("nothing is lost: every part of a workout has its place", () => {
  for (const w of ["AddPanel", "ScanPanel", "RestBig", "SetsChip", "RestChip", "SquadChip", "CommentBox", "CommentLine", "BestBadge", "ExPic", "GymMore", "Pager", "Drain"]) assert.ok(screen.includes(`<${w}`), w);
  for (const w of ["l.extra(e, true)", "l.endEx(e)", "l.removeSet(e, spare)", "l.removeEx(e)", "exMove(l.id, e.id, -1)", "exMove(l.id, e.id, 1)", "exSwap(", "l.unlog(cur, set)", "l.undoIt", "l.finish(name)", "l.discard()", "l.hint.use", "e.note", "GX.offline"]) assert.ok(screen.includes(w), w);
  for (const w of ["SleepToday", "ActivityRow", "SetupCard", "Shortcuts", "SyncAndLight", "GX.resume", "<Repeat", "free: true", "gymTimes"]) assert.ok(home.includes(w), w);
  const words = rd("gos/master/gymwords.ts");
  for (const k of ["plan", "history", "bests", "exercises", "sleep", "squad", "setup", "settings"]) assert.ok(words.includes(`k: "${k}"`), k);
});
ok("no long dashes in the new files", () => { for (const f of [live, screen, home, app, parts, rd("gos/master/gymwords.ts"), rd("gos/master/gym.css"), rd("fitness/gym-look.css")]) assert.doesNotMatch(f, /[\u2013\u2014]/); });
console.log(`${n} checks passed`);
