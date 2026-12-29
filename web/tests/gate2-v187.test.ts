// Run: node --experimental-strip-types tests/gate2-v187.test.ts
// Master 1.87 Gate 2 (9 Dec 2026): the fixes after the independent release review, each with the reviewer's own failing case.
//  - The bedtime card: one late night never fills two evenings (a record or a Reset stamp counts once, for its own evening),
//    and the card comes only on the third snooze itself.
//  - The phone: Plan Today and Smart views are panels its own Edit, then Add panel offers while the feature is On.
//  - The tick sound: the client portal's checkbox plays it, and an untick reaches the Mac so a quick re-tick plays again.
//  - The Mac: a cancelled or expired bedtime card never blocks later evenings, and an app replaced by hand runs its own
//    newer web files.
// Fictional times only. No vault, no network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as B from "../src/core/bedcheck.ts";
import { cleanCd, type CdPrefs } from "../src/core/daycount.ts";
import { defaultPhoneLayout, phoneGallery } from "../src/core/phonelayout.ts";
import { setPiecesOn } from "../src/core/tablayout.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok - " + name); };
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const M = 60_000, H = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();
const utc = (d: number, h: number, m = 0) => Date.UTC(2026, 11, d, h, m);
const snoozed = (key: string, times: number) => { let l: B.BedLog = {}; for (let i = 0; i < times; i++) l = B.bedSnooze(l, key); return l; };
const daily = (hm: string): Pick<CdPrefs, "mode" | "at" | "days"> => ({ mode: "daily", at: hm, days: cleanCd({}).days });

// ---------- the bedtime card ----------
ok("the reviewer's week: two late nights (Sunday and the Tuesday 01:00 bedtime) never make a three night card", () => {
  // Monday first: Monday 23:00, Tuesday 01:00, Wednesday 23:00, Sunday 23:00. 6 to 9 Dec 2026 is Sunday to Wednesday.
  const prefs = { mode: "week" as const, at: "23:00", days: ["23:00", "01:00", "23:00", "", "", "", "23:00"] };
  const sun = utc(6, 23), mon = utc(7, 23), tue = utc(8, 1), wed = utc(9, 23);
  assert.equal(tue - mon, 2 * H, "the Tuesday 01:00 bedtime is two hours after Monday's");
  const log: B.BedLog = { [iso(sun)]: { c: sun + 30 * M }, [iso(tue)]: { c: tue + 30 * M }, ...snoozed(iso(wed), 3) };
  const s = B.lateStreak({ log, stamps: [], autoReset: false, prefs, tz: "UTC", tonight: wed });
  assert.deepEqual(s.lateMin, [30], "Tuesday counts once; Monday 23:00 has no record of its own and never borrows Tuesday's");
  assert.equal(B.bedCard({ on: true, key: iso(wed), log, stamps: [], autoReset: false, prefs, tz: "UTC", tonight: 0 }), null);
});
ok("a record keyed to its own evening is never borrowed by the evening beside it", () => {
  const prefs = daily("23:00");
  const log: B.BedLog = { [iso(utc(8, 23))]: { c: utc(8, 23) + 40 * M } };
  const s = B.lateStreak({ log, stamps: [], autoReset: false, prefs, tz: "UTC", tonight: utc(9, 23) });
  assert.deepEqual(s.lateMin, [40]);
});
ok("one Reset stamp fills one evening only, and never one a record already counted", () => {
  const prefs = daily("23:00");
  const close8 = utc(8, 23) + 50 * M;
  // The 8th has its record; the same close is also the lastResetAt stamp. The 7th has nothing: it must stay a gap.
  const log: B.BedLog = { [iso(utc(8, 23))]: { c: close8 } };
  const s = B.lateStreak({ log, stamps: [close8], autoReset: false, prefs, tz: "UTC", tonight: utc(9, 23) });
  assert.equal(s.nights, 1);
  // A stamp late after the 6th's bedtime is nearest to the 6th: it counts there, not for the 7th as well.
  const s2 = B.lateStreak({ log: {}, stamps: [utc(7, 0, 30)], autoReset: false, prefs, tz: "UTC", tonight: utc(9, 23) });
  assert.equal(s2.nights, 0, "the 8th has no record and no stamp near it: the streak stops at once");
  const s3 = B.lateStreak({ log: {}, stamps: [utc(9, 0, 20), utc(8, 0, 20), utc(7, 0, 20)], autoReset: false, prefs, tz: "UTC", tonight: utc(9, 23) });
  assert.deepEqual(s3.lateMin, [80, 80, 80], "three stamps, one per evening, still make three nights");
});
ok("three real late nights: the card on the third snooze, never first on the fourth or later", () => {
  const prefs = daily("23:00"), key = iso(utc(9, 23));
  const late: B.BedLog = {};
  for (const d of [6, 7, 8]) late[iso(utc(d, 23))] = { c: utc(d, 23) + 30 * M };
  const card = (snoozes: number) => B.bedCard({ on: true, key, log: { ...late, ...snoozed(key, snoozes) }, stamps: [], autoReset: false, prefs, tz: "UTC", tonight: 0 });
  assert.equal(card(2), null);
  assert.equal(card(3)?.nights, 3);
  assert.equal(card(4), null, "another Mac that hears of the evening only after the fourth snooze shows nothing");
  assert.equal(card(6), null);
});
ok("the Mac cancels a bedtime card that is withdrawn while it waits, and forgets an expired or refused queue entry", () => {
  const sw = read("../../mac/Sources/BedCheck.swift");
  assert.match(sw, /guard let c = CheckInCore\.bed\(v\) else \{ withdraw\(\); return \}/);
  assert.match(sw, /private func withdraw\(\) \{\n    want = resume\n    guard open == nil, resume == nil else \{ return \}\n    waiting\?\.cancel\(\); waiting = nil\n    finishQueue\(\)/);
  // Round 2: a card hidden for 1Password or Signal is kept apart from what the page wants, so the page's null resend
  // never cancels it; it is cleared only when shown again, answered, or replaced by another evening's card.
  // Master 1.88: unless it was already answered and only going back into the island (review finding 3's close ordering).
  assert.match(sw, /open = nil; m\.typing = false; m\.text = ""\n[^\n]*\n\s*if !answered\.contains\(c\.key\) \{ want = c; resume = c \}/);
  assert.match(sw, /open = c; resume = nil/);
  assert.match(sw, /if resume\?\.key != c\.key \{ resume = nil \}/);
  assert.match(read("../../mac/Sources/IslandCheckInSelfTest.swift"), /bed:comes-back-after-1password-despite-a-null-resend/);
  assert.match(sw, /dropped: \{ \[weak self\] in self\?\.queueDropped\(id\) \}/);
  assert.match(sw, /private func queueDropped\(_ id: String\) \{\n    guard queueId == id, open == nil else \{ return \}\n    queueId = nil/);
  // The id is set before asking, so a refusal (called at once inside enqueue) clears it too.
  assert.ok(sw.indexOf("queueId = id\n    let o = IslandQueue.shared.enqueue") > 0);
});

// ---------- the phone ----------
ok("the phone's Add panel offers Plan Today and Smart views only while each feature is On", () => {
  const l = defaultPhoneLayout("gos");
  const kinds = () => phoneGallery(l, "list", false).map((g) => g.kind);
  setPiecesOn([]);
  assert.ok(!kinds().includes("plantoday") && !kinds().includes("smartviews"), "Off: never offered");
  setPiecesOn(["plantoday"]);
  assert.ok(kinds().includes("plantoday") && !kinds().includes("smartviews"));
  setPiecesOn(["plantoday", "smartviews"]);
  const g = phoneGallery(l, "list", false);
  assert.equal(g.find((x) => x.kind === "plantoday")?.label, "Plan Today");
  assert.equal(g.find((x) => x.kind === "smartviews")?.label, "Smart views");
  assert.ok(phoneGallery(defaultPhoneLayout("ios"), "list", false).some((x) => x.kind === "smartviews"), "the iPhone web app too");
  setPiecesOn([]);
});
ok("the phone draws the button its panel holds, and none once the feature is Off", () => {
  const tv = read("../src/views/TaskViews.tsx");
  assert.match(tv, /if \(!slots\) \{[\s\S]*?\{plan && <Slot id="plantoday">\{planEl\}<\/Slot>\}\n      \{views && <Slot id="smartviews">\{viewsEl\}<\/Slot>\}/);
  // Read from the settings themselves, so the first draw is already right (the host draws before the Tab list).
  const pp = read("../src/gos/PhonePages.tsx");
  assert.match(pp, /const shown = \(id: string\) => \{ const f = pieceFeature\(kindOf\(id\)\); return !f \|\| productivityOn\(st, f\); \};/);
  assert.match(pp, /tiles=\{\(p\.tiles \?\? \[\]\)\.filter\(\(t\) => shown\(t\.id\)\)\}/);
});

// ---------- the tick sound ----------
ok("the client portal's checkbox plays the same tick sound (and an untick stays silent)", () => {
  const cp = read("../src/views/ClientPortal.tsx");
  assert.match(cp, /const v = e\.target\.checked; playTaskTick\(t\.doc\.id, \{ undo: !v \}\);/);
  assert.match(cp, /import \{ playTaskTick \} from "\.\.\/ui\/ticksfx";/);
});
ok("an untick on the page reaches the Mac, so tick, untick, tick within 1.2 seconds plays twice", () => {
  assert.match(read("../src/ui/ticksfx.ts"), /else if \(opts\.undo && !opts\.remote\) untickOut\(key\);/);
  assert.match(read("../src/ui/sfx.ts"), /h\.postMessage\(JSON\.stringify\(\{ type: "sfx", untick: key \}\)\)/);
  assert.match(read("../../mac/Sources/main.swift"), /if let k = msg\["untick"\] as\? String, !k\.isEmpty \{ TickSound\.shared\.taskUnticked\(String\(k\.prefix\(200\)\)\); break \}/);
});

// ---------- the Mac app replaced by hand ----------
ok("an app replaced by hand installs its own bundled web files when they are newer, and keeps a newer web update", () => {
  const m = read("../../mac/Sources/main.swift");
  const at = m.indexOf("let INSTALL_MODE = Installer.shouldRun()");
  const block = m.slice(at, at + 2400);
  assert.match(block, /if !INSTALL_MODE && !UpdatePaths\.test, let res = Bundle\.main\.resourceURL \{/);
  // Master 1.88 Gate 2 finding 13: the copy runs off the main thread (UpdateCore.swift LaunchWeb), after Sentry recovery has
  // started, and the web views' first load waits for it (App.loadMain, App.setupOverlay).
  assert.match(block, /LaunchWeb\.shared\.start \{ if let line = LaunchWeb\.copyIfNewer\(bundled: bundled, to: UpdatePaths\.web\) \{ masterLog\(line\) \} \}/);
  assert.ok(m.indexOf("if !INSTALL_MODE { Sentry.recoverAtLaunch() }") < m.indexOf("LaunchWeb.shared.start {"), "Sentry recovery first");
  assert.ok(at < m.indexOf("LaunchWeb.shared.start {"), "before the first page loads");
  const u = read("../../mac/Sources/UpdateCore.swift");
  // No readable note on the installed files counts as older, as in the installer (Installer.swift).
  assert.match(u, /guard let b = MasterVersion\.web\(at: bundled\), \(MasterVersion\.web\(at: dest\)\?\.built \?\? ""\) < b\.built else \{ return nil \}/);
  assert.match(u, /do \{ try UpdateFiles\.installWeb\(from: bundled, to: dest\)/);
});

console.log(`\n${n} passed`);
