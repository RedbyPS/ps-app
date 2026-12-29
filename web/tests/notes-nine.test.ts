// Master 1.88: the developer approved nine What's new lines. Every place that reads release notes keeps all nine: the What's new panel
// (Mac, website, iPhone, phone), the Mac update card as the page sees it, the phone's grouped notes across versions,
// and the G Squad phone note written by the release workflow (core-root/.github/scripts/gsquad-sign-phone.sh here, .github/
// in the public repo), where a nine line earlier version must stay in the history. At six the last three lines were cut.
//
// Run: node --experimental-strip-types tests/notes-nine.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import * as W from "../src/core/whatsnew.ts";
import * as H from "../src/core/notehistory.ts";
import { cleanMacUpdate } from "../src/core/macupdate.ts";

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const root = new URL("../", import.meta.url).pathname;
const nine = Array.from({ length: 9 }, (_, i) => `Line ${i + 1}.`);

ok("the approved 1.88 lines are nine and every web reader keeps all of them", () => {
  const notes = (JSON.parse(readFileSync(root + "ps-notes.json", "utf8"))["1.88"]?.en ?? JSON.parse(readFileSync(root + "ps-notes.json", "utf8"))["1.88"]) as string[];
  assert.equal(notes.length, 9);
  assert.deepEqual(W.cleanWhatsNew({ version: "1.88", keyword: "Orbit", notes })?.notes, notes);
  assert.deepEqual(H.cleanBlock({ version: "1.88", keyword: "Orbit", notes })?.notes, notes);
  assert.deepEqual(cleanMacUpdate({ state: "available", notes }).notes, notes);
  const history = [{ version: "1.89", keyword: "K", notes: ["One."] }, { version: "1.88", keyword: "Orbit", notes }];
  assert.deepEqual(H.catchUp(history, "1.87", "1.89")[1].notes, notes);
});

ok("the G Squad phone note keeps nine lines and a nine line earlier version", () => {
  const sh = readFileSync(root + (existsSync(root + "core-root") ? "core-root/" : "../") + ".github/scripts/gsquad-sign-phone.sh", "utf8");
  const prog = /^node -e '(const \[code,name,keyword,apk,sha,size,cert,notes,hist,by\][\s\S]*?)' \\$/m.exec(sh)?.[1];
  assert(prog, "note writer found in gsquad-sign-phone.sh");
  const hist = JSON.stringify([{ version: "1.87", keyword: "T", notes: nine }]);
  const out = JSON.parse(execFileSync("node", ["-e", prog, "108801", "V1.88", "Orbit", "ps-gos-1.88.apk", "00", "1", "cert", nine.join("\n"), hist, "gsquad"], { encoding: "utf8" }));
  assert.equal(out.notes.split("\n").length, 9);
  assert.deepEqual(out.history?.[0]?.notes, nine);
});

console.log(`notes-nine: ${n} ok`);
