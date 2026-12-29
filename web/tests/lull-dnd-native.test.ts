// Run: node --experimental-strip-types tests/lull-dnd-native.test.ts
// Master 1.88 Lullaby, Gate 2 round 3 (Astra 3, worker r3dnd): the Do Not Disturb message the page hands the Mac and the
// phone ({type:"dnd", state:{on, until, mute}}, src/dnd.ts) carries only the person's own Do Not Disturb choices. The
// Lullaby deadlines never go into it: each shell keeps them in its own gates (ps-gos Lullaby.kt and MeetingReminders,
// ps-mac DND.swift lullQuiet and lullMeetQuiet). Both shells keep this message (phone prefs, Mac defaults) and ask it again
// at delivery, so a Lullaby quiet written into it stays after the wake time while the page is closed or the vault locked.
// The pair the phone keeps (the plan and this message) is checked natively, with no page, in ps-gos MeetingDndTest.
// FICTIONAL data only. Nothing here touches a network, a vault or a device, and nothing makes a sound.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const D = await import("../src/core/dnd.ts");
const R = await import("../src/core/meetingreminder.ts");
const H2 = await import("../src/core/lullhush.ts");

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const MIN = 60_000, H = 3_600_000;
const wake = Date.parse("2026-12-12T06:30:00Z");
const now = wake - 3 * H;   // asleep
const after = { id: "mr:00000000000000a1", start: wake + 30 * MIN, end: wake + 60 * MIN, title: "Planning", link: null };

// The page's hush while a Night light sleep is open: meeting reminders quiet until the wake time, other alerts 4 h later.
const asleep = () => H2.setLullHush((t: number) => ({ alerts: t < wake + 4 * H ? wake + 4 * H : 0, meetings: t < wake ? wake : 0 }));
// Ordinary Do Not Disturb that stays on until turned off, with meetings, phone notifications and sounds let through.
const dnd = { on: true, until: null, since: new Date(now - H).toISOString(), pass: ["meetings", "phone", "sounds"] } as never;

/** The exact pair the phone keeps for this case (ps-gos MeetingDndTest uses the same text). */
const PHONE_DND = '{"on":true,"until":0,"mute":{"chats":true,"mail":true,"leads":true,"meetings":false,"gsquad":true,"island":true,"sounds":false,"vault":true,"system":true,"followup":true,"phone":false}}';

await ok("Astra 3: during a sleep the phone's Do Not Disturb message keeps meetings as the person set them", () => {
  asleep();
  try {
    const st = D.dndNative(dnd, now, "phone");
    assert.equal(st.on, true);
    assert.equal(st.until, 0, "the person's Do Not Disturb has no end");
    assert.equal(st.mute.meetings, false, "meetings are allowed: the sleep must not be written into the kept message");
    assert.equal(st.mute.sounds, false);
    assert.equal(st.mute.phone, false);
    assert.equal(st.mute.mail, true, "a kind the person did not let through stays muted");
    // Every kind is in the message, as the native side reads them.
    assert.deepEqual(Object.keys(st.mute).sort(), D.DND_KINDS.map((x) => x.k).sort());
  } finally { H2.setLullHush(null); }
});

await ok("the same message during the sleep, at the wake time and after it: the sleep never changes it", () => {
  asleep();
  try {
    const during = JSON.stringify(D.dndNative(dnd, now, "phone"));
    assert.equal(during, JSON.stringify(D.dndNative(dnd, wake, "phone")));
    assert.equal(during, JSON.stringify(D.dndNative(dnd, wake + 5 * H, "phone")));
    assert.equal(JSON.stringify(D.dndNative(dnd, now, "mac")), JSON.stringify(D.dndNative(dnd, wake + 5 * H, "mac")), "the Mac's kept message too");
  } finally { H2.setLullHush(null); }
});

await ok("the Mac's message carries no sleep either (ps-mac DND.swift keeps its own lullQuiet and lullMeetQuiet)", () => {
  asleep();
  try {
    const st = D.dndNative(dnd, now, "mac");
    assert.equal(st.mute.meetings, false);
    assert.equal(st.mute.sounds, false);
    assert.equal(st.mute.mail, true);
  } finally { H2.setLullHush(null); }
  const sw = src("../mac/Sources/DND.swift");
  assert.match(sw, /\(kind == "sounds" && \(sleepQuiet \|\| lullQuiet\)\) \|\| \(kind == "meetings" && lullMeetQuiet\)/, "the Mac's own Lullaby gates");
});

await ok("no Do Not Disturb during a sleep: the message says off, as before", () => {
  asleep();
  try {
    const st = D.dndNative(undefined, now, "phone");
    assert.equal(st.on, false);
    for (const x of D.DND_KINDS) assert.equal(st.mute[x.k], false, x.k);
  } finally { H2.setLullHush(null); }
});

await ok("the page's own gates still follow the sleep (dndMutes), with the meetings deadline at the wake time", () => {
  asleep();
  try {
    assert.equal(D.dndMutes(dnd, "meetings", now, "phone", "meetings"), true, "page cards quiet while asleep");
    assert.equal(D.dndMutes(dnd, "meetings", wake, "phone", "meetings"), false, "back at the wake time");
    assert.equal(D.dndMutes(dnd, "sounds", wake + H, "phone"), true, "other alerts: 4 h after a Night light wake time");
    assert.equal(D.dndMutes(dnd, "sounds", wake + 5 * H, "phone"), false);
    assert.equal(D.dndMutes(undefined, "mail", now, "mac"), true, "no Do Not Disturb: still quiet while asleep");
  } finally { H2.setLullHush(null); }
});

await ok("the native pair for the phone: the plan keeps the meeting after the wake time, the message lets meetings through", () => {
  asleep();
  try {
    const plan = R.phoneSleepPlan("acct", [after], { dnd } as never, now, true, wake);
    assert.deepEqual(plan.events.map((e) => e.id), [after.id]);
    assert.equal(plan.quietUntil, wake);
    assert.equal(plan.alertMuted, false);
    assert.equal(plan.soundMuted, false);
    assert.equal(plan.dndUntil, 0);
    assert.equal(JSON.stringify(D.dndNative(dnd, now, "phone")), PHONE_DND, "the text ps-gos MeetingDndTest keeps");
  } finally { H2.setLullHush(null); }
});

await ok("dnd.ts sends dndNative unchanged to both shells", () => {
  const f = src("src/dnd.ts");
  assert.match(f, /const state = device === "mac" \? \{ \.\.\.dndNative\(d, now, device\), moon: dndMoonNative\(settingsData\(s\)\.dndIsland\) \} : dndNative\(d, now, device\);/);
  const core = src("src/core/dnd.ts");
  const body = core.slice(core.indexOf("export function dndNative("), core.indexOf("\n}\n", core.indexOf("export function dndNative(")));
  assert.doesNotMatch(body, /dndMutes\(|lullHush/, "the native message never asks the Lullaby hush");
});

console.log(`\n${n} passed`);
