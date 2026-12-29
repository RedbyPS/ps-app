import { feature } from "../core/features";
import { ISLAND_BURST_SOUNDS, visibleBurstBox, type BurstDirection } from "../core/islandburst";
import { MASTER_MAC, masterOverlayShown, masterPost } from "../master";
import { islandBurst } from "../ui/islandburst";
import { islandBox } from "../ui/islandspot";
import { fxSfx } from "../ui/sfx";

/** Use the live native shape for each direction. Moving or hiding the island while Settings is up can change the fold target. */
export function settingsIslandBurst(win: HTMLElement, dim: HTMLElement | null, dir: BurstDirection, body: string): Promise<boolean> | null {
  if (!MASTER_MAC || !masterOverlayShown() || !feature("island-moments") || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const box = visibleBurstBox(islandBox(), window.innerWidth, window.innerHeight);
  if (!box || typeof win.animate !== "function") return null;
  const sound = dir === "in" ? "am-open" : "am-close";
  fxSfx(sound, ISLAND_BURST_SOUNDS[sound]);
  if (dir === "in") masterPost({ type: "island:windowMoment", op: "out" });
  win.parentElement?.setAttribute("data-island-burst", "");
  return islandBurst(win, box, dim, dir, { body, tint: ".island-burst-tint" });
}

/** Only a completed fold can pulse the island. Its native handler also checks the current screen and visibility. */
export function settingsFolded(): void {
  if (masterOverlayShown()) masterPost({ type: "island:windowMoment", op: "back" });
}
