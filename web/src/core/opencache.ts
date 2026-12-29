// Master 1.80 (gos-perf, the developer: the phone app "logs in a bit slow"): opening the vault decrypted every record one after
// another (one WebCrypto call, then wait, then the next), and every sync that changed anything decrypted the whole vault
// again the same way. Two small pieces make that cheaper without changing what is decrypted or how:
//  - OpenCache: what a record's sealed copy opened to, kept IN MEMORY ONLY next to the documents that already hold the
//    same plaintext, so a rebuild after a sync opens only the records whose sealed copy changed. An entry is used only
//    for the exact same sealed text, the same workspace and the very same key object; the vault clears it on lock.
//    Nothing new is ever written to disk, and nothing is decrypted that was not before.
//  - mapPool: runs the decrypts a few at a time (the browser does WebCrypto on its own threads), results in input order.
// Plain code with no browser or Supabase imports, so tests/opencache.test.ts runs it as is.

export type Opened = { kind: string; data: unknown };

export class OpenCache<K extends object> {
  private m = new Map<string, { ct: string; ws: string | null; key: K; v: Opened }>();
  /** The opened copy of record `id`, only if it was opened from this exact `ct` in workspace `ws` with this `key`. */
  get(id: string, ct: string, ws: string | null, key: K): Opened | undefined {
    const e = this.m.get(id);
    return e && e.ct === ct && e.ws === ws && e.key === key ? e.v : undefined;
  }
  set(id: string, ct: string, ws: string | null, key: K, v: Opened) { this.m.set(id, { ct, ws, key, v }); }
  /** Drops every record not in `ids` (records gone from the vault keep no plaintext here). */
  keepOnly(ids: ReadonlySet<string>) { for (const id of [...this.m.keys()]) if (!ids.has(id)) this.m.delete(id); }
  clear() { this.m.clear(); }
  get size() { return this.m.size; }
}

/** fn over every item, at most `limit` at once; the answers come back in the order of `items`. A throw rejects the whole
 *  run, as a plain loop would (the vault's own fn never throws: a record that does not open answers null). */
export async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  const n = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  await Promise.all(Array.from({ length: n }, lane));
  return out;
}

/** The earlier document object when nothing about it changed, so lists and rows that compare by identity do not draw
 *  again after every sync. Otherwise the new one. */
export function sameDoc<D extends { ws?: unknown; kind?: unknown; data?: unknown; author?: unknown; updatedAt?: unknown; pending?: unknown }>(prev: D | undefined, next: D): D {
  if (!prev) return next;
  return prev.ws === next.ws && prev.kind === next.kind && prev.data === next.data && prev.author === next.author &&
    prev.updatedAt === next.updatedAt && prev.pending === next.pending ? prev : next;
}
