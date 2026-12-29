// Silent test harness (20 Dec 2026, after test sounds were heard on the developer's Mac). Load it before any test:
//   node --import ./tests/silent-preload.mjs --experimental-strip-types tests/<name>.test.ts
// Audio, AudioContext, webkitAudioContext and speechSynthesis are silent no-ops, and child_process refuses to start afplay,
// say, osascript, terminal-notifier or open (directly or inside a shell command). Nothing here plays, speaks or opens anything.
//
// No browser either (23 Dec 2026, after Playwright's WebKit, which has no mute, was heard): it refuses anything under ms-playwright, every
// Chrome, Chromium, Firefox, WebKit, Safari or Edge, and Brave unless it is started with --mute-audio. There is no setting that
// turns this off. tests/silent-preload.test.ts checks it with stand in programs. It guards what the test itself starts, not what a
// program it started goes on to start.
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const BLOCKED = ["afplay", "say", "osascript", "terminal-notifier", "open"];
const word = new RegExp(`(^|[\\s;&|()\`'"/])(${BLOCKED.join("|")})(?=$|[\\s;&|()\`'"])`);
const base = (c) => String(c ?? "").split("/").pop();
const refuse = (what) => { throw new Error(`silent harness: refused ${what}`); };
const BROWSER = "(google[\\\\ ]+chrome|chrome|chromium|headless_shell|chrome-headless-shell|firefox|nightly|webkit|minibrowser|playwright|pw_run|safari|microsoft[\\\\ ]+edge|msedge)";
const browserName = new RegExp(`^${BROWSER}([ ._-].*)?$`, "i"), browserApp = new RegExp(`/${BROWSER}[^/]*\\.app/`, "i");
const browserWord = new RegExp(`(^|[\\s;&|()\`'"/])${BROWSER}(?=$|[\\s;&|()\`'"])`, "i");
const WRAPPERS = ["env", "nice", "nohup", "arch", "caffeinate", "time", "xargs", "npx"];
function checkBrowser(cmd, args) {
  const list = (Array.isArray(args) ? args : []).map((x) => String(x ?? "")), program = String(cmd ?? "");
  const line = [program, ...list].join(" ");
  if (/ms-playwright/i.test(line)) refuse("a Playwright browser");
  const shell = /(^|\/)(ba|z|da)?sh$/.test(program) || !Array.isArray(args);
  // The program itself, or the one a small wrapper (env, nice, npx) starts; in a shell, any word of its line.
  const programs = [program, ...(WRAPPERS.includes(base(program)) ? list.filter((x) => !x.startsWith("-") && !/^\w+=/.test(x)) : [])];
  if (programs.some((x) => browserName.test(base(x)) || browserApp.test(x)) || (shell && (browserWord.test(line) || browserApp.test(line)))) refuse("a browser that is not Brave");
  const brave = (x) => /brave/i.test(base(x)) || /\/brave[^/]*\.app\//i.test(x);
  if ((programs.some(brave) || (shell && /brave[\\ ]+browser|(^|[\s;&|/])brave(-browser)?(?=$|\s)/i.test(line))) && !/(^|\s)--mute-audio(\s|$|['"])/.test(line)) refuse("Brave without --mute-audio");
}
function check(cmd, args) {
  checkBrowser(cmd, args);
  if (BLOCKED.includes(base(cmd))) refuse(base(cmd));
  const all = [cmd, ...(Array.isArray(args) ? args : [])].map((x) => String(x ?? "")).join(" ");
  // A shell, or anything that runs a line of shell (bash -c, sh -c, zsh -c, a string for exec): its words are checked too.
  if (word.test(all) && (/(^|\/)(ba|z|da)?sh$/.test(String(cmd ?? "")) || !Array.isArray(args))) refuse(all.slice(0, 120));
}
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "fork"]) {
  const real = cp[name];
  cp[name] = function (cmd, args, ...rest) { check(cmd, args); return real.call(this, cmd, args, ...rest); };
}
for (const name of ["exec", "execSync"]) {
  const real = cp[name];
  cp[name] = function (line, ...rest) { check(line, undefined); return real.call(this, line, ...rest); };
}
syncBuiltinESMExports();

// Web Audio, HTML audio and speech: every call answers and nothing sounds.
const silent = () => new Proxy(function () {}, {
  get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => 0 : silent()),
  apply: () => silent(),
  construct: () => silent(),
  set: () => true,
});
class SilentAudio {
  constructor() { this.paused = true; this.currentTime = 0; this.volume = 0; this.muted = true; this.src = ""; }
  play() { return Promise.resolve(); }
  pause() {} load() {} addEventListener() {} removeEventListener() {} cloneNode() { return new SilentAudio(); }
}
const SilentContext = function () { return silent(); };
Object.assign(globalThis, {
  Audio: SilentAudio, AudioContext: SilentContext, webkitAudioContext: SilentContext,
  speechSynthesis: { speak() {}, cancel() {}, pause() {}, resume() {}, getVoices: () => [], speaking: false, pending: false },
});
console.log("silent harness on");
