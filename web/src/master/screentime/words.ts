// Every visible word the new Screen time adds, in one place.
import type { Compare } from "../../core/stday.ts";

/** 3h 12m, 45m, under 1m. */
export const minutes = (m: number, some = true) => (m < 1 ? (some ? "under 1m" : "0m") : m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);
const span = (secs: number, about?: boolean) => { const m = Math.round(secs / 60); return about ? `About ${minutes(Math.max(10, Math.round(m / 10) * 10))}` : minutes(m); };
const short = (name: string) => (name.length > 30 ? `${name.slice(0, 28).trimEnd()}...` : name);
export const DEV = { mac: "Mac", gos: "phone" } as const;

export const TW = {
  title: "Screen time", kept: "Screen time today", mac: "Mac", phone: "Phone", which: "Which device", close: "Close",
  today: (d: string) => `Today on your ${d}`, since: (t: string) => `, since ${t}`, midnight: "midnight", on: (day: string, d: string) => `${day}, on your ${d}`,
  than: (c: Compare) => (c.dir === "same" ? "About the same as yesterday at this time." : `${span(c.secs, c.about)} ${c.dir} than yesterday at this time.`),
  thanUsual: (c: Compare) => (c.dir === "same" ? "About a usual day." : `${span(c.secs)} ${c.dir} than a usual day.`),
  past: "Already more than a usual whole day.",
  most: (name: string, part: number) => (part >= .5 ? `Mostly ${short(name)}${name.length > 30 ? "" : "."}` : `${short(name)} took the most.`),
  rest: (n: number) => (n === 1 ? "1 more app" : `${n} more apps`), fewer: "Show fewer",
  line: "The day as a line", days: "Other days", backToday: "Back to today",
  rangeToday: "Today", range: (h: number) => (h === 1 ? "Last hour" : `Last ${h} hours`), onLine: (name: string, t: string) => `${name}, ${t} today`, all: "All apps",
  tapApp: "Press an app above to see when you used it.", tapGap: "Press a gap to say why.",
  usual: (t: string) => `A usual day: ${t}`, midnightDays: "Other days run from midnight to midnight.",
  away: (t: string, back: string) => `Away ${t}, back at ${back}. Why?`, awayFrom: (a: string, b: string, t: string) => `Away from ${a} to ${b}, ${t}.`, sayWhy: "Say why", change: "Change", because: (r: string) => `Reason: ${r}.`,
  other: "Other", notNow: "Not now", saved: (r: string) => `Saved: ${r}.`, undo: "Undo", type: "Another reason", once: "Use once", keep: "Use and keep", drop: (r: string) => `Take ${r} off the list`,
  awayToday: "Away today",
  save: "Save this day as a file", counted: (d: string) => `Counted on your ${d}. Only app names and times, encrypted.`, sent: (d: string, t: string) => `Last sent from your ${d} at ${t}.`,
  none: (d: string) => `Nothing counted on your ${d} yet today.`, noneDay: "Nothing counted that day.",
  phoneHow: "It counts once it may see app usage: Settings, Day and time.",
  noLineMac: "No line from your Mac yet. It comes every 10 minutes while that Mac is on.", noLinePhone: "No line from your phone yet. It needs Usage access: Settings, Day and time.",
  turnOn: "Turn on", open: "Open Screen time",
} as const;
