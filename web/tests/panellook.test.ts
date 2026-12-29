// Run: node --experimental-strip-types tests/panellook.test.ts
// Master 1.80 panel colours, panel videos, crop and trim, and "Apply the same to my phone" (src/core/panellook.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const P = await import("../src/core/panellook.ts");

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const DASHES = new RegExp("[" + String.fromCharCode(0x2013, 0x2014) + "]");

ok("nothing saved: every panel looks as before", () => {
  assert.deepEqual(P.panelLookOf(undefined, "meetings"), P.PANEL_DEFAULT);
  assert.ok(P.isDefaultPanel(P.panelLookOf({}, "mail")));
  assert.equal(P.panelCss(undefined, "mac"), "");
  assert.equal(P.panelCss({ meetings: {} }, "mac"), "", "an empty look writes no CSS");
});

ok("a look is checked: colours, tint 10 to 100, a vault video only, crop and trim only with a video", () => {
  const l = P.cleanPanelLook({ bg: "E8590C", text: "#fff", tint: 400, video: "video:abc-1", crop: { mode: "fit", x: 2, zoom: 9 }, trim: { s: 1, e: 4.256 } });
  assert.deepEqual(l, { bg: "#e8590c", text: "#ffffff", tint: 100, video: "video:abc-1", crop: { mode: "fit", x: 1, y: 0.5, zoom: 3, bars: "blur" }, trim: { s: 1, e: 4.26 } });
  const bad = P.cleanPanelLook({ bg: "orange", text: 3, tint: "x", video: "https://evil.example/v.mp4", crop: { x: 0.2 }, trim: { s: 0, e: 9 } });
  assert.deepEqual(bad, P.PANEL_DEFAULT, "no video: crop and trim are dropped too");
  assert.equal(P.cleanPanelLook({ tint: 1 }).tint, P.TINT_MIN);
});

ok("trim: the end after the start by at least half a second, never negative", () => {
  assert.equal(P.cleanTrim({ s: 3, e: 3.2 }), null);
  assert.equal(P.cleanTrim({ s: 5, e: 2 }), null);
  assert.deepEqual(P.cleanTrim({ s: -4, e: "2.5" }), { s: 0, e: 2.5 });
  assert.equal(P.cleanTrim(null), null);
});

ok("Apply to: one look on Meetings and Emails, each keeps the other panels", () => {
  const orange = { ...P.PANEL_DEFAULT, bg: "#e8590c", text: "#111114" };
  let looks = P.withPanelLooks({ clocks: { bg: "#2563eb" } }, ["meetings"], orange);
  looks = P.withPanelLooks(looks, ["mail"], { ...P.PANEL_DEFAULT, bg: "#db2777", text: "#ffffff" });
  assert.deepEqual(looks, { clocks: { bg: "#2563eb" }, meetings: { bg: "#e8590c", text: "#111114" }, mail: { bg: "#db2777", text: "#ffffff" } });
  looks = P.withPanelLooks(looks, ["meetings", "clocks"], null);
  assert.deepEqual(looks, { mail: { bg: "#db2777", text: "#ffffff" } }, "Reset puts them back and leaves Emails");
});

ok("keep unknown: a newer build's panel and field survive a clean and a save here", () => {
  const stored = { hologram: { bg: "#ff00ff", glow: "neon" }, meetings: { bg: "#e8590c", sparkle: 3 }, "Bad Id": { bg: "#000000" } };
  const clean = P.cleanPanelLooks(stored);
  assert.deepEqual(clean.hologram, { glow: "neon", bg: "#ff00ff" });
  assert.equal(clean["Bad Id"], undefined);
  const next = P.withPanelLooks(stored, ["meetings"], { ...P.PANEL_DEFAULT, bg: "#2563eb" });
  assert.deepEqual(next.meetings, { sparkle: 3, bg: "#2563eb" }, "the unknown field on the changed panel stays");
  assert.deepEqual(next.hologram, { glow: "neon", bg: "#ff00ff" });
  const reset = P.withPanelLooks(stored, ["meetings"], null);
  assert.deepEqual(reset.meetings, { sparkle: 3 }, "a reset clears only what this build knows");
  const clips = P.withBgClip({ "video:a1": { s: 1, e: 3, speed: 2 } }, "video:a1", { s: 2, e: 5 }, null);
  assert.deepEqual(clips["video:a1"], { speed: 2, s: 2, e: 5 });
});

ok("contrast: a warning below 4.5 to 1, Automatic text always reads", () => {
  const pale = { ...P.PANEL_DEFAULT, bg: "#f5a524", text: "#fdba74", tint: 100 };
  assert.ok((P.panelContrast(pale) ?? 9) < P.READABLE);
  assert.match(P.contrastWarning(pale) ?? "", /Hard to read/);
  for (const c of P.PANEL_BGS) for (const t of [20, 60, 100]) {
    const auto = { ...P.PANEL_DEFAULT, bg: c.id, tint: t };
    assert.ok((P.panelContrast(auto) ?? 0) >= P.READABLE, `${c.label} at ${t}%`);
    assert.equal(P.contrastWarning(auto), null);
  }
  assert.match(P.contrastWarning({ ...P.PANEL_DEFAULT, video: "video:v1", text: "#ffffff" }) ?? "", /video/);
});

ok("CSS: the panel in its slot and its copies on the Mac, the tile on a phone; text and tint as tokens", () => {
  const css = P.panelCss({ meetings: { bg: "#e8590c", text: "#111114", tint: 60 } }, "mac");
  assert.match(css, /\[data-slot="meetings"\] > :not\(\.pv-vid\)/);
  assert.match(css, /\[data-slot\^="meetings\."\]/, "copies from the Edit mode gallery too");
  assert.match(css, /--k-fg: #111114/);
  assert.match(css, /background: color-mix\(in srgb, #e8590c 60%, transparent\) !important/);
  assert.match(css, /\.tm-light .*filter: invert\(1\) hue-rotate\(180deg\)/, "the light look keeps the chosen colour");
  const phone = P.panelCss({ mail: { bg: "#db2777" } }, "phone");
  assert.match(phone, /\.pp-body\[data-kind="mail"\] \.pp-inner > :not\(\.pv-vid\)/);
  const vid = P.panelCss({ mail: { bg: "#db2777", video: "video:x1" } }, "mac");
  assert.match(vid, /background: transparent !important/);
  assert.match(vid, /--pv-over: color-mix\(in srgb, #db2777 60%, transparent\)/);
  assert.doesNotMatch(P.panelCss({ "x\"]{}": { bg: "#000000" } }, "mac"), /x"/, "an id can never break out of the selector");
});

ok("loop maths: inside the window stays, the end goes back to the start, a return folds into the loop", () => {
  const w = P.loopWindow({ s: 2, e: 5 }, 30)!;
  assert.deepEqual(w, { s: 2, e: 5 });
  assert.equal(P.loopAt(3, w), null);
  assert.equal(P.loopAt(5, w), 2);
  assert.equal(P.loopAt(0.4, w), 2);
  assert.equal(P.foldInto(9, w), 3);
  assert.equal(P.foldInto(3.5, w), 3.5);
  assert.deepEqual(P.loopWindow({ s: 2, e: 50 }, 10), { s: 2, e: 10 }, "a trim past the end of a shorter copy");
  assert.deepEqual(P.loopWindow({ s: 9.8, e: 50 }, 10), { s: 9.5, e: 10 }, "a start past the end keeps the last half second");
  assert.equal(P.loopWindow(null, 10), null);
  assert.equal(P.secs(64.2), "1 min 4 s");
});

ok("Apply the same to my phone: panels, background, crop and trim in one patch", () => {
  const st = {
    tmPanelLook: { meetings: { bg: "#e8590c", video: "video:v1", crop: { mode: "fill", x: 0.2, y: 0.5, zoom: 1.5, bars: "blur" }, trim: { s: 1, e: 4 } } },
    tmPanelLookPhone: { hologram: { bg: "#ff00ff" }, mail: { bg: "#000000" } },
    tmBg: "video:bg9", tmBgClip: { "video:bg9": { s: 2, e: 6, crop: { mode: "fit", x: 0.5, y: 0.3, zoom: 1, bars: "black" } } },
    tmBgCrop: { "video:other": { mode: "fill", x: 0.4, y: 0.5, zoom: 1, bars: "blur" } },
  };
  const p = P.phonePatch(st) as any;
  assert.deepEqual(p.tmPanelLookPhone.meetings, st.tmPanelLook.meetings);
  assert.equal(p.tmPanelLookPhone.mail, undefined, "a panel the Mac has no look for goes back as before on the phone");
  assert.deepEqual(p.tmPanelLookPhone.hologram, { bg: "#ff00ff" }, "a newer build's panel stays");
  assert.equal(p.tmBgPhone, "video:bg9");
  assert.deepEqual(p.tmBgCrop["video:bg9"], st.tmBgClip["video:bg9"].crop);
  assert.ok(p.tmBgCrop["video:other"], "other crops stay");
  assert.deepEqual(p.tmBgClipPhone, { "video:bg9": { s: 2, e: 6 } });
  const plain = P.phonePatch({ tmBg: "none" }) as any;
  assert.equal(plain.tmBgPhone, "none");
  assert.equal(plain.tmBgCrop, undefined);
});

ok("the patch cleaner: null resets, junk is dropped, a phone clip keeps no crop", () => {
  assert.deepEqual(P.cleanPanelPatch({ tmPanelLook: null }), { tmPanelLook: null });
  assert.deepEqual(P.cleanPanelPatch({ tmPanelLook: "x", other: 1 }), {});
  assert.deepEqual(P.cleanPanelPatch({ tmBgClipPhone: { "video:a1": { s: 0, e: 2, crop: { x: 0.1 } } } }), { tmBgClipPhone: { "video:a1": { s: 0, e: 2 } } });
});

ok("wired in: master.ts cleanLooks, the model, Settings, the Tab list; no dashes", () => {
  assert.match(src("master.ts"), /Object\.assign\(o, cleanPanelPatch\(p\)\)/);
  for (const k of ["tmPanelLook", "tmPanelLookPhone", "tmBgClip", "tmBgClipPhone"]) assert.match(src("core/model.ts"), new RegExp(`${k}\\?:`));
  assert.match(src("views/TaskMap.tsx"), /<PanelLooksLayer /);
  assert.match(src("views/SettingsGroups.tsx"), /"panel-colours":/);
  assert.match(src("core/settingsindex.ts"), /id: "panel-colours"/);
  for (const f of ["core/panellook.ts", "views/PanelLooks.tsx", "views/panellooks.css"]) assert.doesNotMatch(src(f), DASHES, f);
});

console.log(`\n${n} passed`);
