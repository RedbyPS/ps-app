// Master 1.90 Timeline widgets, the main window half (the rules are core/timelinewidgets.ts; the contract is
// ps-handover-notes/v190/timeline-widgets/interface.md). Runs in the page that holds the vault, on the Mac only, so reminders
// and desktop cards work with the Tab list closed.
// - Sends {type:"tlw:next", sid, items} (each widget's due reminder, else its next one) and {type:"tlw:desk", sid, cards} (the Keep
//   on desktop cards) whenever either changes, every 30 seconds it looks again, and at once on a vault change.
// - Signed out, locked, another account, a helper role or private mode on: tlw:next with drop (the Mac shows nothing) and no desk cards.
// - Hears back islandAction "tlw": "shown|<key>|<sid>" writes the seen mark (once, synced; only for this unlock of this owner);
//   "closed" and "dropped" write nothing; "deskOff|<wid>|<sid>" turns Keep on desktop off. {type:"tlw:get"} sends both again.
// What it reads is already on this device (settings: timelines, birthday, hidden built ins, the widgets and their seen marks).
// Nothing is downloaded or uploaded for it except those two settings writes.
import type { Snapshot } from "./core/vault";
import { vaultStore } from "./core/vault";
import { settingsData } from "./core/select";
import { saveSettings } from "./core/actions";
import { allLines, type Line } from "./core/timelines";
import { ackOf, cleanSeen, cleanWidgets, storedWidgets, deskCards, deskMessage, nextMessage, reminderItems, seenAfter, sessionFor, widgetOpPatch, type TwSession } from "./core/timelinewidgets";
import type { Settings } from "./core/model";

type Post = (m: object) => void;
let post: Post = () => {};
let session: TwSession | null = null;
let lastNext = "", lastDesk = "";
const mint = () => { const b = new Uint8Array(9); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""); };
const ownerNow = (s: Snapshot) => (s.status === "unlocked" && s.role === "owner" && s.userId ? s.userId : null);

/** A timeline at time t, or null when it is gone or hidden (a built in removed). */
export const lineFinder = (st: Pick<Settings, "timelines" | "birthday" | "timelineHidden">) =>
  (id: string, t: number): Line | null => allLines(st.timelines || [], t, st.birthday, st.timelineHidden).find((l) => l.id === id) ?? null;
/** Every timeline id on show now (custom and built in): a widget pointing anywhere else is cleaned up on the next write. */
export const liveTimelineIds = (st: Pick<Settings, "timelines" | "birthday" | "timelineHidden">, now: number) =>
  new Set(allLines(st.timelines || [], now, st.birthday, st.timelineHidden).map((l) => l.id));

/** One look: works out both lists and tells the Mac when either changed. */
export function tlwTick(now = Date.now()) {
  const s = vaultStore.get();
  session = sessionFor(session, ownerNow(s), mint);
  const st = session ? settingsData(s) : null;
  const quiet = !st || st.privateMode === true;   // private mode: a reminder or a desk card would show a title
  const ws = st ? cleanWidgets(st.timelineWidgets) : {};
  const find = st ? lineFinder(st) : () => null;
  const next = JSON.stringify(nextMessage(quiet ? null : session, quiet ? null : reminderItems(ws, find, cleanSeen(st?.timelineWidgetSeen), now)));
  const desk = JSON.stringify(deskMessage(quiet ? null : session, quiet ? null : deskCards(ws, find, now)));
  if (next !== lastNext) { lastNext = next; post(JSON.parse(next)); }
  if (desk !== lastDesk) { lastDesk = desk; post(JSON.parse(desk)); }
}
/** The Mac woke, changed time zone or clock, or its native side restarted: it hears both lists again. */
export function tlwResend() { lastNext = ""; lastDesk = ""; tlwTick(); }

/** From the Mac: {type:"islandAction", action:"tlw", id}. */
export function tlwIslandAction(id: unknown) {
  const s = vaultStore.get();
  const account = ownerNow(s);
  const ack = account && session?.who === account ? ackOf(id, session) : null;
  if (!account || !ack) return;
  if (ack.act === "shown") {
    void saveSettings((cur) => { const n = seenAfter(cur?.timelineWidgetSeen, ack.key, storedWidgets(cur?.timelineWidgets)); return n ? { timelineWidgetSeen: n } : null; }, account)
      .then(() => tlwTick()).catch(() => {});
  } else if (ack.act === "deskOff") {
    void saveSettings((cur) => (cur ? widgetOpPatch({ op: "desk", id: ack.wid, on: false }, cur, liveTimelineIds(cur, Date.now()), Date.now()) : null), account).catch(() => {});
  }
}

let started = false;
/** Starts once, from src/master.ts (Master on a Mac only). */
export function startTlWatch(p: Post) {
  if (started) return;
  started = true;
  post = p;
  let t = 0;
  vaultStore.subscribe(() => { window.clearTimeout(t); t = window.setTimeout(() => tlwTick(), 250); });
  window.setInterval(() => tlwTick(), 30_000);
  // The Mac's native side may have restarted without a word: it hears both lists again every few minutes.
  window.setInterval(() => tlwResend(), 5 * 60_000);
  tlwTick();
}
