// Open the real editor with an old colour, keep it mounted while a newer setting comes down, and choose Accent.
// Only that choice should enter the settings lane. Browser test uses fake settings, no account or network.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { islandLookEdit, islandPrefs, patchIslandPrefs } from "../src/core/island.ts";
import { CAL_IDLE, calLine } from "../src/core/calstatus.ts";
import { calendarNewerFirst, feedCalendar, mainCalendar } from "../src/core/calfeeds.ts";
import type { CalendarSnap } from "../src/core/model.ts";

const original = islandPrefs({ mode: "notch", notch: { fill: "#000000" } });
const remote = patchIslandPrefs(original, { mode: "pill", notch: { fill: "#ffffff" } });
const edit = islandLookEdit("notch", { color: "#3d7bff" });
assert.deepEqual(edit, { notch: { color: "#3d7bff" } });
const result = patchIslandPrefs(remote, edit);
assert.equal(result.notch.fill, "#ffffff");
assert.equal(result.mode, "pill", "editing around the notch does not overwrite a separately chosen island mode");
const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
assert.match(src("views/IslandSettings.tsx"), /onSave=\{\(\.\.\.edit\) => save\(islandLookEdit\(\.\.\.edit\)\)\}/);
assert.match(src("views/IslandLook.tsx"), /onSave\("notch", x as Partial<NotchLook>\)/);
assert.match(src("views/IslandLook.tsx"), /if \(!typedEdit\.current\) return;/);

const snap = (at: string, account = "mac"): { data: CalendarSnap } => ({ data: { account, at, from: at, to: at, events: [] } });
const old = snap("2026-11-29T10:00:00Z"), latest = snap("2026-11-29T10:00:00.800Z"), arrival = snap("2026-11-29T10:00:00.400Z");
assert.equal(mainCalendar([old, latest, arrival]), latest);
assert.equal(mainCalendar([arrival, old, latest]), latest);
assert.deepEqual([old, latest, arrival].sort(calendarNewerFirst), [latest, arrival, old]);
assert.ok(calendarNewerFirst(latest, arrival) < 0, "the in-between arrival cannot replace the latest snapshot");
assert.deepEqual([snap("invalid"), old, latest].sort(calendarNewerFirst).slice(0, 2), [latest, old]);
const oldFeed = snap(old.data.at, "feed:xyz1"), lateFeed = snap(latest.data.at, "feed:xyz1");
assert.equal(feedCalendar([oldFeed, lateFeed, latest], "xyz1"), lateFeed);
assert.equal(calLine({ ...CAL_IDLE, checkedAt: old.data.at }, latest.data.at, Date.parse(latest.data.at) + 10 * 60_000).tone, "ok", "the status line uses the latest check numerically");
assert.match(src("core/vault.ts"), /filter\(\(d\) => feedOfAccount\(d\.data\.account\) === mine\)\.sort\(calendarNewerFirst\)/);
assert.match(src("core/vault.ts"), /calendarNewerFirst\(ex, \{ data: p \}\) < 0/);
console.log("ok - saved editor patch and mixed precision calendar snapshots");

// Same optional headless WebKit arrangement as overlay-layout.test.ts. No browser installation/dependency change.
const cache = `${homedir()}/Library/Caches/ms-playwright`;
function have(dir: string): boolean {
  try {
    const b = JSON.parse(readFileSync(`${dir}/browsers.json`, "utf8")) as { browsers: { name: string; revision: string }[] };
    const w = b.browsers.find((x) => x.name === "webkit");
    return !!w && existsSync(`${cache}/webkit-${w.revision}`);
  } catch { return false; }
}
const npx = `${homedir()}/.npm/_npx`;
const pw = process.env.PS_PLAYWRIGHT ?? (existsSync(npx) ? readdirSync(npx).map((d) => `${npx}/${d}/node_modules/playwright-core`).find(have) : undefined);
if (!pw || !have(pw)) console.log("skip - no Playwright WebKit available");
else {
  const require = createRequire(import.meta.url);
  const { webkit } = require(pw);
  const { build } = require("esbuild");
  const ROOT = fileURLToPath(new URL("..", import.meta.url));
  // Bundle the actual component and actual settings patch helper. Only the fake host uses test data.
  const code = await build({ bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", loader: { ".css": "empty" },
    define: { "import.meta.env.MODE": '"test"', "process.env.NODE_ENV": '"production"' },
    stdin: { resolveDir: ROOT, loader: "tsx", contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { flushSync } from 'react-dom';
      import { IslandLookEditor } from './src/views/IslandLook.tsx';
      import { islandPrefs, patchIslandPrefs, islandLookEdit } from './src/core/island.ts';
      import { setSfxVolume } from './src/ui/sfx.ts';
      setSfxVolume(0);
      const root = createRoot(document.getElementById('root'));
      let state = islandPrefs({ mode: 'notch', notch: { fill: '#000000' } });
      let kind = 'notch';
      let patches = [];
      const paint = () => flushSync(() => root.render(<IslandLookEditor key={kind} kind={kind} pill={state.pill} notch={state.notch}
        onBack={() => {}} onSave={(...args) => { const patch = islandLookEdit(...args); patches.push(patch); state = patchIslandPrefs(state, patch); paint(); }} />));
      window.fixture = { setRemote: (patch) => { state = patchIslandPrefs(state,patch); paint(); }, result: () => ({ state, patches }),
        changeKind: (k) => { kind = k; paint(); } };
      paint();` } });
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.route("**/*", (route) => route.abort());
    await page.setContent('<html><body><div id="root"></div></body></html>');
    await page.addScriptTag({ content: code.outputFiles[0].text });
    await page.getByRole("group", { name: "Around the notch look" }).waitFor();
    // Focus the unchanged old hex before the external update. Blur must not undo white.
    await page.getByRole("textbox", { name: "Colour code" }).focus();
    await page.evaluate(() => (window as any).fixture.setRemote({ mode: "pill", notch: { fill: "#ffffff" } }));
    assert.equal(await page.getByRole("textbox", { name: "Colour code" }).inputValue(), "#ffffff", "preview updates while it stays mounted");
    await page.getByRole("radio", { name: "Accent", exact: true }).click();
    await page.getByRole("radio", { name: "Blue", exact: true }).click();
    let got = await page.evaluate(() => (window as any).fixture.result());
    assert.deepEqual(got.patches, [{ notch: { color: "#3d7bff" } }], "only accent was saved, even after blurring untouched input");
    assert.equal(got.state.notch.fill, "#ffffff");
    assert.equal(got.state.mode, "pill");
    // Type an actual colour, then leave the input. It must save only that value, once.
    await page.getByRole("textbox", { name: "Colour code" }).fill("#ff2e3e");
    await page.getByRole("radio", { name: "Background", exact: true }).click();
    got = await page.evaluate(() => (window as any).fixture.result());
    assert.deepEqual(got.patches.at(-1), { notch: { color: "#ff2e3e" } });
    assert.equal(got.state.notch.fill, "#ffffff");
    // The explicit Reset is the exception: resets the entire look, not the current mode.
    await page.getByRole("button", { name: "Reset" }).click();
    got = await page.evaluate(() => (window as any).fixture.result());
    assert.deepEqual(got.patches.at(-1), { notch: { style: "drop", fill: null, color: null, icon: false } });
    assert.equal(got.state.notch.fill, null);
    assert.equal(got.state.mode, "pill");
    // The other kind of island uses the same patch-only save. Test style, size and slider release too.
    await page.evaluate(() => { const f = (window as any).fixture; f.changeKind("pill"); f.setRemote({ pill: { fill: "#ffffff" } }); });
    await page.getByRole("radio", { name: "Glass", exact: true }).click();
    await page.getByRole("radio", { name: "Compact", exact: true }).click();
    got = await page.evaluate(() => (window as any).fixture.result());
    assert.deepEqual(got.patches.slice(-2), [{ pill: { style: "glass" } }, { pill: { size: "compact" } }]);
    assert.equal(got.state.pill.fill, "#ffffff");
    await page.getByRole("radio", { name: "Accent", exact: true }).click();
    await page.getByRole("slider", { name: "Custom accent colour: hue" }).press("ArrowRight");
    got = await page.evaluate(() => (window as any).fixture.result());
    assert.deepEqual(Object.keys(got.patches.at(-1).pill), ["color"]);
    assert.equal(got.state.pill.fill, "#ffffff");
    console.log("ok - real mounted WebKit editor preserves remotely chosen colour and saves only actual edits");
  } finally { await browser.close(); }
}
