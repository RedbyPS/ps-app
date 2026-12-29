// Master 1.80 (the developer, 1 Dec 2026: polished animations on every row in the CRM): one small set of row effects and sounds for the
// Clients screen's tasks, project steps, stages (StageLine.tsx) and files and activity (ProjectFiles.tsx).
//  - entry: a row that appears after the list first drew (added here, or arriving from another device) slides in once. Rows
//    already there never replay: a sync or a timer tick redraws them with the same ids, so nothing new is seen.
//  - edit and expand: a soft glass chime opening, a falling note closing, a light flash when an edit is saved.
//  - completion: the check pops and the row glows once; unticking ticks softly.
//  - removal: the row fades and folds away, then the save runs (a click never waits on a long animation: 220 ms).
// Transforms, opacity and height on the row itself only, so hit targets around it never move while it plays. Reduced motion:
// no movement, a short fade at most. Sounds are the named ones the Mac already plays (ps-mac Sources/Sfx.swift), at the list's
// volume (mute is 0), silent under Do Not Disturb (ui/sfx.ts fxSfx).
// Nothing here reads or sends anything about 1Password or Signal.
import { useLayoutEffect, useRef, type RefObject } from "react";
import { EDIT_SOUNDS } from "../core/editsounds";
import { TZ_TONES } from "../core/tzfocus";
import { fxSfx } from "../ui/sfx";
import { playTaskTick } from "../ui/ticksfx";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(.22,1,.36,1)";

export type CrmSound = "add" | "remove" | "open" | "close" | "save" | "done" | "undone";
export function crmSound(kind: CrmSound, key: string | null = null) {
  switch (kind) {
    case "add": return fxSfx("edit-page-add", EDIT_SOUNDS["edit-page-add"]);
    case "remove": return fxSfx("edit-page-remove", EDIT_SOUNDS["edit-page-remove"]);
    case "open": return fxSfx("tz-open", TZ_TONES.open);
    case "close": return fxSfx("tz-back", TZ_TONES.back);
    case "save": return fxSfx("edit-save", EDIT_SOUNDS["edit-save"]);
    case "done": { playTaskTick(key); return; }   // Master 1.87: the Tab list's tick sound, the one setting (ui/ticksfx.ts)
    case "undone": playTaskTick(key, { undo: true }); return fxSfx("edit-tick", EDIT_SOUNDS["edit-tick"]);
  }
}

/** The row element for `id` inside `root` (rows carry data-fx). */
export function rowEl(root: HTMLElement | null | undefined, id: string): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`[data-fx="${CSS.escape(id)}"]`) ?? null;
}

/** The rows that come in now: ids not in the list the last time it drew. None on the first draw (the list is just showing), none
 *  when the ids are the same (a sync, a timer tick), and none when the whole list is new (another project opened). */
export function entering(prev: ReadonlySet<string> | null, ids: readonly string[]): string[] {
  if (!prev) return [];
  const fresh = ids.filter((id) => !prev.has(id));
  return fresh.length === ids.length && ids.length > 3 ? [] : fresh;
}

/** Entry once: rows whose ids were not in the list the last time it drew slide in. The first draw only learns the ids. */
export function useRowEntry(root: RefObject<HTMLElement | null>, ids: readonly string[], opts: { sound?: boolean } = {}) {
  const known = useRef<Set<string> | null>(null);
  const key = ids.join("|");
  useLayoutEffect(() => {
    const fresh = entering(known.current, ids);
    known.current = new Set(ids);
    let any = false;
    fresh.forEach((id, i) => {
      const el = rowEl(root.current, id);
      if (!el) return;
      any = true;
      if (reduced()) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 }); return; }
      el.animate([{ opacity: 0, transform: "translateY(8px) scale(.98)", filter: "blur(2px)" }, { opacity: 1, transform: "none", filter: "none" }],
        { duration: 340, delay: i * 45, easing: EASE, fill: "backwards" });
    });
    if (any && opts.sound) crmSound("add");
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** A tick: the check pops and the row glows (done), or a soft tick (undone). */
export function fxTick(row: HTMLElement | null, done: boolean) {
  crmSound(done ? "done" : "undone", row?.dataset.fx ?? null);
  if (!row || reduced()) return;
  const ck = row.querySelector<HTMLElement>(".clw-ck");
  ck?.animate([{ transform: "scale(1)" }, { transform: `scale(${done ? 1.22 : 0.86})` }, { transform: "scale(1)" }], { duration: 300, easing: EASE });
  if (done) row.animate([{ backgroundColor: "color-mix(in srgb, var(--clw-acc) 18%, transparent)" }, { backgroundColor: "transparent" }], { duration: 650, easing: "ease-out" });
}

/** An edit saved: a light flash on the row and two soft notes. */
export function fxSaved(row: HTMLElement | null) {
  crmSound("save");
  if (!row || reduced()) return;
  row.animate([{ boxShadow: "inset 0 0 0 1.5px color-mix(in srgb, var(--clw-acc) 70%, transparent)" }, { boxShadow: "inset 0 0 0 1.5px transparent" }], { duration: 700, easing: "ease-out" });
}

/** Removal: the row fades and folds away, then `then` runs (also when the row is not on screen). `then` gets `restore`, which
 *  brings the row back when the save failed (the caller says why). */
export function fxLeave(row: HTMLElement | null, then: (restore: () => void) => void, o: { fold?: boolean } = {}) {
  crmSound("remove");
  if (!row || reduced()) { then(() => {}); return; }
  const h = row.getBoundingClientRect().height;
  row.style.pointerEvents = "none";
  // fold false (a stage on the line, sized by its neighbours): it only fades and shrinks where it stands.
  const a = row.animate(o.fold === false ? [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.9)" }] : [
    { opacity: 1, transform: "none", height: `${h}px`, overflow: "hidden" },
    { opacity: 0, transform: "translateX(14px) scale(.98)", height: `${h}px`, offset: 0.55, overflow: "hidden" },
    { opacity: 0, transform: "translateX(14px) scale(.98)", height: "0px", paddingTop: "0px", paddingBottom: "0px", overflow: "hidden" },
  ], { duration: 220, easing: EASE, fill: "forwards" });
  let back = false;
  const restore = () => { if (back) return; back = true; a.cancel(); row.style.pointerEvents = ""; row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 }); };
  // Still on screen a few seconds later (the Mac's Tab list sends the save to the main page, which may have refused it): back.
  window.setTimeout(() => { if (row.isConnected) restore(); }, 4000);
  let ran = false;
  const go = () => { if (ran) return; ran = true; then(restore); };
  a.onfinish = go;
  window.setTimeout(go, 400);   // never stuck behind an animation that did not finish
}
