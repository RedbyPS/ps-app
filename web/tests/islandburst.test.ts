import assert from "node:assert/strict";
import { burstFrames, visibleBurstBox } from "../src/core/islandburst.ts";
import { cleanSpot, spotBox } from "../src/core/islandclear.ts";

const viewport = { width: 1200, height: 800 };
const box = (x: number, y: number) => visibleBurstBox(spotBox(cleanSpot({ x, y, w: 200, h: 40, vw: 1500, vh: 1000 }), viewport.width), viewport.width, viewport.height);
const windowBox = { left: 24, top: 18, width: 1152, height: 760 };
const opening = box(650, -8)!;
const moved = box(1180, 760)!;
assert.deepEqual(opening, { left: 520, top: -6.4, width: 160, height: 32 });
assert.deepEqual(moved, { left: 944, top: 608, width: 160, height: 32 });
assert.equal(box(1500, 120), null, "island on the next screen");
assert.equal(box(640, -50), null, "island fully above the viewport");
assert.equal(visibleBurstBox(null, viewport.width, viewport.height), null);

const expand = burstFrames(windowBox, opening, "in");
const fold = burstFrames(windowBox, moved, "out");
assert.equal(expand[0].transform, "translate(496.00px, -24.40px) scale(0.1389, 0.0421)");
assert.equal(fold[0].transform, expand.at(-1)!.transform);
assert.equal(fold.at(-1)!.transform, "translate(920.00px, 590.00px) scale(0.1389, 0.0421)");
assert.deepEqual(fold.map((frame) => frame.offset), expand.map((frame) => frame.offset));
console.log("island burst: zoomed geometry, edge and display fallbacks, and moved fold target passed");
