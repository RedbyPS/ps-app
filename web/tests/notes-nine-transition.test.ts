// Run: node --experimental-strip-types tests/notes-nine-transition.test.ts
// Master 1.88 Gate 2 (Astra 12, Fable 3): after a 1.87 Mac installs 1.88, the first surface 1.88 draws shows all nine approved
// lines, whatever receipt a 1.87 surface left behind. The pre install card a 1.87 Mac draws itself (its native updater and
// its old page) shows six: no 1.88 code can change an installed app, so that one goes to the developer as a note.
//
// The receipts a 1.87 build can leave: its own What's new record (localStorage ps.whatsNewSeen and settings.whatsNewSeen,
// always the version THAT page runs, so at most "1.87"), and the native "Updated" card marked seen (macUpdate:seen) by an old
// page that loaded before the new web files were in. A "1.88" record can only come from a 1.88 surface, which draws nine.
// The 1.88 surfaces after the install: the "Updated to V1.88" card (views/UpdateFace.tsx DoneCard: catchUpNow, else
// doneNotes with this build's bundle) and the What's new panel (views/WhatsNew.tsx: whatsNewPlan, then updateBlocks).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as W from "../src/core/whatsnew.ts";
import * as N from "../src/core/notehistory.ts";
import * as U from "../src/core/updateface.ts";

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const root = new URL("../", import.meta.url);
const src = (p: string) => readFileSync(new URL(p, root), "utf8");
const notes = JSON.parse(src("ps-notes.json"));
const lines = (v: string): string[] => notes[v]?.en ?? notes[v];
const NINE = lines("1.88");
const history = ["1.87", "1.86", "1.83"].filter((v) => lines(v)?.length).map((v) => ({ version: v, keyword: "", notes: lines(v) }));
const bundle = W.cleanWhatsNew({ version: "1.88", keyword: "Orbit", notes: NINE })!;
const all = [{ version: bundle.version, keyword: bundle.keyword, notes: bundle.notes }, ...history];

/** What the 1.88 panel would list (views/WhatsNew.tsx planNow and updateBlocks), or null when it stays quiet. */
function panel(r: { localSeen?: string | null; syncedSeen?: string | null; deviceRan?: boolean }) {
  const p = W.whatsNewPlan({ version: "1.88", hasNotes: true, accountOlder: true, ...r });
  return p.step === "show" ? N.blocksFor(all, { since: p.since, back: p.back }, "1.88") : null;
}
/** What the 1.88 "Updated to V1.88" card lists (views/UpdateFace.tsx DoneCard): the catch up blocks, or this build's lines. */
function doneCard(r: { localSeen?: string | null; syncedSeen?: string | null; deviceRan?: boolean }): string[] {
  const blocks = panel(r) ?? [];
  return blocks.length > 1 ? blocks[0].notes : U.doneNotes("V1.88", bundle);
}

await ok("the approved 1.88 lines are nine and the 1.88 readers keep every one", () => {
  assert.equal(NINE.length, 9);
  assert.deepEqual(bundle.notes, NINE);
  assert.equal(W.MAX_POINTS, 9);
});
await ok("a 1.87 Mac's own receipt (its What's new record says 1.87): the Updated card and the panel both list nine", () => {
  for (const r of [{ localSeen: "1.87", syncedSeen: "1.87", deviceRan: true }, { localSeen: "1.87", syncedSeen: null, deviceRan: true }, { localSeen: "1.86", syncedSeen: "1.87", deviceRan: true }]) {
    assert.deepEqual(doneCard(r), NINE, JSON.stringify(r));
    const b = panel(r)!;
    assert.equal(b[0].version, "1.88");
    assert.deepEqual(b[0].notes, NINE, "the newest block, open first (core/notehistory.ts startsOpen)");
    assert.equal(N.startsOpen(0, b.length), true);
  }
});
await ok("the Updated card's seen mark taken by an old page (new web files not in yet): the panel still shows nine", () => {
  // The old page records only its own version (1.87); the native card is marked seen, so no Updated card comes. The panel decides.
  assert.deepEqual(panel({ localSeen: "1.87", syncedSeen: "1.87", deviceRan: true })![0].notes, NINE);
});
await ok("a device that kept no record (cleared storage, an old build): the last versions, the newest with all nine", () => {
  const b = panel({ localSeen: null, syncedSeen: "1.86", deviceRan: true })!;
  assert.equal(b[0].version, "1.88");
  assert.deepEqual(b[0].notes, NINE);
  assert.deepEqual(doneCard({ localSeen: null, syncedSeen: "1.86", deviceRan: true }), NINE);
});
await ok("another 1.88 surface came first (the website, the phone): it drew nine; the Mac's Updated card still lists nine", () => {
  assert.equal(panel({ localSeen: "1.87", syncedSeen: "1.88", deviceRan: true }), null, "handled on the other device: the panel stays quiet here");
  assert.deepEqual(doneCard({ localSeen: "1.87", syncedSeen: "1.88", deviceRan: true }), NINE, "the Updated card shows this build's nine regardless");
});
await ok("the 1.88 views use these rules: the Updated card lists this build's bundle, the panel the catch up blocks", () => {
  const face = src("src/views/UpdateFace.tsx");
  assert.match(face, /const \[blocks\] = useState\(\(\) => catchUpNow\(\)\)/);
  assert.match(face, /const notes = doneNotes\(current, whatsNewBundle\(\)\)/);
  assert.match(face, /blocks\.length <= 1 && !!notes\.length/);
  const wn = src("src/views/WhatsNew.tsx");
  assert.match(wn, /const i = \{ version: runningVersion\(\), hasNotes, localSeen: readLocal\(\), syncedSeen: syncedNow\(\), accountOlder: older, deviceRan: deviceNow\(\) \};\n  return eachDeviceOnce\(whatsNewPlan\(i\), \{ \.\.\.i,/, "the same facts as before; what 1.94 adds to the plan is in tests/nameturn.test.ts");
  assert.match(wn, /const v = runningVersion\(\);\n  if \(!v\) return;\n  const s = vaultStore\.get\(\);\n  record\(v,/, "the Updated card's receipt is this page's own version");
});
await ok("the pinned 1.87 build: its receipt can only ever say 1.87, and its own readers stop at six (the pre install card, a note for the developer)", async () => {
  const OLD = new URL("../../../ps187-int/web/", import.meta.url);
  if (!existsSync(new URL("src/core/notehistory.ts", OLD))) { console.log("  (1.87 tree not beside this one)"); return; }
  const wn = readFileSync(new URL("src/views/WhatsNew.tsx", OLD), "utf8");
  assert.match(wn, /export function whatsNewHandled\(\) \{\n  const v = runningVersion\(\);/);
  const N7 = await import(new URL("src/core/notehistory.ts", OLD).href);
  const M7 = await import(new URL("src/core/macupdate.ts", OLD).href);
  assert.equal(N7.BLOCK_LINES, 6);
  assert.equal(M7.cleanMacUpdate({ state: "available", notes: NINE }).notes.length, 6, "the 1.87 page's update row: six");
  // ps-mac 7048859 Sources/UpdateCore.swift cleanNotes .prefix(6) and ui/update.html .slice(0, 6): the native card, six too.
});

console.log(`\n${n} passed`);
