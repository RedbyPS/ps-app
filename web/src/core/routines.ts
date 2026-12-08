import { effectiveWorkoutEnd, workoutSetsDone, type FitWorkout } from "./fitness.ts";
import type { CalEvent, CalendarSnap } from "./model.ts";
import { shortHash } from "./meetalerts.ts";
import { validTz, wall, zonedToTs } from "./tz.ts";

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const clean = (v: unknown, limit: number) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, limit) : "";
const timestamp = (v: unknown) => typeof v === "string" ? Date.parse(v) : NaN;
const active = (e: CalEvent) => !/^cancell?ed$/i.test(e.status || "") && !e.attendees?.some((a) => a.self && a.rsvp?.toLowerCase() === "declined");
const hm = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const date = /^\d{4}-\d\d-\d\d$/;

export type RoutineBlock = { title: string; date: string; time: string; minutes: number; repeat: "once" | "daily" | "weekly" | "weekdays"; weekdays?: number[]; tz: string };
export type RoutineBlocks = Record<string, RoutineBlock>;
export type RoutineLessons = Record<string, string>;
export type RoutineOp =
  | { type: "block"; id: string; block: RoutineBlock | null }
  | { type: "label"; key: string; label: string | null };
export type RoutineChange = { id: string; key: string; title: string; cal?: string; eventId?: string; before: number; after: number | null; at: number; kind: "moved" | "cancelled" | "removed" };
export type RoutineNotice = { id: string; title: string; detail: string };
export type RoutineOccurrence = { id: string; title: string; start: number; end: number; source: "block" | "lesson"; block?: RoutineBlock };

export function preplyTutor(title: string) {
  const name = clean(/^\s*Preply\s+lesson\s*[-\u2013\u2014:]\s*(.+?)\s*$/i.exec(title)?.[1], 100);
  return name ? { name, key: `t:${name.normalize("NFKC").toLowerCase()}` } : null;
}

export function cleanRoutineOp(v: unknown): RoutineOp | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.type === "label" && typeof o.key === "string" && o.key.startsWith("t:") && o.key.length > 2 && o.key.length <= 180) {
    if (o.label === null) return { type: "label", key: o.key, label: null };
    const label = clean(o.label, 72);
    return label ? { type: "label", key: o.key, label } : null;
  }
  if (o.type !== "block" || typeof o.id !== "string" || !/^[a-z0-9-]{8,40}$/i.test(o.id)) return null;
  if (o.block === null) return { type: "block", id: o.id, block: null };
  if (!o.block || typeof o.block !== "object") return null;
  const b = o.block as Record<string, unknown>;
  const title = clean(b.title, 72);
  if (!title || typeof b.date !== "string" || !date.test(b.date) || !Number.isFinite(timestamp(b.date)) || new Date(b.date).toISOString().slice(0, 10) !== b.date
    || typeof b.time !== "string" || !hm.test(b.time) || !Number.isInteger(b.minutes) || Number(b.minutes) < 1 || Number(b.minutes) > 1440
    || (b.repeat !== "once" && b.repeat !== "daily" && b.repeat !== "weekly" && b.repeat !== "weekdays") || typeof b.tz !== "string" || b.tz.length > 80 || !validTz(b.tz)) return null;
  const block: RoutineBlock = { title, date: b.date, time: b.time, minutes: Number(b.minutes), repeat: b.repeat, tz: b.tz };
  if (b.repeat === "weekdays") {
    if (!Array.isArray(b.weekdays) || b.weekdays.length < 1 || b.weekdays.length > 7
      || !b.weekdays.every((day) => Number.isInteger(day) && day >= 0 && day < 7)) return null;
    block.weekdays = [...new Set(b.weekdays)].sort((a, b) => a - b);
  }
  return { type: "block", id: o.id, block };
}

export function routineDay(at: number, tz: string) {
  const w = wall(at, tz);
  const year = w.y > 9999 ? `+${String(w.y).padStart(6, "0")}` : String(w.y).padStart(4, "0");
  return `${year}-${pad(w.mo)}-${pad(w.d)}`;
}
export const shiftRoutineDay = (day: string, days: number) => new Date(timestamp(day) + days * DAY).toISOString().split("T")[0];
/** Monday is 0 and Sunday is 6, independent of this device's time zone. */
export const routineWeekday = (day: string) => (new Date(day).getUTCDay() + 6) % 7;
const weekOf = (day: string) => shiftRoutineDay(day, -routineWeekday(day));
export function routineDayStart(day: string, tz: string) {
  const [y, m, d] = day.split("-").map(Number);
  return zonedToTs(y, m, d, 0, 0, tz);
}
export function blockOnDay(id: string, block: RoutineBlock, day: string): RoutineOccurrence | null {
  if (timestamp(day) < timestamp(block.date) || (block.repeat === "once" && day !== block.date)
    || (block.repeat === "weekly" && routineWeekday(day) !== routineWeekday(block.date))
    || (block.repeat === "weekdays" && !block.weekdays?.includes(routineWeekday(day)))) return null;
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = block.time.split(":").map(Number);
  const start = zonedToTs(y, m, d, hh, mm, block.tz);
  return { id, title: block.title, start, end: start + block.minutes * 60_000, source: "block", block };
}

function lessonEvents(snap: CalendarSnap) {
  return (snap.events ?? []).flatMap((event) => {
    const tutor = preplyTutor(event.title);
    const start = timestamp(event.start);
    if (event.allDay || !tutor || !Number.isFinite(start)) return [];
    return [{ event, tutor, start, live: active(event) }];
  });
}

export function routineOccurrences(blocks: RoutineBlocks, labels: RoutineLessons, snapshots: CalendarSnap[], from: number, to: number) {
  const all: RoutineOccurrence[] = [];
  for (const [id, block] of Object.entries(blocks)) {
    if (!cleanRoutineOp({ type: "block", id, block })) continue;
    const until = routineDay(to, block.tz);
    for (let day = shiftRoutineDay(routineDay(from, block.tz), -1); timestamp(day) <= timestamp(until); day = shiftRoutineDay(day, 1)) {
      const item = blockOnDay(id, block, day);
      if (item && item.start < to && item.end > from) all.push(item);
    }
  }
  const seen = new Set<string>();
  for (const snap of snapshots) for (const { event, tutor, start, live } of lessonEvents(snap)) {
    const id = `lesson:${event.id}:${start}`, end = timestamp(event.end);
    if (!live || !labels[tutor.key] || seen.has(id) || start >= to || !(end > from)) continue;
    seen.add(id);
    all.push({ id, title: labels[tutor.key], start, end, source: "lesson" });
  }
  return all.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

export function upcomingRoutines(blocks: RoutineBlocks, labels: RoutineLessons, snapshots: CalendarSnap[], now: number) {
  const horizon = now + 8 * DAY;
  const near = routineOccurrences(blocks, {}, [], now, horizon);
  const calendar = routineOccurrences({}, labels, snapshots, now, Infinity);
  const later = Object.entries(blocks).flatMap(([id, block]) => {
    if (!cleanRoutineOp({ type: "block", id, block })) return [];
    const day = block.repeat === "weekdays"
      ? shiftRoutineDay(block.date, Math.min(...block.weekdays!.map((d) => (d - routineWeekday(block.date) + 7) % 7)))
      : block.date;
    const item = blockOnDay(id, block, day);
    return item && item.start >= horizon ? [item] : [];
  });
  return [...near, ...calendar, ...later].sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

export function unnamedTutors(snapshots: CalendarSnap[], labels: RoutineLessons, now: number) {
  const found = new Map<string, { key: string; name: string; title: string }>();
  for (const snap of snapshots) for (const { event, tutor, start, live } of lessonEvents(snap)) {
    if (live && start >= now - 14 * DAY && !labels[tutor.key] && !found.has(tutor.key)) found.set(tutor.key, { ...tutor, title: event.title });
  }
  return [...found.values()];
}

const covers = (snap: CalendarSnap, start: number, end = start) => timestamp(snap.from) <= start && timestamp(snap.to) > end;

const labelKey = (label: string) => label.normalize("NFKC").trim().toLowerCase();
const inWeek = (day: string, monday: string) => day >= monday && day < shiftRoutineDay(monday, 7);

/** Repeated comparable weeks establish a usual minimum. Big swings do not establish a routine. */
function usualWeeklyCount(counts: number[]) {
  const low = Math.min(...counts), high = Math.max(...counts);
  return counts.length >= 2 && low >= 2 && high - low <= 1 ? low : 0;
}

/** Count lessons across tutors with the same assigned name, using complete and fresh source windows. */
function weeklyLessons(snapshots: CalendarSnap[], labels: RoutineLessons, tz: string, today: string, fresh: (account: string) => boolean, alreadyWarned: Set<string>) {
  const week = weekOf(today), previous = shiftRoutineDay(week, -7), older = shiftRoutineDay(week, -14), next = shiftRoutineDay(week, 7);
  const groups = new Map<string, { name: string; events: Map<string, string>; sources: Set<CalendarSnap> }>();
  for (const snap of snapshots) {
    if (snap.account === "mac") continue;
    for (const { event, tutor, start, live } of lessonEvents(snap)) {
      const name = labels[tutor.key];
      if (!name || !live) continue;
      const day = routineDay(start, tz);
      if (day < older || day >= shiftRoutineDay(next, 7)) continue;
      const key = labelKey(name);
      const group = groups.get(key) ?? { name, events: new Map(), sources: new Set() };
      // One booking mirrored to two calendars counts once. Different lesson times still count separately.
      group.events.set(`${start}|${timestamp(event.end)}`, day);
      group.sources.add(snap);
      groups.set(key, group);
    }
  }
  const notices: RoutineNotice[] = [];
  for (const [key, group] of groups) {
    if ([...group.sources].some((source) => !fresh(source.account))) continue;
    const days = [...group.events.values()];
    const covered = (monday: string) => [...group.sources].every((source) => covers(source,
      routineDayStart(monday, tz), routineDayStart(shiftRoutineDay(monday, 7), tz) - 1));
    if (!covered(previous)) continue;
    const lastWeek = days.filter((day) => inWeek(day, previous));
    const oldCount = covered(older) ? days.filter((day) => inWeek(day, older)).length : 0;
    const usual = usualWeeklyCount([lastWeek.length, oldCount]);
    // A single active week is a comparison only when several different days were booked.
    const comparison = oldCount === 0 && new Set(lastWeek).size >= 3 ? lastWeek.length : 0;
    const expected = usual || comparison;
    if (!expected) continue;
    for (const target of [week, next]) {
      if (alreadyWarned.has(`${key}|${target}`) || !covered(target)) continue;
      const ahead = target === next;
      const booked = days.filter((day) => inWeek(day, target)).length;
      // Don't flag an empty upcoming week while bookings are still open, or an empty current week early on.
      if (booked >= expected || (ahead && (booked === 0 || routineWeekday(today) < 4))
        || (!ahead && booked === 0 && routineWeekday(today) < 3)) continue;
      const period = ahead ? "next week" : "this week";
      notices.push({ id: `rt:pace:${shortHash(`${key}|${target}`)}`, title: `${group.name}: ${booked} booked ${period}`,
        detail: usual ? `You usually book ${expected} a week.` : `${expected} were booked last week.` });
    }
  }
  return notices;
}

export function loggedWorkoutDay(workout: FitWorkout, now: number) {
  const ended = timestamp(effectiveWorkoutEnd(workout));
  return ended <= now && date.test(workout.date) && Number.isFinite(timestamp(workout.date)) && workoutSetsDone(workout) > 0 ? workout.date : null;
}

/** A workout is only missed relative to the pace the logs support, after the usual days have passed. */
export function workoutRoutineNotices(workoutDays: readonly string[], today: string): RoutineNotice[] {
  const week = weekOf(today), weekday = routineWeekday(today);
  const days = [...new Set(workoutDays)].filter((day) => date.test(day) && Number.isFinite(timestamp(day)) && day <= today);
  const notices: RoutineNotice[] = [];
  for (const target of weekday <= 1 ? [shiftRoutineDay(week, -7), week] : [week]) {
    const previous = [1, 2].map((n) => days.filter((day) => inWeek(day, shiftRoutineDay(target, -7 * n))));
    const usual = usualWeeklyCount(previous.map((weekDays) => weekDays.length));
    if (!usual) continue;
    const current = target === week;
    const expected = current ? Math.min(...previous.map((weekDays) => weekDays.filter((day) => routineWeekday(day) < weekday).length)) : usual;
    const logged = days.filter((day) => inWeek(day, target)).length;
    if (expected < 2 || logged >= expected) continue;
    notices.push({ id: `rt:workout:${target}`, title: `${logged} workout ${logged === 1 ? "day" : "days"} logged ${current ? "this week" : "last week"}`,
      detail: current ? `You usually log ${expected} by this point in the week.` : `You usually log ${usual} workout days a week.` });
  }
  return notices;
}

/** Called only on a new full calendar import, where the previous authoritative copy is still available. */
export function routineChanges(prev: CalendarSnap | undefined, next: CalendarSnap): RoutineChange[] {
  const at = timestamp(next.at);
  if (!prev || next.account === "mac" || prev.account !== next.account || !(at > timestamp(prev.at))) return [];
  const was = lessonEvents(prev), now = lessonEvents(next);
  const recent = (prev.routineChanges ?? []).filter((c) => c.at > at - 2 * DAY);
  const out = recent.filter((c) =>
    !now.some((e) => e.live && e.tutor.key === c.key && e.start === c.before));
  for (const old of was) {
    if (!old.live || old.start <= at || old.start >= at + 7 * DAY || !covers(prev, old.start) || !covers(next, old.start)) continue;
    const matches = now.filter((e) => e.event.id === old.event.id && e.tutor.key === old.tutor.key);
    if (matches.some((e) => e.live && e.start === old.start)) continue;
    const moved = matches.filter((e) => e.live && e.start !== old.start && !was.some((p) => p.live && p.event.id === e.event.id && p.start === e.start));
    const kind = moved.length === 1 ? "moved" : matches.some((e) => !e.live && e.start === old.start) ? "cancelled" : "removed";
    const after = kind === "moved" ? moved[0].start : null;
    const prior = recent.find((c) => c.eventId === old.event.id && c.key === old.tutor.key && c.after === old.start);
    const priorIndex = prior ? out.indexOf(prior) : -1;
    if (priorIndex >= 0) out.splice(priorIndex, 1);
    const before = prior?.before ?? old.start;
    if (before === after) continue;
    const id = `rt:${shortHash(`${next.account}|${old.event.id}|${before}|${old.start}|${after}|${kind}`)}`;
    if (!out.some((c) => c.id === id)) {
      out.push({ id, key: old.tutor.key, title: old.event.title, cal: old.event.cal || undefined, eventId: old.event.id, before, after, at, kind });
    }
  }
  return out.slice(-40);
}

export function routineNotices(snapshots: CalendarSnap[], labels: RoutineLessons, tz: string, now: number, fresh: (account: string) => boolean, hiddenCalendar: (id: string) => boolean) {
  const seen = new Map<string, RoutineNotice>();
  const today = routineDay(now, tz);
  const tomorrow = shiftRoutineDay(today, 1);
  const actual = snapshots.flatMap(lessonEvents).filter((e) => e.live);
  const alreadyWarned = new Set<string>();
  const clock = new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" });
  for (const snap of snapshots) for (const c of snap.routineChanges ?? []) {
    const name = labels[c.key];
    if (!name || (c.cal && hiddenCalendar(c.cal)) || c.at < now - 2 * DAY || c.before < routineDayStart(today, tz)) continue;
    const title = c.kind === "moved" ? `${name} was rescheduled` : c.kind === "cancelled" ? `${name} was cancelled` : `${name} is no longer on your calendar`;
    const detail = c.after === null ? `${c.title} · Originally ${clock.format(c.before)}` : `${c.title} · ${clock.format(c.before)} to ${clock.format(c.after)}`;
    seen.set(c.id, { id: c.id, title, detail });
    const beforeWeek = weekOf(routineDay(c.before, tz));
    if (c.after === null || weekOf(routineDay(c.after, tz)) !== beforeWeek) alreadyWarned.add(`${labelKey(name)}|${beforeWeek}`);
  }
  // Check the same weekday last week as well, so a weekday-only schedule stays quiet on weekends.
  for (const snap of snapshots) {
    if (snap.account === "mac" || !fresh(snap.account)) continue;
    const byTutor = new Map<string, Set<string>>();
    for (const { tutor, start, live } of lessonEvents(snap)) {
      if (!live || !labels[tutor.key] || Math.abs(now - start) > 14 * DAY) continue;
      const days = byTutor.get(tutor.key) ?? new Set<string>();
      days.add(routineDay(start, tz)); byTutor.set(tutor.key, days);
    }
    for (const [key, days] of byTutor) {
      const runEnds = [...days].filter((d) => days.has(shiftRoutineDay(d, -1)) && days.has(shiftRoutineDay(d, -2)));
      for (const day of [today, tomorrow]) {
        if (!runEnds.some((end) => end < day && end >= shiftRoutineDay(day, -2))) continue;
        const lastWeekDay = shiftRoutineDay(day, -7);
        if (!days.has(lastWeekDay) || [...days].filter((booked) => booked >= lastWeekDay && booked < day).length < 5) continue;
        if (!covers(snap, routineDayStart(day, tz), routineDayStart(shiftRoutineDay(day, 1), tz) - 1)) continue;
        if (actual.some((e) => labels[e.tutor.key] && labelKey(labels[e.tutor.key]) === labelKey(labels[key]) && routineDay(e.start, tz) === day)) continue;
        if (snapshots.some((s) => s.routineChanges?.some((c) => c.key === key && routineDay(c.before, tz) === day && c.at >= now - 2 * DAY))) continue;
        const id = `rt:missing:${shortHash(`${labelKey(labels[key])}|${day}`)}`;
        seen.set(id, { id, title: `No ${labels[key]} scheduled ${day === today ? "today" : "tomorrow"}`, detail: "Check your calendar if you expected a lesson." });
        alreadyWarned.add(`${labelKey(labels[key])}|${weekOf(day)}`);
      }
    }
  }
  return [...seen.values(), ...weeklyLessons(snapshots, labels, tz, today, fresh, alreadyWarned)];
}
