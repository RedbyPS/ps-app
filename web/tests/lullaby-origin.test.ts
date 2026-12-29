// Run: node --experimental-strip-types tests/lullaby-origin.test.ts
// Master 1.88 Lullaby, Gate 2 round 2 (Astra 5, worker r2card): a Mac chooser or wake card is shown only when its CONTENTS come
// from the current unlock. Both pages name the unlock their card was built from (the main page its own session; the Tab
// list the session the main page named in the same mirror state its meetings, settings and nights came from), and the
// island drops a card from any other unlock before it draws anything.
// FICTIONAL data only. Nothing here touches a network, a vault, a window or a device, and nothing makes a sound.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const L = await import("../src/core/lullaby.ts");

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const fnBody = (text: string, head: string) => { const i = text.indexOf(head); assert.ok(i >= 0, head); const j = text.indexOf("\n}\n", i); return text.slice(i, j); };

// The island's rule (ps-mac LullIslandCore.fromSession, routed in LullIsland.handle): the card's own sid must be the session
// the main page last named in lull:close. The island keeps that session exactly as BedSession.step does.
function island() {
  let session: string | null = null;
  const shown: string[] = [];
  return {
    hear(m: { type: string; sid?: string; drop?: true; card?: { id: string } }) {
      if (m.type === "lull:close") { if (m.drop) session = null; else if (m.sid) session = m.sid; return; }
      if ((m.type === "lull:open" || m.type === "lull:woke") && m.card && L.cardFromSession((m as { sid?: unknown }).sid, session)) shown.push(m.card.id);
    },
    shown,
  };
}

await ok("a card names the unlock its contents came from", () => {
  const card = { id: "c-a" } as never;
  assert.deepEqual(L.lullOpenMsg(card, "sidA"), { type: "lull:open", card, sid: "sidA" });
  assert.deepEqual(L.lullWokeMsg(card, "sidA"), { type: "lull:woke", card, sid: "sidA" });
  assert.equal(L.lullOriginSid("sidA"), "sidA");
  for (const bad of [undefined, null, "", 7, "has space", "x".repeat(65), { sid: "a" }]) assert.equal(L.lullOriginSid(bad), null, String(bad));
});

await ok("Astra 5: a delayed Tab list card built from account A, arriving after B unlocks, is dropped before it draws", () => {
  const mac = island();
  mac.hear(L.lullSessionMsg({ who: "acct-a", sid: "sidA" }));
  // The Tab list builds its chooser from A's mirrored meetings (mirror state named sidA) ...
  const cardA = L.lullOpenMsg({ id: "chooser-from-A" } as never, "sidA");
  const wokeA = L.lullWokeMsg({ id: "woke-from-A" } as never, "sidA");
  // ... A locks, B unlocks: the main page tells the island at once (sessionTick on the vault change)
  mac.hear(L.lullSessionMsg(null));
  mac.hear(L.lullSessionMsg({ who: "acct-b", sid: "sidB" }));
  // ... and only then the Tab list's delayed messages arrive
  mac.hear(cardA); mac.hear(wokeA);
  assert.deepEqual(mac.shown, [], "nothing of A's is shown as B's");
  // B's own cards (built from the mirror that named sidB) still open
  mac.hear(L.lullOpenMsg({ id: "chooser-from-B" } as never, "sidB"));
  mac.hear(L.lullWokeMsg({ id: "woke-from-B" } as never, "sidB"));
  assert.deepEqual(mac.shown, ["chooser-from-B", "woke-from-B"]);
  // A card naming no unlock (an older page) never opens
  mac.hear({ type: "lull:open", card: { id: "no-sid" } });
  assert.deepEqual(mac.shown, ["chooser-from-B", "woke-from-B"]);
});

await ok("Astra 5: the Go answer of a stale card is refused (it carries the card's own unlock, not the island's)", () => {
  // The island names cardSession (the card's origin) in go; the page acts only on its current session.
  const go = L.readAction(`go|${JSON.stringify({ mode: "quiet", until: Date.now() + 3_600_000, ai: false, skip: [], sid: "sidA" })}`, Date.now());
  assert.ok(go && go.act === "go");
  assert.equal(L.actionInSession(go.go.sid, { who: "acct-b", sid: "sidB" }), false);
  assert.equal(L.actionInSession(go.go.sid, { who: "acct-a", sid: "sidA" }), true);
});

await ok("the page: both Mac posts carry the origin unlock, the main page's own, the Tab list's from the mirror", () => {
  const flow = src("src/sleepmode/lullaby.ts");
  assert.doesNotMatch(flow, /masterPost\(\{ type: "lull:open"/, "no lull:open without its unlock");
  assert.doesNotMatch(flow, /masterPost\(\{ type: "lull:woke"/, "no lull:woke without its unlock");
  const press = fnBody(flow, "export function sleepPressed(");
  assert.match(press, /lullOpenMsg\(card, sid\)/);
  assert.match(press, /originSid\(\)/);
  const woke = fnBody(flow, "function onWoke(");
  assert.match(woke, /lullWokeMsg\(card, sid\)/);
  assert.match(woke, /originSid\(\)/);
  const origin = fnBody(flow, "function originSid(");
  assert.match(origin, /applyPost/, "the main page: its own session");
  assert.match(origin, /masterLullSidNow\(\)/, "the Tab list: the session named in the mirror state");
  // The card and its unlock are read together, synchronously: no await between building the card and naming the unlock.
  assert.doesNotMatch(press, /await/);
  assert.doesNotMatch(woke, /await/);
});

await ok("master.ts: the mirror state names the main page's session; the Tab list keeps it with the same load as the docs", () => {
  const ps = src("src/master.ts");
  assert.match(ps, /lullSid: unlocked \? lullSidNow\(\) : null/, "the mirror state carries the main page's session");
  const at = ps.indexOf("mirrorSleepAccount = st.unlocked ? sleepAccount(st.sleepAccount)");
  assert.ok(at > 0);
  const load = ps.slice(at, ps.indexOf("__mirrorLoad(st.unlocked", at));
  assert.match(load, /mirrorLullSid = st\.unlocked \? lullOriginSid\(st\.lullSid\) : null;/, "kept before the mirrored docs land, in the same call");
  assert.match(ps, /export const masterLullSidNow = \(\) => mirrorLullSid;/);
});

console.log(`\n${n} passed`);
