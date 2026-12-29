// 2.00: the live switch between the two Mac designs (src/master/mac/). The store as it is built for each version, both ways twenty times,
// what is remembered and what the Mac app hears, where the switch sits, what "Keep on screen" keeps, and that no file reads the
// answer once and keeps it.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { build } from "esbuild";
import { SWITCH_B, switchSpot, SWITCH_H } from "../src/master/mac/spot.ts";
import { cleanKept, keepAt, withKept } from "../src/master/mac/kept.ts";
import { emptyLayout, moveSlot } from "../src/core/tablayout.ts";

const at = (p: string) => new URL(`../${p}`, import.meta.url).pathname;
type Store = typeof import("../src/master/mac/on.ts");
const G = globalThis as unknown as Record<string, unknown>;
let n = 0;
/** on.ts as the bundler makes it: a mode, a version, VITE_MASTER_MAC. */
async function load(o: { mode?: string; version?: string; flag?: string; saved?: string | null; broken?: boolean } = {}) {
  const env: Record<string, string> = { MODE: o.mode ?? "ps", ...(o.flag === undefined ? {} : { VITE_MASTER_MAC: o.flag }) };
  const r = await build({ entryPoints: [at("src/master/mac/on.ts")], bundle: true, write: false, format: "esm", logLevel: "silent", define: { "import.meta.env": JSON.stringify(env), __MASTER_VERSION__: JSON.stringify({ name: o.version ?? "V2.00" }) } });
  const kept = new Map<string, string>(o.saved ? [["mac.design", o.saved]] : []), said: unknown[] = [], ears: ((e: { key: string | null }) => void)[] = [], data: Record<string, string> = {};
  G.localStorage = o.broken ? { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } } : { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
  G.document = { documentElement: { dataset: data } };
  G.window = { addEventListener: (k: string, f: (e: { key: string | null }) => void) => { if (k === "storage") ears.push(f); } };
  G.webkit = { messageHandlers: { ps: { postMessage: (s: string) => { said.push(JSON.parse(s)); } } } };
  const m = await import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString("base64")}#${++n}`) as Store;
  return { m, kept, said, ears, data };
}

test("which builds have the switch, and what they start with", async () => {
  for (const [o, there] of [[{ version: "V1.93" }, false], [{ version: "V1.94" }, true], [{ version: "V1.99" }, true], [{ version: "V2.00" }, true], [{ version: "V2.01" }, true], [{ version: "V10.00" }, true],
    [{ version: "V1.93", flag: "1" }, true], [{ version: "V1.94", flag: "0" }, false], [{ version: "V2.00", flag: "0" }, false], [{ version: "V2.00", mode: "production" }, false], [{ version: "V2.00", mode: "gos" }, false], [{ version: "V2.00", mode: "gos", flag: "1" }, false], [{ version: "V2.00", mode: "production", flag: "1" }, false]] as const) {
    const { m, said, data } = await load(o); m.startMacLook();
    assert.equal(m.MAC_SWITCH, there, JSON.stringify(o)); assert.equal(m.macDesign(), there, "new by default"); assert.equal("mm" in data, there); assert.equal("mmRoom" in data, there, "the room comes with the switch"); assert.deepEqual(said, there ? [{ type: "macDesign", on: true }] : []);
    if (!there) { m.setMacDesign(true); m.followMacDesign(true); assert.equal(m.macDesign(), false, "no switch, no way in"); assert.equal(said.length, 0); }
  }
});
test("remembered on this Mac, before the first paint; storage that cannot be read: the new design, still switchable", async () => {
  const old = await load({ saved: "old" }); assert.equal(old.m.macDesign(), false); old.m.startMacLook(); assert.ok(!("mm" in old.data)); assert.deepEqual(old.said, [{ type: "macDesign", on: false }]);
  const odd = await load({ saved: "what" }); assert.equal(odd.m.macDesign(), true);
  const no = await load({ broken: true }); assert.equal(no.m.macDesign(), true); no.m.setMacDesign(false); assert.equal(no.m.macDesign(), false);
});
test("twenty times both ways: everyone hears each change once, on the page before anyone draws, and no listener stays", async () => {
  const { m, kept, said, data } = await load(); m.startMacLook(); let heard = 0; const base = m.macDesignListeners();
  const off = m.onMacDesign(() => { heard++; assert.equal("mm" in data, m.macDesign()); });
  for (let i = 0; i < 20; i++) { data.mmPane = "meetings"; m.setMacDesign(i % 2 === 1); assert.equal(m.macDesign(), i % 2 === 1); assert.equal(kept.get("mac.design"), i % 2 === 1 ? "new" : "old"); if (i % 2 === 0) assert.ok(!("mmPane" in data), "the old design has no pane"); }
  assert.equal(heard, 20); assert.equal(said.length, 21); m.setMacDesign(true); assert.equal(heard, 20, "the same again is no change"); off(); assert.equal(m.macDesignListeners(), base);
});
test("the app's other pages follow, and never tell it back", async () => {
  const { m, kept, said, ears } = await load(); m.startMacLook(); const was = said.length;
  kept.set("mac.design", "old"); ears.forEach((f) => f({ key: "mac.design" })); assert.equal(m.macDesign(), false); m.followMacDesign(true); assert.equal(m.macDesign(), true); m.followMacDesign("yes"); assert.equal(m.macDesign(), true); ears.forEach((f) => f({ key: "other" })); assert.equal(said.length, was);
});
test("what the Mac app takes is what a page sends (ps-mac MacDesignCore.swift): the same text both ways, and a passed on message is never answered", async () => {
  const { m, said } = await load({ saved: "old" }), raw: string[] = []; const ps = (G.webkit as { messageHandlers: { ps: { postMessage: (s: string) => void } } }).messageHandlers.ps, was = ps.postMessage; ps.postMessage = (s) => { raw.push(s); was(s); };
  m.startMacLook(); m.setMacDesign(true); assert.deepEqual(raw, ['{"type":"macDesign","on":false}', '{"type":"macDesign","on":true}'], "at the start, and at the change, a real true or false");
  for (const on of [false, false, true, false]) { const back = JSON.parse(`{"type":"macDesign","on":${on}}`) as { on: boolean }; m.followMacDesign(back.on); assert.equal(m.macDesign(), on); } assert.equal(said.length, 2);
});
test("a change that waits for its picture: two in one breath end where the last one said", async () => {
  const { m } = await load(); const later: (() => void)[] = []; m.setMacTurner((f) => { later.push(f); }); let heard = 0; m.onMacDesign(() => { heard++; });
  m.setMacDesign(false); assert.equal(m.macDesign(), true); assert.ok(m.macDesignDue()); m.setMacDesign(true); assert.ok(!m.macDesignDue()); later.forEach((f) => f()); assert.equal(m.macDesign(), true); assert.equal(heard, 0);
  m.setMacDesign(false); later.at(-1)!(); assert.equal(m.macDesign(), false); assert.equal(heard, 1);
});
test("no file reads the answer once and keeps it", () => {
  const files: string[] = []; const walk = (d: string) => { for (const f of readdirSync(d)) { const p = `${d}/${f}`; if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f)) files.push(p); } }; walk(at("src"));
  let users = 0;
  for (const f of files) {
    const s = readFileSync(f, "utf8").replace(/\/\/[^\n]*/g, ""); if (/\bMAC_DESIGN\b/.test(s)) assert.fail(`${f}: the old constant`);
    if (!/macDesign|useMacDesign|MAC_SWITCH/.test(s)) continue; users++;
    // A line that starts at the margin runs once, when the file loads.
    for (const l of s.split("\n")) if (/^(export )?(const|let|var) /.test(l) && !/=>|function/.test(l) && !/^export const MAC_SWITCH/.test(l)) assert.doesNotMatch(l, /macDesign\(|useMacDesign\(/, `${f}: ${l.slice(0, 120)}`);
  }
  assert.ok(users >= 10, `${users} files`);
});
test("the switch sits 20 px from the edge under the left column, and steps aside for a panel someone put there", () => {
  const home = { left: 24, bottom: SWITCH_B, free: true }, meets = (s: { left: number; bottom: number }, b: { left: number; right: number; top: number; bottom: number }, vh: number, w = 125) => s.left < b.right && s.left + w > b.left && vh - s.bottom - SWITCH_H < b.bottom && vh - s.bottom > b.top;
  for (const [vw, vh] of [[1280, 800], [1440, 900], [1512, 982], [1710, 1107], [2560, 1440]]) {
    assert.deepEqual(switchSpot(vw, vh, 125, []), home); assert.deepEqual(switchSpot(vw, vh, 125, [{ left: 12, top: 400, right: 300, bottom: vh - SWITCH_B - SWITCH_H }]), home, "one that ends above it is not in its way");
    for (const b of [{ left: 12, top: vh - 200, right: 324, bottom: vh - 12 }, { left: 12, top: vh - 60, right: 324, bottom: vh - 30 }, { left: 12, top: vh - 300, right: 700, bottom: vh - 12 }]) { const s = switchSpot(vw, vh, 125, [b]); assert.ok(s.free && !meets(s, b, vh), JSON.stringify([vw, vh, b, s])); assert.ok(s.left >= 24 && s.left + 125 <= vw - 24); }
    assert.deepEqual(switchSpot(vw, vh, 125, [{ left: 12, top: vh - 100, right: 130, bottom: vh - 12 }]), { left: 138, bottom: SWITCH_B, free: true }, "beside it, still under the left column");
    assert.equal(switchSpot(vw, vh, 125, [{ left: 0, top: vh - 100, right: vw, bottom: vh }]).free, false, "no room at all: under the panel");
  }
});
test("Keep on screen is the new design's own: the saved places never change, and a panel moved since then wins", () => {
  const own = moveSlot(emptyLayout(), "mail", { x: .1, y: .2, w: 300, h: 200 }, "2026-12-23T00:00:00.000Z"), before = JSON.stringify(own), p = { x: 1, y: .3, w: 320, h: 260 };
  assert.equal(withKept(own, {}), own); let k = keepAt({}, own, "meetings", p); k = keepAt(k, own, "mail", null); const d = withKept(own, k);
  assert.deepEqual(d.pos, { meetings: p }); assert.equal(JSON.stringify(own), before); assert.deepEqual(cleanKept(JSON.parse(JSON.stringify(k))), k);
  const moved = moveSlot(own, "meetings", { x: .5, y: .5, w: 300, h: 200 }, "2026-12-23T01:00:00.000Z"); assert.equal(withKept(moved, k).pos.meetings.x, .5);
  assert.deepEqual(keepAt(keepAt({}, own, "meetings", p), own, "meetings", null), {}); assert.deepEqual(cleanKept({ meetings: { pos: { x: "a" }, was: "null" }, nope: { pos: null, was: "" } }), {});
});
