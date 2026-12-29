// One place for all his devices (29 Dec 2026): which design each kind of device shows, New or Old, in one small synced field,
// settings.designs: kind -> { v, t }, t being when it was chosen, on the vault's clock. The rules:
//  - Each device keeps its own choice itself and starts with that, also without a network. The field only carries the word.
//  - The newer word wins, per kind. What a device has followed or chosen, and when, it notes; a word that is not newer changes nothing, so
//    an old copy of the settings can never turn a design back.
//  - A device without a choice says so once (t 1), so the list shows only kinds that know the switch; any real choice is newer.
//  - 1.93 does not know the field: it keeps it and does nothing with it.
// Pure. src/designsync.ts runs it; tests/designs.test.ts.
/** The one switch for the common place. false: no lines for other devices in Settings, and no device follows a word. Each still says its own
 *  design, because Edit on the Mac draws a phone in the design that phone has. */
export const COMMON_PLACE: boolean = false;
export type DesignKind = "mac" | "gos" | "ios";
export type DesignWord = { v: "new" | "old"; t: number };
export const DESIGN_KINDS: DesignKind[] = ["mac", "gos", "ios"];
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
export const cleanWord = (v: unknown): DesignWord | null => { const o = obj(v); return (o.v === "new" || o.v === "old") && typeof o.t === "number" && Number.isFinite(o.t) && o.t > 0 ? { v: o.v, t: o.t } : null; };
export const wordOf = (designs: unknown, k: DesignKind): DesignWord | null => cleanWord(obj(designs)[k]);
const newer = (a: DesignWord, b: DesignWord) => a.t > b.t || (a.t === b.t && a.v > b.v);   // the same moment: the same answer on every device

/** Two copies of the field: per kind the newer word. A kind only a later version knows is kept. Null: neither has any. */
export function mergeDesigns(local: unknown, remote: unknown): Record<string, DesignWord> | null {
  const a = obj(local), b = obj(remote), out: Record<string, DesignWord> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const x = cleanWord(a[k]), y = cleanWord(b[k]), w = x && y ? (newer(y, x) ? y : x) : x ?? y; if (w) out[k] = w; }
  return Object.keys(out).length ? out : null;
}
/** A choice made now, for any kind: always newer than the word it replaces, whatever the clocks say. */
export const chooseDesign = (designs: unknown, k: DesignKind, v: "new" | "old", now: number): Record<string, DesignWord> => ({ ...mergeDesigns(designs, null), [k]: { v, t: Math.max(now, (wordOf(designs, k)?.t ?? 0) + 1) } });
export const cleanDesignOp = (v: unknown): { k: DesignKind; v: "new" | "old" } | null => { const o = obj(v); return DESIGN_KINDS.includes(o.k as DesignKind) && (o.v === "new" || o.v === "old") ? { k: o.k as DesignKind, v: o.v } : null; };

/** What this device does now. on: what it shows or is about to (true new). own: what it noted last. word: the field's word for its kind.
 *  note: keep this as its own. follow: take that design. write: put this into the field. */
export function designStep(o: { on: boolean; own: DesignWord | null; word: DesignWord | null; now: number }): { note?: DesignWord; follow?: DesignWord; write?: DesignWord } {
  const v = o.on ? "new" : "old", word = o.word;
  // Chosen here since the last note (the switch, or before the field existed): a word of its own, now.
  if (word && word.v === v && word.t > (o.own?.t ?? 0)) return { note: word };   // it shows what the newest word says already
  const chosen = o.own ? o.own.v !== v : v === "old";
  const own = chosen ? { v, t: Math.max(o.now, (o.own?.t ?? 0) + 1, (word?.t ?? 0) + 1) } as DesignWord : o.own;
  if (own && word && newer(word, own) || !own && word) return { follow: word };
  if (!own) return { note: { v: "new", t: 1 }, write: { v: "new", t: 1 } };
  return { ...(chosen ? { note: own } : {}), ...(!word || newer(own, word) ? { write: own } : {}) };
}
