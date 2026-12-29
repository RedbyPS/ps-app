// Master 1.80 (gos-perf, the developer: the phone app "feels a bit clunky"): every sync check (about every 25 s while Master is open)
// saved the WHOLE local copy of the vault again (every sealed record, several MB) even when nothing had changed. That
// copy is built and handed to IndexedDB on the page's main thread: 38 ms at 3000 fictional records and 61 ms at 6000
// in Chromium slowed 6x (tests/savedmark.test.ts notes), a dropped frame or three every 25 s.
// SavedMark remembers exactly what the last save wrote (each record object and the parts the vault changes in place:
// its sealed text, time, deleted flag and the sends lists keepedits.ts replaces), so a save with nothing new skips
// the records and keeps writing the small meta record as before. Any difference at all writes everything as before.
// Plain code, no browser imports.

// 1.93 capture correction: the outbox flags sync sets in place (recheck, waitOn) count too, so a parked or refused row is
// saved on the phone as on every other device.
type RowLike = { ct?: unknown; updated_at?: unknown; deleted?: unknown; sent?: unknown; past?: unknown; recheck?: unknown; waitOn?: unknown };
type Snap = Map<string, readonly unknown[]>;
const parts = (r: RowLike): readonly unknown[] => [r, r.ct, r.updated_at, r.deleted, r.sent, r.past, r.recheck, r.waitOn];

export class SavedMark {
  private at: { account: string; rows: Snap; out: Snap } | null = null;
  /** What `rows` and `outbox` hold right now, taken when their copies for the save are made. */
  snap(m: ReadonlyMap<string, RowLike>): Snap {
    const s: Snap = new Map();
    for (const [id, r] of m) s.set(id, parts(r));
    return s;
  }
  /** The save of `account` that wrote these snaps finished. */
  done(account: string, rows: Snap, out: Snap) { this.at = { account, rows, out }; }
  /** True only when the last finished save for this account wrote exactly what `rows` and `outbox` hold now. */
  same(account: string, rows: ReadonlyMap<string, RowLike>, outbox: ReadonlyMap<string, RowLike>): boolean {
    const a = this.at;
    if (!a || a.account !== account) return false;
    return equal(a.rows, rows) && equal(a.out, outbox);
  }
  forget() { this.at = null; }
}

function equal(s: Snap, m: ReadonlyMap<string, RowLike>): boolean {
  if (s.size !== m.size) return false;
  for (const [id, r] of m) {
    const p = s.get(id);
    if (!p) return false;
    const q = parts(r);
    for (let i = 0; i < q.length; i++) if (p[i] !== q[i]) return false;
  }
  return true;
}
