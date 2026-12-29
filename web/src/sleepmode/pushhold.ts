// Master 1.88 Lullaby (Gate 2, Astra 8): the iPhone's reminder pushes follow a sleep started on ANY device.
// The iPhone web app hands the server its own push queue (src/remweb.ts, supabase/migrations/040_web_push.sql push_queue:
// a reminder id and a time per row, never words). A phone whose web app is closed cannot drop the pushes it queued before
// the sleep, and iOS shows every push that arrives. So whichever device sees a sleep begin holds this owner's queued pushes
// that would buzz before the sleep's alerts deadline (core/lullaby.ts lullAlertsUntil), and whichever device sees it end
// puts the ones still ahead back.
// - "Held" is the existing sent_at column set to HELD_AT, a moment long past: the sender only takes rows with sent_at null
//   (supabase/functions/rem-push/index.ts), and a phone's own new schedule (push_set_schedule) leaves them alone. Nothing
//   new on the server: the owner's own rows through the existing row level security.
// - What the server is sent: row ids, HELD_AT or null, and "now" in the read. Never the sleep (its mode, wake time or
//   AI answer), never a meeting, never a reminder's words. It can see which of its own queued rows were held, as it already
//   sees Done (push_clear).
// Nothing here runs by itself: only when a sleep someone started begins or ends (sleepmode/lullaby.ts). Pure rules here
// (tests/lullaby-gate2.test.ts); the Supabase calls are sleepmode/pushhold-db.ts.
// Gate 2 r3 (Astra 4): only a success confirms a hold or a put back; a server error is tried again like a dropped
// connection, spaced out up to ten minutes; only a project without the push table counts as done without one.
// Gate 2 r2 (Astra 8): a hold or a put back that did not reach the server is tried again until it does (pushFollow), and
// a page that opens after a sleep puts back what one held (once for each owner it opens with). A held push for a
// reminder answered Done since is never put back: Done's push_clear passes over held rows (040_web_push.sql), so the
// page drops it instead (`done`), and 043_push_clear_held.sql (prepared, not deployed) lets push_clear take them too.
import { AUTO_ID, cycleDay, type RemindRec } from "../core/remind.ts";

export const HELD_AT = "1970-01-01T00:00:00.000Z";
export interface QRow { id: number; sub_id: string; rem_id: string; fire_at: string; sent_at?: string | null }
export interface PushDb {
  /** This owner's unsent pushes still ahead (every registered phone). */
  pending(now: number): Promise<QRow[]>;
  /** The pushes a sleep held. */
  held(): Promise<QRow[]>;
  hold(ids: number[]): Promise<void>;
  release(ids: number[]): Promise<void>;
  drop(ids: number[]): Promise<void>;
}
const ms = (iso: string) => Date.parse(iso);
const same = (a: QRow, b: QRow) => a.sub_id === b.sub_id && a.rem_id === b.rem_id && ms(a.fire_at) === ms(b.fire_at);

/** The unsent pushes a sleep holds: those that would buzz from now until `until` (the alerts deadline). */
export function toHold(rows: readonly QRow[], now: number, until: number): number[] {
  return rows.filter((r) => !r.sent_at && Number.isFinite(ms(r.fire_at)) && ms(r.fire_at) >= now && ms(r.fire_at) < until).map((r) => r.id);
}
/** After the sleep: held pushes still ahead go back (unless the phone already queued the same one again meanwhile), the
 *  rest are dropped (past, a repeat, unreadable, or `done`: its reminder was answered Done for that ring since). */
export function afterSleep(held: readonly QRow[], pending: readonly QRow[], now: number, done?: (r: QRow) => boolean): { release: number[]; drop: number[] } {
  const release: number[] = [], drop: number[] = [], back: QRow[] = [];
  for (const h of held) {
    const t = ms(h.fire_at);
    if (!Number.isFinite(t) || t <= now || pending.some((p) => p.id !== h.id && same(p, h)) || back.some((b) => same(b, h)) || done?.(h) === true) drop.push(h.id);
    else { release.push(h.id); back.push(h); }
  }
  return { release, drop };
}
/** One step: while quiet (`quietUntil` ahead) hold, otherwise put back what a sleep held. Never throws. */
export async function reconcilePush(db: PushDb, quietUntil: number, now: number): Promise<{ held: number; released: number; dropped: number }> {
  try { return await reconcileStep(db, quietUntil, now); }
  catch { return { held: 0, released: 0, dropped: 0 }; }   // no push tables on this project, offline: the phone's own schedule still follows when its app opens
}
type Counts = { held: number; released: number; dropped: number };
/** The same step, telling a failure (Gate 2 r2): throws when the server could not be asked or did not take a change, and
 *  before any change once `live` says the owner it was for is no longer the one open. */
export async function reconcileStep(db: PushDb, quietUntil: number, now: number, o: { done?: (r: QRow) => boolean; live?: () => boolean } = {}): Promise<Counts> {
  const out = { held: 0, released: 0, dropped: 0 };
  const live = () => { if (o.live && !o.live()) throw new Error("Vault changed."); };
  if (quietUntil > now) {
    const ids = toHold(await db.pending(now), now, quietUntil);
    live();
    if (ids.length) { await db.hold(ids); out.held = ids.length; }
    return out;
  }
  const held = await db.held();
  live();
  if (!held.length) return out;
  const pending = await db.pending(now);
  live();
  const { release, drop } = afterSleep(held, pending, now, o.done);
  if (release.length) { await db.release(release); out.released = release.length; }
  live();
  if (drop.length) { await db.drop(drop); out.dropped = drop.length; }
  return out;
}

/** Gate 2 r3 (Astra 4): the server says this project has no push table (PostgREST: no such relation, or none in its
 *  schema cache). Only this counts as done without a success; any other failure (no connection, a timeout, a gateway's
 *  "Service Unavailable" or "Bad Gateway") is tried again. */
export function noPushTable(e: unknown): boolean {
  const x = e as { code?: unknown; message?: unknown } | null;
  return x?.code === "42P01" || x?.code === "PGRST205"
    || /relation "?[\w.]*push_queue"? does not exist|could not find the table '?[\w.]*push_queue/i.test(String(x?.message ?? ""));
}
/** Gate 2 r3 (Astra 4): how long after the `fails`th failure in a row the next try waits: half a minute, doubling, at
 *  most ten minutes. */
export const RETRY_MS = 30_000, RETRY_MAX_MS = 10 * 60_000;
export const retryAfter = (fails: number) => Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** Math.max(0, Math.min(fails, 20) - 1));
/** Gate 2 r2 (Astra 8): one page's side of the sleep's pushes. `step` runs on every vault change, each half minute and on
 *  reconnect; it asks the server only when there is something to make sure of: the first time for each owner open here
 *  (a sleep that ended while this page was closed, or with every page closed, left holds: they go back now), when a
 *  sleep's quiet time begins, changes or ends, and again after a try that failed. Gate 2 r3 (Astra 4): only a success
 *  confirms; a project without the push table counts as done (as before), and any other failure is tried again, spaced
 *  out (retryAfter) until it goes; a new aim (the sleep began, changed or ended, or another owner) goes at once. */
export function pushFollow(db: PushDb, o: { done?: (r: QRow) => boolean; live?: (who: string) => boolean } = {}) {
  let owner: string | null = null, confirmed: string | null = null, running = false;
  let failed: string | null = null, fails = 0, nextAt = 0;
  return {
    async step(who: string | null, quietUntil: number, now: number): Promise<Counts | null> {
      if (who !== owner) { owner = who; confirmed = null; failed = null; }
      if (!who || running) return null;
      const want = quietUntil > now ? `hold ${quietUntil}` : "free";
      if (confirmed === want) return null;
      if (failed !== want) { failed = null; fails = 0; }
      else if (now < nextAt) return null;
      running = true;
      const live = () => owner === who && (o.live?.(who) ?? true);
      try {
        const r = await reconcileStep(db, quietUntil, now, { done: o.done, live });
        if (live()) { confirmed = want; failed = null; fails = 0; }
        return r;
      } catch (e) {
        if (!live()) return null;   // another owner open now: its own first step starts over
        if (noPushTable(e)) { confirmed = want; failed = null; fails = 0; }
        else { failed = want; fails++; nextAt = now + retryAfter(fails); }
        return null;
      } finally { running = false; }
    },
  };
}

/** Gate 2 r2 (Astra 8): a held push whose reminder was answered Done for the ring it was for (on any device, 1.87 too:
 *  Done's push_clear passes over held rows), turned off or removed since. Unknown (no reminders record here yet): kept. */
export function heldDone(rec: RemindRec | null, r: QRow, deviceTz: string): boolean {
  if (!rec) return false;
  const t = ms(r.fire_at);
  if (AUTO_ID.test(r.rem_id)) return !!rec.auto?.[r.rem_id]?.done;   // a due nag or P1 alarm: one occurrence of one task
  const rem = rec.list.find((x) => x.id === r.rem_id);
  if (!rem) return !!rec.gone?.[r.rem_id];   // removed on purpose (a reminder this copy does not know yet stays)
  if (!rem.on) return true;
  const st = rec.state[r.rem_id];
  return !!st?.done && Number.isFinite(t) && st.done === cycleDay(rem, t, deviceTz);
}
