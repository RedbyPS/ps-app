// Do two builds have the same styles in the same order, apart from rules only the second one has? node scripts/css-order.mjs <old.css...> -- <new.css...>
// The order decides between two rules of the same weight, so a new import can change an old screen without touching it.
import { readFileSync } from "node:fs";
const at = process.argv.indexOf("--"), read = (l) => l.map((f) => readFileSync(f, "utf8")).join("\n");
const rules = (css) => { const out = []; let d = 0, s = 0; for (let i = 0; i < css.length; i++) { if (css[i] === "{") d++; else if (css[i] === "}" && --d === 0) { out.push(css.slice(s, i + 1).trim()); s = i + 1; } } return out; };
const a = rules(read(process.argv.slice(2, at))), b = rules(read(process.argv.slice(at + 1)));
let j = 0; const added = [], missing = [];
for (const r of a) { let k = j; while (k < b.length && b[k] !== r) k++; if (k === b.length) { missing.push(r); continue; } added.push(...b.slice(j, k)); j = k + 1; }
added.push(...b.slice(j));
console.log(`${a.length} old rules, ${b.length} new; not found in order: ${missing.length}; only in the new one: ${added.length}`);
for (const m of missing.slice(0, 8)) console.log("  moved or gone:", m.slice(0, 120));
const stray = added.filter((r) => !/\.ns\b|\.ns-|ns-/.test(r)); console.log(`added rules that are not the new Settings' own: ${stray.length}`); for (const m of stray.slice(0, 8)) console.log("  ", m.slice(0, 140));
process.exit(missing.length || stray.length ? 1 : 0);
