// Run: node --experimental-strip-types tests/offswitches.test.ts
// Open source build: every public feature has an off switch the person can reach in the public build (not only the developer's
// account). This checks the pure rules (core/offswitches.ts, core/squadauto.ts) and that each switch is wired where the
// feature runs. Defaults keep today's behaviour: missing means on.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const O = await import("../src/core/offswitches.ts");
const Q = await import("../src/core/squadauto.ts");
const I = await import("../src/core/settingsindex.ts");
const L = await import("../src/core/island.ts");
const rd = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const RED_MAC = { red: true, where: "mac" as const }, FRIEND_MAC = { red: false, where: "mac" as const }, FRIEND_WEB = { red: false, where: "web" as const };
const FRIEND_GOS = { red: false, where: "phone" as const, shell: "gos" as const };
const visible = (id: string, ctx: Parameters<typeof I.searchSettings>[1]) => I.searchSettings(I.settingById(id)!.name, ctx).some((h) => h.e.id === id);

ok("on unless switched off: missing, true and odd values are on, only false is off", () => {
  for (const f of [O.onUnlessOff, O.squadAutoOn, O.presenceOn, O.tipsOn, O.phoneScreenTimeOn]) {
    assert.equal(f(undefined), true); assert.equal(f(true), true); assert.equal(f(null), true); assert.equal(f("false"), true); assert.equal(f(0), true);
    assert.equal(f(false), false);
  }
});

ok("G Squad enrolls only after an explicit Join, with no automatic switch in Settings", () => {
  assert.equal(Q.shouldJoin(false, null), false);
  assert.equal(Q.shouldJoin(false, { v: 1, left: true }), false);
  assert.equal(Q.shouldJoin(false, { v: 1, removed: true }), false);
  assert.equal(Q.autoStage(null, null), "off");
  assert.equal(Q.autoStage(null, "error"), "error");
  assert.equal(Q.autoStage({ v: 1, removed: true }, null), "removed");
  const e = rd("../src/squad/autoengine.ts");
  assert.doesNotMatch(e, /squadAutoJoin/);
  const v = rd("../src/views/GSquad.tsx");
  assert.match(v, /squadOp\(\{ op: "rejoin", me: name \}\)/);
  assert.ok(!/gs-auto-join/.test(rd("../src/core/settingsindex.ts")), "no Join automatically switch in Settings");
});

ok("Presence: the private channel is joined only while the switch is on", () => {
  const ps = rd("../src/master.ts");
  const start = ps.slice(ps.indexOf("export function startMasterPresence"), ps.indexOf("// ---------- Master settings"));
  assert.match(start, /const want = [^;]*&& presenceOn\(settingsData\(s\)\.psPresence\);/);
  assert.match(start, /if \(chan && \(!want \|\| topic !== chanTopic\)\) leavePresence\(\);/, "switching off leaves at once");
});

ok("Tips: none while off; Show tips again turns them back on", () => {
  const t = rd("../src/views/Tips.tsx");
  assert.match(t, /if \(!tipsOn\(st\.tipsShow\)\) return;/);
  assert.match(t, /hidesShowing\(block\) \|\| \(st && !tipsOn\(st\.tipsShow\)\)/, "a tip showing goes when switched off");
  assert.match(t, /tipsSeen: resetTips\(Date\.now\(\)\), tipsShow: true/);
});

ok("Phone screen time: the page saves nothing and asks for nothing while off; the shell reads no usage", () => {
  const b = rd("../src/gos/bridge.ts");
  const fn = b.slice(b.indexOf("function screenTime("), b.indexOf("function onMessage("));
  assert.ok(fn.indexOf("phoneScreenTimeOn(state.prefs?.screenTime)") > -1 && fn.indexOf("phoneScreenTimeOn") < fn.indexOf("setPhoneLine"), "checked first");
  assert.match(b, /s\.role === "owner" && phoneScreenTimeOn\(state\.prefs\?\.screenTime\)\) gosPost\(\{ type: "screentime:get" \}\)/);
  assert.match(b, /screenTime\?: boolean;/);
  assert.match(rd("../src/gos/PhoneRows.tsx"), /"phone-screen-time": function ScreenTimeRow[\s\S]*?p\?\.screenTime !== false[\s\S]*?setP\(\{ screenTime: v \}\)/);
});

ok("Dynamic Island: Settings has Off, the same settings.island.mode as the island settings window", () => {
  // V1.58: one shared component (views/IslandSettings.tsx) in Settings > Dynamic Island, the window and Mac settings.
  const p = rd("../src/views/IslandSettings.tsx");
  assert.match(p, /\{ id: "off", label: "Off", hint: "No island" \}/);
  assert.match(p, /save\(\{ mode: m\.id \}\)/);
  const chosen = L.islandPrefs({ mode: "notch", notch: { fill: "#ffffff" } });
  const off = L.patchIslandPrefs(chosen, { mode: "off" });
  assert.equal(off.mode, "off");
  assert.equal(off.notch.fill, "#ffffff", "turning the island off does not forget its colour");
  assert.equal(L.patchIslandPrefs(off, { mode: "notch" }).notch.fill, "#ffffff");
  assert.match(rd("../src/views/MasterSettings.tsx"), /<IslandSettingsPage prefs=\{prefs\} save=\{\(p\) => save\(\{ island: p \} as Partial<Settings>\)\} \/>/);
});

ok("Claude Code hook: tools start Off and say what On does", () => {
  assert.match(rd("../src/views/AiDone.tsx"), /"Off\. On adds one line to its settings and keeps a backup of the file\."/);
});

ok("Restart helper reminder: a switch in Security next to Auto reboot, for every account", () => {
  const s = rd("../src/views/Security.tsx");
  assert.match(s, /<RebootCard title="Auto reboot on this Mac" \/>\s*<HelperRemindRow \/>/);
  assert.match(s, /masterPost\(\{ type: "psSettings:helperRemind", on: v \}\)/);
  assert.match(s, /st\.helperRemind !== false/);
});

ok("Tab blocked card (Master 1.70): a switch in Keyboard and Tab, on unless switched off, for every account", () => {
  const e = I.SETTINGS.find((x: { id: string }) => x.id === "tab-blocked");
  assert.ok(e, "tab-blocked is in the settings index");
  assert.equal(e.group, "keys");
  assert.equal(e.name, "Tell me when Tab is blocked");
  assert.ok(!/[\u2013\u2014]/.test(e.name + e.line), "no em or en dashes");
  assert.ok(!/1password|signal/i.test(e.name + e.line + e.words.join(" ")), "never names 1Password or Signal");
  const g = rd("../src/views/SettingsGroups.tsx");
  assert.match(g, /"tab-blocked": function TabBlocked/);
  assert.match(g, /on=\{st\?\.tabBlocked !== false\}/);
  assert.match(g, /masterPost\(\{ type: "psSettings:tabBlocked", on \}\)/);
});

ok("the synced switches survive the save path (master.ts cleanLooks keeps them)", () => {
  const ps = rd("../src/master.ts");
  for (const k of ["squadAutoJoin", "psPresence", "tipsShow"]) assert.ok(new RegExp(`if \\(typeof p\\.${k} === "boolean"\\) o\\.${k} = p\\.${k};`).test(ps), k);
  assert.match(ps, /o\.updateEvery = cleanUpdateEvery\(p\.updateEvery\)/);
  const g = rd("../src/views/SettingsGroups.tsx");
  assert.doesNotMatch(g, /"gs-auto-join"/, "Master 1.68 one squad for everyone: no Join automatically row");
  assert.match(g, /"ps-presence": function MasterPresence[^\n]*field="psPresence"/);
  assert.match(g, /"tips-show": function TipsShow[^\n]*field="tipsShow"/);
});

ok("every new row is in Settings for everyone it applies to (never the developer only)", () => {
  const rows: [string, string, string][] = [
    ["ps-presence", "privacy", "Tell the website Master is open"],
    ["tips-show", "about", "Show first use tips"], ["phone-screen-time", "time", "Track my screen time"],
    ["helper-remind", "privacy", "Remind me to set up the restart helper"],
  ];
  for (const [id, group, name] of rows) {
    const e = I.settingById(id)!;
    assert.ok(e, id); assert.equal(e.group, group, id); assert.equal(e.name, name, id); assert.ok(!e.red, `${id} is not the developer only`);
  }
  assert.match(I.settingById("ps-presence")!.line, /Lets the website know Master is open on this Mac/);
  for (const ctx of [RED_MAC, FRIEND_MAC]) for (const id of ["ps-presence", "tips-show", "helper-remind", "island", "update-every"]) assert.ok(visible(id, ctx), `${id} on a Mac`);
  for (const id of ["ps-presence", "tips-show", "update-every"]) assert.ok(visible(id, FRIEND_WEB), `${id} on the website`);
  for (const id of ["tips-show", "phone-screen-time", "update-every"]) assert.ok(visible(id, FRIEND_GOS), `${id} on the phone`);
  assert.equal(I.settingById("helper-remind")!.parent, "security");
});
console.log(`\noffswitches: ${n} checks passed`);
