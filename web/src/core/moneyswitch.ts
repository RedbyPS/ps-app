// The currency converter at the Mac's search bar (core/currency.ts, ps-mac MoneyBar.swift): its switch and the person's own currencies.
// The switch is the feature "spotlight-money" in core's features.json, off until switched on, stored per person in settings.squadFeatures like
// Second Computer, so it follows the person to every Mac. Pure, so tests import it directly.
import { switchOn, type Account } from "./features.ts";
import { nameOf } from "./money-names.ts";

export const MONEY_FEATURE = "spotlight-money";
export const MONEY_MOST = 4;

declare module "./model" {
  interface Settings {
    /** The converter's currencies in their order, the first one is the large one. Missing: MONEY_START. */
    moneyMine?: string[];
  }
}

/** What stands on the sheet until the person picks their own. */
export const moneyStart = (red: boolean): string[] => ["USD", "GBP", "EUR", ...(red ? ["GEL"] : [])];
export const moneySwitch = (squadFeatures: unknown, account: Account): boolean => switchOn(MONEY_FEATURE, squadFeatures, account);
/** One to four known currencies, none twice; null when nothing of it is one. */
export function cleanMoneyMine(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const o = [...new Set(v.filter((c): c is string => typeof c === "string" && nameOf(c) !== c))].slice(0, MONEY_MOST);
  return o.length ? o : null;
}
export const moneyMine = (v: unknown, red: boolean): string[] => cleanMoneyMine(v) ?? moneyStart(red);
/** Another currency in this place. One that stands elsewhere changes places with it, so none is ever there twice; "" takes the place away. */
export function moneyPlaced(list: readonly string[], at: number, code: string): string[] {
  const o = [...list], was = o[at], other = code ? o.indexOf(code) : -1;
  if (!code) { if (o.length > 1) o.splice(at, 1); return o; }
  if (other >= 0 && was) o[other] = was;
  else if (other >= 0) return o;
  o[Math.min(at, o.length)] = code;
  return o;
}
