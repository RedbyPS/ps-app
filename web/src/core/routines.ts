import { effectiveWorkoutEnd, workoutSetsDone, type FitWorkout } from "./fitness.ts";
import type { CalEvent, CalendarSnap } from "./model.ts";
import { productivityOn, type ProductivityChoices } from "./productivity.ts";
import { shortHash } from "./meetalerts.ts";
import { routineWidgetPatch, type RoutineWidgetAppearance } from "./routineappearance.ts";
import { validTz, wall, zonedToTs } from "./tz.ts";

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const clean = (v: unknown, limit: number) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, limit) : "";
const timestamp = (v: unknown) => typeof v === "string" ? Date.parse(v) : NaN;
const active = (e: CalEvent) => !/^cancell?ed$/i.test(e.status || "") && !e.attendees?.some((a) => a.self && a.rsvp?.toLowerCase() === "declined");
const hm = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const date = /^\d{4}-\d\d-\d\d$/;

export type GoogleMapCopy = { title: string; start: number; end: number; eventId?: string; existingIds?: string[] };
export type RoutineBlock = {
  title: string; date: string; time: string; minutes: number; tz: string;
  repeat: "once" | "daily" | "weekly" | "weekdays"; weekdays?: number[];
  kind?: "task" | "event"; taskId?: string; google?: GoogleMapCopy;
};
export type RoutineBlocks = Record<string, RoutineBlock>;
type RoutineSettings = { productivity?: ProductivityChoices; routineBlocks?: RoutineBlocks; mapTimeBlocks?: RoutineBlocks };

export function visibleRoutineBlocks(settings: RoutineSettings): RoutineBlocks {
  const blocks = settings.routineBlocks ?? {};
  return productivityOn(settings, "map-blocks")
    ? { ...blocks, ...settings.mapTimeBlocks }
    : Object.fromEntries(Object.entries(blocks).filter(([, block]) => block && !block.kind));
}

export function routineEditAllowed(settings: RoutineSettings, op: RoutineOp): boolean {
  if (productivityOn(settings, "map-blocks")) return true;
  if (op.type === "google-copy") return false;
  return op.type !== "block" || (!op.block?.kind && !settings.routineBlocks?.[op.id]?.kind
    && !Object.hasOwn(settings.mapTimeBlocks ?? {}, op.id));
}

/** Keep the new kinds out of the field edited by older clients. */
export function routineBlockPatch(settings: RoutineSettings, op: Extract<RoutineOp, { type: "block" | "google-copy" }>): Partial<RoutineSettings> | null {
  const id = op.id;
  const old = settings.routineBlocks?.[id];
  const map = settings.mapTimeBlocks?.[id];
  if (op.type === "google-copy" || op.block?.kind || map || old?.kind) {
    const current = map ?? old;
    if (op.type === "google-copy" && (current?.kind !== "event" || (current.google?.eventId && !op.copy.eventId))) return null;
    const next = op.type === "google-copy" ? { ...current!, google: op.copy }
      : op.block?.kind === "event" && current?.google ? { ...op.block, google: current.google } : op.block;
    const mapTimeBlocks = { ...settings.mapTimeBlocks };
    if (next) mapTimeBlocks[id] = next; else delete mapTimeBlocks[id];
    if (!old?.kind) return { mapTimeBlocks };
    const routineBlocks = { ...settings.routineBlocks };
    delete routineBlocks[id];
    return { mapTimeBlocks, routineBlocks };
  }
  const routineBlocks = { ...settings.routineBlocks };
  if (op.block) routineBlocks[id] = op.block; else delete routineBlocks[id];
  return { routineBlocks };
}
export type RoutineLessons = Record<string, string>;
export type RoutineOp =
  | { type: "block"; id: string; block: RoutineBlock | null }
  | { type: "google-copy"; id: string; copy: GoogleMapCopy }
  | { type: "label"; key: string; label: string | null }
  | { type: "appearance"; patch: Partial<RoutineWidgetAppearance> };
export type RoutineChange = { id: string; key: string; title: string; cal?: string; eventId?: string; before: number; after: number | null; at: number; kind: "moved" | "cancelled" | "removed" };
export type RoutineNotice = { id: string; title: string; detail: string };
export type RoutineOccurrence = { id: string; title: string; start: number; end: number; source: "block" | "lesson" | "calendar"; block?: RoutineBlock };

export function preplyTutor(title: string) {
  const name = clean(/^\s*Preply\s+lesson\s*[-\u2013\u2014:]\s*(.+?)\s*$/i.exec(title)?.[1], 100);
  return name ? { name, key: `t:${name.normalize("NFKC").toLowerCase()}` } : null;
}

function cleanGoogleCopy(value: unknown): GoogleMapCopy | null {
  if (!value || typeof value !== "object") return null;
  const { title, start, end, eventId, existingIds } = value as Partial<GoogleMapCopy>;
  const name = clean(title, 72);
  if (!name || typeof start !== "number" || typeof end !== "number" || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
    || end <= start || end - start > DAY || (eventId !== undefined && (typeof eventId !== "string" || !eventId.length || eventId.length > 1024))) return null;
  if (existingIds !== undefined && (!Array.isArray(existingIds) || existingIds.length > 256
    || existingIds.some((id) => typeof id !== "string" || id.length > 1024))) return null;
  return { title: name, start, end, ...(eventId ? { eventId } : {}), ...(existingIds?.length ? { existingIds: [...new Set(existingIds)] } : {}) };
}

export function cleanRoutineOp(v: unknown): RoutineOp | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.type === "appearance") {
    const patch = routineWidgetPatch(o.patch);
    return Object.keys(patch).length ? { type: "appearance", patch } : null;
  }
  if (o.type === "label" && typeof o.key === "string" && o.key.startsWith("t:") && o.key.length > 2 && o.key.length <= 180) {
    if (o.label === null) return { type: "label", key: o.key, label: null };
    const label = clean(o.label, 72);
    return label ? { type: "label", key: o.key, label } : null;
  }
  if (typeof o.id !== "string" || !/^[a-z0-9-]{8,40}$/i.test(o.id)) return null;
  if (o.type === "google-copy") {
    const copy = cleanGoogleCopy(o.copy);
    return copy ? { type: "google-copy", id: o.id, copy } : null;
  }
  if (o.type !== "block") return null;
  if (o.block === null) return { type: "block", id: o.id, block: null };
  if (!o.block || typeof o.block !== "object") return null;
  const b = o.block as Record<string, unknown>;
  const title = clean(b.title, 72);
  if (!title || typeof b.date !== "string" || !date.test(b.date) || !Number.isFinite(timestamp(b.date)) || new Date(b.date).toISOString().slice(0, 10) !== b.date
    || typeof b.time !== "string" || !hm.test(b.time) || !Number.isInteger(b.minutes) || Number(b.minutes) < 1 || Number(b.minutes) > 1440
    || (b.repeat !== "once" && b.repeat !== "daily" && b.repeat !== "weekly" && b.repeat !== "weekdays") || typeof b.tz !== "string" || b.tz.length > 80 || !validTz(b.tz)) return null;
  const block: RoutineBlock = { title, date: b.date, time: b.time, minutes: Number(b.minutes), repeat: b.repeat, tz: b.tz };
  if (b.kind !== undefined) {
    if ((b.kind !== "event" && b.kind !== "task") || b.repeat !== "once") return null;
    block.kind = b.kind;
    if (b.kind === "task") {
      if (typeof b.taskId !== "string" || !b.taskId.trim() || b.taskId.length > 128) return null;
      block.taskId = b.taskId;
    }
    if (b.kind === "event" && b.google !== undefined) {
      const copy = cleanGoogleCopy(b.google);
      if (!copy) return null;
      block.google = copy;
    }
  }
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
    if (!block || !cleanRoutineOp({ type: "block", id, block })) continue;
    if (block.repeat === "once") {
      const item = blockOnDay(id, block, block.date);
      if (item && item.start < to && item.end > from) all.push(item);
      continue;
    }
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

/** A form does not return an ID. Never mistake an event that was already present before it opened for its result. */
export function mapFormCopy(copy: GoogleMapCopy, snapshots: CalendarSnap[]): GoogleMapCopy {
  const existingIds = snapshots.flatMap((s) => (s.events ?? []).filter((e) => active(e) && e.title === copy.title
    && timestamp(e.start) === copy.start && timestamp(e.end) === copy.end).map((e) => e.id));
  return { ...copy, existingIds: [...new Set(existingIds)] };
}

/** Use Google's stable event ID when supplied. Its confirmation form returns no ID,
 * so match one imported occurrence to each offered copy by the exact exported details. */
export function mapCalendarEvents(blocks: RoutineBlocks, snapshots: CalendarSnap[]) {
  const ids = new Map<string, { start: number; end: number }>(), forms = new Map<string, GoogleMapCopy[]>();
  const signature = (title: string, start: number, end: number) => JSON.stringify([title, start, end]);
  for (const [id, b] of Object.entries(blocks)) {
    const c = b?.kind === "event" && b.google;
    if (!c || !cleanRoutineOp({ type: "block", id, block: b })) continue;
    const local = blockOnDay(id, b, b.date);
    if (!local) continue;
    if (c.eventId) ids.set(c.eventId, local);
    else if (local.start === c.start && local.end === c.end) {
      const key = signature(c.title, c.start, c.end);
      forms.set(key, [...(forms.get(key) ?? []), c]);
    }
  }
  const seen = new Set<string>(), events: CalEvent[] = [];
  for (const snap of snapshots) for (const e of snap.events ?? []) {
    if (!active(e) || !Number.isFinite(timestamp(e.start))) continue;
    const copy = ids.get(e.id) ?? ids.get(e.id.replace(/@google\.com$/, ""));
    if (copy && copy.start === timestamp(e.start) && copy.end === timestamp(e.end)) continue;
    const key = JSON.stringify([e.id, timestamp(e.start)]);
    if (seen.has(key)) continue;
    seen.add(key);
    const fields = signature(e.title, timestamp(e.start), timestamp(e.end));
    const candidates = forms.get(fields);
    const index = candidates?.findIndex((c) => !c.existingIds?.includes(e.id)) ?? -1;
    if (candidates && index !== -1) candidates.splice(index, 1);
    else events.push(e);
  }
  return events;
}

/** The Map also shows busy time from the visible calendars. Countdown rules stay independent. */
export function mapOccurrences(blocks: RoutineBlocks, labels: RoutineLessons, snapshots: CalendarSnap[], from: number, to: number, tz: string) {
  const result = routineOccurrences(blocks, {}, [], from, to);
  for (const e of mapCalendarEvents(blocks, snapshots)) {
    const boundary = (v: string | null) => e.allDay && v && date.test(v) ? routineDayStart(v, tz) : timestamp(v);
    const start = boundary(e.start), end = boundary(e.end);
    if (!(start < to && end > from && end > start)) continue;
    const tutor = !e.allDay && preplyTutor(e.title);
    const lesson = tutor && labels[tutor.key];
    result.push({ id: e.id, title: lesson || e.title, start, end, source: lesson ? "lesson" : "calendar" });
  }
  return result.sort((a, b) => a.start - b.start || b.end - a.end || a.title.localeCompare(b.title));
}

/** Half-open intervals let a block begin exactly when the preceding event finishes. */
export function mapAvailability(start: number, end: number, busy: RoutineOccurrence[], until: number, tz?: string) {
  const overlaps = busy.filter((b) => b.start < end && b.end > start);
  let slot = start;
  for (const b of [...busy].sort((a, b) => a.start - b.start)) {
    if (b.start >= slot + (end - start)) break;
    if (b.end <= slot) continue;
    slot = Math.ceil(b.end / 60_000) * 60_000;
    if (tz) {
      // The editor stores a wall time. Skip a repeated hour that would resolve to another occurrence.
      const w = wall(slot, tz);
      const roundTrip = zonedToTs(w.y, w.mo, w.d, w.h, w.mi, tz);
      slot += Math.abs(slot - roundTrip);
    }
  }
  return { overlaps, slot: slot + (end - start) <= until ? slot : null };
}

/** Assign concurrent events separate columns within each connected group of overlaps. */
export function mapColumns<T extends { start: number; end: number }>(items: T[]) {
  const positioned: (T & { column: number; columns: number })[] = [];
  let groupStart = 0, groupEnd = -Infinity;
  const ends: number[] = [];
  function finishGroup() {
    for (let i = groupStart; i < positioned.length; i++) positioned[i].columns = ends.length;
    groupStart = positioned.length;
    ends.length = 0;
  }
  for (const item of [...items].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (item.start >= groupEnd) finishGroup();
    let column = ends.findIndex((end) => end <= item.start);
    if (column < 0) column = ends.length;
    ends[column] = item.end;
    groupEnd = Math.max(groupEnd, item.end);
    positioned.push({ ...item, column, columns: 1 });
  }
  finishGroup();
  return positioned;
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
