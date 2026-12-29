// Just tomorrow (Master 1.65), the part with a clock and the shells. Rules: core/alarmonce.ts.
// - Settings and the web sleep screen ask this device's owner first: a Mac asks Touch ID or its password (ps-mac SleepScreen.swift,
//   {type:"sleep:auth"}), the phone its own unlock (ps-gos Sleep.kt, the same message), a browser cannot ask, so it changes nothing.
// - The Mac's and the phone's sleep screens ask on their own and send the choice already passed ({once} / {type:"sleep:once"}).
// The override is saved with the Sleep mode settings, so the person's own sync carries it to every device and each one builds its
// rings from it (sleepmode/engine.ts). Nothing is sent to anyone else.
import { useSyncExternalStore } from "react";
import { vaultStore } from "../core/vault";
import { settingsData } from "../core/select";
import { saveSettings } from "../core/actions";
import { feature } from "../core/features";
import { masterPost, masterInOverlay } from "../master";
import { gosPost } from "../gos/bridge";
import { persistMacOnce, prefsOf, sameSleepAccount, sleepAccount, sleepModeOf } from "../core/sleepmode";
import { ONCE_FEATURE, ONCE_NOTES, onceChoose, onceSpent, onceView, onceWords, withOwner, type Authenticator, type OnceChoice, type OwnerAnswer } from "../core/alarmonce";
import type { Settings } from "../core/model";

export const onceOn = (): boolean => feature("alarm-once");
const localTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
export const onceTz = localTz;

// ---------- asking the owner (Touch ID, the Mac password, the phone's unlock) ----------
const waiting = new Map<string, { done: (a: OwnerAnswer) => void; timer: number }>();
let seq = 0;
/** The shell's answer to {type:"sleep:auth"} (sleepmode/engine.ts fromMac and fromPhone hand it here). */
export function onceAuthAnswer(id: unknown, ok: unknown, none?: unknown) {
  if (typeof id !== "string") return;
  const w = waiting.get(id);
  if (!w) return;
  waiting.delete(id);
  window.clearTimeout(w.timer);
  w.done(ok === true ? "ok" : none === true ? "none" : "no");
}
/** This device's authenticator: `where` is sleepmode/engine.ts WHERE. A shell that never answers (an older Master) is "old" after 90 s. */
export function shellAuth(where: "mac" | "phone" | "web"): Authenticator {
  return (reason) => new Promise<OwnerAnswer>((done) => {
    if (where === "web") { done("none"); return; }
    const id = `o${Date.now().toString(36)}${(seq++).toString(36)}`;
    const timer = window.setTimeout(() => { if (waiting.delete(id)) done("old"); }, 90_000);
    waiting.set(id, { done, timer });
    (where === "mac" ? masterPost : gosPost)({ type: "sleep:auth", id, reason: reason.slice(0, 80) });
  });
}

// ---------- saving ----------
function current() {
  const s = vaultStore.get();
  return s.status === "unlocked" ? sleepModeOf(settingsData(s)) : null;
}
/** Applies a choice that has already passed the owner check. Returns a note for the screen, or null when saved. */
export async function applyOnce(choice: OnceChoice, now = Date.now()): Promise<string | null> {
  const p = current();
  if (!p) return ONCE_NOTES.no;
  const next = onceChoose(p.alarms, p.once, now, localTz(), choice);
  if (next === "none") return ONCE_NOTES.noAlarm;
  if (next === "past") return ONCE_NOTES.past;
  if (next === "far") return ONCE_NOTES.far;
  await saveSettings({ sleepMode: prefsOf({ ...p, once: next }) } as Partial<Settings>);
  bump();
  return null;
}
/** A choice from Settings or the web screen: the owner check first, then the save. Null when saved, else the note to show. */
export async function changeOnce(choice: OnceChoice, auth: Authenticator, now = Date.now()): Promise<string | null> {
  const p = current();
  const v = p ? onceView(p.alarms, p.once, now, localTz()) : null;
  if (!v) return ONCE_NOTES.noAlarm;
  const w = onceWords(v.day);
  const r = await withOwner(auth, choice.kind === "undo" ? w.undoReason : w.reason, () => applyOnce(choice));
  return r.ok ? r.value : ONCE_NOTES[r.why];
}
/** A choice the Mac or phone screen already checked with its own Touch ID or unlock. Anything malformed is dropped. */
function parseShellChoice(m: unknown): OnceChoice | null {
  if (!m || typeof m !== "object") return null;
  const o = m as Record<string, unknown>;
  return o.act === "skip" ? { kind: "skip" } : o.act === "undo" ? { kind: "undo" }
    : o.act === "later" && typeof o.mins === "number" && Number.isInteger(o.mins) && o.mins > 0 && o.mins <= 1440 ? { kind: "later", mins: o.mins }
    : o.act === "pick" && typeof o.at === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.at) ? { kind: "pick", at: o.at } : null;
}
export async function onceFromShell(m: unknown): Promise<string | null> {
  const c = parseShellChoice(m);
  if (!onceOn() || !c || masterInOverlay()) return ONCE_NOTES.no;
  try { return await applyOnce(c); } catch { return "Your alarm change could not be saved. Try again."; }
}
// Mac's settings row asks the native shell to authenticate and save the exact choice, not a settings patch.
const edits = new Map<string, { done: (n: string | null) => void; timer: number }>();
export function changeMacOnce(c: OnceChoice): Promise<string | null> {
  const id = `e${Date.now().toString(36)}${(seq++).toString(36)}`;
  return new Promise(done => {
    const timer = window.setTimeout(() => { if (edits.delete(id)) done("Could not confirm the alarm change. Check your alarm settings."); }, 120_000);
    edits.set(id, { done, timer });
    const once = c.kind === "later" ? { act: c.kind, mins: c.mins } : c.kind === "pick" ? { act: c.kind, at: c.at } : { act: c.kind };
    masterPost({ type: "sleep:editOnce", id, once });
  });
}
export function cancelMacOnceEdits() {
  for (const e of edits.values()) { window.clearTimeout(e.timer); e.done("Account changed. Try again in this account."); }
  edits.clear();
}
export function macOnceResult(id: string, note: string | null) {
  const e = edits.get(id);
  if (e) { edits.delete(id); window.clearTimeout(e.timer); e.done(note); }
  bump();
}
// Runs only in the main page, receiving a native-authorized intent from App.sendToMain. Results are memoized for
// this page; replay after reload uses the same authorized timestamp and is idempotent on the newest settings.
const writes = new Map<string, Promise<{ note: string | null; expected: string | null }>>();
function awaitWriterVault(ms: number): Promise<boolean> {
  if (vaultStore.get().status === "unlocked") return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = (ok: boolean) => { off(); window.clearTimeout(timer); resolve(ok); };
    const off = vaultStore.subscribe(() => { if (vaultStore.get().status === "unlocked") finish(true); });
    const timer = window.setTimeout(() => finish(false), ms);
  });
}
export async function writeMacOnce(m: { id?: unknown; account?: unknown; once?: unknown; at?: unknown }) {
  const id = typeof m.id === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(m.id) ? m.id : null;
  const c = parseShellChoice(m.once), at = m.at, account = sleepAccount(m.account);
  if (!id || !account || masterInOverlay() || !c || typeof at !== "number" || !Number.isFinite(at) || Math.abs(Date.now() - at) > 120_000) return;
  let result = writes.get(id);
  if (!result) {
    result = (async () => {
      if (!await awaitWriterVault(Math.max(0, Math.min(20_000, at + 40_000 - Date.now()))) || !onceOn() || !sameSleepAccount(account, vaultStore.get().userId)) return { note: "Unlock Master to change your alarm.", expected: null };
      return persistMacOnce(c, at, localTz(), change => saveSettings(change, account), () => vaultStore.get().status === "unlocked" && sameSleepAccount(account, vaultStore.get().userId));
    })();
    writes.set(id, result);
    window.setTimeout(() => writes.delete(id), 180_000);
  }
  const answer = await result;
  masterPost({ type: "sleep:onceSaved", id, account, ...answer });
}
/** Clears a spent override (its morning is over), once, from the device that notices first. */
let clearing = false;
export function clearSpentOnce(now = Date.now()) {
  const p = current();
  if (masterInOverlay() || !onceOn() || !p || !p.once || clearing || !onceSpent(p.alarms, p.once, now, localTz())) return;
  clearing = true;
  void saveSettings(current => {
    const latest = sleepModeOf(current);
    return latest.once && onceSpent(latest.alarms, latest.once, now, localTz()) ? { sleepMode: prefsOf({ ...latest, once: null }) } : null;
  }).catch(() => {}).finally(() => { clearing = false; bump(); });
}

/** The Later row is open somewhere: Settings, Sleep mode lets it take Esc first (one Esc, one layer). */
let rows = 0;
export const onceRowOpen = () => rows > 0;
export function holdOnceRow(): () => void { rows++; let done = false; return () => { if (!done) { done = true; rows--; } }; }

// a small tick for the screens (the line changes on its own at the morning's end)
let n = 0;
const subs = new Set<() => void>();
function bump() { n++; subs.forEach((f) => f()); }
export function useOnceBump(): number { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => n); }
