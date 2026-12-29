// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/settingsback.test.ts
// 2.00: "Changed by you" and the way back (core/settingsback.ts). Every setting is in exactly one of two lists: it has a way back, or a reason
// why not. For those with one: a new account has changed nothing; a change is seen; going back ends exactly at how it came; Undo ends exactly
// at what it was; and none of it touches a neighbour in the same record. FICTIONAL data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
(globalThis as unknown as Record<string, unknown>).__MASTER_BUILD__ = { flavour: null, core: null, layer: null, profile: null, features: JSON.parse(readFileSync(new URL("../core-root/features.json", import.meta.url), "utf8")).features, version: null, own: { othersShared: "on", features: {} } };
const { BACK, changeOf, undoOf, WHY, words } = await import("../src/core/settingsback.ts"); type Now = import("../src/core/settingsback.ts").Now; type Send = import("../src/core/settingsback.ts").Send;
const { ALL, spotOf, rowOf } = await import("../src/core/settingsplaces.ts"); const { DEFAULT_SETTINGS } = await import("../src/core/model.ts");
const { NOTE_KINDS, notePrefs } = await import("../src/core/notelook.ts"); const { islandPrefs } = await import("../src/core/island.ts");
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log("ok -", name); };
const fresh = (red = false): Now => ({ st: structuredClone(DEFAULT_SETTINGS), red, fit: {}, lp: {}, mac: {}, orb: true, design: true, gos: { haptics: true, live: true, screenTime: true, stay: true, background: false, ays: false }, pref: { island: true, addButton: true } });
/** What a save does to what is known here (one level deep, as the real roads do it). */
function apply(x: Now, { to, v }: Send): Now {
  const o = structuredClone(x), st = o.st as unknown as Record<string, unknown>, F: Record<string, string> = { scale: "tmScale", homeTz: "tmHomeTz", stHours: "tmStHours", backdrop: "tmBackdrop", notify: "tmNotify", work: "tmWorkStyle", bg: "tmBg" };
  if (to === "looks") for (const [k, y] of Object.entries(v as object)) st[k] = k === "island" ? { ...(st.island as object), ...(y as object) } : y;
  else if (to === "sound") Object.assign(st, v); else if (F[to]) st[F[to]] = v;
  else if (to === "meet") st.meetAlerts = { ...(st.meetAlerts as object), ...(v as object) }; else if (to === "dndIsland") st.dndIsland = { show: v }; else if (to === "rewind") st.rewind = { on: v };
  else if (to === "productivity") { const c = v as { id: string; on: boolean }; st.productivity = { ...(st.productivity as object), [c.id]: c.on }; }
  else if (to === "orb") o.orb = v as boolean; else if (to === "design") o.design = v as boolean;
  else { const k = to as "fit" | "lp" | "mac" | "gos" | "pref"; (o as unknown as Record<string, unknown>)[k] = { ...(o[k] as object), ...(v as object) }; }
  return o;
}
ok("every setting has a way back or a reason why not, never both", () => {
  const ids = new Set(ALL.map((e) => e.id)); ids.add("mac-design");
  for (const id of [...Object.keys(BACK), ...Object.keys(WHY)]) assert.ok(ids.has(id), `${id} does not exist`);
  for (const id of Object.keys(BACK)) assert.ok(!(id in WHY), `${id} is in both`);
  const none = ALL.filter((e) => rowOf(e.id) === e.id && spotOf(e.id) && !(e.id in BACK) && !(e.id in WHY)).map((e) => e.id);
  assert.deepEqual(none, [], "in neither");
});
ok("a new account has changed nothing, whoever it is", () => { for (const red of [true, false]) { const x = fresh(red); assert.deepEqual(Object.keys(BACK).filter((id) => changeOf(id, x)), [], red ? "Owner" : "a friend"); } });
/** Another value of the same kind. */
const other = (id: string, v: unknown): unknown => {
  const by: Record<string, unknown> = { look: "midnight", accent: "#3B82F6", "type-font": "atkinson", "type-space": "focus", background: "spotlight", "bg-colour": "color:#123456", rain: "steady", "working-on": "pulse", "tick-sound": "bell", "completed-keep": "7d", "tick-mode": "vanish", "home-tz": "Europe/Lisbon",
    "spotlight-money": { on: true, mine: ["GEL", "USD"] }, "cd-tz": "Europe/Lisbon", "cd-font": "mono", "cd-color": "accent", "cd-weight": 400, "cd-anim": "flip", "crm-appearance": "light", "phone-layout": "cards", "meet-bubble-style": "pill", "fit-look": "chalk", "isl-shape": "pill", "isl-tick": "right", "isl-next": "none", "sleep.font": "bold", "sleep.colour": "blue", "sleep.text": "red", "sleep.bg": "#070a18",
    "sleep.pos": "top", "sleep.watch": "big", "sleep.face": "analog", "sleep.sentry": "right", "update-every": 15, "chk-every": 60, "sleep.weight": 700, "prio-groups": { 2: { style: "red", color: null } }, outline: { d: "purple", c: "#ff0000" }, "overdue-tab": { bg: "#2563eb", text: null, fx: "glow" }, "panel-colours": { m: { meetings: { bg: "#112233" } }, p: null },
    "mouse-trail": { kind: "sparks", burst: true, fx: {} }, "add-button": { c: "#38bdf8", a: "pop" }, "ai-done": { a: "plain", f: 0 }, "cd-mode": { mode: "daily", at: "22:15", days: Array(7).fill("12:00") }, "auto-reset": { on: true, at: "05:00" }, receipts: { on: true, cur: "EUR" }, "new-badge": { on: true, min: 60 }, "mr-idle": { a: 2, b: 10 }, "posture-every": 60, "sleep.sunrise": 30, "sentry-restart": 4, "sentry-restart-sleep": 12, "sleep.face": "analogue",
    "card-looks": { ...notePrefs(null), [NOTE_KINDS[0].id]: { ...notePrefs(null)[NOTE_KINDS[0].id], on: !notePrefs(null)[NOTE_KINDS[0].id].on } }, "isl-look": { pill: { ...islandPrefs(null).pill, fill: "#ffffff" }, notch: islandPrefs(null).notch } };
  if (id in by) return by[id];
  if (typeof v === "boolean") return !v; if (typeof v === "number") return v > 5 ? v - 1 : v + 1;
  if (v && typeof v === "object") { const o = structuredClone(v) as Record<string, unknown>; for (const k of Object.keys(o)) { const y = o[k]; if (typeof y === "boolean") { o[k] = !y; return o; } if (typeof y === "number") { o[k] = y > 5 ? y - 1 : y + 1; return o; } if (typeof y === "string" && /^\d\d:\d\d$/.test(y)) { o[k] = "07:30"; return o; } } return o; }
  return v;
};
const blind: string[] = [];
ok("change, back, undo: each ends exactly where it should, and no neighbour moves", () => {
  for (const red of [true, false]) for (const [id, b] of Object.entries(BACK)) {
    const start = fresh(red), v = other(id, b.now(start)), changed = apply(start, b.put(v as never, start)), c = changeOf(id, changed);
    if (!c) { blind.push(id); continue; }
    assert.equal(typeof c.now, "string"); assert.ok(c.now.length > 0 && c.came.length > 0 && !/undefined|NaN|\[object/.test(c.now + c.came), `${id}: ${c.now} / ${c.came}`);
    const home = apply(changed, c.back); assert.equal(changeOf(id, home), null, `${id}: back is how it came`);
    const again = apply(home, undoOf(c, home)); assert.deepEqual(b.now(again), b.now(changed), `${id}: Undo is what it was`);
    // The rest: nothing else reads as changed, apart from the same value under another name.
    const near = Object.keys(BACK).filter((k) => k !== id && changeOf(k, changed)); const twin: Record<string, string[]> = { background: ["bg-colour"], "bg-colour": ["background"], look: ["type-space", "accent", "type-font"], sounds: ["mr-volume"] };
    assert.deepEqual(near.filter((k) => !(twin[id] ?? []).includes(k)), [], `${id} also moves these`);
  }
});
ok("the test sees nearly all of them", () => { const b = [...new Set(blind)]; console.log(`   ${Object.keys(BACK).length} with a way back, ${Object.keys(WHY).length} with a reason; not changed by this test: ${b.join(", ") || "none"}`); assert.ok(b.length <= 6, b.join(", ")); });
ok("two in one record at once: one goes back, the other stays", () => {
  let x = fresh(); for (const id of ["stand-every", "stand-len", "pomo-work", "pomo-sound", "te-warn", "te-hours", "sleep.lock", "sleep.panel", "isl-hide", "isl-sound", "nl-dates", "task-streaks"]) x = apply(x, BACK[id].put(other(id, BACK[id].now(x)) as never, x));
  for (const [a, b] of [["stand-every", "stand-len"], ["pomo-work", "pomo-sound"], ["te-warn", "te-hours"], ["sleep.lock", "sleep.panel"], ["isl-hide", "isl-sound"], ["nl-dates", "task-streaks"]]) { const y = apply(x, changeOf(a, x)!.back); assert.equal(changeOf(a, y), null, a); assert.ok(changeOf(b, y), `${b} stays`); }
});
ok("not known here is said, not guessed", () => { const x = { ...fresh(), mac: null, orb: null, design: null, gos: null, pref: null, lp: null }; for (const id of ["screen-time", "dynamic-orb", "mac-design", "phone-haptics", "phone-add-button", "lp-on"]) assert.equal(changeOf(id, x), null, id); assert.equal(words(null), "Nothing set"); });
console.log(`settingsback: ${n} passed`);
