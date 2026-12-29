// A new task as one checked message: what the Mac Tab list used to post as {type: "add"} (views/MasterApp.tsx), and what the main
// page ran for it (master.ts). Closeout 2: both windows now hand a new task over as a draft (core/drafts.ts "task"), held until
// the main page confirms that task is on its disk; this module is the one place that builds and runs that message.
import { canBeP1 } from "./repeatp1";
import { addDraftReminder, addTimeReminder, cleanTimeRemind } from "./nlremind";
import { cleanRepeat } from "./repeat";
import { todayISO } from "../ui/kit";
import { cleanEst } from "./timeest";
import { cleanCheckEvery } from "./islandprogress";
import { addTodo } from "./actions";
import type { Todo } from "./model";
import type { Repeat } from "./repeat";

export type AddArgs = { id?: string; title: string; due: string | null; type: Todo["type"]; order?: number; repeat?: Repeat | null; p1?: boolean; clientId?: string | null; notes?: string | null; unranked?: boolean; prioGroup?: string | null; dailyRank?: true; sqOn?: boolean; sqAnon?: boolean; group?: string | null;
  remind?: unknown; reminder?: unknown; est?: number | null; checkEvery?: number | null };
export type AddMsg = Record<string, unknown> & { id: string; title: string };

/** The message for a new task (as the Tab list built it), with its own id. */
export function addMsgOf(t: AddArgs, id: string): AddMsg {
  return { id, title: t.title, due: t.due, kind: t.type, order: t.order, repeat: t.repeat ?? null, p1: t.p1 ?? false, clientId: t.clientId ?? null, notes: t.notes ?? null, unranked: t.unranked === true,
    ...(t.prioGroup ? { prioGroup: t.prioGroup } : {}), ...(t.dailyRank === true ? { dailyRank: true } : {}),
    ...(t.sqOn === true ? { sqOn: true } : {}), ...(typeof t.sqAnon === "boolean" ? { sqAnon: t.sqAnon } : {}), ...(t.group ? { group: t.group } : {}), ...(t.remind ? { remind: t.remind } : {}),
    ...(t.reminder ? { reminder: t.reminder } : {}), ...(t.est ? { est: t.est } : {}), ...(typeof t.checkEvery === "number" ? { checkEvery: t.checkEvery } : {}) };   // Master 1.68: the Add window's reminder and estimate; Master 1.77 its island check-in interval
}

/** Master 1.73: a priority level tag (core/prio.ts newLevelTag), or null. */
export function cleanLevelTag(v: unknown): string | null {
  return typeof v === "string" && /^(?:[a-z0-9]{1,24}|fixed-[234])$/.test(v) ? v : null;
}
export const okTaskId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

/** Main page: the task the message describes, checked field by field (as master.ts did); resolves with its id once it is saved. */
export async function runAddMsg(m: Record<string, unknown>): Promise<string | undefined> {
  if (typeof m.title !== "string" || !m.title.trim()) return undefined;
  const due = typeof m.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.due) ? m.due : null;
  const repeat = m.kind === "daily" ? cleanRepeat(m.repeat, due || todayISO()) : null;
  const id = await addTodo({ title: m.title.trim().slice(0, 500), type: m.kind === "daily" ? "daily" : "once", due: m.kind === "daily" && !repeat ? null : due, repeat,
    ...(m.p1 === true && canBeP1({ type: m.kind === "daily" ? "daily" : "once", repeat }) ? { p1: true } : {}),   // Master 1.83: a longer repeat too
    ...(m.unranked === true && m.kind !== "daily" && m.p1 !== true ? { unranked: true } : {}),
    ...(typeof m.clientId === "string" && m.clientId ? { clientId: m.clientId.slice(0, 64) } : {}),
    ...(typeof m.notes === "string" && m.notes.trim() ? { notes: m.notes.trim().slice(0, 2000) } : {}),
    ...(typeof m.order === "number" && Number.isFinite(m.order) ? { order: m.order } : {}),
    ...(cleanLevelTag(m.prioGroup) && m.kind !== "daily" ? { prioGroup: cleanLevelTag(m.prioGroup) } : {}),   // Master 1.73: a typed P2 or P3 joins that level
    // Master 1.92: a repeating task given a priority number in Add task (core/repeatp1.ts isRepeatRanked), while that switch is on.
    ...(cleanLevelTag(m.prioGroup) && m.kind === "daily" && m.dailyRank === true && m.p1 !== true && canBeP1({ type: "daily", repeat }) ? { prioGroup: cleanLevelTag(m.prioGroup), dailyRank: true as const } : {}),
    // G Squad: Share with G Squad (V1.43: off unless picked), and the answer to "Anonymise this task?" (core/squadanon.ts).
    ...(m.sqOn === true ? { sqOn: true } : {}), ...(typeof m.sqAnon === "boolean" ? { sqAnon: m.sqAnon } : {}),
    // V1.55: typed while one of the developer's own lists showed: into that list's task group (core/lists.ts addGroupFor).
    ...(typeof m.group === "string" && /^[a-z0-9]{4,24}$/.test(m.group) ? { group: m.group } : {}),
    // Master 1.68: an estimate picked in the Add a task window (core/timeest.ts cleanEst).
    ...(cleanEst(m.est) ? { est: cleanEst(m.est), estBy: null } : {}),
    // Master 1.77: the island check-in interval picked in the Add a task window (core/islandprogress.ts cleanCheckEvery).
    ...(cleanCheckEvery(m.checkEvery) !== null ? { checkEvery: cleanCheckEvery(m.checkEvery) } : {}) },
    { id: okTaskId(m.id) ? m.id : undefined });
  // Master 1.65: a time typed in plain words becomes a reminder on the new task (core/nlremind.ts). Master 1.68: a reminder set up in the
  // Add a task window wins over it (one reminder per task); it is cleaned again in core/remind.ts addDraftTaskReminder.
  if (typeof id === "string") {
    if (m.reminder && typeof m.reminder === "object") void addDraftReminder(id, m.reminder as never).catch(() => {});
    else { const r = cleanTimeRemind(m.remind); if (r) void addTimeReminder(id, r).catch(() => {}); }
  }
  return typeof id === "string" ? id : undefined;
}
