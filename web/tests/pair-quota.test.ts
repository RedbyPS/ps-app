// Egress incident round 3 (review r2 blocker 4): a pairing poll stops on the project's quota restriction.
// The phone's half (src/mobile/Pair.tsx pairRun: the claim, then a look every second until Allow) used to swallow a 402 and
// look again every second until its 195 s window ran out. The Mac's half (src/core/pairengine.ts, the relay looks of
// core/pairmac.ts) did the same every second while a Link card was open. Now a quota answer ends the current poll with the
// existing words; the first claim and the person's own retry (scan again, Again, a new code) still go.
// Real modules, a counting in memory transport, a fake clock. FICTIONAL data only; no network, nothing left running.
// Run: node --experimental-strip-types tests/pair-quota.test.ts
// PAIR_TREE=<another web tree> runs the same checks against that build (on f4b8367b they fail).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const here = new URL("..", import.meta.url).pathname;
const tree = (process.env.PAIR_TREE ?? here).replace(/\/?$/, "/");
let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).stack || e).split("\n").slice(0, 6).join("\n    ")}`); }
};

async function load(withRun: boolean) {
  const { outputFiles } = await build({ absWorkingDir: tree, nodePaths: [here + "node_modules"], stdin: { resolveDir: tree, loader: "ts", contents: `
    ${withRun ? 'export { pairRun } from "./src/mobile/Pair.tsx";' : ""}
    export * as E from "./src/core/pairengine.ts";
    export * as P from "./src/core/phonepair.ts";
  ` }, bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' } });
  const dir = mkdtempSync(join(tmpdir(), "pair-quota-"));
  writeFileSync(join(dir, "m.mjs"), outputFiles[0].text);
  return import(pathToFileURL(join(dir, "m.mjs")).href);
}
// An older tree has the poll inside the screen's effect (no pairRun to drive): its phone checks fail, the rest still run.
const M = await load(true).catch(() => load(false));

const PROJECT = { url: "https://fixture.example.test", key: "sb_publishable_fictional_pair_fixture", schema: "public" };
const QUOTA = () => new Response(JSON.stringify({ message: "Service for this project is restricted due to the following violations: exceed_egress_quota." }), { status: 402, headers: { "content-type": "application/json" } });
const OK = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });

/** The relay as the phone sees it: claim answers `claim`, every poll answers `poll(n)`. Counts each request. */
function relay(poll: (n: number) => Response, claim: () => Response = () => OK(true)) {
  const calls: string[] = [];
  (globalThis as { fetch: typeof fetch }).fetch = (async (url: string) => {
    const fn = String(url).split("/rpc/")[1];
    calls.push(fn);
    return fn === "ps_link_claim" ? claim() : poll(calls.filter((c) => c === "ps_link_poll").length);
  }) as typeof fetch;
  return calls;
}
/** pairRun with a fake clock: each wait moves it on, so the whole window runs in moments. */
async function run(offer: unknown) {
  assert.equal(typeof M.pairRun, "function", "the poll can be driven (pairRun)");
  let t = 1_000_000;
  const phases: string[] = [];
  await M.pairRun(PROJECT, offer, (p: { k: string }) => phases.push(p.k), () => false, () => phases.push("done"),
    async (ms: number) => { t += ms; }, () => t);
  return phases;
}
const SAY_OFFLINE = "No connection. Connect to the internet and scan again.";

await check("review r2 blocker 4: one scan, the relay answers 402 to the poll: the poll ends at once with the existing words", async () => {
  const offer = (await M.P.newOffer()).offer;
  const calls = relay(() => QUOTA());
  const phases = await run(offer);
  const polls = calls.filter((c) => c === "ps_link_poll").length;
  console.log(`    (claims ${calls.filter((c) => c === "ps_link_claim").length}, polls ${polls}, last phase ${phases.at(-1)})`);
  assert.equal(calls[0], "ps_link_claim", "the first claim still goes");
  assert.equal(polls, 1, "one refused poll, not one a second for 195 s");
  assert.equal(phases.at(-1), "offline", "ends on an existing phase");
  assert.ok(readFileSync(tree + "src/mobile/Pair.tsx", "utf8").includes(SAY_OFFLINE), "whose words already exist");
});

await check("review r2 blocker 4: the person's own retry (scan again) claims again, and a healthy relay pairs as before", async () => {
  const offer = (await M.P.newOffer()).offer;
  const calls = relay(() => QUOTA());
  await run(offer);
  const again = relay((n) => n < 3 ? OK({ reveal: null, sealed: null }) : OK(null));   // service back: waiting, then the offer ran out
  const phases = await run(offer);
  assert.equal(again[0], "ps_link_claim", "the retry claims");
  assert.equal(again.filter((c) => c === "ps_link_poll").length, 3, "and polls as before");
  assert.equal(phases.at(-1), "gone");
  assert.ok(calls.length >= 2);
});

await check("a dropped poll (500, not a quota answer) is still looked at again, as before", async () => {
  const offer = (await M.P.newOffer()).offer;
  const calls = relay((n) => n < 4 ? new Response("{}", { status: 500 }) : OK(null));
  const phases = await run(offer);
  assert.equal(calls.filter((c) => c === "ps_link_poll").length, 4);
  assert.equal(phases.at(-1), "gone");
});

// ---------- the Mac's half: the pairing engine ----------
await check("review r2 blocker 4: the Mac's pairing engine stops looking on a quota answer, with existing words; Again starts it again", async () => {
  assert.equal(typeof M.E.QuotaStop, "function", "the engine knows a quota answer");
  let now = 1_000_000, looks = 0, quota = true;
  let tick: (() => void) | null = null;
  const deps = {
    can: () => true, insert: async () => true, drop: async () => {},
    claimed: async () => { looks++; if (quota) throw new M.E.QuotaStop(); return null; },
    reveal: async () => true, exists: async () => true, seal: async () => "sealed", store: async () => true,
    now: () => now, every: (_ms: number, f: () => void) => { tick = f; return () => { tick = null; }; },
  };
  const e = new M.E.PairEngine(deps);
  e.start();
  for (let i = 0; i < 20 && e.get().phase.k !== "ready"; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(e.get().phase.k, "ready");
  for (let i = 0; i < 30; i++) { now += 1000; tick!(); await new Promise((r) => setTimeout(r, 2)); }
  assert.equal(looks, 1, "one refused look, then none");
  assert.deepEqual(e.get().phase, { k: "error", text: "That did not work. Try again." }, "the existing words");
  quota = false;
  e.again();
  for (let i = 0; i < 20 && e.get().phase.k !== "ready"; i++) await new Promise((r) => setTimeout(r, 5));
  for (let i = 0; i < 5; i++) { now += 1000; tick!(); await new Promise((r) => setTimeout(r, 2)); }
  assert.ok(looks >= 5, "Again looks every second again");
  e.stop();
});

await check("the Mac's relay looks raise the quota answer (core/pairmac.ts)", async () => {
  const src = readFileSync(tree + "src/core/pairmac.ts", "utf8");
  assert.match(src, /async claimed\(id\) \{\n\s+const \{ data, error, status \} = [^\n]+\n\s+quota\(status, error\);/);
  assert.match(src, /async exists\(id\) \{ const \{ data, error, status \} = [^\n]+ quota\(status, error\);/);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
