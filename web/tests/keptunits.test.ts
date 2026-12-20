// 1.93 Grace: the pure pieces of kept versions (keys and identity, the per kind allowlist and projections, the screen's
// action rules, the save state lines). Run: node --experimental-strip-types tests/keptunits.test.ts
import assert from "node:assert/strict";
import { cleanItem, ctHash, keptKey, keptPrefix, readEntry, readVersions, sameVersion, keepRetryMs } from "../src/core/keptversions.ts";
import { COPYABLE, PUT_BACK_ONLY, copyData, kindClass, preview, putBackData } from "../src/core/keptkinds.ts";
import { actionsFor } from "../src/core/keptactions.ts";
import { pendingLine, pendingShown, syncLine } from "../src/core/savestate.ts";
import { KW, REUSED } from "../src/core/keptwords.ts";

let passed = 0, failed = 0;
const ok = (name: string, f: () => void) => { try { f(); passed++; console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n    ${(e as Error).message}`); } };
const v = (o: Partial<Record<string, unknown>> = {}) => cleanItem({ id: "rec1", ws: null, ct: "sealedAAA", deleted: false, base: "2026-03-02T09:00:00.000+00:00", why: "superseded", src: "local", at: 5, ...o })!;

ok("K3 identity: the key names the record and its sealed text; a different deletion flag or scope is another identity under the same key", () => {
  assert.equal(keptKey("L", "U", v()), `${keptPrefix("L", "U")}rec1:${ctHash("sealedAAA")}`);
  assert.equal(keptKey("L", "U", v(), 2), `${keptKey("L", "U", v())}:2`);
  assert.ok(sameVersion(v(), v({ why: "parked", at: 9 })), "reason and time are not the identity");
  assert.ok(!sameVersion(v(), v({ deleted: true })));
  assert.ok(!sameVersion(v(), v({ ws: "ws1" })));
  assert.equal(keptKey("L", "U", v()), keptKey("L", "U", v({ deleted: true })), "same key: a collision slot is needed");
});
ok("entries are read only for their own account; unknown reasons or empty text are dropped; the machine mark survives", () => {
  assert.equal(readEntry({ v: 1, userId: "other", item: v(), seq: 1 }, "U"), null);
  assert.equal(readEntry({ v: 1, userId: "U", item: { ...v(), why: "nope" }, seq: 1 }, "U"), null);
  assert.equal(readEntry({ v: 1, userId: "U", item: { ...v(), ct: "" } }, "U"), null);
  assert.equal(readEntry({ v: 1, userId: "U", item: { ...v(), machine: true }, seq: 3 }, "U")!.machine, true);
  assert.equal(readVersions({ v: 1, userId: "U", items: [v(), { bad: 1 }] }, "U").length, 1, "earlier single values");
});
ok("retry backoff: 1 minute doubling to an hour", () => {
  assert.deepEqual([1, 2, 3, 7, 20].map(keepRetryMs), [60_000, 120_000, 240_000, 3_600_000, 3_600_000]);
});
ok("allowlist: copyable user data, one record per thing, everything else (settings, machine, mail, relay, Second Computer, secrets, files, unknown) read only", () => {
  for (const k of ["todo", "note", "ctask"]) assert.equal(kindClass(k), "copyable");
  for (const k of ["daylog", "remind", "client", "tick"]) assert.equal(kindClass(k), "putback");
  for (const k of ["settings", "screentime", "rout", "iemail", "irep", "sjob", "sores", "meetfire", "meetdismiss", "srkey", "squad", "rcpt", "doc", "approval", "mystery", null]) assert.equal(kindClass(k as string | null), "readonly", String(k));
  for (const k of COPYABLE) assert.ok(!PUT_BACK_ONLY.has(k));
});
ok("Put back keeps the current record's protected fields and drops the kept envelope's times; a copy has no identity or authorship", () => {
  const kept = { name: "Old name", keys: "OLD-KEY", invite: "old", _t: { a: 1 } };
  const d = putBackData("client", kept, { name: "Now", keys: "CURRENT-KEY" }) as Record<string, unknown>;
  assert.equal(d.name, "Old name");
  assert.equal(d.keys, "CURRENT-KEY", "never replayed");
  assert.ok(!("invite" in d), "absent now: not brought back");
  assert.ok(!("_t" in d));
  const t = putBackData("tick", { done: true, author: "someone else" }, { done: false, author: "me" }) as Record<string, unknown>;
  assert.equal(t.author, "me", "a tick keeps the current author");
  const c = copyData("todo", { id: "x", title: "T", author: "a", by: "b" }) as Record<string, unknown>;
  assert.deepEqual(Object.keys(c).sort(), ["title"]);
});
ok("preview (web review r1 finding 2): only the fields named for the kind; a recording key, a squad's private key or anything nested is never shown; bounded", () => {
  const p = preview("todo", { title: "<b>Hello</b> there", apiKey: "sk-123", notes: "n", subtasks: [{ title: "one", k: "SECRET1" }, "two"], _private: "x" });
  assert.ok(p.some((l) => l.label === "title" && l.value === "Hello there"));
  assert.ok(p.some((l) => l.label === "subtasks 1" && l.value === "one"));
  assert.ok(!JSON.stringify(p).includes("sk-123") && !JSON.stringify(p).includes("SECRET1"), "unnamed and nested fields never shown");
  assert.deepEqual(preview("srkey", { k: "RECORDING-KEY-MARKER", name: "x" }), [], "a recording key shows nothing");
  assert.deepEqual(preview("squad", { sign: { priv: "PRIV-MARKER" }, name: "x" }), [], "squad keys show nothing");
  assert.deepEqual(preview(null, { title: "x" }), [], "an unknown kind shows nothing");
  assert.ok(preview("todo", { title: "x".repeat(5000) })[0].value.length <= 200);
});
const row = (o: Partial<Parameters<typeof actionsFor>[0]> = {}) => actionsFor({ cls: "copyable", readable: true, deleted: false, parked: false, parkedDeletion: false, current: { state: "live" }, ...o });
ok("screen actions: copyable live record: Put back, Restore as a copy, Remove; no Delete again for an edit", () => {
  const a = row();
  assert.deepEqual([a.putBack, a.copy, a.deleteAgain, a.keep, a.remove, a.removeLine], [true, true, false, false, true, null]);
});
ok("screen actions: a deleted record offers Restore as a copy, not Put back; a tombstone is never copyable", () => {
  const a = row({ current: { state: "deleted" } });
  assert.equal(a.putBack, false); assert.equal(a.copy, true);
  assert.equal(row({ current: { state: "missing" } }).putBack, false, "a missing target offers no Put back (web review r1 finding 5)");
  const t = row({ deleted: true });
  assert.equal(t.copy, false); assert.equal(t.putBack, false); assert.equal(t.deleteAgain, true, "a kept deletion offers Delete again on the live record");
});
ok("screen actions: a waiting row offers Keep the current version, not Remove, with the line naming only what is available", () => {
  assert.equal(row({ parked: true }).removeLine, KW.firstPutBack);
  assert.equal(row({ parked: true, parkedDeletion: true }).removeLine, KW.firstDeleteAgain);
  const r = row({ parked: true, cls: "readonly" });
  assert.deepEqual([r.putBack, r.copy, r.keep, r.remove, r.removeLine, r.readOnly], [false, false, true, false, KW.firstKeep, true]);
  assert.equal(row({ readable: false }).remove, true, "an unreadable entry can always be removed");
});
ok("save state lines: zero, all waiting, mixed, pending; never All saved or the saved offline line while something is not on disk", () => {
  assert.equal(pendingLine({ pendingCount: 0, syncError: null }), REUSED.allSaved);
  assert.equal(pendingLine({ pendingCount: 2, waitingCount: 2, syncError: null }), KW.waitingAll);
  assert.equal(pendingLine({ pendingCount: 3, waitingCount: 1, syncError: null }), KW.waitingSome);
  assert.equal(pendingLine({ pendingCount: 3, waitingCount: 0, syncError: null }), REUSED.willSync);
  assert.equal(pendingLine({ pendingCount: 0, unsaved: true, syncError: null }), KW.notSaved);
  assert.equal(syncLine({ pendingCount: 1, unsaved: true, syncError: "Offline. Changes are saved on this device and will sync." }), KW.notSaved);
  assert.equal(syncLine({ pendingCount: 1, unsaved: true, syncError: "Could not save on this device: x" }), "Could not save on this device: x", "a refusal keeps its reason");
  assert.equal(syncLine({ pendingCount: 1, unsaved: false, syncError: "Offline. Changes are saved on this device and will sync." }), "Offline. Changes are saved on this device and will sync.");
});

ok("web review r1: the pending number shown leaves out rows waiting in Kept versions", () => {
  assert.equal(pendingShown({ pendingCount: 3, waitingCount: 1 }), 2);
  assert.equal(pendingShown({ pendingCount: 2, waitingCount: 2 }), 0);
  assert.equal(pendingShown({ pendingCount: 1, waitingCount: 5 }), 0);
});
ok("Put back (web review r1 finding 4): shared and account kinds write back only their named fields; secret looking fields always keep the current value", () => {
  const c = putBackData("client", { name: "Old", agentId: "OLD-AGENT", extra: "kept extra" }, { name: "Now", agentId: "CUR", other: 1 }) as Record<string, unknown>;
  assert.equal(c.name, "Old"); assert.equal(c.agentId, "CUR"); assert.equal(c.other, 1); assert.ok(!("extra" in c), "an unnamed field is not written back");
  const ct = putBackData("ctask", { title: "Old", projectId: "OTHER", status: "done" }, { title: "Now", projectId: "P1", status: "open" }) as Record<string, unknown>;
  assert.deepEqual([ct.title, ct.status, ct.projectId], ["Old", "done", "P1"], "a shared task writes back only its named fields");
  const up = putBackData("update", { text: "old", visibleTo: "x" }, { text: "now", visibleTo: "y" }) as Record<string, unknown>;
  assert.deepEqual([up.text, up.visibleTo], ["old", "y"]);
  const t = putBackData("todo", { title: "T", sessionToken: "X" }, { title: "N" }) as Record<string, unknown>;
  assert.equal(t.title, "T"); assert.ok(!("sessionToken" in t));
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
