// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/settings-saves.test.ts
// 24 Dec 2026: on the Mac a change in Settings is made in the Tab list, which holds no keys. It hands the change to the main page
// ({type: "looks", patch}), and cleanLooks (src/master.ts) keeps only the fields it knows. Thirteen settings were not on its list or were saved straight
// from the Tab list, which refuses: a click on them did nothing that lasted, and nothing said so.
// This draws every setting of the index a Mac can show, with its real control (views/SettingsGroups.tsx), presses each button, list and slider
// in it with made up data, and follows what was sent: the field must come out of the main page's check, and nothing may be saved by the Tab
// list itself. SAVES_ROOT=<another tree> runs the same on that tree: final 1.94 (f1b20b0c) and 78713513 fail it and name them.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { bundle, fakeBrowser, root as here } from "./fakevault-bundle.ts";

const root = process.env.SAVES_ROOT ? process.env.SAVES_ROOT.replace(/\/?$/, "/") : here;
void build; void bundle; void here;
fakeBrowser();
const g = globalThis as unknown as Record<string, unknown>;
g.document = { ...(g.document as object), createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, getContext: () => null }), head: { appendChild() {} }, body: {}, documentElement: { style: { setProperty() {} }, dataset: {}, classList: { contains: () => true, add() {}, remove() {}, toggle() {} } } };
g.location = { hash: "", search: "", href: "https://fixture.invalid/client/", hostname: "fixture.invalid", origin: "https://fixture.invalid", pathname: "/client/overlay/" };
type Post = { type?: string; patch?: Record<string, unknown> };
const posts: Post[] = [];
g.webkit = { messageHandlers: { ps: { postMessage: (s: unknown) => { posts.push(typeof s === "string" ? JSON.parse(s) : s as Post); } } } };

const { load } = await (async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "master-saves-"))), react = realpathSync(join(root, "node_modules/react"));
  // React as it is, and beside it a list of every host element with a handler that was drawn, and every row kept open.
  writeFileSync(join(dir, "react.cjs"), `const R = require(${JSON.stringify(join(react, "index.js"))}); module.exports = { ...R, useSyncExternalStore: (s, a, b) => R.useSyncExternalStore(s, a, b || a), useContext: (c) => R.useContext(c) ?? globalThis.GEN };`);
  writeFileSync(join(dir, "jsx.cjs"), `const J = require(${JSON.stringify(join(react, "jsx-runtime.js"))}); globalThis.DRAWN = [];
const f = (make) => (type, props, key) => { if (typeof type === "string" && (props.onClick || props.onChange || props.onPointerUp)) globalThis.DRAWN.push({ type, props });
  if (typeof type === "function" && type.name.startsWith("SetRow") && props.body) props = { ...props, open: true }; return make(type, props, key); };
module.exports = { ...J, jsx: f(J.jsx), jsxs: f(J.jsxs) };`);
  const src = (await import("node:fs")).readFileSync;
  const vaultSrc = src(join(root, "src/core/vault.ts"), "utf8"), names = [...vaultSrc.matchAll(/^export (?:async )?(?:function|const|let|class) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const mine = ["vaultStore", "put", "doc", "docs", "PROJECT", "PROJECT_HANDLE", "BASE", "sb", "NEEDS_SYNC", "setMirrorWriter"];
  writeFileSync(join(dir, "vault.ts"), `
let snap: any = null; export const refused: string[] = [];
export const load = (st: object) => { snap = { status: "unlocked", role: "owner", red: true, primary: true, userId: "ps-overlay", lastSync: "2026-12-01T00:00:00Z", local: null, docs: new Map([["s", { id: "s", ws: null, kind: "settings", author: null, updatedAt: "2026-12-01T00:00:00Z", data: st }]]) }; };
export const vaultStore = { get: () => snap, subscribe: () => () => {} };
export const doc = (id: string) => snap.docs.get(id); export const docs = (kind: string) => [...snap.docs.values()].filter((d: any) => d.kind === kind);
export async function put(kind: string, data: any) { refused.push(kind + ": " + Object.keys(data).filter((k) => JSON.stringify(data[k]) !== JSON.stringify(snap.docs.get("s").data[k])).join(" ")); throw new Error("Not from the Tab list."); }   // as the real Tab list
export const setMirrorWriter = () => {};
export const PROJECT = { url: "", key: "", red: true }, PROJECT_HANDLE = "fixture", BASE = "/client/", NEEDS_SYNC = "", sb = new Proxy({}, { get: () => () => ({}) });
${names.filter((x) => !mine.includes(x)).map((x) => `export function ${x}() { return undefined; }`).join("\n")}`);
  const at = (p: string) => JSON.stringify(join(root, "src", p));
  writeFileSync(join(dir, "entry.tsx"), `
import { renderToStaticMarkup } from "react-dom/server"; import { createElement } from "react";
import { CONTROLS } from ${at("views/SettingsGroups.tsx")}; import { SETTINGS, visibleTo } from ${at("core/settingsindex.ts")};
import * as Master from ${at("master.ts")}; import * as TM from ${at("views/TaskMap.tsx")}; import * as V from ${JSON.stringify(join(dir, "vault.ts"))}; import * as RW from ${at("rewind.ts")}; import * as F from ${at("core/features.ts")};
export const load = { MASTER_MAC: Master, CONTROLS, SETTINGS, visibleTo, cleanLooks: Master.cleanLooks, actions: TM.taskMapActions, V, RW, F, draw: (C: any, e: any) => renderToStaticMarkup(createElement(C, { e, preview: () => {} })) };`);
  const features = JSON.parse(src(join(root, "core-root/features.json"), "utf8")).features;
  await build({ entryPoints: [join(dir, "entry.tsx")], outfile: join(dir, "out.mjs"), bundle: true, format: "esm", platform: "node", logLevel: "silent", jsx: "automatic", nodePaths: [join(root, "node_modules")],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }, loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty", ".woff2": "empty" },
    plugins: [{ name: "swap", setup(b) {
      b.onResolve({ filter: /^react$/ }, (a) => (a.importer.includes("/src/") || a.importer.includes(dir) ? { path: join(dir, "react.cjs") } : undefined));
      b.onResolve({ filter: /^react\/jsx-runtime$/ }, (a) => (a.importer.includes("/src/") ? { path: join(dir, "jsx.cjs") } : undefined));
      b.onResolve({ filter: /(^|\/)vault(\.ts)?$/ }, (a) => (a.path.startsWith(".") && (/\/src\/core\//.test(a.importer) ? /^\.\/vault(\.ts)?$/.test(a.path) : /core\/vault(\.ts)?$/.test(a.path)) ? { path: join(dir, "vault.ts") } : undefined));
    } }],
    define: { "import.meta.env": JSON.stringify({ MODE: "ps", DEV: false, BASE_URL: "/client/", VITE_SB_URL: "https://fixture.invalid", VITE_SB_KEY: "fixture" }), __MASTER_VERSION__: JSON.stringify({ name: "V2.00", build: "fixture", keyword: "" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, layer: null, profile: null, features, version: null, own: { othersShared: "on", features: { "client-emails": true, receipts: true } } }), __MASTER_WHATSNEW__: JSON.stringify({ notes: [], history: [] }), __WEB_SRC__: '""', __WEB_BUILT__: '""' } });
  const m = await import(pathToFileURL(join(dir, "out.mjs")).href) as { load: Record<string, never> };
  rmSync(dir, { recursive: true, force: true });
  return m as unknown as { load: { MASTER_MAC: { startMasterOverlay(): void }; CONTROLS: Record<string, unknown>; SETTINGS: { id: string; go?: string; parent?: string }[]; visibleTo(e: unknown, c: unknown): boolean; cleanLooks(p: object): Record<string, unknown>; actions: Record<string, unknown>; V: { load(s: object): void; refused: string[] }; RW: Record<string, unknown>; F: { setFeatureContext(a: string, m: undefined): void }; draw(C: unknown, e: unknown): string } };
})();
const { CONTROLS, SETTINGS, cleanLooks, actions, V, RW } = load;
load.F.setFeatureContext("red", undefined);
// The page says it is the Tab list, exactly as in the app: its savers then hand over instead of saving.
load.MASTER_MAC.startMasterOverlay();
const masterTs = readFileSync(join(root, "src/master.ts"), "utf8"), MasterApp = readFileSync(join(root, "src/views/MasterApp.tsx"), "utf8");

// The Tab list's own wiring (views/MasterApp.tsx): every action is a message to the main page.
const send = (type: string, body: object) => { posts.push({ type, ...body } as Post); };
actions.looks = async (patch: object) => send("looks", { patch });
for (const [k, type, name] of [["scale", "tmScale", "v"], ["homeTz", "homeTz", "id"], ["stHours", "stHours", "v"], ["workStyle", "workStyle", "style"], ["notifyPref", "notifyPref", "on"], ["p1Style", "p1Style", "id"]] as const) {
  assert.ok(MasterApp.includes(`taskMapActions.${k} = async (${name}) => masterPost({ type: "${type}", ${name} })`), `${k} is wired as here`);
  actions[k] = async (v: unknown) => send(type, { [name]: v });
}
actions.sound = async (p: object) => send("sound", p); actions.backdrop = async (v: number, save: boolean) => send("backdrop", { v, save });
if (typeof RW.setRewindRelay === "function") (RW.setRewindRelay as (f: (on: boolean) => void) => void)((on) => send("looks", { patch: { rewindOn: on } }));

const FIXTURE = { ownerName: "Sam", squadFeatures: { "spotlight-money": true }, moneyMine: ["USD", "GBP", "EUR"], autoLockMin: 15, autoReset: "midnight", theme: "system", tmBg: "none", standup: { on: true, hours: true }, newBadges: true, timeEst: { est: true, track: true }, countdown: { mode: "daily", at: "12:00" }, receipts: true, tmRain: "steady", chatFade: 10 };
g.GEN = { st: FIXTURE, gen: { size: null, volume: 40, muted: false, soundOff: false, onMute() {}, homeTz: "", stHours: 24, notifyOn: true, notifyLog: [], afkOn: true } };
/** Does the main page do something with this field of a change from the Tab list? */
const arrives = (patch: Record<string, unknown>): string[] => {
  const out = cleanLooks(patch), rest = masterTs.slice(masterTs.indexOf("export function cleanLooks") + 100);
  return Object.keys(patch).filter((k) => {
    if (out[k] !== undefined) return false;
    return !new RegExp(`(patch|p)\\.${k}\\b`).test(rest);   // an order of its own (dndOp, squadOp, standTest...), read by the main page
  });
};
/** The values a list offers. */
const choices = (c: unknown): string[] => Array.isArray(c) ? c.flatMap(choices) : c && typeof c === "object" && "props" in c ? (c as { type?: unknown; props: { value?: unknown; children?: unknown } }).type === "option" ? [String((c as { props: { value?: unknown } }).props.value)] : choices((c as { props: { children?: unknown } }).props.children) : [];
const fire = (f: unknown, ev: object) => { try { const r = (f as (e: object) => unknown)(ev) as Promise<unknown> | undefined; if (r && typeof r.catch === "function") r.catch(() => {}); } catch { /* a control that needs a real page: what it sent before still counts */ } };
process.on("unhandledRejection", () => {});   // a refused save nobody caught: counted below, not a crash

const lost = new Map<string, Set<string>>(), sent = new Set<string>(), quiet: string[] = [];
const MAC = { red: true, where: "mac", mail: true, mailCan: true, sr: true, pf: true, ck: true, te: true, wr: true };
// 2.00 website rules: the Mac says it has them and how they are set, as ps-mac SiteRulesEngine.json() does.
(g.__ps as { apply(m: object): void }).apply({ type: "psSettings", data: { siteRules: { on: true, how: "after", minutes: 10, choices: [5, 10, 15, 20, 30, 45, 60], sites: ["YouTube", "Netflix"] }, ays: { on: true, sites: ["YouTube", "Netflix"], countdown: 10, pass: 30, phrase: "Yes, I am absolutely sure", today: { prompts: 0, passes: 0 }, passLeft: 0 } } });
const toMac: Post[] = [];
const warn = console.error; console.error = () => {};
for (const e of SETTINGS) {
  const C = CONTROLS[e.id];
  if (!C || (!load.visibleTo(e, MAC) && !load.visibleTo(e, { ...MAC, red: false }))) continue;
  V.load(structuredClone(FIXTURE)); posts.length = 0; V.refused.length = 0;
  const drawn = (g.DRAWN = [] as { type: string; props: Record<string, unknown> }[]);
  try { load.draw(C, e); } catch { /* needs a page: listed as quiet */ }
  posts.length = 0;
  if (e.id === "spotlight-money") assert.equal(drawn.filter((d) => d.type === "select").length, 4, "the converter shows a list for each of his currencies and one more");
  for (const { type, props } of [...drawn]) {
    if (props.disabled) continue;
    const el = { value: "", checked: true, blur() {}, closest: () => null, querySelector: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) };
    const ev = { target: el, currentTarget: el, preventDefault() {}, stopPropagation() {}, button: 0, key: "" };
    if (props.role === "radio" && props["aria-checked"] === true) continue;
    if (type === "select") for (const v of choices(props.children).filter((x) => x !== String(props.value)).slice(0, 2)) { el.value = v; fire(props.onChange, ev); }
    else if (type === "input") { el.value = props.type === "time" ? "07:30" : props.type === "range" || props.type === "number" ? "42" : ""; fire(props.onChange ?? (() => {}), ev); if (props.onPointerUp) fire(props.onPointerUp, ev); }
    else fire(props.onClick ?? (() => {}), ev);
  }
  await new Promise((r) => setTimeout(r, 0));
  if (e.id === "site-rules") toMac.push(...posts);
  if (e.id === "spotlight-money") { const p = posts.map((x) => x.patch ?? {}); assert.ok(p.some((x) => (x.squadFeatures as Record<string, boolean>)?.["spotlight-money"] === false), "the converter goes off"); assert.ok(p.some((x) => Array.isArray(x.moneyMine) && x.moneyMine.length === 4) && p.some((x) => Array.isArray(x.moneyMine) && x.moneyMine.length === 2), "its currencies are sent"); }
  const miss = lost.get(e.id) ?? new Set<string>();
  for (const p of posts) if (p.type === "looks" && p.patch) { sent.add(e.id); for (const k of arrives(p.patch)) miss.add(k); } else sent.add(e.id);
  for (const r of V.refused) if (r.startsWith("settings:")) { sent.add(e.id); for (const k of r.slice(9).trim().split(" ")) miss.add(`${k} (saved by the Tab list itself)`); }
  if (miss.size) lost.set(e.id, miss);
  if (!sent.has(e.id)) quiet.push(e.id);
}
console.error = warn;
console.log(`settings-saves: ${sent.size} settings pressed and followed on the Mac`);
console.log(`nothing to follow here (a page or a list of its own, or it needs the Mac's answer first): ${quiet.join(", ")}`);
for (const [id, k] of lost) console.log(`LOST ${id}: ${[...k].join(", ")}`);
assert.equal(lost.size, 0, `${lost.size} settings do not save on the Mac: ${[...lost.keys()].join(", ")}`);
for (const id of ["welcome-back", "welcome-back-min", "workout-mac", "te-intel", "fuller-history", "day-ends", "ai-done", "posture-on", "posture-every", "rewind", "spotlight-money"]) assert.ok(sent.has(id), `${id} was really pressed`);
{ const said = toMac.filter((p) => p.type === "siteRules") as Record<string, unknown>[];
  assert.ok(said.some((p) => p.on === false) && said.some((p) => p.how === "ask") && [5, 15, 20, 30, 45, 60].every((m) => said.some((p) => p.minutes === m)), `website rules: every press goes to the Mac: ${JSON.stringify(said)}`);
  assert.ok((toMac.filter((p) => p.type === "ays") as Record<string, unknown>[]).some((p) => JSON.stringify(p.sites) === '["Netflix"]'), "a site taken off goes to the one list"); }
assert.ok(sent.size >= 60, `only ${sent.size} followed: the test itself is blind`);
console.log("settings-saves: passed");
process.exit(0);
