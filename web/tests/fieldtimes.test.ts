// Run: node --experimental-strip-types tests/fieldtimes.test.ts
// Master 1.89 syncmerge (the developer, 11 Dec 2026: the newest edit wins per field, a delete wins only over older edits). The pure rules
// of core/fieldtimes.ts and the judge hook in core/keepedits.ts: what is stored, how an edit is timed, the merge, the gate
// against copies an older build wrote, delete against edit, and wrong clocks. The two device runs against a fictional
// server are in tests/sync-merge.test.ts. FICTIONAL data only. Silent, no network, nothing left running.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const F = await import("../src/core/fieldtimes.ts");
const K = await import("../src/core/keepedits.ts");

let passed = 0;
const ok = (name: string, f: () => void) => { f(); passed++; console.log(`ok - ${name}`); };
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const MIN = 60_000, HOUR = 3_600_000, DAY = 24 * HOUR;
const T0 = Date.parse("2026-03-02T09:00:00.000Z");
type Times = { t: Record<string, number>; items?: Record<string, Record<string, Record<string, number>>>; d?: string; ok: boolean };

/** A device: it edits a copy at a time and seals it, as core/vault.ts put does (stampEdit, joinTimes), and opens what
 *  comes back (JSON through the wire, splitTimes). */
function device(id: string) {
  return {
    id,
    edit(prev: { data: any; times: Times | null } | null, next: any, at: number, back = false, reset?: { made: number }) {
      const times = F.stampEdit(prev, next, at, back, reset) as Times;
      return this.open(clone(F.joinTimes(next, times, id)));
    },
    open(raw: unknown) { const s = F.splitTimes(raw); return { data: s.data as any, times: s.times as Times | null, raw }; },
  };
}
const mac = device("mac0000001"), phone = device("phone00002");
const task = { title: "Fictional task", notes: "", due: null as string | null, done: false, order: 3, subtasks: [{ id: "s1", title: "Fictional step one", done: false }, { id: "s2", title: "Fictional step two", done: false }] };
/** A task both devices hold, saved once by the Mac at T0 (so it carries a check value and no field times yet). */
const seed = () => mac.edit(null, clone(task), T0);
const merge = (base: any, local: any, remote: any, o: { capL?: number; capR?: number; floor?: number; dev?: string } = {}) =>
  F.mergeTimed("todo", { data: base.data, times: base.times }, { data: local.data, times: local.times, cap: o.capL }, { data: remote.data, times: remote.times, cap: o.capR }, o.floor, o.dev ?? "mac0000001");

// ---------- what is stored ----------
ok("a record nobody touched has no times and comes back as the very same object", () => {
  const raw = clone(task);
  const s = F.splitTimes(raw);
  assert.equal(s.data, raw);
  assert.equal(s.times, null);
});
ok("a new record gets this device's id and a short check value, and no time yet; the app's data never holds the keys", () => {
  const a = seed();
  assert.deepEqual(Object.keys(a.raw as object).filter((k) => k.startsWith("_")).sort(), ["_d", "_h"]);
  assert.ok(/^[a-z0-9]{1,7}$/.test((a.raw as any)._h));
  assert.ok(/^[a-z0-9]{6}$/.test(F.newDeviceId()), "a device id is six letters and digits");
  assert.equal((a.raw as any)._d, "mac0000001");
  assert.deepEqual(a.data, task, "the data the app sees is the task and nothing else");
  assert.equal(a.times!.ok, true);
  assert.equal(a.times!.d, "mac0000001");
});
ok("an edit times only the fields it changed; the rest keep the time they had", () => {
  const a = seed();
  const b = mac.edit(a, { ...a.data, title: "Fictional task, renamed" }, T0 + MIN);
  assert.deepEqual(b.times!.t, { title: T0 + MIN });
  const c = mac.edit(b, { ...b.data, notes: "Fictional note" }, T0 + 2 * MIN);
  assert.deepEqual(c.times!.t, { title: T0 + MIN, notes: T0 + 2 * MIN });
  const d = mac.edit(c, { ...c.data }, T0 + 3 * MIN);
  assert.deepEqual(d.times!.t, c.times!.t, "saved again unchanged: no time moves");
});
ok("a mini task keeps its own times inside the item; a new one has none yet", () => {
  const a = seed();
  const subs = [{ ...a.data.subtasks[0], done: true, doneAt: "2026-03-02T09:05:00.000Z" }, a.data.subtasks[1], { id: "s3", title: "Fictional step three", done: false }];
  const b = mac.edit(a, { ...a.data, subtasks: subs }, T0 + 5 * MIN);
  assert.equal(b.times!.t.subtasks, T0 + 5 * MIN, "the list itself changed");
  assert.deepEqual(b.times!.items, { subtasks: { s1: { done: T0 + 5 * MIN, doneAt: T0 + 5 * MIN } } });
  assert.deepEqual((b.raw as any).subtasks[0]._t, { done: T0 + 5 * MIN, doneAt: T0 + 5 * MIN }, "stored inside the item");
  assert.equal("_t" in (b.raw as any).subtasks[2], false);
  assert.equal(b.data.subtasks.some((s: any) => "_t" in s), false, "the app's items hold no times");
  const c = mac.edit(b, { ...b.data, subtasks: b.data.subtasks.map((s: any) => (s.id === "s2" ? { ...s, title: "Fictional step two, renamed" } : s)) }, T0 + 6 * MIN);
  assert.deepEqual(c.times!.items!.subtasks, { s1: { done: T0 + 5 * MIN, doneAt: T0 + 5 * MIN }, s2: { title: T0 + 6 * MIN } });
});
ok("a record from before 1.89 gains times only for what is changed on it", () => {
  const old = mac.open(clone(task));
  assert.equal(old.times, null);
  const b = mac.edit(old, { ...old.data, due: "2026-03-05" }, T0 + MIN);
  assert.deepEqual(b.times!.t, { due: T0 + MIN });
});
ok("a time never equals the one it replaces", () => {
  const a = seed();
  const b = mac.edit(a, { ...a.data, title: "Fictional A" }, T0 + MIN);
  const c = mac.edit(b, { ...b.data, title: "Fictional B" }, T0 + MIN);
  assert.equal(c.times!.t.title, T0 + MIN + 1);
});
ok("only owner private records a person edits are timed; settings and shared records are not", () => {
  for (const k of ["todo", "note", "agenda", "quote", "client", "pprivate", "meeting", "draft", "tzperson"]) assert.equal(F.timedKind(k, null), true, k);
  for (const k of ["settings", "journal", "reply", "daylog", "screentime", "phonedev", "calendar", "fwork", "wachat"]) assert.equal(F.timedKind(k, null), false, k);
  assert.equal(F.timedKind("todo", "11111111-2222-4333-8444-555555555555"), false, "never in a workspace shared with a client");
  assert.equal(F.timedKind("project", "11111111-2222-4333-8444-555555555555"), false);
  assert.equal(F.timedKind(undefined, null), false);
});

// ---------- the merge ----------
ok("same field on two devices: the newer change wins, whichever device merges", () => {
  const a = seed();
  const m = mac.edit(a, { ...a.data, title: "Fictional, the Mac's older title" }, T0 + 10 * MIN);
  const p = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional, the phone's newer title" }, T0 + 30 * MIN);
  const onMac = merge(a, m, p), onPhone = merge(a, p, m, { dev: "phone00002" });
  assert.equal((onMac.data as any).title, "Fictional, the phone's newer title");
  assert.equal((onPhone.data as any).title, "Fictional, the phone's newer title");
  assert.equal(onMac.times.t.title, T0 + 30 * MIN, "the time follows the value");
  assert.equal(onMac.byTime, true);
  assert.equal(onMac.nothingMine, true, "nothing of the Mac's change is left: nothing to send");
  assert.equal(onPhone.nothingMine, false, "the phone's change is in the result: it is sent");
});
ok("the older change uploaded last loses (1.88 kept whichever uploaded last)", () => {
  const a = seed();
  const offline = phone.edit(phone.open(a.raw), { ...a.data, notes: "Fictional note typed offline at 10:00" }, T0 + HOUR);
  const online = mac.edit(a, { ...a.data, notes: "Fictional note typed online at 10:30" }, T0 + HOUR + 30 * MIN);
  const r = merge(a, offline, online, { dev: "phone00002" });   // the phone uploads last, at 11:00
  assert.equal((r.data as any).notes, "Fictional note typed online at 10:30");
  assert.equal((K.mergeStale(a.data, offline.data, online.data) as any).notes, "Fictional note typed offline at 10:00", "the 1.88 merge keeps the one uploaded last");
});
ok("the same time: the higher device id on both devices, so they agree", () => {
  const a = seed();
  const m = mac.edit(a, { ...a.data, title: "Fictional M" }, T0 + MIN);
  const p = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional P" }, T0 + MIN);
  const onMac = merge(a, m, p), onPhone = merge(a, p, m, { dev: "phone00002" });
  assert.equal((onMac.data as any).title, "Fictional P");   // "phone00002" > "mac0000001"
  assert.equal((onPhone.data as any).title, "Fictional P");
});
ok("different fields on two devices: both are kept, each with its own time", () => {
  const a = seed();
  const m = mac.edit(a, { ...a.data, title: "Fictional renamed on the Mac" }, T0 + 10 * MIN);
  const p = phone.edit(phone.open(a.raw), { ...a.data, due: "2026-03-09" }, T0 + 5 * MIN);
  const r = merge(a, m, p);
  assert.deepEqual([(r.data as any).title, (r.data as any).due], ["Fictional renamed on the Mac", "2026-03-09"]);
  assert.deepEqual([r.times.t.title, r.times.t.due], [T0 + 10 * MIN, T0 + 5 * MIN]);
  assert.equal(r.byTime, false, "nothing both changed");
  assert.equal(r.nothingMine, false);
});
ok("a tick is kept from either device; its time follows the newer tick", () => {
  const a = seed();
  const m = mac.edit(a, { ...a.data, done: true, doneAt: "2026-03-02T09:10:00.000Z" }, T0 + 10 * MIN);
  const p = phone.edit(phone.open(a.raw), { ...a.data, done: true, doneAt: "2026-03-02T09:20:00.000Z" }, T0 + 20 * MIN);
  const r = merge(a, m, p);
  assert.equal((r.data as any).done, true);
  assert.equal((r.data as any).doneAt, "2026-03-02T09:20:00.000Z");
  const one = merge(a, m, phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional renamed" }, T0 + 20 * MIN));
  assert.deepEqual([(one.data as any).done, (one.data as any).title], [true, "Fictional renamed"]);
});
ok("mini tasks: the same step renamed on both goes to the newer rename; a tick on another step stays", () => {
  const a = seed();
  const sub = (d: any, id: string, patch: object) => ({ ...d, subtasks: d.subtasks.map((s: any) => (s.id === id ? { ...s, ...patch } : s)) });
  const m = mac.edit(a, sub(a.data, "s1", { title: "Fictional step one, the Mac's older name" }), T0 + 10 * MIN);
  const p1 = phone.edit(phone.open(a.raw), sub(a.data, "s1", { title: "Fictional step one, the phone's newer name" }), T0 + 20 * MIN);
  const p = phone.edit(p1, sub(p1.data, "s2", { done: true }), T0 + 21 * MIN);
  const r = merge(a, m, p);
  const s = (r.data as any).subtasks;
  assert.deepEqual(s.map((x: any) => [x.id, x.title, x.done]), [["s1", "Fictional step one, the phone's newer name", false], ["s2", "Fictional step two", true]]);
  assert.deepEqual(r.times.items!.subtasks, { s1: { title: T0 + 20 * MIN }, s2: { done: T0 + 21 * MIN } });
  assert.equal(r.byTime, true);
  const back = merge(a, p, m, { dev: "phone00002" });
  assert.deepEqual((back.data as any).subtasks, s, "the same on the phone");
});
ok("mini tasks reordered on both devices: the newer order", () => {
  const a = seed();
  const three = mac.edit(a, { ...a.data, subtasks: [...a.data.subtasks, { id: "s3", title: "Fictional step three", done: false }] }, T0 + MIN);
  const order = (d: any, ids: string[]) => ({ ...d, subtasks: ids.map((id) => d.subtasks.find((s: any) => s.id === id)) });
  const m = mac.edit(three, order(three.data, ["s3", "s1", "s2"]), T0 + 10 * MIN);
  const p = phone.edit(phone.open(three.raw), order(three.data, ["s2", "s3", "s1"]), T0 + 20 * MIN);
  assert.deepEqual((merge(three, m, p).data as any).subtasks.map((s: any) => s.id), ["s2", "s3", "s1"]);
  assert.deepEqual((merge(three, p, m, { dev: "phone00002" }).data as any).subtasks.map((s: any) => s.id), ["s2", "s3", "s1"]);
  assert.deepEqual((K.mergeStale(three.data, m.data, p.data) as any).subtasks.map((s: any) => s.id), ["s3", "s1", "s2"], "1.88: this device's order");
});
ok("review M1: a value set back with no Reset is no change: the other device's earlier change stays, as in 1.88", () => {
  const a = seed();
  // The Mac sets a due date and takes it off again at 09:20; the phone had set another one at 09:10.
  const m1 = mac.edit(a, { ...a.data, due: "2026-03-06" }, T0 + 19 * MIN);
  const m = mac.edit(m1, { ...m1.data, due: null }, T0 + 20 * MIN);
  const p = phone.edit(phone.open(a.raw), { ...a.data, due: "2026-03-09" }, T0 + 10 * MIN);
  const by188 = (K.mergeStale(a.data, m.data, p.data) as any).due;
  assert.equal(by188, "2026-03-09", "1.88 saw no change on the Mac and kept the phone's");
  assert.equal((merge(a, m, p).data as any).due, by188, "the Mac merging");
  assert.equal((merge(a, p, m, { dev: "phone00002" }).data as any).due, by188, "the phone merging");
  // The two cases of the review: a stray letter typed and taken back, and a tick and an untick (a slip).
  const ren = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional, renamed on the phone at 10:00" }, T0 + HOUR);
  const typo = mac.edit(a, { ...a.data, title: a.data.title + "x" }, T0 + HOUR + 5 * MIN);
  const fixed = mac.edit(typo, { ...typo.data, title: a.data.title }, T0 + HOUR + 6 * MIN);
  for (const r of [merge(a, fixed, ren), merge(a, ren, fixed, { dev: "phone00002" })]) assert.equal((r.data as any).title, "Fictional, renamed on the phone at 10:00");
  const tick = phone.edit(phone.open(a.raw), { ...a.data, done: true, doneAt: "2026-03-02T10:00:00.000Z" }, T0 + HOUR);
  const on = mac.edit(a, { ...a.data, done: true, doneAt: "2026-03-02T10:05:00.000Z" }, T0 + HOUR + 5 * MIN);
  const off = mac.edit(on, { ...on.data, done: false, doneAt: null }, T0 + HOUR + 6 * MIN);
  for (const r of [merge(a, off, tick), merge(a, tick, off, { dev: "phone00002" })]) assert.equal((r.data as any).done, true, "a tick done on any device is kept");
  // A Reset on the copy does not change that for a field a Reset never writes.
  const rs = mac.edit(typo, { ...typo.data, title: a.data.title }, T0 + HOUR + 6 * MIN, false, { made: T0 + HOUR + 6 * MIN });
  assert.equal(rs.times!.t["!"], T0 + HOUR + 6 * MIN, "the copy went through a Reset");
  assert.equal((merge(a, ren, rs, { dev: "phone00002" }).data as any).title, "Fictional, renamed on the phone at 10:00");
});
ok("End day against a tick: a tick made after the reset stays, one made before it goes, and the task is never half ticked", () => {
  // A repeating task done yesterday on both devices. The Mac ends the day at 23:00 (unticked for tomorrow). The phone,
  // offline, resets by itself and the task is ticked again on it: after the Mac's reset, or before it.
  const daily = { title: "Fictional every day task", type: "daily", done: true, doneAt: "2026-03-01T20:00:00.000Z", streak: 4, streakTicked: true, bestStreak: 4, order: 0 };
  const a = mac.edit(null, clone(daily), T0);
  const reset = (c: any, at: number) => mac.edit(c, { ...c.data, done: false, doneAt: null, streakTicked: false }, at, false, { made: at });
  const tick = (d: ReturnType<typeof device>, c: any, at: number, iso: string) => d.edit(c, { ...c.data, done: true, doneAt: iso, streak: (c.data.streak || 0) + 1, streakTicked: true, bestStreak: Math.max(c.data.bestStreak || 0, (c.data.streak || 0) + 1) }, at);
  const macReset = reset(a, T0 + 14 * HOUR);   // 23:00
  const phoneOwnReset = phone.edit(phone.open(a.raw), { ...a.data, done: false, doneAt: null, streakTicked: false }, T0 + 19 * HOUR, false, { made: T0 + 19 * HOUR });   // 04:00, offline
  const after = tick(phone, phoneOwnReset, T0 + 22 * HOUR, "2026-03-03T07:00:00.000Z");   // 07:00, after the Mac's reset
  for (const r of [merge(a, macReset, after), merge(a, after, macReset, { dev: "phone00002" })]) {
    const d = r.data as any;
    assert.deepEqual([d.done, d.doneAt, d.streak, d.streakTicked], [true, "2026-03-03T07:00:00.000Z", 5, true], "the morning tick is kept whole");
  }
  const old = K.mergeRecordEdit("todo", a.data, after.data, macReset.data) as any;
  assert.deepEqual([old.done, old.streak, old.streakTicked], [false, 5, false], "1.88 lost the tick and still counted it");
  // Ticked again at 22:00, before the Mac's 23:00 reset: the reset is the newer word.
  const unticked = phone.edit(phone.open(a.raw), { ...a.data, done: false, doneAt: null, streak: 3, streakTicked: false }, T0 + 13 * HOUR - MIN);
  const before = tick(phone, unticked, T0 + 13 * HOUR, "2026-03-02T22:00:00.000Z");
  for (const r of [merge(a, macReset, before), merge(a, before, macReset, { dev: "phone00002" })]) {
    const d = r.data as any;
    assert.deepEqual([d.done, d.doneAt, d.streakTicked], [false, null, false], "unticked for the new day");
  }
});
ok("review L4: a Reset's changes are timed by the day boundary they belong to, never before the value they replace", () => {
  const daily = { title: "Fictional every day task", type: "daily", done: true, doneAt: "2026-03-02T20:00:00.000Z", streak: 4, streakTicked: true, bestStreak: 4, order: 0 };
  const a = mac.edit(null, clone(daily), T0);
  const ticked = mac.edit(a, { ...a.data, doneAt: "2026-03-02T20:00:00.000Z", title: "Fictional every day task, renamed" }, T0 + 11 * HOUR);   // 20:00
  const boundary = T0 + 19 * HOUR, ranAt = T0 + 23 * HOUR;   // the 04:00 reset, run at 08:00
  const r = phone.edit(phone.open(ticked.raw), { ...ticked.data, done: false, doneAt: null, streakTicked: false }, boundary, false, { made: ranAt });
  assert.deepEqual([r.times!.t.done, r.times!.t.doneAt, r.times!.t.streakTicked, r.times!.t["!"]], [boundary, boundary, boundary, boundary]);
  assert.equal(r.times!.t.title, T0 + 11 * HOUR, "what it did not change keeps its time");
  // A value made after the boundary (on another device, or a little after it here): the Reset counts just after it.
  const late = mac.edit(a, { ...a.data, doneAt: "2026-03-03T04:30:00.000Z" }, boundary + 30 * MIN);
  const r2 = phone.edit(phone.open(late.raw), { ...late.data, done: false, doneAt: null, streakTicked: false }, boundary, false, { made: ranAt });
  assert.equal(r2.times!.t.doneAt, boundary + 30 * MIN + 1);
  // Never later than when it really ran, even over a wrong clock's time far ahead.
  const wild = mac.edit(a, { ...a.data, doneAt: "2027-03-03T04:30:00.000Z" }, T0 + 365 * DAY);
  const r3 = phone.edit(phone.open(wild.raw), { ...wild.data, done: false, doneAt: null, streakTicked: false }, boundary, false, { made: ranAt });
  assert.equal(r3.times!.t.doneAt, ranAt);
  // The mark rides on: a later edit of the copy keeps it, and a merge keeps the later of the two.
  const edited = phone.edit(r, { ...r.data, notes: "Fictional note" }, ranAt + MIN);
  assert.equal(edited.times!.t["!"], boundary);
  assert.equal(merge(a, edited, ticked).times.t["!"], boundary);
});
ok("review L4: a late automatic Reset against a tick made on the other device after the day began: the tick stays", () => {
  // Ticked on both yesterday. The Mac resets at 04:00 and is ticked again at 07:00. The phone, offline, runs the same
  // 04:00 Reset at 08:00 on its copy from yesterday.
  const daily = { title: "Fictional every day task", type: "daily", done: true, doneAt: "2026-03-02T20:00:00.000Z", streak: 4, streakTicked: true, bestStreak: 4, order: 0 };
  const a = mac.edit(null, clone(daily), T0);
  const boundary = T0 + 19 * HOUR;
  const macReset = mac.edit(a, { ...a.data, done: false, doneAt: null, streakTicked: false }, boundary + MIN, false, { made: boundary + MIN });
  const macTick = mac.edit(macReset, { ...macReset.data, done: true, doneAt: "2026-03-03T07:00:00.000Z", streak: 5, streakTicked: true, bestStreak: 5 }, T0 + 22 * HOUR);
  const phoneLate = phone.edit(phone.open(a.raw), { ...a.data, done: false, doneAt: null, streakTicked: false }, boundary, false, { made: T0 + 23 * HOUR });
  for (const r of [merge(a, phoneLate, macTick, { dev: "phone00002" }), merge(a, macTick, phoneLate)]) {
    const d = r.data as any;
    assert.deepEqual([d.done, d.doneAt, d.streak, d.streakTicked], [true, "2026-03-03T07:00:00.000Z", 5, true]);
  }
  // Timed by when it ran (as before this fix), the late Reset was the newer word and the 07:00 tick was lost.
  const ranLate = phone.edit(phone.open(a.raw), { ...a.data, done: false, doneAt: null, streakTicked: false }, T0 + 23 * HOUR, false, { made: T0 + 23 * HOUR });
  assert.equal((merge(a, ranLate, macTick, { dev: "phone00002" }).data as any).done, false);
});
ok("review L2: a copy already on this device counts as older than the change made now, whatever its times say", () => {
  const a = seed();
  // The server's copy came from a device a year ahead; this device merged it into its unsent copy (so it holds that time).
  const wild = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional, from a clock a year ahead" }, T0 + 365 * DAY);
  const now = T0 + 10 * MIN;
  const mine = mac.edit(a, { ...a.data, title: "Fictional, typed now" }, now);
  assert.equal((merge(a, mine, wild, { capR: now + F.SKEW_MS }).data as any).title, "Fictional, from a clock a year ahead", "held to now plus two minutes, the old copy won");
  assert.equal((merge(a, mine, wild, { capR: now - 1 }).data as any).title, "Fictional, typed now", "held to before this change: the change made now wins");
});
ok("a field set back never beats a change that carries no time (an older build's): exactly the 1.88 result", () => {
  const a = seed();
  const m1 = mac.edit(a, { ...a.data, due: "2026-03-06" }, T0 + 19 * MIN);
  const m = mac.edit(m1, { ...m1.data, due: null }, T0 + 20 * MIN);
  const by188 = phone.open(clone({ ...(a.raw as object), due: "2026-03-09" }));
  const r = merge(a, m, by188);
  assert.equal((r.data as any).due, "2026-03-09", "their change is kept, as 1.88 would");
  assert.deepEqual(r.data, K.mergeRecordEdit("todo", a.data, m.data, by188.data));
});
ok("a change made on top of a value is newer than it, even when this clock stepped back a little; a far ahead time is not followed", () => {
  const a = seed();
  const b = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional B" }, T0 + 10 * MIN);
  const c = mac.edit(mac.open(b.raw), { ...b.data, title: "Fictional C" }, T0 + 9 * MIN);   // this clock is a minute behind the phone's
  assert.equal(c.times!.t.title, T0 + 10 * MIN + 1);
  const wild = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional, a year ahead" }, T0 + 365 * DAY);
  const d = mac.edit(mac.open(wild.raw), { ...wild.data, title: "Fictional D" }, T0 + 11 * MIN);
  assert.equal(d.times!.t.title, T0 + 11 * MIN, "this device's own right time");
});
ok("a clear applies to the completion it was made on, and its time goes with it (the 1.74 rule stays)", () => {
  const done = mac.edit(seed(), { ...task, done: true, doneAt: "2026-03-02T09:01:00.000Z" }, T0 + MIN);
  const cleared = mac.edit(done, { ...done.data, clearedAt: "2026-03-02T09:10:00.000Z" }, T0 + 10 * MIN);
  const reopened = phone.edit(phone.open(done.raw), { ...done.data, done: false, doneAt: null }, T0 + 20 * MIN);
  const r = merge(done, cleared, reopened);
  assert.equal((r.data as any).done, false);
  assert.equal("clearedAt" in (r.data as any), false, "the clear does not stick to the reopened task");
  assert.equal("clearedAt" in r.times.t, false);
});
ok("the result is a copy this build wrote: it opens with a matching check value and the merged times", () => {
  const a = seed();
  const m = mac.edit(a, { ...a.data, title: "Fictional M" }, T0 + 10 * MIN);
  const p = phone.edit(phone.open(a.raw), { ...a.data, notes: "Fictional P" }, T0 + 20 * MIN);
  const r = merge(a, m, p);
  const back = mac.open(clone(F.joinTimes(r.data, r.times, "mac0000001")));
  assert.equal(back.times!.ok, true);
  assert.deepEqual(back.times!.t, { title: T0 + 10 * MIN, notes: T0 + 20 * MIN });
  assert.deepEqual(back.data, r.data);
});

// ---------- the gate: a copy an older build wrote ----------
/** What 1.88 and 1.87 do on a save: spread the stored record (the three keys are ordinary data to them) and change a value. */
const save188 = (raw: any, patch: object) => clone({ ...raw, ...patch });
ok("an older build keeps the three keys when it saves (keep unknown), in a merge of its own too", () => {
  const a = seed();
  const b = mac.edit(a, { ...a.data, title: "Fictional timed title" }, T0 + MIN);
  const kept = save188(b.raw, { notes: "Fictional note from 1.88" });
  assert.deepEqual([kept._t, kept._d, kept._h], [(b.raw as any)._t, (b.raw as any)._d, (b.raw as any)._h]);
  const base = clone(a.raw), theirs = clone(b.raw), mine = save188(a.raw, { due: "2026-03-08" });
  const merged = K.mergeStale(base, mine, theirs) as any;   // 1.88's own merge: no judge
  assert.deepEqual(merged._t, (b.raw as any)._t, "the newer times survive a 1.88 device's merge");
  assert.equal(merged._d, "mac0000001");
  const item = mac.edit(b, { ...b.data, subtasks: b.data.subtasks.map((s: any) => (s.id === "s1" ? { ...s, done: true } : s)) }, T0 + 2 * MIN);
  const keptItem = save188(item.raw, { order: 9 });
  assert.deepEqual(keptItem.subtasks[0]._t, { done: T0 + 2 * MIN }, "a mini task's own times too");
});
ok("a copy an older build changed is recognised (its check value no longer fits) and none of its times is trusted", () => {
  const a = seed();
  const b = mac.edit(a, { ...a.data, title: "Fictional timed title" }, T0 + MIN);
  const by188 = phone.open(save188(b.raw, { title: "Fictional title typed on 1.88" }));
  assert.equal(by188.times!.ok, false);
  assert.deepEqual(by188.times!.t, b.times!.t, "it carried the old times forward");
  assert.equal(phone.open(save188(b.raw, {})).times!.ok, true, "a save that changed nothing still fits");
});
ok("a 1.88 device in the mix: its change follows the 1.88 rule (this device's value stays), nothing is lost", () => {
  const a = seed();
  const mine = mac.edit(a, { ...a.data, title: "Fictional, typed on the Mac (1.89)", due: "2026-03-07" }, T0 + 10 * MIN);
  const theirs = phone.open(save188(a.raw, { title: "Fictional, typed on a 1.88 phone later", notes: "Fictional note from the 1.88 phone" }));
  const r = merge(a, mine, theirs);
  assert.equal((r.data as any).title, "Fictional, typed on the Mac (1.89)", "no time on their change: as 1.88, this device's value");
  assert.equal((r.data as any).notes, "Fictional note from the 1.88 phone", "what only they changed is kept");
  assert.equal((r.data as any).due, "2026-03-07");
  assert.equal(r.byTime, false);
  assert.deepEqual(r.data, K.mergeRecordEdit("todo", a.data, mine.data, theirs.data), "exactly the 1.88 result");
  assert.equal("notes" in r.times.t, false, "their value carries no time into the merged copy");
  assert.equal(r.times.t.title, T0 + 10 * MIN);
});
ok("an older build's stale time is never taken for its change, even when a newer build saves on top of it", () => {
  const a = seed();
  const timed = mac.edit(a, { ...a.data, title: "Fictional timed" }, T0 + MIN);
  // The 1.88 phone changes the title (keeping the Mac's time for it), then this build's Mac edits another field on top.
  const by188 = mac.open(save188(timed.raw, { title: "Fictional from 1.88" }));
  const onTop = mac.edit(by188, { ...by188.data, due: "2026-03-10" }, T0 + 30 * MIN);
  assert.deepEqual(onTop.times!.t, { due: T0 + 30 * MIN }, "only its own change is timed: nothing is carried from a copy an older build wrote");
  assert.equal(onTop.times!.ok, true);
  // A second 1.89 device with an unsent title change made on `timed`: the remote title has no time, so the 1.88 rule.
  const other = phone.edit(phone.open(timed.raw), { ...timed.data, title: "Fictional from the other 1.89 device" }, T0 + 5 * MIN);
  const r = merge(timed, other, onTop, { dev: "phone00002" });
  assert.equal((r.data as any).title, "Fictional from the other 1.89 device");
  assert.equal(r.byTime, false);
});
ok("a 1.88 device's own merge cannot pass another change's time off as its own", () => {
  // The Mac (1.89) renames at 10:40. A 1.88 phone renamed at 10:00, merges (its own value stays, the Mac's times come
  // along) and uploads. A third device (1.89) renamed at 10:20 offline: against the phone's copy the 1.88 rule decides.
  const a = seed();
  const macEdit = mac.edit(a, { ...a.data, title: "Fictional Mac 10:40" }, T0 + 100 * MIN);
  const phoneMerged = K.mergeStale(clone(a.raw), save188(a.raw, { title: "Fictional 1.88 phone 10:00" }), clone(macEdit.raw)) as any;
  assert.equal(phoneMerged.title, "Fictional 1.88 phone 10:00");
  assert.equal(phoneMerged._t.title, T0 + 100 * MIN, "the Mac's time now sits on the phone's older value");
  const third = device("web0000003");
  const mine = third.edit(third.open(a.raw), { ...a.data, title: "Fictional third device 10:20" }, T0 + 80 * MIN);
  const r = merge(a, mine, third.open(clone(phoneMerged)), { dev: "web0000003" });
  assert.equal((r.data as any).title, "Fictional third device 10:20", "not beaten by a time that belongs to another value");
  assert.equal(r.byTime, false);
});
ok("an unsent change made before the update (no times) merges exactly as 1.88 did", () => {
  const a = mac.open(clone(task));
  const mine = mac.open(clone({ ...task, title: "Fictional typed before the update" }));
  const theirs = phone.edit(phone.open(clone(task)), { ...task, title: "Fictional typed on 1.89", notes: "Fictional n" }, T0 + MIN);
  const r = merge(a, mine, theirs);
  assert.deepEqual(r.data, K.mergeRecordEdit("todo", a.data, mine.data, theirs.data));
  assert.equal((r.data as any).title, "Fictional typed before the update");
});

ok("a send in doubt that landed: what this device changed after it is kept, even if its clock went back in between", () => {
  // The phone renamed to B at 09:30 and the answer was lost (the send landed). The Mac, having B, added a note. The
  // phone's clock was then set back and it renamed to C. Against the Mac's copy the title is still the phone's own B.
  const a = seed();
  const sentB = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional B" }, T0 + 30 * MIN);
  const macNote = mac.edit(mac.open(sentB.raw), { ...sentB.data, notes: "Fictional note from the Mac" }, T0 + 35 * MIN);
  const laterC = phone.edit(sentB, { ...sentB.data, title: "Fictional C" }, T0 + 20 * MIN);   // its clock now ten minutes behind
  assert.equal(laterC.times!.t.title, T0 + 20 * MIN);
  const start = K.inDoubtBase(a.data, [sentB.data], macNote.data) as any;
  assert.equal(start.title, "Fictional B", "the start is the send that landed");
  const base = { data: start, times: F.landedTimes(a, start, macNote) };
  assert.equal(base.times!.t.title, T0 + 30 * MIN, "with the time the server holds for it");
  const r = F.mergeTimed("todo", base, laterC, macNote, undefined, "phone00002");
  assert.deepEqual([(r.data as any).title, (r.data as any).notes], ["Fictional C", "Fictional note from the Mac"]);
  const naive = F.mergeTimed("todo", { data: start, times: a.times }, laterC, macNote, undefined, "phone00002");
  assert.equal((naive.data as any).title, "Fictional C", "since review M1 a title set back is no change, so here the old copy's times cost nothing");
  // Where a set back still counts (what a Reset writes), they would: the phone's End day landed, the Mac added a note on
  // top, and the phone, its clock now behind, ticked the task again.
  const d0 = mac.edit(a, { ...a.data, done: true, doneAt: "2026-03-02T08:00:00.000Z" }, T0 + MIN);
  const sentReset = phone.edit(phone.open(d0.raw), { ...d0.data, done: false, doneAt: null }, T0 + 30 * MIN, false, { made: T0 + 30 * MIN });
  const macOnReset = mac.edit(mac.open(sentReset.raw), { ...sentReset.data, notes: "Fictional note from the Mac" }, T0 + 35 * MIN);
  const reticked = phone.edit(sentReset, { ...sentReset.data, done: true, doneAt: "2026-03-02T09:20:00.000Z" }, T0 + 20 * MIN);
  const startR = K.inDoubtBase(d0.data, [sentReset.data], macOnReset.data) as any;
  const rightR = F.mergeTimed("todo", { data: startR, times: F.landedTimes(d0, startR, macOnReset) }, reticked, macOnReset, undefined, "phone00002");
  assert.equal((rightR.data as any).done, true, "the tick made after the send that landed stays");
  const naiveR = F.mergeTimed("todo", { data: startR, times: d0.times }, reticked, macOnReset, undefined, "phone00002");
  assert.equal((naiveR.data as any).done, false, "with the old copy's times the device's own older send would have won");
  // A mini task ticked in the send that landed, unticked after it.
  const tick = (c: any, done: boolean) => ({ ...c.data, subtasks: c.data.subtasks.map((s: any) => (s.id === "s1" ? { ...s, done } : s)) });
  const sentTick = phone.edit(phone.open(a.raw), tick(a, true), T0 + 30 * MIN);
  const macOn = mac.edit(mac.open(sentTick.raw), { ...sentTick.data, subtasks: [...sentTick.data.subtasks, { id: "s9", title: "Fictional step from the Mac", done: false }] }, T0 + 35 * MIN);
  const untick = phone.edit(sentTick, tick(sentTick, false), T0 + 20 * MIN);
  const st2 = K.inDoubtBase(a.data, [sentTick.data], macOn.data) as any;
  const r2 = F.mergeTimed("todo", { data: st2, times: F.landedTimes(a, st2, macOn) }, untick, macOn, undefined, "phone00002");
  assert.deepEqual((r2.data as any).subtasks.map((s: any) => [s.id, s.done]), [["s1", false], ["s2", false], ["s9", false]], "the later untick stays, the Mac's new step too");
  assert.equal(F.landedTimes(a, st2, { data: macOn.data, times: null }), a.times, "a server copy without times: the old copy's");
});

// ---------- delete against edit ----------
const del = (at: number, cap?: number) => ({ at, cap });
ok("a delete against an edit: only a newer edit brings the task back; an equal time stays deleted", () => {
  const a = seed();
  const edit = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional edited" }, T0 + 20 * MIN);
  assert.equal(F.editNewerThanDelete(a, edit, del(T0 + 10 * MIN), undefined), true, "edit after the delete");
  assert.equal(F.editNewerThanDelete(a, edit, del(T0 + 30 * MIN), undefined), false, "edit before the delete");
  assert.equal(F.editNewerThanDelete(a, edit, del(T0 + 20 * MIN), undefined), false, "the same moment: deleted");
});
ok("a tick or a mini task change made after the delete counts as an edit", () => {
  const a = seed();
  const tick = phone.edit(phone.open(a.raw), { ...a.data, done: true, doneAt: "2026-03-02T09:20:00.000Z" }, T0 + 20 * MIN);
  assert.equal(F.editNewerThanDelete(a, tick, del(T0 + 10 * MIN), undefined), true);
  const sub = phone.edit(phone.open(a.raw), { ...a.data, subtasks: a.data.subtasks.map((s: any) => (s.id === "s1" ? { ...s, done: true } : s)) }, T0 + 20 * MIN);
  assert.equal(F.editNewerThanDelete(a, sub, del(T0 + 10 * MIN), undefined), true);
});
ok("an edit with a change that carries no time (an older build's) never beats a delete", () => {
  const a = seed();
  const by188 = phone.open(save188(a.raw, { title: "Fictional from 1.88" }));
  assert.equal(F.editNewerThanDelete(a, by188, del(T0 - DAY), undefined), false);
  const legacy = phone.open(clone({ ...task, title: "Fictional, no times at all" }));
  assert.equal(F.editNewerThanDelete(mac.open(clone(task)), legacy, del(T0 - DAY), undefined), false);
  const unchanged = phone.open(clone(a.raw));
  assert.equal(F.editNewerThanDelete(a, unchanged, del(T0 - DAY), undefined), false, "nothing changed: nothing to bring back");
});
ok("review M2: a task renamed, deleted and put back (Undo) after another device's delete stays, though its fields carry no time", () => {
  const a = seed();
  const del = (at: number) => ({ at, cap: undefined });
  // The Mac renamed it (that copy reached the server), deleted it and put it back: the copy put back has the new title and
  // no field times, only when it was put back.
  const renamed = mac.edit(a, { ...a.data, title: "Fictional, renamed on the Mac" }, T0 + 5 * MIN);
  const back = mac.edit(null, clone(renamed.data), T0 + 7 * MIN, true);
  assert.deepEqual(back.times!.t, { "*": T0 + 7 * MIN });
  assert.equal(F.editNewerThanDelete(a, back, del(T0), undefined), true, "the phone's delete at 10:00 is older than the Undo");
  assert.equal(F.editNewerThanDelete(a, back, del(T0 + 8 * MIN), undefined), false, "a delete after the Undo still wins");
  // Put back before the delete: its fields alone decide, and with no time of their own the delete wins (1.88).
  const early = mac.edit(null, clone(renamed.data), T0 - MIN, true);
  assert.equal(F.editNewerThanDelete(a, early, del(T0), undefined), false);
});
ok("a task put back after a delete (Undo) counts by the time it was put back", () => {
  const a = seed();
  const undone = phone.edit(null, clone(a.data), T0 + 20 * MIN, true);   // no copy on screen, a deletion on the device: put back
  assert.equal(undone.times!.t["*"], T0 + 20 * MIN);
  assert.equal("*" in phone.edit(null, clone(a.data), T0 + 20 * MIN).times!.t, false, "a plain new record carries no such time");
  assert.equal(F.editNewerThanDelete(a, undone, del(T0 + 10 * MIN), undefined), true);
  assert.equal(F.editNewerThanDelete(a, undone, del(T0 + 30 * MIN), undefined), false);
});
ok("only a person's delete carries a time: Master's own and an older build's always win", () => {
  assert.deepEqual(F.tombstone(true, T0, "mac0000001"), { kind: "_deleted", data: null, at: T0, d: "mac0000001" });
  assert.deepEqual(F.tombstone(false, T0, "mac0000001"), { kind: "_deleted", data: null, sys: true });
  assert.deepEqual(F.deleteTime(F.tombstone(true, T0, "mac0000001")), { at: T0, d: "mac0000001" });
  assert.equal(F.deleteTime(F.tombstone(false, T0, "mac0000001")), null);
  assert.equal(F.deleteTime({ kind: "_deleted", data: null }), null, "a 1.88 delete");
  assert.equal(F.deleteTime({ kind: "_deleted", data: null, at: T0, sys: true }), null);
  assert.equal(F.deleteTime({ kind: "todo", data: {}, at: T0 }), null);
});

// ---------- wrong clocks ----------
ok("a downloaded copy's time counts as no later than two minutes after the server took it", () => {
  const a = seed();
  // The phone's clock is a year ahead and it never synced (no server time known): it writes a time a year from now.
  const upload = T0 + HOUR;   // the server's own time for the phone's copy
  const p = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional from the phone a year ahead" }, T0 + 365 * DAY);
  const later = mac.edit(a, { ...a.data, title: "Fictional typed on the Mac 10 minutes after that upload" }, upload + 10 * MIN);
  const sooner = mac.edit(a, { ...a.data, title: "Fictional typed on the Mac an hour before that upload" }, upload - HOUR);
  assert.equal((merge(a, later, p, { capR: upload + F.SKEW_MS }).data as any).title, "Fictional typed on the Mac 10 minutes after that upload", "the year ahead does not win forever");
  assert.equal((merge(a, sooner, p, { capR: upload + F.SKEW_MS }).data as any).title, "Fictional from the phone a year ahead");
  assert.equal(merge(a, sooner, p, { capR: upload + F.SKEW_MS }).times.t.title, T0 + 365 * DAY, "the server's copy keeps its time as stored (both devices agree on it); only the count is held");
  assert.equal((merge(a, later, p).data as any).title, "Fictional from the phone a year ahead", "without the limit it would have won");
});
ok("this device's own unsent times count as no later than two minutes from now", () => {
  const a = seed();
  const now = T0 + HOUR;
  const mine = mac.edit(a, { ...a.data, title: "Fictional, this device a day ahead" }, now + DAY);
  const theirs = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional, typed just now on the phone" }, now + 5 * MIN);
  assert.equal((merge(a, mine, theirs, { capL: now + F.SKEW_MS }).data as any).title, "Fictional, typed just now on the phone");
});
ok("no change counts as older than a day before the copy both started from", () => {
  const a = seed();
  const floor = T0 - DAY;
  const behind = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional, a clock ten years behind" }, T0 - 3650 * DAY);
  const other = mac.edit(a, { ...a.data, title: "Fictional, another clock five years behind" }, T0 - 1825 * DAY);
  const r = merge(a, other, behind, { floor });
  assert.equal((r.data as any).title, "Fictional, a clock ten years behind", "both count as the floor, so the device id decides, the same on both devices");
  const back = merge(a, behind, other, { floor, dev: "phone00002" });
  assert.equal((back.data as any).title, "Fictional, a clock ten years behind");
  assert.equal(back.times.t.title, floor, "this device's own time is kept as it counted");
  const honest = mac.edit(a, { ...a.data, title: "Fictional, a right clock" }, T0 + MIN);
  assert.equal((merge(a, honest, behind, { floor }).data as any).title, "Fictional, a right clock");
});
ok("the delete rule uses the same limits", () => {
  const a = seed();
  const upload = T0 + HOUR;
  const edit = phone.edit(phone.open(a.raw), { ...a.data, title: "Fictional edit, clock a year ahead" }, T0 + 365 * DAY);
  assert.equal(F.editNewerThanDelete(a, { ...edit, cap: upload + F.SKEW_MS }, del(upload + 10 * MIN), undefined), false, "deleted ten minutes after that edit was uploaded");
  assert.equal(F.editNewerThanDelete(a, { ...edit, cap: upload + F.SKEW_MS }, del(upload - 10 * MIN), undefined), true);
  assert.equal(F.editNewerThanDelete(a, edit, del(T0 + 400 * DAY, upload + F.SKEW_MS), undefined), true, "a delete timed a year ahead is held to its upload too");
});
ok("the clock: this device's time, held within two minutes of the server's once the server answered an upload", () => {
  let wall = T0;
  const c = new F.SyncClock(() => wall);
  assert.equal(c.now(), T0, "never synced: the device's own clock");
  assert.equal(c.cap(), undefined);
  c.took(T0 + 500);   // a right clock
  wall += 10 * MIN;
  assert.equal(c.now(), wall, "a right clock is used as it is");
  assert.equal(c.cap(), T0 + 500 + 10 * MIN + F.SKEW_MS);
  // An hour ahead: the server said 09:10 when this clock said 10:10.
  const ahead = new F.SyncClock(() => wall + HOUR);
  ahead.took(wall);
  wall += 5 * MIN;
  assert.equal(ahead.now(), wall + F.SKEW_MS, "an hour ahead writes at most two minutes ahead");
  // A year ahead, the same.
  const year = new F.SyncClock(() => wall + 365 * DAY);
  year.took(wall);
  wall += MIN;
  assert.equal(year.now(), wall + F.SKEW_MS);
  // A day behind.
  const behind = new F.SyncClock(() => wall - DAY);
  behind.took(wall);
  wall += 7 * MIN;
  assert.equal(behind.now(), wall - F.SKEW_MS, "a day behind writes at most two minutes behind");
});
ok("the clock: a time seen on a download only says the server's time is at least that", () => {
  let wall = T0;
  const c = new F.SyncClock(() => wall);
  c.seen(T0 - 3 * DAY);   // the newest record on the server is three days old
  assert.equal(c.now(), wall, "a right clock is never pulled back to an old record's time");
  assert.equal(c.cap(), undefined, "and nothing is held to it");
  const behind = new F.SyncClock(() => wall - DAY);
  behind.seen(wall - 30 * MIN);
  assert.equal(behind.now(), wall - 30 * MIN - F.SKEW_MS, "a clock behind even that is lifted to it");
  // After an upload, a slightly newer time on a download (the request's own length) keeps the clock exact.
  c.took(wall);
  c.seen(wall + 800);
  assert.equal(c.cap(), wall + 800 + F.SKEW_MS);
  // A far newer one means this clock ran slow since: only "at least" is known.
  wall += MIN;
  c.seen(wall + HOUR);
  assert.equal(c.cap(), undefined);
  assert.equal(c.now(), wall + HOUR - F.SKEW_MS);
});
ok("the clock: set back since the last sync, what was known is dropped; kept across a restart otherwise", () => {
  let wall = T0;
  const c = new F.SyncClock(() => wall);
  c.took(T0);
  const saved = clone(c.dump());
  const again = new F.SyncClock(() => wall);
  again.load(saved);
  wall += HOUR;
  assert.equal(again.cap(), T0 + HOUR + F.SKEW_MS, "after a restart");
  wall = T0 - DAY;   // the person set the clock back a day
  assert.equal(c.est(), null);
  assert.equal(c.now(), wall);
  const junk = new F.SyncClock(() => wall);
  junk.load({ s: "x", l: null });
  assert.equal(junk.est(), null, "a broken saved value is ignored");
});

ok("a clock set back never makes an old download look fresh: the server is asked before a change goes up", () => {
  const t = T0;
  assert.equal(K.askServerFirst({ running: false, readyAt: t }, t + 2000), false, "fresh, as before");
  assert.equal(K.askServerFirst({ running: false, readyAt: t }, t + 4000), true, "older than 3 s, as before");
  assert.equal(K.askServerFirst({ running: false, readyAt: t }, t - 10 * MIN), true, "the clock went back ten minutes since: ask");
  assert.equal(K.askServerFirst({ running: true, readyAt: t }, t - 10 * MIN), false, "a download that is still running has its records in");
});

// ---------- the wiring ----------
ok("vault.ts: times are timed, sealed, merged and judged at the vault's own merge points", () => {
  const v = readFileSync(new URL("../src/core/vault.ts", import.meta.url), "utf8");
  const put = v.slice(v.indexOf("async function putRecord<T>("), v.indexOf("export function remove("));
  assert.match(put, /const madeAt = fieldClock\.now\(\);/);
  // Master 1.89 taps189: a phone notification tap counts from when it was tapped (put's madeAt), held to the server's clock.
  assert.match(put, /const editAt = resetAt \?\? tapAt \?\? madeAt;/, "review L4: a Reset's change counts from its day boundary, a tap from its tap, every other from now");
  assert.match(put, /let times = timedKind\(kind, ws\) \? await timeEdit\(existing, data, editAt, !existing && !!\(outbox\.get\(id\) \?\? rows\.get\(id\)\)\?\.deleted, resetAt !== undefined \? \{ made: madeAt \} : undefined\)\.catch\(\(\) => null\) : null;/);
  assert.match(put, /cap: before\(other === prev \? fieldClock\.cap\(\) : uploadCap\(other\)\)/, "review L2: the copy already here counts as older than this change");
  const acts = readFileSync(new URL("../src/core/actions.ts", import.meta.url), "utf8");
  assert.match(acts, /const resetAt = opts\.auto \? dayStartAt\(plan\.today, tz, atMin\) : Math\.min\(Math\.round\(opts\.closeAt \?\? ms\), ms\);/);
  assert.match(acts, /await saveResetPuts\(plan\.puts, before, resetIo, written\);/, "the Reset's own saves carry its time");
  assert.match(acts, /await undoResetPuts\(written, io\);/, "its Undo is a change made now");
  assert.match(put, /const m = mine && safely\(\(\) => mergeTimed\(kind, /, "a throw in the time merge falls back to the 1.88 merge");
  assert.match(put, /: mergeRecordEdit\(kind, existing\.data, data, o\.data\);/);
  assert.match(put, /data: times \? joinTimes\(out, times, ftDevice\) : out/);
  const rm = v.slice(v.indexOf("async function removeRecord("), v.indexOf("// ---------- sync ----------"));
  assert.match(rm, /tombstone\(by === "person", deletedAt, ftDevice\)/);
  const mi = v.slice(v.indexOf("async function mergeInto("), v.indexOf("// ---------- Master 1.89 syncmerge"));
  assert.match(mi, /mergeTimed\(a\.kind, \{ data: start, times: sent\.length \? landedTimes\(from, start, theirs\) : from\.times \}/);
  assert.match(mi, /if \(m\?\.byTime && m\.nothingMine && !mine\.sent\?\.length\) \{/);   // merge round 7: Row.insert went with the 1.88 import revert (import189)
  assert.match(mi, /if \(m\) \{ data = m\.data; merged = m\.times; \} else data = mergeRecordEdit\(a\.kind, start, a\.data, b\.data\);/);
  assert.match(v, /function openTimes[^]*?return safely\(\(\) => \{[^]*?\}\) \?\? p;/, "a record always opens, with or without its times");
  // Review 2 High 1: a download and the copy that stopped an upload are settled by the same step (takeServerRow).
  const pr = v.slice(v.indexOf("async function takeServerRow("), v.indexOf("async function mergeInto("));
  assert.ok(pr.indexOf("await deleteByTime(r, old, current)") > 0 && pr.indexOf("await deleteByTime(r, old, current)") < pr.indexOf("staleEditGone("), "the time rule is asked before the 1.88 drop");
  assert.match(pr, /async function pullRecords\([^]*?const step = await takeServerRow\(r, current\);/, "a pull settles each row by it");
  assert.match(v, /if \(r\.deleted && r\.updated_at !== null && personDeletes\.has\(r\.ct\)\) return true;/);
  assert.match(v, /p = openTimes\(r, p\);/);
  const a = readFileSync(new URL("../src/core/actions.ts", import.meta.url), "utf8");
  assert.match(a, /await \(o\.moved \? remove\(id, o\.account\) : removeByHand\(id, o\.account\)\);/);
  assert.equal((a.match(/removeByHand\(/g) || []).length, 1, "only the task delete made by hand is a person's delete");
  assert.match(v, /export function removeByHand\(id: string, expectedAccount\?: string\): Promise<void> \{\n  return track\(removeRecord\(id, expectedAccount, undefined, "person"\)\);/);
});

console.log(`${passed} passed`);
