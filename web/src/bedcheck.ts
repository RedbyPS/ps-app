// Master 1.87 bedtime check-in, the page half (the rules are core/bedcheck.ts). Runs in the page that holds the vault, inside the day
// countdown's engine (src/daycount.ts startDayCount), on the Mac only: the card comes out of the island (ps-mac BedCheck.swift).
// It sends {type:"bedCheck", card} when the card is due (card null when not), and hears back islandAction "bedCheck" with
// "shown|<end of day>" (saved once in settings.bedLog, so no other Mac shows it again tonight). The two buttons only close the
// card: nothing here ends the day or changes anything else.
//
// What it reads is already on this device: settings (bedLog, lastResetAt, autoReset) and the day log records (their Reset stamp),
// all sealed vault records, decrypted here. Nothing is downloaded or uploaded for it; the one write is the "shown" mark.
import type { Snapshot } from "./core/vault";
import { vaultStore } from "./core/vault";
import { dayLogs, settingsData } from "./core/select";
import { saveSettings } from "./core/actions";
import { bedCard, bedMessage, bedSeen, bedSessionFor, bedShownKey, seenOf, snoozesOf, BED, type BedCard, type BedSession } from "./core/bedcheck";
import type { DayView } from "./daycount";

type Post = (m: object) => void;
let last = "";
/** Master 1.88: this unlock of this owner (core/bedcheck.ts bedSessionFor); the Mac drops a card from any other. */
let session: BedSession | null = null;
/** A new session id (Master 1.91: the End day card's session too, src/daycount.ts). */
export const mint = () => { const b = new Uint8Array(9); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""); };
const ownerNow = (s: Snapshot) => (s.status === "unlocked" && s.role === "owner" && s.userId ? s.userId : null);

/** The card due now for this vault and countdown view, or null. The cheap checks first: the day log is read only on the evening
 *  of a third snooze. */
export function bedCardNow(s: Snapshot, v: DayView): BedCard | null {
  if (s.status !== "unlocked" || s.role !== "owner" || !v.on) return null;
  const key = v.st.endKey;
  if (!key || !(v.st.asking || v.st.snoozed)) return null;
  const st = settingsData(s);
  if (snoozesOf(st.bedLog, key) < BED.snoozes || seenOf(st.bedLog, key)) return null;
  const stamps: number[] = [];
  for (const d of dayLogs(s).values()) { const t = Date.parse(d.data?.missedAt ?? ""); if (Number.isFinite(t)) stamps.push(t); }
  const lr = Date.parse(st.lastResetAt ?? "");
  if (Number.isFinite(lr)) stamps.push(lr);
  return bedCard({ on: true, key, log: st.bedLog, stamps, autoReset: st.autoReset === "midnight", prefs: v.prefs, tz: v.tz, tonight: Date.parse(key) });
}

/** From the countdown's engine on the Mac, at each look: tells the Mac when the card changes. */
export function bedTick(s: Snapshot, v: DayView, post: Post) {
  session = bedSessionFor(session, ownerNow(s), mint);
  const msg = bedMessage(session, session ? bedCardNow(s, v) : null);
  const json = JSON.stringify(msg);
  if (json === last) return;
  last = json;
  post(msg);
}
/** The Mac's native side restarted: it hears the card again. */
export function bedResend(s: Snapshot, v: DayView, post: Post) { last = ""; bedTick(s, v, post); }

/** From the Mac's island: {type:"islandAction", action:"bedCheck", id}. "shown|<iso>|<session>": the card is on screen, marked once.
 *  "know|<iso>" and "bed|<iso>": the card was closed by a button; nothing is saved or changed. */
export function bedIslandAction(id: unknown) {
  const s = vaultStore.get();
  const account = ownerNow(s);
  // Master 1.88: only for a card sent in this unlock of this owner, never one from before a lock or from another account.
  const key = account && session?.who === account ? bedShownKey(id, session) : null;
  if (!account || !key) return;
  void saveSettings((cur) => (seenOf(cur?.bedLog, key) ? null : { bedLog: bedSeen(cur?.bedLog, key) }), account).catch(() => {});
}
