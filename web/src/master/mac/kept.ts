// "Keep on screen" and "Put away" in the side pane. They belong to the new design alone: kept on this Mac (localStorage), laid over
// the person's own panel places only while the new design shows. The layout record (core/tablayout.ts) is not touched, so the old
// design keeps every panel exactly where it was. The moment someone moves that panel in Edit mode, for both designs, their move counts.
import { cleanLayout, type SlotPos, type TabLayout } from "../../core/tablayout.ts";

/** pos: where the pane put it, or null (back in the pane). was: the panel's own place at that moment; another one now means it was moved since. */
export type Kept = Record<string, { pos: SlotPos | null; was: string }>;
const KEY = "mac.kept", IDS = ["meetings", "mail", "clocks", "screentime"];
const placeOf = (l: TabLayout, id: string) => JSON.stringify(l.pos[id] ?? null);

export function cleanKept(v: unknown): Kept {
  const out: Kept = {};
  if (!v || typeof v !== "object") return out;
  for (const id of IDS) {
    const k = (v as Record<string, { pos?: unknown; was?: unknown } | undefined>)[id];
    if (!k || typeof k !== "object" || typeof k.was !== "string" || k.was.length > 200) continue;
    const pos = k.pos === null ? null : cleanLayout({ pos: { [id]: k.pos } }).pos[id];
    if (pos !== undefined) out[id] = { pos, was: k.was };
  }
  return out;
}
/** The places the new design draws. The same object when nothing is kept. */
export function withKept(l: TabLayout, kept: Kept): TabLayout {
  let pos: Record<string, SlotPos> | null = null;
  for (const [id, k] of Object.entries(kept)) {
    if (k.was !== placeOf(l, id)) continue;
    pos ??= { ...l.pos };
    if (k.pos) pos[id] = k.pos; else delete pos[id];
  }
  return pos ? { ...l, pos } : l;
}
/** Is this panel on the screen because the pane put it there (and not because someone placed it in Edit mode)? */
export const paneKept = (kept: Kept, l: TabLayout, id: string): boolean => !!kept[id]?.pos && kept[id].was === placeOf(l, id);
export function keepAt(kept: Kept, l: TabLayout, id: string, pos: SlotPos | null): Kept {
  const next = { ...kept };
  if (!pos && !l.pos[id]) delete next[id]; else next[id] = { pos, was: placeOf(l, id) };
  return next;
}

const load = (): Kept => { try { return cleanKept(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { return {}; } };
let now: Kept | null = null;
const subs = new Set<() => void>();
export const keptNow = (): Kept => (now ??= load());
export const onKept = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function setKept(next: Kept) {
  now = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* for as long as the app is open */ }
  subs.forEach((f) => f());
}
