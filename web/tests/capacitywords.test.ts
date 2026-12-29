// Capacity warnings: every line in core/capacitywords.ts is the one in the list for the developer (master/space/words.md), and
// the feature's code holds no other new line. Drafts until the developer approves the exact words.
// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/capacitywords.test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { CW, fill } from "../src/core/capacitywords.ts";

let passed = 0, failed = 0, skipped = 0;
const ok = async (name: string, f: () => unknown) => {
  try { const r = await f(); if (r === "skip") { skipped++; console.log(`skip - ${name}`); } else { passed++; console.log(`ok - ${name}`); } }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).stack || e).split("\n").slice(0, 6).join("\n    ")}`); }
};
// The list the developer approves (a table: key, the line, what it was before). Not on this machine: skipped, the rules below still hold.
const LIST = process.env.CAP_PACKET ?? `${homedir()}/Projects/ps-handover-notes/master/space/words.md`;

await ok("every line is the one in the list for the developer, and the list has no other", () => {
  if (!existsSync(LIST)) return "skip";
  const rows = new Map(readFileSync(LIST, "utf8").split("\n").map((l) => /^\| (\w+) \| (.*?) \| .* \|$/.exec(l)).filter((m) => m && m[1] !== "Where").map((m) => [m![1], m![2]]));
  assert.deepEqual(Object.fromEntries(rows), { ...CW });
});
await ok("everyday words: none of these", () => {
  for (const [k, v] of Object.entries(CW)) assert.ok(!/\b(egress|quota|allowance|lower bound|restrict\w*|billing cycle|realtime|measur\w*|retry\w*|organisation|unavailable|resumes)\b/i.test(v.replace("allowance ({code})", "").replace(/\{\w+\}/g, "")), `${k}: ${v}`);
});
await ok("no semicolons, no em or en dashes, no explanatory colons in any line", () => {
  for (const [k, v] of Object.entries(CW)) {
    assert.ok(!/[;\u2013\u2014]/.test(v), `${k}: ${v}`);
    assert.ok(!/:\s/.test(v), `${k} has a colon: ${v}`);
  }
});
await ok("fill marks: every {name} is filled; a missing one stays visible", () => {
  assert.equal(fill(CW.exact, { used: "1 MB", limit: "2 MB", left: "1 MB" }), "1 MB of 2 MB used. 1 MB left.");
  assert.equal(fill(CW.nearlyFull, { resource: "Database size" }), "Database size is nearly full. {left} left.");
});
await ok("the feature's new code holds no user visible sentence outside the words file", () => {
  const root = new URL("..", import.meta.url).pathname;
  for (const f of ["src/core/capacity.ts", "src/capacity.ts", "src/views/Capacity.tsx"]) {
    const src = readFileSync(root + f, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    // String literals of three or more words starting with a capital letter (a sentence), outside comments.
    const lits = [...src.matchAll(/"([A-Z][a-z']+(?: [a-z'A-Z0-9]+){2,}[.!?]?)"/g)].map((m) => m[1]);
    assert.deepEqual(lits, [], `${f}: ${lits.join(" | ")}`);
  }
});

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed) process.exit(1);
