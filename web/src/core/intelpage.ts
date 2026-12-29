// Master Intelligence, the main page's logic (Master 1.91), with everything it touches passed in (deps), so tests/intelpage.test.ts can
// lock, switch accounts, turn the setting off or change a task at any moment. src/intel.ts only wires it to the real vault.
// The manager's review of 6e4fdf62 (17 Dec 2026):
//  1. Privacy: the cooldowns live in memory only (never localStorage, never a task id or a name on disk) and are cleared on a lock,
//     a sign out or another account.
//  2. Scheduling: the look 600 ms after a click captures the owner and the vault generation; any gate change (lock, unlock, another
//     account, the setting or Time spent turned off, private mode) cancels it at once, even before a card exists, and it checks the
//     capture again before it reads any history.
//  3. A Yes is checked at the real write: the guard (`check`) given to the write runs where the change is written, and requires the
//     same generation and account, the page gates (setting, private mode, Do Not Disturb) and the same suggestion on the same
//     history (core/intelflow.ts verdictYes, which also checks the task is still open on the same list).
//  4. "Do this first" is ONE guarded change of the working set (deps.focus: the chosen task off and the suggested one on, in one
//     write); when the guard fails nothing is written, so the original focus stays.
//  5. A break Yes: deps.startBreak re-reads the Pomodoro phase and length where it writes and starts nothing unless both are what
//     the card offered.
import * as I from "./intel.ts";
import * as F from "./intelflow.ts";
import * as B from "./intelbridge.ts";

export interface PageDeps {
  /** The vault now (status, role, account, records, settings). */
  view(): F.FlowView;
  /** The setting and Time spent on for this vault now. */
  enabled(): boolean;
  /** Master Do Not Disturb mutes the island now. */
  dnd(now: number): boolean;
  tz(): string;
  now(): number;
  today(): string;
  acctHash(account: string): string;
  post(m: object): void;
  later(f: () => void, ms: number): unknown;
  cancelLater(h: unknown): void;
  /** One write of the working set: `off` (if being worked on) taken off and `on` put first, in the same write; `check` runs inside
   *  the write and throws to write nothing. Resolves true when written. */
  focus(off: string | null, on: string, check: () => void, account: string): Promise<boolean>;
  /** Start the Pomodoro break with `op` only if, where it writes, the break that would start is exactly `len` minutes; `check` runs
   *  inside the write. Resolves true when started. */
  startBreak(op: "begin" | "skip", len: number, check: () => void, account: string): Promise<boolean>;
}

export const LOOK_MS = 600;
/** A card the Mac never answered (an older Mac, a crash) is let go after this, so later ones can come. */
export const PENDING_MS = 10 * 60_000;

export function createIntelPage(d: PageDeps) {
  let gen = 0, key = "";
  let timer: unknown = null;
  let pending: (F.Prompt & { key: string; gen: number; at: number }) | null = null;
  /** The cooldowns: in memory only, for one account. */
  let seen = I.emptySeen(), seenFor: string | null = null;

  const sessionKey = (v: F.FlowView) => `${v.status}|${v.role}|${v.userId}|${v.status === "unlocked" && d.enabled()}|${!!v.st.privateMode}`;
  /** The vault generation: a new one on every lock, unlock, sign out, account switch, setting turn or private mode turn. */
  function sync(): number {
    const v = d.view(), k = sessionKey(v);
    if (k !== key) {
      key = k; gen++;
      if (timer !== null) { d.cancelLater(timer); timer = null; }
      if (pending) { pending = null; d.post(B.cancelMessage(null)); }
      if (v.status !== "unlocked" || v.userId !== seenFor) { seen = I.emptySeen(); seenFor = v.status === "unlocked" ? v.userId : null; }
    }
    return gen;
  }
  const gates = (v: F.FlowView, now: number) => F.pageGate(v, d.enabled(), d.dnd(now));

  function look(trig: F.Trigger) {
    const g = sync(), v = d.view();
    if (v.status !== "unlocked" || !v.userId || !gates(v, d.now())) return;
    const cap = { account: v.userId, gen: g };
    if (timer !== null) d.cancelLater(timer);
    // A moment after the click, so its own save lands first; never on the click's own frame.
    timer = d.later(() => { timer = null; fire(trig, cap); }, LOOK_MS);
  }
  function fire(trig: F.Trigger, cap: { account: string; gen: number }) {
    // The capture again, before any history is read.
    if (sync() !== cap.gen) return;
    const v = d.view(), now = d.now();
    if (v.userId !== cap.account || !gates(v, now)) return;
    if (pending && now - pending.at > PENDING_MS) pending = null;
    if (pending) return;
    const p = F.suggestFor(v, trig, now, d.tz());
    if (!p || p.account !== cap.account) return;
    const k = I.pairKey(p.found), day = d.today();
    if (!I.mayShow(seen, k, now, day)) return;
    const b = p.found.kind === "break" ? F.breakNow(v.st, now) : null;
    const card = I.cardOf(p.found, p.pid, d.tz(), b ? b.len : null);
    const msg = B.cardMessage(p.found, card, d.acctHash(p.account), p.page, { yes: I.INTEL_WORDS.yes, no: I.INTEL_WORDS.no, how: I.INTEL_WORDS.how });
    if (B.checkCard(msg).length) return;   // never send what the contract does not allow
    pending = { ...p, key: k, gen: cap.gen, at: now };
    d.post(msg);
  }

  async function yes(p: NonNullable<typeof pending>, pid: string) {
    /** The whole check, at the click and again inside the write. Throws when anything moved. */
    const check = () => {
      if (sync() !== p.gen) throw new Error("Vault changed.");
      const v = d.view(), now = d.now();
      if (v.userId !== p.account || !gates(v, now)) throw new Error("Vault changed.");
      const x = F.verdictYes(p, pid, v, true, now, d.tz());
      if (!x.ok) throw new Error(`Refused: ${x.why}.`);
      return x;
    };
    let v: F.Verdict;
    try { v = check(); } catch { d.post(B.doneMessage(pid, false)); return; }
    if (!v.ok) return;
    try {
      if (v.act === "gym") { d.post(B.gymMessage(pid)); return; }   // the Mac opens Gym in the Tab list; nothing is written or logged
      const done = v.act === "focus" ? await d.focus(v.off, v.task, () => { check(); }, p.account)
        : await d.startBreak(v.op, v.len, () => { const x = check(); if (!x.ok || x.act !== "break" || x.op !== v.op || x.len !== v.len) throw new Error("Break changed."); }, p.account);
      d.post(B.doneMessage(pid, done));
    } catch { d.post(B.doneMessage(pid, false)); }
  }

  function message(m: { type?: string }): boolean {
    if (m.type !== "intelAnswer") return false;
    const a = B.cleanAnswer(m);
    if (!a) return true;   // another version, or not a valid answer: ignored
    sync();
    const p = pending;
    // A stale click (no prompt out, another prompt, or another account's): refused, nothing changes.
    if (!p || p.pid !== a.pid || d.acctHash(p.account) !== a.acct) { if (a.act === "yes") d.post(B.doneMessage(a.pid, false)); return true; }
    if (a.act === "shown") { seen = I.noteShown(seen, p.key, d.now(), d.today()); return true; }
    if (a.act === "how") return true;   // the evidence view is up: the prompt stays
    pending = null;
    if (a.act === "yes") void yes(p, a.pid);
    return true;   // no, escape, timeout, dropped, evidenceClosed: nothing changes
  }

  return {
    tick: (id: string) => look({ kind: "tick", id }),
    work: (id: string) => look({ kind: "work", id }),
    /** The vault changed (any change): a gate change cancels the waiting look and any card at once. */
    changed: () => { sync(); },
    message,
    /** For tests: what is held now. */
    peek: () => ({ gen, timer: timer !== null, pending: pending ? pending.pid : null, seen }),
  };
}
