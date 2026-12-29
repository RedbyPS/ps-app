// "Not saved" (24 Dec 2026): a change that does not arrive in the record is said on its row, with Try again, instead of the switch only
// jumping back. While the new Settings are open every save the rows make is watched: the fields it should change are read from the record
// again until they move. Late is fine: the words go away by themselves when it does arrive. Only for what goes into the record; what the Mac
// or the phone keeps itself answers for itself.
import { useSyncExternalStore } from "react";
import type { Settings } from "../../core/model";
import { settingsData } from "../../core/select";
import { vaultStore } from "../../core/vault";
import { taskMapActions } from "../../views/TaskMap";

export const LATE_MS = 4000;
type Watch = { row: string; before: Record<string, string>; want: Record<string, string>; again: () => void; timer: ReturnType<typeof setTimeout>; late: boolean };
const watches = new Set<Watch>(), subs = new Set<() => void>();
let shown: Record<string, () => void> = {}, row = "";
const say = () => { shown = Object.fromEntries([...watches].filter((w) => w.late).map((w) => [w.row, w.again])); subs.forEach((f) => f()); };
const now = (k: string) => JSON.stringify((settingsData(vaultStore.get()) as unknown as Record<string, unknown>)[k] ?? null);
/** Arrived: every field moved from what it was, or is what was asked. */
export const arrived = (w: Pick<Watch, "before" | "want">, read: (k: string) => string): boolean => Object.keys(w.want).every((k) => read(k) !== w.before[k] || read(k) === w.want[k]);
function check() { let any = false; for (const w of [...watches]) if (arrived(w, now)) { clearTimeout(w.timer); watches.delete(w); any = any || w.late; } if (any) say(); }

/** The row the person is in now (its id), so a change knows where to say so. */
export const inRow = (id: string) => { row = id; };
export const useNotSaved = (id: string): (() => void) | undefined => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => shown[id], () => undefined);

const FIELD: Record<string, string> = { scale: "tmScale", homeTz: "tmHomeTz", stHours: "tmStHours", workStyle: "tmWorkStyle", notifyPref: "tmNotify", p1Style: "tmP1Style" };
function watch(want: Record<string, unknown>, again: () => void) {
  // An order the main page works out itself ("dndOp") has no field of its own name: nothing to look for.
  const keys = Object.keys(want).filter((k) => want[k] !== undefined && !/(Op|Test|Setup)$/.test(k));
  const w: Watch = { row, before: {}, want: {}, again: () => { watches.delete(w); say(); again(); }, late: false, timer: setTimeout(() => { if (!watches.has(w) || arrived(w, now)) return; w.late = true; say(); }, LATE_MS) };
  for (const k of keys) { w.before[k] = now(k); w.want[k] = JSON.stringify(want[k] ?? null); }
  if (!row || !keys.length || keys.every((k) => w.before[k] === w.want[k])) { clearTimeout(w.timer); return; }
  for (const o of [...watches]) if (o.row === row && Object.keys(o.want).some((k) => k in w.want)) { clearTimeout(o.timer); watches.delete(o); }   // the newest change speaks for the row
  watches.add(w); say();
}
/** Watch the saves while the new Settings are open. Returns the end of it. */
export function watchSaves(): () => void {
  const a = taskMapActions as unknown as Record<string, (...x: unknown[]) => Promise<unknown>>, was: Record<string, (...x: unknown[]) => Promise<unknown>> = {}, mine: Record<string, unknown> = {};
  const wrap = (k: string, fields: (x: unknown[]) => Record<string, unknown> | null) => {
    was[k] = a[k];
    a[k] = mine[k] = (...x: unknown[]) => {
      const run = () => { const p = was[k](...x); return Promise.resolve(p).catch(() => undefined); };
      const f = fields(x); if (f) watch(f, () => { void a[k](...x); });
      return run();
    };
  };
  wrap("looks", ([p]) => p as Record<string, unknown>); wrap("sound", ([p]) => p as Record<string, unknown>); wrap("backdrop", ([v, save]) => (save ? { tmBackdrop: v } : null));
  for (const [k, f] of Object.entries(FIELD)) wrap(k, ([v]) => ({ [f]: v }));
  const off = vaultStore.subscribe(check);
  return () => { off(); for (const k of Object.keys(was)) if (a[k] === mine[k]) a[k] = was[k]; for (const w of watches) clearTimeout(w.timer); watches.clear(); say(); };
}
export type { Settings };
