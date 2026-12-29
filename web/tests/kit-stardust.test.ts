// Master 1.90 Nebula bundle: the personal project kit (supabase/ps-core.json, packed into the Mac app by scripts/ps-kit.mjs)
// is exactly the 1.89 Stardust kit (6925365c). A Mac linked to its own Supabase project applies a changed kit by itself
// after launch (ps-mac Sources/ProjectSetup.swift), which would be a server change for other people's projects; the
// bundle does not carry one (v190 release/gate1-status.md, decision 2). Remove or update this check only with the developer's yes
// to a kit update. Reads committed objects of 6925365c; no network.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const STARDUST = "6925365c";
const root = new URL("..", import.meta.url).pathname;
const show = (p: string) => execFileSync("git", ["-C", root, "show", `${STARDUST}:${p}`], { maxBuffer: 1 << 26 });
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const { kit, readManifest } = await import("../scripts/ps-kit.mjs");

let n = 0;
const ok = (name: string, f: () => void) => { f(); n++; console.log(`ok - ${name}`); };

const now = kit();
const old = JSON.parse(show("supabase/ps-core.json").toString());

ok("the kit manifest lists the same migrations and functions as Stardust", () => {
  const m = readManifest();
  assert.deepEqual(m.migrations, old.migrations);
  assert.deepEqual(m.functions, old.functions);
});
ok("every kit file has Stardust's exact bytes", () => {
  for (const x of now.migrations) assert.equal(x.sha256, sha(show(`supabase/${x.file}`)), x.file);
  for (const f of now.functions) for (const x of f.files) assert.equal(x.sha256, sha(show(`supabase/${x.file}`)), x.file);
});
ok("so the kit fingerprint equals Stardust's: no linked project gets a changed function or migration", () => {
  const all = [
    ...now.migrations.map((x: { file: string }) => `${x.file}:${sha(show(`supabase/${x.file}`))}`),
    ...now.functions.map((f: { slug: string; files: { path: string; file: string }[] }) => `${f.slug}:${sha(f.files.map((x) => `${x.path}:${sha(show(`supabase/${x.file}`))}`).join("\n"))}`),
  ].join("\n");
  assert.equal(now.kit, sha(all).slice(0, 16));
  assert.equal(now.kit, "b99b381e5307ad92");
});

console.log(`${n} passed`);
