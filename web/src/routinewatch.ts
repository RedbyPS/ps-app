import { saveSettings } from "./core/actions";
import { calUse } from "./core/calpick";
import { reminderCalendars } from "./core/calfeeds";
import { calStatus } from "./core/calstatus";
import { dndMutes } from "./core/dnd";
import type { FitWorkout } from "./core/fitness";
import { shortHash } from "./core/meetalerts";
import { hiddenKeys, meetKey } from "./core/meethide";
import { onRedProject } from "./core/project";
import { cleanRoutineOp, loggedWorkoutDay, routineDay, routineNotices, unnamedTutors, workoutRoutineNotices } from "./core/routines";
import { calendarDocs, settingsData, tabLayout } from "./core/select";
import { DEVICE_TZ, validTz } from "./core/tz";
import { vaultStore, type Snapshot } from "./core/vault";

export function routineSources(s: Snapshot) {
  if (s.status !== "unlocked" || s.role !== "owner") return [];
  const st = settingsData(s), hidden = hiddenKeys(st.meetHidden);
  return reminderCalendars(calendarDocs(s), tabLayout(s), !!s.red && onRedProject(), s.red || st.macCalendar !== false)
    .map(({ data }) => hidden.size ? { ...data, events: data.events.filter((e) => !hidden.has(meetKey(e))) } : data);
}

export const routineZone = (tz?: string | null) => tz && validTz(tz) ? tz : DEVICE_TZ;

export function noticesFor(s: Snapshot, now: number) {
  if (s.status !== "unlocked" || s.role !== "owner") return [];
  const st = settingsData(s), status = calStatus.get(), sources = routineSources(s);
  const tz = routineZone(st.tmHomeTz);
  // Google does not seal a fresh copy when nothing changed. The status confirms that its read is current.
  const lastRead = Date.parse(status.checkedAt || "");
  const synced = Date.parse(s.lastSync || "");
  const freshSync = s.online && !s.syncing && !s.syncError && now - synced < 10 * 60_000;
  const fresh = !!s.red && status.connected !== false && !status.error && freshSync;
  const canInfer = (account: string) => fresh && (
    (!account.startsWith("feed:") && status.connected === true && now - lastRead < 10 * 60_000)
    || sources.some((c) => c.account === account && now - Date.parse(c.at) < 10 * 60_000)
  );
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
    if (op.type === "label") {
      const labels = { ...current?.routineLessons };
      if (op.label === null) delete labels[op.key]; else labels[op.key] = op.label;
      return { routineLessons: labels };
    }
    const blocks = { ...current?.routineBlocks };
    if (op.block === null) delete blocks[op.id]; else blocks[op.id] = op.block;
    return { routineBlocks: blocks };
  }, account);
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
  const told = new Set([...seenRoutine(s.userId, device), ...seenRoutine(s.userId, "dismiss")]);
  const tutor = unnamedTutors(routineSources(s), st.routineLessons ?? {}, now).find((entry) => !told.has(`rt:label:${shortHash(entry.key)}`));
  if (tutor) {
    const id = `rt:label:${shortHash(tutor.key)}`;
    markRoutine(s.userId, device, id);
    post({ type: "meetCard", card: { id, title: "Name a Preply lesson", sub: "Open your PS list to choose a lesson type.", tone: "info", life: 10,
      discreetText: "A routine needs a name", quiet: st.tmMuted || dndMutes(st.dnd, "sounds", now, device) } });
    if (device === "mac" && !st.tmMuted && !dndMutes(st.dnd, "sounds", now, device) && (st.tmSound ?? 40) > 0) {
      post({ type: "sfx", name: "meet-booked", vol: (st.tmSound ?? 40) / 100, card: true });
    }
  }
  for (const item of noticesFor(s, now).filter((n) => !told.has(n.id)).slice(0, 3)) {
    markRoutine(s.userId, device, item.id);
    post({ type: "meetCard", card: { id: item.id, title: item.title, sub: item.detail, tone: "warn", life: 12,
      discreet: false, discreetText: "A routine changed", quiet: st.tmMuted || dndMutes(st.dnd, "sounds", now, device) } });
    if (device === "mac" && !st.tmMuted && !dndMutes(st.dnd, "sounds", now, device) && (st.tmSound ?? 40) > 0) {
      post({ type: "sfx", name: "meet-alert", vol: (st.tmSound ?? 40) / 100, card: true });
    }
  }
}
