// Public Master: the version and patch notes the download pages read, and the developer's approval of the words.
// Patch notes are public copy (Rule Zero): they go out only after the developer said yes in chat to the EXACT
// words. The words live in ps-notes.json, per version, either English only or both languages:
//   {"1.11": ["one sentence", "another"]}   or   {"1.11": {"en": ["..."], "ru": ["..."]}}
// The developer's yes is recorded in ps-public-approvals.json as a code (SHA-256) of exactly those words, both
// languages together. Change one character in either and the approval no longer counts.
//
//   node scripts/ps-public.mjs show              the current version's notes, exactly, and their code
//   node scripts/ps-public.mjs approve <code>    ONLY after the developer said yes to those exact words in chat
//   node scripts/ps-public.mjs approved          exit 0 when the current notes are approved
//   node scripts/ps-public.mjs notes-text        the approved English notes as plain lines (else nothing)
//   node scripts/ps-public.mjs whatsnew          the What's new panel's JSON for the current version (V1.36):
//        {"format":1,"version","keyword","notes":[...],"code","by"?,"shared"?}, notes and code empty unless the developer approved
//        exactly these words. vite.config.ts bundles it into every build (website, MASTER_MAC, phone), so the
//        panel can only ever show approved words and needs no network.
//   node scripts/ps-public.mjs history-json     the approved notes of the earlier versions (V1.52, last 20, newest first) as
//        [{"version","keyword","notes":[...],"by"?,"shared"?}]: the Mac's signed note and the phone's version.json carry them so an update
//        across several versions shows what every skipped version changed. Only words the developer approved (never private notes).
//   node scripts/ps-public.mjs stage <ps-release> [gos-release]
//        writes <ps-release>/release.json for the download pages (cincee.com/client/ps/release.json).
//        Not approved: the version and downloads are there, the notes are empty. Never anything else.
//   node scripts/ps-public.mjs stage <ps-release> --gsquad <assets.json>      (Master 1.89, scripts/public-page.mjs)
//        the same file for a tree with an own channel: the Mac and phone downloads come from the VERIFIED G Squad
//        release ({version, released, mac, gos?}), never from this tree's private build.
//   node scripts/ps-public.mjs approve-site <version> <code> <where the developer's yes is recorded>
//        ONLY after the developer himself said yes to exactly the recorded words of that version (see "The website's own gate").
//   node scripts/ps-public.mjs site              what the public pages would list today, version by version
//
// release.json (agreed with ps-landing, 27 Oct 2026; every key after notes is optional):
// { format: 1, version, name, keyword, released, notes: [strings], notes_ru?: [strings], by?, shared?,
//   mac?: { url, size, sha256, minMacOS }, gos?: { url, size, sha256, minAndroid },
//   history?: [{ version, name, keyword, released, notes, notes_ru?, by?, shared? }] (approved ones, newest first, up to 20) }
// Old pages and builds read only the keys they know (version, notes, ...), so history never breaks them.
//
// Who made it (V1.58, multiple developers): every output also carries "by" (the maker's profile name: "red", "jan",
// "gsquad" for the shared build) and "shared" (true: everyone's G Squad build gets it; false: only the maker's own
// build). They come from the version's entry in ps-notes.json when it says so ({"en": [...], "by": "jan",
// "shared": false}), else from ps-version.json ("made", written by scripts/ps-version.mjs bump or claim). Versions
// from before V1.58 have neither: every reader shows them exactly as before. Not part of the approval code (they are
// not words), so every earlier approval stays valid. A private release is never in anything public: the public
// history (history-json, release.json) leaves every private version out, release.json is never staged for one,
// and a build's own What's new lists only its maker's own private versions, never anyone else's.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const notesFile = join(root, "ps-notes.json"), okFile = join(root, "ps-public-approvals.json");
const read = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const versions = read(join(root, "ps-version.json"), {});
// Master 1.89: the public pages are staged for the version that is really OUT (scripts/public-page.mjs reads it from the
// newest published G Squad release and passes it here), which is not always this tree's own number. Only the two
// website commands take it; every build output keeps using ps-version.json.
const SITE_CMD = process.argv[2] === "stage" || process.argv[2] === "site";
const version = SITE_CMD && /^\d{1,3}\.\d{1,3}$/.test(process.env.PS_PUBLIC_VERSION || "") ? process.env.PS_PUBLIC_VERSION : versions.version;
const kw = (versions.names || {})[version] || "";
const BY = /^[a-z][a-z0-9-]{0,30}$/;
/** {by, shared} of a version, or null (versions before V1.58). The notes entry wins over ps-version.json. */
function madeOf(v, entry) {
  const e = entry && !Array.isArray(entry) && typeof entry === "object" ? entry : null;
  if (e && typeof e.by === "string" && BY.test(e.by)) return { by: e.by, shared: e.shared !== false };
  const m = (versions.made || {})[v];
  return m && typeof m.by === "string" && BY.test(m.by) ? { by: m.by, shared: m.shared !== false } : null;
}
const madeKeys = (m) => (m ? { by: m.by, shared: m.shared } : {});

/** The words, cleaned the one way they will be shown: plain strings, trimmed. */
function clean(n) { return Array.isArray(n) ? n.filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim()) : []; }
function notes() {
  const n = (read(notesFile, {}) || {})[version];
  const made = madeOf(version, n);
  return Array.isArray(n) ? { en: clean(n), ru: [], made } : { en: clean(n?.en), ru: clean(n?.ru), made };
}
const code = (n) => createHash("sha256").update(JSON.stringify({ version, notes: n.en, ru: n.ru })).digest("hex").slice(0, 12);
function approved() {
  const n = notes();
  if (!n.en.length) return false;
  return read(okFile, {})[version]?.code === code(n);
}
/** The developer bans long dashes; the pages show text, never HTML. */
function bad(n) {
  return [...n.en, ...n.ru].flatMap((s) => [/[–—]/.test(s) ? `a long dash in: ${s}` : null, /[<>]/.test(s) ? `HTML in: ${s}` : null]).filter(Boolean);
}

/** Earlier versions' approved notes (V1.52): only what the developer approved word for word (ps-public-approvals.json keeps the
 *  words), checked again like the current notes (no long dashes, no HTML, plain strings), older than the current
 *  version only, newest first, at most 20. The developer's private notes live in their own file, which this script never reads (tests/privatenotes.test.ts); the
 *  approvals file holds only what the developer approved as public words. */
/** Master 1.87 (the developer, 9 Dec 2026): ps-version.json "listFrom" is the oldest version an update ever lists. 1.85 and 1.86
 *  advertised Plan Today, Map time blocks, Resume with Context and Pinned smart views, which 1.87 keeps off until switched
 *  on, so listFrom "1.87" means an update from 1.85 or 1.86 shows only the 1.87 notes: the panel, the Mac and phone update
 *  cards and Jan's builds all take their history from here. No listFrom: no floor. */
const HISTORY_FROM = /^\d{1,3}\.\d{1,3}$/.test(String(versions.listFrom || "")) ? String(versions.listFrom) : "0.0";
const HISTORY_MAX = 20;   // 1.36 to 1.52 is 16 approved versions, so 20 still reaches V1.36 (the first with approved notes) until about V1.57
/** A version's name as it is now: ps-version.json names win over the keyword typed at approval time (V1.43 was approved
 *  as "Truth" and renamed "Mystery"). Only the name, never the approved words. */
const kwOf = (p) => (versions.names || {})[p.v] || p.a.keyword || "";
function past() {
  const num = (v) => { const [a, b] = String(v).split(".").map(Number); return a * 1000 + b; };
  return Object.entries(read(okFile, {}))
    .filter(([v, a]) => /^\d{1,3}\.\d{1,3}$/.test(v) && v !== version && num(v) >= num(HISTORY_FROM) && (!version || num(v) < num(version)) && a && Array.isArray(a.notes) && a.notes.length)
    .map(([v, a]) => ({ v, a, en: clean(a.notes), ru: clean(a.notes_ru), made: madeOf(v, a) }))
    .filter((p) => p.en.length === p.a.notes.length && !bad({ en: p.en, ru: p.ru }).length)
    .sort((x, y) => num(y.v) - num(x.v)).slice(0, HISTORY_MAX);
}
/** The earlier versions a view may list. `mine`: the maker of the build being made when it is a PRIVATE build (its own
 *  private versions may show there); null for anything public, which never lists a private version. Someone else's
 *  private version is never listed anywhere: it moved the number, it brought nothing to this build. */
function pastFor(mine) {
  return past().filter((p) => !p.made || p.made.shared || (mine && p.made.by === mine));
}
/** The maker whose private versions this build may list: only when the build itself is a private one. */
const privateMaker = () => { const m = notes().made; return m && !m.shared ? m.by : null; };

// ---- The website's own gate (Master 1.89) ----
// The public pages (cincee.com/ps-app-mac and the vault's "Master app on your devices") stopped at V1.67: with an own channel
// nothing wrote release.json any more. From 1.68 on the approvals file also holds words the developer did not approve himself (a
// friend's own release notes, notes written under a standing OK), which is fine for update cards and wrong for his public
// page. So a version from 1.68 on shows its notes on the website only when ps-layer/site-approvals.json holds the SAME
// code as its recorded words: one changed character in either file and the notes drop out (the version and its download
// so nobody else's release can add an approval. 1.67 and older were on the page before this gate and stay as they are.
const siteFile = join(root, "ps-layer/site-approvals.json");
const SITE_GATE_FROM = "1.68";
const numV = (v) => { const [a, b] = String(v).split(".").map(Number); return a * 1000 + b; };
const codeOf = (v, en, ru) => createHash("sha256").update(JSON.stringify({ version: v, notes: en, ru })).digest("hex").slice(0, 12);
/** May the website show this version's recorded notes? Up to 1.67: as before the gate. From 1.68: only when the recorded
 *  words are intact (their code still fits) and the developer's own yes to exactly that code is on record. */
function siteOk(v, a) {
  if (!a || !Array.isArray(a.notes) || !a.notes.length) return false;
  if (numV(v) < numV(SITE_GATE_FROM)) return true;
  return codeOf(v, clean(a.notes), clean(a.notes_ru)) === a.code && read(siteFile, {})[v]?.code === a.code;
}
/** Earlier versions for the website: shared ones only, the gate above, newest first, at most 20. No listFrom floor: that
 *  floor is for update cards (what an update lists), and with it the page's "Earlier versions" would empty out. */
function pastSite() {
  return Object.entries(read(okFile, {}))
    .filter(([v, a]) => /^\d{1,3}\.\d{1,3}$/.test(v) && v !== version && (!version || numV(v) < numV(version)) && siteOk(v, a))
    .map(([v, a]) => ({ v, a, en: clean(a.notes), ru: clean(a.notes_ru), made: madeOf(v, a) }))
    .filter((p) => p.en.length === p.a.notes.length && !bad({ en: p.en, ru: p.ru }).length && (!p.made || p.made.shared))
    .sort((x, y) => numV(y.v) - numV(x.v)).slice(0, HISTORY_MAX);
}

const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const size = (f) => readFileSync(f).length;

const [cmd, a1, a2, a3] = process.argv.slice(2);
if (cmd === "show") {
  const n = notes();
  if (!n.en.length) { console.log(`Master V${version}: no patch notes in ps-notes.json yet.`); process.exit(1); }
  console.log(`Master V${version}${kw ? " · " + kw : ""}: the exact patch notes that would go public\n(download pages, the phone and Mac update cards, and the What's new panel after an update)\n`);
  n.en.forEach((s) => console.log(`  - ${s}`));
  if (n.ru.length) { console.log("\n  Russian:"); n.ru.forEach((s) => console.log(`  - ${s}`)); }
  const b = bad(n);
  if (b.length) { console.log(`\nFix first: ${b.join("; ")}`); process.exit(1); }
  if (n.en.length < 3 || n.en.length > 9) console.log(`\nNote: the What's new panel in Master is made for 3 to 9 points (these are ${n.en.length}; it shows the first 9).`);
  console.log(`\nCode: ${code(n)}${approved() ? " (already approved)" : ""}`);
  console.log("Show the developer these exact words in chat. Only after his yes: node scripts/ps-public.mjs approve " + code(n));
} else if (cmd === "approve") {
  const n = notes();
  if (!n.en.length || a1 !== code(n) || bad(n).length) { console.error("That code is not the current notes' code (or they need fixing). Nothing recorded."); process.exit(1); }
  const ok = read(okFile, {});
  ok[version] = { code: a1, at: new Date().toISOString(), keyword: kw, notes: n.en, ...(n.ru.length ? { notes_ru: n.ru } : {}), ...madeKeys(n.made) };
  writeFileSync(okFile, JSON.stringify(ok, null, 1) + "\n");
  console.log(`Recorded: the developer approved the V${version} notes (${a1}).`);
} else if (cmd === "approved") {
  process.exit(approved() ? 0 : 1);
} else if (cmd === "notes-text") {
  if (approved()) process.stdout.write(notes().en.join("\n"));
} else if (cmd === "whatsnew") {
  // Fails closed: anything not approved, or anything the pages may not show, gives no notes at all.
  const ok = approved(), n = notes();
  const show = ok && !bad(n).length ? n.en : [];
  process.stdout.write(JSON.stringify({ format: 1, version: version || "", keyword: kw, notes: show, code: show.length ? code(n) : "", ...madeKeys(n.made),
    history: pastFor(privateMaker()).map((p) => ({ version: p.v, keyword: kwOf(p), notes: p.en, ...madeKeys(p.made) })) }) + "\n");
} else if (cmd === "history-json") {
  process.stdout.write(JSON.stringify(pastFor(privateMaker()).map((p) => ({ version: p.v, keyword: kwOf(p), notes: p.en, ...madeKeys(p.made) }))));
} else if (cmd === "stage") {
  const out = a1, fromGsquad = a2 === "--gsquad", gos = fromGsquad ? null : a2;
  if (!out || !existsSync(out)) { console.error("stage needs the ps-release folder"); process.exit(1); }
  // Master 1.89: the notes also need the developer's own yes for the website (siteOk above); else the version shows with no notes.
  const n = notes(), ok = approved() && siteOk(version, read(okFile, {})[version]);
  // --gsquad: the downloads of the verified G Squad release (scripts/public-page.mjs), never this tree's own build.
  const gs = fromGsquad ? read(a3, null) : null;
  if (fromGsquad && (!gs || gs.version !== version || typeof gs.mac?.url !== "string" || !/^https:\/\//.test(gs.mac.url) || !/^[0-9a-f]{64}$/.test(gs.mac.sha256 || "") || !Number.isInteger(gs.mac.size))) {
    console.error(`ps-public: stage --gsquad needs the verified G Squad downloads of V${version}. Nothing written.`); process.exit(1);
  }
  if (n.made && !n.made.shared) { console.error(`ps-public: V${version} is a private release; release.json is for the public pages only. Nothing written.`); process.exit(1); }
  const r = { format: 1, version, name: `V${version}`, keyword: kw, released: new Date().toISOString(), notes: ok ? n.en : [], ...madeKeys(n.made) };
  if (ok && n.ru.length) r.notes_ru = n.ru;
  if (gs) { if (typeof gs.released === "string" && !isNaN(Date.parse(gs.released))) r.released = gs.released; r.mac = gs.mac; if (gs.gos) r.gos = gs.gos; }
  const dmg = join(out, "PS.dmg");
  // V1.51: the link names its version (?v=1.51). Netlify sends PS.dmg as no-cache, but Cloudflare in front of cincee.com
  // answers it with max-age=14400, so a browser that fetched the plain link in the last 4 hours could be handed the
  // previous release's DMG, which then has to update once more. A new address per release is never in any cache.
  // The pages that read release.json (ps-app-mac, MasterDownloads.tsx) resolve it with new URL(), query and all.
  if (!gs && existsSync(dmg)) r.mac = { url: `/client/ps/PS.dmg?v=${encodeURIComponent(version || "")}`, size: size(dmg), sha256: sha(dmg), minMacOS: "13.0" };
  const gv = !gs && gos && read(join(gos, "version.json"), null);
  if (gv && (!gv.channel || gv.channel === "gsquad") && /^ps-gos-[0-9]+\.[0-9]+(-b[0-9]+)?\.apk$/.test(gv.apk) && existsSync(join(gos, gv.apk))) r.gos = { url: `https://github.com/RedbyPS/ps/releases/download/v${version}/${gv.apk}`, size: gv.size, sha256: gv.sha256, minAndroid: "13" };
  // Earlier releases: only the ones the developer approved, with the words he approved, newest first (the website's gate).
  const hist = pastSite().map((p) => ({ version: p.v, name: `V${p.v}`, keyword: kwOf(p), released: p.a.at, notes: p.en, ...(p.ru.length ? { notes_ru: p.ru } : {}), ...madeKeys(p.made) }));
  if (hist.length) r.history = hist;
  writeFileSync(join(out, ".release.json.part"), JSON.stringify(r, null, 1) + "\n");
  renameSync(join(out, ".release.json.part"), join(out, "release.json"));
  console.log(`ps-public: release.json for V${version}${r.notes.length ? " with the developer's approved notes" : " with no notes (not approved yet)"}`);
} else if (cmd === "approve-site") {
  // approve-site <version> <code> <where the developer's yes is recorded>: his own yes to the recorded words, for the website.
  const v = a1, rec = read(okFile, {})[v], ref = String(a3 || "").trim();
  if (!/^\d{1,3}\.\d{1,3}$/.test(v || "") || !rec || !Array.isArray(rec.notes) || !rec.notes.length) { console.error(`No recorded notes for V${v}. Nothing recorded.`); process.exit(1); }
  if (a2 !== rec.code || codeOf(v, clean(rec.notes), clean(rec.notes_ru)) !== rec.code) { console.error("That code is not the code of the recorded words of that version. Nothing recorded."); process.exit(1); }
  if (!ref || /[\u2013\u2014<>]/.test(ref)) { console.error("Say where the developer's yes is recorded (a notes file or a message id). Nothing recorded."); process.exit(1); }
  const site = read(siteFile, {});
  site[v] = { code: rec.code, at: new Date().toISOString(), ref };
  writeFileSync(siteFile, JSON.stringify(Object.fromEntries(Object.entries(site).sort((x, y) => numV(x[0]) - numV(y[0]))), null, 1) + "\n");
  console.log(`Recorded: the developer approved the V${v} notes for the website (${rec.code}, ${ref}).`);
} else if (cmd === "site") {
  const all = read(okFile, {}), now = all[version];
  console.log(`The public pages, as a release of V${version} would write them:\n`);
  console.log(`  V${version}${kw ? " · " + kw : ""}: ${approved() && siteOk(version, now) ? `${notes().en.length} lines` : "no notes (not approved by the developer for the website, or changed since)"}`);
  for (const p of pastSite()) console.log(`  V${p.v}${kwOf(p) ? " · " + kwOf(p) : ""}: ${p.en.length} lines`);
  const off = Object.keys(all).filter((v) => /^\d{1,3}\.\d{1,3}$/.test(v) && numV(v) >= numV(SITE_GATE_FROM) && numV(v) < numV(version) && !siteOk(v, all[v])).sort((x, y) => numV(y) - numV(x));
  if (off.length) console.log(`\nRecorded but not shown (no yes from the developer for the website): ${off.map((v) => "V" + v).join(", ")}`);
} else {
  console.error("usage: ps-public.mjs show | approve <code> | approved | notes-text | whatsnew | history-json | stage <ps-release> [gos-release | --gsquad <assets.json>] | approve-site <version> <code> <ref> | site");
  process.exit(2);
}
