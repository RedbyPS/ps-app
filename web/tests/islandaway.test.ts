// Run: node --experimental-strip-types tests/islandaway.test.ts
// V1.58 "Disappear for this meeting" (core/islandaway.ts): what the page tells the Mac about meetings. Only ids and
// times, the Meetings panel's own calendar copy, meetings taken off the panel left out, all day events never, from now to
// 12 hours ahead. The hide itself (the meeting's end, minutes, moved meetings, a restart) is ps-mac
// tests/island-away-test.swift.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { setChoice } from "../src/core/calpick.ts";
import { hideMeeting, meetKey } from "../src/core/meethide.ts";
import { RED_PROJECT_URL, setActiveProject } from "../src/core/project.ts";
import type { CalEvent, Doc } from "../src/core/model.ts";
import type { Snapshot } from "../src/core/vault.ts";
const A = await import("../src/core/islandaway.ts");

// Load the pure selector in Node without loading the browser UI or a vault.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes("/src/") && specifier.startsWith(".") && !specifier.endsWith(".ts")) {
      if (specifier === "../ui/kit") return { url: "data:text/javascript,export const daysFromToday = () => 0, todayISO = () => ''", shortCircuit: true };
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});
const { calendarMeetings } = await import("../src/core/meetingselect.ts").finally(() => hooks.deregister());

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const now = Date.parse("2026-11-13T15:00:00Z");
const at = (min: number) => new Date(now + min * 60_000).toISOString();
const ev = (id: string, s: number, e: number, x: Record<string, unknown> = {}) => ({ id, title: "Secret client call", start: at(s), end: at(e), allDay: false, attendees: [], ...x });

ok("a meeting on now goes, with its start and end, never its title", () => {
  const m = A.islandMeetings([ev("a", -10, 20, { link: "https://meet.google.com/x" })], now);
  assert.deepEqual(m, [{ id: "a", start: now - 600_000, end: now + 1_200_000, real: true }]);
  assert.ok(!JSON.stringify(m).includes("Secret"));
});
ok("over, all day, broken or more than 12 hours ahead: left out", () => {
  const m = A.islandMeetings([ev("over", -60, -1), ev("day", -60, 600, { allDay: true }), ev("far", 12 * 60 + 1, 13 * 60), { id: "bad", title: "", start: "x", end: null, allDay: false, attendees: [] } as never, ev("back", 30, 10)], now);
  assert.deepEqual(m, []);
});
ok("later today goes too, so the Mac knows when it starts without a new message; earliest first, at most 12", () => {
  const list = Array.from({ length: 20 }, (_, i) => ev(`e${i}`, 300 - i * 10, 400));
  const m = A.islandMeetings(list, now);
  assert.equal(m.length, 12);
  assert.ok(m.every((x, i) => i === 0 || m[i - 1].start <= x.start));
});
ok("a calendar block with no people and no call link is not a real meeting (the Mac prefers real ones)", () => {
  assert.equal(A.islandMeetings([ev("focus", -5, 30)], now)[0].real, false);
  assert.equal(A.islandMeetings([ev("p", -5, 30, { attendees: [{ email: "a@b.c", name: null, rsvp: "accepted", self: false, organizer: false }] })], now)[0].real, true);
});
ok("long ids are cut", () => {
  assert.equal(A.islandMeetings([ev("x".repeat(500), -5, 30)], now)[0].id.length, 200);
});
ok("the island sends the selected meetings from the usual and visible linked panels", () => {
  const hidden = ev("hidden", -5, 20);
  const regular = ev("regular", 5, 25), linked = ev("linked", 10, 30);
  const settings = { meetHidden: hideMeeting([], meetKey(hidden), hidden.end, now), calChoices: setChoice({}, "personal", "show", now) };
  const layout = { hidden: [], pos: {}, at: at(0), extra: ["meetings.link1"], cfg: { "meetings.link1": { cal: "g:linked" } } };
  const makeDoc = (id: string, kind: Doc["kind"], data: unknown): Doc => ({ id, kind, data, ws: null, author: null, updatedAt: at(0) });
  const calendar = (account: string, events: CalEvent[]) => makeDoc(account, "calendar", { account, at: at(0), from: at(-60), to: at(120), events });
  const docs = new Map([
    makeDoc("settings", "settings", settings), makeDoc("layout", "tablayout", layout),
    calendar("usual", [hidden, regular, ev("personal", 10, 60, { cal: "personal" }), ev("cancelled", 15, 60, { status: "cancelled" })]),
    calendar("feed:linked", [linked, hidden]), calendar("feed:unlinked", [ev("unlinked", 6, 60)]),
  ].map((d) => [d.id, d]));
  const snap = { status: "unlocked", role: "owner", red: true, docs } as Snapshot;
  setActiveProject({ url: RED_PROJECT_URL, red: true, custom: false, key: "", ref: null, setupCode: null, schema: "public" });
  try {
    assert.deepEqual(A.islandMeetings(calendarMeetings(snap), now).map((m) => m.id), ["regular", "linked"]);
  } finally {
    setActiveProject(null);
  }
});
ok("the page uses the shared meeting selector and sends the compact list with island state", () => {
  const s = readFileSync("src/island.ts", "utf8");
  assert.match(s, /const meetEv = calendarMeetings\(s\);\s*const meets = islandMeetings\(meetEv, now\);/);
  assert.match(s, /send\(\{ \.\.\.shown, meets[,} ]/);
});
console.log(`${n} ok`);
