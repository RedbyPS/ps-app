import type { Settings, Todo } from "./model";
import { plusDays } from "./repeat.ts";
import { cleanEst } from "./timeest.ts";
import { productivityOn } from "./productivity.ts";
import { ownsVault } from "./account.ts";
import { sleepAccount } from "./sleepmode.ts";
import type { Snapshot } from "./vault";

export function taskViewWritable(s: Pick<Snapshot, "status" | "role" | "userId">, st: Partial<Settings>, account: unknown, feature: "plan-today" | "smart-views"): account is string {
  return typeof account === "string" && !!sleepAccount(account) && ownsVault(s, account) && productivityOn(st, feature);
}

/** All views show open tasks. Optional criteria are combined. */
export type TaskFilter = { priority?: true; short?: true; upcoming?: true; client?: string };
export type SmartView = { id: string; name: string; filter: TaskFilter };
export type ViewEdit = { op: "pin"; view: SmartView } | { op: "rename"; id: string; name: string } | { op: "remove"; id: string };
export const VIEW_LIMIT = 32;
const idOk = (s: unknown): s is string => typeof s === "string" && /^[\w-]{1,80}$/.test(s);
const cleanName = (s: unknown) => typeof s === "string" ? s.trim().slice(0, 80) : "";

function cleanView(value: unknown): SmartView | null {
  if (!value || typeof value !== "object") return null;
  const v = value as SmartView, f = v.filter, name = cleanName(v.name);
  if (!idOk(v.id) || !name || !f || typeof f !== "object" || Array.isArray(f)) return null;
  const filter: TaskFilter = {};
  for (const key of ["priority", "short", "upcoming"] as const) if (f[key] === true) filter[key] = true;
  if (idOk(f.client)) filter.client = f.client;
  return { id: v.id, name, filter };
}

export function savedViews(value: unknown): SmartView[] {
  if (!value || typeof value !== "object") return [];
  const out: SmartView[] = [];
  for (const [key, raw] of Object.entries(value)) {
    if (!key.startsWith("smartView-")) continue;
    const view = cleanView(raw);
    if (view && key === `smartView-${view.id}`) out.push(view);
  }
  return out;
}

/** A field per pin lets the vault's ordinary changed-field merger preserve edits from other
 * devices. Its dirty-key list contains only the opaque ID. Names and filters stay encrypted. */
export function editViews(current: Settings | undefined, value: unknown): Partial<Settings> | null {
  if (!value || typeof value !== "object") return null;
  const e = value as ViewEdit, views = savedViews(current);
  if (e.op === "pin") {
    const view = cleanView(e.view);
    if (!view || views.length >= VIEW_LIMIT || views.some((v) => v.id === view.id)) return null;
    return { [`smartView-${view.id}`]: view };
  }
  const existing = views.find(v => v.id === e.id);
  if (!idOk(e.id) || !existing) return null;
  if (e.op === "remove") return { [`smartView-${e.id}`]: undefined };
  const name = e.op === "rename" && cleanName(e.name);
  return name ? { [`smartView-${e.id}`]: { ...existing, name } } : null;
}

export function viewMatches(t: Todo, f: TaskFilter, today: string, last = plusDays(today, 6)) {
  if (t.done || t.clearedAt || t.aiInbox || (f.priority && !t.p1) || (f.client && t.clientId !== f.client)) return false;
  if (f.short && (cleanEst(t.est) ?? Infinity) > 30) return false;
  const date = t.deadline?.date ?? t.due?.slice(0, 10);
  return !f.upcoming || (!!date && date >= today && date <= last);
}
