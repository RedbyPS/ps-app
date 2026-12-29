// Egress incident (19 Dec 2026): the Supabase organisation went over its egress quota and the vault project answered HTTP 402
// (exceed_egress_quota). Every device kept syncing, polling and reconnecting into those answers.
// Round 2 (review r1): a narrow pause of the AUTOMATIC background loops only (flush, the paced pull and nudge, the probe and
// the Realtime reconnect, core/vault.ts). It starts only on a 402, or the provider's own exceed_*_quota code, answered to one
// of those loops' own requests to the vault project (isLoopPath). No request is ever blocked or rewritten: unlock, setup,
// join, recovery, pairing and every other project's client run exactly as before, and show no new words. While paused the
// loops send nothing; after the wait (15 minutes, doubling to 4 hours) ONE designated read (probe) goes, single flight, and
// only that probe's own result (its generation) may end or grow the pause.
// Pure: no imports, so tests/quotagate.test.ts runs it with plain values.

export const PAUSE_FIRST_MS = 15 * 60_000;
export const PAUSE_MAX_MS = 4 * 60 * 60_000;
/** A probe that got no usable answer (no network, a login missing, a server error): the next one after this. */
export const RETRY_MS = 60_000;

/** The provider's own code for a project over its usage quota (exceed_egress_quota and its kin). */
const QUOTA_CODE = /exceed_[a-z_]+_quota/;
/** A quota restriction: HTTP 402, or the provider's code in the body. */
export function isQuotaAnswer(status: number, body = ""): boolean {
  return status === 402 || QUOTA_CODE.test(body);
}
/** The background loops' own requests to the vault project (path only): the only ones that can start a pause. */
export function isLoopPath(pathname: string): boolean {
  return /\/rest\/v1\/(records|inbox|workspace_keys|rpc\/vault_probe)$/.test(pathname);
}

export interface PauseState { until: number; step: number }
export interface PauseStore { load(): PauseState | null; save(s: PauseState | null): void }

export class LoopPause {
  until = 0;
  step = 0;
  /** Bumped by every change of the pause; a probe's result counts only while its own generation is the current one. */
  gen = 0;
  /** The generation of the probe in flight (0: none). */
  probing = 0;
  private store?: PauseStore;
  constructor(store: PauseStore | undefined, now: number) { this.store = store; this.load(now); }
  /** Reads the stored pause (also when another open page changed it). A restored deadline is never more than one wait
   *  from now (a clock correction cannot impose a longer one). */
  load(now: number) {
    let s: PauseState | null = null;
    try { s = this.store?.load() ?? null; } catch { s = null; }
    if (s && Number.isFinite(s.until) && Number.isFinite(s.step) && s.step > 0) {
      this.step = Math.min(Math.max(s.step, PAUSE_FIRST_MS), PAUSE_MAX_MS);
      this.until = Math.min(s.until, now + this.step);
    } else { this.step = 0; this.until = 0; }
    this.probing = 0; this.gen++;
  }
  paused(): boolean { return this.step > 0; }
  /** Paused, and no probe due now. */
  waiting(now: number): boolean { return this.step > 0 && (this.probing > 0 || now < this.until); }
  /** The one probe may start now: its generation, or null (not paused, not due, or one already in flight). */
  begin(now: number): number | null {
    if (!this.step || this.probing || now < this.until) return null;
    this.probing = ++this.gen;
    return this.probing;
  }
  /** A quota answer. `gen` undefined: a loop's own request (starts a pause only when none is on); else that probe's answer
   *  (grows the wait only while it is the current probe). true: the pause started or grew now (one log line). */
  refused(now: number, gen?: number): boolean {
    if (gen === undefined ? this.step > 0 : gen !== this.probing) return false;
    this.step = this.step ? Math.min(this.step * 2, PAUSE_MAX_MS) : PAUSE_FIRST_MS;
    this.until = now + this.step;
    this.probing = 0; this.gen++;
    this.save();
    return true;
  }
  /** The current probe's read succeeded: the pause ends. true when it did. */
  succeeded(gen: number): boolean {
    if (!this.step || gen !== this.probing) return false;
    this.step = 0; this.until = 0; this.probing = 0; this.gen++;
    this.save();
    return true;
  }
  /** The current probe got no usable answer: the next one a minute later, the wait unchanged. */
  failed(now: number, gen: number) {
    if (gen !== this.probing) return;
    this.probing = 0; this.gen++;
    this.until = now + RETRY_MS;
    this.save();
  }
  private save() {
    try { this.store?.save(this.step ? { until: this.until, step: this.step } : null); } catch { /* this page only */ }
  }
}

/** One line for the log (the observed status, no content, no address). */
export function pauseLog(status: number, step: number, now: number, until: number): string {
  return `vault: the server answered ${status} with its quota restriction; background sync paused, every change kept on this device, one probe in ${Math.round((until - now) / 60_000)} min (wait ${Math.round(step / 60_000)} min)`;
}

// ---------- the per record cap on stale refusals (core/vault.ts flush) ----------
/** Two quick rounds are normal (refused, merged with the server's newer copy, sent again on it). */
export const STALE_FREE = 2;
/** Minutes to wait after the third, fourth, ... refusal of one record in a run. */
export const STALE_WAIT_MIN = [1, 2, 4, 8, 15, 30, 60] as const;
/** A record quiet this long after its last refusal (or its wait) starts a new run. */
export const STALE_QUIET_MS = 10 * 60_000;
export interface StaleRun { n: number; last: number; until: number }
/** The server refused this record's change again for a newer copy at `now`. */
export function staleAgain(prev: StaleRun | undefined, now: number): StaleRun {
  const fresh = !prev || now > Math.max(prev.last, prev.until) + STALE_QUIET_MS;
  const n = fresh ? 1 : prev!.n + 1;
  const waits = n - STALE_FREE;
  const until = waits > 0 ? now + STALE_WAIT_MIN[Math.min(waits, STALE_WAIT_MIN.length) - 1] * 60_000 : 0;
  return { n, last: now, until };
}
export const staleWaiting = (r: StaleRun | undefined, now: number) => !!r && now < r.until;
/** One line for the log (the record's id start only, never its content). */
export function staleLog(id: string, r: StaleRun, now: number): string {
  return `vault: change ${id.slice(0, 8)} keeps meeting a newer copy on the server (${r.n} times); kept on this device, next try in ${Math.round((r.until - now) / 60_000)} min`;
}

// ---------- capacity warnings (next release, design master-capacity section 2): block first ----------
// A confirmed restriction is read from the provider's own answer, with no usage data at all. The token is bounded and
// stands alone (the live sign in answer has it only in its message: "... violations: exceed_egress_quota").
const QUOTA_TOKEN_ANY = /(?:^|[^a-z0-9_])(exceed_([a-z_]{1,40})_quota)(?![a-z0-9_])/;
export interface QuotaHit { code: string; quota: string | null }
/** 402 with an exceed_*_quota token in its code or message: that quota. 402 without one: "restricted" (no quota named,
 *  so never any upgrade advice). Anything else (another status, a token without 402): null. */
export function parseQuota(status: number, body: unknown = ""): QuotaHit | null {
  if (Number(status) !== 402) return null;
  let text = "";
  if (typeof body === "string" && body.length <= 8192 && body.trimStart().startsWith("{")) {
    try { body = JSON.parse(body); } catch { /* a plain message */ }
  }
  if (typeof body === "string") text = body;
  else if (body && typeof body === "object") {
    const o = body as { code?: unknown; error_code?: unknown; message?: unknown; msg?: unknown; error?: unknown };
    text = [o.code, o.error_code, o.message, o.msg, o.error].map((x) => (typeof x === "string" ? x : "")).join(" ");
  }
  const m = QUOTA_TOKEN_ANY.exec(text.slice(0, 2000));
  return m ? { code: m[1], quota: m[2] } : { code: "restricted", quota: null };
}

// Persist only reviewed, fixed operation names. Storage paths, filters, object IDs and grant parameters stay private.
// Password sign in and the designated loop probe have separate checks after validating the account or generation.
const OPERATIONS = ["role", "capacity", "whatsapp"] as const;
export type BlockOperation = typeof OPERATIONS[number];
function safeOperation(value: unknown): value is BlockOperation {
  return OPERATIONS.some((op) => op === value);
}
export interface BlockState {
  code: string; quota: string | null; since: number;
  /** The newest refusal (review r1, 6: recovery is judged against it, never against the episode's start). */
  at?: number;
  /** Omitted for dynamic or unrecognised operations. Only a designated proof can then clear the block. */
  op?: BlockOperation;
}
/** Stored: the block, or only when it was last cleared (so an answer sent before a recovery never brings it back). */
export type BlockStored = (BlockState & { clearedAt?: number }) | { clearedAt: number };
export interface BlockStore { load(): BlockStored | null; save(s: BlockStored | null): void }
export interface BlockRequest { sentAt: number; clearedAt: number }
/** One per project: the provider confirmed a restriction (sign in, the session refresh, or any answer of this project).
 *  It never blocks or rewrites a request by itself; callers read it to keep background work quiet. Cleared only by the
 *  designated recovery proof (the probe's success, a successful sign in) or a successful retry of the refused operation
 *  sent after its newest refusal. */
export class QuotaBlocked {
  state: BlockState | null = null;
  /** When it was last cleared (this page or another of the project). */
  clearedAt = 0;
  private store?: BlockStore;
  private subs = new Set<() => void>();
  constructor(store?: BlockStore) { this.store = store; this.load(false); }
  /** Reads the stored state (another page of the project may have changed it). A change is published to subscribers
   *  (review r1, 6), so locked screens and extras on every page agree. true: it changed. */
  load(notify = true): boolean {
    type Raw = Partial<BlockState & { clearedAt: number }>;
    const read = (): Raw | null => { try { return (this.store?.load() ?? null) as Raw | null; } catch { return null; } };
    const s = read();
    const before = this.state;
    // A stale event, missing key or malformed value is not recovery evidence.
    if (!s) return false;
    const last = before?.at ?? before?.since ?? 0;
    const cleared = Number.isFinite(s.clearedAt) ? Number(s.clearedAt) : 0;
    if (s.code === undefined) {
      if (!cleared || cleared < last) return false;
      this.state = null;
    } else {
      const match = typeof s.code === "string" && /^(?:restricted|exceed_([a-z_]{1,40})_quota)$/.exec(s.code);
      if (!match || typeof s.since !== "number" || !Number.isFinite(s.since)) return false;
      const at = Number.isFinite(s.at) ? Number(s.at) : s.since;
      if (at < Math.max(last, this.clearedAt)) return false;
      this.state = { code: match[0], quota: match[1] ?? null, since: s.since, at, ...(safeOperation(s.op) ? { op: s.op } : {}) };
    }
    this.clearedAt = Math.max(this.clearedAt, cleared);
    const changed = JSON.stringify(this.state) !== JSON.stringify(before);
    if (!changed) this.state = before;
    if (changed && notify) this.emit();
    return changed;
  }
  blocked(): boolean { return !!this.state; }
  observeRequest(sentAt: number): BlockRequest { return { sentAt, clearedAt: this.clearedAt }; }
  /** A quota answer to a request (`op`) sent at `sentAt`: kept (the first time it is seen keeps its start; a named quota
   *  replaces "restricted"); the newest refusal and its operation are noted. An answer to a request sent before the last
   *  clear is stale and changes nothing. true: the block started or its code changed. */
  hit(h: QuotaHit, now: number, request = this.observeRequest(now), op?: BlockOperation): boolean {
    // A peer may have cleared this episode while the response body was being read. Its event can arrive later.
    if (this.store) this.load();
    // In a millisecond tie the recovery wins if it was not yet observed at dispatch.
    if (request.sentAt < this.clearedAt ||
        (request.sentAt === this.clearedAt && request.clearedAt < this.clearedAt)) return false;
    const was = this.state;
    const keep = was && (was.code === h.code || h.code === "restricted") ? was : null;
    const reason = keep ?? h;
    this.state = { code: reason.code, quota: reason.quota, since: was?.since ?? now,
      at: Math.max(was?.at ?? was?.since ?? 0, now), ...(safeOperation(op) ? { op } : {}) };
    this.save();
    if (keep) return false;
    this.emit();
    return true;
  }
  /** A successful answer of `op` sent at `sentAt`: proof of recovery only for the refused operation itself, sent after
   *  its newest refusal. */
  recovered(op: BlockOperation | undefined, sentAt: number): boolean {
    const s = this.state;
    return !!s && !!s.op && s.op === op && sentAt > (s.at ?? s.since);
  }
  /** Even a probe or sign in cannot clear a refusal which arrived while it was in flight. Every hit replaces state. */
  prove(startedWith: BlockState | null): boolean {
    if (!startedWith || startedWith !== this.state) return false;
    // A peer may already have recorded a newer refusal while its storage event is still queued.
    if (this.store && this.load()) return !this.state;
    return this.clear();
  }
  clear(now = Date.now()): boolean {
    if (!this.state) return false;
    this.state = null; this.clearedAt = now; this.save(); this.emit();
    return true;
  }
  subscribe(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  private emit() { this.subs.forEach((f) => { try { f(); } catch { /* a listener's own fault */ } }); }
  private save() { try { this.store?.save(this.state ? (this.clearedAt ? { ...this.state, clearedAt: this.clearedAt } : { ...this.state }) : this.clearedAt ? { clearedAt: this.clearedAt } : null); } catch { /* this page only */ } }
}
