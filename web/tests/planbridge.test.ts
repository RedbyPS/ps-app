import assert from "node:assert/strict";
import { PLAN_ACK, waitForPlanSave, type PlanReply } from "../src/core/planbridge.ts";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

fakeBrowser();
const { V, saveSettings, setFeatureContext, taskViewRequest } = await bundle([
  "export { taskViewRequest } from ROOT/src/taskviewwrites.ts;",
  "export { saveSettings } from ROOT/src/core/actions.ts;",
  "export { setFeatureContext } from ROOT/src/core/features.ts;",
]);
const owner = "fixture-user";
setFeatureContext("other", { "time-estimates": true });
const task = { id: "a", ws: null, kind: "todo", data: { title: "Sample task", done: false, type: "once", order: 0 } };
const load = (on = true, userId = owner) => V.load([
  { id: "prefs", ws: null, kind: "settings", data: { productivity: { "plan-today": on } } }, task,
], { userId });
const events = new EventTarget();
const emit = (ack: PlanReply) => events.dispatchEvent(new CustomEvent(PLAN_ACK, { detail: ack }));
const active = () => V.F.snap.status === "unlocked" && V.F.snap.userId === owner && V.doc("prefs")?.data.productivity["plan-today"] === true;
let refreshes = 0;
function start(wait?: number, edit: object = { op: "estimate", id: "a", minutes: 30 }) {
  let request!: { id: string; account: string; edit: unknown; expires: number };
  const completed = waitForPlanSave(owner, edit, {
    events, active, subscribe: V.vaultStore.subscribe, refresh: () => { refreshes++; }, post: v => { request = v; },
  }, wait);
  return { request, completed };
}
function write(request: object, reply: (r: PlanReply) => void) { return taskViewRequest({ planTodayOp: request }, reply); }
load();
const first = start();
let settled = false, receipt: PlanReply | undefined;
void first.completed.then(() => { settled = true; });
const written = write(first.request, r => { receipt = r; });
assert.equal(receipt, undefined);
await written;
assert.equal(V.doc("a").data.est, 30);
assert.deepEqual(receipt, { type: PLAN_ACK, id: first.request.id, account: owner, ok: true });
emit({ ...receipt!, id: crypto.randomUUID() });
emit({ ...receipt!, account: "other" });
await Promise.resolve();
assert.equal(settled, false, "neither a changed mirror nor a foreign receipt closes the planner");
emit(receipt!); await first.completed;

const failing = start(undefined, { op: "start", id: "a" });
V.F.failPuts = true;
await Promise.all([assert.rejects(failing.completed), assert.rejects(write(failing.request, emit))]);
V.F.failPuts = false;
assert.equal(V.doc("prefs").data.workingOn, undefined);
const working = start(undefined, { op: "start", id: "a" });
let closed = false;
void working.completed.then(() => { closed = true; });
await write(working.request, ack => { receipt = ack; });
assert.equal(V.doc("prefs").data.workingOn, "a");
assert.equal(closed, false, "Start next waits for the main window's acknowledgement");
emit(receipt!); await working.completed;
assert.equal(closed, true);

// Start saves both the working task and its clock when time tracking is enabled.
// A failing clock write must reach the planner even after the working-task setting landed.
load();
const clockFailure = start(undefined, { op: "start", id: "a" });
V.F.failKind = "ttime"; V.F.failPuts = true;
await Promise.all([assert.rejects(clockFailure.completed), assert.rejects(write(clockFailure.request, emit))]);
V.F.failKind = null; V.F.failPuts = false;

for (const interrupt of [() => load(false), () => load(true, "other"), () => V.load([], { status: "locked" }),
  () => events.dispatchEvent(new Event("pagehide"))]) {
  load();
  const pending = start();
  interrupt();
  await assert.rejects(pending.completed);
  emit({ type: PLAN_ACK, id: pending.request.id, account: owner, ok: true });
}
load();
const timed = start(5);
await assert.rejects(timed.completed);
assert.equal(refreshes, 1);
await write(timed.request, (r: PlanReply) => assert.equal(r.ok, false));
const reopened = start();
let reopenedConfirmed = false;
void reopened.completed.then(() => { reopenedConfirmed = true; });
emit({ type: PLAN_ACK, account: owner, id: timed.request.id, ok: true });
await Promise.resolve();
assert.equal(reopenedConfirmed, false);
await write(reopened.request, emit); await reopened.completed;

// A setting change can already be queued, even though the snapshot still shows On.
load();
const queued = start();
const off = saveSettings({ productivity: { "plan-today": false } }, owner);
const rejected = assert.rejects(queued.completed);
await assert.rejects(write(queued.request, ack => { assert.equal(ack.ok, false); emit(ack); }));
await off; await rejected;
assert.equal(V.doc("a").data.est, undefined);

// A lock/account switch followed by a quick return cannot revive an old queued operation.
load();
const stale = start(), denied = assert.rejects(stale.completed);
const staleWrite = write(stale.request, (r: PlanReply) => assert.equal(r.ok, false));
load(true, "other"); load();
await assert.rejects(staleWrite); await denied;
assert.equal(V.doc("a").data.est, undefined);
console.log("Planner bridge passed confirmed saves, rejection, timeout, reload, lock, owner changes and queued Off.");
