// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/settingsplaces.test.ts
// 2.00: the new Settings' one list (core/settingsplaces.ts). Fails when a setting has no place, has two, is lost on a device, or names one that
// is not there; when a group has no plain line; and when an old door no longer opens where it should.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GROUPS, SETTINGS, visibleTo, type Ctx } from "../src/core/settingsindex.ts";
import { ALL, entryOf, EVERYDAY, EXTRA, GYM_AT, OLD_DOOR, OLD_OF, pageOf, placeById, PLACES, placesFor, rowOf, SHORT, spotOf, STAYS_OPEN, TWICE, VALUE_FROM } from "../src/core/settingsplaces.ts";
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log("ok -", name); };
const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
const all = { mail: true, mailCan: true, sr: true, pf: true, ck: true, te: true };
const CTX: [string, Ctx][] = [["The developer's Mac", { red: true, where: "mac", ...all }], ["a friend's Mac", { red: false, where: "mac", ...all }], ["a Mac with everything off", { red: false, where: "mac" }],
  ["GrapheneOS", { red: true, where: "phone", shell: "gos", ...all }], ["a friend's GrapheneOS", { red: false, where: "phone", shell: "gos" }], ["iPhone", { red: false, where: "phone", shell: "mweb", ...all }]];
const placed = PLACES.flatMap((p) => p.sections.flatMap((s) => s.rows.split(" ").map((r) => r.replace("~", ""))));
const ids = new Set(ALL.map((e) => e.id));
const LATER = new Set(["mac-design"]);   // in the index only of a build that has both Mac designs

ok("every setting has exactly one place, and every place names a real setting", () => {
  assert.deepEqual(TWICE, [], "stands twice");
  assert.equal(new Set(ALL.map((e) => e.id)).size, ALL.length, "an id twice");
  for (const id of placed) assert.ok(ids.has(id) || LATER.has(id), `${id} has a place but does not exist`);
  for (const e of ALL) assert.ok(spotOf(e.id), `${e.id} has no place`);
  for (const e of ALL) if (!placed.includes(e.id)) assert.ok(e.parent, `${e.id} stands nowhere itself and is inside nothing`);
});
ok("nothing is lost on any device: what a person could see before, is on a page or inside a row that is", () => {
  for (const [who, ctx] of CTX) {
    const there = new Set(PLACES.flatMap((p) => { const g = pageOf(p.id, ctx); return [...g.sections, ...g.rare].flatMap((s) => s.rows.map((e) => e.id)); }));
    for (const e of SETTINGS) if (visibleTo(e, ctx)) assert.ok(there.has(rowOf(e.id)), `${who}: ${e.id} was in Settings and is not any more`);
    for (const id of there) assert.ok(visibleTo(ALL.find((e) => e.id === id)!, ctx), `${who}: ${id} shows and should not`);
  }
});
ok("what is only for the developer stays only for the developer", () => {
  for (const [who, ctx] of CTX) if (!ctx.red) for (const p of PLACES) for (const s of [...pageOf(p.id, ctx).sections, ...pageOf(p.id, ctx).rare]) for (const e of s.rows) assert.ok(!e.red, `${who}: ${e.id}`);
  assert.deepEqual(EXTRA.filter((e) => e.red || e.notRed), []);
});
ok("eight groups at most, the same on every device, each with a plain name and a line that fits", () => {
  assert.ok(PLACES.length <= 8);
  for (const [who, ctx] of CTX) { const g = placesFor(ctx); assert.deepEqual(g.map((x) => x.place.id), PLACES.map((p) => p.id), who); for (const x of g) assert.ok(x.line.length >= 3 && x.line.length <= 30, `${who} ${x.place.id}: ${x.line}`); }
});
ok("a page starts with what is used most: no page has more than 22 rows before More, and none starts empty", () => {
  for (const [who, ctx] of CTX) for (const p of PLACES) { const g = pageOf(p.id, ctx), k = g.sections.reduce((a, s) => a + s.rows.length, 0); assert.ok(k > 0 && k <= 22, `${who} ${p.id}: ${k}`); }
});
ok("rows are short: a name of 48 letters and a line of 62 at most, no dashes, and the old names stay findable", () => {
  for (const id of placed) { const e = entryOf(id); if (!e) continue; assert.ok(e.name.length <= 48, `${id}: ${e.name}`); assert.ok(e.line.length <= 62, `${id}: ${e.line} (${e.line.length})`); }
  for (const f of ["core/settingsplaces.ts", "core/settingsfind.ts", "core/settingsback.ts", "master/settings/words.ts", "master/settings/Settings200.tsx", "master/settings/settings.css"]) assert.ok(!/[\u2013\u2014]/.test(src(f)), f);
  for (const id of [...Object.keys(SHORT), ...Object.keys(EVERYDAY), ...STAYS_OPEN, ...Object.keys(VALUE_FROM), ...Object.values(VALUE_FROM), ...Object.keys(GYM_AT)]) assert.ok(ids.has(id) || LATER.has(id), `${id} is named and does not exist`);
  for (const p of PLACES) { const names = p.sections.flatMap((s) => s.rows.split(" ")).map((r) => entryOf(r.replace("~", ""))).filter((e) => !!e && !e.shell && !e.notRed && !e.red).map((e) => e!.name); assert.equal(new Set(names).size, names.length, `${p.id}: two rows with one name`); }
});
ok("every old door opens a page that has something, on the setting it was about", () => {
  for (const g of GROUPS) { const d = OLD_DOOR[g.id]; assert.ok(d, g.id); if (d.section) assert.ok(placeById(d.place).sections.some((s) => s.id === d.section), `${g.id}: ${d.section}`); if (d.row) assert.equal(spotOf(d.row)!.place, d.place, g.id);
    for (const e of SETTINGS.filter((x) => x.group === g.id && !x.parent)) assert.ok(spotOf(e.id), e.id); }
  for (const p of PLACES) assert.ok(GROUPS.some((g) => g.id === OLD_OF[p.id]) && OLD_DOOR[OLD_OF[p.id]].place === p.id || ["health", "people"].includes(p.id), `${p.id} and back`);
});
ok("the parts of the gym's settings it names are there", () => {
  const fit = src("fitness/FitSettings.tsx"), slug = (t: string) => `fs-${t.toLowerCase().replace(/[^a-z]+/g, "-")}`, titles = [...fit.matchAll(/<Section title="([^"]+)"/g)].map((m) => slug(m[1]));
  for (const [id, h] of Object.entries(GYM_AT)) assert.ok(titles.includes(h), `${id}: ${h}`);
});
ok("the design off: today's Settings draw nothing of this, and the new screen is loaded last", () => {
  const screen = src("views/SettingsScreen.tsx"), groups = src("views/SettingsGroups.tsx");
  assert.match(screen, /const fresh = useNewSettings\(\) && !!Fresh/); assert.match(screen, /\{fresh && Fresh \? <Fresh /);
  assert.ok(!/^import \{[^}]*Settings200/m.test(screen), "a type only: a real import here moves the old style files");
  const imports = [...groups.matchAll(/^import .*$/gm)].map((m) => m[0]); assert.match(imports[imports.length - 1], /Settings200/);
  assert.match(src("master/settings/on.ts"), /return MASTER \|\| mac;/);
  assert.ok(!/settingsplaces|settingsfind/.test(src("core/settingsindex.ts")), "the old list and its search do not know the new ones");
});
console.log(`settingsplaces: ${n} passed`);
