// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/phone-design.test.ts
// "New design" on the phones (src/gos/master/on.ts, design.ts, designstart.ts): who has the switch, what a start shows, twenty times both
// ways, storage that is blocked or full, waiting for a set, a rest, a note, a call and a save, a lock in the middle, and no loop of starts.
// A stand in phone: every "start" loads the page's code fresh on the same storage. No browser, no network, no sound.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const at = (p: string) => new URL(`../${p}`, import.meta.url).pathname, src = (p: string) => readFileSync(at(p), "utf8");
const G = globalThis as unknown as Record<string, unknown>;
type Page = typeof import("../src/gos/master/design.ts") & typeof import("../src/gos/master/on.ts");
const made = new Map<string, string>(); let n = 0;
async function code(mode: string, version: string, flag?: string) {
  const k = `${mode} ${version} ${flag}`; if (made.has(k)) return made.get(k)!;
  const r = await build({ stdin: { contents: `export * from ${JSON.stringify(at("src/gos/master/design.ts"))}; export * from ${JSON.stringify(at("src/gos/master/on.ts"))};`, resolveDir: at("."), loader: "ts" }, bundle: true, write: false, format: "esm", logLevel: "silent",
    define: { "import.meta.env": JSON.stringify({ MODE: mode, ...(flag ? { VITE_MASTER_PHONE: flag } : {}) }), __MASTER_VERSION__: JSON.stringify({ name: version }), "process.env.NODE_ENV": '"production"' } });
  made.set(k, r.outputFiles[0].text); return r.outputFiles[0].text;
}
class Phone {
  disk = new Map<string, string>(); full = false; blocked = false; starts = 0; restarts = 0; data: Record<string, string> = {}; mode: string; version: string; mobile: boolean; flag?: string; page!: Page;
  busy = false; saved = true; saves = 0; hold: Promise<void> | null = null;
  constructor(o: { mode?: string; version?: string; mobile?: boolean; flag?: string } = {}) { this.mode = o.mode ?? "gos"; this.version = o.version ?? "V1.94"; this.mobile = !!o.mobile; this.flag = o.flag; }
  use() {
    G.localStorage = { getItem: (k: string) => { if (this.blocked) throw new Error("blocked"); return this.disk.get(k) ?? null; }, setItem: (k: string, v: string) => { if (this.blocked || this.full) throw new Error("QuotaExceededError"); this.disk.set(k, v); }, removeItem: (k: string) => { if (this.blocked) throw new Error("blocked"); this.disk.delete(k); } };
    if (this.mobile) G.__psMobile = true; else delete G.__psMobile;
    this.data = {}; G.document = { documentElement: { dataset: this.data } };
  }
  /** A start of the page: everything read again. */
  async start() {
    this.use(); this.starts++; let asked = 0;
    const p = this.page = await import(`data:text/javascript;base64,${Buffer.from(await code(this.mode, this.version, this.flag)).toString("base64")}#${++n}`) as Page;
    p.startMasterLook();
    p.setDesignDeps({ busy: () => this.busy, save: async () => { this.saves++; if (this.hold) await this.hold; return this.saved; }, restart: () => { asked++; assert.equal(asked, 1, "one page starts again once"); this.restarts++; } });
    return p;
  }
  /** What the person does, and the new start that follows, if one was asked for. */
  async does(f: (p: Page) => Promise<unknown>) { const was = this.restarts; await f(this.page); if (this.restarts > was) await this.start(); return this.page; }
}

test("who has the switch: the two phone apps from 1.94, never the website, never the Mac", async () => {
  for (const [o, there] of [[{ mode: "gos" }, true], [{ mode: "production", mobile: true }, true], [{ mode: "gos", version: "V2.00" }, true], [{ mode: "gos", version: "V1.93" }, false], [{ mode: "production", mobile: true, version: "V1.93" }, false],
    [{ mode: "production" }, false], [{ mode: "ps" }, false], [{ mode: "gos", flag: "0" }, false], [{ mode: "gos", version: "V1.93", flag: "1" }, true]] as const) {
    const x = new Phone(o), p = await x.start(); assert.equal(p.PHONE_SWITCH, there, JSON.stringify(o)); assert.equal(p.MASTER, there, "new as it comes"); assert.equal(p.MASTER_GYM, there); assert.equal("master" in x.data, there); assert.equal("masterGym" in x.data, there);
    if (!there) { x.disk.set("phone.design", "old"); await x.does((q) => q.setPhoneDesign(false)); await x.does((q) => q.designOpened()); assert.equal(x.restarts, 0); assert.equal(x.disk.get("phone.design"), "old", "not touched"); }
  }
});
test("read before the first paint; anything odd, and storage that cannot be read: the new design", async () => {
  for (const [v, want] of [["old", false], ["new", true], ["what", true], ["", true], [null, true]] as const) { const x = new Phone(); if (v !== null) x.disk.set("phone.design", v); const p = await x.start(); assert.equal(p.MASTER, want, String(v)); assert.equal(p.MASTER_GYM, want); assert.equal("master" in x.data, want); assert.equal(p.phoneDesign().on, want); }
  const x = new Phone(); x.disk.set("phone.design", "old"); x.blocked = true; assert.equal((await x.start()).MASTER, true);
  assert.match(src("src/gos/main.tsx"), /startPhoneDesign\(\);[\s\S]*startGos\(\);/, "the shell hears it before ready");
  assert.match(src("src/gos/main.tsx"), /startMasterLook\(\);[^\n]*\nstartPhoneDesign\(\);[\s\S]*createRoot/); assert.match(src("src/mobile/app.tsx"), /startMasterLook\(\);[^\n]*\nstartPhoneDesign\(\);[\s\S]*export default/);
});
test("twenty times both ways: one start for each change, always in what was asked", async () => {
  for (const o of [{ mode: "gos" }, { mode: "production", mobile: true }]) {
    const x = new Phone(o); await x.start();
    for (let i = 0; i < 20; i++) { const on = i % 2 === 1; await x.does((p) => p.setPhoneDesign(on)); assert.equal(x.page.MASTER, on); assert.deepEqual(x.page.phoneDesign(), { on, say: null }); assert.equal("master" in x.data, on); await x.does((p) => p.designOpened()); await x.does((p) => p.setPhoneDesign(on)); }
    assert.equal(x.restarts, 20); assert.equal(x.starts, 21, "nothing starts by itself");
  }
});
test("a set, a rest, a note or a call: it waits and says so, and changes when Master is opened the next time", async () => {
  const x = new Phone(); await x.start(); x.busy = true;
  await x.does((p) => p.setPhoneDesign(false)); assert.equal(x.restarts, 0); assert.equal(x.saves, 0, "nothing typed is touched either"); assert.deepEqual(x.page.phoneDesign(), { on: false, say: "later" }); assert.equal(x.disk.get("phone.design"), "old");
  await x.does((p) => p.designOpened()); assert.equal(x.restarts, 0, "still busy"); assert.equal(x.page.phoneDesign().say, "later");
  x.busy = false; await x.does((p) => p.designOpened()); assert.equal(x.restarts, 1); assert.equal(x.page.MASTER, false); assert.equal(x.page.phoneDesign().say, null);
  // Back again before it happened: nothing to do, nothing said.
  x.busy = true; await x.does((p) => p.setPhoneDesign(true)); await x.does((p) => p.setPhoneDesign(false)); assert.deepEqual(x.page.phoneDesign(), { on: false, say: null }); x.busy = false; await x.does((p) => p.designOpened()); assert.equal(x.restarts, 1);
  // Closed while it waited: the next start has it.
  x.busy = true; await x.does((p) => p.setPhoneDesign(true)); x.busy = false; await x.start(); assert.equal(x.page.MASTER, true); assert.equal(x.restarts, 1);
});
test("a save on its way, or one that fails: no start until everything is on this phone", async () => {
  const x = new Phone(); await x.start(); x.saved = false; await x.does((p) => p.setPhoneDesign(false)); assert.equal(x.restarts, 0); assert.equal(x.page.phoneDesign().say, "later"); x.saved = true; await x.does((p) => p.designOpened()); assert.equal(x.restarts, 1);
  // Something begins while it saves (a rest starts, the phone locks and a note opens).
  let go = () => {}; x.hold = new Promise<void>((r) => { go = r; }); const p = x.page.setPhoneDesign(true); await new Promise((r) => setTimeout(r, 0)); x.busy = true; go(); await p; assert.equal(x.restarts, 1); assert.equal(x.page.phoneDesign().say, "later");
  // Two presses in one breath: the last one counts, one start at most.
  x.busy = false; x.hold = new Promise<void>((r) => { go = r; }); const a = x.page.setPhoneDesign(false), b = x.page.setPhoneDesign(true); go(); await Promise.all([a, b]); assert.equal(x.restarts, 2); assert.equal(x.disk.get("phone.design"), "new");
});
test("the phone's shell hears the choice at once, also while it waits, and never one that was not kept", async () => {
  const x = new Phone(), said: boolean[] = []; await x.start(); x.page.setDesignDeps({ busy: () => true, save: async () => true, restart: () => { x.restarts++; }, tell: (v) => said.push(v) });
  await x.page.setPhoneDesign(false); await x.page.setPhoneDesign(true); assert.deepEqual(said, [false, true]); x.full = true; await x.page.setPhoneDesign(false); assert.deepEqual(said, [false, true, true]); assert.equal(x.restarts, 0);
  assert.match(src("src/gos/master/designstart.ts"), /gosPost\(\{ type: "design", on: MASTER, next \}\)/);
});
test("something that throws counts as busy", async () => { const x = new Phone(); await x.start(); x.page.setDesignDeps({ busy: () => { throw new Error("x"); }, save: async () => true, restart: () => { x.restarts++; } }); await x.page.setPhoneDesign(false); assert.equal(x.restarts, 0); assert.equal(x.page.phoneDesign().say, "later"); });
test("a full or blocked phone: it says so, stays as it is and never starts again", async () => {
  for (const how of ["full", "blocked"] as const) { const x = new Phone(); await x.start(); x[how] = true; for (let i = 0; i < 5; i++) { await x.does((p) => p.setPhoneDesign(false)); assert.deepEqual(x.page.phoneDesign(), { on: true, say: "lost" }); await x.does((p) => p.designOpened()); } assert.equal(x.restarts, 0); x[how] = false; await x.does((p) => p.setPhoneDesign(false)); assert.equal(x.page.MASTER, false); }
  // Full while the old design shows: the way to the new one still works.
  const x = new Phone(); x.disk.set("phone.design", "old"); await x.start(); x.full = true; await x.does((p) => p.setPhoneDesign(true)); assert.equal(x.page.MASTER, true); assert.equal(x.restarts, 1);
});
test("the choice disappears while it waits: no start for nothing", async () => { const x = new Phone(); await x.start(); x.busy = true; await x.does((p) => p.setPhoneDesign(false)); x.busy = false; x.disk.clear(); await x.does((p) => p.designOpened()); assert.equal(x.restarts, 0); });
test("the row stands in the new Settings and in the old ones, on the phones too, and the words are the few there are", () => {
  assert.match(src("src/core/settingsindex.ts"), /MAC_SWITCH \|\| PHONE_SWITCH \? \[\{ id: "mac-design"/); assert.match(src("src/core/settingsplaces.ts"), /rows: "mac-design look/); assert.match(src("src/views/SettingsGroups.tsx"), /"mac-design": PHONE_SWITCH \? PHONE_CONTROLS\["mac-design"\]/);
  for (const f of ["src/gos/master/design.ts", "src/gos/master/designstart.ts", "src/gos/master/words.ts"]) assert.ok(!/[\u2013\u2014]/.test(src(f)), f);
  assert.match(src("src/views/TaskMap.tsx"), /className="tm-title tm-title-edit" contentEditable/); assert.match(src("src/gos/master/designstart.ts"), /\[role='dialog'\]:not\(\.tm-overlay\)/, "the list's own heading is not a note being typed");
  const s = src("src/gos/master/designstart.ts"); for (const w of ["typing()", "rest.now()", "fitnessNow().open", "inMeeting()", "allSaved()"]) assert.ok(s.includes(w), w);
});
