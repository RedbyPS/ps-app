// Run: node --experimental-strip-types tests/fitness-webocr.test.ts
// Master 1.80 Gym scan on the iPhone web app (src/fitness/webocr.ts, src/gos/gymscan.ts, vite.config.ts ocrFiles): the pure
// parts of the browser reader, the pinned models, and, when this Mac has the GOS repo's real label photos, the same engine
// (tesseract.js) reading them with the same models end to end in Node.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const root = new URL("../", import.meta.url);
const src = (f: string) => readFileSync(new URL(f, root), "utf8");

// webocr.ts imports types only from the bridge, and scan-read.ts: it loads in Node.
const W = await import("../src/fitness/webocr.ts");

await ok("lines from the reader's blocks: text tidied, empty lines dropped, box height kept", () => {
  const lines = W.linesOf([{ paragraphs: [{ lines: [{ text: " BEIN\nSTRECKER ", confidence: 91.5, bbox: { y0: 10, y1: 72 } }, { text: "  ", confidence: 10, bbox: { y0: 0, y1: 5 } }] }, { lines: [{ text: "Sitz", confidence: 60 }] }] }]);
  assert.deepEqual(lines, [{ text: "BEIN STRECKER", conf: 91.5, h: 62 }, { text: "Sitz", conf: 60, h: 0 }]);
  assert.deepEqual(W.linesOf(null), []);
});
await ok("turning and tilting a picture: the canvas fits it, no side over 2400 px", () => {
  const a = W.shapeSize(1400, 600, 0, 1, 0);
  assert.equal(a.cw, 1400); assert.equal(a.ch, 600);
  const b = W.shapeSize(1400, 600, 90, 1, 0);
  assert.equal(b.cw, 600); assert.equal(b.ch, 1400);
  const c = W.shapeSize(1400, 600, 0, 1.5, 0);
  assert.equal(c.cw, 2100);
  const d = W.shapeSize(2000, 800, 0, 1.5, 0);
  assert.equal(d.cw, 2400, "capped");
  const e = W.shapeSize(1000, 400, 0, 1, 8);
  assert.ok(e.cw > 1000 && e.ch > 400, "a tilt grows the box");
});
await ok("the bridge: the reader exists only in the iPhone web app, and the Mac and GOS builds drop it", () => {
  const g = src("src/gos/gymscan.ts");
  assert.match(g, /import\.meta\.env\.MODE === "ps" \|\| import\.meta\.env\.MODE === "gos" \? null : \(\) => import\("\.\.\/fitness\/webocr"\)/);
  assert.match(g, /webOk = \(\) => !!web && MWEB/);
  const v = src("vite.config.ts");
  assert.match(v, /mode === "ps" \|\| mode === "gos" \? \[\] : \[ocrFiles\(\)\]/);
});
await ok("every reader file comes from this site, never a CDN, and no blob: worker", () => {
  const w = src("src/fitness/webocr.ts");
  assert.match(w, /workerBlobURL: false/);
  assert.match(w, /workerPath: `\$\{ENGINE\}worker\.min\.js`, corePath: `\$\{ENGINE\}core`, langPath: MODELS/);
  assert.doesNotMatch(w, /https?:\/\//);
  assert.match(src("scripts/postbuild.mjs"), /"script-src 'self' 'wasm-unsafe-eval'"/);
});
await ok("the models are exactly the GOS phone app's pinned tessdata_fast files", () => {
  const pins: Record<string, string> = { "eng.traineddata": "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2", "deu.traineddata": "19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d" };
  const v = src("vite.config.ts");
  for (const [f, sha] of Object.entries(pins)) {
    assert.ok(v.includes(sha), `vite.config.ts pins ${f}`);
    const got = createHash("sha256").update(readFileSync(new URL(`vendor/tessdata/${f}`, root))).digest("hex");
    assert.equal(got, sha, f);
  }
});

// End to end: the real engine on real labels (photos live in the GOS repo; skipped where it is not checked out).
const PHOTOS = `${homedir()}/Projects/ps-gos/app/src/test/resources/gym-labels`;
if (existsSync(`${PHOTOS}/pectoral-technogym.webp`) && existsSync(new URL("node_modules/tesseract.js", root))) {
  const { createWorker, PSM, OEM } = await import("tesseract.js");
  const R = await import("../src/fitness/scan-read.ts");
  const L = await import("../src/fitness/scan-logic.ts");
  const w = await createWorker(["deu", "eng"], OEM.LSTM_ONLY, { langPath: new URL("vendor/tessdata", root).pathname, gzip: false, cacheMethod: "none" });
  await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: "300" });
  for (const [photo, title, ex] of [["pectoral-technogym", "PECTORAL", "Pec deck"], ["reverse-fly-technogym-close", "REVERSE FLY", "Rear delt fly"]] as const) {
    await ok(`the real engine reads ${photo}.webp: ${title}`, async () => {
      const t0 = Date.now();
      // Node has no canvas, so only the picture as it is (turn 0): enough for these two, the turns are tested above.
      const f = await R.searchLabel(() => true, async (turn, scale, tilt) => {
        if (turn !== 0 || scale !== 1 || tilt !== 0) return [];
        const r = await w.recognize(`${PHOTOS}/${photo}.webp`, {}, { blocks: true, text: false });
        return W.linesOf(r.data.blocks as never);
      });
      assert.equal(f.title?.toUpperCase(), title);
      assert.equal(L.matchScan(f.text).best?.name, ex);
      console.log(`   read in ${Date.now() - t0} ms on this Mac`);
    });
  }
  await w.terminate();
} else console.log("skip - real label photos (no ~/Projects/ps/phone checkout)");

console.log(`\n${n} passed`);
