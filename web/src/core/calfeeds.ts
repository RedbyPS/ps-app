// Each Meetings panel its own calendar (V1.55, the Edit mode overview). The developer, 12 Nov 2026: "If you have three different
// Google accounts then you can link three different meeting panels as well."
//
// - the developer (his Google calendars, through his own server): the usual panel shows his usual calendar, as before. Any other
//   Meetings panel can link one more calendar's secret iCal address. calendar-inbox keeps it in Supabase Vault under a
//   feed id (calendar_ics_feeds), reads it every minute like the usual one, and seals a copy to the developer only when an event
//   changed (Supabase egress rule: change only), as inbox source "calendar:<feed>" with account "feed:<feed>".
// - Anyone else (the public Master, the Mac's Calendar app): every event carries the account it comes from (ps-mac
//   LocalCalendar.swift "acct"), so a panel can show one account, or all of them (the usual).
// A panel's choice lives in the Edit mode layout record (core/tablayout.ts cfg.cal): "" the usual, "g:<feed>" one
// more Google calendar, "m:<account>" one account of the Mac's Calendar. Pure.
import type { CalEvent, CalendarSnap } from "./model";
import type { TabLayout } from "./tablayout";
import { LOCAL_CAL } from "./localcal.ts";

const FEED = /^[a-z0-9]{4,24}$/;
export const okFeedId = (v: unknown): v is string => typeof v === "string" && FEED.test(v);
/** A new feed id for a panel's own Google calendar. */
export function newFeedId(): string {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(b, (x) => (x % 36).toString(36)).join("");
}
/** The feed a calendar copy belongs to: "" for the usual one (any account that is not "feed:<id>"). */
export function feedOfAccount(account: unknown): string {
  const m = typeof account === "string" ? /^feed:([a-z0-9]{4,24})$/.exec(account) : null;
  return m ? m[1] : "";
}
export const isFeedSource = (src: unknown) => typeof src === "string" && /^calendar:[a-z0-9]{4,24}$/.test(src);

type Doc = { data: CalendarSnap };
const stamp = (at: unknown): number => {
  const t = typeof at === "string" ? Date.parse(at) : NaN;
  return Number.isFinite(t) ? t : -Infinity;
};
/** Fractional-second and whole-second ISO strings must compare as dates, never as strings. */
export const calendarNewerFirst = (a: Doc, b: Doc): number => {
  const x = stamp(a.data.at), y = stamp(b.data.at);
  return x === y ? 0 : x > y ? -1 : 1;
};
const newest = <D extends Doc>(list: D[]) => [...list].sort(calendarNewerFirst)[0] ?? null;
/** The usual calendar copy (never one linked to a single panel). */
export function mainCalendar<D extends Doc>(list: D[]): D | null {
  return newest(list.filter((d) => feedOfAccount(d.data.account) === ""));
}
/** The copy of the calendar linked to one panel, or null until it has arrived. */
export function feedCalendar<D extends Doc>(list: D[], feed: string): D | null {
  return okFeedId(feed) ? newest(list.filter((d) => feedOfAccount(d.data.account) === feed)) : null;
}

/** What a panel's setting (cfg.cal) names. */
export type PanelCal = { kind: "usual" } | { kind: "google"; feed: string } | { kind: "mac"; account: string };
export function panelCal(v: unknown): PanelCal {
  if (typeof v === "string" && v.startsWith("g:") && okFeedId(v.slice(2))) return { kind: "google", feed: v.slice(2) };
  if (typeof v === "string" && v.startsWith("m:") && v.length > 2 && v.length <= 82) return { kind: "mac", account: v.slice(2) };
  return { kind: "usual" };
}
/** The calendar copy a panel shows: the usual, its own Google feed, or the usual one cut to one Mac account. */
export function calendarFor<D extends Doc>(list: D[], cal: PanelCal): { doc: D | null; events: CalEvent[] } {
  if (cal.kind === "google") { const d = feedCalendar(list, cal.feed); return { doc: d, events: d?.data.events ?? [] }; }
  const d = mainCalendar(list);
  const ev = d?.data.events ?? [];
  return { doc: d, events: cal.kind === "mac" ? ev.filter((e) => e.acct === cal.account) : ev };
}

/** The usual copy plus each Google feed explicitly linked to a visible Meetings panel. */
export function reminderCalendars<D extends Doc>(list: D[], layout: TabLayout, linkedAllowed: boolean, includeLocal = true): D[] {
  const usual = mainCalendar(list);
  const selected = new Set(usual ? [usual] : []);
  if (linkedAllowed) {
    for (const id of ["meetings", ...(layout.extra ?? [])]) {
      if ((id !== "meetings" && !id.startsWith("meetings.")) || layout.hidden.includes(id)) continue;
      const source = panelCal(layout.cfg?.[id]?.cal);
      // All Mac accounts are already present in the usual snapshot.
      if (source.kind !== "google") continue;
      const doc = feedCalendar(list, source.feed);
      if (doc) selected.add(doc);
    }
  }
  return [...selected].filter((d) => includeLocal || d.data.account !== LOCAL_CAL.account).sort(calendarNewerFirst);
}
/** The accounts of the Mac's Calendar seen in the copy (for a panel's picker), in a steady order. */
export function macAccounts(snap: CalendarSnap | null | undefined): string[] {
  const out = new Set<string>();
  for (const e of snap?.events ?? []) if (typeof e.acct === "string" && e.acct) out.add(e.acct);
  return [...out].sort((a, b) => a.localeCompare(b));
}
