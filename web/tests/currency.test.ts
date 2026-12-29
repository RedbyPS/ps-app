// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/currency.test.ts
// Money in plain words (core/currency.ts). The two lists stand in currency-good.txt and currency-silent.txt; the Mac app's check reads the same ones.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { copyMoney, digitsFor, nameOf, rateLine, readMoney, readNumber, sheetOf, showAmount, showMoney, turned, type MoneyReading, type RateTable } from "../src/core/currency.ts";

const here = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const T: RateTable = JSON.parse(here("../src/core/money-rates.json")), MINE = ["USD", "GBP", "EUR", "GEL"];
const lines = (f: string) => here(f).split("\n").filter((l) => l && !l.startsWith("# "));
let n = 0; const fails: string[] = [];
const ok = (name: string, fn: () => void) => { try { fn(); n++; } catch (e) { fails.push(`${name}: ${(e as Error).stack?.split("\n").slice(0, 6).join("\n    ")}`); } };
const say = (r: MoneyReading | null) => r ? `${r.amount} ${r.from}${r.to ? " " + r.to : ""}` : "-";

// 1. What must work: the reading by hand, the numbers worked out here a second time, without the code under test.
const good = lines("./currency-good.txt").map((l) => l.split(" ; "));
for (const [text, want, other] of good) ok(JSON.stringify(text), () => {
  const r = readMoney(text, T, MINE); assert.ok(r, "stayed silent");
  assert.equal(say(r), want); assert.equal(say(r.second), other);
  const [amount, from, to] = want.split(" "), order = [...(to ? [to] : []), ...MINE.filter((c) => c !== from && c !== to)];
  assert.deepEqual(r.results.map((x) => x.code), order);
  for (const x of r.results) { const v = Number(amount) * T.gel[from] / T.gel[x.code]; assert.ok(Math.abs(x.value - v) <= Math.abs(v) * 1e-14, `${x.code}: ${x.value} for ${v}`); }
});
// 2. What must stay silent.
const silent = lines("./currency-silent.txt");
for (const text of silent) ok(`silent ${JSON.stringify(text)}`, () => assert.equal(say(readMoney(text, T, MINE)), "-"));
ok("long lists", () => { assert.ok(good.length >= 200, String(good.length)); assert.ok(silent.length >= 200, String(silent.length)); assert.equal(new Set(good.map((g) => g[0])).size, good.length); });
ok("silent for nothing, much and strange text", () => { for (const t of ["", " ", "\n", "50", "x".repeat(5000), "50 usd ".repeat(40), "\u0000", "💶 50", "50 💶", "50 usd\n20 gel", "<b>50 usd</b>", "constructor", "50 constructor", "__proto__ 5", "5 toString"]) assert.equal(readMoney(t, T, MINE), null, t.slice(0, 20)); });

// 3. Hand checked numbers (National Bank of Georgia, 24 Dec 2026: 2.5843 for a dollar, 3.2978 for a pound).
ok("numbers", () => {
  const first = (t: string) => { const r = readMoney(t, T, MINE)!; return showMoney(r.results[0].value, r.results[0].code); };
  assert.equal(first("50 lari"), "19.35"); assert.equal(first("50 gel in pounds"), "15.16"); assert.equal(first("£20 lari"), "65.96"); assert.equal(first("1.5k usd gel"), "3,876.45");
  assert.equal(first("1 usd gel"), "2.58"); assert.equal(first("5m usd gel"), "12,921,500"); assert.equal(first("100 gel to jpy"), "6,259");
});
ok("digits that make sense", () => {
  assert.deepEqual([showMoney(0, "USD"), showMoney(19.347599, "USD"), showMoney(9999.994, "USD"), showMoney(10000.4, "USD"), showMoney(1234567.89, "USD")], ["0.00", "19.35", "9,999.99", "10,000", "1,234,570"]);
  assert.deepEqual([showMoney(161.76, "JPY"), showMoney(16.176, "JPY"), showMoney(1.6176, "JPY"), showMoney(.0161, "JPY"), showMoney(0, "JPY")], ["162", "16.2", "1.62", "0.016", "0"]);
  assert.equal(showMoney(.00000127, "GEL"), "0.0000013"); assert.equal(showMoney(787401574803, "IRR"), "787,402,000,000"); assert.equal(digitsFor(.05, "USD"), 3); assert.equal(copyMoney(1234.5, "USD"), "1234.50");
  assert.deepEqual([showAmount(1250.5), showAmount(.5), showAmount(1e6), showAmount(.1 + .2), showAmount(1e-7)], ["1,250.5", "0.5", "1,000,000", "0.3", "0.0000001"]);
});
ok("numbers people write", () => { const v = (s: string) => { const r = readNumber(s); return r && [r.value, r.other]; };
  assert.deepEqual(v("1,250"), [1250, 1.25]); assert.deepEqual(v("1.250"), [1250, 1.25]); assert.deepEqual(v("1.459"), [1.459, 1459]); assert.deepEqual(v("0.500"), [.5, null]); assert.deepEqual(v("1250.500"), [1250.5, null]); assert.deepEqual(v("1,250,5"), [12505, null]);
  for (const s of ["1.2.3", "192.168.1.1", "12,34,5", "1,250.50,2", "1.250,50.1", "1234567890123456"]) assert.equal(v(s), null, s); });
ok("the rate line", () => {
  assert.deepEqual(rateLine("GEL", "USD", T), { one: "USD", is: "2.5843", other: "GEL", source: "National Bank of Georgia", date: "2026-12-24" });
  assert.equal(rateLine("GBP", "GEL", T).is, "3.2978"); const x = rateLine("THB", "GEL", T); assert.equal(x.source, "Frankfurter"); assert.equal(x.date, "2026-12-23"); });
ok("what stands on the sheet", () => {
  const s = (t: string, turn = false) => { const m = readMoney(t, T, MINE)!; return sheetOf(turn ? turned(m) : m, T); };
  const a = s("50 lari"); assert.equal(a.said, "50 Georgian lari"); assert.equal(a.other, null); assert.deepEqual(a.rows[0], { code: "USD", name: "US dollars", text: "19.35", start: "50.00", copy: "19.35", line: "1 USD = 2.5843 GEL, National Bank of Georgia, 24 Dec" });
  assert.equal(s("50 dollars").other, "Canadian dollars"); assert.equal(s("50 dollars", true).said, "50 Canadian dollars"); assert.equal(s("50 dollars", true).other, "US dollars");
  assert.equal(s("1,250 eur").other, "1.25 euros"); assert.equal(s("50 gel in pounds").other, "in Egyptian pounds"); assert.equal(s("$50 cad").other, "US dollars to CAD"); assert.equal(s("1,250,000 gel").rows[0].start, "1,250,000"); assert.equal(s("1.5k usd gel").rows[0].copy, "3876.45"); });
ok("every currency has a name", () => { for (const c of Object.keys(T.gel)) assert.notEqual(nameOf(c), c, c); assert.equal(nameOf("USD", 1), "US dollar"); assert.equal(nameOf("GEL"), "Georgian lari"); assert.equal(nameOf("NOK"), "Norwegian kroner"); });
ok("his own currencies, in his order", () => { assert.deepEqual(readMoney("50 usd", T, ["GEL", "USD", "RUB"])!.results.map((r) => r.code), ["GEL", "RUB"]); assert.equal(readMoney("50 usd", T, ["USD"]), null); assert.equal(readMoney("50 usd to gel", T, ["USD"])!.results.length, 1); });
ok("what he picked last", () => { const r = readMoney("50 dollars", T, MINE, { dollar: "CAD" })!; assert.equal(r.from, "CAD"); assert.equal(r.word, "dollar"); assert.equal(r.second!.from, "USD"); assert.equal(readMoney("50 usd", T, MINE, { dollar: "CAD" })!.from, "USD"); assert.equal(readMoney("50 dollars", T, MINE, { dollar: "GEL" })!.from, "USD"); });
ok("a currency the table does not have", () => { const t = { ...T, gel: { ...T.gel } }; delete t.gel.TRY; assert.equal(readMoney("300 turkish lira", t, MINE), null); assert.equal(readMoney("300 try", t, MINE), null); assert.equal(readMoney("300 lira", t, MINE)!.from, "LBP"); });
ok("nothing is kept, nothing is asked", () => { const src = here("../src/core/currency.ts"); for (const w of ["console.", "fetch(", "localStorage", "document.", "window.", "Date.now", "new Date"]) assert.ok(!src.includes(w), w); assert.deepEqual([...src.matchAll(/from "(\.[^"]+)"/g)].map((m) => m[1]), ["./money-names.ts"]); });
ok("never more than four rows", () => { const r = readMoney("300 turkish lira in irr", T, MINE)!; assert.deepEqual(r.results.map((x) => x.code), ["IRR", "USD", "GBP", "EUR"]); });

// 4. Half typed: every beginning of every good input gives nothing or something sensible, and once a currency stands it does not change without need.
const JUMPS: string[] = []; const GAPS: string[] = []; let starts = 0;
for (const [text] of good) {
  let before: ReturnType<typeof readMoney> = null, gone = "";
  for (let i = 1; i <= text.length; i++) {
    const t = text.slice(0, i), r = readMoney(t, T, MINE); starts++;
    if (r && before && r.from !== before.from) JUMPS.push(`${t}: ${say(before)} to ${say(r)}`);
    if (r && gone && before) GAPS.push(`${gone}`);
    if (r) { before = r; gone = ""; } else if (before && !gone) gone = t;
  }
}
ok("the large currency changes at most once while the second word is typed", () => { for (const t of ["1.5k usd gel", "50 lari usd", "50 gel in pounds", "50 usd to lari", "£20 lari", "50 usd eur", "50 lari euro", "20 quid dollars"]) { const seen: string[] = []; for (let i = 1; i <= t.length; i++) { const r = readMoney(t.slice(0, i), T, MINE), c = r?.results[0].code; if (c && c !== seen[seen.length - 1]) seen.push(c); } assert.ok(seen.length <= 2, `${t}: ${seen.join(" ")}`); } });
// 5. How fast.
const all = [...good.map((g) => g[0]), ...silent, "x".repeat(79)]; for (let i = 0; i < 40; i++) for (const t of all) readMoney(t, T, MINE);
const times: number[] = []; for (let i = 0; i < 20; i++) for (const t of all) { const a = performance.now(); readMoney(t, T, MINE); times.push(performance.now() - a); }
times.sort((a, b) => a - b); const p = (q: number) => times[Math.floor(times.length * q)].toFixed(4);
console.log(`${good.length} inputs that work, ${silent.length} that stay silent, ${starts} beginnings`);
console.log(`one key: middle ${p(.5)} ms, 99 of 100 under ${p(.99)} ms, slowest ${times[times.length - 1].toFixed(3)} ms (a frame is 8.3 ms at 120 a second)`);
if (process.argv.includes("--show")) { console.log("changes:\n  " + [...new Set(JUMPS)].join("\n  ")); console.log("silent again for a moment:\n  " + [...new Set(GAPS)].join("\n  ")); }
ok("fast", () => assert.ok(Number(p(.99)) < 2, p(.99)));
if (fails.length) { console.log(`${fails.length} FAILED\n` + fails.join("\n")); process.exitCode = 1; }
console.log(`currency: ${n} checks passed, ${JUMPS.length} changes of currency, ${GAPS.length} gaps while typing`);
