// Master 1.88: a clock set back never makes an old download look fresh (core/keepedits.ts askServerFirst).
import assert from "node:assert/strict";
const K = await import("../src/core/keepedits.ts");
let pass = 0; const fails: string[] = [];
function ok(name: string, fn: () => void) { try { fn(); pass++; console.log("ok -", name); } catch (e) { fails.push(name); console.log("FAIL -", name, "::", (e as Error).message.split("\n")[0]); } }
const T = 1_800_000_000_000;
ok("a fresh pull (under 3 s) needs no ask", () => assert.equal(K.askServerFirst({ running: false, readyAt: T }, T + 1000), false));
ok("an old pull asks the server first", () => assert.equal(K.askServerFirst({ running: false, readyAt: T }, T + 4000), true));
ok("no pull yet asks", () => assert.equal(K.askServerFirst(null, T), true));
ok("the clock set back ten minutes since the pull asks the server first", () => assert.equal(K.askServerFirst({ running: false, readyAt: T }, T - 600_000), true));
ok("the clock set back one second asks too", () => assert.equal(K.askServerFirst({ running: false, readyAt: T }, T - 1000), true));
ok("a pull still running is waited for as before", () => assert.equal(K.askServerFirst({ running: true, readyAt: T }, T - 600_000), false));
console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) process.exitCode = 1;
