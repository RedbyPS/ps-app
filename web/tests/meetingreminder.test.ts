import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { reminderCalendars } from "../src/core/calfeeds.ts";
import { CAL_IDLE } from "../src/core/calstatus.ts";
import { bindLocalCalendar, localCalendarReplyAccount, localReminderAccess, localStatusPatch, type LocalCalendarScope } from "../src/core/localcal.ts";
import { hideMeeting, meetKey } from "../src/core/meethide.ts";
import {
  autoMeetingLink, cleanMeetingTiming, cleanMeetingTitleKeywords, foregroundMeetingReminder, macMeetingFire, meetingHttps, meetingTitleKeywordPatch,
  meetingSignalMessages, meetingTiming, readMeetingDismiss, readMeetingFire, reminderEvents, reminderPlan,
} from "../src/core/meetingreminder.ts";
import type { CalEvent, CalendarSnap, Settings } from "../src/core/model.ts";

const now = Date.parse("2026-12-05T10:00:00Z");
const minute = 60_000;
const iso = (n: number) => new Date(now + n * minute).toISOString();
const event = (patch: Partial<CalEvent> = {}): CalEvent => ({
  id: "fictional-series", title: "Fixture meeting", start: iso(10), end: iso(40),
  allDay: false, link: "https://meet.google.com/abc-defg-hij", attendees: [], ...patch,
});
const main = reminderEvents([event()], {}, now)[0];
const plan = reminderPlan("fixture-owner", [main], {}, "mac", now, false);
const callback = { type: "meetingReminderFired", version: 1, account: plan.account, id: main.id, start: main.start, firedAt: now };
const fire = macMeetingFire(callback, plan, now)!;
const ack = { id: main.id, start: main.start, dismissedAt: now + 5_000 };

test("idle threshold, idle lead, active lead and phone heads-up are independent", () => {
  assert.deepEqual(meetingTiming({}), { idleMinutes: 10, idleLeadMinutes: 10, activeLeadMinutes: 2, phoneHeadsUp: false, linkedPhoneAlarm: true });
  const clean = cleanMeetingTiming({ meetingIdleMinutes: 15, meetingIdleLeadMinutes: 5, meetingPhoneHeadsUp: true, meetingLinkedPhoneAlarm: false, meetingReminderVolume: 200, junk: true });
  assert.deepEqual(meetingTiming(clean), { idleMinutes: 15, idleLeadMinutes: 5, activeLeadMinutes: 2, phoneHeadsUp: true, linkedPhoneAlarm: false });
  assert.equal(clean.meetingReminderVolume, 100);
  assert.deepEqual(cleanMeetingTiming({ meetingIdleMinutes: -1, meetingIdleLeadMinutes: 2 }), {});
  assert.equal(reminderPlan("fixture-owner", [main], { meetAlerts: { soon: false } as Settings["meetAlerts"] }, "mac", now, false).enabled, false);
  assert.equal(reminderPlan("fixture-owner", [main], { meetAlerts: { sSoon: false } as Settings["meetAlerts"] }, "mac", now, false).sound, false);
});

test("calendar URL validation and narrower auto-open choices", () => {
  for (const value of ["javascript:alert(1)", "http://meet.google.com/abc-defg-hij", "https:///example.test", "https://person5@meet.google.com/abc-defg-hij", "https://meet.google.com\\@example.test", "https://example.test/a\n", "https://"]) {
    assert.equal(meetingHttps(value), null, value);
  }
  assert.equal(meetingHttps("https://example.test/custom"), "https://example.test/custom");
  assert.equal(autoMeetingLink("https://example.test/custom"), null);
  assert.equal(autoMeetingLink("https://zoom.us.evil.example/j/123"), null);
  assert.equal(autoMeetingLink("https://zoom.us/oauth/authorize"), null);
  assert.equal(autoMeetingLink("https://us06web.zoom.us/j/123?pwd=opaque"), "https://us06web.zoom.us/j/123?pwd=opaque");
  assert.equal(autoMeetingLink("https://meet.google.com/abc-defg-hij"), "https://meet.google.com/abc-defg-hij");
});

test("normalizes matching source copies and keeps a recurring occurrence independent", () => {
  const first = event(), same = event({ start: first.start!.replace("Z", "+00:00"), title: "Older copy" });
  const next = event({ start: iso(1300), end: iso(1340) });
  assert.deepEqual(reminderEvents([first, same, next], {}, now).map((e) => e.title), ["Fixture meeting", "Fixture meeting"]);
  assert.equal(reminderEvents([same], {}, now)[0].id, main.id);
  assert.notEqual(reminderEvents([next], {}, now)[0].id, main.id);
  const meetHidden = hideMeeting([], meetKey(same), same.end, now);
  assert.deepEqual(reminderEvents([first, same, next], { meetHidden }, now).map((e) => e.start), [Date.parse(next.start!)]);
  assert.equal(reminderEvents([event({ status: "cancelled" }), event()], {}, now).length, 0);
  assert.equal(reminderEvents([event({ attendees: [{ self: true, email: "me@example.test", rsvp: "declined" }] })], {}, now).length, 0);
  assert.equal(reminderEvents([event({ allDay: true }), event({ end: "bad" }), event({ link: "javascript:bad" })], {}, now).length, 0);
  const calChoices = { hidden: { u: "off" as const, seen: iso(0) }, show: { u: "show" as const, seen: iso(0) } };
  assert.equal(reminderEvents([event({ cal: "hidden" }), event({ cal: "show" })], { calChoices }, now).length, 0);
});

test("Preply titles qualify for regular reminders with no link or guests", () => {
  const lesson = event({ title: "Psychology lesson on pRePlY", link: null, attendees: [] });
  const [eligible] = reminderEvents([lesson], {}, now);
  assert.equal(eligible?.title, lesson.title);
  assert.equal(eligible.link, null);

  const macPlan = reminderPlan("fixture-owner", [eligible], {}, "mac", now, false);
  const linked = macMeetingFire({ ...callback, id: eligible.id, start: eligible.start }, macPlan, now);
  assert.ok(linked);
  const phonePlan = reminderPlan("fixture-owner", [eligible], {}, "phone", now, false);
  assert.equal(meetingSignalMessages(phonePlan, [linked], [], false)[0]?.type, "meetingReminderFire");
  const webPlan = reminderPlan("fixture-owner", [eligible], {}, "web", now, false);
  assert.equal(foregroundMeetingReminder(webPlan, [], [], new Set(), now + 8 * minute, true, false)?.event.id, eligible.id);

  assert.equal(reminderEvents([{ ...lesson, title: "Solo study" }], {}, now).length, 0);
  for (const patch of [{ allDay: true }, { status: "cancelled" }, { end: "bad" },
    { attendees: [{ self: true, email: "me@example.test", rsvp: "declined" }] }]) {
    assert.equal(reminderEvents([{ ...lesson, ...patch }], {}, now).length, 0);
  }
  assert.equal(reminderEvents([lesson], { meetHidden: hideMeeting([], meetKey(lesson), lesson.end, now) }, now).length, 0);
  assert.equal(reminderEvents([{ ...lesson, cal: "personal" }], { calChoices: { personal: { u: "show", seen: iso(0) } } }, now).length, 0);
});

test("custom title phrases use case-insensitive substring matching without replacing Preply", () => {
  const st = { meetingTitleKeywords: cleanMeetingTitleKeywords(["  Team   sync ", "TEAM SYNC", "Workshop", "preply", null, " "]) };
  assert.deepEqual(st.meetingTitleKeywords, ["Team sync", "Workshop"]);
  const events = [
    event({ id: "sync", title: "Roadmap: TEAM  sync", link: null, attendees: [] }),
    event({ id: "lesson", title: "Preply lesson", link: null, attendees: [] }),
    event({ id: "solo", title: "Team planning", link: null, attendees: [] }),
  ];
  assert.deepEqual(reminderEvents(events, st, now).map((e) => e.title).sort(), ["Preply lesson", "Roadmap: TEAM sync"]);
  assert.deepEqual(reminderEvents(events, { meetingTitleKeywords: [] }, now).map((e) => e.title), ["Preply lesson"]);
  assert.deepEqual(cleanMeetingTitleKeywords("not a list"), []);
  assert.equal(cleanMeetingTitleKeywords(Array.from({ length: 32 }, (_, i) => `keyword ${i}`)).length, 30);
  assert.equal(cleanMeetingTitleKeywords(["a".repeat(81)])[0].length, 80);
});

test("a title-only meeting retains its latest title and inherits a safe link from an eligible copy", () => {
  const latest = event({ title: "Preply tomorrow", link: null, attendees: [] });
  const link = "https://preply.com/edu/psychology/classroom-v2/12345?sig=fixture";
  const copy = { ...latest, title: "Older lesson title", link, cal: "work" };
  assert.deepEqual(reminderEvents([latest, copy], {}, now).map((e) => [e.title, e.link]), [[latest.title, link]]);
  const shownOnly = { calChoices: { work: { u: "show" as const, seen: iso(0) } } };
  assert.equal(reminderEvents([latest, copy], shownOnly, now)[0].link, null);
  assert.equal(reminderEvents([latest, { ...copy, status: "cancelled" }], {}, now)[0].link, null);
  assert.equal(reminderEvents([latest, { ...copy, start: iso(11) }], {}, now).length, 2);
});

test("the overlay keyword operation is scoped to its originating owner and only carries the keyword patch", () => {
  const id = "cc5c6420-9026-4d53-a2d5-fa1d974a92fa";
  const op = { id, account: "owner-a", keywords: [" Staff sync ", "staff sync", "Preply"], tmMuted: true };
  assert.deepEqual(meetingTitleKeywordPatch(op, "owner-a"), { id, patch: { meetingTitleKeywords: ["Staff sync"] } });
  assert.equal(meetingTitleKeywordPatch(op, null), null);
  assert.equal(meetingTitleKeywordPatch(op, "owner-b"), null);
  assert.equal(meetingTitleKeywordPatch({ ...op, id: "wrong" }, "owner-a"), null);
  assert.equal(meetingTitleKeywordPatch({ ...op, keywords: "bad" }, "owner-a"), null);
  assert.deepEqual(cleanMeetingTiming({ meetingTitleKeywords: op.keywords }), {});
  const bridge = readFileSync(new URL("../src/master.ts", import.meta.url), "utf8");
  assert.match(bridge, /saveSettings\(keywords\.patch, account\)\.then\(\(\) => reply\(true\)/);
});

test("uses the latest usual and visible linked Google copies, with Mac accounts in the usual copy", () => {
  const doc = (account: string, at: string) => ({ data: { account, at, from: iso(-60), to: iso(60), events: [] } satisfies CalendarSnap });
  const mac = doc("mac", iso(2)), old = doc("mac", iso(0)), google = doc("feed:site1", iso(3)), orphan = doc("feed:site2", iso(4));
  const layout = { at: iso(0), pos: {}, hidden: ["meetings.zzzz"], extra: ["meetings.abcd", "meetings.zzzz", "meetings.macx"], cfg: {
    "meetings.abcd": { cal: "g:site1" }, "meetings.zzzz": { cal: "g:site2" }, "meetings.macx": { cal: "m:Work" },
  } };
  assert.deepEqual(reminderCalendars([old, mac, google, orphan], layout, true), [google, mac]);
  assert.deepEqual(reminderCalendars([old, mac, google, orphan], layout, false), [mac]);
  assert.deepEqual(reminderCalendars([old, mac, google, orphan], layout, true, false), [google]);
  const server = doc("google", iso(5));
  assert.deepEqual(reminderCalendars([old, mac, google, orphan, server], layout, true, false), [server, google]);
});

test("local reminders require current read access and stop on permission resets or switch-off", () => {
  assert.equal(localReminderAccess(true, CAL_IDLE.connected), false);
  const reply = { status: "ok", at: iso(0), from: iso(0), to: iso(70), events: [event()] };
  const granted = { ...CAL_IDLE, ...localStatusPatch(reply, now) };
  assert.equal(localReminderAccess(true, granted.connected), true);
  assert.equal(localReminderAccess(undefined, granted.connected), true);
  assert.equal(localReminderAccess(false, granted.connected), false);
  for (const status of ["denied", "ask", "error", "test", "red", "unknown", "ok"]) {
    const reset = { ...granted, ...localStatusPatch({ status }, now) };
    assert.equal(reset.checkedAt, null, status);
    assert.equal(localReminderAccess(true, reset.connected), false, status);
    assert.equal(localReminderAccess(undefined, reset.connected), false, status);
  }
  assert.equal(localReminderAccess(true, localStatusPatch(reply, now + minute).connected ?? null), true);
});

test("an EventKit reply from account A cannot complete a pending read for account B", () => {
  let token = 0;
  const next = () => `session-${++token}`;
  const a: LocalCalendarScope = { account: "owner-a", mode: "on", localSince: null };
  const b: LocalCalendarScope = { ...a, account: "owner-b" };
  const first = bindLocalCalendar(null, a, next)!;
  assert.equal(bindLocalCalendar(first, a, next), first);
  const second = bindLocalCalendar(first, b, next)!;
  assert.notEqual(second.session, first.session);
  assert.equal(localCalendarReplyAccount(first, b, first.session), null);
  assert.equal(localCalendarReplyAccount(second, b, first.session), null);
  assert.equal(localCalendarReplyAccount(second, b, undefined), null);
  assert.equal(localCalendarReplyAccount(second, b, second.session), "owner-b");
});

test("lock, enable change and reprovision require a fresh local Calendar session", () => {
  let token = 0;
  const next = () => `session-${++token}`;
  const quiet: LocalCalendarScope = { account: "owner-a", mode: "quiet", localSince: null };
  const first = bindLocalCalendar(null, quiet, next)!;
  assert.equal(localCalendarReplyAccount(first, null, first.session), null);
  const locked = bindLocalCalendar(first, null, next);
  const unlocked = bindLocalCalendar(locked, quiet, next)!;
  assert.equal(localCalendarReplyAccount(unlocked, quiet, first.session), null);
  const on: LocalCalendarScope = { ...quiet, mode: "on" };
  const enabled = bindLocalCalendar(unlocked, on, next)!;
  assert.equal(localCalendarReplyAccount(enabled, on, unlocked.session), null);
  const moved: LocalCalendarScope = { ...on, localSince: iso(0) };
  const reprovisioned = bindLocalCalendar(enabled, moved, next)!;
  assert.equal(localCalendarReplyAccount(reprovisioned, moved, enabled.session), null);
  assert.equal(localCalendarReplyAccount(reprovisioned, moved, reprovisioned.session), quiet.account);
});

test("plan clears locked data and handles private mode, DND, sound and local alarm gating", () => {
  const locked = reminderPlan(null, [main], {}, "mac", now, true);
  assert.equal(locked.enabled, false);
  assert.deepEqual(locked.events, []);
  const privatePlan = reminderPlan("fixture-owner", [main], { privateMode: true }, "mac", now, true);
  assert.equal(privatePlan.events[0].title, "Meeting");
  assert.equal(privatePlan.autoOpen, false);
  assert.equal(macMeetingFire(callback, privatePlan, now), null);
  const quietPlan = reminderPlan("fixture-owner", [main], { dnd: { on: true, until: iso(3), pass: ["meetings", "sounds"] } }, "phone", now, false);
  assert.equal(quietPlan.alertMuted, true);
  assert.equal(quietPlan.soundMuted, true);
  assert.equal(quietPlan.dndUntil, Date.parse(iso(3)));
  assert.deepEqual(reminderPlan("fixture-owner", [main], {}, "mac", now, false, false).events, []);
});

test("a linked fire requires a committed actual Mac alarm with matching account, event and fresh time", () => {
  assert.deepEqual(fire, { id: main.id, start: main.start, firedAt: now, expiresAt: now + 2 * minute });
  assert.deepEqual(macMeetingFire({ ...callback, firedAt: now + 0.625 }, plan, now), fire);
  assert.deepEqual(macMeetingFire(callback, plan, now + minute), fire);
  assert.ok(macMeetingFire({ ...callback, firedAt: now + 90_000 }, plan, now + 90_000));
  assert.deepEqual(readMeetingFire(fire, now + minute), fire);
  assert.equal(readMeetingFire(fire, now + 2 * minute), null);
  assert.equal(readMeetingFire({ ...fire, expiresAt: now + 10 * minute }, now), null);
  assert.equal(macMeetingFire({ ...callback, account: "wrong" }, plan, now), null);
  assert.equal(macMeetingFire({ ...callback, start: main.start + minute }, plan, now), null);
  assert.equal(macMeetingFire({ ...callback, firedAt: now - minute }, plan, now - minute), null);
  assert.equal(macMeetingFire({ ...callback, firedAt: now + 8 * minute }, plan, now + 8 * minute), null);
  assert.equal(macMeetingFire(callback, { ...plan, linkedPhoneAlarm: false }, now), null);
  assert.equal(macMeetingFire(callback, { ...plan, soundMuted: true }, now), null);
});

test("dismissal precedes and suppresses a racing fire, including on private or background phone delivery", () => {
  assert.deepEqual(readMeetingDismiss(ack, now + 5_000), ack);
  assert.equal(readMeetingDismiss(ack, main.start + 2 * minute), null);
  const other = { ...main, start: main.start + minute, id: "mr:1111111111111111" };
  const out = meetingSignalMessages({ ...plan, events: [main, other] }, [fire, { ...fire, id: other.id, start: other.start }], [ack], true);
  assert.deepEqual(out.map((m) => [m.type, m.id]), [["meetingReminderDismiss", main.id], ["meetingReminderFire", other.id]]);
  assert.equal(out[1].type === "meetingReminderFire" && out[1].discreet, true);
  assert.deepEqual(meetingSignalMessages({ ...plan, account: null }, [fire], [ack], true), []);
  assert.deepEqual(meetingSignalMessages({ ...plan, events: [] }, [fire], [ack], false), []);
  assert.equal(meetingSignalMessages({ ...plan, alertMuted: true }, [fire], [ack], false)[0].type, "meetingReminderDismiss");
});

test("foreground iOS reacts to the actual fire and falls back to a two-minute visual on schedule", () => {
  const choices = new Set<string>();
  assert.equal(foregroundMeetingReminder(plan, [], [], choices, now, true, true), null);
  assert.deepEqual(foregroundMeetingReminder(plan, [fire], [], choices, now, true, true), { event: main, linked: true, until: fire.expiresAt });
  assert.equal(foregroundMeetingReminder(plan, [fire], [], choices, now, false, true), null);
  assert.equal(foregroundMeetingReminder(plan, [fire], [ack], choices, now + 5_000, true, true), null);
  assert.equal(foregroundMeetingReminder(plan, [fire], [], choices, now + 8 * minute, true, true)?.linked, false);
});

test("fresh foreground reminders stop at start and only a shown occurrence has a dismissal grace period", () => {
  const shown = { account: plan.account!, id: main.id, start: main.start };
  const foreground = (at: number, existing?: typeof shown, dismissed: typeof ack[] = []) =>
    foregroundMeetingReminder(plan, [], dismissed, new Set(), at, true, true, existing);
  const start = main.start, graceEnd = start + 2 * minute;
  assert.equal(foreground(start - 2 * minute - 1), null);
  assert.equal(foreground(start - 2 * minute)?.event.id, main.id);
  assert.equal(foreground(start - 1)?.event.id, main.id);
  assert.equal(foreground(start), null);
  assert.equal(foreground(start + 1), null);
  assert.equal(foreground(start, shown)?.until, graceEnd);
  assert.equal(foreground(graceEnd - 1, shown)?.event.id, main.id);
  assert.equal(foreground(graceEnd, shown), null);
  assert.equal(foreground(start, { ...shown, account: "other-owner" }), null);
  assert.equal(foreground(start, shown, [ack]), null);
  assert.ok(readMeetingDismiss({ ...ack, dismissedAt: graceEnd - 1 }, graceEnd - 1));
  assert.equal(readMeetingDismiss({ ...ack, dismissedAt: graceEnd }, graceEnd), null);
});

test("native integrations publish authenticated status and plan before dependent messages", () => {
  const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  const gos = source("gos/bridge.ts");
  assert.match(gos, /startMeetingReminders\("phone", \(m\) => \{ publishStatus\(\); gosPost\(m\); \}/);
  const bridge = source("meetingreminders.ts");
  const planSent = bridge.indexOf("post(message)");
  assert.ok(planSent > 0 && planSent < bridge.indexOf("const messages = meetingSignalMessages"));
  assert.match(bridge, /if \(!account\) handed\.clear\(\)/);
  assert.match(bridge, /native = true;\s+adapter\?\.ready\(\)/);
  assert.match(bridge, /function ready\(\) \{\s+handed\.clear\(\);\s+refresh\(true\);/);
  assert.match(bridge, /Math\.floor\(m\.dismissedAt\)/);
  assert.match(bridge, /const lease = device === "mac" && native && plan\.enabled/);
  assert.match(bridge, /if \(lease\) next = Math\.min\(next, lastPosted \+ MAC_LEASE_MS\)/);
  assert.match(bridge, /await writeMeetingDismiss\(account, ack, device\)[\s\S]*post\(\{ type: "meetingReminderDismiss", version: 1, account, \.\.\.ack \}\)/);
  assert.match(source("meetwatch.ts"), /soon: prefs\.soon && !hasNativeMeetingReminders\(\)/);
});

test("the EventKit bridge rejects stale answers before resetting pending and scopes its encrypted writes", () => {
  const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  const refresh = source("calrefresh.ts");
  assert.match(refresh, /const account = localCalReplyOwner\(session\);\s*if \(!account\) return null;\s*clearLocalTimeout\(\)/);
  assert.match(refresh, /grantedSession = null;\s*calStatus\.set\(\{ connected: null, checkedAt: null, error: "Calendar did not respond\. Try Refresh or update Master\."/);
  const ps = source("master.ts");
  assert.match(ps, /type: "localCal", op: "read", ask, session/);
  assert.match(ps, /const account = localCalReplyOwner\(m\.session\);\s*if \(!account\) return;[\s\S]*saveLocalCalendar\(cal, account\)/);
  const vault = source("core/vault.ts");
  assert.match(vault, /applyCalendar\(cal, expectedAccount\)/);
  assert.match(vault, /put<CalendarSnap>\("calendar", changes\.length \? \{ \.\.\.snap, routineChanges: changes \} : snap, \{ id: ex\?\.id, ws: null, expectedAccount \}\)/);
  assert.match(vault, /await remove\(old\.id, expectedAccount\)[\s\S]*const rid = await put<CalendarSnap>/);
});
