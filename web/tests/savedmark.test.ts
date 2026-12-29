// Run: node --experimental-strip-types tests/savedmark.test.ts
// Master 1.80 gos-perf: the phone skips re-saving the whole local vault copy on a sync check that changed nothing
// (core/savedmark.ts, core/vault.ts persist). Measured on this Mac in headless Chromium slowed 6x with FICTIONAL rows
// of about 1.5 kB: a full save blocked the main thread 10 ms at 1000 rows, 38 ms at 3000, 61 ms at 6000; the check
// that replaces it took under 2 ms. Every case below asks: is anything the vault changes ever left unsaved? FICTIONAL data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { SavedMark } = await import("../src/core/savedmark.ts");
const K = await import("../src/core/keepedits.ts");

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
type Row = { id: string; ct: string; deleted: boolean; updated_at: string | null; sent?: string[]; past?: string[] };
const row = (id: string, ct = `ct-${id}`): Row => ({ id, ct, deleted: false, updated_at: "2026-12-01T10:00:00Z" });
function saved(rows: Map<string, Row>, out: Map<string, Row>, acct = "acct-1") {
  const m = new SavedMark();
  m.done(acct, m.snap(rows), m.snap(out));
  return m;
}

ok("nothing changed: the same", () => {
  const rows = new Map([["a", row("a")], ["b", row("b")]]), out = new Map<string, Row>();
  assert.equal(saved(rows, out).same("acct-1", rows, out), true);
});
ok("no save yet, another account, or forgotten (a lock): never the same", () => {
  const rows = new Map([["a", row("a")]]), out = new Map<string, Row>();
  assert.equal(new SavedMark().same("acct-1", rows, out), false);
  const m = saved(rows, out);
  assert.equal(m.same("acct-2", rows, out), false);
  m.forget();
  assert.equal(m.same("acct-1", rows, out), false);
});
ok("a record added, removed or replaced: not the same", () => {
  const rows = new Map([["a", row("a")]]), out = new Map<string, Row>();
  const m = saved(rows, out);
  rows.set("b", row("b"));
  assert.equal(m.same("acct-1", rows, out), false, "added");
  rows.delete("b");
  assert.equal(m.same("acct-1", rows, out), true);
  rows.set("a", row("a"));
  assert.equal(m.same("acct-1", rows, out), false, "a new object with the same text still saves (safe side)");
});
ok("the outbox counts too: an unsent change added or settled", () => {
  const rows = new Map([["a", row("a")]]), out = new Map<string, Row>();
  const m = saved(rows, out);
  out.set("a", row("a", "ct-new"));
  assert.equal(m.same("acct-1", rows, out), false);
});
ok("in place changes the vault makes (keepedits markSent and settleSent) are seen", () => {
  const r = row("a"), rows = new Map<string, Row>(), out = new Map([["a", r]]);
  const m = saved(rows, out);
  K.markSent(r);
  assert.equal(m.same("acct-1", rows, out), false, "markSent");
  const m2 = saved(rows, out);
  K.settleSent(r, r.ct);
  assert.equal(m2.same("acct-1", rows, out), false, "settleSent");
  const m3 = saved(rows, out);
  r.ct = "other"; r.updated_at = "later";
  assert.equal(m3.same("acct-1", rows, out), false, "a field written in place");
  const m4 = saved(rows, out);
  r.deleted = true;
  assert.equal(m4.same("acct-1", rows, out), false, "deleted");
});
ok("1.93 capture correction (option B): the flags sync sets in place (recheck, waitOn) are seen", () => {
  const out = new Map([["x", { ct: "c1", updated_at: "t1", deleted: false } as Record<string, unknown>]]);
  const rows = new Map<string, Record<string, unknown>>();
  const m = new SavedMark();
  m.done("acct", m.snap(rows), m.snap(out));
  assert.equal(m.same("acct", rows, out), true);
  out.get("x")!.recheck = true;
  assert.equal(m.same("acct", rows, out), false, "a refused copy waiting for a read");
  m.done("acct", m.snap(rows), m.snap(out));
  delete out.get("x")!.recheck; out.get("x")!.waitOn = "t2";
  assert.equal(m.same("acct", rows, out), false, "a copy parked on a server version");
});
ok("core/vault.ts: only the phone skips, meta is always saved first, the mark is set only after both writes, lock forgets", () => {
  const v = readFileSync(new URL("../src/core/vault.ts", import.meta.url), "utf8");
  const p = v.slice(v.indexOf("async function persist("), v.indexOf("export async function lastUsername"));
  assert.match(v, /const ONE_PAGE = import\.meta\.env\.MODE === "gos";/);
  // 1.93 Grace: one commit (core/vault.ts commitEdit) writes the outbox and, when they changed, the rows and the meta, with
  // the fence read in that transaction; the phone's shortcut writes the meta only, and only while everything is saved.
  assert.match(p, /const owner = meta, records = Object\.fromEntries\(rows\), pending = Object\.fromEntries\(\[\.\.\.outbox\]\.map\(\(\[id, r\]\) => \[id, copyRow\(r\)\]\)\);/, "bound with the account before any wait (a copy of each row)");
  assert.match(p, /if \(expectedAccount == null && !cause && ONE_PAGE && allSaved\(\) && saved\.same\(owner\.login, rows, outbox\)\) \{/, "only the phone skips, never while not saved, never for an edit's own save");
  assert.ok(p.indexOf("saved.forget();") > 0 && p.indexOf("saved.forget();") < p.indexOf("await commitAll("), "not counted as saved while writing");
  assert.ok(p.indexOf("saved.done(owner.login, sr, so);") > p.indexOf("await run;"), "counted only after the commit");
  assert.match(v, /function commitEdit\(a: Attempt\)[\s\S]*ask<string>\(kGen\(login\)/, "the fence is read inside the commit");
  const lk = v.slice(v.indexOf("export function lock()"), v.indexOf("export async function signOutAndForget"));
  assert.match(lk, /saved\.forget\(\)/);
});

console.log(`\n${n} passed`);
