// Where the switch sits: under the left column, 20 px from the bottom edge (about what the logo has over it). The old design's left column
// ends higher to make that room, only in a build with the switch (mac.css, html[data-mm-room]). Both designs ask with the same panels, so
// it is at the same spot in both. A panel someone placed there makes it step aside along the bottom, never on top of the panel. Pure.
export type Box = { left: number; top: number; right: number; bottom: number };
export const SWITCH_H = 24, SWITCH_LEFT = 24, SWITCH_B = 20, GAP = 8;
/** `boxes`: what someone placed on the screen. col: how wide the side columns are. bottom: 20, or 0 in the strip along the very edge, which
 *  no column ever fills. free: false when there was no room anywhere (it then lies under the panel). */
export function switchSpot(vw: number, vh: number, w: number, boxes: readonly Box[], col = 300): { left: number; bottom: number; free: boolean } {
  const fits = (from: number, to: number, bottom: number): { left: number; bottom: number; free: boolean } | null => {
    const top = vh - bottom - SWITCH_H, inWay = boxes.filter((b) => b.right > b.left && b.bottom > top + 1 && b.top < vh - bottom - 1);
    for (let x = from; x + w <= to;) {
      const hit = inWay.filter((b) => b.left < x + w + GAP / 2 && b.right > x - GAP / 2);
      if (!hit.length) return { left: x, bottom, free: true };
      x = Math.ceil(Math.max(...hit.map((b) => b.right)) + GAP);
    }
    return null;
  };
  const c = Math.max(col, w), under = SWITCH_LEFT + c;
  // Its own place, then the strip along the edge: under the left column, under the right one, anywhere.
  return fits(SWITCH_LEFT, under, SWITCH_B) ?? fits(SWITCH_LEFT, under, 0) ?? fits(vw - under, vw - SWITCH_LEFT, 0) ?? fits(SWITCH_LEFT, vw - SWITCH_LEFT, 0) ?? { left: SWITCH_LEFT, bottom: SWITCH_B, free: false };
}
