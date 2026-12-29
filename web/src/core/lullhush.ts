// Master 1.88 Lullaby D4: while a Lullaby sleep keeps Master quiet (core/lullaby.ts lullAlertsUntil and lullMeetUntil), every
// "is this muted?" check in the page says yes (core/dnd.ts dndMutes), so the page's own alerts, sounds and the plans it
// hands the Mac and the phone go quiet without each one knowing about Lullaby. The person's own wake alarms never ask it.
// Set by src/sleepmode/hush.ts, which reads the open sleep; off (never quiet) until then and in every pure test.
// Two deadlines (coordinator ruling, Gate 2 Astra 9 and Fable 4): "alerts" for every Master alert, "meetings" for meeting
// reminders of meetings not on the skip list (a Night light sleep nobody woke from brings those back at the wake time,
// everything else 4 hours later).
export type LullHushWhat = "alerts" | "meetings";
type Deadlines = number | { alerts: number; meetings: number };
/** The provider answers until when (ms) each kind stays quiet; a plain number is both. */
let provider: (now: number) => Deadlines = () => 0;
export function setLullHush(f: ((now: number) => Deadlines) | null) { provider = f ?? (() => 0); }
/** Until when Master stays quiet for `what` (ms), or 0 when it is not quiet now. */
export function lullHushUntil(now = Date.now(), what: LullHushWhat = "alerts"): number {
  try {
    const v = provider(now);
    const u = typeof v === "number" ? v : v[what];
    return typeof u === "number" && u > now ? u : 0;
  } catch { return 0; }
}
export const lullHush = (now = Date.now(), what: LullHushWhat = "alerts"): boolean => lullHushUntil(now, what) > 0;
