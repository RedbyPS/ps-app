// Run: node --experimental-strip-types tests/lookfx.test.ts
// Master 1.87 saved colours, the island's text colour and effects, and the Routines widget's new effects (src/core/lookfx.ts,
// src/core/routineappearance.ts, src/core/island.ts). FICTIONAL data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const F = await import("../src/core/lookfx.ts");
const R = await import("../src/core/routineappearance.ts");
const { cleanRoutineOp } = await import("../src/core/routines.ts");
const { mergeSettings, settingsMergeBase, settingsWrite } = await import("../src/core/cardsync.ts");
const { carrySettings } = await import("../src/core/keepunknown.ts");
const I = await import("../src/core/island.ts");
const { contrast } = await import("../src/core/prio.ts");

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const add = (stored: unknown, c: string, id: string) => F.applyLookFx(stored, { addSwatch: c, id });

// ---------- saved colours ----------
ok("a colour is saved once, in order, and can be removed", () => {
  let s: unknown = undefined;
  s = add(s, "#FF7A9C", "aaaa1111");
  s = add(s, "#1fe0ff", "bbbb2222");
  assert.deepEqual(F.lookFx(s).swatches, [{ id: "aaaa1111", c: "#ff7a9c" }, { id: "bbbb2222", c: "#1fe0ff" }]);
  const again = add(s, "#ff7a9c", "cccc3333");
  assert.deepEqual(F.lookFx(again).swatches.map((x) => x.id), ["aaaa1111", "bbbb2222"], "the same colour is not saved twice");
  const gone = F.applyLookFx(s, { removeSwatch: "aaaa1111" });
  assert.deepEqual(F.lookFx(gone).swatches, [{ id: "bbbb2222", c: "#1fe0ff" }]);
  assert.deepEqual(F.lookFx(F.applyLookFx(gone, { removeSwatch: "zzzz9999" })).swatches, F.lookFx(gone).swatches, "removing one that is not there changes nothing");
});
ok("a full store takes no more until one is removed; nothing is dropped by itself", () => {
  let s: unknown = {};
  for (let i = 0; i < F.SWATCH_MAX; i++) s = add(s, `#0000${i.toString(16).padStart(2, "0")}`, `full${String(i).padStart(4, "0")}`);
  assert.equal(F.lookFx(s).swatches.length, F.SWATCH_MAX);
  assert.equal(F.swatchRoom(F.lookFx(s)), false);
  const more = add(s, "#abcdef", "over0001");
  assert.equal(F.lookFx(more).swatches.length, F.SWATCH_MAX);
  assert.ok(!F.lookFx(more).swatches.some((x) => x.c === "#abcdef"));
  assert.equal(F.lookFx(more).swatches[0].id, "full0000", "the oldest is kept");
  const room = add(F.applyLookFx(s, { removeSwatch: "full0003" }), "#abcdef", "over0001");
  assert.ok(F.lookFx(room).swatches.some((x) => x.c === "#abcdef"));
});
ok("bad saved values are cleaned on reading: odd colours, ids, repeats, non objects, past the limit", () => {
  const raw = { swatches: [
    { id: "good0001", c: "#ABC" }, { id: "BAD ID", c: "#123456" }, { id: "good0002", c: "red" }, { id: "good0003", c: "url(x)" },
    "#ffffff", null, 5, { id: "good0001", c: "#999999" }, { id: "good0004", c: "#aabbcc" }, { id: "good0005", c: " #00FF00 " },
  ] };
  assert.deepEqual(F.lookFx(raw).swatches, [{ id: "good0001", c: "#aabbcc" }, { id: "good0005", c: "#00ff00" }]);
  const many = { swatches: Array.from({ length: 40 }, (_, i) => ({ id: `many${String(i).padStart(4, "0")}`, c: `#00${i.toString(16).padStart(2, "0")}00` })) };
  assert.equal(F.lookFx(many).swatches.length, F.SWATCH_MAX);
  assert.deepEqual(F.lookFx("nonsense"), F.lookFx(undefined));
});
ok("only well formed operations are applied", () => {
  assert.equal(F.cleanLookFxOp({ addSwatch: "javascript:x", id: "abcd1234" }), null);
  assert.equal(F.cleanLookFxOp({ addSwatch: "#123456", id: "no" }), null);
  assert.equal(F.cleanLookFxOp({ removeSwatch: "../x" }), null);
  assert.equal(F.cleanLookFxOp({ island: { fx: "tornado", text: "blue", bolt: 3 } }), null);
  assert.deepEqual(F.cleanLookFxOp({ island: { fx: "snow", text: null, bolt: "#F00", evil: 1 } }), { island: { fx: "snow", text: null, bolt: "#ff0000" } });
  assert.deepEqual(F.cleanLookFxOp({ addSwatch: "#ABCDEF", id: "abcd1234" }), { addSwatch: "#abcdef", id: "abcd1234" });
  assert.match(F.swatchId(() => 0.5), /^s[a-z0-9]{8}$/);
});

// ---------- keep unknown: a newer build's swatches and fields survive this build's writes ----------
const newer = {
  swatches: [
    { id: "aaaa1111", c: "#ff7a9c", name: "Dusk" },                        // a newer field on a swatch this build reads
    { id: "grad0001", c: "linear(#f00,#00f)", kind: "gradient" },          // a newer kind of swatch this build cannot read
    { id: "bbbb2222", c: "#1fe0ff" },
  ],
  islandText: "#ffd21f", islandFx: "aurora", islandBolt: "#ff2e3e", islandSpeed: 3,   // a newer effect and field
  widgets: { clock: { fx: "rain" } },                                       // a newer top level field
};
ok("keep unknown: every operation keeps the swatches, fields and values this build cannot read, in place", () => {
  const a = add(json(newer), "#3dff7a", "cccc3333") as any;
  assert.deepEqual(a.swatches.map((x: any) => x.id), ["aaaa1111", "grad0001", "bbbb2222", "cccc3333"]);
  assert.equal(a.swatches[0].name, "Dusk");
  assert.deepEqual(a.swatches[1], newer.swatches[1]);
  for (const k of ["islandText", "islandFx", "islandBolt", "islandSpeed"]) assert.equal(a[k], (newer as any)[k]);
  assert.deepEqual(a.widgets, newer.widgets);
  const r = F.applyLookFx(json(newer), { removeSwatch: "bbbb2222" }) as any;
  assert.deepEqual(r.swatches.map((x: any) => x.id), ["aaaa1111", "grad0001"], "only the one removed leaves");
  const t = F.applyLookFx(json(newer), { island: { text: null } }) as any;
  assert.deepEqual([t.islandText, t.islandFx, t.islandBolt, t.islandSpeed], [null, "aurora", "#ff2e3e", 3], "a newer effect is not reset by a text change");
  assert.deepEqual(t.swatches, newer.swatches);
  // This build reads the newer effect as None, and the unreadable swatch is not offered.
  assert.equal(F.lookFx(newer).island.fx, "none");
  assert.deepEqual(F.lookFx(newer).swatches.map((x) => x.id), ["aaaa1111", "bbbb2222"]);
});
ok("keep unknown: a settings write of lookFx goes through the one carry and keeps the rest of the record", () => {
  const stored = { ownerName: "Sam", island: { mode: "pill" }, lookFx: json(newer) } as any;
  const patch = { lookFx: add(stored.lookFx, "#3dff7a", "cccc3333") };
  const w = settingsWrite(stored, carrySettings(stored, patch as any), { ownerName: "Owner" } as any, true);
  assert.deepEqual(w.changed, ["lookFx"]);
  assert.deepEqual((w.data as any).island, { mode: "pill" });
  assert.equal((w.data as any).lookFx.widgets.clock.fx, "rain");
  assert.match(src("master.ts"), /cleanLookFxOp\(p\.lookFx\); if \(op\) o\.lookFx = applyLookFx\(settings\(vaultStore\.get\(\)\)\?\.data\.lookFx, op\)/,
    "the Tab list's change is applied to the stored record at save time");
});

// ---------- sync: two devices ----------
ok("sync: a colour saved on each device meanwhile is kept, a removal holds, fields merge one by one", () => {
  assert.equal(settingsMergeBase("lookFx"), true, "the copy an edit started from is kept for the merge");
  const base = { lookFx: { swatches: [{ id: "aaaa1111", c: "#ff7a9c" }, { id: "bbbb2222", c: "#1fe0ff" }], islandText: null, islandFx: "none" } } as any;
  // This Mac saved a colour and picked Rain; the phone meanwhile removed a colour, saved another and picked a text colour.
  const mac = { lookFx: add(F.applyLookFx(base.lookFx, { island: { fx: "rain" } }), "#3dff7a", "mac00001") } as any;
  const phone = { lookFx: add(F.applyLookFx(F.applyLookFx(base.lookFx, { removeSwatch: "aaaa1111" }), { island: { text: "#ffd21f" } }), "#a35bff", "phone001") } as any;
  const out = mergeSettings(mac, phone, new Set(["lookFx"]), base) as any;
  const fx = F.lookFx(out.lookFx);
  assert.deepEqual(fx.swatches.map((x) => x.id).sort(), ["bbbb2222", "mac00001", "phone001"]);
  assert.equal(fx.island.fx, "rain");
  assert.equal(fx.island.text, "#ffd21f");
});
ok("sync: the same colour saved on two devices at once is one swatch, and removing it removes both copies", () => {
  const base = { lookFx: { swatches: [{ id: "bbbb2222", c: "#1fe0ff" }] } } as any;
  const mac = { lookFx: add(base.lookFx, "#A35BFF", "mac00001") } as any;
  const phone = { lookFx: add(base.lookFx, "#a35bff", "phone001") } as any;
  const out = mergeSettings(mac, phone, new Set(["lookFx"]), base) as any;
  const shown = F.lookFx(out.lookFx).swatches;
  assert.equal(shown.filter((x) => x.c === "#a35bff").length, 1, "the picker shows it once");
  const visible = shown.find((x) => x.c === "#a35bff")!.id;
  const after = F.applyLookFx(out.lookFx, { removeSwatch: visible });
  assert.deepEqual(F.lookFx(after).swatches, [{ id: "bbbb2222", c: "#1fe0ff" }], "no second copy comes up");
  // a swatch a newer build wrote (an id this build reads, a colour it cannot) is kept, and so are unknown fields
  const odd = { swatches: [{ id: "newr0001", c: "oklch(70% 0.1 200)" }, { id: "aaaa1111", c: "#ff7a9c", tag: "x" }, { id: "cccc3333", c: "#FF7A9C" }] };
  const r = F.applyLookFx(odd, { removeSwatch: "cccc3333" }) as any;
  assert.deepEqual(r.swatches, [{ id: "newr0001", c: "oklch(70% 0.1 200)" }]);
  const keep = F.applyLookFx(odd, { removeSwatch: "newr0001" }) as any;
  assert.deepEqual(keep.swatches.map((x: any) => x.id), ["aaaa1111", "cccc3333"], "removing an unreadable one touches only it");
  assert.equal(keep.swatches[0].tag, "x");
});
ok("sync: an older 1.86 device saving the island or the widget never touches the new colours and effects", () => {
  const server = { island: { mode: "notch" }, lookFx: { swatches: [{ id: "aaaa1111", c: "#ff7a9c" }], islandFx: "snow", islandText: "#ffffff" },
    routineWidgetColour: "#37A2F0", routineWidgetEffect: "lightning", routineWidgetText: "#ffd21f", routineWidgetBolt: "#ff2e3e" } as any;
  // A 1.86 device's copy has none of the new keys; it changes the island's shape and the widget's colour only.
  const old = { island: { mode: "pill" }, routineWidgetColour: "#A386FF" } as any;
  const out = mergeSettings(old, server, new Set(["island", "routineWidgetColour"]), { island: { mode: "notch" }, routineWidgetColour: "#37A2F0" }) as any;
  assert.deepEqual(out.lookFx, server.lookFx);
  assert.equal(out.routineWidgetEffect, "lightning");
  assert.equal(out.routineWidgetText, "#ffd21f");
  assert.equal(out.routineWidgetBolt, "#ff2e3e");
  assert.equal(out.routineWidgetColour, "#A386FF");
});

// ---------- effects: off by default, old values kept ----------
ok("fresh install: no text colour, no effect anywhere, the soft blue lightning colour", () => {
  assert.deepEqual(F.lookFx(undefined), { swatches: [], island: { text: null, fx: "none", bolt: F.BOLT_DEFAULT } });
  assert.deepEqual(R.routineWidgetAppearance({}), { routineWidgetColour: null, routineWidgetEffect: "none" });
  const s = I.islandState({ todos: [], settings: {} as never, today: "2026-12-09", mail: 0, leads: 0, event: null });
  assert.deepEqual(s.fx, { kind: "none", bolt: "#8ab4ff" });
  assert.equal(s.notch.fg, "#f2f2f2", "the island's words are exactly 1.86's");
  assert.equal(s.pill.fg, "#f2f2f2");
});
ok("upgrade from 1.86: the widget's colour and effects keep their meaning; the new effects are new ids", () => {
  for (const e of ["none", "glow", "shimmer", "sparkles"] as const) {
    assert.deepEqual(R.routineWidgetAppearance({ routineWidgetColour: "#53C8AA", routineWidgetEffect: e }), { routineWidgetColour: "#53C8AA", routineWidgetEffect: e });
  }
  assert.deepEqual(R.ROUTINE_WIDGET_EFFECTS.slice(0, 4).map((x) => x.id), ["none", "glow", "shimmer", "sparkles"], "1.86's effects first, unchanged");
  assert.deepEqual(R.ROUTINE_WIDGET_EFFECTS.slice(4).map((x) => x.id), ["rain", "snow", "lightning"]);
  assert.deepEqual(cleanRoutineOp({ type: "appearance", patch: { routineWidgetEffect: "snow", routineWidgetText: "#ABC", routineWidgetBolt: "#ff2e3e" } }),
    { type: "appearance", patch: { routineWidgetEffect: "snow", routineWidgetText: "#aabbcc", routineWidgetBolt: "#ff2e3e" } });
  assert.deepEqual(cleanRoutineOp({ type: "appearance", patch: { routineWidgetText: null } }), { type: "appearance", patch: { routineWidgetText: null } });
  assert.equal(cleanRoutineOp({ type: "appearance", patch: { routineWidgetText: "url(x)", routineWidgetBolt: "nope" } }), null);
  // 1.86's island looks: unchanged without a text colour.
  const st = { island: { mode: "notch", notch: { style: "drop", fill: "#5b1a2e", color: "#ffd21f" }, pill: { style: "solid", fill: "#ffd21f" } } };
  const before = I.islandState({ todos: [], settings: st as never, today: "2026-12-09", mail: 0, leads: 0, event: null });
  const withNothing = I.islandState({ todos: [], settings: { ...st, lookFx: {} } as never, today: "2026-12-09", mail: 0, leads: 0, event: null });
  assert.deepEqual(withNothing, before);
});
ok("a text colour reaches both looks and always reads at 4.5 to 1", () => {
  for (const text of ["#ffd21f", "#ff2e3e", "#121216", "#ffffff", "#3d7bff"]) {
    for (const st of [{ island: { mode: "notch" } }, { island: { mode: "pill", pill: { style: "solid", fill: "#f4f1ea" } } }, { island: { mode: "notch", notch: { fill: "#1d2b53" } } }]) {
      const s = I.islandState({ todos: [], settings: { ...st, lookFx: { islandText: text } } as never, today: "2026-12-09", mail: 0, leads: 0, event: null });
      const pillBg = (s.pill as any).bg, notchBg = (s.notch as any).fill ?? "#000000";
      assert.ok(contrast(s.pill.fg, pillBg) >= 4.5, `${text} on the pill ${pillBg}`);
      assert.ok(contrast(s.notch.fg, notchBg) >= 4.5, `${text} on the notch ${notchBg}`);
    }
  }
  const s = I.islandState({ todos: [], settings: { lookFx: { islandText: "#ffd21f", islandFx: "lightning", islandBolt: "#ff2e3e" } } as never, today: "2026-12-09", mail: 0, leads: 0, event: null });
  assert.equal(s.notch.fg, "#ffd21f", "a colour that already reads is used as picked");
  assert.deepEqual(s.fx, { kind: "lightning", bolt: "#ff2e3e" });
});
ok("the effect numbers: small surfaces stay light, lightning flashes like the Overdue card, everything pauses", () => {
  assert.equal(F.fxSpec("none", 200, 40).drops, 0);
  assert.equal(F.fxSpec("lightning", 200, 40).drops, 0);
  for (const k of ["rain", "snow"] as const) {
    const s = F.fxSpec(k, 1440, 900);
    assert.ok(s.drops > 0 && s.drops <= F.FX_MAX_DROPS, `${k}: ${s.drops}`);
  }
  assert.equal(F.fxSpec("snow", 200, 40).snow, true);
  // The numbers the Mac's island uses (ps-mac tests/island-fx-test.swift checks the same ones from IslandFxCore.swift).
  const r = (x: number) => Math.round(x * 1000) / 1000;
  const sum = (k: "rain" | "snow", w: number, h: number) => { const s = F.fxSpec(k, w, h); return [s.drops, r(s.speed[0]), r(s.speed[1]), r(s.len[0]), r(s.len[1]), s.slant, s.gust, s.alpha[0], s.alpha[1], s.width]; };
  assert.deepEqual(sum("rain", 200, 37), [28, 3.892, 5.838, 4.9, 9.1, 0.02, 0, 0.14, 0.38, 1.1]);
  assert.deepEqual(sum("snow", 200, 37), [28, 0.195, 0.562, 0.617, 2.775, 0.08, 0.3, 0.24, 0.7, 1]);
  assert.deepEqual(sum("rain", 185, 86), [28, 1.674, 2.512, 10.033, 18.633, 0.02, 0, 0.14, 0.38, 1.1]);
  assert.equal(F.FX_FRAME_MS, 1000 / 30);
  assert.equal(F.boltAlpha(0), 0);
  assert.equal(F.boltAlpha(0.09 * F.BOLT_CYCLE_S), 0.95);
  assert.equal(F.boltAlpha(0.11 * F.BOLT_CYCLE_S), 0.1);
  assert.equal(F.boltAlpha(0.13 * F.BOLT_CYCLE_S), 0.8);
  assert.equal(F.boltAlpha(0.5 * F.BOLT_CYCLE_S), 0);
  assert.equal(F.boltAlpha(F.BOLT_CYCLE_S + 0.09 * F.BOLT_CYCLE_S), 0.95, "it repeats");
  const css = readFileSync(new URL("../src/views/lookfx.css", import.meta.url), "utf8");
  assert.match(css, /@keyframes lfx-strike \{ 0%, 100% \{ opacity: 0; \} 8% \{ opacity: \.95; \} 10% \{ opacity: \.1; \} 12% \{ opacity: \.8; \} 16% \{ opacity: 0; \} \}/, "the web and the Mac flash alike");
  const on = { kind: "rain" as const, shown: true, visible: true, asleep: false, reduced: false };
  assert.equal(F.fxRuns(on), true);
  for (const k of ["shown", "visible"] as const) assert.equal(F.fxRuns({ ...on, [k]: false }), false, `${k} false`);
  for (const k of ["asleep", "reduced"] as const) assert.equal(F.fxRuns({ ...on, [k]: true }), false, `${k} true`);
  assert.equal(F.fxRuns({ ...on, kind: "none" }), false);
});
ok("wired: the widget and the island share one drawing and one colour store", () => {
  const routines = src("views/Routines.tsx"), rows = src("views/IslandFxRows.tsx"), layer = src("views/LookFx.tsx");
  assert.match(routines, /<FxLayer kind=\{e\}/);
  assert.match(rows, /<FxLayer kind=\{cur\.fx\}/);
  assert.match(routines, /onContextMenu=\{\(e\) => \{ e\.preventDefault\(\); e\.stopPropagation\(\); sfx\.click\(\); setPop\(e\.currentTarget\); \}\}/);
  assert.match(routines, /moving=\{active && !backgroundsAsleep\}/, "the widget's effect stops while hidden and in Low Power Mode");
  assert.match(rows, /moving=\{!asleep && on\}/);
  assert.match(layer, /if \(kind === "none" \|\| !moving\) return null;/, "nothing drawn and no frames while paused");
  assert.match(layer, /tune=\{fxTune\} frameMs=\{FX_FRAME_MS\}/);
  for (const f of [routines, rows]) assert.match(f, /saved=\{(saved\.)?swatches\}/);
  assert.match(src("views/IslandSettings.tsx"), /<IslandFxRows prefs=\{prefs\} \/>/);
});

console.log(`\n${n} passed`);
