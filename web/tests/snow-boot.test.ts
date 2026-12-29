// The snowy start-up scene on the phones (src/boot/): when it may play, that it never holds the app up, and that it goes completely.
// A tiny stand in page, no browser, no network, no sound. Set SNOW_MAC to the Mac tree to check both have the same drawing code.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log("ok - " + name); };
const src = (f: string) => readFileSync(new URL("../src/" + f, import.meta.url), "utf8");

type Msg = { type: string; [k: string]: unknown };
const sent: Msg[] = [], timers: { f: () => void; every: boolean; ms: number; dead?: boolean }[] = []; let worker: { onmessage?: (e: { data: Msg }) => void; dead?: boolean } | null = null;
const el = (tag: string) => { const e: any = { tag, style: {}, kids: [] as any[], on: {} as Record<string, () => void>, gone: false, setAttribute() {}, animate: () => ({}), addEventListener: (k: string, f: () => void) => { e.on[k] = f; }, remove: () => { e.gone = true; }, append: (c: any) => e.kids.push(c), replaceChildren: (...c: any[]) => { e.kids = c; }, get firstElementChild() { return e.kids[0]; } }; if (tag === "canvas") e.transferControlToOffscreen = () => ({}); return e; };
class Canvas { transferControlToOffscreen() {} }
const body = el("body"), store = new Map<string, string>(); let appUp = false, lockUp = false, seen = "visible", reduce = false, clock = 0;
const doc: any = { visibilityState: "visible", body, createElement: el, querySelector: (q: string) => (q === "#root .lock" ? (lockUp ? {} : null) : appUp || lockUp ? {} : null), addEventListener() {}, removeEventListener() {} };
Object.defineProperty(doc, "visibilityState", { get: () => seen });
Object.assign(globalThis, { document: doc, HTMLCanvasElement: Canvas, innerWidth: 390, innerHeight: 844, devicePixelRatio: 3, matchMedia: () => ({ matches: reduce }), addEventListener() {}, removeEventListener() {},
  sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
  Worker: class { constructor() { worker = this as any; } postMessage(m: Msg) { sent.push(m); } terminate() { (this as any).dead = true; } } });
const add = (every: boolean) => (f: () => void, ms = 0) => { timers.push({ f, every, ms }); return timers.length; }, drop = (id: number) => { if (timers[id - 1]) timers[id - 1].dead = true; };
Object.assign(globalThis, { window: { setTimeout: add(false), setInterval: add(true) }, setTimeout: add(false), clearTimeout: drop, clearInterval: drop });
Object.defineProperty(performance, "now", { value: () => clock });
const poll = () => timers.filter((t) => t.every && !t.dead).forEach((t) => t.f()), all = () => sent.map((m) => m.type), types = () => all().filter((t) => t !== "go"), up = () => { say({ type: "shown" }); snowSeen(); }, say = (m: Msg) => worker!.onmessage!({ data: m });
const fresh = () => { said.length = 0; store.clear(); sent.length = 0; timers.length = 0; body.kids.length = 0; worker = null; appUp = lockUp = false; clock = 0; };
const paint = () => { const f = frames; f.forEach((x) => x()); };
const { startSnow: start, skipSnow, calmSnow, snowSeen, GOS_SPLASH } = await import("../src/boot/snow.ts");
let opening = false;
const said: boolean[] = [], startSnow = () => start({ splash: GOS_SPLASH, ground: "#210004", say: (v: boolean) => said.push(v), opening: () => opening });

ok("a cold start plays it once, over the app, off the page's thread", () => { startSnow(); assert.equal(body.kids.length, 1); assert.deepEqual(types(), ["start"]); assert.equal(sent[0].mode, "full"); startSnow(); assert.equal(body.kids.length, 1); });
ok("it waits for the app and tells the scene the moment it is there", () => { up(); poll(); assert.deepEqual(types(), ["start"]); appUp = true; poll(); assert.deepEqual(types(), ["start", "ready"]); });
ok("taps go through to the app from the gust on, and at the end nothing is left", () => { const layer = body.kids[0]; say({ type: "clearing" }); assert.equal(layer.style.pointerEvents, "none"); say({ type: "done" }); assert.ok(layer.gone); assert.ok(!(worker as any).dead, "the picture goes before what draws it"); timers.filter((t) => t.ms === 600).forEach((t) => t.f()); assert.ok((worker as any).dead); assert.ok(timers.filter((t) => t.every).every((t) => t.dead)); });
ok("a page that reloads itself does not play it again", () => { const s = new Map(store); fresh(); s.forEach((v, k) => store.set(k, v)); startSnow(); assert.equal(body.kids.length, 0); });
ok("a page loaded with nothing on screen never plays it", () => { fresh(); seen = "hidden"; startSnow(); assert.equal(body.kids.length, 0); seen = "visible"; });
ok("a tap skips it; so does being opened for something; Battery Saver makes it light", () => { fresh(); startSnow(); say({ type: "shown" }); calmSnow(); body.kids[0].on.pointerdown(); skipSnow(); assert.deepEqual(types(), ["start", "light", "skip", "skip"]); say({ type: "done" }); });
ok("an app that never shows anything does not keep it up: 8 s, then the gust; 13 s, then gone whatever happens", () => { fresh(); startSnow(); up(); clock = 7900; poll(); assert.deepEqual(types(), ["start"]); clock = 8001; poll(); assert.deepEqual(types(), ["start", "ready"]); const last = timers.find((t) => t.ms === 13000)!; last.f(); assert.ok(body.kids[0].gone); });
ok("the shell is told once, whatever happens, so its start screen never stays", () => { fresh(); startSnow(); say({ type: "shown" }); timers.filter((t) => !t.every && t.ms === 50).forEach((t) => t.f()); say({ type: "done" }); assert.deepEqual(said, [true]); said.length = 0; startSnow(); assert.deepEqual(said, [false]); fresh(); startSnow(); say({ type: "done" }); assert.deepEqual(said, [false]); });
ok("no fixed wait: an app that is there before the scene has drawn anything gets none, and the shell hears it then", () => { fresh(); startSnow(); assert.equal(sent[0].cover, 0); assert.equal(sent[0].clear, 0); appUp = true; poll(); assert.deepEqual(types(), ["start", "stop"]); assert.ok(body.kids[0].gone); assert.deepEqual(said, [false]); });
ok("a first frame still under the start screen is not a scene yet: the app wins", () => { fresh(); startSnow(); say({ type: "shown" }); appUp = true; poll(); assert.deepEqual(types(), ["start", "stop"]); assert.deepEqual(said, [false]); });
ok("the scene stands still until the start screen is really gone, or 1.5 s with no answer", () => { fresh(); startSnow(); assert.equal(sent[0].hold, true); say({ type: "shown" }); assert.deepEqual(all(), ["start"]); snowSeen(); snowSeen(); assert.deepEqual(all(), ["start", "go"]);
  say({ type: "done" }); fresh(); startSnow(); snowSeen(); assert.deepEqual(all(), ["start"]); say({ type: "shown" }); assert.deepEqual(all(), ["start", "go"]);
  say({ type: "done" }); fresh(); startSnow(); say({ type: "shown" }); timers.filter((t) => !t.every && t.ms === 50).forEach((t) => t.f()); timers.find((t) => t.ms === 1500)!.f(); assert.deepEqual(all(), ["start", "go"]); say({ type: "done" }); });
ok("the sign in screen of a phone that opens by itself is not the app yet, 4 s at most; a real one is", () => { fresh(); opening = true; startSnow(); up(); lockUp = true; clock = 900; poll(); assert.deepEqual(types(), ["start"]); lockUp = false; appUp = true; poll(); assert.deepEqual(types(), ["start", "ready"]);
  say({ type: "done" }); fresh(); startSnow(); up(); lockUp = true; clock = 4001; poll(); assert.deepEqual(types(), ["start", "ready"]); say({ type: "done" }); opening = false; fresh(); startSnow(); up(); lockUp = true; poll(); assert.deepEqual(types(), ["start", "ready"]); say({ type: "done" }); });
ok("opened for something before anything is drawn: no scene, and the start screen waits for the app", () => { fresh(); startSnow(); skipSnow(); assert.deepEqual(types(), ["start", "stop"]); assert.ok(body.kids[0].gone); assert.deepEqual(said, []); say({ type: "shown" }); appUp = true; assert.deepEqual(said, []); poll(); assert.deepEqual(said, [false]); say({ type: "done" }); });
ok("Reduce Motion: the start screen is the still picture on GrapheneOS, the iPhone asks for one", () => { fresh(); reduce = true; startSnow(); assert.deepEqual(types(), []); assert.deepEqual(said, []); appUp = true; poll(); assert.deepEqual(said, [false]); fresh(); start({ ground: "#0D0A0E" }); assert.equal(sent[0].mode, "still"); assert.equal(sent[0].hold, false); say({ type: "done" }); reduce = false; });
ok("both phone pages start it, never over the guide or Connect", () => { assert.match(src("gos/main.tsx"), /^startSnow\(\{ splash: GOS_SPLASH, ground: "#210004", say:/m); assert.match(src("mobile/main.tsx"), /if \(FIRST === "app"\) startSnow\(\{ ground: "#0D0A0E" \}\);/); });
ok("silent, nothing from the network but its own files, no dashes, no words", () => { for (const f of ["boot/snow.ts", "boot/snow-scene.js", "boot/snow-worker.js"]) { const s = src(f); assert.doesNotMatch(s, /https?:|new Audio|AudioContext|[\u2013\u2014]/); } assert.doesNotMatch(src("boot/snow.ts"), /textContent|innerHTML/); });
const mac = process.env.SNOW_MAC;
if (mac && existsSync(`${mac}/ui/snow.html`)) ok("the Mac's page has the same drawing code, byte for byte", () => { const h = readFileSync(`${mac}/ui/snow.html`, "utf8"); assert.equal(h.split("/* scene:begin */\n")[1].split("/* scene:end */")[0], src("boot/snow-scene.js")); });
else console.log("skip - the Mac tree (set SNOW_MAC)");
console.log(`\n${n} passed`);
