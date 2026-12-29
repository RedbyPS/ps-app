// DEV ONLY: Master 1.88 Lullaby with fictional data, for the frame captures (ps-handover-notes/v188/lullweb).
// /dev-lullaby?show=chooser|woke[&look=analogue][&from=button|center]. Never imported in production builds (App.tsx DEV guard).
import { fakeDocs } from "./fake";
import { __devLoad } from "../core/vault";
import type { Doc } from "../core/model";
import { lullCard, wokeCard } from "../core/lullaby";
import { makeLog } from "../core/sleep";
import { cleanLook } from "../core/sleepmode";
import { devShow } from "../sleepmode/lullaby";

const H = 3_600_000;
export function startLullabyFake() {
  const q = new URLSearchParams(location.search);
  const look = q.get("look") === "analogue"
    ? { color: "teal", face: "analogue", dial: "numbers", hand: "sweep", bg: "#070a18", secs: true }
    : { color: "amber", font: "thin", secs: true, bg: "black" };
  const docs: Doc[] = fakeDocs().filter((d) => d.kind !== "settings");
  docs.push({ id: "settings-dev", ws: null, kind: "settings", data: { sleepMode: { look, alarms: [{ id: "a1", at: "07:30", on: true }] } }, author: null, updatedAt: new Date().toISOString() } as Doc);
  __devLoad(docs);
  const open = (show: string, from: string) => {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const ev = (id: string, title: string, at: number, extra: Record<string, unknown> = {}) =>
      ({ id, title, start: iso(at), end: iso(at + 0.5 * H), allDay: false, link: "https://meet.google.com/abc-defg-hij", attendees: [], ...extra });
    // Two calls inside an 8 hour sleep and one after it (fictional).
    const events = [ev("m1", "Design review", now + 6.2 * H), ev("m2", "Weekly sync", now + 7.4 * H), ev("m3", "Lunch call", now + 12 * H)] as never[];
    const btn = document.querySelector(".slp-btn");
    const r = btn?.getBoundingClientRect();
    const island = { x: innerWidth / 2 - 62, y: 11, w: 124, h: 36 };   // a phone's island, top centre
    const origin = from === "island" ? island : from === "center" || !r ? null : { x: r.left, y: r.top, w: r.width, h: r.height };
    if (show === "woke") {
      const day = (ms: number) => { const d = new Date(ms); return d; };
      const logs = [7.1, 6.4, 0, 8.2, 7.6, 5.9, 7.25].map((h, i) => {
        if (!h) return null;
        const end = now - (6 - i) * 24 * H; void day;
        return makeLog({ start: end - h * H, end, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, src: "sleepmode" }, new Date(now));
      }).filter(Boolean) as never[];
      devShow({ woke: wokeCard({ id: "wdev", mins: 435, woke: now, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, logs, target: 420 }), wokeOrigin: origin });
    } else {
      devShow({ card: lullCard({ id: "ldev", look: cleanLook(look), last: { mode: "night", how: "for", mins: 480 }, events, st: { privateMode: false } as never, now, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }), origin });
    }
  };
  const w = window as unknown as { __lullOpen: typeof open; __lullReady: boolean };
  w.__lullOpen = open;
  w.__lullReady = true;
  if (q.get("wait") !== "manual") window.setTimeout(() => open(q.get("show") || "chooser", q.get("from") || "button"), Number(q.get("wait") || 1200));
}
