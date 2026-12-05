// Run with Node 26. The real bridge entry point and signed invite exchange use a fake hub and vault.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as S from "../src/core/squadcrypto.ts";
import type { SquadRec } from "../src/core/squadrec.ts";

const a = S.newUuid(), b = S.newUuid(), squad = S.newUuid(), member = S.newUuid(), invite = S.newUuid();
const secret = crypto.getRandomValues(new Uint8Array(32));
const key = await S.newSquadKey();
const material = await S.squadInviteMaterial(secret);
const wrapped = await S.wrapForInvite(material.wrap, key, S.sqAad.invite(squad, invite, 1));
const operation = { op: "join", link: S.inviteLink("https://example.invalid", invite, secret), me: "Sam" } as const;
const bMembership: SquadRec = {
  v: 1, squadId: squad, memberId: S.newUuid(), me: "Taylor", keys: [{ gen: 1, k: key }],
  sign: await S.newSignPair(), box: await S.newBoxPair(), secret: S.newSecret(), joinedAt: new Date().toISOString(),
};
type Record = { id: string; kind: string; data: SquadRec };
const records = new Map([[a, new Map<string, Record>()], [b, new Map<string, Record>()]]);
type Snapshot = { status: "locked" | "unlocked"; role: "owner" | null; userId: string | null; red: boolean; docs: Map<string, Record> };
let state: Snapshot = { status: "unlocked", role: "owner", userId: a, red: false, docs: records.get(a)! };
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
function lock() {
  state = { ...state, status: "locked", role: null, userId: null, docs: new Map() };
  emit();
}
function switchTo(userId: string) {
  lock();
  state = { ...state, status: "unlocked", role: "owner", userId, docs: records.get(userId)! };
  emit();
}
const writes: { userId: string | null; expectedAccount?: string }[] = [];
const vault = {
  vaultStore: { get: () => state, subscribe: (fn: () => void) => { listeners.add(fn); } },
  docs: (kind: string) => [...state.docs.values()].filter((r) => r.kind === kind),
  put: async (kind: string, data: SquadRec, { expectedAccount }: { expectedAccount?: string }) => {
    writes.push({ userId: state.userId, expectedAccount });
    if (expectedAccount && state.userId !== expectedAccount) throw new Error("Vault changed.");
    state.docs.set("fixture", { id: "fixture", kind, data });
    emit();
    return "fixture";
  },
  remove: async () => assert.fail("Join must not remove another owner's record"),
};
Object.assign(globalThis, {
  bridgeJoinVault: vault,
  window: { addEventListener: () => {}, setTimeout: () => 1, clearTimeout: () => {} },
});
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: false } });
const stub = (source: string) => ({ url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true as const });
const stubs: { [name: string]: string } = {
  "core/vault": "export const { docs, put, remove, vaultStore } = globalThis.bridgeJoinVault",
  "core/actions": "export const addTodo = () => {}, saveSettings = () => {}, updateTodo = () => {}",
  "core/select": 'export const settingsData = () => ({ ownerName: "Sam" })',
  "squad/autoengine": "export const startAuto = () => {}, autoAgain = () => {}, autoOpen = () => {}, autoPulse = () => {}",
  "squad/p1engine": "export const startP1 = () => {}",
  "squad/presence": "export const gymScreen = () => false, onGymScreen = () => {}",
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const name = new URL(specifier, context.parentURL).pathname.split("/src/")[1]?.replace(/\.ts$/, "");
      if (name && stubs[name]) return stub(stubs[name]);
      if (name && !specifier.endsWith(".ts")) return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});

const { runSquadOp, squadRecNow, squadView, startSquad } = await import("../src/squad/engine.ts");
startSquad();
const originalFetch = globalThis.fetch;
try {
  for (const delay of ["join", "card"] as const) {
    const started = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<void>();
    const calls: string[] = [];
    let sign = "";
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as S.SignedRequest;
      calls.push(body.act);
      if (body.act === "join") sign = (body.args as { sign: string }).sign;
      assert.ok(await S.verifyRequest(sign, body));
      if (body.act === delay) { started.resolve(); await reply.promise; }
      return body.act === "join" ? Response.json({ squad, member, gen: 1, wrapped }) : Response.json({ ok: true });
    };

    const pending = runSquadOp(operation);
    await started.promise;
    if (delay === "card") records.get(b)!.set("existing", { id: "existing", kind: "squad", data: bMembership });
    switchTo(b);
    const bView = squadView();
    const before = squadRecNow();
    reply.resolve();
    await pending;
    assert.deepEqual(writes, [], "a delayed reply must never stage a membership in B");
    assert.equal(records.get(b)!.size, delay === "join" ? 0 : 1);
    assert.equal(squadRecNow(), before, "an existing membership must also stay in memory");
    assert.equal(squadView(), bView, "a delayed reply must not mutate B's view");
    assert.equal(bView.busy, null, "sign-out clears A's Joining indicator");
    assert.deepEqual(calls, delay === "join" ? ["join"] : ["join", "card"]);
    switchTo(a);
  }

  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as S.SignedRequest;
    return body.act === "join" ? Response.json({ squad, member, gen: 1, wrapped }) : Response.json({ ok: true });
  };
  await runSquadOp(operation);
  assert.deepEqual(writes, [{ userId: a, expectedAccount: a }]);
  assert.equal(records.get(a)!.get("fixture")?.data.memberId, member);
  assert.equal(squadRecNow()?.memberId, member);
  console.log("G Squad bridge Join stays bound to its vault across delayed invite and card replies");
} finally {
  lock();
  globalThis.fetch = originalFetch;
  hooks.deregister();
}
