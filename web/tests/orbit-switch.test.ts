// Run: node --experimental-strip-types tests/orbit-switch.test.ts
// Master 1.88 the Dynamic Orb's switch in Settings, Mac (src/core/orbit.ts, src/orbit.ts, views/SettingsGroups.tsx; the Mac's
// side is ps-mac Sources/OrbitFeed.swift). The switch is local to the Mac: it must never be saved in the vault's settings
// (so keepunknown has nothing to carry), and the page only ever learns on or off and a count of chats.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { ORBIT_LINE, ORBIT_NAME, ORBIT_STATE, cleanOrbitState, orbitGetMessage, orbitSetMessage, orbitShown } from "../src/core/orbit.ts";
import { GROUPS, SETTINGS, rowsOf, searchSettings, visibleTo, type Ctx } from "../src/core/settingsindex.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const rd = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const MAC: Ctx = { red: false, where: "mac", pf: true, ck: true }, RED_MAC: Ctx = { red: true, where: "mac", pf: true, ck: true };
const WEB: Ctx = { red: false, where: "web", pf: true, ck: true }, PHONE: Ctx = { red: false, where: "phone", shell: "gos" };

ok("the user facing name is Dynamic Orb, never Orbit", () => {
  assert.equal(ORBIT_NAME, "Dynamic Orb");
  for (const f of ["../src/core/orbit.ts", "../src/orbit.ts"]) {
    const strings = rd(f).split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/**")).join("\n").match(/"[^"\n]*"/g) ?? [];
    for (const s of strings) assert.ok(!/\bOrbit\b/.test(s), `${f}: ${s}`);
  }
  assert.ok(!/\bOrbit\b/.test(ORBIT_LINE));
});

ok("the switch is a row in Settings, Mac, on the Mac only, for everyone", () => {
  const e = SETTINGS.find((x) => x.id === "dynamic-orb");
  assert.ok(e, "dynamic-orb is in the settings index");
  assert.equal(e.group, "mac");
  assert.equal(GROUPS.find((g) => g.id === "mac")?.label, "Mac");
  assert.equal(e.name, "Dynamic Orb");
  assert.equal(e.line, ORBIT_LINE);
  assert.ok(e.line.length > 10 && e.line.length < 110 && /[.!?]$/.test(e.line), "one plain line");
  assert.ok(!/[\u2013\u2014]/.test(e.name + e.line + e.words.join(" ")), "no em or en dashes");
  assert.ok(!/1password|signal/i.test(e.name + e.line + e.words.join(" ")), "never names 1Password or Signal");
  assert.ok(visibleTo(e, MAC) && visibleTo(e, RED_MAC), "every account on the Mac");
  assert.ok(!visibleTo(e, WEB) && !visibleTo(e, PHONE), "not on the website or the phone");
  assert.ok(!e.red, "never the developer only");
  const rows = rowsOf("mac", MAC);
  assert.equal(rows.main[0]?.id, "dynamic-orb", "first in the Mac section");
});

ok("search finds it, and Dynamic Island still finds the island first", () => {
  const ids = (q: string) => searchSettings(q, MAC).map((h) => h.e.id);
  assert.equal(ids("dynamic orb")[0], "dynamic-orb");
  assert.equal(ids("orb")[0], "dynamic-orb");
  assert.ok(ids("claude code").includes("dynamic-orb"));
  assert.ok(ids("codex").includes("dynamic-orb"));
  assert.equal(ids("dynamic isl")[0], "island");
  assert.equal(ids("dynamic island")[0], "island");
  assert.ok(!searchSettings("dynamic orb", PHONE).some((h) => h.e.id === "dynamic-orb"), "not found on the phone");
});

ok("page to Mac: a click sends {type:\"orbit:set\", enabled} and nothing else", () => {
  assert.deepEqual(orbitSetMessage(true), { type: "orbit:set", enabled: true });
  assert.deepEqual(orbitSetMessage(false), { type: "orbit:set", enabled: false });
  assert.deepEqual(orbitSetMessage("yes" as unknown as boolean), { type: "orbit:set", enabled: false }, "only a real true switches it on");
  assert.deepEqual(orbitGetMessage(), { type: "orbit:get" });
});

ok("Mac to page: {type:\"orbit:state\", enabled, chats} is checked, a count only", () => {
  assert.equal(ORBIT_STATE, "orbit:state");
  assert.deepEqual(cleanOrbitState({ type: "orbit:state", enabled: true, chats: 3 }), { enabled: true, chats: 3 });
  assert.deepEqual(cleanOrbitState({ type: "orbit:state", enabled: false, chats: 3 }), { enabled: false, chats: 0 }, "off shows no chats");
  assert.deepEqual(cleanOrbitState({ type: "orbit:state", enabled: true, chats: 2.9 }), { enabled: true, chats: 2 });
  assert.deepEqual(cleanOrbitState({ type: "orbit:state", enabled: true, chats: -4 }), { enabled: true, chats: 0 });
  assert.deepEqual(cleanOrbitState({ type: "orbit:state", enabled: true, chats: 1e9 }), { enabled: true, chats: 999 });
  assert.deepEqual(cleanOrbitState({ type: "orbit:state", enabled: true, chats: "7" }), { enabled: true, chats: 0 });
  assert.deepEqual(cleanOrbitState({ type: "orbit:state", enabled: true }), { enabled: true, chats: 0 });
  // names, titles or anything else the Mac might ever add are never kept
  assert.deepEqual(cleanOrbitState({ type: "orbit:state", enabled: true, chats: 1, titles: ["a chat's name"], list: [{ title: "x" }] }), { enabled: true, chats: 1 });
  assert.equal(cleanOrbitState({ type: "orbit:state", enabled: "true", chats: 1 }), null);
  assert.equal(cleanOrbitState({ type: "orbit:set", enabled: true }), null);
  assert.equal(cleanOrbitState(null), null);
  assert.equal(cleanOrbitState("orbit:state"), null);
});

ok("the switch shows On until the Mac says otherwise (the default is on)", () => {
  assert.equal(orbitShown(null), true);
  assert.equal(orbitShown(undefined), true);
  assert.equal(orbitShown({ enabled: false, chats: 0 }), false);
  assert.equal(orbitShown({ enabled: true, chats: 2 }), true);
});

ok("the row: asks the Mac when it comes on screen, waits for its answer, a click posts the choice", () => {
  const g = rd("../src/views/SettingsGroups.tsx");
  assert.match(g, /"dynamic-orb": function DynamicOrb\(\{ e \}\) \{/);
  assert.match(g, /const st = useOrbit\(\);\s*useEffect\(\(\) => \{ askOrbit\(\); \}, \[\]\);/);
  assert.match(g, /<OnOff label=\{e\.name\} on=\{orbitShown\(st\)\} ready=\{!!st\} set=\{\(v\) => setOrbit\(v\)\} \/>/);
  const s = rd("../src/orbit.ts");
  assert.match(s, /export function setOrbit\(enabled: boolean\) \{ masterPost\(orbitSetMessage\(enabled\)\); \}/);
  assert.match(s, /export function askOrbit\(\) \{ masterPost\(orbitGetMessage\(\)\); \}/);
});

ok("master.ts lets the Mac's message through on both pages and hands the store its post", () => {
  const ps = rd("../src/master.ts");
  assert.match(ps, /import \{ bindOrbitShell, orbitShellMessage \} from "\.\/orbit";/);
  assert.match(ps, /bindOrbitShell\(\(m\) => masterPost\(m\)\);/);
  assert.equal(ps.split("if (orbitShellMessage(m as { type?: string })) return;").length - 1, 2, "the main page and the Tab list both take orbit:state");
  // the store never keeps anything but the checked state
  const s = rd("../src/orbit.ts");
  assert.match(s, /if \(m\.type !== "orbit:state"\) return false;\s*const next = cleanOrbitState\(m\);/);
});

ok("never saved: not in the vault's settings, not in localStorage, keepunknown untouched", () => {
  for (const f of ["../src/core/orbit.ts", "../src/orbit.ts"]) {
    const src = rd(f);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src.replace(/\/\/.*$/gm, "")), `${f}: no browser storage`);
    assert.ok(!/saveSettings|settingsData|vaultStore|from "\.\/core\/vault|from "\.\.\/core\/vault|fetch\(|supabase/i.test(src), `${f}: nothing of the vault, nothing over the network`);
  }
  const g = rd("../src/views/SettingsGroups.tsx");
  const row = g.slice(g.indexOf('"dynamic-orb": function DynamicOrb'), g.indexOf('"afk": function Afk'));
  assert.ok(row.length > 50 && row.length < 700, "the row is found");
  assert.ok(!/save\(|useVault|settingsData|SyncedOnOff/.test(row), "the row saves nothing in the vault");
  // the synced settings do not know the word at all: there is nothing for an older device to lose
  for (const f of ["../src/core/keepunknown.ts", "../src/core/settings.ts"]) {
    if (!existsSync(new URL(f, import.meta.url))) continue;
    assert.ok(!/dynamic.?orb|orbit:|orbit\.prefs|ORBIT_/i.test(rd(f)), `${f} has no Dynamic Orb field`);
  }
  assert.ok(!/dynamic.?orb|orbit:|orbit\.prefs|ORBIT_/i.test(rd("../tests/keep-unknown.test.ts")), "keep-unknown needs no carry case for it");
});

ok("Q1 (1.88 orbfix): on by default for every account, the developer's and G Squad's alike", () => {
  // the switch shows On until the Mac says otherwise, and the row is for every Mac account (no red only gate)
  assert.equal(orbitShown(null), true);
  assert.equal(orbitShown(undefined), true);
  const idx = rd("../src/core/settingsindex.ts");
  const entry = idx.slice(idx.indexOf('{ id: "dynamic-orb"'), idx.indexOf('{ id: "afk"'));
  assert.ok(entry.length > 40, "the index entry is found");
  assert.ok(!/red: true|gsquad|GSQUAD|isRedAccount/.test(entry), "not gated to the developer's account");
  const g = rd("../src/views/SettingsGroups.tsx");
  const row = g.slice(g.indexOf('"dynamic-orb": function DynamicOrb'), g.indexOf('"afk": function Afk'));
  assert.ok(!/isRedAccount|gsquad|red\b/i.test(row), "the row shows for every account");
});

console.log(`${n} passed`);
