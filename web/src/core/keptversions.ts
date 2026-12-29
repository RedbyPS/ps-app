// Kept versions (1.93 Grace, ~/Projects/ps-handover-notes/incidents/recovery-1.93-design.md): every pending version this
// device had that the server does not take, and every live server copy a write of this device goes over, is kept on this
// device: the row's own sealed text as it is (AES-256-GCM under the vault key, or the client's workspace key, with the
// record id and scope as AAD), no new crypto, no plaintext. One IndexedDB entry per version, written in the SAME
// transaction as the change that displaces it (core/vault.ts commitEdit), never read by sync, never sent, never evicted:
// only the person removes one (the Kept versions screen). Plaintext metadata: id, scope, flags, times, reason, source.
// Pure: no imports, so tests/keptversions.test.ts runs it with plain values.

export type KeptWhy = "superseded" | "deleted-there" | "parked" | "not-adopted";
/** Whose copy it was: this device's pending one, a live server copy a write went over, or a Sign out and forget input. */
export type KeptSrc = "local" | "server" | "readopt";
export interface KeptVersion {
  id: string;
  ws: string | null;
  /** The row's own sealed text, copied as is. */
  ct: string;
  deleted: boolean;
  /** The server copy it was made on (its updated_at), as the row had it. */
  base: string | null;
  why: KeptWhy;
  src: KeptSrc;
  /** When it was kept (ms, this device's clock). */
  at: number;
  /** Fable review 7: a waiting row of a kind Master writes by itself (read only on the screen): of these only the first and
   *  the latest version of a record are kept. Never set for anything a person typed. */
  machine?: boolean;
}
/** One stored entry: `${login}:${userId}:kept:item:<id>:<hash>[:<n>]`. */
export interface KeptEntry { v: 1; userId: string; item: KeptVersion; seq: number }

const WHY = new Set<KeptWhy>(["superseded", "deleted-there", "parked", "not-adopted"]);
const SRC = new Set<KeptSrc>(["local", "server", "readopt"]);
export function cleanItem(x: unknown): KeptVersion | null {
  const o = (x && typeof x === "object" ? x : null) as Record<string, unknown> | null;
  if (!o || typeof o.id !== "string" || !o.id || typeof o.ct !== "string" || !o.ct || !WHY.has(o.why as KeptWhy)) return null;
  return { id: o.id, ws: typeof o.ws === "string" ? o.ws : null, ct: o.ct, deleted: o.deleted === true, base: typeof o.base === "string" ? o.base : null,
    why: o.why as KeptWhy, src: SRC.has(o.src as KeptSrc) ? o.src as KeptSrc : "local", at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : 0,
    ...(o.machine === true ? { machine: true } : {}) };
}
/** The same version: same record, scope, sealed text and deletion flag (the key's identity; the reason and time are not). */
export const sameVersion = (a: KeptVersion, b: KeptVersion) => a.id === b.id && a.ws === b.ws && a.ct === b.ct && a.deleted === b.deleted;

/** A short, stable name for one sealed text (two 32 bit FNV-1a passes and its length). */
export function ctHash(ct: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < ct.length; i++) {
    const c = ct.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193 + 2) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0") + ct.length.toString(36);
}
export const keptPrefix = (login: string, userId: string) => `${login}:${userId}:kept:item:`;
/** The n-th key for a version (n = 0 first; a different version found there moves it to the next one). */
export const keptKey = (login: string, userId: string, x: { id: string; ct: string }, n = 0) => `${keptPrefix(login, userId)}${x.id}:${ctHash(x.ct)}${n ? `:${n}` : ""}`;
/** One stored entry, read for `userId` (null when it is another account's or not well formed). */
export function readEntry(raw: unknown, userId: string): (KeptVersion & { seq: number }) | null {
  const o = (raw && typeof raw === "object" ? raw : null) as { v?: unknown; userId?: unknown; item?: unknown; seq?: unknown } | null;
  if (!o || o.v !== 1 || o.userId !== userId) return null;
  const x = cleanItem(o.item);
  return x && { ...x, seq: typeof o.seq === "number" ? o.seq : 0 };
}
/** When to try a refused storage write again (1 minute, doubling, at most an hour). */
export const keepRetryMs = (tries: number) => Math.min(60 * 60_000, 60_000 * 2 ** Math.max(0, tries - 1));

// ---------- earlier test builds' layouts (8a349837, e06d92d7, 4c0b2857; never shipped): read, then moved (K4) ----------
/** The single value layouts (`...:versions:outbox`, `...:held:outbox`): `{ v: 1, userId, items }`. */
export function readVersions(raw: unknown, userId: string): KeptVersion[] {
  const o = (raw && typeof raw === "object" ? raw : null) as { v?: unknown; userId?: unknown; items?: unknown } | null;
  if (!o || o.v !== 1 || o.userId !== userId || !Array.isArray(o.items)) return [];
  return o.items.map(cleanItem).filter((x): x is KeptVersion => !!x);
}
/** The per version layouts (`...:held:item:`, `...:versions:item:`, with or without a suffix): `{ v: 1, userId, item }`. */
export const readLegacyItem = (raw: unknown, userId: string): KeptVersion | null => readEntry(raw, userId);
export const legacyPrefixes = (login: string, userId: string) => [`${login}:${userId}:held:item:`, `${login}:${userId}:versions:item:`];
export const legacySingles = (login: string, userId: string) => [`${login}:${userId}:held:outbox`, `${login}:${userId}:versions:outbox`];
export const legacyIndex = (login: string, userId: string) => `${login}:${userId}:versions:index`;
