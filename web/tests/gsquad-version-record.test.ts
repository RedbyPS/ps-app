// Run: node --experimental-strip-types tests/gsquad-version-record.test.ts
// Master 1.88 (review finding 14): the G Squad release packs ONE version record ({"version","name","keyword","by"}) into both the app
// archive and the web zip. Before, the app's web files had none and the web zip got the whole source catalog (web/ps-version.json:
// every name, the note, listFrom). This runs the workflow's own pack script (core-root/.github/workflows/release.yml) on a fake
// build in a temp folder, the stamp script and scripts/ps-version.mjs on a fake core, and reads mac/build.sh. Nothing leaves the
// temp folder; no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok - " + name); };
const here = import.meta.dirname;
const coreRoot = join(here, "../core-root");
const workflow = readFileSync(join(coreRoot, ".github/workflows/release.yml"), "utf8");

/** The pack step's shell, as the runner gets it. */
function packScript(): string {
  const at = workflow.indexOf("      - name: Pack the build");
  const run = workflow.indexOf("        run: |\n", at) + "        run: |\n".length;
  const lines = workflow.slice(run).split("\n");
  const out: string[] = [];
  for (const l of lines) { if (l.trim() && !l.startsWith("          ")) break; out.push(l.slice(10)); }
  return out.join("\n");
}
const RECORD = JSON.stringify({ version: "1.88", name: "V1.88", keyword: "Wisdom", by: "red", shared: true });
function fakeBuild(o: { appRec?: string | null; webRec?: string | null }) {
  const d = mkdtempSync(join(tmpdir(), "master-pack-"));
  const app = join(d, ".build/gsquad/mac/build/PS.app/Contents/Resources/web"), web = join(d, ".build/gsquad/web/dist-ps");
  mkdirSync(app, { recursive: true }); mkdirSync(web, { recursive: true }); mkdirSync(join(d, "web/scripts"), { recursive: true });
  writeFileSync(join(web, "index.html"), "<html>web</html>"); writeFileSync(join(app, "index.html"), "<html>web</html>");
  if (o.appRec !== null) writeFileSync(join(app, "ps-version.json"), (o.appRec ?? RECORD) + "\n");
  if (o.webRec !== null) writeFileSync(join(web, "ps-version.json"), (o.webRec ?? RECORD) + "\n");
  // the source catalog the old pack step copied over the web files' record
  writeFileSync(join(d, "web/ps-version.json"), JSON.stringify({ version: "1.88", names: { "1.88": "Wisdom" }, note: "catalog", listFrom: "1.87", keyword: "Wisdom", by: "red" }));
  return d;
}
function pack(d: string) {
  const r = spawnSync("bash", ["-c", packScript()], { cwd: d, env: { ...process.env, VERSION: "1.88" }, encoding: "utf8" });
  const unpack = join(d, "unpacked"); mkdirSync(unpack);
  if (r.status === 0) spawnSync("tar", ["-xzf", "mac-unsigned.tgz", "-C", unpack], { cwd: d });
  const rec = (p: string) => existsSync(join(unpack, p)) ? readFileSync(join(unpack, p), "utf8") : null;
  return { status: r.status, out: r.stdout + r.stderr, app: rec("PS.app/Contents/Resources/web/ps-version.json"), web: rec("dist-ps/ps-version.json") };
}

ok("the pack step puts the same runtime record in the app and the web files, never the source catalog", () => {
  const d = fakeBuild({});
  const r = pack(d);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.app, r.web, "the app archive and the web zip carry the same record");
  const v = JSON.parse(r.web!);
  assert.equal(v.version, "1.88"); assert.equal(v.keyword, "Wisdom"); assert.ok(!("names" in v), "not the catalog");
  rmSync(d, { recursive: true, force: true });
});
ok("the pack step stops when the record is missing, differs between the two, or is not this release", () => {
  for (const [why, o] of [["no web record", { webRec: null }], ["no app record", { appRec: null }],
    ["different", { webRec: RECORD.replace("Wisdom", "Hush") }], ["catalog", { appRec: readFileSync(join(here, "../ps-version.json"), "utf8").trim(), webRec: readFileSync(join(here, "../ps-version.json"), "utf8").trim() }],
    ["other version", { appRec: RECORD.replace("1.88", "1.87"), webRec: RECORD.replace("1.88", "1.87") }]] as const) {
    const d = fakeBuild(o as { appRec?: string | null; webRec?: string | null });
    const r = pack(d);
    assert.notEqual(r.status, 0, `${why}: must stop`);
    assert.match(r.out, /STOP/, why);
    rmSync(d, { recursive: true, force: true });
  }
});
ok("the stamped core makes a record with the claimed version, its keyword and who made it", () => {
  const d = mkdtempSync(join(tmpdir(), "master-stamp-"));
  mkdirSync(join(d, "web/scripts"), { recursive: true });
  cpSync(join(here, "../scripts/ps-version.mjs"), join(d, "web/scripts/ps-version.mjs"));
  cpSync(join(here, "../scripts/ps-keywords.json"), join(d, "web/scripts/ps-keywords.json"));
  const cat = JSON.parse(readFileSync(join(here, "../ps-version.json"), "utf8"));
  cat.names["9.88"] = "Testword"; delete cat.made?.["9.88"];
  writeFileSync(join(d, "web/ps-version.json"), JSON.stringify(cat));
  const st = spawnSync("node", [join(coreRoot, ".github/scripts/stamp-version.mjs"), d, "9.88", "jan", "1"], { encoding: "utf8" });
  assert.equal(st.status, 0, st.stderr);
  const rec = JSON.parse(spawnSync("node", ["scripts/ps-version.mjs"], { cwd: join(d, "web"), encoding: "utf8" }).stdout);
  assert.deepEqual({ version: rec.version, keyword: rec.keyword, by: rec.by }, { version: "9.88", keyword: "Testword", by: "jan" });
  rmSync(d, { recursive: true, force: true });
});
ok("mac/build.sh writes that record into the web files once, before the app takes them, and keeps one already there", () => {
  const b = readFileSync(join(here, "../../mac/build.sh"), "utf8");
  const write = b.indexOf(`[ -f "$WEB/dist-ps/ps-version.json" ] || printf '%s\\n' "$PSV" > "$WEB/dist-ps/ps-version.json"`);
  assert.ok(write > 0, "the write");
  assert.ok(write > b.indexOf(`PSV="$(node "$WEB/scripts/ps-version.mjs")"`), "after the record is made");
  assert.ok(write < b.indexOf(`ditto "$WEB/dist-ps" "$APP/Contents/Resources/web"`), "before the app takes the web files");
});
ok("no em or en dashes in what changed", () => {
  assert.doesNotMatch(workflow, /[\u2013\u2014]/);
  assert.doesNotMatch(readFileSync(join(coreRoot, ".github/scripts/stamp-version.mjs"), "utf8"), /[\u2013\u2014]/);
});
console.log(`\n${n} passed`);
