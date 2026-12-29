// The public pages' release.json, written again at every release (Master 1.89).
// cincee.com/ps-app-mac ("What's new", the version line, Download for Mac) and the vault's "Master app on your devices"
// read cincee.com/client/ps/release.json. With an own channel nothing wrote that file after V1.67 (release.sh skips
// its stage line), so the pages kept offering 1.67. This step writes it from what the public can really download:
//
//   node scripts/public-page.mjs [version] [--dry-run] [--out <file>] [--site-dir <dir>]
//
//   1. reads the NEWEST PUBLISHED G Squad release on GitHub. A version given must be that release (release.sh passes
//      the one it just made). Nothing is taken from this tree's version number, so a version that is not out yet can
//      never reach the pages.
//   2. checks it the way Master itself does: the update note's Ed25519 signature (the G Squad key in
//      ps-layer/gsquad-public.json), the note's name and channel, each file the note names against the release's
//      sizes and SHA-256, the phone note's signing certificate.
//   3. downloads PS.dmg WITHOUT signing in (what a visitor's browser gets), compares its size and SHA-256 with the
//      release, and looks inside it: mounted read only and hidden, never opened or run, taken down again at once. The
//      app in it must carry the G Squad signature and, for an app release, the build number of the signed note. The
//      minimum macOS on the page comes from that app.
//   4. hands those downloads to `ps-public.mjs stage --gsquad`, which adds the notes: only words the developer approved himself
//      for the website (ps-layer/site-approvals.json). No approval: the version shows with no notes.
//   5. puts the one file on the website without any local site build: a new deploy made from the LIVE deploy's own
//      file list and digests (Netlify API, read only for those) with only client/ps/release.json changed, made as a
//      draft, published only if the live deploy is still the one it was made from (read again right before), then
//      read back. A hotfix that kept version.json, or a newer deploy landing meanwhile, is never replaced.
//   --out <file>: write the checked release.json there instead of deploying (for the ps-landing build's own copy).
//   --site-dir <dir>: the tree whose ps-release/ gets the file too, for its next site build (default: the current folder).
//   --dry-run: every check, nothing written outside a temp folder, nothing deployed.
// A failure never undoes a release: the pages keep their last good file and the command can be run again.
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { copyFileSync, createWriteStream, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CHANNEL = "RedbyPS/ps";
export const SITE = "YOUR_NETLIFY_SITE_ID";
export const LIVE = "https://cincee.com/client";
const VERSION = /^\d{1,3}\.\d{2}$/;
const SHA = /^[0-9a-f]{64}$/;
const RELEASE_FILE = "/client/ps/release.json", VERSION_FILE = "/client/version.json";

const check = (ok, why) => { if (!ok) throw new Error(why); };
const payload = (envelope) => JSON.parse(Buffer.from(String(envelope?.signed || ""), "base64").toString("utf8"));
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const sha1 = (data) => createHash("sha1").update(data).digest("hex");
/** Where a file of this release may be downloaded from: only this release's own folder on the G Squad channel. */
export const downloadBase = (version) => `https://github.com/${CHANNEL}/releases/download/v${version}/`;

/** The newest published G Squad release, checked. Returns the signed note. Whoever made the release (the developer or a friend):
 *  the pages show every shared release. Throws with a plain reason on anything that does not add up. */
export function verifyRelease(release, envelope, phone, version, name, trust) {
  check(VERSION.test(String(version)), "No usable version.");
  check(release?.tag_name === `v${version}` && !release.draft && !release.prerelease, `the newest published G Squad release is ${release?.tag_name || "unknown"}, not v${version}.`);
  check(/^[A-Za-z0-9+/]{43}=$/.test(String(trust?.updatePublicKey || "")), "ps-layer/gsquad-public.json has no G Squad update key.");
  const pub = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(trust.updatePublicKey, "base64")]), format: "der", type: "spki" });
  let signed = false;
  try { signed = verify(null, Buffer.from(String(envelope?.signed || ""), "base64"), pub, Buffer.from(String(envelope?.sig || ""), "base64")); } catch { signed = false; }
  check(signed, "the update note's signature is wrong.");
  const note = payload(envelope);
  check(note.format === 1 && note.name === `V${version}` && note.channel === "gsquad" && note.shared === true, "the update note is not this shared version.");
  check(!name || note.keyword === name, `the update note is named ${JSON.stringify(note.keyword)}, this tree says ${JSON.stringify(name)}.`);
  const asset = (file) => release.assets?.find((a) => a.name === basename(String(file)) && a.state === "uploaded");
  for (const part of [note.app, note.web].filter(Boolean)) {
    const a = asset(part.file);
    check(a && a.size === part.size && SHA.test(String(part.sha256)) && a.digest === `sha256:${part.sha256}`, `the release file ${basename(String(part.file))} is missing or not the one the note names.`);
  }
  const dmg = asset("PS.dmg");
  check(dmg && dmg.size > 0 && /^sha256:[0-9a-f]{64}$/.test(String(dmg.digest)), "the Mac installer (PS.dmg) is missing from the release.");
  if (phone) {
    check(phone.versionName === note.name && (!phone.channel || phone.channel === "gsquad"), "the phone note is not this shared version.");
    check(SHA.test(String(trust.gosCertSha256 || "")) && phone.cert === trust.gosCertSha256, "the phone note names another signing certificate.");
    const apk = asset(phone.apk);
    check(apk && apk.size === phone.size && apk.digest === `sha256:${phone.sha256}`, "the phone app is missing or not the one its note names.");
  }
  return note;
}

/** What `ps-public.mjs stage --gsquad` takes: the downloads of this release, as the pages will link them. */
export function assetsOf(release, note, phone, version, dmg) {
  const base = downloadBase(version);
  const asset = (file) => release.assets.find((a) => a.name === file && a.state === "uploaded");
  const url = (a) => { check(a.browser_download_url === base + a.name, `unexpected download address for ${a.name}.`); return a.browser_download_url; };
  const d = asset("PS.dmg");
  check(dmg && dmg.size === d.size && `sha256:${dmg.sha256}` === d.digest, "the downloaded PS.dmg is not the file the release lists.");
  check(/^\d{1,2}\.\d{1,2}(\.\d{1,2})?$/.test(String(dmg.minMacOS)), "could not read the minimum macOS from the app.");
  if (note.app) check(String(dmg.build) === String(note.app.build) && dmg.version === version, "the app inside PS.dmg is not the build the signed note names.");
  const out = { version, released: release.published_at, mac: { url: url(d), size: d.size, sha256: dmg.sha256, minMacOS: String(dmg.minMacOS) } };
  const apk = phone && asset(phone.apk);
  if (apk) out.gos = { url: url(apk), size: apk.size, sha256: phone.sha256, minAndroid: "13" };
  return out;
}

/** The vault site's live deploy as Netlify names it. */
const liveId = (deps) => {
  const id = deps.api("getSite", { site_id: SITE })?.published_deploy?.id;
  check(typeof id === "string" && id.length > 0, "Netlify names no live deploy for the site.");
  return id;
};
/** The live deploy's files: path on the site to SHA-1, exactly as Netlify lists them. */
const liveFiles = (deps) => {
  const list = deps.api("listSiteFiles", { site_id: SITE }), files = {};
  check(Array.isArray(list) && list.length > 0, "Netlify lists no files for the live deploy.");
  for (const f of list) {
    const path = String(f?.path || "").replace(/^\/?/, "/");
    check(path.length > 1 && /^[0-9a-f]{40}$/.test(String(f?.sha)) && !(path in files), "Netlify's file list for the live deploy is not usable.");
    files[path] = f.sha;
  }
  return files;
};
const sameFiles = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/** The deploy to make: the live one, file for file, with release.json changed. Refuses if a deploy lands meanwhile. */
async function planDeploy(deps, sum) {
  const live = liveId(deps), dep = deps.api("getSiteDeploy", { site_id: SITE, deploy_id: live });
  check(!dep?.available_functions?.length && !dep?.function_schedules?.length, "the live deploy has functions, which this step cannot carry over, so nothing is published.");
  const files = liveFiles(deps);
  check(liveId(deps) === live, "another deploy went live while its file list was read, so nothing is published. Run it again.");
  check(VERSION_FILE in files && sha1(await deps.liveVersion()) === files[VERSION_FILE], "the live site and Netlify's file list disagree (client/version.json), so nothing is published.");
  return { live, files: { ...files, [RELEASE_FILE]: sum } };
}

async function untilReady(deps, id) {
  for (let i = 0; i < 90; i++) {
    const state = deps.api("getSiteDeploy", { site_id: SITE, deploy_id: id })?.state;
    if (state === "ready") return;
    check(!["error", "rejected"].includes(state), `Netlify could not prepare the new deploy (${state}). Nothing was published.`);
    await deps.sleep(2000);
  }
  throw new Error("Netlify did not finish the new deploy in 3 minutes. Nothing was published.");
}

// ---- the real world (replaced by fakes in tests/publicpage.test.ts) ----
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", timeout: 45_000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
const text = async (url) => { const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) }); check(r.ok, `${url} answered ${r.status}.`); return r.text(); };
export const real = {
  latest: () => JSON.parse(gh("api", `repos/${CHANNEL}/releases/latest`)),
  note: (release, file) => { const id = release.assets?.find((a) => a.name === file)?.id; return id ? JSON.parse(gh("api", "-H", "Accept: application/octet-stream", `repos/${CHANNEL}/releases/assets/${id}`)) : null; },
  trust: () => JSON.parse(readFileSync(join(ROOT, "ps-layer/gsquad-public.json"), "utf8")),
  nameOf: (version) => String((JSON.parse(readFileSync(join(ROOT, "ps-version.json"), "utf8")).names || {})[version] || ""),
  /** No sign in, no cookies: exactly what a visitor's browser is given. */
  download: async (url, to) => {
    const r = await fetch(url, { redirect: "follow", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(600_000) });
    check(r.ok && r.body, `${url} answered ${r.status} without signing in.`);
    await pipeline(Readable.fromWeb(r.body), createWriteStream(to));
    return { size: statSync(to).size, sha256: sha256(to) };
  },
  /** Looks inside the image without opening anything: read only, hidden from the Finder, never run, detached at once. */
  inspectDmg: (file, trust) => {
    check(process.platform === "darwin", "PS.dmg can only be checked on a Mac.");
    check(/^[0-9a-f]{40}$/.test(String(trust.macCertSha1 || "")), "ps-layer/gsquad-public.json has no G Squad certificate.");
    const mnt = mkdtempSync(join(tmpdir(), "master-page-dmg-"));
    const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", timeout: 180_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
    try {
      run("hdiutil", ["attach", file, "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mnt, "-quiet"]);
      const apps = readdirSync(mnt).filter((n) => n.endsWith(".app"));
      check(apps.length === 1, "PS.dmg does not hold exactly one app.");
      const app = join(mnt, apps[0]), plist = (key) => run("plutil", ["-extract", key, "raw", join(app, "Contents/Info.plist")]);
      run("codesign", ["--verify", "--deep", "--strict", `-R=identifier "com.cincee.ps" and certificate root = H"${trust.macCertSha1}"`, app]);
      return { version: plist("CFBundleShortVersionString"), build: plist("CFBundleVersion"), minMacOS: plist("LSMinimumSystemVersion") };
    } finally {
      try { run("hdiutil", ["detach", mnt, "-quiet"]); } catch { try { run("hdiutil", ["detach", mnt, "-force", "-quiet"]); } catch { /* nothing was attached */ } }
      rmSync(mnt, { recursive: true, force: true });
    }
  },
  stage: (version, assetsFile, outDir) => execFileSync(process.execPath, [join(ROOT, "scripts/ps-public.mjs"), "stage", outDir, "--gsquad", assetsFile], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, PS_PUBLIC_VERSION: version } }),
  liveVersion: () => text(`${LIVE}/version.json`),
  liveRelease: async () => JSON.parse(await text(`${LIVE}/ps/release.json`)),
  /** One Netlify API call through the signed in CLI (`netlify api`), answer parsed. */
  api: (method, data) => JSON.parse(execFileSync("netlify", ["api", method, "--data", JSON.stringify(data)], { encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 })),
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  log: (line) => console.log(line),
};

/** The whole step. `deps` is `real` in a release; tests hand in fakes. Returns what it did. */
export async function page({ version = "", dry = false, out = "", siteDir = process.cwd() } = {}, deps = real) {
  const release = deps.latest();
  const v = version || String(release?.tag_name || "").replace(/^v/, "");
  check(VERSION.test(v), "the newest G Squad release has no usable version.");
  const trust = deps.trust(), envelope = deps.note(release, "ps-update.json"), phone = deps.note(release, "gos-version.json");
  check(envelope, "the release has no update note (ps-update.json).");
  const note = verifyRelease(release, envelope, phone, v, deps.nameOf(v), trust);

  const tmp = mkdtempSync(join(tmpdir(), "master-page-"));
  try {
    const file = join(tmp, "PS.dmg");
    const got = await deps.download(downloadBase(v) + "PS.dmg", file);
    const listed = release.assets.find((a) => a.name === "PS.dmg");
    check(got.size === listed.size && `sha256:${got.sha256}` === listed.digest, "PS.dmg downloaded without signing in is not the file the release lists.");
    const assets = assetsOf(release, note, phone, v, { ...got, ...deps.inspectDmg(file, trust) });
    writeFileSync(join(tmp, "assets.json"), JSON.stringify(assets));
    deps.log(`Checked: V${v} ${note.keyword || ""}, PS.dmg ${assets.mac.size} bytes, SHA-256 ${assets.mac.sha256}, macOS ${assets.mac.minMacOS} or newer.`);

    // The notes are added by ps-public.mjs (the developer's own approvals only). Staged in the temp folder first.
    mkdirSync(join(tmp, "stage"));
    deps.stage(v, join(tmp, "assets.json"), join(tmp, "stage"));
    const staged = join(tmp, "stage/release.json"), r = JSON.parse(readFileSync(staged, "utf8"));
    check(r.version === v && r.mac?.url === assets.mac.url && r.mac.sha256 === assets.mac.sha256 && Array.isArray(r.notes), "the staged release.json is not this release.");
    const said = `V${v}${r.keyword ? " " + r.keyword : ""}, ${r.notes.length ? `${r.notes.length} approved lines` : "no notes (not approved by the developer for the website)"}, ${(r.history || []).length} earlier versions`;
    if (dry) { deps.log(`Dry run: the pages would show ${said}. Nothing was written or deployed.`); return { version: v, release: r, deployed: false }; }
    if (out) {
      mkdirSync(dirname(resolve(out)), { recursive: true });
      copyFileSync(staged, resolve(out));
      deps.log(`Wrote ${out}: ${said}.`);
      return { version: v, release: r, deployed: false };
    }

    // Only ever the deploy that is live right now with this one file changed, built from its own file list, never
    // from a local site build: a hotfix that kept version.json stays. Made as a draft and published only if the live
    // deploy is still the one it was made from, so a newer deploy that landed meanwhile is never replaced.
    const body = readFileSync(staged, "utf8"), sum = sha1(body), plan = await planDeploy(deps, sum);
    mkdirSync(join(siteDir, "ps-release"), { recursive: true });
    copyFileSync(staged, join(siteDir, "ps-release/release.json"));
    const made = deps.api("createSiteDeploy", { site_id: SITE, title: "release.json for the public pages", body: { files: plan.files, draft: true } });
    check(typeof made?.id === "string" && made.id !== plan.live, "Netlify did not make the new deploy.");
    const need = [...new Set(made.required || [])];
    check(need.every((h) => h === sum), "Netlify asks for files of the live deploy that it no longer has, so nothing is published.");
    if (need.length) deps.api("uploadDeployFile", { deploy_id: made.id, path: encodeURI(RELEASE_FILE.slice(1)), body });
    await untilReady(deps, made.id);
    check(liveId(deps) === plan.live, "another deploy went live while this one was prepared, so it is not published (it stays a draft). Run it again.");
    deps.api("restoreSiteDeploy", { site_id: SITE, deploy_id: made.id });
    check(liveId(deps) === made.id, "Netlify did not publish the new deploy. Check the live site.");
    check(sameFiles(liveFiles(deps), plan.files), "the live deploy's files are not the planned ones. Check the live site.");
    const now = await deps.liveRelease();
    check(now.version === v && now.mac?.sha256 === assets.mac.sha256, `the live file still says V${now.version}.`);
    deps.log(`The public pages now show ${said}.`);
    return { version: v, release: r, deployed: true };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const args = process.argv.slice(2), opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] || "" : ""; };
  const version = args.find((a) => VERSION.test(a)) || "";
  try {
    const flags = args.filter((a) => a.startsWith("--"));
    check(flags.every((f) => ["--dry-run", "--out", "--site-dir"].includes(f)), "use: public-page.mjs [version] [--dry-run] [--out <file>] [--site-dir <dir>]");
    await page({ version, dry: args.includes("--dry-run"), out: opt("--out"), siteDir: opt("--site-dir") || process.cwd() });
  } catch (e) {
    console.error(`Public pages not updated: ${e.message}`);
    process.exitCode = 1;
  }
}
