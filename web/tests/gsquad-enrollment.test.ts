// Run with Node 26. The real engine uses a stub vault and a signed in-memory hub. All requests stay in this process.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { setImmediate } from "node:timers/promises";
import { newUuid, verifyRequest, type SignedRequest } from "../src/core/squadcrypto.ts";
import { newPending, type JoinRec } from "../src/core/squadauto.ts";
import { setActiveProject } from "../src/core/project.ts";

const account = newUuid();
const squad = newUuid();
const member = newUuid();
const project = { url: "https://abcdefghijklmnopqrst.supabase.co", key: "fixture", custom: true, red: false, ref: null, setupCode: null, schema: "public" as const };
setActiveProject(project);
const state = { status: "unlocked", role: "owner", red: false, userId: account, local: { since: "" }, docs: new Map<string, { id: string; kind: string; data: JoinRec }>() };
let writes = 0;
const vault = {
  PROJECT: project,
  vaultStore: { get: () => state, subscribe: () => {} },
  docs: () => [...state.docs.values()],
  put: async (kind: string, data: JoinRec, { id = "fixture", expectedAccount }: { id?: string; expectedAccount: string }) => {
    assert.equal(expectedAccount, account);
    writes++;
    state.docs.set(id, { id, kind, data });
    return id;
  },
  sb: { auth: { getSession: () => { throw new Error("A custom or local vault must not send its session"); } } },
};
Object.assign(globalThis, { window: new EventTarget(), vaultEnrollmentFixture: vault });
const stub = (source: string) => ({ url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true as const });
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/squad/autoengine.ts")) {
      if (specifier === "../core/vault") return stub("export const { docs, put, sb, vaultStore, PROJECT } = globalThis.vaultEnrollmentFixture");
      if (specifier === "../core/select") return stub('export const settingsData = () => ({ ownerName: "Owner" })');
      if (specifier === "../core/lowpower.ts") return stub("export const lpInterval = () => 1, lpClear = () => {}");
      if (!specifier.endsWith(".ts")) return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});
const original = globalThis.fetch;
const calls: string[] = [];
let sign = "";
let keyStatus = "waiting";
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(String(init?.body)) as SignedRequest;
  calls.push(body.act);
  const args = body.args as { sign?: string; request?: boolean; vault?: string };
  if (body.act === "auto_join") {
    assert.equal(args.request, true);
    assert.equal(args.vault, undefined);
    assert.ok(writes > 0, "persist enrollment keys before making a request");
    sign = args.sign!;
    assert.ok(await verifyRequest(sign, body));
    return Response.json({ squad, member, gen: 1, admitted: false });
  }
  assert.ok(await verifyRequest(sign, body));
  if (body.act === "dir") return Response.json({ squads: [], gs: squad });
  assert.equal(body.act, "auto_key");
  return keyStatus === "waiting"
    ? Response.json({ admitted: false })
    : Response.json({ error: keyStatus }, { status: 403 });
};

try {
  const { autoAgain, autoStep, startAuto } = await import("../src/squad/autoengine.ts");
  let stage: string | undefined;
  startAuto({ rec: () => null, api: () => null, view: () => ({ creator: false } as never), patch: (p) => { stage = p.auto?.stage; },
    adopt: async () => assert.fail("a fixture must not join"), pull: () => {} });
  await setImmediate();
  assert.equal(stage, "off");
  assert.deepEqual(calls, []);
  assert.equal(writes, 0);

  state.docs.set("legacy", { id: "legacy", kind: "squadjoin", data: { v: 1, pending: { ...await newPending("Owner"), squadId: squad, memberId: member } } });
  await autoStep();
  assert.equal(stage, "off");
  assert.deepEqual(calls, []);
  assert.equal(writes, 0);

  assert.equal(await autoAgain("Sam"), true);
  assert.deepEqual(calls, ["auto_join", "auto_key", "dir"]);
  assert.equal(state.docs.get("legacy")?.data.pending?.me, "Sam");
  keyStatus = "removed";
  assert.equal(await autoStep(), false);
  assert.equal(stage, "removed");
  assert.equal(state.docs.get("legacy")?.data.removed, true);
  assert.equal(await autoAgain("Sam"), false, "a retry cannot revive a decline");
  assert.equal(calls.filter((act) => act === "auto_join").length, 1);

  const p = await newPending("Sam");
  sign = p.sign.pub;
  state.docs.set("legacy", { id: "legacy", kind: "squadjoin", data: { v: 1, pending: { ...p, requested: true, squadId: squad, memberId: member } } });
  keyStatus = "not a member";
  await autoStep();
  assert.equal(stage, "off");
  await autoStep();
  assert.equal(calls.filter((act) => act === "auto_join").length, 1, "an older hub's missing row does not re-enroll");
  console.log("G Squad enrollment startup, explicit request and decline passed");
} finally {
  globalThis.fetch = original;
  hooks.deregister();
}
