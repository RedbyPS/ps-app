// Silent test harness (20 Dec 2026, after test sounds were heard on the developer's Mac). Load it before any test:
//   node --import ./tests/silent-preload.mjs --experimental-strip-types tests/<name>.test.ts
// Audio, AudioContext, webkitAudioContext and speechSynthesis are silent no-ops, and child_process refuses to start afplay,
// say, osascript, terminal-notifier or open (directly or inside a shell command). Nothing here plays, speaks or opens anything.
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const BLOCKED = ["afplay", "say", "osascript", "terminal-notifier", "open"];
const word = new RegExp(`(^|[\\s;&|()\`'"/])(${BLOCKED.join("|")})(?=$|[\\s;&|()\`'"])`);
const base = (c) => String(c ?? "").split("/").pop();
const refuse = (what) => { throw new Error(`silent harness: refused ${what}`); };
function check(cmd, args) {
  if (BLOCKED.includes(base(cmd))) refuse(base(cmd));
  const all = [cmd, ...(Array.isArray(args) ? args : [])].map((x) => String(x ?? "")).join(" ");
  // A shell, or anything that runs a line of shell (bash -c, sh -c, zsh -c, a string for exec): its words are checked too.
  if (word.test(all) && (/(^|\/)(ba|z|da)?sh$/.test(String(cmd ?? "")) || !Array.isArray(args))) refuse(all.slice(0, 120));
}
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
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
