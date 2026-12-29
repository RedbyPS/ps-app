import { saveSettings, setWorkingOn } from "./core/actions";
import { calUse } from "./core/calpick";
import { reminderCalendars } from "./core/calfeeds";
import { calendarReadIsCurrent, calStatus } from "./core/calstatus";
import { dndMutes } from "./core/dnd";
import type { FitWorkout } from "./core/fitness";
import { shortHash } from "./core/meetalerts";
import { hiddenKeys, meetKey } from "./core/meethide";
import { onRedProject } from "./core/project";
import { cleanRoutineOp, loggedWorkoutDay, routineBlockPatch, routineDay, routineEditAllowed, routineNotices, unnamedTutors, visibleRoutineBlocks, workoutRoutineNotices } from "./core/routines";
import { productivityOn } from "./core/productivity";
import { calendarDocs, settingsData, tabLayout } from "./core/select";
import { DEVICE_TZ, validTz } from "./core/tz";
import { vaultStore, type Snapshot } from "./core/vault";

export function routineCalendarDocs(s: Snapshot) {
  if (s.status !== "unlocked" || s.role !== "owner") return [];
  const st = settingsData(s);
  return reminderCalendars(calendarDocs(s), tabLayout(s), !!s.red && onRedProject(), s.red || st.macCalendar !== false);
}

export function routineSources(s: Snapshot) {
  const hidden = hiddenKeys(settingsData(s).meetHidden);
  return routineCalendarDocs(s)
    .map(({ data }) => hidden.size ? { ...data, events: data.events.filter((e) => !hidden.has(meetKey(e))) } : data);
}

export const routineZone = (tz?: string | null) => tz && validTz(tz) ? tz : DEVICE_TZ;

export const routineSyncHealthy = (s: Snapshot) => s.online && !s.syncError;
let routineMirrorSyncHealthy = false;
export function setRoutineMirrorSync(value: unknown) { routineMirrorSyncHealthy = value === true; }

export function noticesFor(s: Snapshot, now: number, waitForSync = false) {
  if (s.status !== "unlocked" || s.role !== "owner") return [];
  const st = settingsData(s), status = calStatus.get(), sources = routineSources(s);
  const tz = routineZone(st.tmHomeTz);
  // Calendar reads that find no changes do not produce a new sealed snapshot.
  const synced = Date.parse(s.lastSync || "");
  const syncHealthy = s.userId === "ps-overlay" ? routineMirrorSyncHealthy : routineSyncHealthy(s);
  // Keep the current widget visible during a refresh. New native alerts wait for the result.
  const freshSync = syncHealthy && (!waitForSync || !s.syncing) && now - synced < 10 * 60_000;
  const canInfer = (account: string) => !!s.red && freshSync && calendarReadIsCurrent(status, account, now);
  const notices = routineNotices(sources, st.routineLessons ?? {}, tz, now, canInfer, (id) => calUse(st.calChoices, id) === "off");
  if (s.local || freshSync) {
    const days = [];
    for (const doc of s.docs.values()) {
      if (doc.kind !== "fwork") continue;
      const day = loggedWorkoutDay(doc.data as FitWorkout, now);
      if (day) days.push(day);
    }
    notices.push(...workoutRoutineNotices(days, routineDay(now, tz)));
  }
  return notices;
}

export async function saveRoutine(account: string, value: unknown) {
  const op = cleanRoutineOp(value), s = vaultStore.get();
  if (!op || s.status !== "unlocked" || s.role !== "owner" || s.userId !== account) throw new Error("Routine could not be saved.");
  await saveSettings((current) => {
    if (!routineEditAllowed(current ?? {}, op)) throw new Error("Map time blocks are off.");
    if (op.type === "appearance") return op.patch;
    if (op.type === "label") {
      const labels = { ...current?.routineLessons };
      if (op.label === null) delete labels[op.key]; else labels[op.key] = op.label;
      return { routineLessons: labels };
    }
    return routineBlockPatch(current ?? {}, op);
  }, account);
}

export async function startMapBlock(account: string, id: string) {
  const allowed = (s: Snapshot, expectedTask?: string) => {
    const st = settingsData(s), blocks = visibleRoutineBlocks(st), block = Object.hasOwn(blocks, id) ? blocks[id] : null;
    if (s.status !== "unlocked" || s.role !== "owner" || s.userId !== account || !productivityOn(st, "map-blocks")) return null;
    return block?.kind === "task" && block.taskId && (!expectedTask || block.taskId === expectedTask) ? block.taskId : null;
  };
  const taskId = allowed(vaultStore.get());
  if (!taskId) throw new Error("This task block is unavailable.");
  await setWorkingOn(taskId, true, { account, check: () => {
    if (!allowed(vaultStore.get(), taskId)) throw new Error("This task block is unavailable.");
  } }, "r");
}

const storageKey = (account: string, channel: string) => `ps.routines.${channel}.${shortHash(account)}`;
const seenInMemory = new Map<string, string[]>();
export function seenRoutine(account: string, channel: string): string[] {
  const key = storageKey(account, channel);
  const memory = seenInMemory.get(key) ?? [];
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(data) ? [...new Set([...memory, ...data.filter((x): x is string => typeof x === "string")])].slice(-100) : memory;
  } catch { return memory; }
}
export function markRoutine(account: string, channel: string, id: string) {
  const key = storageKey(account, channel);
  const list = [...seenRoutine(account, channel).filter((x) => x !== id), id].slice(-100);
  seenInMemory.set(key, list);
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* keep only in memory */ }
}

export function routineNoticeCards(post: (m: object) => void, device: "mac" | "phone", now: number) {
  const s = vaultStore.get(), st = settingsData(s);
  if (!s.userId || s.userId === "dev" || s.status !== "unlocked" || s.role !== "owner" || st.privateMode
    || dndMutes(st.dnd, "meetings", now, device)) return;
  const volume = st.tmSound ?? 40;
  const quiet = !!st.tmMuted || volume <= 0 || dndMutes(st.dnd, "sounds", now, device);
  const told = new Set([...seenRoutine(s.userId, device), ...seenRoutine(s.userId, "dismiss")]);
  const tutor = unnamedTutors(routineSources(s), st.routineLessons ?? {}, now).find((entry) => !told.has(`rt:label:${shortHash(entry.key)}`));
  if (tutor) {
    const id = `rt:label:${shortHash(tutor.key)}`;
    markRoutine(s.userId, device, id);
    post({ type: "meetCard", card: { id, title: "Name a Preply lesson", sub: "Open your Master list to choose a lesson type.", tone: "info", life: 10,
      discreetText: "A routine needs a name", quiet } });
    if (device === "mac" && !quiet) {
      post({ type: "sfx", name: "meet-booked", vol: volume / 100, card: true });
    }
  }
  for (const item of noticesFor(s, now, true).filter((n) => !told.has(n.id)).slice(0, 3)) {
    markRoutine(s.userId, device, item.id);
    post({ type: "meetCard", card: { id: item.id, title: item.title, sub: item.detail, tone: "warn", life: 12,
      discreet: false, discreetText: "A routine changed", quiet } });
    if (device === "mac" && !quiet) {
      post({ type: "sfx", name: "meet-alert", vol: volume / 100, card: true });
    }
  }
}
