import type { CalEvent, CalendarSnap, Meeting, Todo } from "./model.ts";
import { plusDays } from "./repeat.ts";
import { wall, zonedToTs } from "./tz.ts";

const dayMs = 86_400_000;
const minute = 60_000;
const clock = (value?: string | null) => value ? Date.parse(value) : NaN;
const titleKey = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const address = (value: string) => /^[^\s,@<>]+@[^\s,@<>]+\.[^\s,@<>]+$/.test(value) && value.length <= 254;

const guestEmails = (row: CalEvent) => [...new Set(row.attendees.filter((guest) => !guest.self)
  .map((guest) => guest.email.toLowerCase()).filter(address))].sort();

export function callHistory(meeting: Pick<Meeting, "title" | "date" | "participants">, events: CalEvent[]) {
  const title = titleKey(meeting.title);
  const recorded = clock(meeting.date);
  if (!title || !Number.isFinite(recorded) || meeting.date.length <= 10) return [];
  const participants = meeting.participants ?? [];
  const emails = new Set(participants.filter(address).map((email) => email.toLowerCase()));
  const names = new Set(participants.filter((name) => !address(name)).map(titleKey).filter(Boolean));
  if (!emails.size && !names.size) return [];
  const named = (guest: CalEvent["attendees"][number]) => guest.name ? titleKey(guest.name) : "";
  const candidates = events.filter((row) => !row.allDay && row.status !== "cancelled" &&
    !row.attendees.some((guest) => guest.self && guest.rsvp === "declined") && Number.isFinite(clock(row.start)) &&
    Number.isFinite(clock(row.end)) && titleKey(row.title) === title);
  const nearby = candidates.filter((row) => {
    if (clock(row.start) > recorded || clock(row.end) <= recorded) return false;
    const attendees = row.attendees;
    if ([...emails].some((email) => !attendees.some((guest) => guest.email.toLowerCase() === email)) ||
        [...names].some((name) => !attendees.some((guest) => named(guest) === name))) return false;
    const external = attendees.filter((guest) => !guest.self);
    return external.length > 0 && external.every((guest) => emails.has(guest.email.toLowerCase()) || names.has(named(guest)));
  });
  // Some feeds carry copies. Only accept an unambiguous occurrence and guest list.
  if (!nearby.length) return [];
  const anchor = nearby[0];
  const guests = guestEmails(anchor);
  if (!guests.length || nearby.some((row) => clock(row.start) !== clock(anchor.start) ||
      JSON.stringify(guestEmails(row)) !== JSON.stringify(guests))) return [];
  const seen = new Set<number>();
  return candidates.sort((a, b) => clock(a.start) - clock(b.start)).filter((row) => {
    const start = clock(row.start);
    if (seen.has(start) || JSON.stringify(guestEmails(row)) !== JSON.stringify(guests)) return false;
    seen.add(start);
    return true;
  });
}

type Slot = { start: number; end: number };
export type CallPlan = { title: string; guests: string[]; alreadyBooked: CalEvent | null; usual: number | null; slots: Slot[] };

function wallDate(t: ReturnType<typeof wall>) {
  return [String(t.y).padStart(4, "0"), String(t.mo).padStart(2, "0"), String(t.d).padStart(2, "0")].join("-");
}

export function nextCallPlan(meeting: Meeting, calendar: CalendarSnap, timeZone: string, now: number): CallPlan | null {
  const history = callHistory(meeting, calendar.events);
  const firstMeeting = clock(meeting.date);
  const booked = history.find((row) => clock(row.start) > Math.max(now, firstMeeting)) ?? null;
  const past = history.filter((row) => clock(row.end) <= now);
  const last = past.at(-1);
  const previous = past.at(-2);
  const guests = [...new Set((last
    ? last.attendees.filter((guest) => !guest.self && guest.rsvp !== "declined").map((guest) => guest.email)
    : []).filter(address).map((email) => email.toLowerCase()))].slice(0, 30);
  const plan: CallPlan = { title: last?.title || meeting.title, guests, alreadyBooked: booked, usual: null, slots: [] };
  if (booked) return plan;
  if (now - clock(calendar.at) > dayMs || !Number.isFinite(clock(calendar.at))) return null;

  const lastStart = last ? clock(last.start) : firstMeeting;
  const priorStart = previous ? clock(previous.start) : NaN;
  const duration = last ? Math.round((clock(last.end) - lastStart) / minute) : 30;
  const gap = Math.round((lastStart - priorStart) / dayMs);
  const lastWall = wall(lastStart, timeZone);
  const usualDay = Number.isFinite(gap) && gap >= 1 && gap <= 35 ? plusDays(wallDate(lastWall), gap) : null;
  const [uy, um, ud] = (usualDay || "").split("-").map(Number);
  const usual = usualDay ? zonedToTs(uy, um, ud, lastWall.h, lastWall.mi, timeZone) : null;
  if (usual != null && usual > now && usual < clock(calendar.to)) plan.usual = usual;

  const tomorrow = plusDays(wallDate(wall(now, timeZone)), 1);
  const nearUsual = plan.usual && usualDay ? usualDay : tomorrow;
  const validMinutes = duration >= 5 && duration <= 240 ? duration : 30;
  const eventTime = (value: string | null, allDay: boolean) => {
    if (!allDay || !value || value.length !== 10) return clock(value);
    const [y, mo, d] = value.split("-").map(Number);
    return zonedToTs(y, mo, d, 0, 0, timeZone);
  };
  const busy = calendar.events.filter((row) => row.status !== "cancelled" && !row.attendees.some((a) => a.self && a.rsvp === "declined"))
    .map((row) => ({ start: eventTime(row.start, row.allDay), end: eventTime(row.end, row.allDay) }));
  if (busy.some((row) => Number.isFinite(row.start) && !Number.isFinite(row.end))) return plan;
  const add = (start: number) => {
    const end = start + validMinutes * minute;
    if (start <= now || !Number.isFinite(clock(calendar.from)) || start < clock(calendar.from) ||
        !Number.isFinite(clock(calendar.to)) || end > clock(calendar.to) ||
        busy.some((row) => row.start < end && row.end > start) ||
        plan.slots.some((row) => row.start === start)) return;
    plan.slots.push({ start, end });
  };
  if (plan.usual != null) add(plan.usual);
  for (let offset = 0; offset <= 2; offset++) {
    const [y, mo, d] = plusDays(nearUsual, offset).split("-").map(Number);
    for (const hour of [lastWall.h, 10, 14]) add(zonedToTs(y, mo, d, hour, hour === lastWall.h ? lastWall.mi : 0, timeZone));
  }
  return plan;
}

export function relatedTask(item: string, clientId: string | null | undefined, tasks: Todo[], after: number): Todo | undefined {
  const key = titleKey(item);
  if (!key) return;
  const wanted = new Set(key.split(" ").filter((word) => word.length > 2));
  const matches = tasks.flatMap((task) => {
    if (task.clientId && clientId && task.clientId !== clientId) return [];
    const completedAt = clock(task.doneAt);
    if ((task.done || task.clearedAt) && !(completedAt >= after)) return [];
    const k = titleKey(task.title);
    if (k === key) return [{ task, score: 1 }];
    const words = new Set(k.split(" ").filter((word) => word.length > 2));
    const overlap = [...words].filter((word) => wanted.has(word)).length;
    const score = overlap / Math.max(words.size, wanted.size);
    return overlap >= 3 && score >= 0.72 ? [{ task, score }] : [];
  });
  return matches.sort((a, b) => b.score - a.score)[0]?.task;
}

export function followupTemplate(title: string, guests: string[], slot: Slot, timeZone: string) {
  const dates = [slot.start, slot.end].map((ts) => new Date(ts).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")).join("/");
  const params = new URLSearchParams({ action: "TEMPLATE", text: title, dates, ctz: timeZone });
  const recipients = guests.filter(address);
  if (recipients.length) params.set("add", recipients.join(","));
  return "https://calendar.google.com/calendar/render?" + params.toString();
}
