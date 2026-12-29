// Run: node --experimental-strip-types tests/middleclick.test.ts
// Master 1.90 (the developer, 14 Dec 2026): Force Touch middle click runs inside Master under Master's own Accessibility permission. What
// Master Settings shows for psSettings.middleClick (src/core/middleclick.ts, src/views/MiddleClickSettings.tsx), for each
// pairing: a new web on a new native (the in process card), a new web on an older helper based native (the helper card
// as before), and an older web (6925365c) on a new native (its card hidden, so it never shows the old helper words).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { MC_CONFLICT_PILL, MC_LEGACY_PILL, MC_PILL, mcPane, middleClickView } from "../src/core/middleclick.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
// The 1.90 native's state (interface.md), with one field changed per case.
const v2 = (o: Record<string, unknown> = {}) => ({ engine: "inProcess", v: 2, on: true, status: "on", conflict: null, trusted: true, pane: "Device Control and Data Access", present: false, ...o });
const SRC = readFileSync(new URL("../src/views/MiddleClickSettings.tsx", import.meta.url), "utf8");

ok("new web, new native: every status maps to its own pill", () => {
  const want: Record<string, [string, string]> = {
    on: ["On", "good"], off: ["Off", "ink"], needsPermission: ["Needs permission", "warn"], starting: ["Starting", "ink"], error: ["Not working", "warn"],
    conflict: ["Another middle click is running", "ink"],
  };
  for (const [status, [pill, tone]] of Object.entries(want)) {
    const v = middleClickView(v2({ status, on: status !== "off" }));
    assert.equal(v?.kind, "inProcess", status);
    if (v?.kind !== "inProcess") continue;
    assert.deepEqual([v.status, v.pill, v.tone], [status, pill, tone], status);
  }
  assert.deepEqual(Object.keys(MC_PILL).sort(), ["conflict", "error", "needsPermission", "off", "on", "starting"]);
});

ok("new web, new native: present false does not hide the card; engine decides first", () => {
  const v = middleClickView(v2({ present: false }));
  assert.equal(v?.kind, "inProcess");
  assert.equal(middleClickView(v2({ present: true }))?.kind, "inProcess");
});

ok("new web, new native: each conflict names what is running", () => {
  for (const [c, [pill, tone]] of Object.entries({ standalone: ["PSMiddleClicker app in use", "ink"], middleApp: ["Middle app in use", "ink"], oldHelper: ["Old helper still running", "warn"] })) {
    const v = middleClickView(v2({ status: "conflict", conflict: c }));
    assert.ok(v?.kind === "inProcess");
    assert.deepEqual([v.conflict, v.pill, v.tone], [c, pill, tone]);
  }
  assert.deepEqual(Object.keys(MC_CONFLICT_PILL).sort(), ["middleApp", "oldHelper", "standalone"]);
  // A conflict reason without the conflict status, or one this web does not know, is not shown.
  const stray = middleClickView(v2({ status: "on", conflict: "standalone" }));
  assert.ok(stray?.kind === "inProcess" && stray.conflict === null && stray.pill === "On");
  const unknown = middleClickView(v2({ status: "conflict", conflict: "somethingNew" }));
  assert.ok(unknown?.kind === "inProcess" && unknown.conflict === null && unknown.pill === "Another middle click is running");
});

ok("new web, new native: the pane is macOS's own name, never a guess", () => {
  assert.equal(mcPane("Accessibility"), "Accessibility");
  assert.equal(mcPane("Device Control and Data Access"), "Device Control and Data Access");
  assert.equal(mcPane("<b>x</b>"), "Device Control and Data Access");
  assert.equal(mcPane(undefined), "Device Control and Data Access");
  // macOS 27.3 split the pane (Apple 192585326): the native names both, and the web shows that as sent
  assert.equal(mcPane("System & App Protection Override or Accessibility"), "System & App Protection Override or Accessibility");
  assert.equal(mcPane("System & App Protection Override"), "System & App Protection Override");
  assert.equal(mcPane("System & App Protection Override!"), "Device Control and Data Access");
  const v = middleClickView(v2({ pane: "Accessibility" }));
  assert.ok(v?.kind === "inProcess" && v.pane === "Accessibility");
});

ok("new web, new native: an unknown status reads as starting while on, off while off", () => {
  const a = middleClickView(v2({ status: "later" }));
  assert.ok(a?.kind === "inProcess" && a.status === "starting");
  const b = middleClickView(v2({ status: "later", on: false }));
  assert.ok(b?.kind === "inProcess" && b.status === "off");
});

ok("new web, older helper native: the helper card as before", () => {
  const legacy = (o: Record<string, unknown>) => middleClickView({ on: true, status: "on", trusted: true, build: "2611011903", present: true, approval: false, ...o });
  for (const [status, [pill, tone]] of Object.entries(MC_LEGACY_PILL)) {
    const v = legacy({ status });
    assert.ok(v?.kind === "legacy", status);
    assert.deepEqual([v.status, v.pill, v.tone], [status, pill, tone]);
  }
  assert.deepEqual(Object.fromEntries(Object.entries(MC_LEGACY_PILL).map(([k, [p]]) => [k, p])),
    { off: "Off", starting: "Starting", needsAccess: "Needs permission", standalone: "PSMiddleClicker app in use", on: "On" }, "6925365c's pills");
  assert.equal(legacy({ present: false })?.kind, "hidden", "a helper based Master without the helper: no card, as before");
  const ap = legacy({ approval: true });
  assert.ok(ap?.kind === "legacy" && ap.approval);
  const odd = legacy({ status: "needsPermission" });   // a new status from an old native cannot happen; it reads as Off
  assert.ok(odd?.kind === "legacy" && odd.pill === "Off");
});

ok("no state: hidden once Master's settings are in (the website, the phone, an older Master), waiting before", () => {
  assert.deepEqual(middleClickView(undefined, true), { kind: "hidden" });
  assert.equal(middleClickView(undefined, false), null);
  assert.deepEqual(middleClickView({ engine: "somethingElse", on: true, status: "on" }), { kind: "hidden" }, "an engine this web does not know: no stale words");
});

ok("older web (6925365c) on a new native: its card hides itself", () => {
  // Its rule, as it shipped: `if (st && (!m || m.present === false)) return null;`. Read from git when the history is here.
  const RULE = "if (st && (!m || m.present === false)) return null;";
  let old = "";
  try { old = execFileSync("git", ["show", "6925365c:src/views/MiddleClickSettings.tsx"], { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
  catch { console.log("  (6925365c is not in this checkout: the rule is checked as written above)"); }
  if (old) assert.ok(old.includes(RULE), "6925365c's hide rule");
  const hides = (st: { middleClick?: unknown } | null) => { const m = st?.middleClick as { present?: boolean } | undefined; return !!(st && (!m || m.present === false)); };
  assert.equal(hides({ middleClick: v2() }), true, "1.90 sends present false");
  assert.equal(hides({ middleClick: { on: true, status: "on", present: true } }), false, "an older native with the helper still shows it");
});

// The component's words (Rule Zero: the exact words are in the web builder report for the developer).
const cut = (from: string, to: string) => { const a = SRC.indexOf(from), b = SRC.indexOf(to, a + 1); assert.ok(a >= 0 && b > a, `${from}..${to}`); return SRC.slice(a, b); };
const inproc = cut("function InProcessAbout", "// A helper based Master");
const legacyPart = SRC.slice(SRC.indexOf("// A helper based Master"));

ok("the in process card: Master's own permission, the existing shortcut, no helper", () => {
  assert.ok(inproc.includes('masterPost({ type: "tab:permission" })'), "the existing Master permission shortcut");
  assert.ok(!inproc.includes('op: "accessibility"'), "never the helper's permission request");
  assert.ok(!/PS Middle Click|Login Items|helper,|its own small helper/.test(inproc.replace(/An older middle click helper from \{ps\} is still running/, "")), "no helper described for the in process engine");
  assert.ok(/own entry, not a separate one for middle click/.test(inproc));
  assert.ok(/Older middle click entries in System Settings › Privacy &amp; Security › \{m\.pane\} are not needed for this and can stay off\./.test(inproc));
  assert.ok(!/turn (them )?all on|switch (them )?all on|all of them on|three/i.test(inproc), "never suggests switching every entry on, never counts them");
  assert.ok(/second, deeper click/.test(inproc) && /regular browser windows/.test(inproc));
});

ok("the helper card keeps its helper words and request, only for a helper based Master", () => {
  assert.ok(legacyPart.includes('masterPost({ type: "middleClick", op: "accessibility" })'));
  assert.ok(legacyPart.includes("<b>PS Middle Click</b>"));
  assert.ok(!legacyPart.includes('"tab:permission"'));
});

ok("the error words stay true whether the native is still retrying or has stopped (it sends no retry state)", () => {
  // Retrying (first minutes) and stood down (after its last try) look the same on the bridge: status "error".
  for (const phase of [{ tries: 2 }, { tries: 99 }]) {
    const v = middleClickView(v2({ status: "error", ...phase }));
    assert.ok(v?.kind === "inProcess" && v.pill === "Not working" && v.tone === "warn");
  }
  const err = cut("m.status === \"error\"", "</p>");
  assert.match(err, /The trackpad watch could not start\. To try again, switch it off and on\. \{ps\} also tries again when the Mac wakes or\s+unlocks\./);
  assert.ok(!/keeps trying|Trying again|retrying/i.test(err + MC_PILL.error[0]), "never claims it is retrying now");
});

ok("no long dashes in the words", () => {
  assert.ok(!/[\u2013\u2014]/.test(SRC));
  assert.ok(!/[\u2013\u2014]/.test(readFileSync(new URL("../src/core/middleclick.ts", import.meta.url), "utf8")));
});

console.log(`middleclick: ${n} passed`);
