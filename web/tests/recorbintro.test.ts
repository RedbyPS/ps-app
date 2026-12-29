// Run: node --experimental-strip-types tests/recorbintro.test.ts
// Master 1.90 the recording orb intro (core/recorbintro.ts, one entry in core/featureintro.ts INTROS, views/RecOrbGuide.tsx). Pure values and
// a look at the guide's own source: it never talks to the Mac, so it cannot record, ask for access or change a setting.
import { readFileSync } from "node:fs";
import { DEMO_LOOP_MS, REC_ORB_INTRO, demoFrame, recOrbAudience, recOrbIntroCopy, recOrbMayShow } from "../src/core/recorbintro.ts";
import { INTROS } from "../src/core/featureintro.ts";
import type { ScreenRecState } from "../src/core/screenrec.ts";

let fails = 0, n = 0;
const ok = (name: string, c: boolean) => { n++; if (!c) { fails++; console.log(`FAIL ${name}`); } };
const st = (featureOn: boolean, enabled = false) => ({ featureOn, enabled } as unknown as ScreenRecState);

// ---- one entry, the normal pattern ----
const mine = INTROS.filter((d) => d.id === REC_ORB_INTRO.id);
ok("exactly one intro entry", mine.length === 1);
const d = mine[0];
ok("ids stay unique", new Set(INTROS.map((x) => x.id)).size === INTROS.length);
ok("updaters only", d.updatersOnly === true);
ok("a question with Show me and Later", d.show === "Show me" && d.later === "Later" && !!d.ask && !d.ack && !d.choice && !d.tour);
ok("the record mark and its own guide", d.mark === "record" && d.guide === "rec-orb");
ok("where it lives in Settings, as a plain pointer", d.settings === "Settings, Screen recording");
ok("no demo link (no network)", d.demo === undefined);
ok("last in the list (newest at the end)", INTROS[INTROS.length - 1].id === REC_ORB_INTRO.id);

// ---- who it is for ----
ok("not on the website or the phone", recOrbAudience({ mac: false, st: st(true), privateMode: false, updater: "open" }) === "unknown");
ok("waits until the Mac answered", recOrbAudience({ mac: true, st: null, privateMode: false, updater: "open" }) === "unknown");
ok("not where the recorder is not in the build", recOrbAudience({ mac: true, st: st(false), privateMode: false, updater: "open" }) === "unknown");
ok("never in private mode (it waits)", recOrbAudience({ mac: true, st: st(true), privateMode: true, updater: "open" }) === "unknown");
ok("an updater on a Mac with the recorder: open", recOrbAudience({ mac: true, st: st(true), privateMode: false, updater: "open" }) === "open");
ok("recording switched off is still told (the intro asks for nothing)", recOrbAudience({ mac: true, st: st(true, false), privateMode: false, updater: "open" }) === "open");
ok("a first install: never", recOrbAudience({ mac: true, st: st(true), privateMode: false, updater: "unknown" }) === "unknown");
ok("closed on another device: done", recOrbAudience({ mac: true, st: st(true), privateMode: false, updater: "done" }) === "done");
ok("may show only out of private mode", recOrbMayShow({ privateMode: false }) && !recOrbMayShow({ privateMode: true }));

// ---- the demo, on a fixture clock ----
const at = (s: number, calm = false) => demoFrame(s * 1000, calm);
ok("starts on the meeting row with its buttons", at(0).scene === "meeting");
ok("a tap lands on Record Audio", at(2.5).tap === "record");
ok("count in 3, 2, 1", at(3.1).digit === 3 && at(4.1).digit === 2 && at(5.1).digit === 1 && at(4.1).scene === "count");
ok("then recording from 0:00", at(6.2).scene === "recording" && at(6.2).time === "0:00" && at(7.9).time === "0:01");
ok("a tap on the orb opens the panel", at(7.8).tap === "orb" && !at(7.9).panelOpen && at(8.1).panelOpen);
ok("Pause: the time stands still", at(10.1).scene === "paused" && at(10.1).time === at(12.4).time);
ok("Resume carries on from there", at(12.6).scene === "recording" && at(12.6).time === at(12.4).time);
ok("Esc folds the panel", at(14.4).panelOpen && !at(14.6).panelOpen);
ok("loops", JSON.stringify(demoFrame(DEMO_LOOP_MS + 4100, false)) === JSON.stringify(at(4.1)));
ok("the same moment is always the same frame", JSON.stringify(at(9)) === JSON.stringify(at(9)));
ok("reduced motion: no count in", [3.1, 4.1, 5.1].every((s) => at(s, true).scene !== "count"));
ok("reduced motion: no tap rings", Array.from({ length: 64 }, (_, i) => at(i / 4, true).tap).every((t) => t === null));

// ---- words ----
const words = recOrbIntroCopy();
ok("no dashes", words.every((w) => !/[\u2013\u2014]/.test(w)));
ok("no webcam", words.every((w) => !/webcam/i.test(w)));
ok("the capture side's button labels", words.includes("Record Audio") && words.includes("Record Video"));
ok("step 3 as approved", REC_ORB_INTRO.steps[2] === "When a meeting is coming up or on, open the island and pick Record Audio or Record Video under its name, next to Join.");
ok("says nothing is recorded in the demo", REC_ORB_INTRO.demoLabel === "Demo only. Nothing is recorded.");

// ---- the guide never talks to the Mac ----
const guide = readFileSync(new URL("../src/views/RecOrbGuide.tsx", import.meta.url), "utf8");
const core = readFileSync(new URL("../src/core/recorbintro.ts", import.meta.url), "utf8");
for (const [name, src] of [["guide", guide], ["core", core]] as const) {
  ok(`${name}: no masterPost`, !/masterPost/.test(src));
  ok(`${name}: no screen recording calls`, !/askScreenRec|sendScreenRec|screenrec:|from "\.\.\/screenrec"|from "\.\/screenrec"/.test(src.replace(/import type[^\n]*\n/g, "")));
  ok(`${name}: no saveSettings`, !/saveSettings/.test(src));
  ok(`${name}: no network`, !/fetch\(|XMLHttpRequest|https?:\/\//.test(src));
  ok(`${name}: no sound`, !/sfx|Audio\(|\.play\(/.test(src));
}
const host = readFileSync(new URL("../src/views/FeatureIntro.tsx", import.meta.url), "utf8");
const probe = host.slice(host.indexOf("[REC_ORB_INTRO.id]: async"), host.indexOf("whatsapp: async"));
ok("the probe only reads (askScreenRec is the Mac's saved state, the existing get)", probe.includes("askScreenRec()") && !/masterPost|saveSettings|start/.test(probe));

console.log(`${n - fails} of ${n} passed`);
if (fails) process.exit(1);
