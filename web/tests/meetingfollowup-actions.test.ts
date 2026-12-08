import assert from "node:assert/strict";
import test from "node:test";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

fakeBrowser();
const M = await bundle([
  "export { logTaskEvent, finishMeetingFollowup } from ROOT/src/core/actions.ts;",
  "export { setFeatureContext } from ROOT/src/core/features.ts;",
]);
M.setFeatureContext("other", {});
const fixture = {
  id: "call", kind: "meeting", ws: null, data: {
    title: "Fixture call", date: "2026-12-08T10:00:00Z", actionItems: ["Prepare the slides"], source: "fireflies",
  },
};

test("queued task history stays with the vault where the action began", async () => {
  M.V.load([], { userId: "first" });
  const saved = M.logTaskEvent("added", { id: "todo", title: "A private action" }, "first");
  M.V.load([], { userId: "second" });
  await saved;
  assert.equal(M.V.docs("daylog").length, 0);
  await M.logTaskEvent("added", { id: "todo", title: "The second owner's action" }, "second");
  assert.equal(M.V.docs("daylog").length, 1);
});

test("a failed meeting acknowledgement retries the same encrypted task id", async () => {
  M.V.load([fixture], { userId: "first" });
  M.V.F.failPuts = true;
  M.V.F.failKind = "meeting";
  const action = { title: "Review revised slides", p1: true, due: "2026-12-10" };
  await assert.rejects(M.finishMeetingFollowup("first", fixture.id, "Prepare the slides", action));
  assert.equal(M.V.docs("todo").length, 1);
  M.V.F.failPuts = false;
  await M.finishMeetingFollowup("first", fixture.id, "Prepare the slides", action);
  assert.equal(M.V.docs("todo").length, 1);
  assert.equal(M.V.docs("todo")[0].data.title, action.title);
  assert.deepEqual(M.V.doc(fixture.id).data.addedToTodo, ["Prepare the slides"]);
  M.V.load([fixture], { userId: "second" });
  await assert.rejects(M.finishMeetingFollowup("first", fixture.id, "Prepare the slides", action), /Vault changed/);
  assert.equal(M.V.docs("todo").length, 0);
});
