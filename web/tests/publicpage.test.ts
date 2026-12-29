// Run: node --experimental-strip-types tests/publicpage.test.ts
// Master 1.89: the public pages' release.json is written again at every release (the website's What's new had stopped at
// V1.67). Two parts: the website's own gate in scripts/ps-public.mjs (only words the developer approved himself reach the pages),
// run on a copy in a throwaway folder with made up notes, and scripts/public-page.mjs (the checked G Squad downloads,
// the one file deploy) with a made up release, a test key and no network. Nothing real is read, mounted or deployed.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as P from "../scripts/public-page.mjs";

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const read = (f: string) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const code = (version: string, notes: string[]) => createHash("sha256").update(JSON.stringify({ version, notes, ru: [] })).digest("hex").slice(0, 12);

// ---------- the website's gate (scripts/ps-public.mjs) ----------
const dir = mkdtempSync(join(tmpdir(), "master-publicpage-test-"));
try {
  mkdirSync(join(dir, "scripts")); mkdirSync(join(dir, "ps-layer")); mkdirSync(join(dir, "out"));
  copyFileSync(new URL("../scripts/ps-public.mjs", import.meta.url), join(dir, "scripts/ps-public.mjs"));
  const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [join(dir, "scripts/ps-public.mjs"), ...args], { encoding: "utf8", env: { ...process.env, PS_PUBLIC_VERSION: "", ...env } });
  const W = (f: string, o: unknown) => writeFileSync(join(dir, f), JSON.stringify(o));
  const lines = (v: string) => [`Made up point one of ${v}.`, `Made up point two of ${v}.`];
  const rec = (v: string, extra: Record<string, unknown> = {}) => ({ code: code(v, lines(v)), at: `2026-01-${v.slice(-2)}T10:00:00.000Z`, keyword: `Name${v.slice(-2)}`, notes: lines(v), ...extra });
  // 1.66 and 1.67: on the page before the gate. 1.68 a friend's words, 1.70 written under a standing OK, 1.71 private,
  // 1.72 and 1.73 approved by the owner himself. 1.73 is the version being released.
  const names = Object.fromEntries(["1.66", "1.67", "1.68", "1.70", "1.71", "1.72", "1.73"].map((v) => [v, `Name${v.slice(-2)}`]));
  const version = (v: string, extra: Record<string, unknown> = {}) => W("ps-version.json", { version: v, names, made: { "1.71": { by: "red", shared: false }, "1.72": { by: "red", shared: true }, "1.73": { by: "red", shared: true } }, ...extra });
  const approvals: Record<string, ReturnType<typeof rec>> = Object.fromEntries(["1.66", "1.67", "1.68", "1.70", "1.71", "1.72", "1.73"].map((v) => [v, rec(v)]));
  const saveAll = () => { W("ps-public-approvals.json", approvals); W("ps-notes.json", Object.fromEntries(Object.entries(approvals).map(([v, a]) => [v, a.notes]))); };
  const site = (o: Record<string, { code: string }>) => W("ps-layer/site-approvals.json", o);
  const gs = (v: string, mac: Record<string, unknown> | null = { url: `https://github.com/RedbyPS/ps/releases/download/v${v}/PS.dmg`, size: 123, sha256: "ab".repeat(32), minMacOS: "13.0" }) => { W("assets.json", { version: v, released: "2026-02-03T04:05:06Z", ...(mac ? { mac } : {}) }); return join(dir, "assets.json"); };
  const staged = () => JSON.parse(readFileSync(join(dir, "out/release.json"), "utf8"));
  const stage = (v = "1.73") => run(["stage", join(dir, "out"), "--gsquad", gs(v)]);
  version("1.73"); saveAll();

  await ok("no yes from the owner for the website: the version and its download show, with no notes, and no later version is listed", () => {
    site({});
    const r = stage(); assert.equal(r.status, 0, r.stderr);
    const j = staged();
    assert.equal(j.version, "1.73"); assert.deepEqual(j.notes, []);
    assert.deepEqual(j.mac, { url: "https://github.com/RedbyPS/ps/releases/download/v1.73/PS.dmg", size: 123, sha256: "ab".repeat(32), minMacOS: "13.0" });
    assert.equal(j.released, "2026-02-03T04:05:06Z");   // when the public build came out, not when this ran
    assert.deepEqual(j.history.map((h: { version: string }) => h.version), ["1.67", "1.66"]);   // 1.67 and older stay as they are
  });

  await ok("with his yes on record the notes show, and an earlier approved version is listed above the old ones", () => {
    site({ "1.73": { code: approvals["1.73"].code }, "1.72": { code: approvals["1.72"].code } });
    assert.equal(stage().status, 0);
    const j = staged();
    assert.deepEqual(j.notes, lines("1.73"));
    assert.deepEqual(j.history.map((h: { version: string }) => h.version), ["1.72", "1.67", "1.66"]);
    assert.deepEqual(j.history[0].notes, lines("1.72"));
  });

  await ok("a friend's words, notes written under a standing OK and a private version never reach the pages", () => {
    site({ "1.73": { code: approvals["1.73"].code }, "1.71": { code: approvals["1.71"].code } });   // even a yes cannot list a private version
    assert.equal(stage().status, 0);
    assert.deepEqual(staged().history.map((h: { version: string }) => h.version), ["1.67", "1.66"]);
  });

  await ok("one changed character in the recorded words, or another code, and the yes no longer counts", () => {
    site({ "1.73": { code: approvals["1.73"].code }, "1.72": { code: approvals["1.72"].code } });
    const keep = approvals["1.72"].notes;
    approvals["1.72"].notes = [keep[0], keep[1].replace("two", "tWo")]; saveAll();
    assert.equal(stage().status, 0);
    assert.deepEqual(staged().history.map((h: { version: string }) => h.version), ["1.67", "1.66"]);
    approvals["1.72"].notes = keep; saveAll();
    site({ "1.73": { code: "000000000000" }, "1.72": { code: approvals["1.72"].code } });
    assert.equal(stage().status, 0);
    assert.deepEqual(staged().notes, []);
    // the current notes edited after his yes: approved() fails, so nothing shows either
    site({ "1.73": { code: approvals["1.73"].code } });
    W("ps-notes.json", { ...Object.fromEntries(Object.entries(approvals).map(([v, a]) => [v, a.notes])), "1.73": ["Edited after the yes."] });
    assert.equal(stage().status, 0);
    assert.deepEqual(staged().notes, []);
    saveAll();
  });

  await ok("the update cards' floor (listFrom) never empties the website's Earlier versions", () => {
    version("1.73", { listFrom: "1.73" });
    site({ "1.73": { code: approvals["1.73"].code }, "1.72": { code: approvals["1.72"].code } });
    assert.equal(stage().status, 0);
    assert.deepEqual(staged().history.map((h: { version: string }) => h.version), ["1.72", "1.67", "1.66"]);
    assert.deepEqual(JSON.parse(run(["history-json"]).stdout), []);   // the cards still stop at the floor
    version("1.73");
  });

  await ok("downloads for another version, without a Mac file, with a plain http address or a bad checksum: nothing is written", () => {
    rmSync(join(dir, "out/release.json"), { force: true });
    for (const bad of [gs("1.72"), gs("1.73", null), gs("1.73", { url: "http://github.com/x/PS.dmg", size: 1, sha256: "ab".repeat(32) }), gs("1.73", { url: "https://github.com/x/PS.dmg", size: 1, sha256: "xyz" }), join(dir, "missing.json")]) {
      const r = run(["stage", join(dir, "out"), "--gsquad", bad]);
      assert.equal(r.status, 1); assert.match(r.stderr, /Nothing written/);
      assert.ok(!existsSync(join(dir, "out/release.json")));
    }
  });

  await ok("a private version is never staged for the pages", () => {
    version("1.71");
    const r = run(["stage", join(dir, "out"), "--gsquad", gs("1.71")]);
    assert.equal(r.status, 1); assert.match(r.stderr, /private release/);
    assert.ok(!existsSync(join(dir, "out/release.json")));
    version("1.73");
  });

  await ok("the pages are staged for the version that is really out, even when the tree has moved on", () => {
    version("1.73"); site({ "1.72": { code: approvals["1.72"].code }, "1.73": { code: approvals["1.73"].code } });
    const r = run(["stage", join(dir, "out"), "--gsquad", gs("1.72")], { PS_PUBLIC_VERSION: "1.72" });
    assert.equal(r.status, 0, r.stderr);
    const j = staged();
    assert.equal(j.version, "1.72"); assert.equal(j.keyword, "Name72"); assert.deepEqual(j.notes, lines("1.72"));
    assert.deepEqual(j.history.map((h: { version: string }) => h.version), ["1.67", "1.66"]);   // nothing newer than itself
    // only the two website commands take it: what a build bundles still follows ps-version.json
    assert.equal(JSON.parse(run(["whatsnew"], { PS_PUBLIC_VERSION: "1.72" }).stdout).version, "1.73");
    assert.equal(run(["notes-text"], { PS_PUBLIC_VERSION: "1.72" }).stdout, lines("1.73").join("\n"));
  });

  await ok("approve-site records only the code of the recorded words, with where his yes is", () => {
    site({});
    assert.equal(run(["approve-site", "1.72", "000000000000", "notes file"]).status, 1);
    assert.equal(run(["approve-site", "1.72", approvals["1.72"].code]).status, 1);   // no reference
    assert.equal(run(["approve-site", "1.99", "000000000000", "notes file"]).status, 1);   // nothing recorded for it
    assert.equal(run(["approve-site", "1.72", approvals["1.72"].code, "a \u2014 b"]).status, 1);   // no long dashes
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "ps-layer/site-approvals.json"), "utf8")), {});
    const r = run(["approve-site", "1.72", approvals["1.72"].code, "v172/approved-wording.md"]);
    assert.equal(r.status, 0, r.stderr);
    const s = JSON.parse(readFileSync(join(dir, "ps-layer/site-approvals.json"), "utf8"));
    assert.equal(s["1.72"].code, approvals["1.72"].code); assert.equal(s["1.72"].ref, "v172/approved-wording.md");
    const out = run(["site"]).stdout;
    assert.match(out, /V1\.73 · Name73: no notes/); assert.match(out, /V1\.72 · Name72: 2 lines/);
    assert.match(out, /Recorded but not shown.*V1\.70, V1\.68/);   // 1.71 is private, 1.73 the current one
  });

  await ok("the old path (a tree with no own channel) still stages its local build, now through the same gate", () => {
    mkdirSync(join(dir, "ps-release")); writeFileSync(join(dir, "ps-release/PS.dmg"), "not a real image");
    site({ "1.73": { code: approvals["1.73"].code } });
    assert.equal(run(["stage", join(dir, "ps-release")]).status, 0);
    const j = JSON.parse(readFileSync(join(dir, "ps-release/release.json"), "utf8"));
    assert.equal(j.mac.url, "/client/ps/PS.dmg?v=1.73"); assert.deepEqual(j.notes, lines("1.73"));
  });
} finally { rmSync(dir, { recursive: true, force: true }); }

// ---------- the page step (scripts/public-page.mjs) ----------
const key = generateKeyPairSync("ed25519");
const pub = (key.publicKey.export({ format: "der", type: "spki" }) as Buffer).subarray(12).toString("base64");
const trust = { updatePublicKey: pub, gosCertSha256: "cd".repeat(32), macCertSha1: "ef".repeat(20) };
const V = "1.73", DMG = Buffer.from("made up image bytes"), dmgSha = createHash("sha256").update(DMG).digest("hex");
const base = `https://github.com/RedbyPS/ps/releases/download/v${V}/`;
const note = (over: Record<string, unknown> = {}) => ({ format: 1, kind: "app", name: `V${V}`, keyword: "Name73", channel: "gsquad", by: "red", shared: true,
  app: { build: 2601010101, file: "updates/PS-app-2601010101.zip", size: 10, sha256: "11".repeat(32) }, web: { src: "abc", built: "2026-01-01T00:00:00.000Z", file: "updates/PS-web-1.zip", size: 20, sha256: "22".repeat(32) }, notes: [], ...over });
const envelope = (n: unknown, k = key.privateKey) => { const signed = Buffer.from(JSON.stringify(n)); return { key: "ps-update-1", sig: sign(null, signed, k).toString("base64"), signed: signed.toString("base64") }; };
const phone = { versionName: `V${V}`, versionCode: 73, apk: "ps-gos-1.73.apk", size: 30, sha256: "33".repeat(32), cert: trust.gosCertSha256, channel: "gsquad" };
const asset = (name: string, size: number, sha: string, id = 1) => ({ id, name, size, state: "uploaded", digest: `sha256:${sha}`, browser_download_url: base + name });
const release = (over: Record<string, unknown> = {}) => ({ tag_name: `v${V}`, draft: false, prerelease: false, published_at: "2026-02-03T04:05:06Z",
  assets: [asset("ps-update.json", 5, "44".repeat(32), 7), asset("gos-version.json", 6, "55".repeat(32), 8), asset("PS-app-2601010101.zip", 10, "11".repeat(32)), asset("PS-web-1.zip", 20, "22".repeat(32)), asset("ps-gos-1.73.apk", 30, "33".repeat(32)), asset("PS.dmg", DMG.length, dmgSha)], ...over });

await ok("a real looking release passes; the wrong version, a draft, a bad signature, another channel or name do not", () => {
  assert.equal(P.verifyRelease(release(), envelope(note()), phone, V, "Name73", trust).name, "V1.73");
  assert.equal(P.verifyRelease(release(), envelope(note({ by: "jan" })), phone, V, "Name73", trust).by, "jan");   // a friend's shared release shows too
  assert.throws(() => P.verifyRelease(release(), envelope(note()), phone, "1.74", "Name73", trust), /newest published G Squad release is v1\.73, not v1\.74/);
  assert.throws(() => P.verifyRelease(release({ draft: true }), envelope(note()), phone, V, "Name73", trust), /newest published/);
  assert.throws(() => P.verifyRelease(release({ prerelease: true }), envelope(note()), phone, V, "Name73", trust), /newest published/);
  const other = generateKeyPairSync("ed25519");
  assert.throws(() => P.verifyRelease(release(), envelope(note(), other.privateKey), phone, V, "Name73", trust), /signature is wrong/);
  const e = envelope(note()); e.signed = Buffer.from(JSON.stringify(note({ keyword: "Changed" }))).toString("base64");
  assert.throws(() => P.verifyRelease(release(), e, phone, V, "Name73", trust), /signature is wrong/);
  assert.throws(() => P.verifyRelease(release(), { signed: "", sig: "" }, phone, V, "Name73", trust), /signature is wrong/);
  assert.throws(() => P.verifyRelease(release(), envelope(note({ channel: "red" })), phone, V, "Name73", trust), /not this shared version/);
  assert.throws(() => P.verifyRelease(release(), envelope(note({ shared: false })), phone, V, "Name73", trust), /not this shared version/);
  assert.throws(() => P.verifyRelease(release(), envelope(note({ name: "V1.72" })), phone, V, "Name73", trust), /not this shared version/);
  assert.throws(() => P.verifyRelease(release(), envelope(note()), phone, V, "Other", trust), /named "Name73", this tree says "Other"/);
  assert.throws(() => P.verifyRelease(release(), envelope(note()), phone, V, "Name73", { ...trust, updatePublicKey: "" }), /no G Squad update key/);
});

await ok("every file the note names must be the release's file; the installer and the phone app too", () => {
  const swap = (name: string, a: Record<string, unknown> | null) => release({ assets: release().assets.flatMap((x) => (x.name === name ? (a ? [{ ...x, ...a }] : []) : [x])) });
  assert.throws(() => P.verifyRelease(swap("PS-app-2601010101.zip", { digest: `sha256:${"99".repeat(32)}` }), envelope(note()), phone, V, "Name73", trust), /PS-app-2601010101\.zip is missing or not the one/);
  assert.throws(() => P.verifyRelease(swap("PS-web-1.zip", { size: 21 }), envelope(note()), phone, V, "Name73", trust), /PS-web-1\.zip/);
  assert.throws(() => P.verifyRelease(swap("PS.dmg", null), envelope(note()), phone, V, "Name73", trust), /PS\.dmg\) is missing/);
  assert.throws(() => P.verifyRelease(swap("PS.dmg", { state: "starter" }), envelope(note()), phone, V, "Name73", trust), /PS\.dmg\) is missing/);
  assert.throws(() => P.verifyRelease(release(), envelope(note()), { ...phone, cert: "00".repeat(32) }, V, "Name73", trust), /another signing certificate/);
  assert.throws(() => P.verifyRelease(swap("ps-gos-1.73.apk", { digest: `sha256:${"99".repeat(32)}` }), envelope(note()), phone, V, "Name73", trust), /phone app is missing/);
  assert.throws(() => P.verifyRelease(release(), envelope(note()), { ...phone, versionName: "V1.72" }, V, "Name73", trust), /phone note is not this shared version/);
  assert.equal(P.verifyRelease(release(), envelope(note()), null, V, "Name73", trust).name, "V1.73");   // no phone build in the release: the Mac side still goes
});

const inside = { version: V, build: "2601010101", minMacOS: "13.0" };
await ok("the downloads the pages will link: this release's own files only, the app inside must be the signed build", () => {
  const a = P.assetsOf(release(), note(), phone, V, { size: DMG.length, sha256: dmgSha, ...inside });
  assert.deepEqual(a, { version: V, released: "2026-02-03T04:05:06Z", mac: { url: base + "PS.dmg", size: DMG.length, sha256: dmgSha, minMacOS: "13.0" }, gos: { url: base + "ps-gos-1.73.apk", size: 30, sha256: "33".repeat(32), minAndroid: "13" } });
  assert.equal(P.assetsOf(release(), note(), null, V, { size: DMG.length, sha256: dmgSha, ...inside }).gos, undefined);
  assert.throws(() => P.assetsOf(release(), note(), phone, V, { size: DMG.length, sha256: "00".repeat(32), ...inside }), /not the file the release lists/);
  assert.throws(() => P.assetsOf(release(), note(), phone, V, { size: DMG.length, sha256: dmgSha, ...inside, build: "2501010101" }), /not the build the signed note names/);
  assert.throws(() => P.assetsOf(release(), note(), phone, V, { size: DMG.length, sha256: dmgSha, ...inside, version: "1.72" }), /not the build the signed note names/);
  assert.throws(() => P.assetsOf(release(), note(), phone, V, { size: DMG.length, sha256: dmgSha, ...inside, minMacOS: "" }), /minimum macOS/);
  const moved = release({ assets: release().assets.map((x) => (x.name === "PS.dmg" ? { ...x, browser_download_url: "https://example.com/PS.dmg" } : x)) });
  assert.throws(() => P.assetsOf(moved, note(), phone, V, { size: DMG.length, sha256: dmgSha, ...inside }), /unexpected download address/);
  // a web only release: the note names no app, so only the signature on the app inside counts
  assert.equal(P.assetsOf(release(), note({ app: undefined }), phone, V, { size: DMG.length, sha256: dmgSha, version: "1.72", build: "2501010101", minMacOS: "13.0" }).mac.minMacOS, "13.0");
});

// The whole step, with made up surroundings: a tree with an older local site build, a fake Netlify that keeps deploys,
// drafts and the one live deploy the way the real API does, and a world that records what was asked of it.
const sha1 = (s: string | Buffer) => createHash("sha1").update(s).digest("hex");
type Files = Record<string, string>;   // path on the site -> SHA-1, as Netlify lists them
const fakeNetlify = (start: Record<string, string>) => {
  const blobs = new Map<string, string>(), deploys = new Map<string, { files: Files; draft: boolean; state: string; required: string[] }>();
  const calls: { method: string; args: any }[] = [], hooks: Record<string, () => void> = {};
  let published = "", next = 0;
  const fire = (name: string) => { const h = hooks[name]; if (h) { delete hooks[name]; h(); } };
  const land = (contents: Record<string, string>) => {   // a whole tree deploy going live (netlify deploy --prod)
    const files: Files = {};
    for (const [p, c] of Object.entries(contents)) { blobs.set(sha1(c), c); files[p] = sha1(c); }
    const id = `deploy${++next}`; deploys.set(id, { files, draft: false, state: "ready", required: [] }); published = id; return id;
  };
  const site = (a: any) => assert.equal(a?.site_id, P.SITE);
  const net = {
    calls, hooks, land, functions: [] as string[], ignoreRestore: false,
    live: () => published,
    forget: (content: string) => blobs.delete(sha1(content)),
    liveFile: (p: string) => { const s = deploys.get(published)!.files[p]; if (!s) throw new Error(`${p} answered 404.`); return blobs.get(s)!; },
    liveContents: () => Object.fromEntries(Object.entries(deploys.get(published)!.files).map(([p, s]) => [p, blobs.get(s)!])),
    cliDeploy: (dir: string) => {   // what scripts/public-page.mjs did before: `netlify deploy --prod --dir=dist`
      fire("deploy");
      const contents: Record<string, string> = {};
      const walk = (d: string, rel: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name), `${rel}/${e.name}`); else contents[`${rel}/${e.name}`] = readFileSync(join(d, e.name), "utf8"); } };
      walk(dir, ""); land(contents);
    },
    api: (method: string, a: any) => {
      calls.push({ method, args: a }); fire(method);
      switch (method) {
        case "getSite": site(a); return { id: P.SITE, published_deploy: { id: published } };
        case "listSiteFiles": site(a); return Object.entries(deploys.get(published)!.files).map(([p, s]) => ({ id: p, path: p, sha: s, mime_type: "text/plain", size: blobs.get(s)?.length ?? 0 }));
        case "getSiteDeploy": { site(a); const d = deploys.get(a.deploy_id)!; return { id: a.deploy_id, state: d.state, draft: d.draft, required: d.required, available_functions: a.deploy_id === published ? net.functions.map((name) => ({ n: name })) : [] }; }
        case "createSiteDeploy": {
          site(a);
          const files: Files = { ...a.body.files }, required = [...new Set(Object.values(files).filter((s) => !blobs.has(s)))];
          const id = `deploy${++next}`, d = { files, draft: a.body.draft === true, state: required.length ? "uploading" : "ready", required };
          deploys.set(id, d); if (d.state === "ready" && !d.draft) published = id;
          return { id, state: d.state, draft: d.draft, required };
        }
        case "uploadDeployFile": {
          const d = deploys.get(a.deploy_id)!, s = sha1(a.body);
          assert.ok(d.required.includes(s)); assert.equal(d.files["/" + decodeURI(a.path).replace(/^\//, "")], s);
          blobs.set(s, a.body); d.required = d.required.filter((x) => x !== s);
          if (!d.required.length) { d.state = "ready"; if (!d.draft) published = a.deploy_id; }   // a production deploy goes live by itself
          return { id: a.path };
        }
        case "restoreSiteDeploy": { site(a); const d = deploys.get(a.deploy_id)!; assert.equal(d.state, "ready"); if (!net.ignoreRestore) published = a.deploy_id; return { id: a.deploy_id }; }
        default: throw new Error(`the fake Netlify has no ${method}`);
      }
    },
  };
  land(start);
  return net;
};

const tree = mkdtempSync(join(tmpdir(), "master-publicpage-tree-"));
try {
  const oldVersion = '{"src":"aaaa1111","built":"2026-02-03T04:00:00.000Z"}\n', oldRelease = '{"version":"1.67"}\n';
  mkdirSync(join(tree, "dist/client/ps"), { recursive: true });
  writeFileSync(join(tree, "dist/client/version.json"), oldVersion);
  writeFileSync(join(tree, "dist/client/index.html"), "<p>site</p>");
  writeFileSync(join(tree, "dist/client/ps/release.json"), oldRelease);
  const asLive = { "/client/version.json": oldVersion, "/client/index.html": "<p>site</p>", "/client/ps/release.json": oldRelease, "/_redirects": "/client/* /client/index.html 200\n" };
  const newer = { "/client/version.json": '{"src":"bbbb2222","built":"2026-02-04T00:00:00.000Z"}\n', "/client/index.html": "<p>newer site</p>", "/client/ps/release.json": oldRelease, "/_redirects": "/client/* /client/index.html 200\n" };
  const made = (v: string, lines: string[]) => ({ format: 1, version: v, name: `V${v}`, keyword: "Name73", released: "2026-02-03T04:05:06Z", notes: lines, mac: { url: base + "PS.dmg", size: DMG.length, sha256: dmgSha, minMacOS: "13.0" }, history: [{ version: "1.67", notes: ["Old."] }] });
  const world = (over: Record<string, unknown> = {}, live: Record<string, string> = asLive) => {
    const calls: string[] = [], net = fakeNetlify(live);
    const deps = {
      latest: () => release(), note: (_r: unknown, f: string) => (f === "ps-update.json" ? envelope(note()) : phone), trust: () => trust, nameOf: () => "Name73",
      download: async (url: string, to: string) => { calls.push(`download ${url}`); writeFileSync(to, DMG); return { size: DMG.length, sha256: dmgSha }; },
      inspectDmg: (_f: string, t: unknown) => { calls.push("inspect"); assert.equal(t, trust); return inside; },
      stage: (v: string, assetsFile: string, outDir: string) => { calls.push(`stage ${v}`); const a = JSON.parse(readFileSync(assetsFile, "utf8")); assert.equal(a.mac.url, base + "PS.dmg"); writeFileSync(join(outDir, "release.json"), JSON.stringify(made(v, ["Approved line."]))); },
      liveVersion: async () => net.liveFile("/client/version.json"), liveRelease: async () => JSON.parse(net.liveFile("/client/ps/release.json")),
      api: (method: string, a: unknown) => { calls.push(`api ${method}`); return net.api(method, a); },
      deploy: (d: string) => { calls.push(`deploy ${d}`); net.cliDeploy(d); },   // only the code before the fix used this
      sleep: async () => {},
      log: (l: string) => calls.push(`log ${l}`), ...over,
    };
    return { deps, calls, net };
  };
  const untouched = () => {
    assert.equal(readFileSync(join(tree, "dist/client/index.html"), "utf8"), "<p>site</p>");
    assert.equal(readFileSync(join(tree, "dist/client/ps/release.json"), "utf8"), oldRelease);
  };
  const mutating = (w: ReturnType<typeof world>) => w.calls.filter((c) => /^deploy |api (createSiteDeploy|uploadDeployFile|restoreSiteDeploy)/.test(c));

  await ok("a dry run checks everything and writes or deploys nothing", async () => {
    const w = world();
    const r = await P.page({ version: V, dry: true, siteDir: tree }, w.deps);
    assert.equal(r.deployed, false); assert.equal(r.release.version, V);
    assert.deepEqual(w.calls.filter((c) => !c.startsWith("log")), [`download ${base}PS.dmg`, "inspect", "stage 1.73"]);
    untouched(); assert.ok(!existsSync(join(tree, "ps-release")));
    assert.match(w.calls.at(-1)!, /Dry run: the pages would show V1\.73 Name73, 1 approved lines, 1 earlier versions/);
  });

  await ok("with no version given it takes the newest published release, never the tree's own number", async () => {
    const w = world();
    assert.equal((await P.page({ dry: true, siteDir: tree }, w.deps)).version, V);
    await assert.rejects(() => P.page({ version: "1.74", dry: true, siteDir: tree }, w.deps), /newest published G Squad release is v1\.73, not v1\.74/);
    assert.deepEqual(w.calls.filter((c) => c.startsWith("download")).length, 1);   // the refused run downloaded nothing
  });

  await ok("--out writes the checked file there and deploys nothing", async () => {
    const w = world(), out = join(tree, "landing/src/release.json");
    const r = await P.page({ version: V, out, siteDir: tree }, w.deps);
    assert.equal(r.deployed, false);
    assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), made(V, ["Approved line."]));
    assert.deepEqual(mutating(w), []);
  });

  await ok("a download that is not the listed file, or an app that is not the signed build, stops before anything is staged", async () => {
    const w1 = world({ download: async (_u: string, to: string) => { writeFileSync(to, "other bytes"); return { size: 11, sha256: "00".repeat(32) }; } });
    await assert.rejects(() => P.page({ version: V, siteDir: tree }, w1.deps), /without signing in is not the file the release lists/);
    const w2 = world({ inspectDmg: () => ({ ...inside, build: "1" }) });
    await assert.rejects(() => P.page({ version: V, siteDir: tree }, w2.deps), /not the build the signed note names/);
    const w3 = world({ inspectDmg: () => { throw new Error("code object is not signed at all"); } });
    await assert.rejects(() => P.page({ version: V, siteDir: tree }, w3.deps), /not signed/);
    for (const w of [w1, w2, w3]) { assert.ok(!w.calls.some((c) => c.startsWith("stage"))); assert.deepEqual(mutating(w), []); }
  });

  await ok("it publishes the live deploy with only release.json changed, as a draft first, and reads the live file back", async () => {
    const w = world(), before = w.net.live();
    const r = await P.page({ version: V, siteDir: tree }, w.deps);
    assert.equal(r.deployed, true);
    assert.notEqual(w.net.live(), before);
    assert.deepEqual(w.net.liveContents(), { ...asLive, "/client/ps/release.json": JSON.stringify(made(V, ["Approved line."])) });
    const create = w.net.calls.find((c) => c.method === "createSiteDeploy")!;
    assert.equal(create.args.body.draft, true);   // never live by itself: only the promotion below publishes it
    assert.deepEqual(w.net.calls.filter((c) => c.method === "uploadDeployFile").map((c) => c.args.path), ["client/ps/release.json"]);
    const order = w.net.calls.map((c) => c.method), promote = order.indexOf("restoreSiteDeploy");
    assert.ok(promote > order.indexOf("uploadDeployFile") && order[promote - 1] === "getSite");   // the live identity is read again right before
    assert.equal(order.filter((m) => m === "restoreSiteDeploy").length, 1);
    assert.ok(!w.calls.some((c) => c.startsWith("deploy ")));   // the local tree is never deployed
    untouched();
    assert.deepEqual(JSON.parse(readFileSync(join(tree, "ps-release/release.json"), "utf8")), made(V, ["Approved line."]));   // the next site build carries it too
    assert.match(w.calls.at(-1)!, /The public pages now show V1\.73 Name73, 1 approved lines/);
  });

  // Review finding Medium 14: one version.json decided whether the whole local dist/ was deployed.
  await ok("a site hotfix that kept version.json stays live; only release.json changes", async () => {
    const hotfixed = { ...asLive, "/client/index.html": "<p>site, hotfixed</p>" };
    const w = world({}, hotfixed);
    await P.page({ version: V, siteDir: tree }, w.deps);
    assert.equal(w.net.liveFile("/client/index.html"), "<p>site, hotfixed</p>");
    assert.deepEqual(w.net.liveContents(), { ...hotfixed, "/client/ps/release.json": JSON.stringify(made(V, ["Approved line."])) });
  });

  await ok("a newer deploy that goes live while the step works is never replaced, whenever it lands", async () => {
    for (const at of ["listSiteFiles", "createSiteDeploy", "uploadDeployFile"]) {
      const w = world();
      w.net.hooks[at] = w.net.hooks.deploy = () => { if (w.net.live() === "deploy1") w.net.land(newer); };
      await assert.rejects(() => P.page({ version: V, siteDir: tree }, w.deps), /another deploy went live/, at);
      assert.deepEqual(w.net.liveContents(), newer, at);
      assert.ok(!w.net.calls.some((c) => c.method === "restoreSiteDeploy"), at);
      if (at === "listSiteFiles") assert.deepEqual(mutating(w), [], at);   // found before anything was made
    }
  });

  await ok("nothing is published when Netlify wants more than the one file, the live list does not match the live site, or the live deploy has functions", async () => {
    const w1 = world(); w1.net.forget("<p>site</p>");
    await assert.rejects(() => P.page({ version: V, siteDir: tree }, w1.deps), /asks for files of the live deploy/);
    const w2 = world({ liveVersion: async () => '{"src":"cccc3333"}\n' });
    await assert.rejects(() => P.page({ version: V, siteDir: tree }, w2.deps), /the live site and Netlify's file list disagree/);
    const w3 = world(); w3.net.functions = ["hello"];
    await assert.rejects(() => P.page({ version: V, siteDir: tree }, w3.deps), /has functions/);
    for (const w of [w1, w2, w3]) { assert.equal(w.net.live(), "deploy1"); assert.ok(!w.net.calls.some((c) => c.method === "restoreSiteDeploy")); }
    for (const w of [w2, w3]) assert.deepEqual(mutating(w), []);
  });

  await ok("a promotion that does not take, or a live file that still says the old version, is reported", async () => {
    const w = world(); w.net.ignoreRestore = true;
    await assert.rejects(() => P.page({ version: V, siteDir: tree }, w.deps), /did not publish the new deploy/);
    const s = world({ liveRelease: async () => ({ version: "1.67" }) });
    await assert.rejects(() => P.page({ version: V, siteDir: tree }, s.deps), /the live file still says V1\.67/);
  });

  await ok("a version with no yes for the website still goes out, saying so", async () => {
    const w = world({ stage: (v: string, _a: string, outDir: string) => writeFileSync(join(outDir, "release.json"), JSON.stringify(made(v, []))) });
    await P.page({ version: V, dry: true, siteDir: tree }, w.deps);
    assert.match(w.calls.at(-1)!, /no notes \(not approved by the developer for the website\)/);
  });
} finally { rmSync(tree, { recursive: true, force: true }); }

// ---------- wiring ----------
await ok("release.sh writes the pages after the shared release is verified, never before, and a failure does not undo the release", () => {
  const sh = read("scripts/release.sh");
  const shared = sh.indexOf("shared-release.mjs finish \"$VER_NOW\" \"$SHARED_PR\""), pageStep = sh.indexOf("step page node scripts/public-page.mjs \"$VER_NOW\"");
  assert.ok(shared > 0 && pageStep > shared);
  assert.ok(sh.indexOf("step deploy netlify deploy") < pageStep);
  assert.match(sh, /PAGE_RC=0/); assert.match(sh, /if \[ "\$PAGE_RC" -ne 0 \]; then exit "\$PAGE_RC"; fi/);
  assert.match(sh, /Send them again: node scripts\/public-page\.mjs \$VER_NOW/);
  // Master 1.90: the step runs only with PS_PUBLIC_PAGE=approved (default off), and nothing else calls the page script
  const gate = sh.indexOf('if [ "${PS_PUBLIC_PAGE:-}" = approved ]; then');
  assert.ok(gate > shared && gate < pageStep && sh.indexOf("fi", pageStep) > pageStep, "page step inside the approved gate");
  assert.equal(sh.split("node scripts/public-page.mjs \"$VER_NOW\"").length - 1, 1);
  // the old line still serves a tree with no own channel, and still never runs with one
  assert.match(sh, /\[ -n "\$OWN_URL" \] \|\| node scripts\/ps-public\.mjs stage ps-release \$GOSOK/);
});

await ok("the page step never deploys a local tree, only a draft of the live deploy promoted through the API, to the vault site; its real downloads do not sign in", () => {
  const src = read("scripts/public-page.mjs");
  assert.ok(!/"deploy", "--prod"|--dir=|netlify deploy/.test(src));
  assert.match(src, /execFileSync\("netlify", \["api", method, "--data"/);
  assert.match(src, /body: \{ files: plan\.files, draft: true \}/);
  assert.equal(P.SITE, read("scripts/release.sh").match(/^SITE=([0-9a-f-]+)$/m)![1]);
  assert.match(src, /credentials: "omit"/);
  assert.ok(!/Authorization|GH_TOKEN|GITHUB_TOKEN/.test(src));
  assert.match(src, /"-readonly", "-nobrowse", "-noautoopen"/);   // the image is never shown or opened
  assert.ok(!/\bopen\b.*\.app|spawn\(.*PS\.app/.test(src));
});

await ok("The developer's own approvals on record match the recorded words, and nothing else is in the file", () => {
  const site = JSON.parse(read("ps-layer/site-approvals.json")), all = JSON.parse(read("ps-public-approvals.json"));
  assert.deepEqual(Object.keys(site), ["1.87", "1.88"]);
  for (const [v, s] of Object.entries(site) as [string, { code: string; ref: string }][]) {
    assert.equal(s.code, all[v].code); assert.equal(code(v, all[v].notes), s.code); assert.ok(s.ref.length > 10);
  }
});

await ok("no long dashes in the new files", () => {
  for (const f of ["scripts/public-page.mjs", "ps-layer/site-approvals.json", "tests/publicpage.test.ts"]) assert.ok(!/[\u2013\u2014]/.test(read(f)), f);
  // ps-public.mjs keeps its two older checks that spell the dashes out; the lines added for 1.89 do not
  const added = read("scripts/ps-public.mjs").split("\n").filter((l) => /site|gsquad|Master 1\.89/i.test(l));
  assert.ok(added.length > 20 && !added.some((l) => /[\u2013\u2014]/.test(l)));
});

console.log(`\n${n} checks passed`);
