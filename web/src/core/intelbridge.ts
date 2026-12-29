// Master Intelligence: the pinned bridge between the main page and Master on the Mac (Master 1.91, version 1). The contract in words is
// ~/Projects/ps-handover-notes/v191/intel-bridge-contract.md; tests/intelbridge.test.ts checks every sample in
// tests/fixtures/intel-bridge/samples.json against the checks here, and that what the page builds passes them.
//
// Page to Mac: intelCard (one card at a time), intelCancel (take it or its evidence view away at once), intelDone (the page acted
// on a Yes, or refused it), intelGym (open Gym in the Tab list). Mac to page: intelAnswer. Every message has v: 1; a side that
// gets another v, or a type it does not know, ignores it (an older Mac ignores all of these; the page lets a card go after 10
// minutes without an answer).
// The page sends every word the Mac shows. The Mac shows no words of its own and uses the same strings for accessibility.
import type { Cand, CardOut, Found, Kind } from "./intel.ts";

export const BRIDGE_V = 1;
export const LIMITS = { id: 64, pid: 40, acct: 16, page: 64, title: 80, cardTitle: 200, line: 500, note: 200, label: 40, head: 200, row: 120, rows: 20, prose: 400 } as const;
export const KINDS: readonly Kind[] = ["next", "before", "gym", "break"];
export const ACTS = ["shown", "dropped", "yes", "no", "escape", "timeout", "how", "evidenceClosed"] as const;
export type Act = (typeof ACTS)[number];

export interface TaskRef { id: string; title: string }
export interface CardMsg {
  type: "intelCard"; v: 1;
  card: {
    pid: string; acct: string; page: string; kind: Kind;
    /** next: the task to do next; before: the task to do first; gym and break: the task the comparison measured. */
    target: TaskRef;
    /** next: the task just ticked; before: the task just chosen (the one measured); gym and break: null. */
    other: TaskRef | null;
    /** break: the break length in minutes the matched history used (and the only length Yes may start); else null. */
    len: number | null;
    title: string; line: string; note: string | null;
    /** yes: its label, or null when the card has no Yes (a break with no Pomodoro break of that length to start). */
    buttons: { yes: string | null; no: string; how: string };
    /** The comparison in numbers (minutes are the measured task's own). */
    stats: { withN: number; withoutN: number; withMedian: number; withoutMedian: number; gapMin: number; pct: number; agree: number; weekday: number | null };
    evidence: {
      title: string;
      /** Exactly two: [0] the "with" group, [1] the other one. Rows newest first, at most 20 each; `more` counts the rest. */
      groups: { head: string; rows: { day: string; order: string; min: string }[]; more: string | null }[];
      gap: string; agree: string; provenance: string; qualifier: string; close: string;
    };
  };
}
export interface CancelMsg { type: "intelCancel"; v: 1; pid: string | null }
export interface DoneMsg { type: "intelDone"; v: 1; pid: string; ok: boolean }
export interface GymMsg { type: "intelGym"; v: 1; pid: string }
export interface AnswerMsg { type: "intelAnswer"; v: 1; pid: string; acct: string; act: Act }

const cut = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);
const ref = (c: Cand): TaskRef => ({ id: c.id.slice(0, LIMITS.id), title: cut(c.title, LIMITS.title) });
/** The card message for a found suggestion and its words (core/intel.ts cardOf). */
export function cardMessage(f: Found, card: CardOut, acct: string, page: string, labels: { yes: string; no: string; how: string }): CardMsg {
  const c = f.claim, ev = card.evidence;
  return {
    type: "intelCard", v: 1,
    card: {
      pid: card.pid.slice(0, LIMITS.pid), acct: acct.slice(0, LIMITS.acct), page: page.slice(0, LIMITS.page), kind: f.kind,
      target: ref(f.target), other: f.other ? ref(f.other) : null, len: f.kind === "break" ? f.len : null,
      title: cut(card.title, LIMITS.cardTitle), line: cut(card.line, LIMITS.line), note: card.note === null ? null : cut(card.note, LIMITS.note),
      buttons: { yes: card.yes ? labels.yes : null, no: labels.no, how: labels.how },
      stats: { withN: c.nWith, withoutN: c.nWithout, withMedian: c.withM, withoutMedian: c.withoutM, gapMin: c.gap, pct: c.pct, agree: c.agree, weekday: f.weekday },
      evidence: {
        title: ev.title, groups: ev.groups.map((g) => ({ head: cut(g.head, LIMITS.head), rows: g.rows.slice(0, LIMITS.rows).map((r) => ({ day: r.day, order: cut(r.order, LIMITS.row), min: r.min })), more: g.more })),
        gap: ev.gap, agree: ev.agree, provenance: ev.provenance, qualifier: ev.qualifier, close: ev.close,
      },
    },
  };
}
export const cancelMessage = (pid: string | null): CancelMsg => ({ type: "intelCancel", v: 1, pid });
export const doneMessage = (pid: string, ok: boolean): DoneMsg => ({ type: "intelDone", v: 1, pid, ok });
export const gymMessage = (pid: string): GymMsg => ({ type: "intelGym", v: 1, pid });

// ---------- the checks (what each side may rely on) ----------
const str = (v: unknown, max: number, min = 1) => typeof v === "string" && v.length >= min && v.length <= max;
const num = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const PID = /^[a-z0-9]{1,40}$/;
function taskRef(v: unknown): boolean { const o = v as TaskRef; return !!o && typeof o === "object" && str(o.id, LIMITS.id) && str(o.title, LIMITS.title); }
/** What is wrong with a card message (empty: it is valid). */
export function checkCard(m: unknown): string[] {
  const e: string[] = [];
  const o = m as CardMsg;
  if (!o || o.type !== "intelCard") return ["type"];
  if (o.v !== BRIDGE_V) e.push("v");
  const c = o.card;
  if (!c || typeof c !== "object") return [...e, "card"];
  if (typeof c.pid !== "string" || !PID.test(c.pid)) e.push("pid");
  if (!str(c.acct, LIMITS.acct)) e.push("acct");
  if (!str(c.page, LIMITS.page)) e.push("page");
  if (!KINDS.includes(c.kind)) e.push("kind");
  if (!taskRef(c.target)) e.push("target");
  if ((c.kind === "next" || c.kind === "before") ? !taskRef(c.other) : c.other !== null) e.push("other");
  if (c.kind === "break" ? !num(c.len, 1, 120) || !Number.isInteger(c.len) : c.len !== null) e.push("len");
  if (!str(c.title, LIMITS.cardTitle) || !str(c.line, LIMITS.line)) e.push("words");
  if (c.note !== null && !str(c.note, LIMITS.note)) e.push("note");
  const b = c.buttons;
  if (!b || !(b.yes === null || str(b.yes, LIMITS.label)) || !str(b.no, LIMITS.label) || !str(b.how, LIMITS.label)) e.push("buttons");
  if ((c.kind === "next" || c.kind === "before" || c.kind === "gym") && b?.yes === null) e.push("buttons.yes");
  const s = c.stats;
  if (!s || !num(s.withN, 5, 1e5) || !num(s.withoutN, 5, 1e5) || !num(s.withMedian, 0, 1440) || !num(s.withoutMedian, 0, 1440) || !num(s.gapMin, 5, 1440)
    || !num(s.pct, 0.2 - 1e-9, 1) || !num(s.agree, 0.75 - 1e-9, 1) || !(s.weekday === null || (Number.isInteger(s.weekday) && num(s.weekday, 0, 6)))
    || !(s.withMedian < s.withoutMedian)) e.push("stats");
  const v = c.evidence;
  if (!v || !str(v.title, LIMITS.label) || !Array.isArray(v.groups) || v.groups.length !== 2) e.push("evidence");
  else {
    for (const g of v.groups) {
      if (!str(g.head, LIMITS.head) || !Array.isArray(g.rows) || g.rows.length < 1 || g.rows.length > LIMITS.rows || !(g.more === null || str(g.more, LIMITS.label))) e.push("evidence.group");
      else for (const r of g.rows) if (!str(r.day, 20) || !str(r.order, LIMITS.row) || !str(r.min, 20)) e.push("evidence.row");
    }
    if (s && v.groups.length === 2 && (v.groups[0].rows.length + (v.groups[0].more ? Number(/\d+/.exec(v.groups[0].more)?.[0] ?? 0) : 0) !== s.withN
      || v.groups[1].rows.length + (v.groups[1].more ? Number(/\d+/.exec(v.groups[1].more)?.[0] ?? 0) : 0) !== s.withoutN)) e.push("evidence.count");
    if (!str(v.gap, LIMITS.prose) || !str(v.agree, LIMITS.prose) || !str(v.provenance, LIMITS.prose) || !str(v.qualifier, LIMITS.prose) || !str(v.close, LIMITS.label)) e.push("evidence.words");
  }
  return e;
}
export function checkCancel(m: unknown): boolean { const o = m as CancelMsg; return !!o && o.type === "intelCancel" && o.v === BRIDGE_V && (o.pid === null || (typeof o.pid === "string" && PID.test(o.pid))); }
export function checkDone(m: unknown): boolean { const o = m as DoneMsg; return !!o && o.type === "intelDone" && o.v === BRIDGE_V && typeof o.pid === "string" && o.pid.length <= LIMITS.pid && typeof o.ok === "boolean"; }
export function checkGym(m: unknown): boolean { const o = m as GymMsg; return !!o && o.type === "intelGym" && o.v === BRIDGE_V && typeof o.pid === "string" && PID.test(o.pid); }
/** The Mac's answer read safely: null when it is not a valid version 1 answer. */
export function cleanAnswer(m: unknown): AnswerMsg | null {
  const o = m as AnswerMsg;
  if (!o || o.type !== "intelAnswer" || o.v !== BRIDGE_V || typeof o.pid !== "string" || !PID.test(o.pid) || !str(o.acct, LIMITS.acct) || !ACTS.includes(o.act)) return null;
  return { type: "intelAnswer", v: 1, pid: o.pid, acct: o.acct, act: o.act };
}
