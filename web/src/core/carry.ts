// Master 1.88 carry187: a 1.87 "Export my data" file, found by Master on the Mac in Downloads (ps-mac Carry.swift, CarryCore.swift),
// opened in the existing import screen. 1.87 dropped new tasks the server refused for want of a login, and the only copy
// left was the running 1.87 page's list, which Export my data saves (tests/recover-import.test.ts). After 1.88's first
// unlock that reached the server, the main page asks the Mac once (src/carry187.ts); the Mac hands the newest such file it
// has not offered before to the Tab list ({type:"carry:file", hash, text}). The next time the Tab list opens, Settings
// opens on Export my data with Import a backup open and that file chosen: only its passphrase is asked (views/LocalFirst.tsx).
// Leaving that screen lets it go (offered once per file; the Mac keeps the hash). The import is the existing safe one
// (src/localfirst.ts importBackup): only records the server never had, and only when the file is this account's own (its
// settings record is this vault's, sameAccount below). A file imported in full goes to the Trash ({type:"carry:done"}).
// No new words: every line shown is the import screen's own.
import { useSyncExternalStore } from "react";

export const CARRY_LOOK = "carry:look", CARRY_FILE = "carry:file", CARRY_DONE = "carry:done";
/** Master 1.89 keep189 (Astra r5 7): the main page, still in the unlock that asked, saw the import screen open with the file
 *  (to the Mac, which only then counts it as offered). */
export const CARRY_OPENED = "carry:opened";
/** The import screen's own limit for a picked file (views/LocalFirst.tsx picked). */
export const CARRY_MAX = 150_000_000;
/** `sid`: the unlock that asked for it (core/vault.ts unlockToken). Master 1.89 keep189 (Astra r5 7): it travels through the
 *  whole offer, from the main page's ask to the Mac, the Tab list and back, and only that unlock can take the file. */
export type Carried = { hash: string; text: string; sid: string };
export const okSid = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v);
export const okHash = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

/** The Mac's message, checked: a SHA-256 and the file's text. */
export function cleanCarry(m: unknown): Carried | null {
  const o = m as { type?: unknown; hash?: unknown; text?: unknown; sid?: unknown } | null;
  if (!o || o.type !== CARRY_FILE || !okHash(o.hash) || !okSid(o.sid)) return null;
  if (typeof o.text !== "string" || !o.text || o.text.length > CARRY_MAX) return null;
  return { hash: o.hash, text: o.text, sid: o.sid };
}

/** The file is this account's own: it holds a settings record this vault holds too (each account's settings record has
 *  its own id, kept by every device and every export of that account). */
export function sameAccount(records: { id: string; kind: string }[], settingsIds: string[]): boolean {
  const mine = new Set(settingsIds);
  return records.some((r) => r.kind === "settings" && mine.has(r.id));
}

// ---------- the Tab list's offer ----------
let carried: Carried | null = null;
let openOnShow = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
/** The Mac found a file: Settings opens on the import screen the next time the list is shown. */
export function offerCarry(c: Carried) { carried = c; openOnShow = true; emit(); }
/** The Mac's message reaching the Tab list (master.ts). Taken only by an unlocked list whose copy is of the unlock that asked
 *  (`sidNow`: the main page's unlock named in the list's mirror state). Master 1.89 keep189 (Astra r5 7): a delayed look for
 *  one unlock never reaches another's list (a lock and a sign in, another account). Being taken is not being offered:
 *  the Mac counts the file only when the import screen really opened (carryOpened below). */
export function acceptCarry(m: unknown, unlocked: boolean, sidNow: string | null): boolean {
  const c = cleanCarry(m);
  if (!c || !unlocked || !sidNow || c.sid !== sidNow) return false;
  offerCarry(c);
  return true;
}
/** The list's mirror moved to another unlock (or locked, `sidNow` null): an offer of another unlock is let go. */
export function carryFor(sidNow: string | null) { if (carried && carried.sid !== sidNow) dropCarry(); }
/** The list is being shown: the offer, once per offer (the caller opens Settings on Export my data), while it is still of
 *  the unlock the list shows. */
export function carryShown(sidNow: string | null): Carried | null {
  if (!openOnShow || !carried || carried.sid !== sidNow) return null;
  openOnShow = false;
  return carried;
}
/** The import screen opened with `c`: the main page is asked to tell the Mac (core/carry.ts CARRY_OPENED, localfirst.ts),
 *  and does so only while it is still in that unlock. */
export const carryOpenedOp = (c: Carried) => ({ op: "carryOpened", hash: c.hash, sid: c.sid });
/** The offered file, while the import screen has it. */
export const carriedNow = () => carried;
/** Let go: the screen was left, the other button pressed, or the vault locked. */
export function dropCarry() { if (!carried && !openOnShow) return; carried = null; openOnShow = false; emit(); }
export function useCarried(): Carried | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, carriedNow, carriedNow);
}
