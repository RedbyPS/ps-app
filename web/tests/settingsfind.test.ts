// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/settingsfind.test.ts
// 2.00: the new search (core/settingsfind.ts), measured on everyday words. The first list (tests/settings-everyday.ts) was written down before
// the search was made, the second after it and measured once before anything was changed for it: 45 of 67 first, 52 in the first three.
import assert from "node:assert/strict";
import { findSettings, slips } from "../src/core/settingsfind.ts";
import { searchSettings, visibleTo, type Ctx } from "../src/core/settingsindex.ts";
import { ALL, entryOf } from "../src/core/settingsplaces.ts";
import { FIFTEEN, WORDS } from "./settings-everyday.ts";
import { FRESH } from "./settings-everyday2.ts";
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log("ok -", name); };
const on = { mail: true, mailCan: true, sr: true, pf: true, ck: true, te: true };
const MAC: Ctx = { red: false, where: "mac", ...on }, PHONE: Ctx = { red: false, where: "phone", shell: "gos", ...on };
const ids = (q: string, c = MAC) => findSettings(q, c).hits.map((h) => h.e.id);
const score = (list: typeof WORDS, f: (q: string, c: Ctx) => string[]) => { let first = 0, three = 0, none = 0; const miss: string[] = []; for (const w of list) { const h = f(w.q, w.on ? PHONE : MAC), i = h.findIndex((x) => w.want.includes(x)); if (i === 0) first++; if (i >= 0 && i < 3) three++; else miss.push(w.q); if (!h.length) none++; } return { first, three, none, miss }; };
ok("everyday words find their setting", () => {
  const a = score(WORDS, ids), b = score(FRESH, ids), old = score([...WORDS, ...FRESH], (q, c) => searchSettings(q, c).map((h) => h.e.id));
  console.log(`   first list, ${WORDS.length} words: ${a.first} first, ${a.three} in the first three, ${a.none} with nothing`); console.log(`   second list, ${FRESH.length} words: ${b.first} first, ${b.three} in the first three, ${b.none} with nothing (${b.miss.join(", ")})`);
  console.log(`   today's search, all ${WORDS.length + FRESH.length}: ${old.first} first, ${old.three} in the first three, ${old.none} with nothing`);
  assert.ok(a.first >= WORDS.length * 0.95 && a.none === 0); assert.ok(b.first >= FRESH.length * 0.8 && b.three >= FRESH.length * 0.87 && b.none <= 2);
});
ok("the fifteen things come first, on the Mac and on a phone", () => { for (const f of FIFTEEN) { assert.equal(ids(f.q)[0], f.id, f.q); assert.equal(ids(f.q, PHONE)[0], f.phone ?? f.id, `phone: ${f.q}`); } });
ok("every name finds its own setting among the first three, old names too", () => {
  const lost: string[] = [];
  for (const e of ALL) for (const [c, who] of [[MAC, "mac"], [PHONE, "phone"]] as const) if (visibleTo(e, c)) for (const name of new Set([entryOf(e.id)!.name, e.name])) { const h = ids(name, c).slice(0, 3); if (!h.some((x) => x === e.id || entryOf(x)!.name === name || ALL.find((y) => y.id === x)!.name === name)) lost.push(`${who} ${e.id} "${name}" -> ${h}`); }
  assert.deepEqual(lost, []);
});
ok("nothing for others shows up", () => { for (const q of ["invite", "claude access", "background", "sign in", "video"]) for (const id of ids(q)) assert.ok(!ALL.find((e) => e.id === id)!.red, id); for (const q of ["haptics", "widget", "vibration"]) assert.ok(!ids(q).some((x) => x.startsWith("phone-")), q); });
ok("empty, only small words, and nonsense", () => { assert.deepEqual(ids(""), []); assert.deepEqual(ids("  "), []); assert.deepEqual(ids("zzqxv"), []); assert.equal(findSettings("zzqxv", MAC).near, false); });
ok("a slip is forgiven and said; a right word is not called a guess", () => { assert.equal(findSettings("notifcations", MAC).near, true); assert.equal(findSettings("sound", MAC).near, false); assert.equal(slips("alarm", "alram", 1), 1); assert.equal(slips("sound", "south", 1), 2); });
ok("quick enough to follow the keys", () => { const t = performance.now(); for (let i = 0; i < 40; i++) ids("notifcatoins and sound"); const ms = (performance.now() - t) / 40; console.log(`   ${ms.toFixed(1)} ms a search`); assert.ok(ms < 40, `${ms} ms`); });
console.log(`settingsfind: ${n} passed`);
