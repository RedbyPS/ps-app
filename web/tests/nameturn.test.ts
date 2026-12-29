// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/nameturn.test.ts
// "Vogel is now Master" (1.94, core/nameturn.ts): who sees the old bird turn into the M, when the notes may come by themselves on a phone, and
// the button beside the version. Made up notes only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "../src/core/nameturn.ts";
import * as W from "../src/core/whatsnew.ts";
import * as H from "../src/core/notehistory.ts";
import { cleanMacUpdate } from "../src/core/macupdate.ts";
import { SETTINGS, visibleTo, type Ctx } from "../src/core/settingsindex.ts";

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const read = (f: string) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const ALL: H.NoteBlock[] = ["1.94", "1.93", "1.92", "1.60", "1.36"].map((version) => ({ version, keyword: "Example", notes: [`Made up point of ${version}.`] }));

type Dev = { version?: string; notes?: boolean; local?: string | null; synced?: string | null; ran?: boolean; older?: boolean; name?: string; keeps?: boolean };
/** What the panel does by itself on a device that was left in this state, and whether the bird turns in it. */
function start(d: Dev) {
  const version = d.version ?? "1.94", i = { version, hasNotes: d.notes ?? true, localSeen: d.local ?? null, syncedSeen: d.synced ?? undefined, accountOlder: d.older ?? false, deviceRan: d.ran };
  const plan = T.eachDeviceOnce(W.whatsNewPlan(i), { ...i, name: d.name ?? "Master", keeps: d.keeps ?? true });
  return { step: plan.step, turn: T.nameTurns({ version, name: d.name ?? "Master", plan }), lists: plan.step === "show" ? H.blocksFor(ALL, plan, version).map((b) => b.version) : [] };
}

ok("from 1.93: the notes of 1.94, with the turn", () => assert.deepEqual(start({ local: "1.93", synced: "1.93", ran: true, older: true }), { step: "show", turn: true, lists: ["1.94"] }));
ok("from 1.60: every version since, with the turn", () => assert.deepEqual(start({ local: "1.60", synced: "1.60", ran: true, older: true }), { step: "show", turn: true, lists: ["1.94", "1.93", "1.92"] }));
ok("from a version that kept no record: the last ones, with the turn", () => { const r = start({ ran: true, older: true }); assert.equal(r.step, "show"); assert.equal(r.turn, true); });
ok("a first install: no panel and no turn", () => assert.deepEqual(start({ ran: false }), { step: "record", turn: false, lists: [] }));
ok("a new phone on an account that already runs 1.94: nothing", () => assert.deepEqual(start({ synced: "1.94", ran: false, older: true }), { step: "quiet", turn: false, lists: [] }));
/** An account with devices that take turns: each start reads and writes as the page does (Got it). */
function account() {
  let synced: string | null = "1.93";
  return (dev: { local: string | null; ran?: boolean; blocked?: boolean }) => {
    const r = start({ local: dev.blocked ? null : dev.local, synced, ran: dev.blocked ? undefined : dev.ran ?? true, older: true, keeps: !dev.blocked });
    if (r.step !== "quiet") { if (!dev.blocked) dev.local = "1.94"; synced = "1.94"; }
    return r;
  };
}
ok("every device once: Mac then phone, phone then Mac, two Macs", () => {
  for (const from of [["1.93", "1.93"], ["1.93", "1.60"], ["1.60", "1.93"]]) {
    const open = account(), a = { local: from[0] }, b = { local: from[1] };
    assert.equal(open(a).turn, true, "the first device");
    assert.deepEqual(open(b), { step: "show", turn: true, lists: ["1.94"] }, "the second: the turn, and only the notes of 1.94");
    for (const d of [a, b, a, b]) assert.deepEqual(open(d), { step: "quiet", turn: false, lists: [] }, "never twice");
  }
});
ok("a device that ran before and kept no record: only 1.94, once", () => {
  const open = account(), mac = { local: "1.93" }, phone = { local: null, ran: true };
  open(mac);
  assert.deepEqual(open(phone), { step: "show", turn: true, lists: ["1.94"] });
  assert.equal(open(phone).step, "quiet");
});
ok("storage blocked: the turn at the first start of the account at most, never at every start", () => {
  const open = account(), web = { local: null, blocked: true };
  assert.equal(open(web).turn, true);
  for (let k = 0; k < 4; k++) assert.equal(open(web).turn, false);
  const after = account(); after({ local: "1.93" });
  for (let k = 0; k < 4; k++) assert.equal(after(web).turn, false);
  assert.equal(start({ local: "1.93", synced: "1.94", ran: true, older: true, keeps: false }).step, "quiet", "storage that is full");
});
ok("a later version goes by the old rule: seen on one device is seen", () => assert.equal(start({ version: "1.95", local: "1.94", synced: "1.95", ran: true, older: true }).step, "quiet"));
ok("once: after Got it the next start is quiet", () => assert.deepEqual(start({ local: "1.94", synced: "1.94", ran: true, older: true }), { step: "quiet", turn: false, lists: [] }));
ok("no notes, or notes nobody approved (the build then carries none): no panel, no turn", () => {
  assert.deepEqual(start({ notes: false, local: "1.93", synced: "1.93", ran: true, older: true }), { step: "record", turn: false, lists: [] });
  assert.equal(W.cleanWhatsNew({ version: "1.94", keyword: "", notes: [] }), null);
});
ok("a later version: the turn only for somebody who jumps over 1.94", () => {
  assert.equal(start({ version: "1.95", local: "1.93", synced: "1.93", ran: true, older: true }).turn, true);
  assert.equal(start({ version: "1.95", local: "1.94", synced: "1.94", ran: true, older: true }).turn, false);
  assert.equal(start({ version: "2.00", local: "1.93", synced: "1.94", ran: true, older: true }).turn, false, "seen on his other device");
  assert.equal(start({ version: "1.93", local: "1.92", synced: "1.92", ran: true, older: true }).turn, false, "an earlier version never says it");
});
ok("the button: with the turn in 1.94, without it before and after", () => {
  const asked = (version: string, name = "Master") => T.nameTurns({ version, name, plan: "asked" });
  assert.deepEqual([asked("1.93"), asked("1.94"), asked("1.95"), asked("2.00"), asked("")], [false, true, false, false, false]);
  assert.equal(asked("1.94", "My list"), false, "an app the person named himself is not called Master");
  assert.equal(start({ local: "1.93", synced: "1.93", ran: true, name: "My list" }).turn, false);
});

ok("by itself only at a quiet moment: not over the start scene, a workout, a call, Sleep mode, Sentry mode or typing", () => {
  const calm: T.NowOn = { startScene: false, workout: false, call: false, sleep: false, sentry: false, typing: false };
  assert.equal(T.quietNow(calm), true);
  for (const k of Object.keys(calm) as (keyof T.NowOn)[]) assert.equal(T.quietNow({ ...calm, [k]: true }), false, k);
  assert.match(read("src/boot/snow.ts"), /layer\.setAttribute\("data-start-scene", ""\)/, "the start scene says that it is there");
  assert.match(read("src/views/WhatsNew.tsx"), /\[data-start-scene\]/);
});

ok("the Mac's start scene showed it: the card and the panel that come by themselves do not repeat it", () => {
  assert.equal(cleanMacUpdate({ state: "done", turned: true }).turned, true);
  assert.equal("turned" in cleanMacUpdate({ state: "done", turned: "yes" }), false);
  const v = read("src/views/WhatsNew.tsx");
  assert.match(v, /nameTurnNow = \(\) => !startTurned\.here && nameTurns\(/);
  assert.match(v, /turn=\{!\(auto && startTurned\.here\) && nameTurns\(/);
  assert.ok(!/from "\.\.\/macupdate"/.test(v), "macupdate.ts does something as it loads: from here it would come before master.ts is ready");
  assert.match(read("src/macupdate.ts"), /startTurned\.here = !!u\.turned/);
});

ok("the setting is there on every device, and so is the button beside the version, in both designs", () => {
  const e = SETTINGS.find((x) => x.id === "whats-new")!;
  for (const where of ["mac", "web", "phone"] as const) assert.equal(visibleTo(e, { red: false, where } as unknown as Ctx), true, where);
  assert.match(read("src/master/settings/Settings200.tsx"), /ns-ver.*<WhatsNewButton \/>/);
  assert.match(read("src/views/SettingsScreen.tsx"), /<WhatsNewButton \/>\s*<\/p>/);
  assert.match(read("src/views/WhatsNew.tsx"), /return ready \? <button[^\n]*wn-open[^\n]*: null;/, "no notes in the build: no button");
});

ok("the words, and a picture that is silent, plays once and moves nothing but transform and opacity", () => {
  assert.equal(T.NAME_WORDS, "Vogel is now Master");
  const css = read("src/views/nameturn.css"), tsx = read("src/views/NameTurn.tsx");
  assert.ok(!/infinite|filter|@import/.test(css));
  const frames = css.split("@keyframes ").slice(1).map((x) => { let d = 0, i = x.indexOf("{"); const from = i; do { if (x[i] === "{") d++; else if (x[i] === "}") d--; i++; } while (d && i < x.length); return x.slice(from, i); });
  assert.equal(frames.length, 4);
  for (const x of frames) for (const p of x.matchAll(/([a-z-]+):/g)) assert.ok(["opacity", "transform", "animation-timing-function"].includes(p[1]), p[1]);
  const ends = [...css.matchAll(/animation: nm-\w+ ([\d.]+)s(?: ([\d.]+)s)?/g)].map((m) => Number(m[1]) + Number(m[2] ?? 0));
  assert.ok(ends.length === 4 && Math.max(...ends) * 1000 <= T.NAME_TURN_MS, String(ends));
  assert.ok(!/sfx|Audio|canvas|setInterval|preventDefault|stopPropagation/.test(tsx));
  assert.ok(!/[\u2013\u2014]/.test(css + tsx + read("src/core/nameturn.ts")));
});
console.log(`\n${n} checks passed`);
