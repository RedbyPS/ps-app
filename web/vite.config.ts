import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// One fingerprint of the source code, the same for the website build and the Master Mac app build.
// Written to version.json so Master can tell when the website runs newer code than it does.
function srcStamp(): string {
  const h = createHash("sha256");
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else { h.update(p); h.update(readFileSync(p)); }
    }
  };
  walk("src");
  h.update(readFileSync("index.html"));
  return h.digest("hex").slice(0, 16);
}
// Worked out once per build, so the page's own stamp (__WEB_SRC__) and version.json always agree.
let stampMemo = "";
const stamp = () => (stampMemo ||= srcStamp());
// The same for the build time (__WEB_BUILT__ and version.json "built"), so a page knows whether a note is older than itself.
let builtMemo = "";
const built = () => (builtMemo ||= new Date().toISOString());
// The page compatibility number (src/core/webupdate.ts WEB_COMPAT): an open page with a lower one asks
// to be reloaded and says why (it never reloads by itself).
function webCompat(): number {
  const m = readFileSync("src/core/webupdate.ts", "utf8").match(/export const WEB_COMPAT = (\d+);/);
  if (!m) throw new Error("WEB_COMPAT not found in src/core/webupdate.ts");
  return Number(m[1]);
}
function versionFile(): Plugin {
  return {
    name: "cv-version",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ src: stamp(), built: built(), compat: webCompat() }) });
    },
  };
}

// The G Squad hub (V1.40, src/squad/hub.ts): the phone app's page reaches its one function over https too.
const SQUAD_HUB = "https://zxhvchchfrkfqxuyorqo.supabase.co";
// Master GOS (the GrapheneOS phone app, ~/Projects/ps/phone): same page, its own entry (src/gos/main.tsx)
// and the same strict CSP as a meta tag (the app also sends it as a header).
function gosEntry(): Plugin {
  return {
    name: "cv-gos",
    transformIndexHtml: { order: "pre", handler(html, ctx) {
      const SB = (loadEnv("gos", process.cwd()).VITE_SUPABASE_URL || "https://mxusokxekkecebwqgeru.supabase.co").replace(/\/+$/, "");
      const csp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https://*.giphy.com; media-src 'self' blob:; connect-src 'self' ${SB} ${SB.replace("https", "wss")} ${SQUAD_HUB}; worker-src 'self'; frame-src blob: https://www.youtube-nocookie.com; object-src 'none'; base-uri 'none'; form-action 'self'`;
      const out = html.replace("/src/main.tsx", "/src/gos/main.tsx").replace(/\s*<link rel="manifest"[^>]*>/, "");
      // Not on the dev server: its hot reload needs inline scripts.
      return ctx.server ? out : out.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    } },
  };
}

// Master 1.80 Gym scan on the iPhone web app (src/fitness/webocr.ts): the label reader's files, from this site only, at
// /client/ocr/. The engine is tesseract.js (pinned in package.json) and its WebAssembly cores; the models are the SAME
// German and English tessdata_fast files the GOS phone app bundles (vendor/tessdata, SHA-256 pinned as in ps-gos
// app/build.gradle.kts), gzipped here. The website build only: the Mac app and the GOS app never carry them. A tree
// without vendor/tessdata (core) builds without them, and the scan screen falls back to typing the label.
const OCR_MODELS: Record<string, string> = {
  "eng.traineddata": "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
  "deu.traineddata": "19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d",
};
const OCR_CORES = ["tesseract-core-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js", "tesseract-core-relaxedsimd-lstm.wasm.js"];
function ocrFileList(): Map<string, () => Buffer> {
  const out = new Map<string, () => Buffer>();
  if (!existsSync("node_modules/tesseract.js/dist/worker.min.js") || !Object.keys(OCR_MODELS).every((f) => existsSync(`vendor/tessdata/${f}`))) return out;
  out.set("ocr/t7/worker.min.js", () => readFileSync("node_modules/tesseract.js/dist/worker.min.js"));
  for (const c of OCR_CORES) out.set(`ocr/t7/core/${c}`, () => readFileSync(`node_modules/tesseract.js-core/${c}`));
  for (const [f, sha] of Object.entries(OCR_MODELS)) out.set(`ocr/fast1/${f}.gz`, () => {
    const raw = readFileSync(`vendor/tessdata/${f}`);
    const got = createHash("sha256").update(raw).digest("hex");
    if (got !== sha) throw new Error(`vendor/tessdata/${f} is not the pinned file (sha256 ${got})`);
    return gzipSync(raw, { level: 9 });
  });
  return out;
}
function ocrFiles(): Plugin {
  const memo = new Map<string, Buffer>();
  const get = (files: Map<string, () => Buffer>, f: string) => { if (!memo.has(f)) memo.set(f, files.get(f)!()); return memo.get(f)!; };
  return {
    name: "cv-ocr",
    configureServer(server) {
      const files = ocrFileList();
      server.middlewares.use((req, res, next) => {
        const path = (req.url || "").split("?")[0].replace(/^\/client\//, "");
        if (!files.has(path)) return next();
        res.setHeader("Content-Type", path.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(get(files, path));
      });
    },
    generateBundle() {
      const files = ocrFileList();
      if (!files.size) { this.warn("Gym scan reader files missing (node_modules/tesseract.js or vendor/tessdata): the iPhone web app will offer typing the label"); return; }
      for (const f of files.keys()) this.emitFile({ type: "asset", fileName: f, source: get(files, f) });
    },
  };
}

// Served at cincee.com/client (proxied) and at <site>.netlify.app/client.
// `vite build --mode ps` builds the same code for the Master Mac app (To-do page only) into dist-ps.
// The one Master version for the Mac and the phone and its keyword (ps-version.json), shown at the top
// of the gear menu, for example "V1.07 · Wisdom".
function masterVersion(): { name: string; keyword: string } {
  try {
    const d = JSON.parse(readFileSync("ps-version.json", "utf8"));
    return { name: `V${d.version}`, keyword: d.names?.[d.version] || "" };
  } catch { return { name: "", keyword: "" }; }
}

// The What's new panel (V1.36, views/WhatsNew.tsx): this version's patch notes, bundled into the build, but
// only the words the developer approved (scripts/ps-public.mjs whatsnew checks his approval code; anything else gives no
// notes). Fails closed: if the script cannot run, the build carries no notes and the panel never shows.
// V1.52: `history` is the approved notes of the earlier versions (last 20), so the panel and the update card after a jump
// across several versions show what each skipped version changed (same gate, never private notes).
// `built` lets the page tell an update from a first install (an account with data older than this build ran
// an earlier version).
function psWhatsNew(): { version: string; keyword: string; notes: string[]; code: string; built: string; history: unknown[] } {
  const built = new Date().toISOString();
  try {
    const o = JSON.parse(execFileSync(process.execPath, ["scripts/ps-public.mjs", "whatsnew"], { encoding: "utf8", timeout: 20_000 }));
    const notes = Array.isArray(o.notes) ? o.notes.filter((n: unknown): n is string => typeof n === "string") : [];
    return { version: String(o.version || ""), keyword: String(o.keyword || ""), notes, code: String(o.code || ""), built, history: Array.isArray(o.history) ? o.history : [] };
  } catch { return { version: "", keyword: "", notes: [], code: "", built, history: [] }; }
}

// V1.58 layers (core-root/tools/assemble.mjs, ~/Projects/ps-handover-notes/v158-multidev-design.md): which build this is.
// The assembler writes ps-build.json next to this file (flavour "gsquad" or a person's name, the core and layer commits,
// the full profile and the merged feature registry). Without that file (a full private tree, core's dev server, an
// open-source.mjs build) flavour and profile are null and the code keeps its per account answers, exactly as in V1.57:
// a release made the old way is ONE build for everyone (the developer and friends get the same app), so it must never
// carry one person's profile. Its features are core's shared list only (core-root/features.json here, ../features.json
// in core), never a layer's private list.
// `version` is ps-version.json as it is, so the version claim's extra fields ("by", "kind") reach the page as they are.
// `own` (V1.61): in a build made the old way, the "othersShared" and "features" of this tree's own person's profile
// (ps-layer/profile.json), and nothing else of it. The page uses them ONLY on that person's own account
// (core/features.ts whoFor), so everyone else keeps core's defaults. An assembled build has its full profile instead,
// and core (no ps-layer/) has none, so there it is null.
type MasterBuild = { flavour: string | null; core: string | null; layer: { name: string; owner: string } | null; profile: Record<string, unknown> | null; features: unknown[]; version: Record<string, unknown> | null; own: { othersShared: unknown; features: unknown } | null };
function masterBuild(): MasterBuild {
  const read = (f: string): Record<string, unknown> | null => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
  const list = (j: unknown): unknown[] => (Array.isArray(j) ? j : j && typeof j === "object" && Array.isArray((j as { features?: unknown }).features) ? (j as { features: unknown[] }).features : []);
  const b = read("ps-build.json"), v = read("ps-version.json");
  const layer = b?.layer && typeof b.layer === "object" ? b.layer as { name?: unknown; owner?: unknown } : null;
  return {
    flavour: typeof b?.flavour === "string" ? b.flavour : null,
    core: typeof b?.core === "string" ? b.core : null,
    layer: layer ? { name: String(layer.name || ""), owner: String(layer.owner || "") } : null,
    profile: b?.profile && typeof b.profile === "object" ? b.profile as Record<string, unknown> : null,
    features: b ? list(b.features) : list(read(existsSync("core-root/features.json") ? "core-root/features.json" : "../features.json")),
    version: v,
    own: !b && existsSync("ps-layer/profile.json") ? ownOf(read("ps-layer/profile.json")) : null,
  };
}
function ownOf(p: Record<string, unknown> | null): MasterBuild["own"] {
  return p ? { othersShared: p.othersShared ?? null, features: p.features ?? null } : null;
}

// `vite build --mode gos` builds it for Master GOS into dist-gos (bundled inside the phone app).
export default defineConfig(({ mode, command }) => ({
  base: "/client/",
  plugins: [react(), versionFile(), ...(mode === "gos" ? [gosEntry()] : []), ...(mode === "ps" || mode === "gos" ? [] : [ocrFiles()])],
  define: { __MASTER_VERSION__: JSON.stringify(masterVersion()), __MASTER_BUILD__: JSON.stringify(masterBuild()), __MASTER_WHATSNEW__: JSON.stringify(psWhatsNew()), __WEB_SRC__: JSON.stringify(command === "build" ? stamp() : ""), __WEB_BUILT__: JSON.stringify(command === "build" ? built() : "") },
  build: { outDir: mode === "ps" ? "dist-ps" : mode === "gos" ? "dist-gos" : "dist/client", emptyOutDir: true, sourcemap: false, assetsInlineLimit: 0,
    // The website build also builds G Squad, the mobile web app (todolist-mobile/index.html, src/mobile/), from the same
    // code in the same run, so the two can never drift apart. scripts/postbuild.mjs moves it to cincee.com/todolist-mobile/.
    // Not in the Mac app or the phone APK.
    // V1.44 (src/pages.ts): the website loads its own pages when opened. The Mac app keeps one file with everything in it.
    // Master 1.80 (gos-perf, the developer: the phone app "a bit slow", "logs in a bit slow"): the phone app splits like the website.
    // One file meant the phone compiled and ran every screen's code before the sign in could even start; now the pages
    // that load when opened (src/pages.ts) stay out of the start, and come from the APK's own files when opened. Only
    // index.html: the mobile web app is never built into the APK.
    ...(mode === "ps" ? { rollupOptions: { output: { inlineDynamicImports: true } } } : mode === "gos" ? {} : { rollupOptions: { input: { main: "index.html", mobile: "todolist-mobile/index.html" } } }) },
}));
