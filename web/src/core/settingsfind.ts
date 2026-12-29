// 2.00: the search of the new Settings. It knows everyday words (core/settingsplaces.ts EVERYDAY), forgives a slip of the finger, and when
// not every typed word fits it says what comes closest instead of nothing. The old search (core/settingsindex.ts searchSettings) stays as
// it is for the old design. Pure: tests/settingsfind.test.ts measures it on the words in tests/settings-everyday.ts.
import { norm, stem } from "./searchscore.ts";
import { visibleTo, type Ctx, type SetEntry } from "./settingsindex.ts";
import { ALL, EVERYDAY, entryOf, placeById, rowOf, sectionOf, spotOf } from "./settingsplaces.ts";

/** Words that say what someone wants to do, not which setting: left out unless nothing else was typed. */
const SMALL = new Set(("the a an my to of and in for is it how do i me on at with from be are am can could would where what when which want need please settings setting option change changing make set get turn switch put show find teh " +
  "stop disable enable off dont don t s").split(" "));

export interface Found { e: SetEntry; score: number }
export interface Answer { hits: Found[]; /** Not every word fitted, or one was read as another: these come closest. */ near: boolean }

/** One slip between two words: a letter wrong, missing, too many, or two swapped. Two slips count for long words. */
export function slips(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2: number[] = [], p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c[j] = Math.min(c[j], p2[j - 2] + 1);
    }
    p2 = p; p = c;
  }
  return p[b.length];
}

interface Card { e: SetEntry; name: string; was: string; words: string[]; say: string[]; line: string; place: string; all: string[]; bias: number; n: number }
let cards: Card[] | null = null;
function deck(): Card[] {
  return cards ??= ALL.map((raw, n) => {
    const e = entryOf(raw.id)!, spot = spotOf(raw.id), say = (EVERYDAY[raw.id] ?? []).map(norm), words = (raw.words ?? []).map(norm);
    const name = norm(e.name === raw.name ? e.name : `${e.name} ${raw.name}`), line = norm(`${e.line} ${raw.line}`), place = spot ? norm(`${placeById(spot.place).label} ${sectionOf(spot).label}`) : "";
    return { e, name, was: norm(raw.name), words, say, line, place, all: [...new Set([name, ...words, ...say].join(" ").split(" "))].filter((w) => w.length >= 4), bias: (spot?.rare ? -0.6 : 0) + (rowOf(raw.id) === raw.id ? 0.5 : -0.2), n: spot ? spot.n * 100 + (rowOf(raw.id) === raw.id ? 0 : 1 + n % 90) : 1e6 };
  });
}
/** How well a typed word fits a field: the word itself, its start, or (long words) a part of one. */
function fit(t: string, st: string, field: string): number {
  let best = 0;
  for (const w of field.split(" ")) {
    if (w === t || stem(w) === st) return 1;
    if (t.length >= 2 && w.startsWith(t)) best = Math.max(best, 0.8); else if (st.length >= 4 && w.startsWith(st)) best = Math.max(best, 0.75); else if (t.length >= 5 && w.includes(t)) best = Math.max(best, 0.4);
  }
  return best;
}
const many = (t: string, st: string, list: string[]) => { let b = 0; for (const w of list) { const f = fit(t, st, w); if (f > b) b = f * (w.includes(" ") ? 0.9 : 1); } return b; };
function wordScore(c: Card, t: string, st: string): number {
  return Math.max(fit(t, st, c.name) * 3.2, many(t, st, c.say) * 3.2, many(t, st, c.words) * 2.4, fit(t, st, c.line) * 1, fit(t, st, c.place) * 0.9);
}

export function findSettings(q: string, ctx: Ctx): Answer {
  const typed = norm(q).split(" ").filter(Boolean), kept = typed.filter((t) => !SMALL.has(t)), toks = kept.length ? kept : typed.filter((t) => t.length > 1);
  if (!toks.length) return { hits: [], near: false };
  const whole = norm(q), core = toks.join(" "), seen = deck().filter((c) => visibleTo(c.e, ctx));
  // A word nothing here has: read it as the nearest word somebody could have meant.
  const vocab = new Set(seen.flatMap((c) => c.all));
  let near = false;
  const read = toks.map((t): { w: string[]; by: number } => {
    if (t.length < 4 || seen.some((c) => wordScore(c, t, stem(t)) >= 0.7)) return { w: [t], by: 1 };
    let best = t.length >= 7 ? 2 : 1, got: string[] = [];
    for (const w of vocab) { const d = Math.min(slips(t, w, best), slips(t, stem(w), best)); if (d < best) { best = d; got = [w]; } else if (d === best && d > 0) got.push(w); }
    if (got.length) near = true;
    return got.length ? { w: got.slice(0, 8), by: toks.length > 1 ? 0.35 : 0.8 } : { w: [t], by: 1 };   // among other words a guess counts for little
  });
  const phrase = read.map((l) => l.w[0]).join(" "), padded = ` ${core} `;
  const rated: (Found & { n: number; full: boolean })[] = [];
  for (const c of seen) {
    let score = 0, hit = 0;
    for (const { w, by } of read) { let b = 0; for (const t of w) b = Math.max(b, wordScore(c, t, stem(t))); if (b > 0) { hit += by < 0.5 ? 0.5 : 1; score += b * by; } }
    if (!hit) continue;
    const part = Math.min(1, hit / read.length);
    score = score / read.length * part;
    const at = c.say.findIndex((w) => w === whole || w === core || w === phrase);
    if (at >= 0) score += 3 - Math.min(1.5, 0.12 * at);
    else if (read.length > 1 && c.say.some((w) => w.length > 2 && padded.includes(` ${w} `))) score += 1.4;   // "lock my computer" holds the everyday word "lock"
    if ([whole, core, phrase].includes(norm(c.e.name))) score += 3; else if (c.was === whole || c.was === core) score += 1.8; else if (c.name.startsWith(core) || c.words.includes(core) || c.words.includes(whole)) score += 1;
    rated.push({ e: c.e, score: score + c.bias, n: c.n, full: part === 1 });
  }
  rated.sort((a, b) => b.score - a.score || a.n - b.n);
  // Not every word fitted anywhere: only what comes close to the best one.
  const full = rated.some((r) => r.full), top = rated[0]?.score ?? 0;
  const hits = rated.filter((r) => (full ? r.full || r.score > top * 0.8 : r.score > top * 0.55)).map(({ e, score }) => ({ e, score }));
  return { hits, near: near || (hits.length > 0 && !full) };
}
