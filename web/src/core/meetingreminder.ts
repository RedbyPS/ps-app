import type { CalEvent, Settings } from "./model";
import { calUse } from "./calpick.ts";
import { dndEndsAt, dndMutes } from "./dnd.ts";
import { hiddenKeys, meetKey } from "./meethide.ts";

const MINUTE = 60_000;
export const MEETING_REMINDER = { activeLeadMinutes: 2, idleMinutes: 10, idleLeadMinutes: 10, relayMs: 2 * MINUTE } as const;
export const MEETING_IDLE_CHOICES = [2, 5, 10, 15, 20, 30, 60] as const;
export const MEETING_LEAD_CHOICES = [3, 5, 10, 15, 20, 30, 60] as const;
export const MEETING_KEYWORD_LIMIT = 30;
export const MEETING_KEYWORD_LENGTH = 80;
type SharedFields = Pick<Settings, "meetingIdleMinutes" | "meetingIdleLeadMinutes" | "meetingPhoneHeadsUp" | "meetingLinkedPhoneAlarm" | "meetingReminderVolume">;
type ReminderFields = SharedFields & Pick<Settings, "meetAlerts" | "privateMode" | "dnd" | "tmSound" | "tmMuted">;

const pick = (list: readonly number[], v: unknown): v is number => typeof v === "number" && list.includes(v);
export function cleanMeetingTitleKeywords(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set(["preply"]);
  const keywords: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const keyword = raw.trim().replace(/\s+/g, " ").slice(0, MEETING_KEYWORD_LENGTH).trimEnd();
    const key = keyword.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
    if (keywords.length === MEETING_KEYWORD_LIMIT) break;
  }
  return keywords;
}

export function meetingTitleKeywordPatch(value: unknown, account: string | null) {
  if (!account || !value || typeof value !== "object") return null;
  const op = value as { account?: unknown; id?: unknown; keywords?: unknown };
  if (op.account !== account || typeof op.id !== "string" || !/^[a-f0-9-]{36}$/.test(op.id) || !Array.isArray(op.keywords)) return null;
  return { id: op.id, patch: { meetingTitleKeywords: cleanMeetingTitleKeywords(op.keywords) } };
}

export function cleanMeetingTiming(raw: Record<string, unknown>): SharedFields {
  return {
    ...(pick(MEETING_IDLE_CHOICES, raw.meetingIdleMinutes) ? { meetingIdleMinutes: raw.meetingIdleMinutes } : {}),
    ...(pick(MEETING_LEAD_CHOICES, raw.meetingIdleLeadMinutes) ? { meetingIdleLeadMinutes: raw.meetingIdleLeadMinutes } : {}),
    ...(typeof raw.meetingPhoneHeadsUp === "boolean" ? { meetingPhoneHeadsUp: raw.meetingPhoneHeadsUp } : {}),
    ...(typeof raw.meetingLinkedPhoneAlarm === "boolean" ? { meetingLinkedPhoneAlarm: raw.meetingLinkedPhoneAlarm } : {}),
    ...(typeof raw.meetingReminderVolume === "number" && Number.isFinite(raw.meetingReminderVolume)
      ? { meetingReminderVolume: Math.max(0, Math.min(100, Math.round(raw.meetingReminderVolume))) } : {}),
  };
}

export function meetingTiming(st: SharedFields) {
  return {
    idleMinutes: pick(MEETING_IDLE_CHOICES, st.meetingIdleMinutes) ? st.meetingIdleMinutes : MEETING_REMINDER.idleMinutes,
    idleLeadMinutes: pick(MEETING_LEAD_CHOICES, st.meetingIdleLeadMinutes) ? st.meetingIdleLeadMinutes : MEETING_REMINDER.idleLeadMinutes,
    activeLeadMinutes: MEETING_REMINDER.activeLeadMinutes,
    phoneHeadsUp: st.meetingPhoneHeadsUp === true,
    linkedPhoneAlarm: st.meetingLinkedPhoneAlarm !== false,
  };
}

/** Calendar fields are untrusted, including URLs from older sealed copies. */
export function meetingHttps(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || !/^https:\/\/[^/?#]/i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password && !url.host.endsWith(".") ? url.href : null;
  } catch { return null; }
}

/** Automatic navigation is limited to video providers. Explicit Join can use other safe HTTPS links. */
export function autoMeetingLink(value: unknown): string | null {
  const link = meetingHttps(value);
  if (!link) return null;
  const { hostname, pathname, port } = new URL(link);
  if (port || pathname === "/") return null;
  const zoom = (hostname === "zoom.us" || hostname.endsWith(".zoom.us")) && /^\/(?:j|my|wc\/join)\//.test(pathname);
  const meet = hostname === "meet.google.com" && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/i.test(pathname);
  const teams = (hostname === "teams.microsoft.com" || hostname === "teams.live.com") && /^\/(?:l\/meetup-join|meet)\//.test(pathname);
  const whereby = (hostname === "whereby.com" || hostname.endsWith(".whereby.com")) && /^\/[a-z0-9_-]+\/?$/i.test(pathname);
  return zoom || meet || teams || whereby ? link : null;
}

export const meetingCancelled = (e: CalEvent) => /^cancell?ed$/i.test(e.status || "");
const attendees = (e: CalEvent) => Array.isArray(e.attendees) ? e.attendees.filter(Boolean) : [];
const declined = (e: CalEvent) => attendees(e).some((a) => a.self && typeof a.rsvp === "string" && a.rsvp.toLowerCase() === "declined");

/** Keep the saved key unchanged. Normalized times are only for sorting and the reminder transport. */
export function timedMeeting(e: CalEvent) {
  if (e.allDay || meetingCancelled(e) || !e.start || !e.id) return null;
  const start = Date.parse(e.start), end = Date.parse(e.end || "");
  if (!(Number.isFinite(start) && Number.isFinite(end) && end >= start)) return null;
  return { start, end, link: meetingHttps(e.link) };
}

export type ReminderEvent = { id: string; start: number; end: number; title: string; link: string | null };

/** Opaque 64-bit occurrence ID. The vault's raw calendar ID and original date stay in the calendar record. */
export function occurrenceId(e: Pick<CalEvent, "id">, start: number): string {
  const key = `${e.id}\0${start}`;
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < key.length; i++) hash = BigInt.asUintN(64, (hash ^ BigInt(key.charCodeAt(i))) * 0x100000001b3n);
  return `mr:${hash.toString(16).padStart(16, "0")}`;
}

/** Source order is newest first. Compare equivalent date stamps across copies without changing hide keys.
 *  Master 1.88 Lullaby (D3): `skip`, the meeting keys answered "okay to miss" on the open sleep (core/lullaby.ts skipNow),
 *  drop out like hidden ones while that sleep is open. */
export function reminderEvents(events: readonly CalEvent[], st: Pick<Settings, "meetHidden" | "calChoices" | "meetingTitleKeywords">, now: number, skip?: ReadonlySet<string>): ReminderEvent[] {
  const hidden = hiddenKeys(st.meetHidden);
  const keywords = ["preply", ...cleanMeetingTitleKeywords(st.meetingTitleKeywords).map((keyword) => keyword.toLowerCase())];
  const excluded = new Set<string>();
  const byId = new Map<string, ReminderEvent>();
  for (const e of events) {
    const start = Date.parse(e.start || "");
    if (!e.id || e.allDay || !(start < now + 2 * 86_400_000)) continue;
    const id = occurrenceId(e, start);
    if (hidden.has(meetKey(e)) || skip?.has(meetKey(e))) { excluded.add(id); byId.delete(id); continue; }
    if (excluded.has(id) || calUse(st.calChoices, e.cal) !== "meeting") continue;
    const existing = byId.get(id);
    if (existing?.link) continue;
    if (meetingCancelled(e) || declined(e)) { excluded.add(id); continue; }
    const timing = timedMeeting(e);
    if (!timing || timing.end <= now) continue;
    if (existing) {
      if (timing.link) byId.set(id, { ...existing, link: timing.link });
      continue;
    }
    const title = typeof e.title === "string" ? e.title.replace(/\s+/g, " ").trim() : "";
    const searchTitle = title.toLowerCase();
    if (!timing.link && !attendees(e).some((a) => !a.self) && !keywords.some((keyword) => searchTitle.includes(keyword))) continue;
    byId.set(id, { id, ...timing, title: title.slice(0, 120) || "Meeting" });
  }
  return [...byId.values()].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)).slice(0, 40);
}

export function reminderOn(st: ReminderFields) { return st.meetAlerts?.soon !== false; }
export function reminderAudio(st: ReminderFields) { return st.meetAlerts?.sSoon !== false; }

export function reminderPlan(account: string | null, events: ReminderEvent[], st: ReminderFields, device: "mac" | "phone" | "web", now: number, autoOpen: boolean, alarmsAllowed = true) {
  const enabled = !!account && reminderOn(st) && alarmsAllowed;
  const privateMode = st.privateMode === true;
  // Master 1.88 Lullaby: meeting reminders follow the meetings deadline (back at the wake time; the skip list is already out).
  const alertMuted = dndMutes(st.dnd, "meetings", now, device, "meetings");
  const soundMuted = dndMutes(st.dnd, "sounds", now, device, "meetings");
  const sound = reminderAudio(st) && !st.tmMuted;
  const storedVolume = st.meetingReminderVolume ?? st.tmSound;
  const volume = Number.isFinite(storedVolume) ? Math.max(0, Math.min(100, storedVolume!)) / 100 : 0.4;
  return {
    type: "meetingReminderPlan" as const, version: 1 as const, account, enabled, privateMode, alertMuted, soundMuted,
    dndUntil: dndEndsAt(st.dnd, now), ...meetingTiming(st), sound, volume, autoOpen: autoOpen && !privateMode,
    events: enabled ? events.map((e) => privateMode ? { ...e, title: "Meeting" } : e) : [],
  };
}
export type MeetingReminderPlan = ReturnType<typeof reminderPlan>;
/** Master 1.88 Lullaby, Gate 2 round 2 (Astra 6): the plan the GrapheneOS phone keeps natively. During a sleep (quietUntil, the
 *  meetings deadline: the wake time) it keeps the non skipped future schedule as it will be at the wake time, so the phone
 *  can still ring a meeting at or after it with its web layer closed; the phone applies the cutoff when it delivers
 *  (ps-gos MeetingClock quietEdge). The person's own Do Not Disturb counts as it will be at the wake time. No sleep: the
 *  ordinary plan. The skip list is already out of `events` (reminderEvents). */
export function phoneSleepPlan(account: string | null, events: ReminderEvent[], st: ReminderFields, now: number, alarmsAllowed: boolean, quietUntil: number) {
  const until = quietUntil > now ? quietUntil : 0;
  return { ...reminderPlan(account, events, st, "phone", Math.max(now, until), false, alarmsAllowed), quietUntil: until };
}

export type MeetingFire = { id: string; start: number; firedAt: number; expiresAt: number };
export type MeetingDismiss = { id: string; start: number; dismissedAt: number };
const validOccurrenceId = (id: unknown): id is string => typeof id === "string" && /^mr:[a-f0-9]{16}$/.test(id);
export const meetingDismissExpires = (start: number) => start + 2 * MINUTE;

export function readMeetingDismiss(value: unknown, now: number): MeetingDismiss | null {
  if (!value || typeof value !== "object") return null;
  const { id, start, dismissedAt } = value as MeetingDismiss;
  if (!validOccurrenceId(id) || ![start, dismissedAt].every(Number.isSafeInteger)) return null;
  if (dismissedAt > now + 10_000 || dismissedAt < start - 60 * MINUTE - 10_000 || dismissedAt >= meetingDismissExpires(start) || now >= meetingDismissExpires(start)) return null;
  return { id, start, dismissedAt };
}

export function readMeetingFire(value: unknown, now: number): MeetingFire | null {
  if (!value || typeof value !== "object") return null;
  const { id, start, firedAt, expiresAt } = value as MeetingFire;
  if (!validOccurrenceId(id) || ![start, firedAt, expiresAt].every(Number.isSafeInteger)) return null;
  if (firedAt > now + 10_000 || expiresAt <= now || expiresAt <= firedAt || expiresAt !== Math.min(firedAt + MEETING_REMINDER.relayMs, start - 2 * MINUTE)) return null;
  if (start - firedAt < 2 * MINUTE || start - firedAt > 60 * MINUTE + 10_000) return null;
  return { id, start, firedAt, expiresAt };
}

/** Only a current, actual Mac idle alarm from the same account may be relayed. */
export function macMeetingFire(m: Record<string, unknown>, plan: MeetingReminderPlan, now: number): MeetingFire | null {
  if (m.version !== 1 || !plan.enabled || !plan.linkedPhoneAlarm || m.account !== plan.account || plan.privateMode || plan.alertMuted || plan.soundMuted || !plan.sound || plan.volume <= 0) return null;
  const event = plan.events.find((e) => e.id === m.id && e.start === m.start);
  if (!event || typeof m.firedAt !== "number" || m.firedAt > now + 10_000) return null;
  // Swift's wall clock is a fractional millisecond. Normalize before persisting or calculating expiry.
  const firedAt = Math.floor(m.firedAt);
  const dueAt = event.start - plan.idleLeadMinutes * MINUTE;
  if (firedAt < dueAt - 1_000 || firedAt >= dueAt + MEETING_REMINDER.relayMs) return null;
  return readMeetingFire({ id: event.id, start: event.start, firedAt, expiresAt: Math.min(firedAt + MEETING_REMINDER.relayMs, event.start - 2 * MINUTE) }, now);
}

/** An acknowledgment wins even if it lands in the same sync as the fire. */
export function meetingSignalMessages(plan: MeetingReminderPlan, fires: MeetingFire[], dismissals: MeetingDismiss[], discreet: boolean) {
  const account = plan.account;
  if (!account || !plan.enabled) return [];
  const matches = (signal: Pick<MeetingFire, "id" | "start">) => plan.events.some((e) => e.id === signal.id && e.start === signal.start);
  const dismissed = new Set(dismissals.map((d) => d.id));
  return [
    ...dismissals.filter(matches).map((d) => ({ type: "meetingReminderDismiss" as const, version: 1 as const, account, ...d })),
    ...(plan.linkedPhoneAlarm && !plan.alertMuted ? fires.filter((f) => !dismissed.has(f.id) && matches(f)) : [])
      .map((f) => ({ type: "meetingReminderFire" as const, version: 1 as const, account, ...f, discreet: discreet || plan.privateMode })),
  ];
}

export type ForegroundMeetingOccurrence = Pick<ReminderEvent, "id" | "start"> & { account: string };

export function foregroundMeetingReminder(plan: MeetingReminderPlan, fires: MeetingFire[], dismissals: MeetingDismiss[],
  handled: ReadonlySet<string>, now: number, visible: boolean, allowRelay: boolean, existing?: ForegroundMeetingOccurrence | null) {
  if (!visible || !plan.enabled || plan.alertMuted) return null;
  const dismissed = new Set(dismissals.map((d) => d.id));
  const eligible = plan.events.filter((e) => !handled.has(e.id) && !dismissed.has(e.id) && e.end > now);
  const upcoming = eligible.filter((e) => e.start > now);
  if (allowRelay && plan.linkedPhoneAlarm) {
    for (const e of upcoming) {
      const fire = fires.find((f) => f.id === e.id && f.start === e.start && f.expiresAt > now);
      if (fire) return { event: e, linked: true, until: fire.expiresAt };
    }
  }
  const event = upcoming.find((e) => e.start - plan.activeLeadMinutes * MINUTE <= now)
    ?? (existing?.account === plan.account
      ? eligible.find((e) => e.id === existing.id && e.start === existing.start && e.start <= now && now < meetingDismissExpires(e.start))
      : undefined);
  return event ? { event, linked: false, until: Math.min(event.end, meetingDismissExpires(event.start)) } : null;
}
