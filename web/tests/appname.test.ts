// The app's name (core/appname.ts, V1.36): tidying and checking a typed name the way Master does (ps-mac
// Sources/AppName.swift has the same rules and words), what the pages accept from the Mac shell, the default ("Master")
// everywhere else, and the macOS list hint. Run: node --experimental-strip-types tests/appname.test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { APP_NAME_MAX, DEFAULT_APP_NAME, MOBILE_APP_NAME, OLD_DEFAULT_NAMES, PUBLIC_APP_NAME, appName, appNameProblem, cleanAppName, cleanListName, listNameOf, macListHint, macListName, tidyAppName } from "../src/core/appname.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

ok("the default, private and public, is exactly 'Master' (1.91)", () => {
  assert.equal(PUBLIC_APP_NAME, "Master");
  assert.equal(DEFAULT_APP_NAME, "Master");
  assert.equal(MOBILE_APP_NAME, "Master");
  assert.deepEqual(OLD_DEFAULT_NAMES, ["PS", "PS app", "Vogel", "To Do List - by Cincee"]);   // old name: every one an earlier version made
  assert.ok(!/[\u2013\u2014]/.test(PUBLIC_APP_NAME));
  assert.equal(appNameProblem(PUBLIC_APP_NAME), null);
});

ok("tidy: ends trimmed, runs of spaces made one, a typed .app dropped", () => {
  assert.equal(tidyAppName("  My   List  "), "My List");
  assert.equal(tidyAppName("My List.app"), "My List");
  assert.equal(tidyAppName("My List.APP "), "My List");
  assert.equal(tidyAppName(".app"), "");
  assert.equal(tidyAppName("Cafe\u0301"), "Caf\u00e9");   // one standard form for accents
});

ok("problems are said in plain words", () => {
  assert.equal(appNameProblem(""), "Type a name first.");
  assert.match(appNameProblem("a/b")!, /cannot have \/ or :/);
  assert.match(appNameProblem("a:b")!, /cannot have \/ or :/);
  assert.match(appNameProblem(".hidden")!, /cannot start with a dot/);
  assert.match(appNameProblem("tab\there")!, /tabs, line breaks or hidden characters/);
  assert.match(appNameProblem("line\nbreak")!, /tabs, line breaks or hidden characters/);
  assert.match(appNameProblem("zero\u200bwidth")!, /hidden characters/);
  assert.match(appNameProblem("x".repeat(APP_NAME_MAX + 1))!, /too long/);
  assert.equal(appNameProblem("x".repeat(APP_NAME_MAX)), null);
  for (const good of ["PS", "My List - test", "Liste de t\u00e2ches", "Задачи", "To-do (work)", "A & B"]) assert.equal(appNameProblem(good), null, good);
});

ok("the pages take the shell's name only when Master could have made it", () => {
  assert.equal(cleanAppName("My Tasks"), "My Tasks");   // a name a person picked is kept
  assert.equal(cleanAppName("Master"), "Master");
  assert.equal(cleanAppName("Vogel"), "Master");   // old name: the 1.91 to 1.93 default, Vogel.app is never moved
  assert.equal(cleanAppName("PS app"), "Master");   // the V1.49 to 1.90 default: "PS app.app" was never moved
  assert.equal(cleanAppName("ps APP"), "Master");
  assert.equal(cleanAppName("PS"), "Master");   // older versions: the folder PS.app was never a choice
  assert.equal(cleanAppName("To Do List - by Cincee"), "Master");   // the V1.36 public default
  assert.equal(cleanAppName("ps"), "Master");
  assert.equal(cleanAppName("PS app 2"), "PS app 2");   // a name a person picked, even near an old one
  assert.equal(cleanAppName(undefined), "Master");
  assert.equal(cleanAppName(42), "Master");
  assert.equal(cleanAppName(""), "Master");
  assert.equal(cleanAppName("a/b"), "Master");
  assert.equal(cleanAppName("  padded "), "Master");
  assert.equal(cleanAppName("x".repeat(61)), "Master");
});

ok("outside the Mac app (no window, no shell) the name is Master and there is no hint", () => {
  assert.equal(appName(), "Master");
  assert.equal(macListName(), null);
  assert.equal(macListHint(), "");
  assert.equal(macListHint("Master"), "");
  assert.equal(macListHint("My List"), "", "no list name known: no hint");
});

ok("the macOS list hint names what macOS really lists (1.91): the folder's own name, Master only for PS.app", () => {
  // What macOS lists each folder as (Finder's rule, measured on test bundles; AppName.swift listName has the same rule).
  assert.equal(listNameOf("PS"), "Master"); assert.equal(listNameOf("ps"), "Master");
  assert.equal(listNameOf("PS app"), "PS app"); assert.equal(listNameOf("Master"), "Master");
  assert.equal(listNameOf("To Do List - by Cincee"), "To Do List - by Cincee"); assert.equal(listNameOf("My Tasks"), "My Tasks");
  // A 1.91 shell says the list name; the hint shows only when it differs from the name the app goes by.
  const hint = (folder: string) => macListHint(cleanAppName(folder), cleanListName(listNameOf(folder), folder));
  assert.equal(hint("PS"), "");
  assert.equal(hint("Master"), "");
  assert.equal(hint("My Tasks"), "");
  assert.equal(hint("Vogel"), " (macOS may list it as Vogel)");   // old name: a Vogel.app folder
  assert.equal(hint("PS app"), " (macOS may list it as PS app)");
  assert.equal(hint("To Do List - by Cincee"), " (macOS may list it as To Do List - by Cincee)");
  assert.ok(!/macOS may list it as Master/.test(hint("PS app")), "never the circular Master hint");
  // A 1.90 shell (web files updated first) says only its own name: an old default means the "PS app" listing of 1.90.
  assert.equal(cleanListName(undefined, "PS app"), "PS app");
  assert.equal(cleanListName(undefined, "My Tasks"), "My Tasks");
  assert.equal(macListHint("Master", cleanListName(undefined, "PS app")), " (macOS may list it as PS app)");
  assert.equal(cleanListName(undefined, undefined), null);
  assert.equal(cleanListName("a/b", "x"), null, "an odd list name is not shown");
});

// ps-mac next to this checkout (PS_MAC_DIR for a worktree): the Mac says the same words. Skipped when it is not there.
const macDir = process.env.PS_MAC_DIR || new URL("../../mac", import.meta.url).pathname;
if (existsSync(`${macDir}/Sources/AppName.swift`)) {
  ok("the same words as AppName.swift (the Mac checks again with them)", () => {
    const swift = readFileSync(`${macDir}/Sources/AppName.swift`, "utf8");
    for (const w of ["Type a name first.", "A name cannot have / or : in it.", "A name cannot start with a dot.", "A name cannot have tabs, line breaks or hidden characters in it.",
      "To Do List - by Cincee", "static let maxLength = 60", "static let defaultName = \"Master\"", "static let builtInName = \"PS\"", "static let legacyDefaults = [\"PS\", \"PS app\", \"Vogel\", \"To Do List - by Cincee\"]"]) assert.ok(swift.includes(w), w);
  });
} else console.log("skip - AppName.swift not found next to this checkout (set PS_MAC_DIR)");

console.log(`appname: ${n} ok`);
