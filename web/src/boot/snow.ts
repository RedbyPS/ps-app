// The snowy start-up scene on the phones (the developer, 23 Dec 2026: "For the startup animation, do a snowey themed one instead now").
// GrapheneOS (src/gos/main.tsx) and the iPhone web app (src/mobile/main.tsx) start it first thing; the Mac app has the same
// scene in its own start window (ps-mac ui/snow.html, Cake.swift). The drawing is snow-scene.js, the same file everywhere.
//
//  - Once per cold start: a page that reloads itself (an update) does not play it again, and a page the phone loads in the
//    background with nothing on screen never plays it.
//  - The app loads behind it, untouched. How often it plays is one number, SHORT below. 0: only while the app loads. The gust starts
//    the moment the app has something to show, and an app that is there before the scene can be seen gets no scene at all.
//    0.9: a short one at every cold start. Never later than HOLD_MS.
//  - The sign in screen a phone shows for a moment while it opens by itself is not the app yet (opening below).
//  - A tap or a key skips it. Being opened for something (a reminder, Add task) skips it too.
//  - Reduce Motion: one still picture (on GrapheneOS the start screen itself), gone the moment the app is ready. Low Power: half the frames, a smaller picture.
//  - It ends by removing everything it made: the canvas, the worker, the graphics memory. Silent.
//  - From 1 January the New Year scene takes the snow's place for a while (newyear.ts has the rule and the one switch, newyear-scene.js the
//    drawing). Everything above stays true for it, with two differences on the very first start of a year: it stays FIRST seconds although
//    the app is already there (a tap or a key goes straight on), and its last lights drift on over the open app. Reduce Motion, and a phone
//    with little memory: a still picture that comes and goes softly.
import "./snow-scene.js";
import { newYearStart, newYearWords } from "./newyear.ts";

type Player = { go?(): void; ready(): void; skip(): void; stop(): void; light(): void; resize(): void };
/** GrapheneOS's own start screen shows the M already (ps-gos themes.xml, ic_master_front on ic_master_back #210004). The scene opens
 *  on that same picture. Its art is 288 dp in the middle of the screen, the logo 295.2 of its 432 px across, 0.24 and 0.9 dp off the
 *  middle (measured on the xxxhdpi picture). New art there: measure again. */
export const GOS_SPLASH = { size: 196.8, dx: 0.24, dy: 0.9 };
type From = { splash?: typeof GOS_SPLASH; ground: string; say?: (shown: boolean) => void; opening?: () => boolean };
type Told = { shown(): void; clearing(): void; fading(seconds: number): void; done(): void };
type Scene = (c: HTMLCanvasElement, o: Record<string, unknown>) => unknown;
type Engine = { play(c: HTMLCanvasElement, o: Record<string, unknown>): Player; TIME: { phoneClear: number } };

/** THE one number for the phones, in seconds. 0: the scene plays only while the app loads, so a fast start has none. 0.9: a short one
 *  at every cold start, 0.9 s from its first frame to the clear app, and taps go through from the gust on (after 0.25 s of it). */
const SHORT = 0;
const COVER = SHORT * .28, CLEAR = SHORT * .72;   // the gust may start after COVER and takes CLEAR (0: the scene's own 1.15 s)
/** The first start of a year: how long the New Year scene covers the app at least, in seconds, once a year on each phone. THE one number for it. */
const FIRST = 2.3;
const PLAYED = "snow.played", HOLD_MS = 8000, OPENING_MS = 4000, FIRST_MS = 1200, GONE_MS = 1500;
const LOGO = new URL("./snow-logo.webp", import.meta.url).href, MATTE = new URL("./snow-matte.webp", import.meta.url).href;
/** The app has something to show: its home, or the sign in with its fields and buttons. */
const APP = ".gos-home, #root button, #root input", LOCK = "#root .lock";

let live: { player: Player | null; end(): void; none(): void; gone(): void; aside(): boolean } | null = null;
/** Opened for something (the shell's "open" message): straight to it, with no scene at all if it has not drawn anything yet. */
export function skipSnow() { if (!live?.aside()) live?.none(); }
/** A call or an alarm is on (the shell says so once, in January): the New Year is not for now. The snow never asked, so it stays as it was. */
export function newYearNotNow() { live?.aside(); }
/** The shell's start screen is really gone (its "snow:gone" message): the scene starts to move now, so the M never jumps. */
export function snowSeen() { live?.gone(); }
/** The phone is in its battery saver (the shell says so after the start). */
export function calmSnow() { if (!live?.aside()) live?.player?.light(); }

const box = (): [number, number, number] => [innerWidth, innerHeight, devicePixelRatio || 1];

type Year = { first: boolean; cover: number } | null;
function inWorker(canvas: HTMLCanvasElement, mode: string, told: Told, splash: From["splash"], failed: () => void, year: Year): Player {
  const w = year ? new Worker(new URL("./newyear-worker.js", import.meta.url), { type: "module" }) : new Worker(new URL("./snow-worker.js", import.meta.url), { type: "module" });
  const say = (type: string, more?: object) => w.postMessage({ type, ...more });
  w.onerror = () => { w.terminate(); failed(); };
  w.onmessage = ({ data: m }) => {
    if (m.type === "error") { w.terminate(); failed(); }
    else if (m.type === "fading") told.fading(m.seconds);
    else if (m.type === "done") { told.done(); setTimeout(() => w.terminate(), 600); }   // the layer goes first, then what draws it
    else told[m.type as "shown" | "clearing"]?.();
  };
  const off = canvas.transferControlToOffscreen();
  w.postMessage({ type: "start", canvas: off, box: box(), mode, logo: LOGO, matte: MATTE, splash, cover: year ? year.cover : COVER, clear: CLEAR, first: year?.first, hold: !!splash }, [off]);
  return { go: () => say("go"), ready: () => say("ready"), skip: () => say("skip"), stop: () => { say("stop"); setTimeout(() => w.terminate(), 600); }, light: () => say("light"), resize: () => say("box", { box: box() }) };
}

async function onPage(canvas: HTMLCanvasElement, mode: string, told: Told, splash: From["splash"], year: Year): Promise<Player> {
  const picture = async (src: string) => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const [logo, matte] = await Promise.all([picture(LOGO), picture(MATTE)]);
  if (year) await import("./newyear-scene.js");
  const { SnowScene, NewYearScene } = globalThis as unknown as { SnowScene: Engine; NewYearScene?: { create: Scene } };
  if (CLEAR) SnowScene.TIME.phoneClear = CLEAR;
  return SnowScene.play(canvas, { logo, matte, mode, phone: true, make: year ? NewYearScene?.create : undefined, first: year?.first, cover: year ? year.cover : COVER, auto: false, size: box, splash, ...told });
}

/** The tap or key that ends the New Year presses nothing in the app that comes up under it: everything that still belongs to it is taken
 *  here, until its click has come, its finger is up, or half a second has passed. */
function swallow(first: Event) {
  const kinds = first.type === "keydown" ? ["keypress", "keyup", "click"] : ["pointerup", "mousedown", "mouseup", "touchend", "click"];
  const eat = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); if (e.type === "click" || e.type === "keyup" || e.type === "touchend") stop(); };
  const stop = () => { clearTimeout(late); kinds.forEach((k) => removeEventListener(k, eat, true)); };
  const late = window.setTimeout(stop, 500);
  first.preventDefault(); if (first.type === "keydown") first.stopImmediatePropagation();
  kinds.forEach((k) => addEventListener(k, eat, { capture: true, passive: false }));
}

/** ground: the colour the start screen before it has. say: told once whether the scene is on screen (the shell then takes its start screen
 *  away). opening: this phone is opening its list by itself, so the sign in screen on the page now is about to go. */
export function startSnow({ splash, ground, say, opening }: From) {
  let said = false;
  const tell = (shown: boolean) => { if (!said) { said = true; say?.(shown); } };
  if (live || document.visibilityState !== "visible") { tell(false); return; }
  try { if (sessionStorage.getItem(PLAYED)) { tell(false); return; } sessionStorage.setItem(PLAYED, "1"); } catch { tell(false); return; }   // no storage: it could play at every reload, so not at all
  let mode = "full";
  try { if (matchMedia("(prefers-reduced-motion: reduce)").matches) mode = "still"; } catch { /* plays */ }

  const ny = newYearStart(), year: Year = ny.scene === "none" ? null : { first: ny.scene === "full", cover: ny.scene === "full" ? FIRST : COVER };
  if (year && ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 2) mode = "still";   // an old phone
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.setAttribute("data-start-scene", "");   // the What's new panel waits for it (views/WhatsNew.tsx)
  layer.style.cssText = "position:fixed;inset:0;z-index:2147483000;touch-action:none;background:" + ground;
  // Reduce Motion on GrapheneOS in the New Year: the start screen's own picture stays under the still one while that comes up.
  const soft = !!year && mode === "still";
  if (soft && splash) layer.style.background = `url(${LOGO}) calc(50% + ${splash.dx}px) calc(50% + ${splash.dy}px) / ${splash.size}px no-repeat ${ground}`;
  document.body.append(layer);
  let over = false, drawn = false, wantsReady = false, clear = false, moving = false, dropped = false, lifting = false, poll = 0, there = -1, words: { leave(): void } | null = null;
  const me = live = {
    player: null as Player | null,
    end() {
      if (over) return;
      over = true;
      clearInterval(poll); clearTimeout(last); removeEventListener("resize", size); removeEventListener("keydown", skip, true); document.removeEventListener("visibilitychange", hidden);
      layer.remove(); me.player = null; tell(false); if (!moving) ny.unseen();
      if (live === me) live = null;
    },
    /** The first start of a year is held on purpose, so it steps aside for anything he came for, and waits for the next plain start.
     *  Once the night lifts he is in the app already, and it counts as seen. False: this is not one, everything as the snow does it. */
    aside() { if (!year?.first || over) return !!year?.first; if (!lifting) { ny.unseen(); me.none(); } return true; },
    none() { if (drawn) { me.player?.skip(); return; } dropped = true; me.player?.stop(); me.player = null; layer.remove(); },   // the poll below lets the start screen go once the app is there
    gone() { clear = true; if (drawn && !moving) { moving = true; me.player?.go?.(); if (year) comeUp(); } },
  };
  /** The New Year's own words, drawn by the page over the scene, and for a still picture its soft start. */
  const comeUp = () => {
    words = newYearWords(layer, year!.cover, soft);
    if (soft && splash) { const c = layer.firstElementChild as HTMLElement | null; c?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, easing: "ease-out", fill: "forwards" }); setTimeout(() => { layer.style.background = "none"; }, 520); }
  };
  const bare = () => { me.player?.stop(); me.end(); };   // no scene, the app is there: the shell takes its start screen away once that is drawn
  const canvasIn = () => { const c = document.createElement("canvas"); c.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block" + (soft && splash ? ";opacity:0" : ""); layer.replaceChildren(c); return c; };
  const skip = (e?: Event) => {
    if (year && e && layer.style.pointerEvents !== "none") swallow(e);
    if (me.player) me.player.skip(); else me.end();
  };
  const size = () => me.player?.resize();
  const hidden = () => { if (document.visibilityState !== "visible") { me.player?.stop(); me.end(); } };
  const told: Told = {
    shown: () => { drawn = true; if (!splash) { moving = true; if (year) comeUp(); } else if (clear) me.gone();   // the first frame comes up out of the start screen's own dark, then that dark goes, so the gust can open onto the app
      if (!splash) layer.firstElementChild?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: soft ? 500 : 160, easing: "ease-out" });
      setTimeout(() => { if (!soft || !splash) layer.style.background = "none"; tell(true); setTimeout(me.gone, GONE_MS); }, splash ? 50 : soft ? 520 : 180);   // GONE_MS: only if the shell never answers
    },
    clearing: () => { lifting = true; layer.style.pointerEvents = "none"; if (!soft) words?.leave(); },
    fading: (s) => { layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: s * 1000, easing: "ease-out", fill: "forwards" }); },
    done: () => me.end(),
  };
  const have = (p: Player) => { if (over || dropped) { p.stop(); return; } me.player = p; if (wantsReady) p.ready(); };
  const plain = () => { if (!over) onPage(canvasIn(), mode, told, splash, year).then(have, () => me.end()); };
  // iPhones before iOS 17 cannot draw this in a worker: then it is drawn on the page. No WebGL 2 at all: no scene, the app opens as it did.
  if (splash && mode === "still" && !year) me.none();   // the start screen is that one still picture already: it stays until the app is drawn
  else try {
    if (typeof Worker === "function" && "transferControlToOffscreen" in HTMLCanvasElement.prototype) have(inWorker(canvasIn(), mode, told, splash, () => { me.player = null; plain(); }, year));
    else plain();
  } catch { me.player = null; plain(); }

  layer.addEventListener("pointerdown", skip);
  addEventListener("keydown", skip, true);
  addEventListener("resize", size);
  document.addEventListener("visibilitychange", hidden);
  const from = performance.now();
  const signIn = () => !!document.querySelector(LOCK) && !!opening?.() && performance.now() - from < OPENING_MS;
  poll = window.setInterval(() => {
    const now = performance.now();
    if (there < 0) { if ((!document.querySelector(APP) || signIn()) && now - from < HOLD_MS) return; there = now; }
    if (dropped || (!moving && (!(SHORT || (year?.first && !soft)) || now - there > FIRST_MS))) { bare(); return; }   // the app is there before the scene can be seen: the app wins, no scene
    if (!moving) return;
    clearInterval(poll); wantsReady = true;
    me.player?.ready();
  }, 30);
  const last = window.setTimeout(() => { me.player?.stop(); me.end(); }, HOLD_MS + 5000);   // whatever happens, it never stays over the app
}
