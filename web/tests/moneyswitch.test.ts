// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/moneyswitch.test.ts
// The converter's row in Settings (core/moneyswitch.ts): off for everyone until switched on, his currencies in his order, and both survive a save.
// That a press really arrives at the main page is in tests/settings-saves.test.ts, which draws the row and presses it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const features = JSON.parse(readFileSync(new URL("../core-root/features.json", import.meta.url), "utf8")).features;
(globalThis as unknown as Record<string, unknown>).__MASTER_BUILD__ = { flavour: null, core: null, layer: null, profile: null, features, version: null };
const { cleanMoneyMine, MONEY_FEATURE, moneyMine, moneyPlaced, moneyStart, moneySwitch } = await import("../src/core/moneyswitch.ts"); const { NAMED_CODES, nameOf } = await import("../src/core/money-names.ts");
const { SETTINGS, searchSettings } = await import("../src/core/settingsindex.ts"); const { findSettings } = await import("../src/core/settingsfind.ts");
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log("ok -", name); };
const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

ok("off for everyone until switched on, and his own answer counts", () => { for (const who of ["red", "other"] as const) { assert.equal(moneySwitch(undefined, who), false, who); assert.equal(moneySwitch({ [MONEY_FEATURE]: true }, who), true); assert.equal(moneySwitch({ [MONEY_FEATURE]: false }, who), false); } });
ok("on for the developer through his own layer (2.00), off for everybody else", () => { assert.equal(JSON.parse(src("../ps-layer/profile.json")).features[MONEY_FEATURE], true); assert.ok(!src("../core-root/profiles/gsquad.json").includes(MONEY_FEATURE)); });
ok("what it starts with", () => { assert.deepEqual(moneyStart(true), ["USD", "GBP", "EUR", "GEL"]); assert.deepEqual(moneyMine(undefined, false), ["USD", "GBP", "EUR"]); });
ok("only real currencies, none twice, four at most", () => { assert.deepEqual(cleanMoneyMine(["GEL", "GEL", "nonsense", 5, null, "USD", "EUR", "CHF", "JPY"]), ["GEL", "USD", "EUR", "CHF"]); for (const v of [[], ["xyz"], "USD", null, undefined, {}]) assert.equal(cleanMoneyMine(v), null); });
ok("another order: two that change places, one more, one less", () => { const l = ["USD", "GBP", "EUR"]; assert.deepEqual(moneyPlaced(l, 0, "EUR"), ["EUR", "GBP", "USD"]); assert.deepEqual(moneyPlaced(l, 1, "GEL"), ["USD", "GEL", "EUR"]); assert.deepEqual(moneyPlaced(l, 3, "GEL"), [...l, "GEL"]); assert.deepEqual(moneyPlaced(l, 3, "GBP"), l); assert.deepEqual(moneyPlaced(l, 1, ""), ["USD", "EUR"]); assert.deepEqual(moneyPlaced(["USD"], 0, ""), ["USD"]); assert.deepEqual(l, ["USD", "GBP", "EUR"]); });
ok("the main page keeps it and hands it to the Mac", () => { const ps = src("../src/master.ts"); assert.ok(ps.includes("cleanMoneyMine(p.moneyMine)")); assert.ok(ps.includes("startMoneyPrefs(masterPost)")); assert.ok(src("../src/featuresync.ts").includes("on[MONEY_FEATURE] = moneySwitch(mine, account)")); });
ok("both searches find it, in the first three", () => { const mac = { red: false, where: "mac" } as const; for (const q of ["currency", "converter", "money", "lari", "exchange", "spotlight"]) { assert.ok(searchSettings(q, mac).slice(0, 3).some((h) => h.e.id === MONEY_FEATURE), `old: ${q}`); assert.ok(findSettings(q, mac).hits.slice(0, 3).some((h) => h.e.id === MONEY_FEATURE), `new: ${q}`); } assert.equal(searchSettings("currency", mac)[0].e.id, MONEY_FEATURE); assert.ok(SETTINGS.some((e) => e.id === MONEY_FEATURE)); assert.ok(!searchSettings("lari", { red: false, where: "phone" }).some((h) => h.e.id === MONEY_FEATURE)); });
ok("names", () => { assert.equal(new Set(NAMED_CODES).size, NAMED_CODES.length); assert.ok(NAMED_CODES.length > 140); assert.equal(nameOf("GEL"), "Georgian lari"); });
console.log(`moneyswitch: ${n} checks passed`);
