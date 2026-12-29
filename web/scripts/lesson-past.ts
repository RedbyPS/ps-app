// Lesson streaks, the past once (core/lessons.ts pastOf): turns the events of a longer calendar read into the small package the app takes in
// ({op:"lessonDays"}: per subject the days in a row that reach today, no tutor, no title, no hour) and prints it. It sends nothing.
// Usage: node --experimental-strip-types scripts/lesson-past.ts <events.json> <time zone, for example Europe/London>
// events.json: a list of events as Google Calendar gives them, or as the app keeps them. Delete the file afterwards.
import { readFileSync } from "node:fs";
import type { CalEvent } from "../src/core/model.ts";
import { pastOf } from "../src/core/lessons.ts";
import { validTz } from "../src/core/tz.ts";

type G = { id?: string; summary?: string; status?: string; location?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; attendees?: { self?: boolean; responseStatus?: string }[] };
/** One event of Google's Calendar in the app's shape; only what the count needs. */
export function fromGoogle(e: G | CalEvent): CalEvent {
  if (typeof (e as CalEvent).start === "string" || !(e as G).start) return e as CalEvent;
  const g = e as G;
  return { id: g.id ?? "", title: g.summary ?? "", start: g.start?.dateTime ?? g.start?.date ?? null, end: g.end?.dateTime ?? g.end?.date ?? null, allDay: !g.start?.dateTime, link: null, place: g.location ?? null, status: g.status ?? null,
    attendees: (g.attendees ?? []).map((a) => ({ email: "", name: null, rsvp: a.responseStatus ?? null, self: !!a.self, organizer: false })) };
}
if (process.argv[1]?.endsWith("lesson-past.ts")) {
  const [file, tz] = process.argv.slice(2);
  if (!file || !tz || !validTz(tz)) { console.error("usage: lesson-past.ts <events.json> <time zone>"); process.exit(2); }
  const raw = JSON.parse(readFileSync(file, "utf8")) as unknown, list = (Array.isArray(raw) ? raw : (raw as { events?: unknown[]; items?: unknown[] }).events ?? (raw as { items?: unknown[] }).items ?? []) as G[];
  console.log(JSON.stringify([pastOf(list.map(fromGoogle), { now: Date.now(), tz })]));
}
