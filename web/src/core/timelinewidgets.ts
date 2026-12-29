// Master 1.90 Timeline widgets and Dynamic Island reminders (task_3eef71ca57a6; the cross branch contract is
// ps-handover-notes/v190/timeline-widgets/interface.md). Pure rules only: no React, no DOM, no clock of its own, so the Mac's
// Tab list, the main window and the unit tests (tests/timelinewidgets.test.ts) all use the very same code.
//
// - A widget is a countdown card on the Tab map. It points at a timeline by id only (a custom TimelineItem.id or a built in
//   id), so editing the timeline's title, date or repeat changes the card at once and nothing of the timeline is copied.
// - Where: one page of the Tab map and a spot on it (0..1 fractions of the usable map, like core/tablayout.ts toPos), kept fully
//   on screen. At most one widget per timeline: dragging a placed timeline again moves its widget.
// - Reminders: Off (until the person saves something else), Daily or Weekly at a local time; units: one on top, any others
//   below it, each the TOTAL left in it (core/timelines.ts remainOf, remainWords).
// - The main window works out the due and the next reminder (src/tlwatch.ts) and sends them to the Mac ({type:"tlw:next"});
//   the Mac times it, gates it, shows it out of the island and says "shown"; only then is the occurrence marked seen
//   (settings.timelineWidgetSeen, synced, so another Mac does not show it again; two Macs awake at once may both show it).
// - Never a second reminder for the same widget on the same day (Daily) or in the same week (Weekly), even after the time was
//   changed (the manager's rule, 13 Dec 2026).
import type { Settings } from "./model";
import { MAIN } from "./lists.ts";
import { same } from "./keepedits.ts";
import { TW_UNITS, isoOf, kindInfo, okTime, phaseOf, progressOf, remainWords, type Line, type TwShow, type TwUnit } from "./timelines.ts";

export type { TwUnit } from "./timelines.ts";
export type TwEvery = "off" | "daily" | "weekly";
export type TimelineWidget = {
  /** The timeline: a TimelineItem.id or a built in id ("year", "month", "birthday", "h-halloween", "h-thanksgiving"). */
  tl: string;
  /** The Tab map page: "main" or a core/lists.ts page id. */
  page: string;
  /** 0..1 across and down the usable map (fromFrac). */
  x: number; y: number;
  every: TwEvery;
  /** "HH:MM" local, 24 hour. */
  time: string;
  /** Weekly only: 1 Monday ... 7 Sunday. */
  day?: number;
  main: TwUnit;
  more?: TwUnit[];
  /** The first placement pop-up was answered (Save, Not now, Esc): a move never asks again. */
  asked?: true;
  /** Keep on desktop (the Mac only). */
  desk?: true;
  /** When every, time or day last changed: no reminder slot before it ever shows. */
  remSince: string;
  /** The last change (merging). */
  changed: string;
  [k: string]: unknown;
};
export type Widgets = Record<string, TimelineWidget>;
export type Seen = Record<string, string>;

export const MAX_WIDGETS = 30;
export const DEFAULT_TIME = "09:00";
export const WID = /^tw[a-z0-9]{10}$/;
const PAGE = /^(main|[a-z0-9]{4,24})$/;
const KEY = /^(tw[a-z0-9]{10})@(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;
const ISO_TIME = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v));
const EVERY = new Set<string>(["off", "daily", "weekly"]);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const frac = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000 : null);

export function newWidgetId(rnd: () => number = Math.random): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "tw";
  for (let i = 0; i < 10; i++) s += a[Math.floor(rnd() * a.length) % a.length];
  return s;
}
/** The units, checked: main known (else days); more known, once each, in order, never main. */
export function cleanShow(main: unknown, more: unknown): { main: TwUnit; more: TwUnit[] } {
  const m = TW_UNITS.includes(main as TwUnit) ? (main as TwUnit) : "days";
  const list = Array.isArray(more) ? more : [];
  return { main: m, more: TW_UNITS.filter((u) => u !== m && list.includes(u)) };
}
const isoDay = (t: number) => ((new Date(t).getDay() + 6) % 7) + 1;   // 1 Monday ... 7 Sunday

/** One widget from storage or another build, checked; fields this build does not know are carried as they are. */
export function cleanWidget(raw: unknown): TimelineWidget | null {
  if (!isObj(raw)) return null;
  const tl = raw.tl, page = raw.page, x = frac(raw.x), y = frac(raw.y);
  if (typeof tl !== "string" || !tl || tl.length > 80 || typeof page !== "string" || !PAGE.test(page) || x === null || y === null) return null;
  const every = typeof raw.every === "string" && EVERY.has(raw.every) ? (raw.every as TwEvery) : "off";
  const time = okTime(raw.time) ? raw.time : DEFAULT_TIME;
  const remSince = ISO_TIME(raw.remSince) ? raw.remSince : ISO_TIME(raw.changed) ? (raw.changed as string) : new Date(0).toISOString();
  const changed = ISO_TIME(raw.changed) ? raw.changed : remSince;
  const show = cleanShow(raw.main, raw.more);
  const known = new Set(["tl", "page", "x", "y", "every", "time", "day", "main", "more", "asked", "desk", "remSince", "changed"]);
  const w: TimelineWidget = { tl, page, x, y, every, time, main: show.main, remSince, changed };
  if (show.more.length) w.more = show.more;
  if (every === "weekly") w.day = Number.isInteger(raw.day) && (raw.day as number) >= 1 && (raw.day as number) <= 7 ? (raw.day as number) : isoDay(Date.parse(remSince));
  if (raw.asked === true) w.asked = true;
  if (raw.desk === true) w.desk = true;
  for (const [k, v] of Object.entries(raw)) if (!known.has(k)) w[k] = v;   // a newer build's field (core/keepunknown.ts rule)
  return w;
}
/** The whole map, checked. Bad entries are left out of what is used; one per timeline (the newest); at most `cap`.
 *  Gate 2 review finding 4: the cap of 30 is for what is drawn and reminded only. A write starts from storedWidgets (no cap),
 *  so a 31st widget two Macs placed at once is never dropped by an unrelated edit, only by its own explicit removal. */
export function cleanWidgets(raw: unknown, cap: number = MAX_WIDGETS, oneEach = true): Widgets {
  const out: Widgets = {};
  if (!isObj(raw)) return out;
  const byTl = new Map<string, string>();
  for (const [id, v] of Object.entries(raw)) {
    if (!WID.test(id)) continue;
    const w = cleanWidget(v);
    if (!w) continue;
    const was = oneEach ? byTl.get(w.tl) : undefined;
    if (was) { if (out[was].changed >= w.changed) continue; delete out[was]; }
    if (Object.keys(out).length >= cap) break;
    out[id] = w; byTl.set(w.tl, id);
  }
  return out;
}
/** Every readable stored widget (no cap, and not one per timeline): what a write starts from and keeps (finding 4). Gate 2
 *  round 2 finding 4: two Macs placing the same timeline make two widgets; the merge keeps both, and a write used to keep
 *  only the newer, so the other's reminder and seen mark were gone. One per timeline is now for display (cleanWidgets) only. */
export const storedWidgets = (raw: unknown): Widgets => cleanWidgets(raw, Infinity, false);

// Gate 2 review finding 3: two Macs changing one widget at once. The settings merger took the whole widget from one side,
// so a move on one Mac undid a reminder saved on the other (and a pending move brought back a widget the other Mac took off).
// Now each part of a widget merges on its own from the copy both started from: where it sits (page, x, y), its reminder
// (every, time, day, remSince), its units (main, more), its timeline, asked, desk, and each field a newer build added. A part
// only one side changed comes from that side; a part both changed comes from the side whose `changed` is later (this device's
// on a tie), so both upload orders give the same widget. Deliberate rule for a removal: taking a card off the screen on one
// Mac wins over a concurrent move, reminder or desk change of that card on the other (it is explicit and has its own Undo,
// which adds it back as a new change). A widget added on either side is kept.
const PARTS: readonly (readonly string[])[] = [["page", "x", "y"], ["every", "time", "day", "remSince"], ["main", "more"], ["tl"], ["asked"], ["desk"]];
// Gate 2 round 2 finding 3: a part both changed was given to the later `changed`, the time of a widget's LAST edit of any part:
// a reminder set at 09:00 on A, a newer one on B, then a move on A, and A's older reminder won. Now each part is judged by its
// own edit time: the reminder by remSince (its own change time), every other part by `partAt` (written by applyWidgetOp for
// each part an op changed), and `changed` only for a copy written before partAt existed.
const PART_NAMES = ["place", "rem", "show", "tl", "asked", "desk"] as const;
const PART_AT = "partAt";
/** The time a side last edited this part (ISO), or "" when unknown. */
function partTime(w: Record<string, unknown>, part: readonly string[], cleaned: Record<string, unknown>): string {
  const i = PARTS.indexOf(part);
  if (i === 1) return typeof cleaned.remSince === "string" ? cleaned.remSince : "";
  const pa = isObj(w[PART_AT]) ? (w[PART_AT] as Record<string, unknown>) : {};
  const own = i >= 0 ? pa[PART_NAMES[i]] : undefined;
  return typeof own === "string" ? own : typeof w.changed === "string" ? w.changed : "";
}
/** After an op: each part it changed gets the op's time in partAt (the reminder keeps using remSince). */
function stampParts(prev: TimelineWidget | undefined, next: TimelineWidget, at: string): TimelineWidget {
  if (!prev) return next;
  const pa: Record<string, unknown> = isObj(prev[PART_AT]) ? { ...(prev[PART_AT] as Record<string, unknown>) } : {};
  let any = false;
  PARTS.forEach((part, i) => { if (i !== 1 && part.some((k) => !same(prev[k], next[k]))) { pa[PART_NAMES[i]] = at; any = true; } });
  return any ? { ...next, [PART_AT]: pa } : next;
}
function mergeWidget(b: Record<string, unknown>, l: Record<string, unknown>, r: Record<string, unknown>): Record<string, unknown> {
  // Compared as read (cleanWidget): a write stores the cleaned widget, so a tidied field (a day kept while Off) is no change.
  const cb = cleanWidget(b) ?? b, cl = cleanWidget(l) ?? l, cr = cleanWidget(r) ?? r;
  const extra = [...new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])].filter((k) => k !== "changed" && k !== PART_AT && !PARTS.some((p) => p.includes(k)));
  const out: Record<string, unknown> = {};
  const pa: Record<string, unknown> = {};
  // Gate 2 round 3 finding 1: an explicit edit that put a part back to the value both started from (desk on, then off) is
  // still an edit: its partAt moved past the base's, so it is judged by time against the other side's edit.
  const paOf = (w: Record<string, unknown>) => (isObj(w[PART_AT]) ? (w[PART_AT] as Record<string, unknown>) : {});
  const advanced = (w: Record<string, unknown>, i: number) => {
    if (i < 0 || i === 1) return false;   // the reminder's own time is remSince, part of its compared fields
    const t = paOf(w)[PART_NAMES[i]], bt = paOf(b)[PART_NAMES[i]];
    return typeof t === "string" && (typeof bt !== "string" || t > bt);
  };
  for (const part of [...PARTS, ...extra.map((k) => [k])]) {
    const pi = PARTS.indexOf(part);
    const mine = part.some((k) => !same(cl[k], cb[k])) || advanced(l, pi), theirs = part.some((k) => !same(cr[k], cb[k])) || advanced(r, pi);
    const from = mine && theirs ? (partTime(r, part, cr) > partTime(l, part, cl) ? r : l) : theirs ? r : l;
    for (const k of part) if (from[k] !== undefined) out[k] = from[k];
    const i = PARTS.indexOf(part), fromPa = isObj(from[PART_AT]) ? (from[PART_AT] as Record<string, unknown>) : {};
    if (i >= 0 && i !== 1 && fromPa[PART_NAMES[i]] !== undefined) pa[PART_NAMES[i]] = fromPa[PART_NAMES[i]];
  }
  if (Object.keys(pa).length) out[PART_AT] = pa;
  const ch = [l.changed, r.changed].filter((v): v is string => typeof v === "string").sort().pop();
  if (ch !== undefined) out.changed = ch;
  return out;
}
/** settings.timelineWidgets from two devices: `base` the map both started from (the vault's decrypted copy), `local` this
 *  device's unsent map, `remote` the server's newer one. Raw entries (a newer build's too) are merged, never cleaned here. */
export function mergeWidgets(base: unknown, local: unknown, remote: unknown): Record<string, unknown> {
  const B = isObj(base) ? base : {}, L = isObj(local) ? local : {}, R = isObj(remote) ? remote : {};
  const out: Record<string, unknown> = {};
  for (const id of new Set([...Object.keys(R), ...Object.keys(L)])) {
    const b = B[id], l = L[id], r = R[id];
    if (l === undefined || r === undefined) { if (b === undefined) out[id] = l ?? r; continue; }   // added on one side: kept; there before and taken off on one side: off
    if (isObj(l) && isObj(r)) out[id] = mergeWidget(isObj(b) ? b : {}, l, r);
    else out[id] = same(l, b) ? r : l;
  }
  return out;
}
export function cleanSeen(raw: unknown): Seen {
  const out: Seen = {};
  if (!isObj(raw)) return out;
  for (const [id, v] of Object.entries(raw)) { const m = typeof v === "string" ? KEY.exec(v) : null; if (WID.test(id) && m && m[1] === id) out[id] = v as string; }
  return out;
}
/** Two copies of the seen marks (two devices): per widget, the later occurrence wins (keys sort by time). */
export function mergeSeen(a: unknown, b: unknown): Seen {
  const x = cleanSeen(a), y = cleanSeen(b), out: Seen = { ...x };
  for (const [id, k] of Object.entries(y)) if (!out[id] || k > out[id]) out[id] = k;
  return out;
}
/** The widget a timeline shows as: with two (placed on two Macs at once, kept in storage) the newest, as cleanWidgets draws it. */
export const widgetOf = (ws: Widgets, tl: string): [string, TimelineWidget] | null =>
  Object.entries(ws).reduce<[string, TimelineWidget] | null>((best, e) => (e[1].tl === tl && (!best || e[1].changed > best[1].changed) ? e : best), null);

// ---------- changes (the Tab list sends one op; the main window applies it to the current record) ----------
export type WidgetOp =
  | { op: "place"; id: string; tl: string; page: string; x: number; y: number }   // a new widget, or the timeline's widget moved
  | { op: "move"; id: string; page: string; x: number; y: number }
  | { op: "remove"; id: string }
  | { op: "restore"; id: string; w: TimelineWidget }                              // Undo
  | { op: "reminders"; id: string; every: TwEvery; time: string; day?: number; main: TwUnit; more: TwUnit[] }
  | { op: "asked"; id: string }                                                   // Not now, Esc, a click away
  | { op: "desk"; id: string; on: boolean }
  | { op: "retarget"; from: string; to: string };                                 // a built in edited: its copy takes over the widget

export function cleanWidgetOp(raw: unknown): WidgetOp | null {
  if (!isObj(raw) || typeof raw.op !== "string") return null;
  const id = typeof raw.id === "string" && WID.test(raw.id) ? raw.id : null;
  const page = typeof raw.page === "string" && PAGE.test(raw.page) ? raw.page : null;
  const x = frac(raw.x), y = frac(raw.y);
  switch (raw.op) {
    case "place": return id && page && x !== null && y !== null && typeof raw.tl === "string" && raw.tl && raw.tl.length <= 80 ? { op: "place", id, tl: raw.tl, page, x, y } : null;
    case "move": return id && page && x !== null && y !== null ? { op: "move", id, page, x, y } : null;
    case "remove": return id ? { op: "remove", id } : null;
    case "asked": return id ? { op: "asked", id } : null;
    case "desk": return id && typeof raw.on === "boolean" ? { op: "desk", id, on: raw.on } : null;
    case "restore": { const w = cleanWidget(raw.w); return id && w ? { op: "restore", id, w } : null; }
    case "reminders": {
      if (!id || typeof raw.every !== "string" || !EVERY.has(raw.every) || !okTime(raw.time)) return null;
      const show = cleanShow(raw.main, raw.more);
      const day = Number.isInteger(raw.day) && (raw.day as number) >= 1 && (raw.day as number) <= 7 ? (raw.day as number) : undefined;
      return { op: "reminders", id, every: raw.every as TwEvery, time: raw.time, ...(raw.every === "weekly" && day ? { day } : {}), main: show.main, more: show.more };
    }
    case "retarget": return typeof raw.from === "string" && typeof raw.to === "string" && raw.from && raw.to && raw.from.length <= 80 && raw.to.length <= 80 ? { op: "retarget", from: raw.from, to: raw.to } : null;
  }
  return null;
}

/** The record after one op, or null when nothing changes. `at` is the change's ISO time. */
export function applyWidgetOp(cur: Widgets, op: WidgetOp, at: string): Widgets | null {
  const ws = applyOp(cur, op, at);
  if (!ws) return null;
  for (const [id, w] of Object.entries(ws)) if (w !== cur[id]) ws[id] = stampParts(cur[id], w, at);   // finding 3: each part's own time
  return ws;
}
function applyOp(cur: Widgets, op: WidgetOp, at: string): Widgets | null {
  const ws: Widgets = { ...cur };
  const stamp = (id: string, p: Partial<TimelineWidget>) => { ws[id] = { ...ws[id], ...p, changed: at }; };
  switch (op.op) {
    case "place": {
      const had = widgetOf(ws, op.tl);
      if (had) { stamp(had[0], { page: op.page, x: op.x, y: op.y }); return ws; }   // one per timeline: it moves
      if (ws[op.id] || Object.keys(ws).length >= MAX_WIDGETS) return null;
      ws[op.id] = { tl: op.tl, page: op.page, x: op.x, y: op.y, every: "off", time: DEFAULT_TIME, main: "days", remSince: at, changed: at };
      return ws;
    }
    case "move": if (!ws[op.id]) return null; stamp(op.id, { page: op.page, x: op.x, y: op.y }); return ws;
    case "remove": if (!ws[op.id]) return null; delete ws[op.id]; return ws;
    case "restore": {
      if (ws[op.id]) return null;
      const had = widgetOf(ws, op.w.tl);
      if (had || Object.keys(ws).length >= MAX_WIDGETS) return null;
      ws[op.id] = { ...op.w, changed: at };
      return ws;
    }
    case "asked": if (!ws[op.id] || ws[op.id].asked) return null; stamp(op.id, { asked: true }); return ws;
    case "desk": {
      const w = ws[op.id];
      if (!w || !!w.desk === op.on) return null;
      const next = { ...w, changed: at };
      if (op.on) next.desk = true; else delete next.desk;
      ws[op.id] = next;
      return ws;
    }
    case "reminders": {
      const w = ws[op.id];
      if (!w) return null;
      const sched = w.every !== op.every || w.time !== op.time || (op.every === "weekly" && w.day !== op.day);
      const next: TimelineWidget = { ...w, every: op.every, time: op.time, main: op.main, asked: true, changed: at };
      if (op.more.length) next.more = op.more; else delete next.more;
      if (op.every === "weekly") next.day = op.day ?? isoDay(Date.parse(at)); else delete next.day;
      if (sched) next.remSince = at;   // a new schedule starts now: a time already gone today waits for its next slot
      ws[op.id] = next;
      return ws;
    }
    case "retarget": {
      const had = widgetOf(ws, op.from);
      if (!had || widgetOf(ws, op.to)) return null;
      stamp(had[0], { tl: op.to });
      return ws;
    }
  }
}

/** Widgets that can never show again, dropped on a write: their page was deleted for good (tmPagesGone), or their timeline is
 *  gone (not custom, not a built in on show). A removed page or timeline that comes back by Undo before a write keeps them. */
export function pruneWidgets(ws: Widgets, alive: { timelines: ReadonlySet<string>; pagesGone: readonly string[] }): Widgets {
  const gone = new Set(alive.pagesGone);
  const out: Widgets = {};
  for (const [id, w] of Object.entries(ws)) if (alive.timelines.has(w.tl) && !gone.has(w.page)) out[id] = w;
  return out;
}

/** The settings patch for one op from the Tab list, worked out on the main window's current record. null: nothing to write. */
export function widgetOpPatch(raw: unknown, st: Pick<Settings, "timelineWidgets" | "timelineWidgetSeen" | "tmPagesGone">, liveIds: ReadonlySet<string>, now: number): Partial<Settings> | null {
  const op = cleanWidgetOp(raw);
  if (!op) return null;
  const cur = storedWidgets(st.timelineWidgets);   // finding 4: every stored widget, not the 30 drawn
  const at = new Date(now).toISOString();
  const applied = applyWidgetOp(cur, op, at);
  if (!applied) return null;
  const next = pruneWidgets(applied, { timelines: new Set([...liveIds, ...(op.op === "restore" ? [op.w.tl] : [])]), pagesGone: Array.isArray(st.tmPagesGone) ? st.tmPagesGone : [] });
  // Keep the raw entries this build could not read (a newer build's widgets) as they are.
  const raw0 = isObj(st.timelineWidgets) ? st.timelineWidgets : {};
  const out: Record<string, unknown> = {};
  for (const [id, v] of Object.entries(raw0)) if (!WID.test(id) || !cleanWidget(v)) out[id] = v;
  Object.assign(out, next);
  const patch: Partial<Settings> = { timelineWidgets: out as Widgets };
  const seen = cleanSeen(st.timelineWidgetSeen), kept: Seen = {};
  for (const [id, k] of Object.entries(seen)) if (next[id]) kept[id] = k;
  if (Object.keys(kept).length !== Object.keys(seen).length) patch.timelineWidgetSeen = kept;
  return patch;
}

// ---------- placement on the map ----------
export type MapBox = { w: number; h: number; top: number; bottom: number; edge?: number };
/** The usable map: EDGE from the sides, `top` under the island band, `bottom` above the page dots. */
export function boundsOf(box: MapBox, cw: number, ch: number) {
  const e = box.edge ?? 12;
  return { minX: e, maxX: Math.max(e, box.w - e - cw), minY: box.top, maxY: Math.max(box.top, box.h - box.bottom - ch) };
}
export function clampXY(box: MapBox, cw: number, ch: number, x: number, y: number) {
  const b = boundsOf(box, cw, ch);
  return { x: Math.min(b.maxX, Math.max(b.minX, x)), y: Math.min(b.maxY, Math.max(b.minY, y)) };
}
export function toFrac(box: MapBox, cw: number, ch: number, x: number, y: number) {
  const b = boundsOf(box, cw, ch), c = clampXY(box, cw, ch, x, y);
  return { x: frac(b.maxX > b.minX ? (c.x - b.minX) / (b.maxX - b.minX) : 0)!, y: frac(b.maxY > b.minY ? (c.y - b.minY) / (b.maxY - b.minY) : 0)! };
}
export function fromFrac(box: MapBox, cw: number, ch: number, fx: number, fy: number) {
  const b = boundsOf(box, cw, ch);
  return { x: b.minX + Math.min(1, Math.max(0, fx)) * (b.maxX - b.minX), y: b.minY + Math.min(1, Math.max(0, fy)) * (b.maxY - b.minY) };
}

// ---------- reminders: slots, occurrence keys, the due one and the next one ----------
const hm = (time: string) => time.split(":").map(Number) as [number, number];
const atTime = (day: number, time: string) => { const d = new Date(day), [h, m] = hm(time); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime(); };
const shift = (t: number, k: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + k).getTime(); };
const midnightAfter = (t: number) => shift(t, 1);
/** The occurrence key: "<widget id>@<YYYY-MM-DD>T<HH:MM>", local time of the slot. */
export const occKey = (wid: string, slot: number) => `${wid}@${isoOf(slot)}T${String(new Date(slot).getHours()).padStart(2, "0")}:${String(new Date(slot).getMinutes()).padStart(2, "0")}`;
/** The newest slot not after `t` (null for Off). */
export function slotAtOrBefore(w: Pick<TimelineWidget, "every" | "time" | "day">, t: number): number | null {
  if (w.every === "off" || !okTime(w.time)) return null;
  for (let k = 0; k <= 7; k++) {
    const s = atTime(shift(t, -k), w.time);
    if (s > t) continue;
    if (w.every === "daily" || isoDay(s) === (w.day ?? 1)) return s;
  }
  return null;
}
/** The first slot after `t`. */
export function slotAfter(w: Pick<TimelineWidget, "every" | "time" | "day">, t: number): number | null {
  if (w.every === "off" || !okTime(w.time)) return null;
  for (let k = 0; k <= 8; k++) {
    const s = atTime(shift(t, k), w.time);
    if (s <= t) continue;
    if (w.every === "daily" || isoDay(s) === (w.day ?? 1)) return s;
  }
  return null;
}
/** The day (Daily) or the Monday of the week (Weekly) a slot belongs to: one reminder per period per widget. */
export function periodOf(every: TwEvery, slot: number): string {
  return every === "weekly" ? isoOf(shift(slot, -(isoDay(slot) - 1))) : isoOf(slot);
}
/** A slot whose period already had a reminder shown (the seen key's day, or its week for Weekly). */
export function seenBlocks(every: TwEvery, seenKey: string | undefined, slot: number): boolean {
  const m = seenKey ? KEY.exec(seenKey) : null;
  if (!m) return false;
  const [y, mo, d] = m[2].split("-").map(Number);
  return periodOf(every, new Date(y, mo - 1, d, 12).getTime()) === periodOf(every, slot);
}

/** What the Mac gets for one reminder (interface.md 5.1). Nothing else of the timeline: no id, no date, no kind. */
export type TwItem = {
  key: string; show: number; until: number; state: "upcoming" | "today"; title: string; values: [string, number][]; colour: string;
  progress: number | null; words: { big: string; unit: string; line: string; more: string; say: string };
};
/** A timeline as the reminder sees it at time t (a yearly one rolls on by itself: `lineAt`). */
export type LineAt = (t: number) => Line | null;
function itemFor(wid: string, w: TimelineWidget, lineAt: LineAt, slot: number, wordsAt: number): TwItem | null {
  const l = lineAt(wordsAt);
  if (!l) return null;
  const ph = phaseOf(l.at, wordsAt);
  if (ph === "past") return null;   // a one off that is over: no more reminders
  const show: TwShow = { main: w.main, more: w.more };
  const r = remainWords(l, show, wordsAt);
  const p = progressOf(l, wordsAt);
  const next = slotAfter(w, slot);
  const until = Math.min(midnightAfter(slot), next ?? Infinity);
  return {
    key: occKey(wid, slot), show: slot, until, state: ph, title: l.short.slice(0, 80), values: r.values, colour: kindInfo(l.kind).colour,
    progress: p == null ? null : Math.round(p * 10) / 1000,
    words: { big: r.big.slice(0, 16), unit: r.unit.slice(0, 24), line: r.line.slice(0, 120), more: r.more.slice(0, 80), say: r.say.slice(0, 160) },
  };
}
/** The reminder to send for one widget: the due one if there is one, else the next one; null for none. */
export function reminderFor(wid: string, w: TimelineWidget, lineAt: LineAt, seenKey: string | undefined, now: number): TwItem | null {
  if (w.every === "off") return null;
  const since = Date.parse(w.remSince);
  const last = slotAtOrBefore(w, now);
  if (last !== null && last >= since && now < Math.min(midnightAfter(last), slotAfter(w, last) ?? Infinity) && !seenBlocks(w.every, seenKey, last)) {
    const due = itemFor(wid, w, lineAt, last, now);
    if (due) return due;
  }
  let t = now;
  for (let i = 0; i < 9; i++) {
    const s = slotAfter(w, t);
    if (s === null) return null;
    if (s >= since && !seenBlocks(w.every, seenKey, s)) return itemFor(wid, w, lineAt, s, s);
    t = s;
  }
  return null;
}
/** Every reminder to send now, soonest first. `lineAt(id, t)` finds a timeline (null when it is gone or hidden). */
export function reminderItems(ws: Widgets, lineAt: (id: string, t: number) => Line | null, seen: Seen, now: number): TwItem[] {
  const out: TwItem[] = [];
  for (const [id, w] of Object.entries(ws)) {
    const it = reminderFor(id, w, (t) => lineAt(w.tl, t), seen[id], now);
    if (it) out.push(it);
  }
  return out.sort((a, b) => a.show - b.show || a.key.localeCompare(b.key)).slice(0, MAX_WIDGETS);
}

// ---------- the words on a card (the map's and the desktop's) ----------
export const WEEKDAYS_PLURAL = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"] as const;
/** "Daily at 09:00", "Mondays at 09:00", or null when reminders are off. */
export function remLine(w: Pick<TimelineWidget, "every" | "time" | "day">): string | null {
  if (w.every === "daily") return `Daily at ${w.time}`;
  if (w.every === "weekly") return `${WEEKDAYS_PLURAL[((w.day ?? 1) - 1) % 7]} at ${w.time}`;
  return null;
}
export const cardDate = (at: number, time?: string) => new Date(at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) + (time ? ` at ${time}` : "");
export type DeskCard = { wid: string; colour: string; kind: string; title: string; big: string; unit: string; more: string; date: string; rem: string | null; progress: number | null };
/** The desktop cards (Keep on desktop, the Mac only): only widgets whose timeline is there. */
export function deskCards(ws: Widgets, lineAt: (id: string, t: number) => Line | null, now: number): DeskCard[] {
  const out: DeskCard[] = [];
  for (const [wid, w] of Object.entries(ws)) {
    if (!w.desk) continue;
    const l = lineAt(w.tl, now);
    if (!l) continue;
    const r = remainWords(l, { main: w.main, more: w.more }, now);
    const p = phaseOf(l.at, now) === "upcoming" ? progressOf(l, now) : null;
    out.push({ wid, colour: kindInfo(l.kind).colour, kind: kindInfo(l.kind).label.slice(0, 24), title: l.title.slice(0, 80), big: r.big.slice(0, 16), unit: r.unit.slice(0, 24),
      more: r.more.slice(0, 80), date: cardDate(l.at, l.time).slice(0, 40), rem: remLine(w)?.slice(0, 40) ?? null, progress: p == null ? null : Math.round(p * 10) / 1000 });
  }
  return out.slice(0, MAX_WIDGETS);   // the Mac ignores a longer list whole
}

// ---------- the bridge: sessions, messages, the Mac's answers ----------
/** This unlock of this owner. A new owner (or a sign out) is a new session; the Mac drops anything from an older one. */
export type TwSession = { who: string; sid: string };
export function sessionFor(cur: TwSession | null, who: string | null, mint: () => string): TwSession | null {
  if (!who) return null;
  return cur && cur.who === who ? cur : { who, sid: mint() };
}
export type TwNextMsg = { type: "tlw:next"; sid: string | null; items: TwItem[]; drop?: true };
export function nextMessage(ses: TwSession | null, items: TwItem[] | null): TwNextMsg {
  return ses && items ? { type: "tlw:next", sid: ses.sid, items } : { type: "tlw:next", sid: null, items: [], drop: true };
}
export type TwDeskMsg = { type: "tlw:desk"; sid: string | null; cards: DeskCard[] };
export const deskMessage = (ses: TwSession | null, cards: DeskCard[] | null): TwDeskMsg => ({ type: "tlw:desk", sid: ses?.sid ?? null, cards: ses && cards ? cards : [] });
export type TwAck = { act: "shown" | "closed" | "dropped"; key: string; wid: string } | { act: "deskOff"; wid: string };
/** The Mac's islandAction "tlw" id, for this session only: "shown|<key>|<sid>", "closed|...", "dropped|...", "deskOff|<wid>|<sid>". */
export function ackOf(id: unknown, ses: TwSession | null): TwAck | null {
  if (typeof id !== "string" || id.length > 120 || !ses) return null;
  const [act, what, sid] = id.split("|");
  if (sid !== ses.sid) return null;
  if (act === "deskOff") return WID.test(what ?? "") ? { act, wid: what } : null;
  const m = KEY.exec(what ?? "");
  if (!m || (act !== "shown" && act !== "closed" && act !== "dropped")) return null;
  return { act, key: what, wid: m[1] };
}
/** The seen marks after the Mac said "shown": null when nothing changes (already that one or a later one, or no such widget). */
export function seenAfter(cur: unknown, key: string, ws: Widgets): Seen | null {
  const m = KEY.exec(key);
  if (!m || !ws[m[1]]) return null;
  const seen = cleanSeen(cur);
  if (seen[m[1]] && seen[m[1]] >= key) return null;
  const out: Seen = {};
  for (const [id, k] of Object.entries(seen)) if (ws[id]) out[id] = k;
  out[m[1]] = key;
  return out;
}

// ---------- sounds (ps-mac Sfx.swift has the same numbers; the preview's TONES too) ----------
export type TwTone = { f: number; to?: number; dur: number; peak: number; wave: 0 | 1 | 2 | 3; at: number };
export const TLW_TONES = {
  /** A card picked up: a very soft rising tick. */
  "tlw-lift": [{ f: 420, to: 640, dur: 0.07, peak: 0.05, wave: 0, at: 0 }],
  /** A card put down: a soft low thump with a faint sparkle. */
  "tlw-place": [{ f: 520, to: 330, dur: 0.09, peak: 0.09, wave: 0, at: 0 }, { f: 1318.5, dur: 0.22, peak: 0.022, wave: 0, at: 0.04 }],
  /** The island reminder (the Mac plays it): two soft bell notes a fourth apart, E5 then A5, each with a faint octave. */
  "tlw-chime": [{ f: 659.25, dur: 1.1, peak: 0.075, wave: 0, at: 0 }, { f: 1318.5, dur: 0.6, peak: 0.016, wave: 0, at: 0 },
                { f: 880, dur: 1.4, peak: 0.07, wave: 0, at: 0.17 }, { f: 1760, dur: 0.7, peak: 0.014, wave: 0, at: 0.17 }],
} as const satisfies Record<string, readonly TwTone[]>;
export type TwSound = keyof typeof TLW_TONES;

/** The page MAIN id, for callers that only import this file. */
export const MAIN_PAGE = MAIN;
