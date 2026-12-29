// Master Intelligence: the pinned page and Mac bridge, version 1 (core/intelbridge.ts; in words:
// ~/Projects/ps-handover-notes/v191/intel-bridge-contract.md). Every sample in tests/fixtures/intel-bridge/samples.json (the same
// JSON the contract shows) passes its check; what the page builds passes too; broken messages are refused; another version is
// ignored. Synthetic data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as B from "../src/core/intelbridge.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const samples = JSON.parse(readFileSync(new URL("./fixtures/intel-bridge/samples.json", import.meta.url), "utf8")) as Record<string, any>;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

ok("every sample is valid for its type, and every type and act has a sample", () => {
  const cards = Object.entries(samples).filter(([k]) => k.startsWith("intelCard_"));
  assert.equal(cards.length, 5);
  for (const [k, m] of cards) assert.deepEqual(B.checkCard(m), [], k);
  assert.deepEqual(new Set(cards.map(([, m]) => m.card.kind)), new Set(B.KINDS));
  assert.ok(B.checkCancel(samples.intelCancel_all) && B.checkCancel(samples.intelCancel_one));
  assert.equal(samples.intelCancel_all.pid, null);
  assert.ok(B.checkDone(samples.intelDone_ok) && B.checkDone(samples.intelDone_refused));
  assert.ok(B.checkGym(samples.intelGym));
  for (const act of B.ACTS) assert.deepEqual(B.cleanAnswer(samples[`intelAnswer_${act}`]), samples[`intelAnswer_${act}`], act);
});

ok("the cards: Yes on next, before and gym; a break card has Yes only when its length can start; len only on a break", () => {
  assert.equal(samples.intelCard_next.card.buttons.yes, "Yes");
  assert.equal(samples.intelCard_gym.card.note, "Yes opens Gym. Nothing is logged.");
  assert.equal(samples.intelCard_break_yes.card.len, 20);
  assert.equal(samples.intelCard_break_yes.card.buttons.yes, "Yes");
  assert.equal(samples.intelCard_break_adviceOnly.card.buttons.yes, null);
  assert.equal(samples.intelCard_break_adviceOnly.card.note, "Advice only: your Pomodoro break is not 20 minutes right now.");
  for (const k of ["intelCard_next", "intelCard_before", "intelCard_gym"]) assert.equal(samples[k].card.len, null);
  assert.equal(samples.intelCard_gym.card.other, null);
  assert.equal(samples.intelCard_before.card.other.title, "Outreach");
});

ok("the evidence in the samples agrees with its numbers: rows per group equal the counts, medians from the rows' minutes", () => {
  for (const [k, m] of Object.entries(samples).filter(([k]) => k.startsWith("intelCard_"))) {
    const c = m.card, g = c.evidence.groups;
    assert.equal(g[0].rows.length, c.stats.withN, k); assert.equal(g[1].rows.length, c.stats.withoutN, k);
    const med = (rows: { min: string }[]) => { const x = rows.map((r) => Number(r.min.replace(" min", ""))).sort((a, b) => a - b); return x.length % 2 ? x[(x.length - 1) / 2] : (x[x.length / 2 - 1] + x[x.length / 2]) / 2; };
    assert.equal(med(g[0].rows), c.stats.withMedian, k); assert.equal(med(g[1].rows), c.stats.withoutMedian, k);
    assert.match(c.evidence.qualifier, /not a promise/);
  }
});

ok("broken cards are refused, field by field", () => {
  const bad = (k: string, f: (c: any) => void, why: string) => { const m = clone(samples[k]); f(m.card); assert.ok(B.checkCard(m).includes(why), `${why}: ${JSON.stringify(B.checkCard(m))}`); };
  bad("intelCard_next", (c) => { c.pid = "Not-OK!"; }, "pid");
  bad("intelCard_next", (c) => { c.kind = "other"; }, "kind");
  bad("intelCard_next", (c) => { c.other = null; }, "other");
  bad("intelCard_gym", (c) => { c.other = { id: "x", title: "y" }; }, "other");
  bad("intelCard_next", (c) => { c.len = 20; }, "len");
  bad("intelCard_break_yes", (c) => { c.len = null; }, "len");
  bad("intelCard_break_yes", (c) => { c.len = 20.5; }, "len");
  bad("intelCard_next", (c) => { c.buttons.yes = null; }, "buttons.yes");
  bad("intelCard_next", (c) => { c.title = "x".repeat(201); }, "words");
  bad("intelCard_next", (c) => { c.target.title = "x".repeat(81); }, "target");
  bad("intelCard_next", (c) => { c.stats.withN = 4; }, "stats");
  bad("intelCard_next", (c) => { c.stats.pct = 0.1; }, "stats");
  bad("intelCard_next", (c) => { c.stats.withMedian = c.stats.withoutMedian + 1; }, "stats");
  bad("intelCard_next", (c) => { c.evidence.groups.pop(); }, "evidence");
  bad("intelCard_next", (c) => { c.evidence.groups[0].rows.pop(); }, "evidence.count");
  bad("intelCard_next", (c) => { c.evidence.provenance = ""; }, "evidence.words");
  const v2 = clone(samples.intelCard_next); v2.v = 2;
  assert.ok(B.checkCard(v2).includes("v"));
});

ok("another version, an unknown act or a broken answer is ignored", () => {
  const a = clone(samples.intelAnswer_yes);
  assert.equal(B.cleanAnswer({ ...a, v: 2 }), null);
  assert.equal(B.cleanAnswer({ ...a, act: "maybe" }), null);
  assert.equal(B.cleanAnswer({ ...a, pid: "" }), null);
  assert.equal(B.cleanAnswer({ ...a, acct: "" }), null);
  assert.equal(B.cleanAnswer({ ...a, type: "intelCard" }), null);
  assert.equal(B.checkCancel({ type: "intelCancel", v: 2, pid: null }), false);
  // The page reads answers only through cleanAnswer, and never sends a card that fails the check.
  const glue = readFileSync(new URL("../src/core/intelpage.ts", import.meta.url), "utf8");
  assert.match(glue, /const a = B\.cleanAnswer\(m\);\n\s+if \(!a\) return true;/);
  assert.match(glue, /if \(B\.checkCard\(msg\)\.length\) return;/);
  assert.match(readFileSync(new URL("../src/intel.ts", import.meta.url), "utf8"), /return page \? page\.message\(m\) : m\.type === "intelAnswer";/);
});

console.log(`\n${n} passed`);
