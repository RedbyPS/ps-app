// Master Fitness, Gym scan on the iPhone web app (Master 1.80): how a label is read, the same search the phone app runs
// (ps-gos GymScan.kt, ScanText.search), here in the page. Pure: the reader is passed in (Tesseract in the browser,
// src/fitness/webocr.ts, or recorded reads in tests/fitness-scanread.test.ts), so the iPhone and the GOS phone answer
// the same thing for the same label.
//   1. read the picture as it is, then turned 90 and 270 degrees (a name written up the side of a label);
//   2. if no good title yet, the best turn bigger (a small label) and tilted a little each way;
//   3. keep the try with the best big title line; the text for the page is that title first, then the other sure lines.
import { isJunkLine, titleLook } from "./scan-logic.ts";

/** One line the reader found: its text, how sure it is (0 to 100) and how tall its box is in pixels. */
export interface ReadLine { text: string; conf: number; h: number }
/** One try: the picture turned `turn` degrees (0, 90, 270), scaled by `scale`, tilted `tilt` degrees, and what was read. */
export interface ReadTry { turn: number; scale: number; tilt: number; lines: ReadLine[] }
/** What the search found: the text for the page (the title line first), and the try it came from. */
export interface ReadFound { text: string; title: string | null; score: number; best: ReadTry | null; tries: number }

const letters = (s: string) => (s.match(/\p{L}/gu) ?? []).length;

/** Title score of one line among the lines of one try: sure of it, looks like a title, taller than the usual line. 0 when unsure. */
export function titleScore(l: ReadLine, all: ReadLine[]): number {
  if (l.conf < 55) return 0;
  const look = titleLook(l.text);
  if (look <= 0) return 0;
  const hs = all.filter((x) => x.conf >= 40).map((x) => x.h).sort((a, b) => a - b);
  const med = hs.length >= 3 ? hs[Math.floor(hs.length / 2)] : l.h;
  const hf = Math.min(2.5, Math.max(0.6, l.h / Math.max(1, med)));
  return (l.conf / 100) * look * hf;
}

/** The best title line of one try and its score, or null. */
export function bestTitle(lines: ReadLine[]): { line: ReadLine; score: number } | null {
  let out: { line: ReadLine; score: number } | null = null;
  for (const l of lines) {
    const s = titleScore(l, lines);
    if (s > 0 && (!out || s > out.score)) out = { line: l, score: s };
  }
  return out;
}

/** The text for the page: the title first, then the other lines the reader is sure of (no addresses). */
export function compose(lines: ReadLine[], title: ReadLine | null, min = 45): string {
  const rest = lines.filter((l) => l !== title && !isJunkLine(l.text));
  const sure = rest.filter((l) => l.conf >= min && /\p{L}/u.test(l.text)).map((l) => l.text.trim());
  const out: string[] = [];
  if (title) out.push(title.text.trim());
  out.push(...(title || letters(sure.join(" ")) >= 3 ? sure : rest.map((l) => l.text.trim())));
  return out.filter((x) => x.trim()).join("\n");
}

/** A title this good ends the search at once. */
export const GOOD = 0.7;
const MAX_TRIES = 8;
const sureLetters = (t: ReadTry) => letters(t.lines.filter((l) => l.conf >= 45 && !isJunkLine(l.text)).map((l) => l.text).join(" "));

/** Where to look, in order (the same as the phone app): as it is, turned 90 and 270, then the best turn bigger and tilted
 *  8 degrees each way. `more` says whether there is time left; `read` reads one try. */
export async function searchLabel(more: () => boolean, read: (turn: number, scale: number, tilt: number) => Promise<ReadLine[]>): Promise<ReadFound> {
  const tries: ReadTry[] = [];
  let bestT: ReadTry | null = null, bestS = 0, bestL: ReadLine | null = null;
  const go = async (turn: number, scale: number, tilt: number): Promise<boolean> => {
    if (tries.length >= MAX_TRIES || (tries.length > 0 && !more())) return false;
    const t: ReadTry = { turn, scale, tilt, lines: await read(turn, scale, tilt) };
    tries.push(t);
    const ti = bestTitle(t.lines);
    if (ti && ti.score > bestS) { bestS = ti.score; bestT = t; bestL = ti.line; }
    return bestS >= GOOD && !!bestL && titleLook((bestL as ReadLine).text) >= 0.8;
  };
  let done = false;
  for (const turn of [0, 90, 270]) { if (await go(turn, 1, 0)) { done = true; break; } }
  if (!done) {
    const most = tries.reduce<ReadTry | null>((a, t) => (!a || sureLetters(t) > sureLetters(a) ? t : a), null);
    const turn = (bestT as ReadTry | null)?.turn ?? most?.turn ?? 0;
    if (!(await go(turn, 1.5, 0))) {
      for (const x of [-8, 8]) if (await go(turn, (bestT as ReadTry | null)?.scale ?? 1, x)) break;
    }
  }
  const b = bestT as ReadTry | null;
  if (b) return { text: compose(b.lines, bestL), title: (bestL as ReadLine | null)?.text.trim() ?? null, score: bestS, best: b, tries: tries.length };
  // No title anywhere (a blurry or plain label): the try with the most sure letters.
  const most = tries.reduce<ReadTry | null>((a, t) => (!a || sureLetters(t) > sureLetters(a) ? t : a), null);
  return { text: most ? compose(most.lines, null) : "", title: null, score: 0, best: most, tries: tries.length };
}

/** How sure the reader was overall (0 to 100): the mean of the lines of the chosen try. */
export function meanConf(t: ReadTry | null): number {
  const l = (t?.lines ?? []).filter((x) => x.text.trim());
  return l.length ? l.reduce((s, x) => s + x.conf, 0) / l.length : 0;
}
