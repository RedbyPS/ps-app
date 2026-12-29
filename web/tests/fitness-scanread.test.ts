// Run: node --experimental-strip-types tests/fitness-scanread.test.ts
// Master 1.80 Gym scan on the iPhone web app (src/fitness/scan-read.ts): the same label search as the GOS phone app
// (ps-gos GymScan.kt ScanText.search, LabelScanTest.kt). The recorded reads in tests/fixtures/gym-labels are what Tesseract
// read from five real machine labels with the phone's own models at every turn, scale and tilt (copied from ps-gos).
// Replaying them here proves the page answers what the phone answers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const R = await import("../src/fitness/scan-read.ts");
const L = await import("../src/fitness/scan-logic.ts");

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const DIR = new URL("./fixtures/gym-labels/", import.meta.url);

function reads(name: string) {
  const rows = readFileSync(new URL(`${name}.reads.txt`, DIR), "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => {
    const p = l.split("|");
    return { key: `${Number(p[0])}|${Number(p[1])}|${Number(p[2])}`, line: { conf: Number(p[3]), h: Number(p[4]), text: p.slice(5).join("|") } };
  });
  const by = new Map<string, { text: string; conf: number; h: number }[]>();
  for (const r of rows) by.set(r.key, [...(by.get(r.key) ?? []), r.line]);
  return async (turn: number, scale: number, tilt: number) => by.get(`${turn}|${scale}|${tilt}`) ?? [];
}
async function scan(name: string, more = () => true) {
  const r = reads(name);
  let tries = 0;
  const f = await R.searchLabel(more, (a, b, c) => { tries++; return r(a, b, c); });
  return { ...f, n: tries };
}

await ok("lying leg curl is read sideways", async () => {
  const f = await scan("beinbeuger-liegend-lk-rotated");
  assert.equal(f.best?.turn, 90);
  assert.ok(f.title?.includes("BEINBEUGER LIEGEND"), String(f.title));
  assert.ok(f.text.split("\n")[0].includes("BEINBEUGER LIEGEND"));
});
await ok("leg extension is read sideways", async () => {
  const f = await scan("beinstrecker-lk-rotated");
  assert.equal(f.best?.turn, 90);
  assert.equal(f.title, "BEINSTRECKER");
});
await ok("pec fly label reads pectoral", async () => {
  const f = await scan("pectoral-technogym");
  assert.equal(f.best?.turn, 0);
  assert.equal(f.title?.toUpperCase(), "PECTORAL");
});
await ok("reverse fly close and far", async () => {
  assert.equal((await scan("reverse-fly-technogym-close")).title, "REVERSE FLY");
  const far = await scan("reverse-fly-technogym-far");
  assert.equal(far.title, "REVERSE FLY");
  assert.ok(far.n > 3, "the far one needs more than the three turns");
});
await ok("the title comes first and no address comes with it", async () => {
  for (const name of ["beinbeuger-liegend-lk-rotated", "beinstrecker-lk-rotated"]) {
    const f = await scan(name);
    const lines = f.text.split("\n");
    assert.equal(lines[0], f.title);
    assert.ok(lines.every((l) => !L.isJunkLine(l)));
  }
});
await ok("a good title ends the search early", async () => {
  assert.ok((await scan("pectoral-technogym")).n <= 3);
  assert.ok((await scan("reverse-fly-technogym-far")).n <= 8);
});
await ok("out of time stops after the first try", async () => {
  assert.equal((await scan("beinstrecker-lk-rotated", () => false)).n, 1);
});
await ok("nothing read gives nothing", async () => {
  const f = await R.searchLabel(() => true, async () => []);
  assert.equal(f.text, "");
  assert.equal(f.title, null);
});
await ok("the tallest capital line beats small text", () => {
  const lines = [{ text: "Seitenansicht", conf: 93, h: 33 }, { text: "3. der Fuesse", conf: 84, h: 32 }, { text: "BEINSTRECKER", conf: 92, h: 62 }, { text: "Rueckenlehne einstellen", conf: 80, h: 20 }, { text: "Pie polste", conf: 70, h: 27 }];
  assert.equal(R.bestTitle(lines)?.line.text, "BEINSTRECKER");
});
await ok("unsure garbage is never a title", () => {
  assert.equal(R.bestTitle([{ text: "DEREN EEE", conf: 28, h: 102 }, { text: "YANDIALSNIAG", conf: 21, h: 62 }]), null);
  assert.ok(R.bestTitle([{ text: "PECTORAL", conf: 91, h: 26 }]));
});
await ok("every read then matches an exercise the same way as on the phone", async () => {
  const want: Record<string, string> = { "beinstrecker-lk-rotated": "Leg extension", "beinbeuger-liegend-lk-rotated": "Lying leg curl", "reverse-fly-technogym-close": "Rear delt fly" };
  for (const [name, ex] of Object.entries(want)) {
    const f = await scan(name);
    const m = L.matchScan(f.text);
    assert.equal(m.best?.name, ex, `${name}: ${f.text.split("\n")[0]} gave ${m.best?.name}`);
  }
});
await ok("mean confidence of the chosen try", () => {
  assert.equal(R.meanConf(null), 0);
  assert.equal(R.meanConf({ turn: 0, scale: 1, tilt: 0, lines: [{ text: "A", conf: 80, h: 1 }, { text: " ", conf: 0, h: 1 }, { text: "B", conf: 60, h: 1 }] }), 70);
});

console.log(`\n${n} passed`);
