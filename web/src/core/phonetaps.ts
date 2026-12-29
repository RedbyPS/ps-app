// Master 1.89 taps189: a tap on a phone notification action (Done on a reminder, an alarm's Acknowledge, the gym's Yes, the day
// countdown's answers, Mark done, Dismiss and Remind me in on a mail, chat or G Squad card) is never lost and never lands in
// the wrong account. 1.88 built this and took it back (Gate 2, Astra r5 findings 3, 4, 5); this is the rebuilt one.
//
// The phone's shell (ps-gos TapBox.kt, Taps.kt) keeps each tap on its disk with a checked durable write before it posts it
// here, with its durable id (pid), the account whose vault made the notification (account) and when it was tapped (tapAt).
// It sends a tap only to an open vault of that account, and takes it off its disk only when this page answers
// {type:"tap:ack", pid, account}. Here, in the page:
//  - a tap is applied only while that account's own vault is open and loaded; one for another account is never applied
//    (it is dropped from this page's memory and logged without content: the shell still keeps it for its own account);
//  - it is acknowledged only once EVERY part of its effect is saved (in the vault's unsent changes on disk, or taken by
//    the server): a reminder's answer AND its task's tick; a Mark done's tick AND its message's dismiss. "retry" means
//    not now (a save failed, the vault changed, a fresh copy did not come in time): no acknowledgement, tried again
//    later (a minute, then longer), and the shell offers it again at the next open;
//  - a tap sent again (a replay after the page or the phone died between parts) is the same tap: each part looks at what
//    is already saved and does only what is missing.
// Pure: gos/bridge.ts wires it, src/phonetaps.ts applies each kind (tests/phonetaps.test.ts).

import { SKEW_MS, timesOf } from "./fieldtimes.ts";

export type TapOwner = { status: string; role?: string | null; userId?: string | null; /** the vault's own copy is loaded */ ready: boolean };
/** tapAt: when it was tapped ON THE VAULT'S CLOCK (fix2, Astra M6: taken once, when the page first gets it); deviceAt:
 *  the same moment as the phone's own clock gave it. */
export type TapMsg = Record<string, unknown> & { pid: string; account: string; tapAt: number; deviceAt?: number };
/** saved: every part is saved, acknowledge it. retry: not now, keep it and try again later. */
export type TapResult = "saved" | "retry";
export type TapApply = (m: TapMsg) => Promise<TapResult>;

const PID = /^[A-Za-z0-9_-]{1,80}$/;
const ACCOUNT = /^[A-Za-z0-9_-]{1,80}$/;
/** A kept tap from the shell (its id, its account and its time), or null. */
export function tapOf(m: Record<string, unknown>): TapMsg | null {
  if (typeof m.pid !== "string" || !PID.test(m.pid) || typeof m.account !== "string" || !ACCOUNT.test(m.account)) return null;
  if (typeof m.tapAt !== "number" || !Number.isFinite(m.tapAt) || m.tapAt <= 0) return null;
  return m as TapMsg;
}
/** That account's own vault is open, as an owner. */
export const tapOpenFor = (o: TapOwner, account: string) => o.status === "unlocked" && o.role === "owner" && o.userId === account;

/** May a phone tap made at `tapAt` tick this task now? Not when its done field was changed after the tap: the tap counts as
 *  a change made at that time, and the newer change stays (core/fieldtimes.ts). With no time known (a copy an older build
 *  wrote) a new answer ticks as before, and a replayed one only when the server has nothing newer than the tap. */
export function tapMayTick(d: { data: unknown; updatedAt?: string | null }, tapAt: number, answerNew: boolean): boolean {
  if ((d.data as { done?: boolean }).done) return false;
  const t = timesOf(d.data), at = t?.ok ? t.t.done : undefined;
  if (typeof at === "number") return at <= tapAt;
  if (answerNew) return true;
  const up = d.updatedAt ? Date.parse(d.updatedAt) : NaN;
  return !(Number.isFinite(up) && up > tapAt + SKEW_MS);
}

/** The waits before trying a tap again: a minute, doubling, at most half an hour. */
/** The longest one try may take (Mark done waits up to 10 minutes for a fresh copy). */
export const APPLY_MAX_MS = 15 * 60_000;
export const retryWait = (tries: number) => Math.min(30 * 60_000, 60_000 * 2 ** Math.max(0, tries - 1));

export function phoneTaps(deps: {
  owner: () => TapOwner; apply: TapApply; ack: (pid: string, account: string) => void; log: (text: string) => void;
  now?: () => number; later?: (f: () => void, ms: number) => void;
  /** The phone's own clock to the vault's (core/vault.ts serverTime), once per tap. */
  normalize?: (deviceMs: number) => number;
}) {
  const now = deps.now ?? (() => Date.now());
  const later = deps.later ?? ((f: () => void, ms: number) => { setTimeout(f, ms); });
  const waiting = new Map<string, { m: TapMsg; after: number; tries: number }>();   // received, not saved yet
  const busy = new Map<string, object>();                                            // being applied now (and which try)
  const idleWait: (() => void)[] = [];
  const settle = () => { if (!busy.size) idleWait.splice(0).forEach((f) => f()); };
  function run() {
    const o = deps.owner();
    if (!o.ready && o.status === "unlocked") return;
    for (const [pid, w] of [...waiting]) {
      if (!tapOpenFor(o, w.m.account)) {
        // Another account's vault is open here: never applied in it. The shell keeps it on its disk for its own account.
        if (o.status === "unlocked") { waiting.delete(pid); deps.log("phone taps: a tap for another account was not applied here"); }
        continue;
      }
      if (!o.ready || w.after > now()) continue;
      waiting.delete(pid);
      const attempt = {};
      busy.set(pid, attempt);
      let p: Promise<TapResult>;
      try { p = deps.apply(w.m); } catch { p = Promise.resolve("retry"); }
      // A part that never answers (a wait that outlived its page state) counts as not now, never as saved.
      const cap = new Promise<TapResult>((res) => later(() => res("retry"), APPLY_MAX_MS));
      void Promise.race([p.catch((): TapResult => "retry"), cap]).then((r) => {
        if (busy.get(pid) !== attempt) return;   // an earlier try that answered late
        const acked = r === "saved" && tapOpenFor(deps.owner(), w.m.account);
        if (acked) deps.ack(pid, w.m.account);
        busy.delete(pid);
        if (!acked) {
          const tries = w.tries + 1, wait = retryWait(tries);
          waiting.set(pid, { m: w.m, after: now() + wait, tries });
          later(run, wait);
        }
        settle();
      });
    }
  }
  return {
    /** A message from the shell: true when it was a kept tap (handled here, whatever its account). */
    receive(raw: Record<string, unknown>): boolean {
      if (typeof raw.pid !== "string") return false;
      const m = tapOf(raw);
      if (!m) { deps.log("phone taps: a tap that does not read was left to the shell"); return true; }
      if (busy.has(m.pid)) return true;                                   // the same tap, still being applied
      const was = waiting.get(m.pid);
      // fix2 (Astra M6): the tap's time on the vault's clock, taken once; an offer sent again keeps the first one.
      const at = was ? was.m : { ...m, tapAt: deps.normalize ? deps.normalize(m.tapAt) : m.tapAt, deviceAt: m.tapAt };
      waiting.set(m.pid, { m: at, after: 0, tries: was?.tries ?? 0 });   // sent again (the shell's next offer): try it now
      run();
      return true;
    },
    /** The vault changed (or a wait is over): taps waiting for their own account's vault go now. */
    run,
    waiting: () => waiting.size,
    busy: () => busy.size,
    /** Resolves once no tap is being applied (or after maxMs): a background check waits for them before it locks. */
    idle(maxMs = 10_000): Promise<boolean> {
      if (!busy.size) return Promise.resolve(true);
      return new Promise((res) => { const t = setTimeout(() => res(false), maxMs); idleWait.push(() => { clearTimeout(t); res(true); }); });
    },
  };
}
