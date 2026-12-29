// Master 1.89 link, the line (src/views/LinkLine.tsx), review L9: a screen reader is told the line's words only when the
// state changes, never every 20 seconds as "4 min ago" moves on. Rendered to HTML with the real component (the vault is
// a stand in: the line only asks it whether this is the Mac's Tab list), and the pure rule (core/linkhealth.ts
// linkAnnounce) across ticks and changes. No browser, no network, no sound.
// Run: node --experimental-strip-types tests/linkline.test.ts
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), "master-linkline-"));
const entry = join(dir, "entry.tsx"), out = join(dir, "out.mjs");
writeFileSync(entry, `
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LinkLine } from ${JSON.stringify(root + "src/views/LinkLine.tsx")};
import { __devLink } from ${JSON.stringify(root + "src/core/linkwatch.ts")};
export * as health from ${JSON.stringify(root + "src/core/linkhealth.ts")};
export function render(now) { __devLink(now); return renderToStaticMarkup(createElement(LinkLine)); }
`);
const shim = join(dir, "react-shim.cjs");
writeFileSync(shim, `const R = require(${JSON.stringify(join(root, "node_modules/react/index.js"))});
module.exports = { ...R, useSyncExternalStore: (s, g, gs) => R.useSyncExternalStore(s, g, gs || g) };`);
await build({
  plugins: [{ name: "stand-ins", setup(b) {
    b.onResolve({ filter: /^react$/ }, (a) => (a.importer.startsWith(join(root, "src")) ? { path: shim } : undefined));
    b.onResolve({ filter: /core\/vault$/ }, () => ({ path: "vault", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ loader: "ts", contents: `export const vaultStore = { get: () => ({ userId: "fixture-owner" }), subscribe: () => () => {} };` }));
  } }],
  entryPoints: [entry], outfile: out, bundle: true, format: "esm", platform: "node", jsx: "automatic", logLevel: "silent",
  loader: { ".css": "empty" }, nodePaths: [join(root, "node_modules")],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  define: { "import.meta.env": JSON.stringify({ MODE: "test", DEV: false, PROD: true, BASE_URL: "/client/" }) },
});
type View = { state: string; why: string; since: number; card: boolean; mending: boolean; role: string; lastSyncAt: number; other: unknown };
const mod = await import(pathToFileURL(out).href) as { render(now: unknown): string; health: Record<string, unknown> };
rmSync(dir, { recursive: true, force: true });

const NOW = Date.now(), MIN = 60_000;
const ok: View = { state: "ok", why: "", since: 0, card: false, mending: false, role: "mac", lastSyncAt: NOW - 4 * MIN, other: { dev: "phonefixture1", role: "phone", name: "", at: NOW - 3 * MIN, here: true } };
const broken: View = { ...ok, state: "broken", why: "server", since: NOW - 2 * MIN };
const live = (html: string) => [...html.matchAll(/<([a-z]+)[^>]*aria-live="[^"]+"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[2].replace(/<[^>]+>/g, ""));

let passed = 0, failed = 0;
const check = (name: string, f: () => void) => { try { f(); passed++; console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); } };

check("the healthy line is drawn, and what is read aloud holds no minutes (they move every 20 s)", () => {
  const h = mod.render({ view: ok, busy: false, note: "" });
  assert.match(h, /Synced 4 min ago · Phone seen 3 min ago/, "the line is there to read");
  const said = live(h);
  assert.equal(said.length, 1, `one live region (${said.length})`);
  assert.ok(!/min ago|just now/.test(said[0]), `the live region does not carry the ticking minutes ("${said[0]}")`);
});
check("a broken line at first sight: drawn, not announced (only a change is)", () => {
  const h = mod.render({ view: broken, busy: false, note: "" });
  assert.match(h, /Mac and phone are not syncing/);
  assert.equal(live(h).join(""), "");
});
check("the rule: the minutes moving on say nothing again; a change of state says the line once", () => {
  const announce = mod.health.linkAnnounce as ((prev: unknown, v: View, now: number) => { key: string; text: string }) | undefined;
  assert.equal(typeof announce, "function", "linkAnnounce exists");
  let said = announce!(null, ok, NOW);
  assert.equal(said.text, "", "nothing at first sight");
  for (let i = 1; i <= 30; i++) { const next = announce!(said, { ...ok, lastSyncAt: NOW - (4 + i) * MIN }, NOW + i * 20_000); assert.equal(next, said, `tick ${i}: unchanged`); said = next; }
  said = announce!(said, broken, NOW);
  assert.equal(said.text, "Mac and phone are not syncing");
  assert.equal(announce!(said, { ...broken, since: NOW - 3 * MIN }, NOW + 60_000), said, "still broken: not again");
  said = announce!(said, { ...broken, card: true }, NOW);
  assert.equal(said.text, "Mac and phone are not syncing", "the card opening is a change: said once more");
  said = announce!(said, { ...ok, lastSyncAt: NOW }, NOW);
  assert.equal(said.text, "Synced just now · Phone seen 3 min ago", "mended: said once");
});

console.log(`linkline: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
