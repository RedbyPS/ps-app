// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/silent-preload.test.ts
// The guard every test runs under (tests/silent-preload.mjs). Never a real browser: small stand in scripts with a browser's name, in a
// folder of their own, that would only write a file. A refused one must leave no file.
import assert from "node:assert/strict";
import cp, { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "guard-")), ran = join(dir, "ran");
const fake = (p: string) => { const f = join(dir, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, `#!/bin/sh\necho ran >> "${ran}"\n`); chmodSync(f, 0o755); return f; };
const q = (p: string) => `"${p}"`;
let n = 0;
const refused = (what: string, f: () => unknown) => { assert.throws(f, /silent harness: refused/, what); assert.ok(!existsSync(ran), `${what}: it ran`); n++; };
const allowed = (what: string, f: () => unknown) => { rmSync(ran, { force: true }); f(); assert.ok(existsSync(ran), `${what}: it did not run`); rmSync(ran); n++; };
try {
  const others = ["ms-playwright/webkit-2100/pw_run.sh", "ms-playwright/anything/at-all", "Google Chrome.app/Contents/MacOS/Google Chrome", "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "Chromium.app/Contents/MacOS/Chromium", "Firefox.app/Contents/MacOS/firefox", "Safari.app/Contents/MacOS/Safari", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "bin/chrome", "bin/firefox", "bin/WebKit", "bin/MiniBrowser", "bin/chrome-headless-shell"].map(fake);
  for (const b of others) {
    const name = b.slice(dir.length + 1);
    refused(`spawnSync ${name}`, () => spawnSync(b, ["--headless", "--mute-audio"]));
    refused(`execFileSync ${name}`, () => cp.execFileSync(b));
    refused(`spawn ${name}`, () => cp.spawn(b, ["--headless"]));
    refused(`execSync ${name}`, () => cp.execSync(`${q(b)} --headless`));
    refused(`bash -c ${name}`, () => spawnSync("/bin/bash", ["-c", `${q(b)} --headless`]));
    refused(`env ${name}`, () => spawnSync("/usr/bin/env", ["A=1", b]));
  }
  const brave = fake("Brave Browser.app/Contents/MacOS/Brave Browser");
  refused("Brave with sound", () => spawnSync(brave, ["--headless=new"]));
  refused("Brave with sound, in a shell", () => cp.execSync(`${q(brave)} --headless=new`));
  refused("Brave with sound, through env", () => spawnSync("/usr/bin/env", [brave, "--headless=new"]));
  refused("a flag that only looks like it", () => spawnSync(brave, ["--mute-audio-not"]));
  allowed("Brave, muted", () => spawnSync(brave, ["--headless=new", "--mute-audio"]));
  allowed("Brave, muted, in a shell", () => cp.execSync(`${q(brave)} --headless=new --mute-audio`));
  for (const s of ["afplay", "say", "osascript", "terminal-notifier", "open"]) refused(s, () => spawnSync(s, ["x"]));
  allowed("an ordinary program", () => spawnSync(fake("bin/tool"), ["--about", "chrome and firefox"]));
  // No test or script names a Playwright browser any more, apart from the guard and this file.
  const root = new URL("..", import.meta.url).pathname;
  for (const f of readdirSync(root + "tests").filter((x) => /\.(ts|mjs)$/.test(x) && !x.startsWith("silent-preload"))) {
    assert.ok(!/playwright-core|\bwebkit\.launch|\bchromium\.launch|\bfirefox\.launch|PS_PLAYWRIGHT/.test(readFileSync(root + "tests/" + f, "utf8")), `${f} starts a Playwright browser`);
  }
  n++;
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`${n} passed, 0 failed`);
