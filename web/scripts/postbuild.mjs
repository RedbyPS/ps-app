// Writes Netlify routing and security headers at the deploy root (dist/).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { approved as masterDownloadApproved, files as masterDownloadFiles } from "./ps-download.mjs";
import { ownChannelOf, phoneNote, PHONE_NOTE } from "./own-channel.mjs";

const SB = "https://mxusokxekkecebwqgeru.supabase.co";
// G Squad hub (V1.40): the website reaches only its chat (src/squad/chathub.ts); every call is signed, nothing secret.
const SQUAD_HUB = "https://zxhvchchfrkfqxuyorqo.supabase.co";
// V1.57: the website's "New version" look reads web-version.json from the public Master repo on GitHub, not cincee.com
// (src/core/webupdate.ts WEB_CHANNEL). Only that host, nothing else on GitHub runs or loads.
const GH_RAW = "https://raw.githubusercontent.com";
const csp = [
  "default-src 'self'",
  // Master 1.80: 'wasm-unsafe-eval' lets this site's own WebAssembly run (the Gym scan label reader on the iPhone web app,
  // src/fitness/webocr.ts, from /client/ocr/). It allows compiling WebAssembly only: script eval stays blocked, and
  // scripts still come from this site alone.
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  // G Squad GIFs (Master 1.63): pictures only, from GIPHY's media servers (media*.giphy.com, i.giphy.com); no script, no frame, no connection.
  "img-src 'self' data: blob: https://*.giphy.com",
  `connect-src 'self' ${SB} ${SB.replace("https", "wss")} ${SQUAD_HUB} ${GH_RAW}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  // Only the Goals "How it works" video (privacy friendly YouTube host), only once its pop-up opens.
  "frame-src blob: https://www.youtube-nocookie.com",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "upgrade-insecure-requests",
].join("; ");

// G Squad, the mobile web app (cincee.com/todolist-mobile, src/mobile/): the same strict policy, except that it may
// talk to any Supabase project, because each G Squad friend's list lives in their OWN project (linked on the phone,
// src/mobile/link.ts). Only scripts from this site still run. The website's policy above stays locked to the developer's.
const MOBILE_SB = "https://*.supabase.co";
const mobileCsp = csp.replace(`connect-src 'self' ${SB} ${SB.replace("https", "wss")}`, `connect-src 'self' ${MOBILE_SB} ${MOBILE_SB.replace("https", "wss")}`);
if (mobileCsp === csp) throw new Error("postbuild: the mobile CSP did not change connect-src");

// Each path gets exactly one policy (a path that matched two rules would get both, and the stricter would block).
writeFileSync("dist/_headers", `/
  Content-Security-Policy: ${csp}

/client/*
  Content-Security-Policy: ${csp}

/campaigns
  Content-Security-Policy: ${csp}

/campaigns/*
  Content-Security-Policy: ${csp}

/todolist-mobile
  Content-Security-Policy: ${mobileCsp}

/todolist-mobile/*
  Content-Security-Policy: ${mobileCsp}

/todolist-mobile/sw.js
  Cache-Control: no-store, max-age=0
  Service-Worker-Allowed: /todolist-mobile/

/todolist-mobile/manifest.webmanifest
  Content-Type: application/manifest+json

/*
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  Cross-Origin-Opener-Policy: same-origin
  X-Robots-Tag: noindex, nofollow, noarchive
  Cache-Control: no-cache

/client/assets/*
  Cache-Control: public, max-age=31536000, immutable

/client/sw.js
  Cache-Control: no-store, max-age=0
  Service-Worker-Allowed: /client/

/client/gos/*
  X-Robots-Tag: noindex, nofollow, noarchive, nosnippet
  Cache-Control: no-cache

/client/gos/*.apk
  Content-Type: application/vnd.android.package-archive
  Content-Disposition: attachment

/client/ps/*
  X-Robots-Tag: noindex, nofollow, noarchive, nosnippet
  Cache-Control: no-cache

/client/ps/*.dmg
  Content-Type: application/x-apple-diskimage
  Content-Disposition: attachment; filename="PS.dmg"

/client/ps/updates/*
  Content-Type: application/zip
  Cache-Control: public, max-age=31536000, immutable

/client/ps/install.sh
  Content-Type: text/plain; charset=utf-8

/client/ps/ps-verify.js
  Content-Type: text/plain; charset=utf-8

/client/build/*
  X-Robots-Tag: noindex, nofollow, noarchive, nosnippet
  Cache-Control: no-cache
`);

// The generic legacy route is shared by all pre-1.57 phones. Its last public APK
// with their original certificate is 1.67. Never mirror a personal APK there.
const legacyPhoneRelease = "https://github.com/RedbyPS/ps/releases/download/v1.67";
const legacyPhoneDir = "dist/client/gos";
if (existsSync(legacyPhoneDir)) {
  for (const file of readdirSync(legacyPhoneDir)) {
    if (file === "version.json" || /^ps-gos-.*\.apk$/i.test(file)) rmSync(`${legacyPhoneDir}/${file}`);
  }
}

// Public Master for the Mac (27 Oct 2026): PS.dmg, the signed update channel Master reads
// (ps-update.json + updates/*.zip) and release.json for the download pages, all at the unlisted
// cincee.com/client/ps/. ps-mac/release/publish.sh (PS_RELEASE_OUT) and scripts/ps-public.mjs stage
// them in ps-release/ (gitignored), after release/audit.py found nothing of the developer's in them.
if (existsSync("ps-release/ps-update.json")) {
  mkdirSync("dist/client/ps/updates", { recursive: true });
  for (const f of readdirSync("ps-release")) if (/^(ps-update\.json|release\.json|PS\.dmg)$/.test(f)) copyFileSync(`ps-release/${f}`, `dist/client/ps/${f}`);
  if (existsSync("ps-release/updates")) for (const f of readdirSync("ps-release/updates")) if (/^PS-(app|web)-[0-9]+\.zip$/.test(f)) copyFileSync(`ps-release/updates/${f}`, `dist/client/ps/updates/${f}`);
  console.log("postbuild: public Master files copied to client/ps/");
}

// V1.69: the maker's own update channel (the developer's: the unlisted folder in ps-layer/profile.json, scripts/own-channel.mjs).
// release.sh stages his release in ps-own-release/ (gitignored), signed for his channel only; only his own builds ask
// there (their Resources/channel.json). Never the G Squad channel or the public download. No layer profile: nothing.
{
  let own = null;
  try { own = ownChannelOf(); } catch (e) { console.error(`postbuild: STOP, ${e.message}`); process.exit(1); }
  if (own && existsSync("ps-own-release/ps-update.json")) {
    const to = `dist${own.folder}`;
    mkdirSync(`${to}updates`, { recursive: true });
    for (const f of readdirSync("ps-own-release")) if (/^(ps-update\.json|PS\.dmg)$/.test(f)) copyFileSync(`ps-own-release/${f}`, `${to}${f}`);
    if (existsSync("ps-own-release/updates")) for (const f of readdirSync("ps-own-release/updates")) if (/^PS-(app|web)-[0-9]+\.zip$/.test(f)) copyFileSync(`ps-own-release/updates/${f}`, `${to}updates/${f}`);
    console.log(`postbuild: ${own.name}'s own Master update channel copied to its unlisted folder`);
  }
  // V1.71: the phone of the same person asks the same folder (its APK carries the layer profile): the staged phone
  // build goes there as gos-version.json with its APK, but only when it was made for this channel (else it stays
  // where it was; release.sh stops a release in that case). The generic legacy route below stays on its public release.
  if (own) {
    let phone = null;
    try { phone = phoneNote("gos-release", own); } catch (e) { console.log(`postbuild: the phone build in gos-release/ is not copied to ${own.name}'s own channel: ${e.message}`); }
    if (phone) {
      const to = `dist${own.folder}`;
      mkdirSync(to, { recursive: true });
      copyFileSync(phone.note, `${to}${PHONE_NOTE}`);
      copyFileSync(`gos-release/${phone.apk}`, `${to}${phone.apk}`);
      console.log(`postbuild: ${own.name}'s phone update (${phone.apk}) copied to the same unlisted folder`);
    }
  }
}

// The easy way in (31 Oct 2026): `curl -fsSL https://cincee.com/client/ps/install.sh | bash` (checks the
// signed channel above, no Gatekeeper stop) and the download page cincee.com/client/ps/download/
// (the DMG, the Open Anyway steps). Both live in ps-download/ and are unlisted and noindex like the rest.
// Public copy: deployed ONLY when the developer approved these exact files (scripts/ps-download.mjs); off by default.
if (masterDownloadApproved()) {
  mkdirSync("dist/client/ps/download", { recursive: true });
  for (const f of masterDownloadFiles()) copyFileSync(`ps-download/${f}`, `dist/client/ps/${f}`);
  console.log("postbuild: Master install script and download page copied to client/ps/ (approved by the developer)");
} else {
  console.log("postbuild: Master download page and install.sh NOT deployed: the developer has not approved these exact words (node scripts/ps-download.mjs show)");
}

// The build prompt page (2 Nov 2026): an encrypted, unlisted page at cincee.com/client/build/<path>/.
// scripts/build-prompt.mjs (run by release.sh) leaves it in build-prompt/<path>/ (gitignored):
// ciphertext and the page only. Not in public/, so it never lands in the Mac app or the phone APK.
if (existsSync("build-prompt")) {
  for (const d of readdirSync("build-prompt")) {
    if (!/^[a-z0-9]{32}$/.test(d)) continue;
    mkdirSync(`dist/client/build/${d}`, { recursive: true });
    for (const f of ["index.html", "page.js", "prompt.enc.json"]) copyFileSync(`build-prompt/${d}/${f}`, `dist/client/build/${d}/${f}`);
    console.log("postbuild: build prompt page copied to client/build/");
  }
}

// G Squad, the mobile web app: built with the website (vite.config.ts input "mobile"), served at /todolist-mobile/
// with its own manifest, icons and service worker (todolist-mobile/static/). Its code is the website's own files in
// /client/assets/, so the website and the phone app always run the same code.
if (existsSync("dist/client/todolist-mobile/index.html")) {
  mkdirSync("dist/todolist-mobile", { recursive: true });
  const head = [
    `<link rel="manifest" href="/todolist-mobile/manifest.webmanifest" />`,
    `<link rel="icon" href="/todolist-mobile/icon-master-32.png" sizes="32x32" type="image/png" />`,
    `<link rel="icon" href="/todolist-mobile/icon-master-192.png" sizes="192x192" type="image/png" />`,   // Master 1.72: new names with each new icon, so no cache serves the old one
    `<link rel="apple-touch-icon" href="/todolist-mobile/icon-master-180.png" />`,
  ].join("\n    ");
  let html = readFileSync("dist/client/todolist-mobile/index.html", "utf8").replace(/\s*<!--psm-head:[\s\S]*?-->/, "").replace("</head>", `  ${head}\n  </head>`);
  if (!html.includes('rel="manifest"')) throw new Error("postbuild: the mobile page has no manifest");
  rmSync("dist/client/todolist-mobile", { recursive: true, force: true });
  const staticFiles = readdirSync("todolist-mobile/static").filter((f) => f !== "sw.js");
  for (const f of staticFiles) copyFileSync(`todolist-mobile/static/${f}`, `dist/todolist-mobile/${f}`);
  // The service worker keeps this build's files: the page, its icons, and every code and style file of the build
  // (the screens load some of them later, and offline they must already be there). Only media has a size limit.
  const assets = readdirSync("dist/client/assets").filter((f) => /\.(js|css)$/.test(f)
    || (/\.(woff2?|ttf|svg|png|webp)$/.test(f) && statSync(`dist/client/assets/${f}`).size <= 2_000_000));
  const files = ["/todolist-mobile/", ...staticFiles.map((f) => `/todolist-mobile/${f}`), ...assets.map((f) => `/client/assets/${f}`)];
  const stamp = createHash("sha256").update(html).update(files.join("\n")).digest("hex").slice(0, 12);
  html = html.replace("</head>", `  <meta name="psm-build" content="psm-${stamp}" />\n  </head>`);
  writeFileSync("dist/todolist-mobile/index.html", html);
  const sw = readFileSync("todolist-mobile/static/sw.js", "utf8").replace("__PSM_CACHE__", `psm-${stamp}`).replace("__PSM_FILES__", JSON.stringify(files));
  writeFileSync("dist/todolist-mobile/sw.js", sw);
  console.log(`postbuild: G Squad mobile web app at /todolist-mobile/ (${files.length} files kept offline)`);
}

// V1.69 hotfix: a file that is not under /client/ps/ (the Mac update channels: the public one and the maker's own
// folder) is a real 404, never the page fallback below. The developer's M4 looked for its new own channel note about 45 s after
// the 1.69 install, before the deploy was live, got the web page with status 200 and logged "the update note is
// unreadable". Netlify serves a file that exists before any rule, so the channel files themselves are unchanged.
mkdirSync("dist/client/ps", { recursive: true });
writeFileSync("dist/client/ps/404.html", "<!doctype html><title>Not found</title><p>Not found.</p>\n");
writeFileSync("dist/_redirects", `/              /client/              302
/client         /client/              301
/client/gos/version.json     ${legacyPhoneRelease}/gos-version.json    302!
/client/gos/ps-gos-1.67.apk  ${legacyPhoneRelease}/ps-gos-1.67.apk   302!
/client/gos/*   /client/ps/404.html   404!
/client/ps/*    /client/ps/404.html   404
/client/*       /client/index.html    200
/campaigns      /client/index.html    200
/campaigns/*    /client/index.html    200
/todolist-mobile    /todolist-mobile/    301
/todolist-mobile/*  /todolist-mobile/index.html  200
`);
writeFileSync("dist/robots.txt", "User-agent: *\nDisallow: /\n");
console.log("postbuild: wrote _headers, _redirects, robots.txt");
