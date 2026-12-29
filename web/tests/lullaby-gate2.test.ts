// Run: node --experimental-strip-types tests/lullaby-gate2.test.ts
// Master 1.88 Lullaby, Gate 2 fixes (worker g2lull; Astra Gate 2 findings 4, 8, 9, 10 and 12, Fable 4 and 5).
// FICTIONAL data only. Nothing here touches a network, a vault or a real device.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const L = await import("../src/core/lullaby.ts");
const H2 = await import("../src/core/lullhush.ts");
const D = await import("../src/core/dnd.ts");
const R = await import("../src/core/meetingreminder.ts");

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const MIN = 60_000, H = 3_600_000;
const at = (iso: string) => Date.parse(iso);
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const lull = (mode: "quiet" | "night", until: number, skip: string[] = []) => ({ v: 1, mode, until: new Date(until).toISOString(), ai: false, skip, from: "mac" });

// ---------- Astra 9 and Fable 4: one set of deadlines on every device (coordinator ruling) ----------
await ok("Night light nobody woke from: meeting reminders back at the wake time, every other alert 4 h later, the skip list until then", () => {
  const t = at("2026-12-12T03:30:00Z");
  const o = { at: "x", lull: lull("night", t, ["k-moved-for"]) };
  // before the wake time: everything quiet
  assert.equal(L.lullMeetUntil(o, t - MIN), t);
  assert.equal(L.lullAlertsUntil(o, t - MIN), t + 4 * H);
  // 15 minutes after the wake time: a reminder for the meeting the wake time was moved for rings, the rest stay quiet
  assert.equal(L.lullQuiet(o, t + 15 * MIN), false);
  assert.equal(L.lullAlertQuiet(o, t + 15 * MIN), true);
  assert.equal(L.lullAlertsUntil(o, t + 15 * MIN), t + 4 * H);
  assert.equal(L.skipNow(o, t + 15 * MIN).has("k-moved-for"), true);
  // 4 hours after: everything is back, the skip list too
  assert.equal(L.lullAlertsUntil(o, t + 4 * H), 0);
  assert.equal(L.skipNow(o, t + 4 * H).size, 0);
});
await ok("a quiet Sleep ends at its wake time for everything", () => {
  const t = at("2026-12-12T03:30:00Z");
  const o = { at: "x", lull: lull("quiet", t, ["k"]) };
  assert.equal(L.lullAlertsUntil(o, t - MIN), t);
  assert.equal(L.lullMeetUntil(o, t - MIN), t);
  assert.equal(L.lullAlertsUntil(o, t), 0);
  assert.equal(L.skipNow(o, t).size, 0);
  assert.equal(L.lullAlertsUntil({ at: "x", woke: "y", lull: lull("night", t) }, t - H), 0, "woken: nothing quiet");
  assert.equal(L.lullAlertsUntil(null, t), 0);
});
await ok("the page's hush: other alerts follow the alerts deadline, the meeting reminder plan the meetings one", () => {
  const t = at("2026-12-12T03:30:00Z");
  const o = { at: "x", lull: lull("night", t) };
  H2.setLullHush((now: number) => ({ alerts: L.lullAlertsUntil(o, now), meetings: L.lullMeetUntil(o, now) }));
  try {
    const now = t + 15 * MIN;
    assert.equal(D.dndMutes(null, "meetings", now, "web"), true, "a Meeting card or any other alert: still quiet");
    assert.equal(D.dndMutes(null, "sounds", now, "phone"), true);
    assert.equal(D.dndMutes(null, "meetings", now, "web", "meetings"), false, "a meeting reminder: back");
    assert.equal(H2.lullHushUntil(now), t + 4 * H, "the reminder pushes and cards (remweb) wait for the alerts deadline");
    const plan = R.reminderPlan("acct", [{ id: "mr:1", start: t + 30 * MIN, end: t + 60 * MIN, title: "Planning", link: null }], {} as never, "phone", now, false, true);
    assert.equal(plan.alertMuted, false, "the plan for the Mac and the phone lets the reminder ring");
    assert.equal(plan.soundMuted, false);
    assert.equal(plan.events.length, 1);
    const before = R.reminderPlan("acct", [], {} as never, "phone", t - MIN, false, true);
    assert.equal(before.alertMuted, true, "before the wake time it is quiet");
  } finally { H2.setLullHush(null); }
  // An older provider that answers one number is both deadlines.
  H2.setLullHush((now: number) => now + MIN);
  try { assert.equal(H2.lullHushUntil(1000, "meetings"), 1000 + MIN); } finally { H2.setLullHush(null); }
});
await ok("sleepmode/hush.ts hands both deadlines; remweb filters pushes on the alerts one; meetwatch cards pick theirs", () => {
  const hush = src("src/sleepmode/hush.ts");
  assert.match(hush, /alerts: lullAlertsUntil\(o, now\), meetings: lullMeetUntil\(o, now\)/);
  assert.match(src("src/remweb.ts"), /lullHushUntil\(\)/);
  const mw = src("src/meetwatch.ts");
  assert.match(mw, /skip\.has\(meetKey\(e\)\)/);
  assert.match(mw, /dndMutes\(st\.dnd, "meetings", Date\.now\(\), DEVICE, hush\)/);
  assert.equal(L.meetCardHush([{ sound: "soon" }, { sound: "soon" }]), "meetings");
  assert.equal(L.meetCardHush([{ sound: "soon" }, { sound: "booked" }]), "alerts");
  assert.equal(L.meetCardHush([]), "alerts");
});

// ---------- Astra 10 and Fable 5: the last pick survives a real 1.87 save ----------
const OLD187 = new URL("../../../ps187-int/web/src/core/", import.meta.url);
const old187 = (await import("node:fs")).existsSync(new URL("cardsync.ts", OLD187));
const C8 = await import("../src/core/cardsync.ts");
const K8 = await import("../src/core/keepunknown.ts");
const M8 = await import("../src/core/sleepmode.ts");
/** One device's settings save, as core/actions.ts saveSettings does it, then the server's copy as the merge leaves it. */
const save = (mods: { C: typeof C8; K: typeof K8 }, stored: Record<string, unknown>, patch: Record<string, unknown>) => {
  const w = mods.C.settingsWrite(stored as never, mods.K.carrySettings(stored as never, patch as never), {} as never, true);
  // The device's copy over the server's, only the keys it changed coming from it (core/cardsync.ts mergeSettings).
  return mods.C.mergeSettings(w.data, stored as never, new Set(w.changed), stored) as unknown as Record<string, unknown>;
};
await ok("three devices: a 1.88 Mac picks Night light 10 h AI Yes, a 1.87 phone saves Sleep mode, a fresh 1.88 device opens on that pick", async () => {
  if (!old187) { console.log("  (1.87 tree not beside this one: the 1.88 half only)"); }
  const C7 = old187 ? await import(new URL("cardsync.ts", OLD187).href) : C8;
  const K7 = old187 ? await import(new URL("keepunknown.ts", OLD187).href) : K8;
  const M7 = old187 ? await import(new URL("sleepmode.ts", OLD187).href) : M8;
  const pick = L.lastOf({ mode: "night", how: "for", mins: 600, at: "07:00", ai: true });
  // Device 1, the 1.88 Mac: Sleep confirmed, the pick is kept.
  const s0 = { sleepMode: { show: true, ask: false }, tmSound: 40 };
  const p1 = L.lastPatch(s0, pick)!;
  assert.deepEqual(Object.keys(p1), ["lullLast"]);
  const s1 = save({ C: C8, K: K8 }, s0, p1);
  assert.deepEqual(L.lastFromSettings(s1), pick);
  // Device 2, a 1.87 phone: any Sleep mode change writes its whole Sleep mode record (its prefsOf), through its own save.
  const prefs = M7.sleepModeOf(s1);
  const s2 = save({ C: C7, K: K7 }, s1, { sleepMode: M7.prefsOf({ ...prefs, details: true }) });
  assert.equal((s2.sleepMode as Record<string, unknown>).details, true, "the 1.87 change landed");
  // Device 3, a fresh 1.88 device (no local copy of anything): the chooser opens on the pick.
  assert.deepEqual(L.lastFromSettings(JSON.parse(JSON.stringify(s2))), pick);
  assert.deepEqual(L.pickOf(L.lastFromSettings(s2)), { mode: "night", how: "for", mins: 600, at: "07:00", ai: true });
  // Where 1.88 test builds kept it, the same 1.87 save loses it: the reason for the move.
  if (old187) {
    const t1 = { ...s1, sleepMode: { ...(s1.sleepMode as object), last: pick } };
    delete (t1 as Record<string, unknown>).lullLast;
    const t2 = save({ C: C7, K: K7 }, t1, { sleepMode: M7.prefsOf({ ...M7.sleepModeOf(t1), details: true }) });
    assert.equal(L.lastFromSettings(t2), undefined);
  }
});
await ok("an existing 1.88 pick in sleepMode.last is read, and the next save moves it to lullLast (other Sleep mode fields stay)", () => {
  const st = { sleepMode: { show: true, ask: false, future: 7, last: { mode: "night", how: "until", at: "06:30", ai: false } } };
  assert.deepEqual(L.lastFromSettings(st), { mode: "night", how: "until", at: "06:30", ai: false });
  const same = L.lastFromSettings(st)!;
  const p = L.lastPatch(st, same)!;
  assert.deepEqual(p, { lullLast: same, sleepMode: { show: true, ask: false, future: 7 } });
  const s1 = save({ C: C8, K: K8 }, st, p);
  assert.equal("last" in (s1.sleepMode as object), false);
  assert.equal((s1.sleepMode as Record<string, unknown>).future, 7, "a newer build's Sleep mode field goes back");
  assert.deepEqual(L.lastFromSettings(s1), same);
  assert.equal(L.lastPatch(s1, same), null, "nothing changed: no write");
  assert.equal(L.lastFromSettings({ lullLast: { mode: "loud" } }), undefined);
  assert.deepEqual(L.lastFromSettings({ lullLast: { mode: "quiet" }, sleepMode: { last: { mode: "night" } } }), { mode: "quiet" }, "lullLast wins");
});
await ok("the pick is the owner's: written through that account's save only, and no browser wide copy is read or kept", () => {
  const flow = src("src/sleepmode/lullaby.ts");
  assert.match(flow, /saveSettings\(\(cur\) => lastPatch\(cur, last\) as never, who\)/);
  assert.match(flow, /if \(!who\) return;/);
  assert.match(flow, /localStorage\.removeItem\(OLD_LAST_KEY\)/);
  assert.doesNotMatch(flow, /localStorage\.(getItem|setItem)\((OLD_LAST_KEY|LAST_KEY|"ps\.lull\.last")/);
});

// ---------- Astra 4: the chooser and the wake card belong to one unlock of one owner ----------
const B = await import("../src/core/bedcheck.ts");
await ok("a Sleep now or Set up from before a lock, or from another owner's unlock, changes nothing", () => {
  let i = 0;
  const mint = () => `s${++i}`;
  const now = at("2026-12-11T22:00:00Z");
  const a1 = B.bedSessionFor(null, "owner-a", mint)!;                 // owner A unlocks
  const go = (sid?: string) => `go|${JSON.stringify({ mode: "quiet", until: now + 8 * H, ai: false, skip: [], ...(sid ? { sid } : {}) })}`;
  const read = (id: string) => { const a = L.readAction(id, now)!; return a.act === "go" ? a.go.sid : a.act === "setup" ? a.sid : undefined; };
  assert.equal(L.actionInSession(read(go(a1.sid)), a1), true, "the chooser opened in this unlock: it counts");
  const locked = B.bedSessionFor(a1, null, mint);                      // the vault locks
  assert.equal(locked, null);
  assert.equal(L.actionInSession(read(go(a1.sid)), locked), false, "locked: nothing counts");
  const a2 = B.bedSessionFor(locked, "owner-a", mint)!;               // the same owner unlocks again
  assert.notEqual(a2.sid, a1.sid);
  assert.equal(L.actionInSession(read(go(a1.sid)), a2), false, "a confirmation from before the lock is stale");
  const b1 = B.bedSessionFor(a2, "owner-b", mint)!;                    // another owner
  assert.equal(L.actionInSession(read(go(a2.sid)), b1), false, "another owner's unlock never takes it as theirs");
  assert.equal(L.actionInSession(read(`setup|${a2.sid}`), b1), false);
  assert.equal(L.actionInSession(read(`setup|${b1.sid}`), b1), true);
  assert.equal(L.actionInSession(read(go()), b1), false, "no session named: refused");
  assert.equal(L.actionInSession(read("setup"), b1), false);
  assert.equal(L.readAction("setup|bad sid!", now), null);
  assert.equal(L.readAction(go("x".repeat(65)), now)!.act, "go");
  assert.equal(read(go("x".repeat(65))), undefined, "an id too long is not a session");
});
await ok("the island hears the session as lull:close only: a drop on a lock, a new id on an unlock or owner change; never a lull:apply", () => {
  assert.deepEqual(L.lullSessionMsg(null), { type: "lull:close", drop: true });
  assert.deepEqual(L.lullSessionMsg({ who: "owner-a", sid: "abc" }), { type: "lull:close", sid: "abc" });
  for (const m of [L.lullSessionMsg(null), L.lullSessionMsg({ who: "a", sid: "b" })]) assert.equal("lull" in m, false, "the mute and the alerts are never touched");
});
await ok("the page: the session is kept at every vault change, the page's own cards go with it, island answers are checked before anything", () => {
  const flow = src("src/sleepmode/lullaby.ts");
  assert.match(flow, /vaultStore\.subscribe\(\(\) => \{ sessionTick\(\); sendApply\(\);/);
  assert.match(flow, /ses = bedSessionFor\(ses, ownerNow\(\), mint\)/);
  assert.match(flow, /set\(\{ card: null, woke: null \}\)/);
  const act = flow.slice(flow.indexOf("export function lullIslandAction"), flow.indexOf("const hhmm"));
  assert.ok(act.indexOf("actionInSession(") > 0 && act.indexOf("actionInSession(") < act.indexOf("ps-sentry-security"), "Set up is checked first");
  assert.ok(act.indexOf("actionInSession(") < act.indexOf("void lullGo("), "Sleep now is checked first");
  const go = flow.slice(flow.indexOf("export async function lullGo"), flow.indexOf("export async function lullGo") + 900);
  assert.ok(go.indexOf("if (!mine)") < go.indexOf("keepLast(pick)"), "a stale page card writes nothing");
  assert.match(flow, /sessionTick\(\);\n  if \(!ses\) return;   \/\/ Gate 2 \(Astra 4\): no owner in the vault, no card with the sleep log on it/);
  // The session is never what decides a mute: only lull:apply does, and only once the open sleep is known.
  assert.doesNotMatch(flow.slice(flow.indexOf("function sessionTick"), flow.indexOf("const closeMsg")), /lull:apply|applyMsg|sendApply/);
});

// ---------- Astra 8: the iPhone's queued pushes follow a sleep started on another device ----------
const P = await import("../src/sleepmode/pushhold.ts");
type Row = { id: number; sub_id: string; rem_id: string; fire_at: string; sent_at: string | null };
/** The server's push_queue for one owner, with the sender's and a phone's own rules (040_web_push.sql, rem-push). */
function fakeQueue(rows: Row[]) {
  const sent: string[] = [], calls: unknown[] = [];
  let next = 1000;
  const db = {
    async pending(now: number) { calls.push(["pending", now]); return rows.filter((r) => r.sent_at === null && Date.parse(r.fire_at) >= now).map((r) => ({ ...r })); },
    async held() { calls.push(["held"]); return rows.filter((r) => r.sent_at === P.HELD_AT).map((r) => ({ ...r })); },
    async hold(ids: number[]) { calls.push(["hold", ids]); for (const r of rows) if (ids.includes(r.id) && r.sent_at === null) r.sent_at = P.HELD_AT; },
    async release(ids: number[]) { calls.push(["release", ids]); for (const r of rows) if (ids.includes(r.id) && r.sent_at === P.HELD_AT) r.sent_at = null; },
    async drop(ids: number[]) { calls.push(["drop", ids]); for (let i = rows.length - 1; i >= 0; i--) if (ids.includes(rows[i].id) && rows[i].sent_at === P.HELD_AT) rows.splice(i, 1); },
  };
  return {
    db, rows, sent, calls,
    /** The sender's minute: every row with sent_at null that is due (rem-push index.ts), pushed to that phone. */
    tick(now: number) { for (const r of rows) if (r.sent_at === null && Date.parse(r.fire_at) <= now) { r.sent_at = new Date(now).toISOString(); sent.push(`${r.sub_id}:${r.rem_id}@${r.fire_at}`); } },
    /** A phone's web app opened: its whole unsent schedule replaced (push_set_schedule). */
    phoneSets(sub: string, times: { id: string; at: number }[]) {
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].sub_id === sub && rows[i].sent_at === null) rows.splice(i, 1);
      for (const t of times) rows.push({ id: next++, sub_id: sub, rem_id: t.id, fire_at: new Date(t.at).toISOString(), sent_at: null });
    },
  };
}
await ok("a Night light sleep started on the Mac holds both iPhones' queued pushes with their web apps closed; an early wake puts back the ones ahead", async () => {
  const t0 = at("2026-12-11T23:00:00Z"), wake = at("2026-12-12T07:00:00Z");
  const iso = (t: number) => new Date(t).toISOString();
  const q = fakeQueue([
    { id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(t0 + 30 * MIN), sent_at: null },
    { id: 2, sub_id: "phone-a", rem_id: "r2", fire_at: iso(t0 + 2 * H), sent_at: null },
    { id: 3, sub_id: "phone-b", rem_id: "r1", fire_at: iso(t0 + 30 * MIN), sent_at: null },
    { id: 4, sub_id: "phone-b", rem_id: "r3", fire_at: iso(t0 + 7 * H + 45 * MIN), sent_at: null },   // 07:45: after the wake time, inside the 4 h
    { id: 5, sub_id: "phone-b", rem_id: "r4", fire_at: iso(t0 + 13 * H), sent_at: null },             // 12:00: after the alerts deadline
    { id: 6, sub_id: "phone-a", rem_id: "r0", fire_at: iso(t0 - 10 * MIN), sent_at: iso(t0 - 10 * MIN) },
  ]);
  const o = { at: iso(t0), lull: lull("night", wake) };
  // The Mac's main page sees the sleep begin.
  const r1 = await P.reconcilePush(q.db, L.lullAlertsUntil(o, t0), t0);
  assert.deepEqual(r1, { held: 4, released: 0, dropped: 0 });
  for (let t = t0; t <= wake + 2 * H; t += 15 * MIN) q.tick(t);
  assert.deepEqual(q.sent, [], "nothing buzzes on either iPhone while the sleep and its 4 h keep Master quiet");
  // Woken early at 02:30 (any device): the pushes still ahead come back, the ones already past are dropped.
  const early = t0 + 3.5 * H;
  const o2 = { ...o, woke: iso(early) };
  const r2 = await P.reconcilePush(q.db, L.lullAlertsUntil(o2, early), early);
  assert.deepEqual(r2, { held: 0, released: 1, dropped: 3 });
  q.tick(t0 + 8 * H); q.tick(t0 + 13 * H);
  assert.deepEqual(q.sent, [`phone-b:r3@${iso(t0 + 7 * H + 45 * MIN)}`, `phone-b:r4@${iso(t0 + 13 * H)}`]);
  // What reached the server: row ids and times it already holds, never the sleep, a meeting or a reminder's words.
  const wire = JSON.stringify(q.calls);
  for (const secret of [o.lull.until, "night", "Planning", "r3"]) assert.equal(wire.includes(secret), false, secret);
});
await ok("a phone that resynced while the sleep was on gets no second copy when the sleep ends; nothing held: nothing to do", async () => {
  const t0 = at("2026-12-11T23:00:00Z"), until = at("2026-12-12T03:00:00Z");
  const iso = (t: number) => new Date(t).toISOString();
  const q = fakeQueue([{ id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(t0 + 3 * H), sent_at: null }]);
  await P.reconcilePush(q.db, until, t0);
  // The iPhone's app opened during the sleep: it set its own schedule after the quiet time (src/remweb.ts filter) ...
  q.phoneSets("phone-a", []);
  // ... and again at the early wake, with r1 ahead.
  const early = t0 + H;
  q.phoneSets("phone-a", [{ id: "r1", at: t0 + 3 * H }]);
  const r = await P.reconcilePush(q.db, 0, early);
  assert.deepEqual(r, { held: 0, released: 0, dropped: 1 });
  q.tick(t0 + 3 * H);
  assert.equal(q.sent.length, 1, "one buzz, not two");
  assert.deepEqual(await P.reconcilePush(q.db, 0, early), { held: 0, released: 0, dropped: 0 });
  const broken = { ...q.db, async pending() { throw new Error("no push tables on this project"); } };
  assert.deepEqual(await P.reconcilePush(broken as never, until, t0), { held: 0, released: 0, dropped: 0 }, "never throws");
});
await ok("held pushes are invisible to the sender and to a phone's own schedule; the page reconciles at each start and end of a sleep", () => {
  const sender = src("supabase/functions/rem-push/index.ts");
  assert.match(sender, /\.is\("sent_at", null\)\.lte\("fire_at"/, "the sender only takes rows with sent_at null");
  assert.match(src("supabase/migrations/040_web_push.sql"), /delete from public\.push_queue where sub_id = s and sent_at is null;/);
  const flow = src("src/sleepmode/lullaby.ts");
  assert.match(flow, /until = lullAlertsUntil\(openSleep\(\), now\)/);
  assert.match(flow, /pushes\.step\(ownerNow\(\), until, now\)/);   // Gate 2 r2: until the server confirmed it (tests/pushhold-r2.test.ts)
  assert.match(flow, /if \(!applyKnown\(s\)\) return;   \/\/ never on an open sleep not yet read/);
  const db = src("src/sleepmode/pushhold-db.ts").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.doesNotMatch(db, /until|lull|title|words|text/i, "nothing about the sleep in what goes to the server");
});

console.log(`\n${n} passed`);
