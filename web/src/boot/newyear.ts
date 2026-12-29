// The New Year start-up on the phones: is it in this build, which scene does this start get, and the one mark that is kept on this
// device (24 Dec 2026). The rule is core/newyear.ts, the drawing newyear-scene.js, who plays it snow.ts. The Mac has its own half
// (ps-mac NewYear.swift).
//  - ONE switch: on by itself from version 1.94 (ps-version.json), VITE_NEW_YEAR=1 for an earlier one, VITE_NEW_YEAR=0 takes it away.
//    Off, every start is exactly what it was, and nothing is read or kept.
//  - The mark is written BEFORE the scene is shown, so two starts at once cannot both be the first. A start that ends without having
//    shown it gives the mark back. A full disk or a blocked storage: it may come again, and never stops a start.
//  - To try it before 1 January: a build with VITE_NEW_YEAR_TRY=1 plays it at every start, and takes ?newyear=full, short or none.
//    A published build has not one line of that.
import { nyAdd, nyDay, nyDrop, nyRead, nyScene, type NyScene } from "../core/newyear.ts";
declare const __MASTER_VERSION__: { name: string } | undefined;
const env = ((import.meta as { env?: Record<string, string | undefined> }).env ?? {});
/** "V1.94" and later: the new design's own rule (gos/master/on.ts from194), written again because the phone page's very first files may not
 *  load any of the design's (tests/mobile.test.ts). tests/newyear-boot.test.ts checks that both always say the same. */
export const from194here = (name: string | undefined): boolean => { const m = /^V?(\d+)\.(\d+)/.exec(name ?? ""); return !!m && (Number(m[1]) > 1 || (Number(m[1]) === 1 && m[2].length === 2 && Number(m[2]) >= 94)); };
export const NEW_YEAR: boolean = env.VITE_NEW_YEAR ? env.VITE_NEW_YEAR === "1" : from194here(typeof __MASTER_VERSION__ === "undefined" ? undefined : __MASTER_VERSION__.name);
const TRY: boolean = import.meta.env ? import.meta.env.VITE_NEW_YEAR_TRY === "1" : false;   // written this way so a published build drops the lines behind it
const SEEN = "newyear.seen";

export interface NewYearStart { scene: NyScene; /** It was never on screen: the next start is the first one again. */ unseen(): void }
const NONE: NewYearStart = { scene: "none", unseen() {} };
/** Asked once per start. `on` and `now` are the tests' own. */
export function newYearStart(on = NEW_YEAR, now = Date.now()): NewYearStart {
  if (!on) return NONE;
  if (TRY) {
    const q = /[?&]newyear=(full|short|none)\b/.exec(location.search)?.[1] as NyScene | undefined;
    return { scene: q ?? "full", unseen() {} };
  }
  try {
    if (typeof location !== "undefined" && /[?&]rem=/.test(location.search)) return NONE;   // an iPhone opened from a reminder: straight to it
    const day = nyDay(now);
    let raw: string | null = null;
    try { raw = localStorage.getItem(SEEN); } catch { /* blocked: as if never seen */ }
    const scene = nyScene(day, nyRead(raw));
    if (scene === "none" || !day) return NONE;
    if (scene === "short") return { scene, unseen() {} };
    try { localStorage.setItem(SEEN, nyAdd(raw, day.y)); } catch { /* full: it may come again */ }
    return { scene, unseen() { try { localStorage.setItem(SEEN, nyDrop(localStorage.getItem(SEEN), day.y)); } catch { /* then the short one comes next */ } } };
  } catch { return NONE; }   // whatever goes wrong here, the start goes on with the snow
}

/** The only words of the scene, drawn by the page over it. leave: they go as the night starts to lift. */
export const NEW_YEAR_WORDS = "Happy New Year";
export function newYearWords(layer: HTMLElement, cover: number, soft: boolean): { leave(): void } {
  const pace = Math.min(2.4, Math.max(1, 2.3 / Math.max(cover, .1))), w = document.createElement("div");   // the scene's own pace (newyear-scene.js)
  w.textContent = NEW_YEAR_WORDS;
  w.style.cssText = "position:absolute;left:0;right:0;top:80%;text-align:center;pointer-events:none;color:#f4efe8;font:500 24px/1.2 -apple-system,system-ui,sans-serif;letter-spacing:-.01em;opacity:0";
  layer.append(w);
  w.animate([{ opacity: 0 }, { opacity: 1 }], { duration: soft ? 500 : 420 / pace, delay: soft ? 0 : 950 / pace, easing: "ease-out", fill: "forwards" });
  return { leave() { w.animate([{ opacity: getComputedStyle(w).opacity }, { opacity: 0 }], { duration: 260, easing: "ease-in", fill: "forwards" }); } };
}
