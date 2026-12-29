// Which way moving from page to page feels (core/pageflow.ts). From 2.00 it is the slide ("wave") with the new Mac design, and V1.58's
// ("today") with the old one. VITE_MASTER_PAGES names another one for a build, "today" keeps V1.58's. Mac only, nothing is saved.
import { useSyncExternalStore } from "react";
import { isPageWay, type PageWay } from "./core/pageflow";
import { macDesign, onMacDesign } from "./master/mac/on";

const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const WAY: PageWay = env.MODE !== "ps" ? "today" : isPageWay(env.VITE_MASTER_PAGES) ? env.VITE_MASTER_PAGES : "wave";
export const pageWay = (): PageWay => (macDesign() ? WAY : "today");
export const usePageWay = (): PageWay => useSyncExternalStore(onMacDesign, pageWay);

// ---------- while a page moves, new data waits ----------
// The app's main page sends the list everything it shows whenever anything changed, and drawing that takes several frames. In the middle of
// a move it waits: only the newest is kept, and it is drawn once the page stands still. A page held half way longer than HOLD_MAX_MS gets it.
export const HOLD_MAX_MS = 3000;
let moving = false, waits: (() => void) | null = null, cap = 0;
const give = () => { globalThis.clearTimeout(cap); cap = 0; const w = waits; waits = null; w?.(); };
export const pageMoving = () => moving;
export function setPageMoving(on: boolean) { if (moving === on) return; moving = on; if (!on && waits) globalThis.setTimeout(() => { if (!moving) give(); }, 80); }
/** Locked, or shown: what waited is out of date and would draw the open list again. */
export function dropWaiting() { waits = null; globalThis.clearTimeout(cap); cap = 0; }
/** true: it waits (run is called later, unless something newer comes). false: nothing moves, go ahead. */
export function holdWhileMoving(run: () => void): boolean {
  if (!moving) { waits = null; return false; }
  waits = run;
  if (!cap) cap = globalThis.setTimeout(() => { const was = moving; moving = false; give(); moving = was; }, HOLD_MAX_MS) as unknown as number;
  return true;
}
