// 1.93 Grace: every keptwords string is byte for byte a line of the developer's approved packet v4, and every packet line meant for the
// web app is in keptwords (the two release titles and the four native Mac quit lines are used elsewhere).
// Run: node --experimental-strip-types tests/keptwords.test.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { KW, REUSED } from "../src/core/keptwords.ts";

const PACKET = process.env.GRACE_PACKET ?? `${homedir()}/Projects/ps-handover-notes/incidents/grace-wording-packet-v4.md`;
const SHA = "525fcddee084b4e8a9a0e08d454ff61720a8fd41c8375b698a91797d4d963663";
if (!existsSync(PACKET)) { console.log(`skip - keptwords (no packet at ${PACKET})`); process.exit(0); }
const raw = readFileSync(PACKET);
assert.equal(createHash("sha256").update(raw).digest("hex"), SHA, "the packet is the approved v4 file");
const blocks = [...raw.toString("utf8").matchAll(/```text\n([\s\S]*?)\n```/g)].map((m) => m[1]);
assert.equal(blocks.length, 38);
const elsewhere = new Set(["Vogel 1.93 Grace", "Vogel V1.93 · Grace", "Some changes may not be saved", "If you quit now, changes that are not saved on this Mac yet can be lost.", "Keep Vogel open", "Quit anyway"]);
const words = Object.values(KW) as string[];
for (const w of words) assert.ok(blocks.includes(w), `in the packet exactly: ${JSON.stringify(w)}`);
for (const b of blocks) if (!elsewhere.has(b)) assert.ok(words.includes(b), `in keptwords: ${JSON.stringify(b)}`);
assert.equal(new Set(words).size, words.length, "each once");
// The reused lines must already ship where keptwords says.
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
assert.ok(src("core/vault.ts").includes("Could not save on this device: "));
assert.ok(src("views/TzPeople.tsx").includes(REUSED.tryAgain));
assert.ok(src("core/savestate.ts").includes("REUSED.allSaved") && src("core/savestate.ts").includes("REUSED.willSync") && src("views/Settings.tsx").includes("pendingLine(s)"), "the Settings lines come from the reused words");
assert.ok(src("fitness/History.tsx").includes(REUSED.empty));
assert.ok(src("clients/Tasks.tsx").includes(`>${REUSED.cancel}<`));
assert.ok(src("App.tsx").includes(`"${REUSED.syncIssue}"`));
console.log(`keptwords: ${words.length} lines match the approved packet, ${Object.keys(REUSED).length} reused lines ship`);
