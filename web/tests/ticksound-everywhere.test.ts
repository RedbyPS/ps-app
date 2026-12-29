// Run: node --experimental-strip-types tests/ticksound-everywhere.test.ts
// Master 1.87 one tick sound everywhere (core/ticksound.ts tickSoundDecide, ui/ticksfx.ts playTaskTick): the Tab list's choice and
// volume govern every hand tick; Off, muted, synced or late ticks, unticks and Undo, a protected app in front and the same tick
// twice stay silent. The source checks keep every tick path routed through the one function and the data layer silent.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  TICK_ONCE_MS, TICK_LIVE_MS, TICK_SOUNDS, cleanTickSoundLooks, nativeTickName, tickIsland, tickLive, tickPlayed, tickSoundDecide, tickSoundOf,
  tickVolume, undoTickKey, type TickAsk, type TickWhy,
} from "../src/core/ticksound.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const T = 1_795_000_000_000;
const ask = (o: Partial<TickAsk> = {}): TickAsk => ({ key: "t1", sound: "classic", volume: 0.4, now: T, played: new Map(), ...o });
/** One device's ticks in a row, as playTaskTick keeps them. */
function run(steps: { key: string | null; at: number; undo?: boolean; remote?: boolean; protectedFront?: boolean; sound?: TickAsk["sound"] }[]): TickWhy[] {
  const played = new Map<string, number>();
  return steps.map((s) => {
    const why = tickSoundDecide(ask({ key: s.key, now: s.at, undo: s.undo, remote: s.remote, protectedFront: s.protectedFront, sound: s.sound ?? "classic", played }));
    tickPlayed(played, s.key, why, s.at);
    return why;
  });
}

// ---------- the decision ----------
ok("setting on: a hand tick plays, with every one of the six sounds", () => {
  for (const s of TICK_SOUNDS) assert.equal(tickSoundDecide(ask({ sound: s.id })), "play", s.id);
});
ok("setting Off: silent", () => assert.equal(tickSoundDecide(ask({ sound: "off" })), "off"));
ok("muted list or volume 0: silent", () => {
  assert.equal(tickSoundDecide(ask({ volume: 0 })), "muted");
  assert.equal(tickSoundDecide(ask({ volume: tickVolume({ tmMuted: true, tmSound: 80 }) })), "muted");
  assert.equal(tickSoundDecide(ask({ volume: tickVolume({ tmSound: 0 }) })), "muted");
  assert.equal(tickSoundDecide(ask({ volume: Number.NaN })), "muted");
});
ok("a tick that came by sync, from another device or late: silent", () => {
  assert.equal(tickSoundDecide(ask({ remote: true })), "remote");
  assert.equal(tickSoundDecide(ask({ remote: true, sound: "bell", volume: 1 })), "remote");
});
ok("untick and Undo: nothing new plays", () => assert.equal(tickSoundDecide(ask({ undo: true })), "undo"));
ok("1Password or Signal in front: silent", () => assert.equal(tickSoundDecide(ask({ protectedFront: true })), "protected"));
ok("the same tick twice (two paths for one tick): plays once", () => {
  assert.deepEqual(run([{ key: "t1", at: T }, { key: "t1", at: T + 40 }, { key: "t1", at: T + TICK_ONCE_MS - 1 }]), ["play", "again", "again"]);
});
ok("different tasks ticked quickly each play", () => {
  assert.deepEqual(run([{ key: "a", at: T }, { key: "b", at: T + 30 }, { key: "c", at: T + 60 }]), ["play", "play", "play"]);
});
ok("tick, untick, tick again: the second tick is a new one and plays", () => {
  assert.deepEqual(run([{ key: "t1", at: T }, { key: "t1", at: T + 200, undo: true }, { key: "t1", at: T + 400 }]), ["play", "undo", "play"]);
});
ok("a silent tick does not use up the next one", () => {
  assert.deepEqual(run([{ key: "t1", at: T, remote: true }, { key: "t1", at: T + 10 }]), ["remote", "play"]);
  assert.deepEqual(run([{ key: "t1", at: T, protectedFront: true }, { key: "t1", at: T + 10 }]), ["protected", "play"]);
});
ok("after the once window the same task plays again", () => {
  assert.deepEqual(run([{ key: "t1", at: T }, { key: "t1", at: T + TICK_ONCE_MS }]), ["play", "play"]);
});
ok("no key (a stage, Complete all without ids): plays, no once check", () => {
  assert.deepEqual(run([{ key: null, at: T }, { key: null, at: T + 5 }]), ["play", "play"]);
});
ok("a clock going backwards never blocks a tick", () => {
  assert.deepEqual(run([{ key: "t1", at: T }, { key: "t1", at: T - 5000 }]), ["play", "play"]);
});
ok("the kept list stays small", () => {
  const played = new Map<string, number>();
  for (let i = 0; i < 500; i++) tickPlayed(played, `k${i}`, "play", T + i);
  assert.ok(played.size <= 200, String(played.size));
  assert.ok(played.has("k499"));
});

// ---------- the setting, the volume, the Mac's copy ----------
ok("fresh install: Classic at the Tab list's default volume (40)", () => {
  assert.equal(tickSoundOf(undefined), "classic");
  assert.equal(tickSoundOf({}), "classic");
  assert.equal(tickVolume({}), 0.4);
  assert.deepEqual(tickIsland({}), { name: "done", vol: 0.4 });
});
ok("upgrade from 1.86: the saved choice is read as it was (no new field, nothing renamed)", () => {
  for (const id of ["classic", "pop", "sparkle", "marimba", "rise", "bell", "off"] as const) {
    assert.equal(tickSoundOf({ tmTickSound: id }), id);
    assert.deepEqual(cleanTickSoundLooks({ tmTickSound: id }), { tmTickSound: id });
  }
  assert.equal(tickSoundOf({ tmTickSound: "laser" as never }), "classic");
  assert.deepEqual(cleanTickSoundLooks({ tmTickSound: "laser" }), {});
  assert.match(src("core/model.ts"), /tmTickSound\?: "classic" \| "pop" \| "sparkle" \| "marimba" \| "rise" \| "bell" \| "off";/);
});
ok("the Mac's island gets the name and volume, or nothing when Off or muted", () => {
  assert.deepEqual(tickIsland({ tmTickSound: "pop", tmSound: 65 }), { name: "done-pop", vol: 0.65 });
  assert.equal(tickIsland({ tmTickSound: "off" }), null);
  assert.equal(tickIsland({ tmMuted: true }), null);
  assert.equal(tickIsland({ tmSound: 0 }), null);
  assert.deepEqual(tickIsland({ tmSound: 250 }), { name: "done", vol: 1 });
  for (const s of TICK_SOUNDS) assert.equal(tickIsland({ tmTickSound: s.id })!.name, nativeTickName(s.id));
});
ok("a card or notification answer is live only just after the press", () => {
  assert.equal(tickLive(T, T), true);
  assert.equal(tickLive(T - TICK_LIVE_MS, T), true);
  assert.equal(tickLive(T - TICK_LIVE_MS - 1, T), false);
  assert.equal(tickLive(T + 60_000, T), false);
  assert.equal(tickLive(undefined, T), false);
  assert.equal(tickLive("x", T), false);
});

// ---------- every tick path goes through the one function ----------
const calls = (p: string) => (src(p).match(/playTaskTick\(/g) || []).length;
ok("every hand tick in the web code calls playTaskTick", () => {
  const paths: [string, number][] = [
    ["views/TaskMap.tsx", 3],        // the tick button, right click Mark done, Scheduled (tickTask, tick and untick) and the Overdue card
    ["views/Completed.tsx", 1],      // Complete all
    ["views/MiniTasks.tsx", 4],      // mini tasks: the row and its menu, tick and untick
    ["views/DimensionX.tsx", 2],     // Dimension X: the AI Inbox and Priorities cards
    ["views/DimxLists.tsx", 2],      // Dimension X Lists: tick and untick
    ["views/Today.tsx", 2],          // the website's Today page
    ["views/Todo.tsx", 1],           // the iOS web app's list and the Master main window list
    ["gos/PhoneIsland.tsx", 2],      // the phone's island: tick and Undo
    ["clients/rowfx.ts", 2],         // the CRM's tasks: tick and untick
    ["mailcards.ts", 1],             // Mark done on a message from an AI (Mac card, phone notification)
    ["remwatch.ts", 1],              // Done on a reminder that ticks its task
  ];
  for (const [p, k] of paths) assert.ok(calls(p) >= k, `${p}: ${calls(p)} < ${k}`);
});
ok("no task tick plays the old sfx.done() any more", () => {
  assert.doesNotMatch(src("views/TaskMap.tsx"), /if \(want\) \{ sfx\.done\(\)/);
  assert.doesNotMatch(src("views/DimensionX.tsx"), /sfx\.done\(\)/);
  assert.doesNotMatch(src("views/DimxLists.tsx"), /sfx\.done\(\)/);
  assert.doesNotMatch(src("views/MiniTasks.tsx"), /sfx\.done\(\)/);
  assert.doesNotMatch(src("clients/rowfx.ts"), /sfx\.done\(\)/);
});
ok("Dimension X Lists: an untick never plays the tick (1.86 played it both ways)", () => {
  assert.match(src("views/DimxLists.tsx"), /if \(done\) \{ playTaskTick\(c\.id, \{ undo: true \}\); sfx\.click\(\); \} else playTaskTick\(c\.id\);/);
});
ok("the data layer and the paths that arrive from elsewhere never play", () => {
  for (const p of ["core/actions.ts", "core/vault.ts", "master.ts", "taskapi.ts", "core/importer.ts", "core/clientsact.ts"]) {
    assert.doesNotMatch(src(p), /playTaskTick|sfx\.done\(|tickOut\(/, p);
  }
});
ok("the Mac's island and Welcome back are silent in the page (the Mac plays them, so never twice)", () => {
  const isl = src("island.ts");
  assert.doesNotMatch(isl, /playTaskTick\(|sfx\.|tickOut\(/);
  assert.match(isl, /const tick = tickIsland\(st\);/);
  assert.match(isl, /bar: barState\(st\), tick \}, force\);/);
});
ok("one function reads the setting from the vault each time and hands Master the task's id", () => {
  const t = src("ui/ticksfx.ts");
  assert.match(t, /settingsData\(vaultStore\.get\(\)\)/);
  assert.match(t, /tickSoundDecide\(/);
  assert.match(src("ui/sfx.ts"), /type: "sfx", name, vol, tick: key \?\? ""/);
});
// ---------- Master 1.88 (review finding 12): Undo by keyboard, the Undo button, a toast or a batch ----------
ok("tick, Undo, tick again within the second: the last tick plays, for every kind of Undo", () => {
  const cases: [string, boolean, string][] = [["t1", true, "t1"], ["mini:t1/s2", false, "t1/s2"], ["all:t1:3", false, "all:3:t1"]];
  for (const [undoId, tick, key] of cases) {
    const played = new Map<string, number>();
    const step = (why: TickWhy, at: number, k: string | null) => { tickPlayed(played, k, why, at); return why; };
    assert.equal(step(tickSoundDecide(ask({ key, now: T, played })), T, key), "play");
    // the Undo goes through: what the page now does for it (ui/ticksfx.ts undoneTick)
    const k = undoTickKey(undoId, tick);
    assert.equal(k, key, undoId);
    step(tickSoundDecide(ask({ key: k, now: T + 300, undo: true, played })), T + 300, k);
    assert.equal(tickSoundDecide(ask({ key, now: T + 700, played })), "play", `${undoId}: the real tick after a quick Undo is heard`);
  }
});
ok("only ticks are forgotten: a date moved, a delete, an edit or an End day Undo names no tick", () => {
  for (const id of ["due:t1", "del:t1", "est:t1", "mini-rm:t1/s2", "res:t1:2", "clr:t1:2", "add:x", "list:p", "3f2b0c9e-1111-4222-8333-944455556666"]) assert.equal(undoTickKey(id), null, id);
  assert.equal(undoTickKey(""), null);
});
ok("wired in: every Undo that takes back a tick forgets its sound key, here and on the Mac", () => {
  assert.match(src("ui/ticksfx.ts"), /export function undoneTick\(undoId: string, tick = false\) \{\n  const k = undoTickKey\(undoId, tick\);\n  if \(k\) playTaskTick\(k, \{ undo: true \}\);/);
  assert.match(src("views/TaskMap.tsx"), /if \(!last\.reset\) undoneTick\(last\.aware \? last\.aware\.todoId : last\.id, !last\.run\);/);
  assert.match(src("views/Today.tsx"), /label: "Undo", run: \(\) => \{ undoneTick\(id, true\); void toggleTodo\(id\); \}/);
  assert.match(src("views/Today.tsx"), /label: "Undo", run: \(\) => \{ undoneTick\(id\); run\(\); \}/);
});
ok("no dashes in the new words", () => {
  for (const p of ["ui/ticksfx.ts", "core/ticksound.ts"]) assert.doesNotMatch(src(p), /[–—]/, p);
});

console.log(`\n${n} passed`);
