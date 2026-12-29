// Run: node --experimental-strip-types tests/endday-snooze-v191.test.ts
// Master 1.91 (the developer, 17 Dec 2026): the Mac's End day card picks how long "Give me 15 more mins" snoozes (ps-mac DaySnoozeCore) and
// sends "snooze|<end of day>|<minutes>|<card>". The REAL engine (src/daycount.ts startDayCount and dayIslandAction, the REAL
// settings writer core/actions.ts) bundled with esbuild; only the vault's storage is an in memory stand in
// (tests/fakevault-bundle.ts: no keys, no network) and the clock is fixed. Covers what the review asked for: a save that
// waits in the queue while the same account locks and opens again (a new session) saves nothing; the same answer twice
// saves once; a later showing of the card is never answered by the earlier one's answer; the day moving on before the save
// saves nothing; an older Mac's "snooze|<end of day>" is still 15. FICTIONAL data only. Silent: no audio, no browser.
import assert from "node:assert/strict";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("ok -", name); };
const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";

// ---------- a controlled clock (before anything is loaded) ----------
const RealDate = Date;
const END = RealDate.parse("2026-12-11T08:00:00Z");   // 12:00 in the developer's city, the fixture's end of day
const KEY = new RealDate(END).toISOString();
const MIN = 60_000, H = 60 * MIN;
let NOW = END + 5 * MIN;
class FakeDate extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(NOW); else super(...(a as [string])); }
  static now() { return NOW; }
}
(globalThis as { Date: DateConstructor }).Date = FakeDate as unknown as DateConstructor;

fakeBrowser(new Map([["ps-cd-since", String(RealDate.parse("2026-01-01T00:00:00Z"))]]));
const M = await bundle([
  "export { startDayCount, dayIslandAction, dayView } from ROOT/src/daycount.ts;",
  "export { setFeatureContext } from ROOT/src/core/features.ts;",
  "export { setActiveProject, RED_PROJECT_URL } from ROOT/src/core/project.ts;",
]);
M.setActiveProject({ url: M.RED_PROJECT_URL, key: "fixture", custom: false, red: true, ref: "fixture", setupCode: null, schema: "public" });
M.setFeatureContext("red", {});
const V = M.V, F = V.F;

// ---------- fictional fixtures ----------
const settingsDoc = (extra: Record<string, unknown> = {}) => ({ id: "settings-1", kind: "settings", ws: null, author: null, updatedAt: null,
  data: { countdown: { mode: "daily", at: "12:00", tz: "Asia/Dubai" }, ...extra } });
let current = settingsDoc();
const open = (userId: string | null) => {
  if (!userId) { V.load([], { status: "locked", role: null, userId: null }); return; }
  V.load([current], { userId });
};
const st = () => V.doc("settings-1")?.data as { cdAns?: { end?: string; snooze?: string; rem?: string }; bedLog?: Record<string, { n?: number }> } | undefined;
const flush = async (k = 8) => { for (let i = 0; i < k; i++) await new Promise((r) => setTimeout(r, 2)); };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A fresh start for each check: no answers saved, the vault open for A, the card asking again. */
const fresh = async (extra: Record<string, unknown> = {}) => {
  NOW = END + 5 * MIN; F.hold = null; F.puts = 0;
  current = settingsDoc(extra);
  open(A);
  await wait(300);   // the engine's own look after a vault change (250 ms)
};
/** Holds the next settings save on its way to storage until release() (so everything queued behind it waits too). */
const holdNext = () => {
  let release = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  let used = false;
  F.hold = async () => { if (used) return; used = true; await gate; };
  return () => release();
};

const posts: Record<string, unknown>[] = [];
const lastCard = () => [...posts].reverse().find((p) => p.type === "dayCard")?.card as { kind: string; key: string; sid?: string; pick?: unknown } | null;
open(A);
M.startDayCount((m: Record<string, unknown>) => posts.push(m), "mac");

await ok("the Mac hears the End day card with its range and card id", () => {
  const c = lastCard();
  assert.equal(c?.kind, "end"); assert.equal(c?.key, KEY);
  assert.deepEqual(c?.pick, { min: 5, max: 240, step: 5 });
  assert.match(c?.sid ?? "", /^[0-9a-f]{18}-\d+$/);
});

await ok("120 from the card snoozes 2 hours (and counts once for the bedtime check-in)", async () => {
  await fresh();
  M.dayIslandAction("dayEnd", `snooze|${KEY}|120|${lastCard()!.sid}`);
  await flush();
  assert.equal(st()?.cdAns?.snooze, new RealDate(NOW + 120 * MIN).toISOString());
  assert.equal(st()?.bedLog?.[KEY]?.n, 1);
});

await ok("an older Mac's snooze (no length) is 15, with no card id needed", async () => {
  await fresh();
  M.dayIslandAction("dayEnd", `snooze|${KEY}`);
  await flush();
  assert.equal(st()?.cdAns?.snooze, new RealDate(NOW + 15 * MIN).toISOString());
});

await ok("off the steps, out of range, or another card id: nothing is saved", async () => {
  await fresh();
  const sid = lastCard()!.sid!;
  for (const id of [`snooze|${KEY}|17|${sid}`, `snooze|${KEY}|245|${sid}`, `snooze|${KEY}|0|${sid}`, `snooze|${KEY}|60|${sid}x`, `snooze|${KEY}|60|0000-1`]) M.dayIslandAction("dayEnd", id);
  await flush();
  assert.equal(st()?.cdAns, undefined);
  assert.equal(F.puts, 0);
});

await ok("a save waiting in the queue while the same account locks and opens again saves nothing", async () => {
  await fresh();
  const sid = lastCard()!.sid!;
  const release = holdNext();
  M.dayIslandAction("dayRem", new RealDate(END - 3 * H).toISOString());   // an earlier save, held on its way: the queue waits
  await flush();
  M.dayIslandAction("dayEnd", `snooze|${KEY}|90|${sid}`);                // accepted now, saved after the held one
  open(null);                                                           // the same account locks ...
  open(A);                                                              // ... and opens again: a new session
  release();
  await flush(20);
  assert.equal(st()?.cdAns?.snooze, undefined, "no snooze from the old session");
  assert.equal(st()?.bedLog?.[KEY]?.n, undefined, "not counted either");
  assert.equal(st()?.cdAns?.rem, new RealDate(END - 3 * H).toISOString(), "the held reminder answer itself went through");
  assert.equal(M.dayView(V.vaultStore.get(), NOW, "mac").st.asking, true, "the card still asks");
});

await ok("after the lock, the old card id is refused at once (the new session's card has its own)", async () => {
  await fresh();
  const old = lastCard()!.sid!;
  open(null); open(A);
  await wait(300);
  const now = lastCard()!.sid!;
  assert.notEqual(now.split("-")[0], old.split("-")[0]);
  M.dayIslandAction("dayEnd", `snooze|${KEY}|30|${old}`);
  await flush();
  assert.equal(st()?.cdAns, undefined);
  M.dayIslandAction("dayEnd", `snooze|${KEY}|30|${now}`);
  await flush();
  assert.equal(st()?.cdAns?.snooze, new RealDate(NOW + 30 * MIN).toISOString());
});

await ok("another account's card is refused (B opens the vault before the save)", async () => {
  await fresh();
  const sid = lastCard()!.sid!;
  const release = holdNext();
  M.dayIslandAction("dayRem", new RealDate(END - 3 * H).toISOString());
  await flush();
  M.dayIslandAction("dayEnd", `snooze|${KEY}|60|${sid}`);
  open(B);
  release();
  await flush(20);
  assert.equal(st()?.cdAns?.snooze, undefined);
  M.dayIslandAction("dayEnd", `snooze|${KEY}|60|${sid}`);   // and straight from B's open vault: refused too
  await flush();
  assert.equal(st()?.cdAns?.snooze, undefined);
});

await ok("the day moving on before the save saves nothing (a stale past day)", async () => {
  await fresh();
  const sid = lastCard()!.sid!;
  const release = holdNext();
  M.dayIslandAction("dayRem", new RealDate(END - 3 * H).toISOString());
  await flush();
  M.dayIslandAction("dayEnd", `snooze|${KEY}|60|${sid}`);
  NOW = END + 13 * H;   // past the 12 hours a zero is asked about: that end of day is no longer asked
  release();
  await flush(20);
  assert.equal(st()?.cdAns?.snooze, undefined);
});

await ok("the same answer twice saves once; the next showing of the card is not answered by the first", async () => {
  await fresh();
  const first = lastCard()!.sid!;
  M.dayIslandAction("dayEnd", `snooze|${KEY}|20|${first}`);
  M.dayIslandAction("dayEnd", `snooze|${KEY}|20|${first}`);   // delivered twice
  await flush();
  assert.equal(st()?.cdAns?.snooze, new RealDate(NOW + 20 * MIN).toISOString());
  assert.equal(st()?.bedLog?.[KEY]?.n, 1);
  const puts = F.puts;
  // 20 minutes on, the card asks again: a new card id
  NOW += 20 * MIN;
  current = V.doc("settings-1");
  open(A);
  await wait(300);
  const second = lastCard()!.sid!;
  assert.equal(lastCard()!.key, KEY);
  assert.notEqual(second, first);
  M.dayIslandAction("dayEnd", `snooze|${KEY}|20|${first}`);   // the first card's answer, late
  await flush();
  assert.equal(F.puts, puts, "nothing saved for it");
  assert.equal(st()?.bedLog?.[KEY]?.n, 1);
  M.dayIslandAction("dayEnd", `snooze|${KEY}|45|${second}`);
  await flush();
  assert.equal(st()?.cdAns?.snooze, new RealDate(NOW + 45 * MIN).toISOString());
  assert.equal(st()?.bedLog?.[KEY]?.n, 2);
});

await ok("round 1: a refresh while an answer waits in the queue shows the same card, and a second pick on it is refused", async () => {
  await fresh();
  const sid = lastCard()!.sid!;
  const release = holdNext();
  M.dayIslandAction("dayRem", new RealDate(END - 3 * H).toISOString());   // the settings queue is busy
  await flush();
  M.dayIslandAction("dayEnd", `snooze|${KEY}|20|${sid}`);                // accepted, waiting its turn
  open(A); await wait(300);                                             // a refresh (same session, still asking)
  assert.equal(lastCard()!.sid, sid, "no replacement card is minted while the answer waits");
  M.dayIslandAction("dayEnd", `snooze|${KEY}|45|${sid}`);                // the same card again: refused
  release();
  await flush(20);
  assert.equal(st()?.cdAns?.snooze, new RealDate(NOW + 20 * MIN).toISOString());
  assert.equal(st()?.bedLog?.[KEY]?.n, 1);
});

await ok("round 1: a genuine replacement while the answer waits: the earlier save is refused and the later choice wins", async () => {
  await fresh();
  const first = lastCard()!.sid!;
  const release = holdNext();
  M.dayIslandAction("dayRem", new RealDate(END - 3 * H).toISOString());
  await flush();
  M.dayIslandAction("dayEnd", `snooze|${KEY}|20|${first}`);
  // the card goes down (the countdown switched off) and comes up again: a new showing with its own id
  current = settingsDoc({ countdown: { mode: "daily", at: "12:00", tz: "Asia/Dubai", on: false } }); open(A); await wait(300);
  assert.equal(lastCard(), null);
  current = settingsDoc(); open(A); await wait(300);
  const second = lastCard()!.sid!;
  assert.notEqual(second, first);
  M.dayIslandAction("dayEnd", `snooze|${KEY}|45|${second}`);
  release();
  await flush(20);
  assert.equal(st()?.cdAns?.snooze, new RealDate(NOW + 45 * MIN).toISOString(), "the replacement card's choice is the one saved");
  assert.equal(st()?.bedLog?.[KEY]?.n, 1, "counted once");
});

await ok("round 1: a save that fails lets the same session's card ask again with a new id", async () => {
  await fresh();
  const first = lastCard()!.sid!;
  F.failPuts = true; F.failKind = "settings";   // the fixture refuses the write
  M.dayIslandAction("dayEnd", `snooze|${KEY}|20|${first}`);
  await flush();
  F.failPuts = false; F.failKind = null;
  await wait(50);
  assert.equal(st()?.cdAns?.snooze, undefined);
  const again = lastCard()!.sid!;
  assert.notEqual(again, first, "the card still asks, as a new showing");
  M.dayIslandAction("dayEnd", `snooze|${KEY}|20|${first}`);   // the failed card's id stays used
  await flush();
  assert.equal(st()?.cdAns?.snooze, undefined);
  M.dayIslandAction("dayEnd", `snooze|${KEY}|30|${again}`);
  await flush();
  assert.equal(st()?.cdAns?.snooze, new RealDate(NOW + 30 * MIN).toISOString());
});

await ok("Yes and the reminder's Acknowledged are untouched by the card id (the old answers)", async () => {
  await fresh();
  M.dayIslandAction("dayRem", new RealDate(END - 6 * H).toISOString());
  await flush();
  assert.equal(st()?.cdAns?.rem, new RealDate(END - 6 * H).toISOString());
});

console.log(`endday snooze 1.91: ${n} passed`);
process.exit(0);
