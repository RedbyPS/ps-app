#!/usr/bin/env node
// Builds one flavour of Master (V1.58, layers/README.md): core alone ("gsquad") or core + a person's layer.
//
//   node tools/build.mjs <gsquad | path/to/layer.json> [web|mac|phone|all] [--check] [--tests]
//                        [--out <dir>] [--root web=<dir>] [--allow-fail a,b] [--repin]
//
// First tools/assemble.mjs makes the tree (default .build/<name>), then each part builds inside it:
//   web    tsc, then vite build --mode ps (dist-ps, what the Mac and the phone bundle)
//   mac    mac/build.sh with NO_INSTALL=1 (build/PS.app; signing as build.sh finds it, ad hoc otherwise)
//   phone  the web part's vite build --mode gos (dist-gos) into the phone's assets/client, then ./gradlew assembleRelease
//          (signing as the phone's build.gradle.kts finds it)
// --check builds nothing: web tsc (+ the web unit tests with --tests), mac swiftc -typecheck, phone compileDebugKotlin.
// --allow-fail names web tests (file name without .test.ts) that may fail (ones that already fail on main).
// Nothing is installed, signed with anyone else's key, published or pushed here.
// Master 1.71: a layer build (not --check) whose profile has no channel of its own stops before anything is built.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assemble, channelProblem, PARTS, readLayer } from "./assemble.mjs";

const CORE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stop = (msg) => { console.error(`build: STOP, ${msg}`); process.exit(1); };

const a = process.argv.slice(2);
if (!a.length || a[0].startsWith("--")) stop("say which build: gsquad, or the path to a layer.json");
const which = a.shift();
let part = "all";
const opt = { core: CORE, rootOverrides: {} };
let check = false, tests = false, allow = new Set();
for (let i = 0; i < a.length; i++) {
  const k = a[i];
  if (k === "--check") check = true;
  else if (k === "--tests") tests = true;
  else if (k === "--out") opt.out = a[++i];
  else if (k === "--repin") opt.repin = true;
  else if (k === "--root") { const [p, d] = a[++i].split("="); if (!PARTS.includes(p) || !d) stop("--root takes web=<dir>, mac=<dir> or phone=<dir>"); opt.rootOverrides[p] = resolve(d); }
  else if (k === "--allow-fail") allow = new Set(a[++i].split(",").filter(Boolean));
  else if (["web", "mac", "phone", "all"].includes(k)) part = k;
  else stop(`unknown option ${k}`);
}
if (which !== "gsquad") opt.layerPath = which;

const { out, name, build } = assemble(opt);
// Master 1.71: a person's own Mac or phone build follows a channel of its own (tools/assemble.mjs channelProblem), never
// the G Squad one: the next G Squad release would replace it. A check (--check) builds nothing and is not stopped.
if (opt.layerPath && !check && (part === "all" || part === "mac" || part === "phone")) {
  const why = channelProblem(build.profile);
  if (why) stop(`this is your own build, but ${why} in your profile.json, so it would follow the G Squad channel and the next G Squad release would replace it. Give it a channel of its own: {"kind": "local"}, {"kind": "url", ...} or {"kind": "folder", ...} (see the skill, layers-and-versions.md). Nothing was built.`);
}
// The layer's own Mac folder (its signing keys and, next to it for Mac code before V1.90, its middle-click helper), never
// copied into .build/. From V1.90 the middle click runs inside Master and mac/build.sh ignores PS_MIDDLECLICK_DIR.
const layerMacRoot = opt.layerPath ? (opt.rootOverrides.mac || readLayer(resolve(opt.layerPath)).roots.mac) : null;
const parts = part === "all" ? PARTS : [part];
const results = [];
const sh = (label, cmd, args, cwd, env = {}) => {
  console.log(`build: [${name} ${label}] ${cmd} ${args.join(" ")}`);
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
  results.push({ label, ok: r.status === 0, s: Math.round((Date.now() - t0) / 1000) });
  return r.status === 0;
};

/** Every web unit test (tests/*.test.ts), a few at a time; resolves to the names that failed. */
function webTests(dir) {
  // Every test runs under the silent harness (nothing plays, no browser starts). A copy from before it: none of its tests run.
  if (!existsSync(join(dir, "tests/silent-preload.mjs"))) {
    console.error("[tests] this copy has no tests/silent-preload.mjs, so its tests could be heard: none were run. Take a newer copy.");
    return Promise.resolve({ total: 1, failed: ["not run: no silent harness"] });
  }
  const names = readdirSync(join(dir, "tests")).filter((n) => n.endsWith(".test.ts")).sort();
  const failed = [];
  let next = 0;
  const lane = () => new Promise((done) => {
    const go = () => {
      if (next >= names.length) return done();
      const n = names[next++];
      const c = spawn(process.execPath, ["--import", "./tests/silent-preload.mjs", "--experimental-strip-types", "--no-warnings", join("tests", n)], { cwd: dir, stdio: "ignore" });
      const t = setTimeout(() => c.kill("SIGKILL"), 180_000);
      c.on("exit", (code) => { clearTimeout(t); if (code !== 0) failed.push(n.replace(/\.test\.ts$/, "")); go(); });
    };
    go();
  });
  return Promise.all(Array.from({ length: Math.max(2, Math.min(6, cpus().length - 2)) }, lane)).then(() => ({ total: names.length, failed: failed.sort() }));
}

/**
 * Master 1.80: the phone app shows the web app from its own files (assets/client: the web part's vite build --mode gos), the
 * way phone/scripts/build-web.sh puts it there for a build made by hand. This tool never did, so every phone app it built
 * up to 1.79 (the G Squad's, on GitHub) opened on an empty page: nothing answered /client/ inside the app.
 * A phone build must stop if its web files cannot be made. An APK without them cannot open the app.
 */
function phoneWeb(web, phone) {
  const into = join(phone, "app/src/main/assets/client");
  try {
    const vite = join(web, "node_modules/.bin/vite");
    if (!existsSync(vite)) throw new Error("no node_modules for the web part (run npm ci in core's web/)");
    console.log(`build: [${name} phone web] ${vite} build --mode gos`);
    const r = spawnSync(vite, ["build", "--mode", "gos", "--logLevel", "warn"], { cwd: web, stdio: "inherit" });
    if (r.status !== 0) throw new Error(`vite build --mode gos ended with ${r.status ?? r.signal}`);
    const made = join(web, "dist-gos");
    if (!existsSync(join(made, "index.html"))) throw new Error("the build left no dist-gos/index.html");
    rmSync(into, { recursive: true, force: true });
    cpSync(made, into, { recursive: true });
    // Not needed inside the app: the website's offline worker and install manifest (as build-web.sh).
    for (const f of ["sw.js", "manifest.webmanifest"]) rmSync(join(into, f), { force: true });
    console.log(`build: [${name} phone web] in the app's files (assets/client, ${readdirSync(into).length} entries)`);
    return true;
  } catch (e) {
    console.error(`build: [${name} phone web] ${e.message}`);
    return false;
  }
}

for (const p of parts) {
  const dir = join(out, p);
  if (p === "web") {
    const bin = (b) => join(dir, "node_modules/.bin", b);
    if (!existsSync(join(dir, "node_modules"))) stop("no node_modules for the web part (run npm ci in core's web/)");
    if (!sh("web tsc", bin("tsc"), ["--noEmit", "-p", "."], dir)) continue;
    if (check && tests) {
      const r = await webTests(dir);
      const bad = r.failed.filter((f) => !allow.has(f));
      console.log(`build: [${name} web tests] ${r.total - r.failed.length}/${r.total} pass${r.failed.length ? `; failed: ${r.failed.join(", ")}` : ""}${bad.length !== r.failed.length ? ` (allowed: ${r.failed.filter((f) => allow.has(f)).join(", ")})` : ""}`);
      results.push({ label: "web tests", ok: bad.length === 0, s: 0, failed: bad });
    }
    if (!check) sh("web build", bin("vite"), ["build", "--mode", "ps"], dir);
  } else if (p === "mac") {
    if (check) {
      const srcs = readdirSync(join(dir, "Sources")).filter((n) => n.endsWith(".swift")).map((n) => join("Sources", n));
      sh("mac typecheck", "swiftc", ["-typecheck", "-target", "arm64-apple-macos13", ...srcs, "Helper/RebootXPC.swift"], dir);
    } else {
      // build.sh finds the web part next to it (PS_WEB_DIR, the assembled web/, whose dist-ps the web step above made)
      // and the signing keychain in the LAYER's own mac/signing/ (PS_SIGNING_DIR): keys are never copied into .build/.
      // With no keychain there (G Squad, a friend without keys) build.sh signs ad hoc.
      const env = { NO_INSTALL: "1", PS_WEB_DIR: join(out, "web") };
      const keys = layerMacRoot && join(layerMacRoot, "signing");
      if (keys && existsSync(join(keys, "ps-signing.keychain-db"))) env.PS_SIGNING_DIR = keys;
      // Read only by a layer's Mac code from before V1.90 (it built the helper); a V1.90 build.sh ignores it.
      if (layerMacRoot && existsSync(join(layerMacRoot, "../middle-click"))) env.PS_MIDDLECLICK_DIR = resolve(layerMacRoot, "../middle-click");
      sh("mac build", "bash", ["build.sh"], dir, env);
    }
  } else if (p === "phone") {
    if (!check && !phoneWeb(join(out, "web"), dir)) stop("the phone web app did not build");
    sh(check ? "phone compile" : "phone build", "./gradlew", ["--no-daemon", "-q", check ? ":app:compileDebugKotlin" : "assembleRelease"], dir);
  }
}

console.log(`build: ${name} done: ${results.map((r) => `${r.label} ${r.ok ? "ok" : "FAILED"}${r.s ? ` ${r.s}s` : ""}`).join(", ")}  (${out})`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
