// Master 1.89 syncmerge (the developer, 11 Dec 2026: "newest edit wins per field, a delete wins only over older edits"). Design:
// ~/Projects/ps-handover-notes/v189/sync-merge-design.md. Pure helpers here, wired in core/vault.ts (put, remove, mergeInto,
// pullRecords) and core/keepedits.ts (the judge of a merge), tested in tests/fieldtimes.test.ts and tests/sync-merge.test.ts.
//
// What 1.88 did: two devices changing the SAME field of one record, the device that uploaded last won, not the newest
// change; a delete always won over an edit, whichever came first. Records held no time per field, only the server's
// upload time, so an edit made offline at 10:00 and uploaded at 11:00 looked newer than one made online at 10:30.
//
// 1. What is stored, inside the encrypted record only (the server sees nothing new):
//    _t  { field: ms }  when each top level field last changed, by the clock below. Only fields changed since the copy the
//        edit was made on get a time, so a record nobody touches never changes and a new one starts with none. "*" is
//        the record itself: when it was brought back after a delete (Undo). "!" is when the last Reset this copy went
//        through belongs to (the day boundary of an automatic Reset, the press of End day). Items of a list of items with
//        ids (mini tasks) carry their own _t inside the item.
//    _d  the id of the device that wrote this copy (random, made once per install, kept on the device).
//    _h  a short check value of the record's own fields as this copy was written. A build that knows nothing of times
//        (1.88, 1.87) keeps all three keys when it saves (it spreads the record), but it cannot update _h: so a copy an
//        older build changed is recognised exactly, and none of its times is trusted.
//    A person's delete: { kind: "_deleted", data: null, at: ms, d: device }. A delete Master makes by itself (End day clean up,
//    Delete all example tasks, a move to Dimension X, a folded duplicate): { ..., sys: true }, no time: it always wins,
//    like every delete from 1.88.
//    On this build the three keys never reach the app: they are taken out when a record is opened and kept next to its
//    data (timesOf), and put back when it is sealed. No screen, export or equality check ever sees them.
//
// 2. The rule. A field both devices changed since the copy they started from: the newer time wins; the same time: the
//    higher device id, then the higher value, so every device works out the same answer whoever uploads last. A field
//    only one changed: that one, as before. A field one of them set back to the starting value counts as changed at that
//    time only where a Reset is involved: a field a Reset writes, on a copy that went through a Reset since (a Reset
//    unticks a task and it is ticked again: the tick made after the reset stays, one made before it goes). Anything else
//    set back (a letter typed and taken back, a tick and an untick) is no change, and the other device's change stays, as
//    in 1.88 (review M1). A Reset's changes are timed by the day boundary they belong to, not by when the device got
//    round to them (review L4): a phone that runs yesterday's automatic Reset at 08:00 never beats a tick made at 07:00.
//    A delete against an edit: the delete's time against the newest time among the edit's changes (or when the record
//    was put back, Undo); a newer edit brings the record back with that edit, an older or equal one stays deleted.
//
// 3. The gate. The rule runs only when BOTH copies carry a trusted time for that very change: the copy's check value
//    matches (a build that carries times wrote it) and the field's time is not the one the starting copy had. Anything
//    else is the 1.88 rule for that field, never worse than 1.88: so an older device in the mix follows 1.88, and the
//    new rule is on between two devices exactly when both carry times.
//
// 4. Wrong clocks. SyncClock keeps the server's time as far as this device knows it (the time the server put on this
//    device's last upload, plus the time passed here since): a change is timed with this device's clock held within two
//    minutes of that, so a clock an hour or a year off still writes true times once the device has synced. In a merge a
//    downloaded copy's times count as no later than two minutes after the server took that copy, this device's own as no
//    later than two minutes from now, and none earlier than a day before the copy both started from.

import { idList, mergeRecordEdit, same, type Judge, type TookFrom } from "./keepedits.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** How far a device's clock may run from the server's before its times are held to the server's. */
export const SKEW_MS = 2 * 60_000;
/** No change since a copy counts as older than this long before the server took that copy. */
export const FLOOR_MS = 24 * 3_600_000;
/** The record itself in _t: when it was brought back after a delete. */
export const WHOLE = "*";
/** In _t: when the last Reset this copy went through belongs to. */
export const RESET = "!";
/** What a Reset writes on a task and on its mini tasks (core/repeat.ts resetPatch, core/subtasks.ts resetSubs,
 *  core/resetplan.ts). Only these may count a value set back as a change, and only on a copy that ran a Reset. */
const RESET_FIELDS = new Set(["done", "doneAt", "clearedAt", "streak", "streakTicked", "bestStreak", "claudeDoneAt", "due"]);

export type Stamps = Record<string, number>;
/** A record's change times as this build holds them, next to its data. ok: a build that carries times wrote this copy. */
export interface Times { t: Stamps; items?: Record<string, Record<string, Stamps>>; d?: string; ok: boolean }
/** One copy of a record in a merge. cap: no time in it counts as later than this. */
export interface Copy { data: unknown; times: Times | null; cap?: number }

// Rollout by kind (design 5): owner private records a person edits and that merge field by field (no merger of their own).
// Settings keep their own merger this release; records shared with a client stay on the 1.88 rule (other people's clocks).
const TIMED = new Set<string>(["todo", "note", "agenda", "quote", "client", "pprivate", "meeting", "draft", "tzperson"]);
export const timedKind = (kind: string | undefined | null, ws: string | null | undefined): boolean => !!kind && ws == null && TIMED.has(kind);

// ---------- the check value ----------
function canon(v: unknown): string {
  if (v !== null && typeof v === "object" && typeof (v as { toJSON?: unknown }).toJSON === "function") v = (v as { toJSON(): unknown }).toJSON();
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  const o = v as Obj;
  return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canon(o[k])).join(",") + "}";
}
/** 32 bits of the text (the low half of cyrb53), at most 7 characters: a check against an older build's save, not a
 *  secret. Short on purpose, it rides in every timed record. */
function hash32(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  return (a >>> 0).toString(36);
}
/** The check value of a record's own fields (its data without the three keys). */
export const checkOf = (data: unknown): string => hash32(canon(data));

// ---------- in and out of the stored record ----------
function cleanStamps(v: unknown): Stamps | null {
  if (!isObj(v)) return null;
  const out: Stamps = {};
  for (const [k, t] of Object.entries(v)) if (num(t)) out[k] = t;
  return out;
}
/** A stored record: its data as the app sees it (without _t, _d, _h and the items' _t) and its times. A record that
 *  carries none of them comes back as it is, the same object, with no times. */
export function splitTimes(raw: unknown): { data: unknown; times: Times | null } {
  if (!isObj(raw)) return { data: raw, times: null };
  let data: Obj | null = null;
  const items: Record<string, Record<string, Stamps>> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!idList(v) || !v.some((x) => "_t" in x)) continue;
    data ??= { ...raw };
    const per: Record<string, Stamps> = {};
    data[k] = v.map((x) => {
      if (!("_t" in x)) return x;
      const { _t, ...rest } = x;
      const s = cleanStamps(_t);
      if (s && Object.keys(s).length) per[x.id] = s;
      return rest;
    });
    if (Object.keys(per).length) items[k] = per;
  }
  if (!data && !("_t" in raw) && !("_d" in raw) && !("_h" in raw)) return { data: raw, times: null };
  data ??= { ...raw };
  const t = cleanStamps(data._t) ?? {}, d = typeof data._d === "string" && data._d ? data._d : undefined, h = data._h;
  delete data._t; delete data._d; delete data._h;
  return { data, times: { t, ...(Object.keys(items).length ? { items } : {}), ...(d ? { d } : {}), ok: typeof h === "string" && h === checkOf(data) } };
}
/** The record to seal: the app's data with its times, this device's id and the check value. */
export function joinTimes(data: unknown, times: Times, device: string): unknown {
  if (!isObj(data)) return data;
  const clean = splitTimes(data).data as Obj;   // data that still holds an older copy of the keys (a file an older build exported)
  const out: Obj = { ...clean };
  for (const [k, per] of Object.entries(times.items ?? {})) {
    const v = out[k];
    if (idList(v)) out[k] = v.map((x) => (per[x.id] && Object.keys(per[x.id]).length ? { ...x, _t: per[x.id] } : x));
  }
  if (Object.keys(times.t).length) out._t = times.t;
  out._d = device;
  out._h = checkOf(clean);
  return out;
}

// The times of the records in memory, by their data object: never a key of the data itself.
const held = new WeakMap<object, Times>();
export function timesOf(data: unknown): Times | null { return (isObj(data) && held.get(data)) || null; }
export function setTimes(data: unknown, times: Times | null) { if (isObj(data) && times) held.set(data, times); }
/** `to` is `from` after a read fix (core/repeat.ts readDailyPriority): the same record, so the same times. */
export function keepTimes<T>(from: unknown, to: T): T { if ((to as unknown) !== from) setTimes(to, timesOf(from)); return to; }

// ---------- timing an edit ----------
const META = new Set(["_t", "_d", "_h"]);
/** The times of `next`, an edit made at `at` on the copy `prev` (null: the record is new here; `back`: it is put back
 *  after a delete, which is timed as a change of the record itself). A field whose value changed gets `at`; one that did
 *  not keeps its time, but only from a copy a build that carries times wrote (an older build's save may have changed
 *  any field without saying when). A brand new record needs no time: nothing can be older than it yet.
 *  reset: the edit is a Reset's, made by this device at `made` and belonging to the day boundary `at` (review L4). Its
 *  changes are timed `at`, but never earlier than the value each replaces (a change made on top of a value is newer
 *  than it) and never later than `made`; the copy is marked as having gone through a Reset at `at`. */
export function stampEdit(prev: { data: unknown; times: Times | null } | null, next: unknown, at: number, back = false, reset?: { made: number }): Times {
  const t: Stamps = {};
  if (!isObj(next)) return { t, ok: true };
  if (!prev || !isObj(prev.data)) return { t: back ? { [WHOLE]: at } : {}, ok: true };
  const carry = prev.times?.ok ? prev.times : null, was = prev.data;
  // Never the very time it replaces, and never earlier than it by a clock's small step back (a change made on top of a
  // value is newer than that value). A time far ahead of this clock is a wrong clock's: it is not followed.
  const fresh = reset
    ? (old: number | undefined) => (num(old) && old >= at ? Math.max(at, Math.min(old + 1, reset.made)) : at)
    : (old: number | undefined) => (num(old) && old >= at && old - at <= 2 * SKEW_MS ? old + 1 : at);
  if (num(carry?.t[WHOLE])) t[WHOLE] = carry!.t[WHOLE];
  if (reset) t[RESET] = at;
  else if (num(carry?.t[RESET])) t[RESET] = carry!.t[RESET];
  const items: Record<string, Record<string, Stamps>> = {};
  for (const k of new Set([...Object.keys(next), ...Object.keys(was)])) {
    if (META.has(k)) continue;
    const nv = next[k], pv = was[k];
    if (same(nv, pv)) { const c = carry?.t[k]; if (num(c)) t[k] = c; }
    else t[k] = fresh(prev.times?.t[k]);
    if (!idList(nv)) continue;
    const P = new Map((idList(pv) ? pv : []).map((x) => [x.id, x]));
    const per: Record<string, Stamps> = {};
    for (const x of nv) {
      const p = P.get(x.id);
      if (!p) continue;   // added by this edit: nothing to say yet
      const s: Stamps = {}, old = carry?.items?.[k]?.[x.id], any = prev.times?.items?.[k]?.[x.id];
      for (const f of new Set([...Object.keys(x), ...Object.keys(p)])) {
        if (f === "id" || f === "_t") continue;
        if (same(x[f], p[f])) { if (num(old?.[f])) s[f] = old![f]; }
        else s[f] = fresh(any?.[f]);
      }
      if (Object.keys(s).length) per[x.id] = s;
    }
    if (Object.keys(per).length) items[k] = per;
  }
  return { t, ...(Object.keys(items).length ? { items } : {}), ok: true };
}

// ---------- the judge of a merge ----------
type Side = { t: Stamps; ok: boolean; d: string; cap?: number };
type ItemStamps = Record<string, Record<string, Stamps>>;
class TimeJudge implements Judge {
  readonly out: Stamps = {};
  /** A field both changed was decided by its times. */
  byTime = false;
  /** Something of this device's copy is in the result (so it still has to be sent). */
  mine = false;
  private kids = new Map<string, Map<string, TimeJudge>>();
  private b: Stamps; private l: Side; private r: Side; private floor: number | undefined;
  private li: ItemStamps; private ri: ItemStamps; private bi: ItemStamps;
  /** Which copy went through a Reset since the copy both started from (decided on the record, shared with its items). */
  private rs: { l: boolean; r: boolean };
  // (plain fields: node's type stripping, which runs the tests, has no parameter properties)
  constructor(b: Stamps, l: Side, r: Side, floor: number | undefined, li: ItemStamps, ri: ItemStamps, bi: ItemStamps, rs?: { l: boolean; r: boolean }) {
    this.b = b; this.l = l; this.r = r; this.floor = floor; this.li = li; this.ri = ri; this.bi = bi;
    const reset = (s: Side) => { const t = s.t[RESET]; return s.ok && num(t) && t !== b[RESET]; };
    this.rs = rs ?? { l: reset(l), r: reset(r) };
  }
  /** Does this copy carry a trusted time for its change of `k` (the gate, per field)? */
  private timed(s: Side, k: string): boolean { const t = s.t[k]; return s.ok && num(t) && t !== this.b[k]; }
  /** The time of a change as this merge counts it: never past the copy's limit, never before the floor. */
  private eff(s: Side, k: string): number {
    let t = s.t[k];
    if (s.cap !== undefined && t > s.cap) t = s.cap;
    if (this.floor !== undefined && t < this.floor) t = this.floor;
    return t;
  }
  private newer(k: string, l: unknown, r: unknown): "l" | "r" {
    const a = this.eff(this.l, k), b = this.eff(this.r, k);
    if (a !== b) return a > b ? "l" : "r";
    if (this.l.d !== this.r.d) return this.l.d > this.r.d ? "l" : "r";
    return canon(l) >= canon(r) ? "l" : "r";
  }
  private both(k: string): boolean { return this.timed(this.l, k) && this.timed(this.r, k); }
  // Review M1: a set back counts only for what a Reset writes, on the copy that went through a Reset since.
  setBack(k: string, back: "l" | "r"): boolean { return RESET_FIELDS.has(k) && this.rs[back] && this.both(k); }
  pick(k: string, l: unknown, r: unknown): "l" | "r" | null {
    if (!this.both(k)) return null;
    this.byTime = true;
    return this.newer(k, l, r);
  }
  // The time each field of the result carries. A value taken from the server's copy keeps that copy's time exactly as it
  // is stored (so the two copies agree on it and it is never taken for a new change); a value of this device's own keeps
  // its own time, held to the limits.
  took(k: string, from: TookFrom) {
    const L = this.timed(this.l, k) ? this.eff(this.l, k) : undefined;
    const R = this.timed(this.r, k) ? this.r.t[k] : undefined, Re = R === undefined ? undefined : this.eff(this.r, k);
    const later = L !== undefined && (Re === undefined || L > Re);   // this device's change is the newer one
    let t: number | undefined;
    if (from === "l") { t = L; this.mine = true; }
    else if (from === "r") t = R;
    else if (from === "none") { t = undefined; this.mine = true; }
    else if (from === "mix") { t = later ? L : R; this.mine = true; }
    else if (L !== undefined || R !== undefined) { t = later ? L : R; if (later) this.mine = true; }   // the same value on both, changed by at least one
    else { const r = this.r.t[k]; t = this.r.ok && num(r) ? r : undefined; }   // untouched on both
    if (t === undefined) delete this.out[k]; else this.out[k] = t;
  }
  item(k: string, id: string): Judge {
    let m = this.kids.get(k);
    if (!m) this.kids.set(k, m = new Map());
    let j = m.get(id);
    if (!j) m.set(id, j = new TimeJudge(this.bi[k]?.[id] ?? {}, { ...this.l, t: this.li[k]?.[id] ?? {} }, { ...this.r, t: this.ri[k]?.[id] ?? {} }, this.floor, {}, {}, {}, this.rs));
    return j;
  }
  order(k: string): "l" | "r" | null {
    if (!this.timed(this.l, k) || !this.timed(this.r, k)) return null;
    return this.newer(k, null, null);
  }
  /** The times of the merged record. */
  finish(data: Obj, local: Obj, remote: Obj): Times {
    const items: ItemStamps = {};
    for (const [k, v] of Object.entries(data)) {
      if (!idList(v)) continue;
      const kids = this.kids.get(k), per: Record<string, Stamps> = {};
      const L = idList(local[k]) ? new Set<unknown>(local[k] as unknown[]) : new Set<unknown>(), R = idList(remote[k]) ? new Set<unknown>(remote[k] as unknown[]) : new Set<unknown>();
      for (const x of v) {
        const kid = kids?.get(x.id);
        if (kid) { this.byTime ||= kid.byTime; if (Object.keys(kid.out).length) per[x.id] = kid.out; continue; }
        // Taken whole from one copy (not merged field by field): its times come with it.
        const s = R.has(x) ? (this.r.ok ? this.ri[k]?.[x.id] : undefined) : L.has(x) ? (this.l.ok ? this.li[k]?.[x.id] : undefined) : undefined;
        if (s && Object.keys(s).length) per[x.id] = s;
      }
      if (Object.keys(per).length) items[k] = per;
    }
    // The record itself: the later of the two that can be trusted.
    const lw = this.l.ok && num(this.l.t[WHOLE]) ? this.l.t[WHOLE] : undefined, rw = this.r.ok && num(this.r.t[WHOLE]) ? this.r.t[WHOLE] : undefined;
    const cap = (t: number) => (this.r.cap !== undefined && t > this.r.cap ? this.r.cap : t);
    if (lw !== undefined && (rw === undefined || lw > cap(rw))) { this.out[WHOLE] = lw; this.mine = true; }
    else if (rw !== undefined) this.out[WHOLE] = rw;
    // The last Reset: the later of the two (a mark only, never a reason to send).
    const lr = this.l.ok && num(this.l.t[RESET]) ? this.l.t[RESET] : undefined, rr = this.r.ok && num(this.r.t[RESET]) ? this.r.t[RESET] : undefined;
    if (lr !== undefined && (rr === undefined || lr > cap(rr))) this.out[RESET] = lr;
    else if (rr !== undefined) this.out[RESET] = rr;
    return { t: this.out, ...(Object.keys(items).length ? { items } : {}), d: this.l.d, ok: true };
  }
}

/**
 * The 1.88 three way merge (core/keepedits.ts mergeRecordEdit) with the times deciding what both changed.
 * base: the copy this device's change was made on; local: this device's unsent copy; remote: the server's newer copy.
 * floor: no change counts as older than this (a day before the server took `base`). device: this device's id.
 * byTime: at least one field was decided by its times. nothingMine: the result is the server's copy, nothing of this
 * device's is left in it, so there is nothing to send.
 */
export function mergeTimed(kind: string, base: Copy, local: Copy, remote: Copy, floor: number | undefined, device: string): { data: unknown; times: Times; byTime: boolean; nothingMine: boolean } {
  if (!isObj(base.data) || !isObj(local.data) || !isObj(remote.data))
    return { data: mergeRecordEdit(kind, base.data, local.data, remote.data), times: local.times ?? { t: {}, ok: true }, byTime: false, nothingMine: false };
  const side = (c: Copy, d: string): Side => ({ t: c.times?.t ?? {}, ok: !!c.times?.ok, d, cap: c.cap });
  const j = new TimeJudge(base.times?.t ?? {}, side(local, device), side(remote, remote.times?.d ?? ""), floor,
    local.times?.items ?? {}, remote.times?.items ?? {}, base.times?.items ?? {});
  const data = mergeRecordEdit(kind, base.data, local.data, remote.data, j);
  const times = isObj(data) ? j.finish(data, local.data, remote.data) : { t: {}, ok: true };
  return { data, times, byTime: j.byTime, nothingMine: !j.mine && same(data, remote.data) };
}

/**
 * The times of the copy a merge starts from while sends of this device are in doubt (core/keepedits.ts inDoubtBase:
 * `start` is `old` with the server's value wherever one of those sends had landed). There the server's value is this
 * device's own earlier one, so the start takes the server's time for it as well: the server's copy then counts as
 * unchanged in that field, and what this device changed after that send is kept as it always was, whatever its clock
 * did in between. Everywhere else the old copy's times.
 */
export function landedTimes(old: Copy, start: unknown, remote: Copy): Times | null {
  const ot = old.times, rt = remote.times;
  if (!isObj(start) || !isObj(old.data) || !isObj(remote.data) || !rt) return ot;
  const t: Stamps = { ...(ot?.t ?? {}) };
  const items: ItemStamps = Object.fromEntries(Object.entries(ot?.items ?? {}).map(([k, per]) => [k, { ...per }]));
  for (const k of Object.keys(start)) {
    const s = start[k], r = remote.data[k];
    if (s === r && !same(s, old.data[k])) {   // the server's value stands here: a send of this device landed
      if (num(rt.t[k])) t[k] = rt.t[k]; else delete t[k];
      const per = rt.items?.[k];
      if (per) items[k] = { ...per }; else delete items[k];
    } else if (idList(s) && idList(r) && s !== r) {   // item by item (itemBase): the server's own items keep the server's times
      const R = new Set<unknown>(r), per: Record<string, Stamps> = { ...(items[k] ?? {}) };
      for (const x of s) if (R.has(x)) { const st = rt.items?.[k]?.[x.id]; if (st) per[x.id] = st; else delete per[x.id]; }
      if (Object.keys(per).length) items[k] = per; else delete items[k];
    }
  }
  return { t, ...(Object.keys(items).length ? { items } : {}), ...(ot?.d ? { d: ot.d } : {}), ok: !!ot?.ok };
}

/**
 * A delete against an edit: is the edit newer? base: the copy both were made on. edit: the edited copy (cap: the newest
 * its times may be). del: when the delete was made (cap likewise). True only when every change in the edit carries a
 * trusted time (the gate) and the newest of them is later than the delete, or when the record was put back (Undo) later
 * than the delete; an equal time leaves the record deleted.
 */
export function editNewerThanDelete(base: Copy, edit: Copy, del: { at: number; cap?: number }, floor: number | undefined): boolean {
  if (!isObj(base.data) || !isObj(edit.data) || !edit.times?.ok || !num(del.at)) return false;
  const bt = base.times?.t ?? {}, t = edit.times.t;
  const eff = (x: number, cap: number | undefined) => { if (cap !== undefined && x > cap) x = cap; if (floor !== undefined && x < floor) x = floor; return x; };
  // Review M2: put back (Undo) by a person after the delete: the whole record is back, whatever its fields say. A copy
  // put back carries no field times (it is stamped as new), so its fields alone would read as changes with no time.
  if (num(t[WHOLE]) && t[WHOLE] !== bt[WHOLE] && eff(t[WHOLE], edit.cap) > eff(del.at, del.cap)) return true;
  let newest = -Infinity;
  for (const k of new Set([...Object.keys(base.data), ...Object.keys(edit.data)])) {
    if (same(edit.data[k], base.data[k])) continue;
    if (!num(t[k]) || t[k] === bt[k]) return false;   // a change with no time of its own: the 1.88 rule
    newest = Math.max(newest, eff(t[k], edit.cap));
  }
  if (num(t[WHOLE]) && t[WHOLE] !== bt[WHOLE]) newest = Math.max(newest, eff(t[WHOLE], edit.cap));   // brought back (Undo)
  return newest > eff(del.at, del.cap);
}

/** A person's delete in a tombstone's opened payload (never a delete Master made by itself, never one from an older build). */
export function deleteTime(p: unknown): { at: number; d: string } | null {
  const o = p as { kind?: unknown; at?: unknown; d?: unknown; sys?: unknown } | null;
  if (!o || o.kind !== "_deleted" || o.sys === true || !num(o.at)) return null;
  return { at: o.at, d: typeof o.d === "string" ? o.d : "" };
}
/** The payload of a deletion of a timed record: a person's carries when and where it was made; Master's own always wins. */
export function tombstone(person: boolean, at: number, device: string): { kind: "_deleted"; data: null; at?: number; d?: string; sys?: true } {
  return person ? { kind: "_deleted", data: null, at, d: device } : { kind: "_deleted", data: null, sys: true };
}

// ---------- the clock ----------
export type Anchor = { s: number; l: number; tight: boolean };
/**
 * This device's clock, held to the server's. The server puts its own time on every upload (records.updated_at): the
 * answer to this device's upload says what the server's time was just then (`took`, exact to the length of the request),
 * and any newer time seen on a download says the server's time is at least that (`seen`). From the last of these plus
 * the time passed on this device since, `est` is the server's time now, right as long as the device's clock keeps
 * running at the right speed, whatever it shows.
 */
export class SyncClock {
  private a: Anchor | null = null;
  private wall: () => number;
  constructor(wall: () => number = () => Date.now()) { this.wall = wall; }
  load(a: unknown) {
    const o = a as Partial<Anchor> | null;
    if (o && num(o.s) && num(o.l)) this.a = { s: o.s, l: o.l, tight: o.tight === true };
  }
  dump(): Anchor | null { return this.a ? { ...this.a } : null; }
  /** The server's time now as far as this device knows, or null (never synced, or its clock went back since). */
  est(): number | null {
    if (!this.a) return null;
    const passed = this.wall() - this.a.l;
    if (passed < -SKEW_MS) { this.a = null; return null; }   // the clock was set back: what was known says nothing now
    return this.a.s + Math.max(0, passed);
  }
  /** The server took this device's upload at `serverMs`. */
  took(serverMs: number) { if (num(serverMs)) this.a = { s: serverMs, l: this.wall(), tight: true }; }
  /** A server time seen on a download: the server's time is at least that. */
  seen(serverMs: number) {
    if (!num(serverMs)) return;
    const e = this.est();
    if (e !== null && serverMs <= e) return;
    // A little ahead of what was known is the request's own length; far ahead means this device's clock ran slow, so
    // what is known now is only "at least".
    this.a = { s: serverMs, l: this.wall(), tight: !!this.a?.tight && e !== null && serverMs - e <= SKEW_MS };
  }
  /** The time to put on a change made now: this device's clock, within SKEW_MS of the server's. */
  now(): number {
    const w = this.wall(), e = this.est();
    if (e === null || !this.a) return w;
    if (w < e - SKEW_MS) return e - SKEW_MS;
    if (this.a.tight && w > e + SKEW_MS) return e + SKEW_MS;
    return w;
  }
  /** The newest a time made on this device can be right now (undefined: not known well enough to say). */
  cap(): number | undefined {
    const e = this.est();
    return e !== null && this.a?.tight ? e + SKEW_MS : undefined;
  }
}

/** A new device id: 6 letters and digits (only ever compared with the same account's other devices). */
export function newDeviceId(): string {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return [...b].map((x) => (x % 36).toString(36)).join("");
}
