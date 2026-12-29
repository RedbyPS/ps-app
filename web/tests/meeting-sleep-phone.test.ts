// Run: node --experimental-strip-types tests/meeting-sleep-phone.test.ts
// Master 1.88 Lullaby, Gate 2 round 2 (Astra 6, worker r2card): the plan the page hands the GrapheneOS phone during a sleep
// keeps the non skipped future schedule, as it will be at the wake time, and names the sleep cutoff (quietUntil). The
// phone's own MeetingReminders applies that cutoff when it delivers (ps-gos MeetingClock.steps and quietEdge), so with its
// web layer closed it still rings a meeting at or after the wake time. The Mac and the page's own cards are unchanged.
// FICTIONAL data only. Nothing here touches a network, a vault or a device, and nothing makes a sound.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const R = await import("../src/core/meetingreminder.ts");
const H2 = await import("../src/core/lullhush.ts");

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const MIN = 60_000, H = 3_600_000;
const wake = Date.parse("2026-12-12T06:30:00Z");
const now = wake - 3 * H;   // asleep
const after = { id: "mr:00000000000000a1", start: wake + 30 * MIN, end: wake + 60 * MIN, title: "Planning", link: null };

// The page's hush while the sleep is open: meeting reminders quiet until the wake time, other alerts 4 h later (Night light).
const asleep = () => H2.setLullHush((t: number) => ({ alerts: t < wake + 4 * H ? wake + 4 * H : 0, meetings: t < wake ? wake : 0 }));

await ok("Astra 6 (as it was): during the sleep the phone's plan had zero events, so a closed web layer never rang", () => {
  asleep();
  try {
    const old = R.reminderPlan("acct", [after], {} as never, "phone", now, false, false);   // alarmsAllowed false while asleep
    assert.equal(old.enabled, false);
    assert.equal(old.events.length, 0, "the plan sealed before the wake time");
    const fresh = R.reminderPlan("acct", [after], {} as never, "phone", wake, false, true);
    assert.equal(fresh.events.length, 1, "a fresh plan at the wake time would have had it");
  } finally { H2.setLullHush(null); }
});

await ok("the phone's plan during a sleep keeps the non skipped meeting after the wake time, with the cutoff", () => {
  asleep();
  try {
    const p = R.phoneSleepPlan("acct", [after], {} as never, now, true, wake);
    assert.equal(p.enabled, true);
    assert.deepEqual(p.events.map((e) => e.id), [after.id]);
    assert.equal(p.quietUntil, wake, "the phone applies the sleep cutoff at delivery");
    assert.equal(p.alertMuted, false, "not muted by the sleep itself (that would stay muted with no DND end)");
    assert.equal(p.soundMuted, false);
    assert.equal(p.dndUntil, 0);
  } finally { H2.setLullHush(null); }
});

await ok("the person's own Do Not Disturb still counts, as it will be at the wake time", () => {
  const on = { on: true, pass: [] } as never;
  const p = R.phoneSleepPlan("acct", [after], { dnd: on } as never, now, true, wake);
  assert.equal(p.alertMuted, true, "Do Not Disturb with no end: still muted after the wake time");
  const until = { on: true, until: new Date(wake - H).toISOString(), pass: [] } as never;
  const q = R.phoneSleepPlan("acct", [after], { dnd: until } as never, now, true, wake);
  assert.equal(q.alertMuted, false, "a Do Not Disturb that ends before the wake time no longer mutes the meeting after it");
});

await ok("Low power mode's alarms asleep, reminders off or no account: no events, exactly as before", () => {
  assert.equal(R.phoneSleepPlan("acct", [after], {} as never, now, false, wake).events.length, 0);
  assert.equal(R.phoneSleepPlan("acct", [after], { meetAlerts: { soon: false } } as never, now, true, wake).events.length, 0);
  assert.equal(R.phoneSleepPlan(null, [after], {} as never, now, true, wake).events.length, 0);
});

await ok("no sleep: the phone plan is the ordinary one (quietUntil 0)", () => {
  const p = R.phoneSleepPlan("acct", [after], {} as never, now, true, 0);
  assert.deepEqual({ ...p, quietUntil: undefined }, { ...R.reminderPlan("acct", [after], {} as never, "phone", now, false, true), quietUntil: undefined });
  assert.equal(p.quietUntil, 0);
  assert.equal(R.phoneSleepPlan("acct", [after], {} as never, now, true, now - 1).quietUntil, 0, "a cutoff already past is none");
});

await ok("meetingreminders.ts: only the plan posted to the phone's native layer keeps the schedule; the skip list still applies", () => {
  const f = src("src/meetingreminders.ts");
  assert.match(f, /export function nativePhonePlan\(/);
  const body = f.slice(f.indexOf("export function nativePhonePlan("), f.indexOf("\n}\n", f.indexOf("export function nativePhonePlan(")));
  assert.match(body, /skipNow\(open, now\)/, "meetings answered okay to miss stay out");
  assert.match(body, /lullMeetUntil\(open, now\)/, "the cutoff is the meetings deadline (the wake time)");
  assert.match(body, /!lowPower\.asleep\("alarms"\)/);
  assert.match(f, /const message = device === "phone" && !account \? \{ type: "meetingReminderLocked", version: 1 \} : device === "phone" \? nativePhonePlan\(s, now\) : plan;/);
  // the page's own cards and the Mac keep the sleep's quiet plan
  const cur = f.slice(f.indexOf("export function currentMeetingPlan("), f.indexOf("\n}\n", f.indexOf("export function currentMeetingPlan(")));
  assert.match(cur, /!lullQuiet\(open, now\)/);
});

console.log(`\n${n} passed`);
