// The Mac app's way into core/currency.ts: the app runs this one file in macOS's own JavaScriptCore (ps-mac Sources/MoneyReader.swift), without a
// page. Text in, a drawing out; nothing is kept between two calls but the table of rates. Built into the app as money.js by ps-mac build.sh.
import { readMoney, sheetOf, turned, type RateTable } from "./core/currency.ts";

let table: RateTable | null = null;
const money = {
  /** The table that is on this Mac. False: it is not one. */
  rates(json: string): boolean { try { const t = JSON.parse(json) as RateTable; if (!t.gel || t.gel.GEL !== 1 || !(t.gel.USD > 0) || !Array.isArray(t.sources) || !t.sources.length) return false; table = t; return true; } catch { return false; } },
  /** last: "dollar=CAD,pound=EGP". turn: the other reading, one key away. Null: no money, and the caller forgets the text. */
  read(text: string, mine: string, last: string, turn: boolean): string | null {
    try { return money.look(text, mine, last, turn); } finally { /(?:)/.exec(""); }   // JavaScript keeps the text of the last match (RegExp.input): make that an empty one
  },
  look(text: string, mine: string, last: string, turn: boolean): string | null {
    if (!table) return null;
    const picks = Object.fromEntries(last.split(",").filter(Boolean).map((x) => x.split("="))) as Record<string, string>;
    const m = readMoney(text, table, mine.split(","), picks);
    if (!m) return null;
    // Turning a shared word ("dollar") is a choice the app remembers, turning a number ("1,250") only counts for this one.
    const keep = m.second && m.word && m.second.word === m.word && m.second.from !== m.from && m.second.to === m.to ? `${m.word}=${m.second.from}` : null;
    return JSON.stringify({ ...sheetOf(turn ? turned(m) : m, table), keep });
  },
};
(globalThis as unknown as { money: typeof money }).money = money;
