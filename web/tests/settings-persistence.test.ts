// Regression tests for the settings edit and refresh paths, using fictional data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { changedSettings, mergeSettings } from "../src/core/cardsync.ts";
import { islandPrefs, patchIslandPrefs } from "../src/core/island.ts";
import { mergeStale } from "../src/core/keepedits.ts";
import { mergeMailRules, ruleFor, setRule, type MailRules } from "../src/core/mailrules.ts";
import { calMode, localLine, localSnap, localStatusPatch } from "../src/core/localcal.ts";
import { CAL_IDLE } from "../src/core/calstatus.ts";
import type { Settings } from "../src/core/model.ts";

const st = (island: unknown, more: Partial<Settings> = {}) => ({ island: islandPrefs(island), ...more }) as Settings;
const black = st({ notch: { fill: "#000000" }, mode: "notch" });
const white = st({ notch: { fill: "#ffffff" }, mode: "notch" });
const newer = st({ notch: { fill: "#ffffff" }, mode: "notch" }, { tmScale: 115 });
const fromOld = { ...black, island: patchIslandPrefs(black.island, { progress: { every: 45 } }) };
const merged = mergeSettings(fromOld, newer, changedSettings(black, fromOld), black as unknown as Record<string, unknown>);
assert.equal(merged.island?.notch?.fill, "#ffffff", "a new progress setting on an old device keeps the chosen colour");
assert.equal(merged.island?.progress?.every, 45);
assert.equal(merged.tmScale, 115);
assert.equal(mergeSettings(white, black, changedSettings(black, white), black as unknown as Record<string, unknown>).island?.notch?.fill, "#ffffff");
assert.equal(patchIslandPrefs(white.island, { sounds: false }).notch.fill, "#ffffff");
assert.equal(patchIslandPrefs(white.island, { notch: { color: "#ff0000" } }).notch.fill, "#ffffff");
assert.equal(patchIslandPrefs(white.island, { notch: { fill: null } }).notch.fill, null, "an explicit revert to default still works");
// Settings dirty metadata can be lost by a WebKit reload; the decrypted previous row identifies the actual edit.
const started = { ...black, tmScale: 100 };
const ownEdit = { ...started, tmScale: 90 };
assert.equal(mergeSettings(ownEdit, newer, changedSettings(started, ownEdit), started as unknown as Record<string, unknown>).island?.notch?.fill, "#ffffff");

const t = Date.parse("2026-11-29T00:00:00Z");
let rules: MailRules | undefined;
for (let i = 0; i < 450; i++) rules = setRule(rules, `person${i}@example.test`, i % 2 === 0 ? "mute" : "notify", t + i);
assert.equal(ruleFor(rules, "person0@example.test"), "mute", "more than 300 choices never discards a person's old rules");
assert.equal(ruleFor(rules, "person1@example.test"), "notify");
const off = setRule(rules, "person1@example.test", "off", t + 450);
assert.equal(ruleFor(mergeMailRules(rules, off), "person1@example.test"), null);
assert.equal(ruleFor(mergeMailRules(off, rules), "person1@example.test"), null);
const sameTick = setRule(off, "person1@example.test", "mute", t + 450);
assert.equal(ruleFor(mergeMailRules(off, sameTick), "person1@example.test"), "mute");
const a = "a@example.test", b = "b@example.test", c = "c@example.test";
assert.deepEqual(mergeStale({ matchAddrs: [] }, { matchAddrs: [a] }, { matchAddrs: [b] }).matchAddrs, [a, b]);
assert.deepEqual(mergeStale({ matchAddrs: [a] }, { matchAddrs: [a, b] }, { matchAddrs: [c] }).matchAddrs, [b, c], "removal on one device stays removed");

const stale = "2026-11-20T00:00:00Z";
assert.equal(localLine(CAL_IDLE, stale, t, "quiet").tone, "warn");
const needsAccess = { ...CAL_IDLE, ...localStatusPatch({ status: "ask" }, t) };
assert.equal(localLine(needsAccess, stale, t, calMode(undefined)).turnOn, true);
assert.equal(localLine(needsAccess, stale, t, "quiet").text, "Calendar access has not been granted");
const response = { status: "ok", at: "2026-11-29T00:00:00Z", from: "2026-11-29T00:00:00Z", to: "2026-12-07T00:00:00Z", events: [] };
assert.equal(localLine({ ...CAL_IDLE, ...localStatusPatch(response, t) }, stale, t).text, "From your Mac's Calendar · just now");
assert.equal(localSnap({ ...response, events: [{}] }), null, "invalid event array must not delete a valid previous copy");
assert.equal(localStatusPatch({ ...response, events: [{}] }, t).connected, undefined);
assert.equal(localSnap(response)?.events.length, 0, "a genuine empty calendar is still valid");

const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
const actions = src("core/actions.ts");
assert.match(actions, /saveSettings\(\(current\) => \(\{ mailRules: setRule\(current\?\.mailRules/);
assert.match(actions, /updateClient\(clientId, \(current\) =>/);
assert.match(src("ps.ts"), /localCalAnswered\(\);/);
assert.match(src("ps.ts"), /m\.type === "pull"\) \{ nudge\(\); localCalNudge\(\); \}/);
assert.match(src("calrefresh.ts"), /vaultStore\.subscribe\(check\);\s*check\(\);/);
console.log("settings-persistence: passed");
