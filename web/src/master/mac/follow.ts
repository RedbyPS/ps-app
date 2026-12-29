// Another device of his said New or Old for the Mac (core/designs.ts): the Tab list takes it over, live, but never under his hands. Not while
// he edits pages, a page moves, something is dragged or pressed, or a box has the keyboard. Then it waits until the list opens or closes the
// next time. The main page only notes and tells (designsync.ts); this page is the one that knows what he is doing.
import { cleanWord, COMMON_PLACE, wordOf } from "../../core/designs";
import { settingsData } from "../../core/select";
import { vaultStore } from "../../core/vault";
import { masterOverlayShown, onOverlayShown } from "../../master";
import { pageMoving } from "../../pageway";
import { editingNow } from "../../views/EditMode";
import { MAC_SWITCH, macDesignWanted, setMacDesign } from "./on";

/** May the design change now? Pure, for the test. */
export const macCalm = (o: { editing: boolean; moving: boolean; held: boolean; dragging: boolean; typing: boolean }): boolean => !(o.editing || o.moving || o.held || o.dragging || o.typing);
let held = false, tried = 0, started = false;
const now = () => macCalm({ editing: editingNow(), moving: pageMoving(), held: held && masterOverlayShown(),
  dragging: document.documentElement.classList.contains("tm-dragging") || document.body.classList.contains("is-dragging") || !!document.querySelector(".tm-ghost, .dx-ghost, .ed-dragging, .tw-ghost"),
  typing: !!document.activeElement?.matches("textarea, [contenteditable=''], [contenteditable='true'], input:not([type='checkbox'], [type='radio'], [type='range'], [type='button'])") });
function look() {
  const s = vaultStore.get(), w = s.status === "unlocked" ? wordOf(settingsData(s).designs, "mac") : null;
  if (!w || w.t === tried || (w.v === "new") === macDesignWanted()) return;
  let own = null;   // what this Mac chose or followed last: the main page keeps it (designsync.ts), so it is read each time
  try { own = cleanWord(JSON.parse(localStorage.getItem("design.word") || "null")); } catch { /* nothing noted */ }
  if (own && own.t >= w.t) return;
  if (!now()) return;
  tried = w.t;
  setMacDesign(w.v === "new");
}
export function startMacFollow() {
  if (started || !MAC_SWITCH || !COMMON_PLACE) return;
  started = true;
  for (const [e, on] of [["pointerdown", true], ["pointerup", false], ["pointercancel", false], ["blur", false]] as const) window.addEventListener(e, () => { held = on; }, { capture: true, passive: true });
  vaultStore.subscribe(look); onOverlayShown(look);
}
