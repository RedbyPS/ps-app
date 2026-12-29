// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/siterules-settings.test.ts   (PS_MAC=<ps-mac folder> to check the Mac's side too)
// 2.00 website rules in Settings (views/AysSettings.tsx, ps-mac Sources/SiteRules*.swift): found by the words people type, there only when the Mac
// app says it has them, and every press really goes to the Mac as something the Mac takes. Without them everything is as it was. Made up data only.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { SETTINGS, searchSettings, visibleTo, type Ctx } from "../src/core/settingsindex.ts";
import { findSettings } from "../src/core/settingsfind.ts";
import { pageOf } from "../src/core/settingsplaces.ts";
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log("ok -", name); };
const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
const all = { mail: true, mailCan: true, sr: true, pf: true, ck: true, te: true };
const WITH: Ctx = { red: true, where: "mac", wr: true, ...all }, WITHOUT: Ctx = { ...WITH, wr: undefined }, FRIEND: Ctx = { red: false, where: "mac", wr: true };
const by = (id: string) => SETTINGS.find((e) => e.id === id)!;

ok("found by youtube, netflix, websites and are you sure, first in both searches", () => {
  for (const ctx of [WITH, FRIEND]) for (const q of ["youtube", "netflix", "websites", "are you sure", "Website rules", "YouTube"]) {
    assert.equal(findSettings(q, ctx).hits[0]?.e.id, "site-rules", `new search: ${q}`);
    assert.equal(searchSettings(q, ctx)[0]?.e.id, "site-rules", `old search: ${q}`);
  }
});
ok("a Mac app without the rules: Are you sure is where it was, and nothing says Website rules", () => {
  assert.ok(visibleTo(by("are-you-sure"), WITHOUT) && !visibleTo(by("site-rules"), WITHOUT));
  assert.equal(searchSettings("youtube", WITHOUT)[0]?.e.id, "are-you-sure");
  assert.ok(!pageOf("time", WITHOUT).sections.some((s) => s.rows.some((e) => e.id === "site-rules")));
});
ok("with them there is one entry, not two, on Day and time beside Screen time", () => {
  assert.ok(!visibleTo(by("are-you-sure"), WITH) && visibleTo(by("site-rules"), WITH));
  assert.ok(pageOf("time", WITH).sections.find((s) => s.id === "screen")!.rows.some((e) => e.id === "site-rules"));
});
ok("never on a phone or the website, whatever is said there", () => { for (const where of ["phone", "web"] as const) for (const wr of [true, undefined]) for (const id of ["site-rules", "are-you-sure"]) assert.ok(!visibleTo(by(id), { red: true, where, wr, ...all }), `${id} ${where}`); });

// ---------- every press, followed to the Mac ----------
const ays = src("views/AysSettings.tsx"), groups = src("views/SettingsGroups.tsx");
const sent = [...`${ays}\n${groups}`.matchAll(/(?:rules\(\{|type: "siteRules",) (\w+)(?::[^}]*)?\}/g)].map((m) => m[1]);
ok("the presses send on, how and minutes, straight to the Mac", () => {
  assert.deepEqual([...new Set(sent)].sort(), ["how", "minutes", "on"]);
  assert.match(ays, /const rules = \(patch: Record<string, unknown>\) => masterPost\(\{ type: "siteRules", \.\.\.patch \}\);/);
});
ok("no switch that does nothing yet: Entertainment and Adult are not shown", () => { assert.ok(!/entertainment|adult/i.test(ays + groups)); });
ok("the words have no dashes and the name comes from the app", () => { const own = ays.slice(ays.indexOf("2.00: website rules")); assert.ok(!/[\u2013\u2014]/.test(ays)); assert.ok(!/\b(Master|MASTER_MAC) (only|keeps|compares)/.test(own)); });
const mac = process.env.PS_MAC ?? "";
if (mac && existsSync(`${mac}/Sources/SiteRulesCore.swift`)) ok("the Mac takes exactly these, with the values the page offers", () => {
  const core = readFileSync(`${mac}/Sources/SiteRulesCore.swift`, "utf8"), main = readFileSync(`${mac}/Sources/main.swift`, "utf8"), engine = readFileSync(`${mac}/Sources/SiteRulesEngine.swift`, "utf8");
  const take = core.slice(core.indexOf("mutating func take("), core.indexOf("\n  }\n", core.indexOf("mutating func take(")));
  assert.deepEqual([...take.matchAll(/msg\["(\w+)"\]/g)].map((m) => m[1]).sort(), ["how", "minutes", "on"]);
  assert.match(core, /enum How: String, Codable \{ case after, ask \}/);
  for (const k of ["on", "how", "minutes", "choices"]) assert.ok(engine.includes(`"${k}": `), k);
  assert.match(main, /case "siteRules" where fromMain \|\| fromOverlay:/);
  assert.match(main, /if let s = SiteRules\.shared\.settingsJSON\(\) \{ d\["siteRules"\] = s \}/);
}); else console.log("the Mac's side not checked: PS_MAC says where it is");
console.log(`siterules-settings: ${n} passed`);
