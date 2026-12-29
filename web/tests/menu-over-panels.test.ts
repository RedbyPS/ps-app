// Run: node --experimental-strip-types tests/menu-over-panels.test.ts
// Master 1.83 (Jan: "I can't see anything that is in the hamburger menu because of the client emails"). The top right row
// (.tm-tr, the menu and its pop-ups) and the side columns (.tm-side, .tm-left, .tm-right) are sibling layers in the Tab
// list. A column comes up to 5 when it holds a panel moved in Edit mode, and the right column comes after the row in
// the page, so at the same 5 the Client emails card was drawn over the open menu. This checks, over every style sheet,
// that while the menu or a pop-up of the row is open the row is above every level a column can reach, and that the
// closed row stays where it was (the card is not pushed under anything while the menu is shut).
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const root = new URL("../src/", import.meta.url).pathname;
const sheets: [string, string][] = [];
(function walk(dir: string) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith(".css")) sheets.push([p.slice(root.length), readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")]);
  }
})(root);
/** Every rule as [file, selector, z-index]. */
const rules: [string, string, number][] = [];
for (const [f, css] of sheets) {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const z = /(?:^|;)\s*z-index:\s*(\d+)/.exec(m[2]);
    if (z) rules.push([f, m[1].trim(), Number(z[1])]);
  }
}
const parts = (sel: string) => sel.split(/,(?![^()]*\))/).map((s) => s.trim());
const open = rules.filter(([, sel]) => parts(sel).some((p) => /\.tm-tr:has\([^)]*\.tm-menu-pop/.test(p)));

ok("one rule lifts the top right row while its menu is open", () => {
  assert.equal(open.length, 1, "the open-menu rule");
  const sel = open[0][1];
  for (const k of [".tm-menu-pop", ".tm-pop", ".hover-pop.open", "[aria-expanded=\"true\"]"]) assert.ok(sel.includes(k), k);
});

ok("the open row is above every level a side column can reach", () => {
  const z = open[0][2];
  const columns = rules.filter(([, sel]) => parts(sel).some((p) => /\.tm-(side|left|right)(?=[^\w-]|$)[^ >]*$/.test(p.replace(/:has\([^)]*\)/g, ""))));
  assert.ok(columns.length >= 4, `found the column rules (${columns.length})`);
  for (const [f, sel, cz] of columns) assert.ok(z > cz, `${f}: ${sel} (${cz}) must stay under the open menu (${z})`);
});

ok("the open row wins over the Edit mode rules for the same row (more specific)", () => {
  // .tm-overlay.ed-able .tm-tr:has(.ed-moved) is 0,4,0; the open rule must be more than that so file order never matters.
  const sel = parts(open[0][1]).find((p) => p.includes(".tm-menu-pop"))!;
  const head = sel.replace(/:has\(.*\)$/, "");
  const classes = (head.match(/\.[\w-]+/g) || []).length;
  assert.ok(classes + 2 > 4, `specificity of ${sel}`);   // + the most specific :has() argument, .hover-pop.open
});

ok("closed, the row is at its old level, so a panel under it still works as before", () => {
  const base = rules.find(([f, sel]) => f === "views/taskmap.css" && sel === ".tm-tr");
  assert.equal(base?.[2], 5);
  // (html[data-mm] is the new Mac design, off by default: there the row holds the open Screen time pane, src/master/mac/mac.css.)
  // The lift only ever comes with something open: no rule lifts .tm-tr over the columns without a :has().
  for (const [, sel, z] of rules) for (const p of parts(sel)) if (!p.includes("html[data-mm]") && /\.tm-tr(?=[^\w-]|$)/.test(p) && !/\.tm-tr[\w.-]*:has\(/.test(p) && /\.tm-tr$/.test(p)) assert.ok(z <= 5, `${sel} ${z}`);
});

const DASH = new RegExp("[" + String.fromCharCode(0x2013, 0x2014) + "]");
ok("no em or en dashes in the changed files", () => {
  assert.doesNotMatch(readFileSync(join(root, "views/taskmap.css"), "utf8"), DASH);
  assert.doesNotMatch(readFileSync(new URL(import.meta.url).pathname, "utf8"), DASH);
});

console.log(`menu-over-panels: ${n} passed`);
