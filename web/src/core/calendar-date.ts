const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
export interface Ymd { y: number; m: number; d: number }
/** "YYYY-MM-DD" to numbers, only for a real calendar date. */
export function parseYmd(iso: string | null | undefined): Ymd | null {
  const r = ISO.exec(iso || "");
  if (!r) return null;
  const y = Number(r[1]), m = Number(r[2]), d = Number(r[3]);
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  return { y, m, d };
}
export const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysIn = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
export const ymdIso = (x: Ymd) => `${String(x.y).padStart(4, "0")}-${String(x.m).padStart(2, "0")}-${String(x.d).padStart(2, "0")}`;
/** Today on this device, local time, as "YYYY-MM-DD". */
export const localIso = (t = new Date()) => ymdIso({ y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() });

/** A calendar day at UTC midnight. Date.UTC treats years 0 through 99 as 1900 through 1999. */
export function utcDay(x: Ymd): Date {
  const t = new Date(0);
  t.setUTCFullYear(x.y, x.m - 1, x.d);
  return t;
}
