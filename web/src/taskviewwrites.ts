import { moveTaskToIdea, pendingSettings, saveSettings, setWorkingOn, updateTodo } from "./core/actions";
import { settingsData } from "./core/select";
import { productivityOn } from "./core/productivity";
import type { Todo } from "./core/model";
import { cleanEst } from "./core/timeest";
import { deferPlanTask } from "./core/dayplan";
import { plusDays } from "./core/repeat";
import { schedCut } from "./core/scheduled";
import { editViews, taskViewWritable } from "./core/smartviews";
import { vaultStore } from "./core/vault";
import { answerPlanRequest, type PlanReply } from "./core/planbridge";

export async function saveViewEdit(account: unknown, edit: unknown) {
  const s = vaultStore.get();
  if (!taskViewWritable(s, settingsData(s), account, "smart-views")) throw new Error("Smart views are unavailable.");
  await saveSettings((current) => {
    if (!productivityOn(current, "smart-views")) throw new Error("Smart views are off.");
    const patch = editViews(current, edit);
    if (!patch) throw new Error("View could not be saved.");
    return patch;
  }, account);
}

export type PlanEdit = { op: "start" | "dimension"; id: string } | { op: "estimate"; id: string; minutes: number | null } | { op: "defer"; id: string; day: string };

/** Only these two envelopes belong to this feature. A rejected request stays handled. */
export function taskViewRequest(patch: Record<string, unknown>, reply: (ack: PlanReply) => void): Promise<void> | null {
  if ("planTodayOp" in patch) {
    return answerPlanRequest(patch.planTodayOp, savePlanEdit, reply);
  }
  if ("smartViewOp" in patch) {
    const request = patch.smartViewOp as { account?: unknown; edit?: unknown } | null;
    return saveViewEdit(request?.account, request?.edit);
  }
  return null;
}

const pendingByOwner = new Map<string, Promise<void>>();
export async function savePlanEdit(account: unknown, value: unknown, expires = Infinity) {
  if (typeof account !== "string" || !value || typeof value !== "object") throw new Error("Invalid planner request.");
  const e = value as PlanEdit;
  let revoked = false;
  const active = () => {
    const s = vaultStore.get();
    return taskViewWritable(s, settingsData(s), account, "plan-today");
  };
  if (!active()) throw new Error("Planner is unavailable.");
  const stop = vaultStore.subscribe(() => { if (!active()) revoked = true; });
  const check = () => {
    const s = vaultStore.get(), d = s.docs.get(e.id);
    if (revoked || !active() || Date.now() >= expires
        || !d || d.kind !== "todo" || d.ws !== null || d.data.done || d.data.clearedAt || d.data.aiInbox
        || (e.op === "dimension" && d.data.type !== "once")) throw new Error("Task is unavailable.");
    return d.data as Todo;
  };
  const previous = pendingByOwner.get(account);
  const pending = (async () => {
    await previous?.catch(() => {});
    await pendingSettings();
    await performPlanEdit(account, e, check);
    if (revoked || !active()) throw new Error("Planner is unavailable.");
  })();
  pendingByOwner.set(account, pending);
  try { await pending; } finally {
    stop();
    if (pendingByOwner.get(account) === pending) pendingByOwner.delete(account);
  }
}

async function performPlanEdit(account: string, e: PlanEdit, check: () => Todo) {
  let task = check();
  if (e.op === "start") return setWorkingOn(e.id, true, { account, check });
  if (e.op === "dimension") return moveTaskToIdea(e.id, "x", 100_000, { account, check });
  if (e.op === "estimate" && (e.minutes === null || cleanEst(e.minutes) === e.minutes)) {
    return updateTodo(e.id, { est: e.minutes, estBy: e.minutes === null ? "off" : null }, undefined, account);
  }
  if (e.op === "defer") {
    const { landDayNow } = await import("./clients/clientsday");
    task = check();
    const tomorrow = plusDays(schedCut(landDayNow(vaultStore.get())), 1);
    const patch = deferPlanTask(task, e.day, tomorrow);
    if (patch) return updateTodo(e.id, patch, undefined, account);
  }
  throw new Error("Invalid planner request.");
}
