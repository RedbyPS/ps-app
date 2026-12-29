// 24 Dec 2026: while the list is kept (Keep overlay, Hover mode) the Mac app lets a click through to the app behind, except on
// the areas the page sends it (TaskMap.tsx sendRects). The new design's own parts were not among them: a click on the menu went
// to the app behind. Every part Hover mode lights must be an area too, and the sheets behind them must go with the words.
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../src/views/TaskMap.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/master/mac/mac.css", import.meta.url), "utf8");
let bad = 0;
const ok = (n: string, v: boolean) => { console.log(`${v ? "ok" : "FAIL"} - ${n}`); if (!v) bad++; };
const fn = src.slice(src.indexOf("function sendRects()")), areas = fn.slice(fn.indexOf("const sel ="), fn.indexOf("const band"));
const lights = /const light = [\s\S]*?closest\?\.\("([^"]+)"\)/.exec(src)?.[1].split(",").map((s) => s.trim()) ?? [];
ok("Hover mode lights the new design's parts", lights.filter((s) => s.startsWith(".mm-")).length >= 4);
for (const s of lights) ok(`${s} takes the mouse while the list is kept`, areas.includes(`${s},`) || areas.includes(`${s}"`));
ok("the sheet behind the list goes in Hover mode", /\.tm-hovermode[^{]*\.tm-inner:not\(:has\(\[data-hm\][^{]*\{ background-color: transparent; \}/.test(css));
ok("the menu's sheet goes when the mouse is over the app behind", /\.tm-hovermode\[data-mouse-out\] \.mm-sheet[^{]*\{ opacity: 0; \}/.test(css));
ok("before his layout is there the bare panels are hidden", /:not\(:has\(\.ed-slot\)\)[^{]*\.tm-side > \*[^{]*\{ visibility: hidden/.test(css));
console.log(bad ? `${bad} failed` : "all ok");
process.exit(bad ? 1 : 0);
