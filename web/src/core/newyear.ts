// The New Year lock (24 Dec 2026): the one small rule for everything that opens on 1 January. Pure: no page, no storage, no clock of
// its own. The same rule is NewYearCore.swift on the Mac and NewYear.kt on Android; all three run the same list of cases
// (tests/newyear-cases.tsv). The start-up scene uses it, the moment on the island uses it, and the Rewind can.
//  - Only the device's own clock and time zone count, read as a calendar date there. Never an hour count: summer time in the south,
//    zones of 45 minutes and a flight cannot move it.
//  - The first start of a year up to 31 January gets the whole scene, once per device and year. After it, until 7 January, the short
//    one. Then the snow again.
//  - What was seen is kept as a list of years, not one date. A clock put forward and back again can bring the scene early (only for
//    who changed the clock), it never comes twice in full, and a clock that once stood in 2035 does not lock out 2028.
//  - A clock that is far too early (a flat battery: 1970), or cannot be read: nothing, so never too soon.

export const NY = { from: 2027, fullUntil: 31, shortUntil: 7, moment: 90_000 } as const;   // the days are days of January, both included
export type NyScene = "none" | "full" | "short";
export interface NyDay { y: number; m: number; d: number }

const parts = new Map<string, Intl.DateTimeFormat>();
/** The date on the wall there. No zone: the device's own. Always the plain calendar, also on a device set to another one. */
export function nyDay(ms: number, zone?: string): NyDay | null {
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return null;
  if (!zone) { const t = new Date(ms); return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() }; }
  try {
    let f = parts.get(zone);
    if (!f) parts.set(zone, f = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", { timeZone: zone, era: "short", year: "numeric", month: "numeric", day: "numeric" }));
    const g = Object.fromEntries(f.formatToParts(ms).map((p) => [p.type, p.value]));
    const y = Number(g.year);
    return { y: g.era === "BC" ? 1 - y : y, m: Number(g.month), d: Number(g.day) };
  } catch { return null; }
}

/** Is that year here yet, on this device? For anything that waits for 1 January (the Rewind of 2026 asks for 2027). */
export const nyOpen = (year: number, day: NyDay | null): boolean => !!day && day.y >= year;
/** The first time this year on this device? */
export const nyFirst = (year: number, seen: readonly number[]): boolean => !seen.includes(year);
/** Which scene a start gets now. "none": what it was before, the snow. */
export function nyScene(day: NyDay | null, seen: readonly number[]): NyScene {
  if (!day || !nyOpen(NY.from, day) || day.m !== 1) return "none";
  if (nyFirst(day.y, seen)) return day.d <= NY.fullUntil ? "full" : "none";
  return day.d <= NY.shortUntil ? "short" : "none";
}

/** The kept years, as text ("2027,2028"). Anything that is not a year is left out, so a damaged mark can never lock anything. */
export function nyRead(raw: unknown): number[] {
  const out: number[] = [];
  if (typeof raw === "string") for (const x of raw.slice(0, 400).split(",")) { const y = /^\d{4}$/.test(x) ? Number(x) : 0; if (y >= NY.from && !out.includes(y)) out.push(y); }
  return out.slice(-12);
}
export const nyAdd = (raw: unknown, year: number): string => nyRead([...nyRead(raw).filter((y) => y !== year), year].join(",")).join(",");
export const nyDrop = (raw: unknown, year: number): string => nyRead(raw).filter((y) => y !== year).join(",");

/** The moment itself, for an app that is open at midnight: true once, in the first minute and a half of 1 January, if the app was
 *  already looking at the clock before it (`was`), it has not been said this year, and nothing speaks against it now (`busy`: a call, a
 *  recording, private mode and so on). A Mac that slept through midnight gets nothing small: the scene comes at the next start. */
export function nyMoment(was: number, now: number, zone: string | undefined, said: readonly number[], busy: boolean): boolean {
  if (busy || !(now > was)) return false;
  const a = nyDay(was, zone), b = nyDay(now, zone), before = nyDay(now - NY.moment, zone);
  if (!a || !b || !before) return false;
  return b.y >= NY.from && b.m === 1 && b.d === 1 && a.y < b.y && before.y < b.y && nyFirst(b.y, said);
}
