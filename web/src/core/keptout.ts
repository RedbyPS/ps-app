// Master 1.89 keep189 (the developer: Sign out and forget never loses a change): what is not on the server yet when the person
// chooses Sign out and forget stays on this device, sealed, under that account's own key, and goes up at that same
// account's next sign in, merged through the per field change times (core/fieldtimes.ts) like any unsent change.
// This file is the plain part: how the kept changes are added to and taken from. core/vault.ts runs it inside the
// IndexedDB transactions (the one that removes the offline copy, and every later write for that account that finds
// the fence), so nothing here may wait: it is called from a request's callback and the transaction must stay open.
// Ciphertext only; nothing here opens a record. Plain code, no browser imports.

/** The parts of a sealed row this needs (core/vault.ts Row). */
export interface KeptRow {
  id: string;
  ct: string;
  deleted: boolean;
  updated_at: string | null;
  sent?: string[];
  past?: string[];
}

/** One account's kept changes. `out`: every distinct sealed copy of each record still to go up, oldest first (two open
 *  pages, or a save that landed after the copy was taken, can each hold their own). `base`: the server's copy the
 *  changes were made on (the oldest one seen), so they merge with what other devices changed meanwhile. */
export interface Kept<R extends KeptRow = KeptRow> {
  v: 2;
  userId: string;
  out: Record<string, R[]>;
  base: Record<string, R>;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isRow = (x: unknown): x is KeptRow => isObj(x) && typeof x.id === "string" && typeof x.ct === "string" && typeof x.deleted === "boolean";
const same = (a: KeptRow, b: KeptRow) => a.ct === b.ct && a.deleted === b.deleted;
const union = (a?: string[], b?: string[]) => { const u = [...new Set([...(a ?? []), ...(b ?? [])])]; return u.length ? u : undefined; };

/** A stored value as kept changes of `userId`, or null (missing, another account's, or not readable). */
export function readKept<R extends KeptRow>(raw: unknown, userId: string): Kept<R> | null {
  if (!isObj(raw) || raw.v !== 2 || raw.userId !== userId || !isObj(raw.out) || !isObj(raw.base)) return null;
  const out: Record<string, R[]> = {}, base: Record<string, R> = {};
  for (const [id, list] of Object.entries(raw.out)) {
    const rows = (Array.isArray(list) ? list : [list]).filter((r): r is R => isRow(r) && r.id === id);
    if (rows.length) out[id] = rows;
  }
  for (const [id, r] of Object.entries(raw.base)) if (isRow(r) && r.id === id) base[id] = r as R;
  return { v: 2, userId, out, base };
}

/** The older of two server copies of one record (the one a change was made on first). */
export function olderBase<R extends KeptRow>(a: R | undefined, b: R | undefined): R | undefined {
  if (!a) return b;
  if (!b) return a;
  return (b.updated_at ?? "") < (a.updated_at ?? "") ? b : a;
}

/**
 * `prev` with the unsent copies `out` added: a copy already kept (same sealed text) is not added twice (its sends in
 * doubt are joined); any other copy is added after the ones there. `base` gives, per record, the server's copy the
 * change was made on; a base already kept stays (it is the older one). Another account's or unreadable `prev` is
 * never mixed in: the result is for `userId` only. null when there is nothing to keep.
 */
export function addKept<R extends KeptRow>(prev: unknown, userId: string, out: Record<string, R> | undefined, base: Record<string, R> | undefined): Kept<R> | null {
  const k = readKept<R>(prev, userId) ?? { v: 2 as const, userId, out: {}, base: {} };
  for (const [id, r] of Object.entries(out ?? {})) {
    if (!isRow(r) || r.id !== id) continue;
    const list = k.out[id] ?? (k.out[id] = []);
    const i = list.findIndex((x) => same(x, r));
    if (i < 0) list.push(r);
    else list[i] = { ...list[i], sent: union(list[i].sent, r.sent), past: union(list[i].past, r.past) };
    const b = base?.[id];
    if (isRow(b) && b.id === id && !k.base[id]) k.base[id] = b;
  }
  for (const id of Object.keys(k.base)) if (!k.out[id]) delete k.base[id];
  return Object.keys(k.out).length ? k : null;
}

/** `kept` without the copies a sign in took back (`used`: per record, the sealed texts now in its outbox). Copies added
 *  after it read them (a late save, another page) stay for the next time. null when nothing is left. */
export function takeKept<R extends KeptRow>(raw: unknown, userId: string, used: Record<string, string[]>): Kept<R> | null {
  const k = readKept<R>(raw, userId);
  if (!k) return null;
  for (const [id, cts] of Object.entries(used)) {
    const left = (k.out[id] ?? []).filter((r) => !cts.includes(r.ct));
    if (left.length) k.out[id] = left;
    else { delete k.out[id]; delete k.base[id]; }
  }
  return Object.keys(k.out).length ? k : null;
}

/** The distinct copies among `rows` (same sealed text and deleted flag counted once), in order; sends joined. */
export function distinctCopies<R extends KeptRow>(rows: R[]): R[] {
  const list: R[] = [];
  for (const r of rows) {
    const i = list.findIndex((x) => same(x, r));
    if (i < 0) list.push(r);
    else list[i] = { ...list[i], sent: union(list[i].sent, r.sent), past: union(list[i].past, r.past) };
  }
  return list;
}

/** Every send still in doubt and every settled one across `rows` (core/keepedits.ts markSent, settleSent). */
export function joinedSends(rows: KeptRow[]): { sent?: string[]; past?: string[] } {
  let sent: string[] | undefined, past: string[] | undefined;
  for (const r of rows) { sent = union(sent, r.sent); past = union(past, r.past); }
  return { ...(sent ? { sent } : {}), ...(past ? { past } : {}) };
}

/**
 * Master 1.89 review fix 2 (Astra High 3): one page's save of the account's outbox, entry by entry, against what the disk
 * holds now (`stored`, read in the same transaction). `mine`: this page's unsent copies. `known`: per record, the sealed
 * copy this page last saw on the disk (written or read by it). Every copy of this page is written. A record this page no
 * longer holds is removed only when the disk still holds exactly the copy this page knew (one it sent and saw confirmed,
 * or dropped on purpose): a copy another page saved, a record this page never held, is never removed because this page
 * lacks it. A record both pages changed (the disk holds another page's copy, not the one this page knew) keeps this
 * page's copy here and gives the other one back as `theirs`, to keep with the kept changes (never overwritten unseen).
 */
/** keyOf (1.93 Grace, design R1): how a stored row is matched to what this page last saw (`known`); by default its sealed
 *  text, in Grace a fingerprint that also covers its base, deletion and pending flags. */
export function mergeOut<R extends KeptRow>(stored: Record<string, R> | undefined, mine: Record<string, R>, known: ReadonlyMap<string, string>, keyOf: (r: R) => string = (r) => r.ct): { next: Record<string, R>; theirs: Record<string, R>; same: boolean } {
  const next: Record<string, R> = { ...mine }, theirs: Record<string, R> = {};
  let same = true;
  for (const [id, r] of Object.entries(stored ?? {})) {
    if (!isRow(r) || r.id !== id) continue;
    const m = mine[id];
    if (m) { if (r.ct !== m.ct && keyOf(r) !== known.get(id)) theirs[id] = r; continue; }
    if (known.get(id) === keyOf(r)) continue;   // this page held exactly this copy and is done with it
    next[id] = r; same = false;             // another page's: stays
  }
  return { next, theirs, same };
}
