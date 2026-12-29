// Master 1.90 Nebula bundle (the verified 1.90 set plus the old 1.89 Lockstep scope): the 1.90 fields under Lockstep's
// newest edit wins merge (core/fieldtimes.ts) and the settings merger (core/cardsync.ts), with a 1.89 device in the mix.
// Fields: Send to's sentTo with due, doOn and p1Since (core/sendto.ts, core/scheduled.ts), the P1 settings dueP1Timing and
// dueP1Lead (core/duealerts.ts), the timeline widget records and their seen marks (core/timelinewidgets.ts).
// Pure: no vault, no network, fictional data only.
import assert from "node:assert/strict";
const F = await import("../src/core/fieldtimes.ts");
const K = await import("../src/core/keepedits.ts");
const S = await import("../src/core/scheduled.ts");
const C = await import("../src/core/cardsync.ts");

let passed = 0;
const ok = (name: string, f: () => void) => { f(); passed++; console.log(`ok - ${name}`); };
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const MIN = 60_000;
const T0 = Date.parse("2026-12-15T09:00:00.000Z");
type Times = { t: Record<string, number>; d?: string; ok: boolean };
type Copy = { data: any; times: Times | null; raw: unknown };

/** A 1.90 device: it times what it changed and seals the copy (core/vault.ts put: stampEdit, joinTimes). */
function device(id: string) {
  return {
    edit(prev: Copy | null, next: any, at: number): Copy {
      const times = F.stampEdit(prev ? { data: prev.data, times: prev.times } : null, next, at) as Times;
      return this.open(clone(F.joinTimes(next, times, id)));
    },
    open(raw: unknown): Copy { const s = F.splitTimes(raw); return { data: s.data, times: s.times as Times | null, raw }; },
  };
}
const mac = device("mac0000001"), phone = device("phone00002");
/** What a 1.89 (or 1.88) build does on a save: spread the stored record and change a value. It knows no sentTo. */
const save189 = (raw: any, patch: object) => clone({ ...raw, ...patch });
const merge = (base: Copy, local: Copy, remote: Copy, dev = "mac0000001") =>
  F.mergeTimed("todo", { data: base.data, times: base.times }, { data: local.data, times: local.times }, { data: remote.data, times: remote.times }, undefined, dev);
/** updateTodo's write in the bundle (core/actions.ts): the patch, then tidySent. */
const save = (t: any, patch: object) => S.tidySent({ ...t, ...patch });

const task = { title: "Fictional task", notes: "", type: "once", due: "2026-12-15", done: false, order: 2, p1: true, p1Since: "2026-12-15T08:00:00.000Z" };
const seed = () => mac.edit(null, clone(task), T0);
/** Send to Thursday from the Mac (core/sendto.ts sendPatch for an own P1 task: due, sentTo and a fresh P1 clock). */
const THU = "2026-12-17", FRI = "2026-12-18";
const sendThu = (a: Copy, at: number) => mac.edit(a, save(a.data, { due: THU, sentTo: THU, p1Since: null }), at);

ok("Send to against an older date change elsewhere: the send wins on every device, whichever uploads last", () => {
  const a = seed();
  const sent = sendThu(a, T0 + 10 * MIN);
  const older = phone.edit(a, save(a.data, { due: FRI }), T0 + 5 * MIN);
  const onMac = merge(a, sent, older), onPhone = merge(a, older, sent, "phone00002");
  assert.deepEqual(onMac.data, onPhone.data, "both devices compute the same task");
  assert.equal((onMac.data as any).due, THU);
  assert.equal((onMac.data as any).sentTo, THU);
  assert.equal((onMac.data as any).p1Since, null);
  assert.equal(S.sentMarked(onMac.data as any), true, "it waits for Thursday");
});

ok("a newer date change elsewhere after the send: its date wins and the marker is left stale, so it never hides the task", () => {
  const a = seed();
  const sent = sendThu(a, T0 + 10 * MIN);
  const newer = phone.edit(a, save(a.data, { due: FRI }), T0 + 20 * MIN);
  for (const r of [merge(a, sent, newer), merge(a, newer, sent, "phone00002")]) {
    const d = r.data as any;
    assert.equal(d.due, FRI);
    assert.equal(d.sentTo, THU, "the phone never touched the marker, so the send's marker stays");
    assert.equal(S.sentMarked(d), false, "a marker that does not name the date is inert");
    assert.equal(S.waitsForDay(d, "2026-12-16", false, null), false, "with Hide until day off the task is in the list");
    assert.equal(save(d, { title: "Fictional, renamed" }).sentTo, null, "and the next per task save clears it");
  }
});

ok("a 1.89 device next to a 1.90 one: it keeps sentTo, doOn, p1Since and the change times, and its date change follows the 1.88 rule", () => {
  const a = seed();
  const sent = sendThu(a, T0 + 10 * MIN);
  const kept = save189(sent.raw, { title: "Fictional, typed on a 1.89 phone" });
  for (const k of ["sentTo", "p1Since", "_t", "_d", "_h"]) assert.ok(k in kept, k);
  const by189 = phone.open(save189(sent.raw, { due: FRI }));
  assert.equal(by189.times!.ok, false, "a copy a 1.89 build changed is recognised; none of its times is trusted");
  const later = mac.edit(sent, { ...sent.data, notes: "Fictional note on the Mac" }, T0 + 30 * MIN);
  const r = merge(sent, later, by189);
  assert.equal(r.byTime, false);
  assert.deepEqual(r.data, K.mergeRecordEdit("todo", sent.data, later.data, by189.data), "exactly the 1.88 result");
  const d = r.data as any;
  assert.equal(d.due, FRI, "only the 1.89 phone changed the date");
  assert.equal(d.notes, "Fictional note on the Mac");
  assert.equal(d.sentTo, THU, "nothing dropped the marker");
  assert.equal(S.sentMarked(d), false, "and a 1.89 date change makes it inert, never a wrong hide");
});

ok("Undo of a send after it synced is a newer change than the send, so the task comes back everywhere", () => {
  const a = seed();
  const sent = sendThu(a, T0 + 10 * MIN);
  const undone = mac.edit(sent, save(sent.data, { due: task.due, sentTo: null, p1Since: task.p1Since }), T0 + 12 * MIN);
  const other = phone.edit(sent, { ...sent.data, notes: "Fictional note on the phone" }, T0 + 11 * MIN);
  for (const r of [merge(sent, undone, other), merge(sent, other, undone, "phone00002")]) {
    const d = r.data as any;
    assert.deepEqual([d.due, d.sentTo, d.p1Since, d.notes], [task.due, null, task.p1Since, "Fictional note on the phone"]);
  }
});

ok("a client task's doOn from Send to merges by time like any field and is kept by a 1.89 save", () => {
  const client = mac.edit(null, { ...clone(task), p1: false, doOn: null }, T0);
  const moved = mac.edit(client, save(client.data, { doOn: THU }), T0 + 10 * MIN);
  const older = phone.edit(client, save(client.data, { doOn: FRI }), T0 + 5 * MIN);
  assert.equal((merge(client, moved, older).data as any).doOn, THU);
  assert.equal((merge(client, older, moved, "phone00002").data as any).doOn, THU);
  assert.equal(save189(moved.raw, { order: 9 }).doOn, THU);
});

// ---------- settings: the 1.90 keys keep the settings merger (settings are not on the time rule this release) ----------
const widget = (tl: string, x: number) => ({ tl, page: "main", x, y: 0.5, every: "daily", time: "09:00", main: "days", remSince: "2026-12-15T09:00:00.000Z", changed: "2026-12-15T09:00:00.000Z" });
const settings = { theme: "dark", dueP1Timing: "24h", dueP1Lead: 50, timelineWidgets: { twaaaaaaaaaa: widget("year", 0.2) }, timelineWidgetSeen: { twaaaaaaaaaa: "twaaaaaaaaaa@2026-12-14T09:00" } } as any;

ok("a 1.89 device's settings save of something else keeps the P1 settings and the timeline widgets", () => {
  const server = clone(settings);
  const by189 = save189(server, { theme: "light" });
  const out = C.mergeSettings(by189, server, new Set(["theme"]), clone(server)) as any;
  assert.deepEqual([out.theme, out.dueP1Timing, out.dueP1Lead], ["light", "24h", 50]);
  assert.deepEqual(out.timelineWidgets, settings.timelineWidgets);
  assert.deepEqual(out.timelineWidgetSeen, settings.timelineWidgetSeen);
});

ok("a 1.89 device whose copy is from before 1.90 (no P1 or widget keys) changes one setting: the 1.90 keys stay", () => {
  const old = { theme: "dark" } as any, server = clone(settings);
  const out = C.mergeSettings({ ...old, theme: "light" }, server, new Set(["theme"]), old) as any;
  assert.deepEqual([out.dueP1Timing, out.dueP1Lead], ["24h", 50]);
  assert.deepEqual(Object.keys(out.timelineWidgets), ["twaaaaaaaaaa"]);
});

ok("two 1.90 devices add different widgets and mark different occurrences seen: both kept", () => {
  const base = clone(settings);
  const macCopy = { ...clone(base), timelineWidgets: { ...base.timelineWidgets, twbbbbbbbbbb: widget("month", 0.6) }, timelineWidgetSeen: { ...base.timelineWidgetSeen, twaaaaaaaaaa: "twaaaaaaaaaa@2026-12-15T09:00" } };
  const phoneCopy = { ...clone(base), timelineWidgets: { ...base.timelineWidgets, twcccccccccc: widget("birthday", 0.8) } };
  const out = C.mergeSettings(macCopy, phoneCopy, new Set(["timelineWidgets", "timelineWidgetSeen"]), base) as any;
  assert.deepEqual(Object.keys(out.timelineWidgets).sort(), ["twaaaaaaaaaa", "twbbbbbbbbbb", "twcccccccccc"]);
  assert.equal(out.timelineWidgetSeen.twaaaaaaaaaa, "twaaaaaaaaaa@2026-12-15T09:00", "the later shown occurrence");
});

console.log(`${passed} passed`);
