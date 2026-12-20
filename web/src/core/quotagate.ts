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
