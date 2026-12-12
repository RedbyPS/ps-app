// Run: node --experimental-strip-types tests/assistlink.test.ts
// Connect Claude or Codex from the Tab list (PS 1.87, core/assistlink.ts): the task's words, the one message Connect sends
// (never a key), the list's way out, and where the task is shown. Fictional values only.
import { readFileSync } from "node:fs";
import { LEAVE_MS, LEAVE_SOFT_MS, LINK_WORDS, leaveClass, leaveMs, linkMessage } from "../src/core/assistlink.ts";

let fails = 0, n = 0;
const ok = (name: string, c: boolean) => { n++; if (!c) { fails++; console.log(`FAIL ${name}`); } };
const KEY = "sk-ant-api03-FICTIONALwebtest0123456789abcdWXYZ";

// ---- the words
ok("the task title reads simply", LINK_WORDS.title === "Enter Claude or Codex API key");
ok("the three buttons keep their 1.86 words", LINK_WORDS.connect === "Connect" && LINK_WORDS.later === "Ask me later" && LINK_WORDS.never === "No thanks");
ok("no em or en dashes", Object.values(LINK_WORDS).every((w) => !/[\u2013\u2014]/.test(w)));

// ---- the message: never a key
const L = (o: Omit<Parameters<typeof linkMessage>[0], "on">) => linkMessage({ ...o, on: true })!;
const m = L({ vol: 0.4, away: true });
ok("Connect from the list: away, volume, nothing else", JSON.stringify(m) === JSON.stringify({ type: "assist:link", on: true, vol: 0.4, away: true }));
ok("a Link button in Settings: the provider, no away", JSON.stringify(L({ pick: "chatgpt", vol: 1 })) === JSON.stringify({ type: "assist:link", on: true, vol: 1, pick: "chatgpt" }));
ok("apple or anything else is never a pick", L({ pick: "apple", vol: 1 }).pick === undefined && L({ pick: KEY, vol: 1 }).pick === undefined);
ok("the volume is kept between 0 and 1", L({ vol: 7 }).vol === 1 && L({ vol: -2 }).vol === 0 && L({ vol: Number.NaN }).vol === 0);
ok("reduce motion is passed on only when on", L({ vol: 0, reduce: true }).reduce === true && !("reduce" in L({ vol: 0, reduce: false })));
ok("the message has only known fields", [L({ pick: "claude", vol: 0.5, away: true, reduce: true })].every((x) => Object.keys(x).every((k) => ["type", "on", "vol", "pick", "away", "reduce"].includes(k))));
ok("no key can ride along, whatever is passed", !JSON.stringify(L({ pick: KEY, vol: 0.5, away: true, ...({ key: KEY, secret: KEY } as object) })).includes("FICTIONAL"));
// PS 1.88 (review finding 7): the assistant's Off switch governs every way in
ok("assistant Off: no link message at all, from the list or Settings", linkMessage({ pick: "claude", vol: 1, on: false }) === null && linkMessage({ vol: 1, away: true, on: false }) === null);
{
  const assist = readFileSync(new URL("../src/assist.ts", import.meta.url), "utf8");
  const set = readFileSync(new URL("../src/views/AssistSettings.tsx", import.meta.url), "utf8");
  ok("the page asks the switch for every link and sends nothing when Off", /linkMessage\(\{[^}]*on: assistOn\(\) \}\);\s*if \(m\) psPost\(m\);/.test(assist));
  ok("Settings' Link at the Island is off while the assistant is Off; removing a key is not", /className="as-go" disabled=\{!on\} onClick=\{\(\) => \{ if \(!on\) return;/.test(set) && /onClick=\{\(\) => removeKey\(pick\)\}/.test(set));
  ok("switching Off puts a Connect card still up back into the island", /if \(!on\) closeLink\(\);/.test(set) && /psPost\(LINK_CLOSE\)/.test(assist));
}

// ---- the way out
ok("the list goes in 240 ms, 120 ms under Reduce Motion", leaveMs(false) === LEAVE_MS && LEAVE_MS === 240 && leaveMs(true) === LEAVE_SOFT_MS && LEAVE_SOFT_MS === 120);
ok("a class for each", leaveClass(false) === "as-leaving" && leaveClass(true) === "as-leaving-soft");
const swiftCore = (() => { try { return readFileSync(new URL("../../ps187-connect-mac/Sources/AssistLinkCore.swift", import.meta.url), "utf8"); } catch { return ""; } })();
if (swiftCore) {
  ok("the Mac waits exactly as long (AssistLinkRules.listOut)", swiftCore.includes("reduce ? 0.12 : 0.24"));
  ok("the Mac's card has the same title", swiftCore.includes(`static let title = "${LINK_WORDS.title}"`));
}
const css = readFileSync(new URL("../src/views/assist.css", import.meta.url), "utf8");
ok("the list's lift lasts LEAVE_MS", css.includes("as-list-out .24s") && css.includes("as-offer-up .24s"));
ok("Reduce Motion: the lift is off", /prefers-reduced-motion: reduce\)\s*\{\s*html\.as-leaving \.tm-overlay \.tm-inner/.test(css));

// ---- where it shows: the Mac only, and the key never enters the page
const settings = readFileSync(new URL("../src/views/AssistSettings.tsx", import.meta.url), "utf8");
const taskMap = readFileSync(new URL("../src/views/TaskMap.tsx", import.meta.url), "utf8");
const assist = readFileSync(new URL("../src/assist.ts", import.meta.url), "utf8");
ok("the task is mounted only in the Mac build", /\{PS && <Suspense fallback=\{null\}><AssistLinkOffer /.test(taskMap));
ok("the offer still honours Low Power, the assistant switch and Tips", settings.includes("active && !power.on && assistOn() && tipsOn(prefs.tipsShow)"));
ok("Connect sends away, Ask me later and No thanks keep their decisions", settings.includes("linkProvider(undefined, true)") && settings.includes("decideProviderOffer(true)") && settings.includes("decideProviderOffer(false)"));
ok("no key box in the offer", !/type="password"|assist:key/.test(settings));
ok("the old key message is still gone from the bridge", !assist.includes("assist:key:set") && !assist.includes("\"assist:provider\""));

console.log(`${n - fails}/${n} passed`);
if (fails) process.exit(1);
