// Run: node --experimental-strip-types tests/meeting-dismiss-sync.test.ts
// Master 1.90 Nebula, Builder B: a deliberate Dismiss on the phone (the GrapheneOS linked alarm, its new two minute heads-up
// Dismiss, or the iPhone or browser card's X) reaches the Mac as one dismissal of exactly that meeting occurrence, through
// the existing encrypted `meetdismiss` record and the `meetingReminderDismiss` bridge message. No new field or kind.
// FICTIONAL data only. Nothing here touches a network, a vault or a device, and nothing makes a sound.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  foregroundMeetingReminder, macMeetingFire, meetingDismissExpires, meetingSignalMessages, occurrenceId, readMeetingDismiss,
  reminderEvents, reminderPlan, type MeetingDismiss,
} from "../src/core/meetingreminder.ts";
import type { CalEvent } from "../src/core/model.ts";

const MIN = 60_000, DAY = 86_400_000;
const now = Date.parse("2026-12-15T09:00:00Z");
const iso = (t: number) => new Date(t).toISOString();
const owner = "fixture-owner";
const cal = (id: string, startAt: number, patch: Partial<CalEvent> = {}): CalEvent => ({
  id, title: "Weekly sync", start: iso(startAt), end: iso(startAt + 30 * MIN), allDay: false,
  link: "https://meet.google.com/abc-defg-hij", attendees: [], ...patch,
});
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// Two meetings with the same title at the same time, and a recurring series (today and tomorrow, same series id).
const t0 = now + 10 * MIN;
const events = reminderEvents([
  cal("fixture-series", t0), cal("fixture-other", t0), cal("fixture-series", t0 + DAY),
], {}, now);
const [first, second] = events.filter((e) => e.start === t0);
const tomorrow = events.find((e) => e.start === t0 + DAY)!;
const macPlan = reminderPlan(owner, events, {}, "mac", now, false);
const phonePlan = reminderPlan(owner, events, {}, "phone", now, false);
const today = events.find((e) => e.id === occurrenceId({ id: "fixture-series" }, t0))!;

/** What ps-gos MeetingClock.Dismissal.json() puts on the bridge, then what the phone page's adapter stores (meetdismiss). */
const phoneWire = (e: { id: string; start: number }, dismissedAt: number) =>
  ({ type: "meetingReminderDismissed", version: 1, account: owner, id: e.id, start: e.start, dismissedAt });
const stored = (m: ReturnType<typeof phoneWire>, at: number) =>
  readMeetingDismiss({ ...m, dismissedAt: Math.floor(m.dismissedAt) }, at);

test("every device names the same occurrences: same title meetings and each occurrence of a series are apart", () => {
  assert.equal(events.length, 3);
  assert.deepEqual(phonePlan.events.map((e) => e.id), macPlan.events.map((e) => e.id));
  assert.notEqual(first.id, second.id);
  assert.equal(first.title, second.title);
  assert.notEqual(today.id, tomorrow.id);
  assert.equal(occurrenceId({ id: "fixture-series" }, t0 + DAY), tomorrow.id);
  for (const e of events) assert.match(e.id, /^mr:[a-f0-9]{16}$/);
});

test("a phone heads-up Dismiss reaches the Mac as one dismissal of that occurrence only", () => {
  const at = today.start - 2 * MIN + 3_000;   // the phone's two minute heads-up
  const ack = stored(phoneWire(today, at), at)!;
  assert.deepEqual(ack, { id: today.id, start: today.start, dismissedAt: at });
  // The page's write guard (writeMeetingDismiss): not before the idle lead minus 30 s.
  assert.ok(ack.dismissedAt >= ack.start - phonePlan.idleLeadMinutes * MIN - 30_000);
  const out = meetingSignalMessages(macPlan, [], [ack], false);
  assert.deepEqual(out, [{ type: "meetingReminderDismiss", version: 1, account: owner, id: today.id, start: today.start, dismissedAt: at }]);
  // The same title meeting at the same time and tomorrow's occurrence still show on the Mac page and the web card.
  const card = foregroundMeetingReminder(macPlan, [], [ack], new Set(), at, true, false);
  assert.equal(card?.event.id, second.id === today.id ? first.id : second.id);
  const nextDay = foregroundMeetingReminder(macPlan, [], [ack], new Set(), tomorrow.start - MIN, true, false);
  assert.equal(nextDay?.event.id, tomorrow.id);
});

test("the linked alarm's Dismiss (RING) uses the same shape and identity as the heads-up's", () => {
  const firedAt = today.start - 10 * MIN;
  const fire = macMeetingFire({ type: "meetingReminderFired", version: 1, account: owner, id: today.id, start: today.start, firedAt }, macPlan, firedAt)!;
  assert.ok(fire);
  const ring = stored(phoneWire(today, firedAt + 40_000), firedAt + 40_000)!;
  const headsUp = stored(phoneWire(today, today.start - MIN), today.start - MIN)!;
  assert.deepEqual([ring.id, ring.start], [headsUp.id, headsUp.start]);
  // A dismissal wins over the fire in the same sync: the phone is not told to ring again.
  const out = meetingSignalMessages(phonePlan, [fire], [ring], false);
  assert.deepEqual(out.map((m) => m.type), ["meetingReminderDismiss"]);
});

test("old clients: the dismissal carries exactly the 1.89 fields, nothing new to default", () => {
  const at = today.start - MIN;
  const [m] = meetingSignalMessages(macPlan, [], [stored(phoneWire(today, at), at)!], false);
  assert.deepEqual(Object.keys(m).sort(), ["account", "dismissedAt", "id", "start", "type", "version"]);
  assert.deepEqual(Object.keys(stored(phoneWire(today, at), at)!).sort(), ["dismissedAt", "id", "start"]);
});

test("stale, early, future stamped and other occurrence dismissals never reach the Mac", () => {
  const at = today.start - MIN;
  // After start plus two minutes the row is ignored (the Mac card is gone by then anyway).
  assert.equal(stored(phoneWire(today, at), meetingDismissExpires(today.start)), null);
  // A phone clock more than 10 s ahead of the reader is ignored.
  assert.equal(stored(phoneWire(today, at + 10_001), at), null);
  // Before the one hour window.
  assert.equal(stored(phoneWire(today, today.start - 61 * MIN), today.start - 61 * MIN), null);
  // A dismissal of tomorrow's occurrence does nothing to today's, and a rescheduled start is another occurrence.
  const nextAck = stored(phoneWire(tomorrow, tomorrow.start - MIN), tomorrow.start - MIN)!;
  assert.deepEqual(meetingSignalMessages(macPlan, [], [nextAck], false).map((m) => m.id), [tomorrow.id]);
  const moved: MeetingDismiss = { id: today.id, start: today.start + 5 * MIN, dismissedAt: at };
  assert.deepEqual(meetingSignalMessages(macPlan, [], [moved], false), []);
  // Another account's plan never gets it under its own account: the Mac page only reads its own author's rows.
  assert.deepEqual(meetingSignalMessages({ ...macPlan, account: null }, [], [readMeetingDismiss({ ...moved, start: today.start }, at)!], false), []);
});

test("temporary silencing never blocks a dismissal; a switched off plan hands it later, not never", () => {
  const at = today.start - MIN;
  const ack = stored(phoneWire(today, at), at)!;
  for (const held of [{ alertMuted: true }, { soundMuted: true }, { privateMode: true }]) {
    assert.deepEqual(meetingSignalMessages({ ...macPlan, ...held }, [], [ack], false).map((m) => m.type), ["meetingReminderDismiss"]);
  }
  // A plan switched off (reminders off, low power alarms asleep, Lullaby quiet) hands nothing yet: nothing rings then, and
  // since nothing was handed, the next enabled refresh hands it.
  assert.deepEqual(meetingSignalMessages({ ...macPlan, enabled: false }, [], [ack], false), []);
});

test("the existing path is wired: record, outbox, Realtime poke, handed once, re-sent on ready, Mac prunes", () => {
  const bridge = src("src/meetingreminders.ts");
  // One row per account and occurrence: a duplicate Dismiss rewrites nothing (idempotent), a pending local copy is retried.
  assert.match(bridge, /const id = await signalId\("meetdismiss", account, ack\.id\);/);
  assert.match(bridge, /if \(!previous \|\| previous\.pending\) await put\("meetdismiss", ack, \{ id, ws: null, expectedAccount: account \}\);/);
  // Only the account's own confirmed rows count; expired ones are pruned by the Mac.
  assert.match(bridge, /if \(d\.ws !== null \|\| d\.author !== account\) continue;/);
  assert.match(bridge, /if \(!d\.pending\) dismissals\.push\(ack\);/);
  assert.match(bridge, /if \(device === "mac"\) \{[\s\S]*void remove\(id, account\)/);
  // Each dismissal is handed to the native layer once per key, after the plan, and again after ready (restart or unlock).
  assert.match(bridge, /const key = `\$\{m\.type\}:\$\{m\.id\}:\$\{m\.start\}`;\s+if \(handed\.has\(key\)\) continue;/);
  assert.match(bridge, /function ready\(\) \{\s+handed\.clear\(\);\s+refresh\(true\);/);
  // The phone's queued dismissal is acknowledged to the phone only after the vault kept it.
  assert.match(bridge, /if \(message\.type === "meetingReminderDismissed"\) \{ void adapter\?\.dismiss\(message\)/);
  // The vault outbox survives a reload and a Realtime broadcast pokes the other devices.
  const vault = src("src/core/vault.ts");
  assert.match(vault, /\.on\("broadcast", \{ event: "inbox" \}, onRemoteChange\)/);
  assert.match(vault, /kOut\(/);
  // Both native bridges route the messages.
  assert.match(src("src/gos/bridge.ts"), /if \(meetingReminderMessage\(m\)\)/);
  assert.match(src("src/master.ts"), /if \(meetingReminderMessage\(m as unknown as Record<string, unknown>\)\) return;/);
});

test("on the web card, only the X dismisses: Join and Copy link never write a dismissal", () => {
  const card = src("src/views/WebMeetingReminder.tsx");
  assert.equal(card.match(/writeMeetingDismiss\(/g)?.length, 1);
  const dismiss = card.slice(card.indexOf("const dismiss = () =>"), card.indexOf("return createPortal("));
  assert.match(dismiss, /writeMeetingDismiss\(account, \{ id: event\.id, start: event\.start, dismissedAt \}, device\)/);
  assert.match(card, /aria-label="Dismiss meeting reminder" onClick=\{dismiss\}/);
  assert.match(card, /<a href=\{event\.link\} target="_blank" rel="noopener noreferrer" className="btn primary sm">Join<\/a>/);
  // No meeting reminder has a snooze anywhere on the page side.
  assert.doesNotMatch(src("src/core/meetingreminder.ts"), /snooze/i);
});
