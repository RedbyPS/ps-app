// 1.93 Grace: the page hooks the native Mac app and the GrapheneOS Install rely on (design section 4, R6; native review 2).
// Fictional only, no network, no browser. Run: node --experimental-strip-types tests/grace-hooks.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { build } from "esbuild";
import { holdEdit, holdUnsaved, installSaveNow, saveBeforeLeaving, saveNow, setFrozen, freezeGate, isFrozen } from "../src/core/savenow.ts";

let passed = 0, failed = 0;
const ok = async (name: string, f: () => unknown) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).stack || e).split("\n").slice(0, 6).join("\n    ")}`); }
};
const fakeWin = () => {
  const on = new Map<string, ((e: any) => void)[]>();
  return { on, w: { addEventListener: (t: string, f: (e: any) => void) => { on.set(t, [...(on.get(t) ?? []), f]); } } as any };
};
const fakeDoc = () => {
  const on = new Map<string, ((e: any) => void)[]>();
  return { on, d: { activeElement: null, visibilityState: "visible", addEventListener: (t: string, f: (e: any) => void) => { on.set(t, [...(on.get(t) ?? []), f]); } } as any };
};

await ok("freeze: new writes wait at the gate and go again on thaw; nothing else is needed", async () => {
  assert.equal(isFrozen(), false);
  setFrozen(true);
  let passedGate = false;
  const p = freezeGate().then(() => { passedGate = true; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(passedGate, false, "held while frozen");
  setFrozen(false);
  await p;
  assert.equal(passedGate, true, "let go");
});

await ok("__psFreeze(true) stops keys, pointers, pastes and drops before they reach the page, without unmounting; false lets them through", () => {
  const { w } = fakeWin(), { d, on } = fakeDoc();
  installSaveNow(w, d, async () => true, () => false, () => 0);
  assert.equal(w.__psFreeze(true), true);
  const ev = () => { const e = { stopped: 0, preventDefault() { this.stopped++; }, stopImmediatePropagation() { this.stopped++; }, stopPropagation() {} }; return e; };
  for (const t of ["keydown", "beforeinput", "paste", "drop", "pointerdown", "click"]) {
    const e = ev();
    for (const f of on.get(t) ?? []) f(e);
    assert.ok(e.stopped >= 1, `${t} is held`);
  }
  assert.equal(w.__psFreeze(false), false);
  const e = ev();
  for (const f of on.get("keydown") ?? []) f(e);
  assert.equal(e.stopped, 0, "thawed: input goes through");
});

await ok("__psSaveNow asks the live editor (a mini task awaiting Enter) and waits for its save's answer; an unmount first leaves nothing to add (the order native must keep)", async () => {
  let added = 0, pendingAdd: Promise<void> | null = null;
  const off = holdEdit(() => { pendingAdd = new Promise<void>((r) => setTimeout(() => { added++; r(); }, 40)); return pendingAdd; }, "leave");
  const settle = async () => added === 1;
  assert.equal(await saveNow({ settle }), true, "flushed and acknowledged before answering");
  assert.equal(added, 1);
  off();   // the editor unmounted: its registration is gone
  added = 0;
  assert.equal(await saveNow({ settle: async () => true }), true, "nothing left to add after an unmount");
  assert.equal(added, 0, "so native must ask before hiding the list (never infer from an unmount)");
  const off2 = holdEdit(() => Promise.reject(new Error("refused")), "leave");
  assert.equal(await saveNow({ settle: async () => true }), false, "a refused editor save is not saved");
  off2();
});

await ok("an unsent reply (or a signature still waiting) makes the page not saved: __psAllSaved and __psSaveNow say false; gone, both say true", async () => {
  const { w } = fakeWin(), { d } = fakeDoc();
  installSaveNow(w, d, async () => true, () => false, () => 7);
  let unsent = true;
  const off = holdUnsaved(() => unsent);
  assert.equal(w.__psAllSaved(), false);
  assert.equal(await w.__psSaveNow(), false);
  unsent = false;
  assert.equal(w.__psAllSaved(), true);
  assert.equal(await w.__psSaveNow(), true);
  assert.equal(w.__psEditGen(), 7);
  off();
});

await ok("saveBeforeLeaving: a page without the hook, an error or a timeout is never permission", async () => {
  assert.equal(await saveBeforeLeaving(undefined), false);
  assert.equal(await saveBeforeLeaving({ addEventListener() {} } as any), false);
  assert.equal(await saveBeforeLeaving({ addEventListener() {}, __psSaveNow: () => Promise.reject(new Error("x")) } as any), false);
  assert.equal(await saveBeforeLeaving({ addEventListener() {}, __psSaveNow: () => new Promise(() => {}) } as any, 50), false);
  assert.equal(await saveBeforeLeaving({ addEventListener() {}, __psSaveNow: async () => "yes" } as any), false, "only true counts");
});

await ok("GrapheneOS: the real entry installs the hooks before the app renders, and Install calls the installer zero times while unsaved, once after", async () => {
  const entry = readFileSync(new URL("../src/gos/main.tsx", import.meta.url), "utf8");
  assert.ok(entry.indexOf("installSaveNow(window, document, settled, () => !allSaved(), editGen)") > 0, "hooks installed in src/gos/main.tsx");
  assert.ok(entry.indexOf("installSaveNow(") < entry.indexOf("createRoot("), "before the first render");
  const vite = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
  assert.ok(vite.includes('"/src/gos/main.tsx"'), "the phone build's entry is src/gos/main.tsx");
  // The Install handler itself, bundled with a stand in bridge that counts installer calls.
  const out = await build({ entryPoints: [new URL("../src/gos/GosUpdate.tsx", import.meta.url).pathname], bundle: true, write: false, format: "cjs", platform: "browser", jsx: "automatic", logLevel: "silent",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty" },
    define: { "import.meta.env": JSON.stringify({ MODE: "gos", DEV: false, BASE_URL: "/client/" }), "process.env.NODE_ENV": '"production"', __MASTER_VERSION__: "{}", __MASTER_BUILD__: "{}", __MASTER_WHATSNEW__: '""' },
    plugins: [{ name: "fake-bridge", setup(b) {
      b.onResolve({ filter: /\/bridge$|^\.\/bridge$/ }, (a) => a.importer.includes("GosUpdate") ? { path: "fake-bridge", namespace: "fake" } : undefined);
      b.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: "export const gos = { installUpdate() { globalThis.__installs = (globalThis.__installs||0) + 1; }, checkUpdate() {} }; export const haptic = () => {}; export const useGos = () => ({}); ", loader: "js" }));
    } }],
  }).catch((e) => { throw new Error(`bundle: ${(e as Error).message.slice(0, 300)}`); });
  const mod = { exports: {} as any };
  const ctx: any = { module: mod, exports: mod.exports, console, setTimeout, clearTimeout, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, navigator: { userAgent: "x" }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.document = { addEventListener() {}, activeElement: null };
  vm.createContext(ctx);
  new vm.Script(out.outputFiles[0].text).runInContext(ctx);
  const installWhenSaved = mod.exports.installWhenSaved as (r: (x: boolean) => void, w?: any, install?: () => void) => Promise<boolean>;
  let installs = 0, refused: boolean | null = null;
  const install = () => { installs++; };
  assert.equal(await installWhenSaved((r) => { refused = r; }, { addEventListener() {} }, install), false, "no hook: refused");
  assert.equal(refused, true);
  let dirty = true;
  const { w } = fakeWin(), { d } = fakeDoc();
  installSaveNow(w, d, async () => !dirty, () => dirty, () => 0);
  assert.equal(await installWhenSaved((r) => { refused = r; }, w, install), false, "unsaved: refused");
  assert.equal(installs, 0, "zero installer calls while unsaved");
  dirty = false;
  assert.equal(await installWhenSaved((r) => { refused = r; }, w, install), true);
  assert.equal(installs, 1, "exactly one after it is saved");
  assert.equal(refused, false);
});

await ok("native round 2: freeze owners: the page stays frozen while any owner holds it; a release removes only its own token; __psAllSaved(token) is false once that token no longer holds", async () => {
  const { w } = fakeWin(), { d } = fakeDoc();
  installSaveNow(w, d, async () => true, () => false, () => 0);
  assert.equal(w.__psFreeze("quit", true), true);
  assert.equal(w.__psFreeze("update", true), true);
  assert.equal(w.__psFreeze("quit", false), false, "quit released only its own");
  assert.equal(isFrozen(), true, "still frozen for update");
  assert.equal(w.__psAllSaved("quit"), false, "quit's check no longer holds");
  assert.equal(w.__psAllSaved("update"), true);
  let through = false;
  const p = freezeGate().then(() => { through = true; });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(through, false, "a new write waits");
  assert.equal(w.__psFreeze("update", false), false);
  await p;
  assert.equal(isFrozen(), false);
  assert.equal(w.__psFreeze(true), true, "the boolean form is owner native");
  w.__psFreeze(false);
  assert.equal(isFrozen(), false);
});

await ok("native round 2: a draft that existed before the freeze flushes through the gate during __psSaveNow (new input stays held)", async () => {
  const { w } = fakeWin(), { d } = fakeDoc();
  installSaveNow(w, d, async () => true, () => false, () => 0);
  let wrote = 0;
  const off = holdEdit(async () => { await freezeGate(); wrote++; }, "leave");   // its save passes the vault's write gate
  w.__psFreeze("quit", true);
  assert.equal(await w.__psSaveNow(), true, "flushed, not stuck behind the freeze");
  assert.equal(wrote, 1);
  assert.equal(isFrozen(), true, "frozen again for anything new");
  off(); w.__psFreeze("quit", false);
});

await ok("native round 2: the Second Computer window's unsent message and new job prompt, and the Reply window's recipient, subject and quick reply editor count as not saved", () => {
  const sw = readFileSync(new URL("../src/views/SecondWindow.tsx", import.meta.url), "utf8");
  assert.match(sw, /unsentMsg\.current = !!text\.trim\(\) \|\| att\.length > 0;\s+useEffect\(\(\) => holdUnsaved\(\(\) => unsentMsg\.current\), \[\]\);/);
  // Every field of the New Job form, the optional "Only one area" included (final native review).
  const job = sw.slice(sw.indexOf("function NewJob("), sw.indexOf("function NewJob(") + 4000);
  const states = [...job.matchAll(/const \[(\w+), set\w+\] = useState/g)].map((m) => m[1]);
  const tracked = job.match(/const jobNow = JSON\.stringify\(\[([^\]]+)\]\)/)?.[1] ?? "";
  for (const f of states) assert.ok(new RegExp(`\\b${f}\\b`).test(tracked), `New Job field ${f} counts as not saved`);
  assert.ok(states.includes("only") && /\bonly\b/.test(tracked), "the optional area field");
  assert.match(job, /typedJob\.current = jobNow !== jobStart\.current;\s+useEffect\(\(\) => holdUnsaved\(\(\) => typedJob\.current\), \[\]\);/);
  const rw = readFileSync(new URL("../src/views/ReplyWindow.tsx", import.meta.url), "utf8");
  assert.match(rw, /unsavedNow\.current = dirty \|\| to !== startTo\.current \|\| subject !== startSubject\.current \|\| withQuote !== startQuote\.current \|\| sig !== sigSaved\.current \|\| JSON\.stringify\(mode\) !== modeSaved\.current;/);
  assert.match(rw, /typedNow\.current = typed !== null;\s+useEffect\(\(\) => holdUnsaved\(\(\) => typedNow\.current\), \[\]\);/, "a range number typed, not taken");
  assert.match(rw, /function Schedule\([\s\S]{0,400}useEffect\(\(\) => holdUnsaved\(\(\) => true\), \[\]\);/, "a send time being picked");
  assert.match(rw, /editing\.current = !!edit;\s+useEffect\(\(\) => holdUnsaved\(\(\) => editing\.current\), \[\]\);/);
  assert.ok(!/holdEdit\(/.test(sw) && !/holdEdit\(/.test(rw), "nothing in them is sent or started by a save (no flush registered)");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
