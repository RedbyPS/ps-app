// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/assist-gone.test.ts
// The Settings assistant (the chat bot) is gone (the developer, 23 Dec 2026), and what is not the bot is still here: connecting Claude or Codex,
// a time for the next call, the saved switches it left behind. Fictional data only.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { SETTINGS, GROUPS, searchSettings, rowsOf, settingById, type Ctx } from "../src/core/settingsindex.ts";
import { AI_WORDS, offerAllowed } from "../src/core/assist.ts";
import { INTROS } from "../src/core/featureintro.ts";
import { TOUR_FOLDS, TOUR_STEPS } from "../src/core/tour.ts";
import { FEEDS } from "../src/core/lowpower.ts";

let n = 0;
const ok = (name: string, f: () => void) => { f(); n++; console.log("ok " + name); };
const root = new URL("..", import.meta.url).pathname;
const src = (p: string) => readFileSync(root + p, "utf8");
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = `${d}/${f}`; return statSync(p).isDirectory() ? walk(p) : [p]; });
const code = walk(root + "src").filter((f) => /\.(ts|tsx|css)$/.test(f)).map((f) => [f, readFileSync(f, "utf8")] as const);

const mac: Ctx = { red: true, where: "mac", sr: true, pf: true, ck: true, te: true, mail: true, mailCan: true };
const web: Ctx = { red: true, where: "web", pf: true, ck: true, te: true };
const phone: Ctx = { red: true, where: "phone", shell: "gos" };

ok("no Settings section, no rows and no search hit for the bot", () => {
  assert.ok(!GROUPS.some((g) => (g.id as string) === "assistant"));
  for (const id of ["assist-on", "assist-pop", "assist-requests"]) assert.equal(settingById(id), undefined, id);
  for (const c of [mac, web, phone]) for (const q of ["settings assistant", "assistant bot", "feature requests"]) {
    assert.ok(!searchSettings(q, c).some((h) => /assistant|feature request/i.test(h.e.name + h.e.line)), `${c.where}: ${q}`);
  }
  assert.ok(!SETTINGS.some((e) => /\bassistant\b/i.test(e.name + e.line)));
});
ok("its files, its intro, its tour step and its Low power line are gone", () => {
  for (const f of ["src/views/Assistant.tsx", "src/core/assistwalk.ts", "src/core/featreq.ts", "src/squad/featreqhub.ts"]) assert.ok(!existsSync(root + f), f);
  assert.ok(!INTROS.some((i) => i.id === "settings-assistant-165") && !TOUR_FOLDS.includes("settings-assistant-165"));
  assert.ok(!TOUR_STEPS.some((s) => s.ids.includes("settings-assistant")));
  assert.ok(!FEEDS.some((f) => (f.id as string) === "assistant"));
  assert.ok(!JSON.parse(src("core-root/features.json")).features.some((f: { id: string }) => f.id === "settings-assistant"));
});
ok("no page asks the Mac's bot anything, or opens its island card", () => {
  for (const [f, t] of code) assert.ok(!/type: "assist:(ask|island|key:set|linkClose)"/.test(t), f);
});
ok("connecting Claude or Codex is still in Settings, on the Mac only, and search finds it", () => {
  assert.ok([...rowsOf("api", mac).main, ...rowsOf("api", mac).more].some((e) => e.id === "assist-ai"));
  for (const q of ["connect claude", "codex", "openai", "anthropic"]) assert.ok(searchSettings(q, mac).some((h) => h.e.id === "assist-ai"), q);
  assert.ok(!searchSettings("connect claude", web).some((h) => h.e.id === "assist-ai"));
  assert.match(src("src/views/SettingsGroups.tsx"), /"assist-ai": AssistAiRow/);
});
ok("the other AI features kept their wiring: a time for the next call, the Tab list's offer, automated emails, next task suggestions", () => {
  assert.match(src("src/views/MeetingFollowups.tsx"), /askMeetingTime\(/);
  assert.match(src("src/assist.ts"), /type: "assist:meeting", id, slots/);
  assert.match(src("src/views/TaskMap.tsx"), /<AssistLinkOffer active=/);
  for (const id of ["mail-human", "mail-human-cloud", "te-intel", "task-api", "claude-widget"]) assert.ok(settingById(id), id);
});
ok("the bridge ignores what an older Mac's bot still sends", () => {
  const s = src("src/assist.ts");
  const cases = [...s.matchAll(/case "(assist:[a-zA-Z:]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(cases, ["assist:meetingResult", "assist:offer", "assist:status"]);
});
ok("someone who had the assistant off still never sees the Connect offer", () => {
  assert.equal(offerAllowed(undefined), true);
  assert.equal(offerAllowed({}), true);
  assert.equal(offerAllowed({ on: true, pop: false }), true);
  assert.equal(offerAllowed({ on: false }), false);
});
ok("new words: Master, and no long dashes", () => {
  const all = [AI_WORDS.usedFor, AI_WORDS.sendsTo.claude, AI_WORDS.sendsTo.chatgpt, settingById("assist-ai")!.name, settingById("assist-ai")!.line].join(" ");
  assert.ok(!/[\u2013\u2014]|Vogel|\bPS\b/.test(all));
});
console.log(`${n} passed`);
