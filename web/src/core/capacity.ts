// Capacity warnings.
// The provider contract, reusable for other providers later (AWS: no credentials and no integration now), and every rule
// that decides what is shown. Pure: no imports but the words, so the tests run it with plain values and a fake clock.
//
// Honest by construction:
// - "exact" only when `used` measures the same thing as the limit (Free database size against its 500 MB quota, device
//   free space); everything else is a lower bound, shown as "at least" and never with an amount or a percent left;
// - a Free quota is a hard limit, a Pro or Team amount is an included allowance (charged beyond it, or restricted when the
//   Spend Cap is on: the app cannot read the cap, so it says both);
// - egress has no supported live source: always "not available", never a number, never a warning;
// - only a live reading can start a warning (never cached, stale, failed, denied, unknown or not set up);
// - a confirmed block (core/quotagate.ts QuotaBlocked) overrides every warning and needs no usage data;
// - projects are never combined into one organisation (the client cannot read an organisation id).
import { CW, fill, quotaFamily, quotaName } from "./capacitywords.ts";

export type Kind = "block" | "egress" | "dbsize" | "disk" | "files" | "device" | "browser" | "repeat";
export type Provider = "supabase" | "local";
export interface Scope { level: "org" | "project" | "device" | "browser"; provider: Provider; id: string }
export type Bound = "exact" | "lower";
export type Freshness = "live" | "cached" | "stale";
export type ReadState = "ok" | "unknown" | "unavailable" | "failed" | "denied" | "notSetUp" | "notLinked" | "primaryOnly";
export interface Reading {
  kind: Kind; scope: Scope; bound: Bound;
  used: number | null; limit: number | null | "unlimited"; unit: "bytes" | "count";
  limitKind: "hard" | "allowance" | null;
  limitSource: "provider" | "plan-docs" | null;
  asOf: number | null; resetAt: number | null; resetSource: "user" | null;
  freshness: Freshness; complete: boolean;
  state: ReadState;
  source: string;
  block?: { code: string; quota: string | null; since: number };
  /** A saved reading is shown, and the latest refresh of it failed (review r1, 6). */
  refreshFailed?: boolean;
}

// ---------- published plan quotas (Supabase docs, 20 Dec 2026), used only once the person set their plan ----------
export type Plan = "free" | "pro" | "team";
export const PLANS: Plan[] = ["free", "pro", "team"];
export const PLAN_LABEL: Record<Plan, string> = { free: CW.planFree, pro: CW.planPro, team: CW.planTeam };   // Supabase's own product names
const GB = 1_000_000_000, MB = 1_000_000;
export const PLAN_QUOTAS: Record<Plan, { dbsize?: number; disk?: number; files: number; egress: number; kind: "hard" | "allowance" }> = {
  free: { dbsize: 500 * MB, files: 1 * GB, egress: 5 * GB, kind: "hard" },
  pro: { disk: 8 * GB, files: 100 * GB, egress: 250 * GB, kind: "allowance" },
  team: { disk: 8 * GB, files: 100 * GB, egress: 250 * GB, kind: "allowance" },
};
export const cleanPlan = (v: unknown): Plan | null => (PLANS as unknown[]).includes(v) ? v as Plan : null;
export const cleanResetDay = (v: unknown): number | null => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 28 ? n : null; };

export const STALE_MS = 24 * 3_600_000;

/** Bytes in the units Supabase bills in (decimal), one decimal under 10. `down`: rounded down, for a lower bound (an
 *  "at least" amount is never shown above what was measured; review r1, 4). */
export function fmtBytes(n: number, down = false): string {
  if (!Number.isFinite(n) || n < 0) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0, scale = 1;
  while (n >= scale * 1000 && i < u.length - 1) { scale *= 1000; i++; }
  const precision = i && n < scale * 10 ? 10 : 1;
  const units = n / (scale / precision);
  const rounded = down ? Math.floor(units) : Math.round(units);
  return String(rounded / precision) + " " + u[i];
}
export function fmtAgo(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

// ---------- the aggregate answer of the guarded vault_capacity RPC (prepared, not deployed) ----------
export interface CloudSample { db: number; files: number; ro: boolean; at: number; got: number }
/** {v:1, db, files, ro, at}: numbers only, anything else is refused (never a guess). */
export function parseCapacity(data: unknown, got: number): CloudSample | null {
  const o = data && typeof data === "object" ? data as Record<string, unknown> : null;
  if (!o || o.v !== 1) return null;
  const { db, files, ro } = o;
  const at = typeof o.at === "string" ? Date.parse(o.at) : o.at;
  if (typeof db !== "number" || !Number.isSafeInteger(db) || db < 0 ||
      typeof files !== "number" || !Number.isSafeInteger(files) || files < 0 ||
      typeof ro !== "boolean" || typeof at !== "number" || !Number.isSafeInteger(at) || at <= 0 ||
      !Number.isSafeInteger(got) || got <= 0) return null;
  return { db, files, ro, at, got };
}
/** A cached sample (local storage) checked the same way. */
export function cleanSample(v: unknown): CloudSample | null {
  const o = v && typeof v === "object" ? v as Record<string, unknown> : null;
  if (!o || typeof o.got !== "number") return null;
  return parseCapacity({ v: 1, db: o.db, files: o.files, ro: o.ro, at: o.at }, o.got);
}

export type CloudState = "ok" | "unknown" | "failed" | "denied" | "notSetUp";
const freshOf = (s: CloudSample | null, live: boolean, now: number): Freshness => (!s ? "live" : now - s.got > STALE_MS ? "stale" : live ? "live" : "cached");

/** The project rows (database size, file storage, egress) from a sample, the read's state and the person's plan. */
export function cloudReadings(o: { sample: CloudSample | null; live: boolean; state: CloudState; plan: Plan | null; project: string; now: number; resetAt?: number | null }): Reading[] {
  const project: Scope = { level: "project", provider: "supabase", id: o.project };
  // Never combined: the organisation scope of a project is keyed by that project (no organisation id is known).
  const org: Scope = { level: "org", provider: "supabase", id: `org-of:${o.project}` };
  const q = o.plan ? PLAN_QUOTAS[o.plan] : null;
  // An authorisation failure or removal of the function takes precedence over any earlier sample.
  const sample = o.state === "denied" || o.state === "notSetUp" ? null : o.sample;
  const st: ReadState = o.state === "denied" ? "primaryOnly" : sample ? "ok" : o.state === "ok" ? "unknown" : o.state;
  const refreshFailed = o.state === "failed" && !!sample;
  const base = { unit: "bytes" as const, asOf: sample?.got ?? null, freshness: freshOf(sample, o.live && !refreshFailed, o.now), complete: !!sample,
    state: st, source: "rpc vault_capacity", resetAt: null, resetSource: null, limitSource: q ? "plan-docs" as const : null, ...(refreshFailed ? { refreshFailed } : {}) };
  // Only database bytes are measured. On paid plans those bytes give a lower bound against the included disk allowance.
  const db: Reading = { ...base, kind: "dbsize", scope: project, bound: q?.disk ? "lower" : "exact",
    used: sample?.db ?? null, limit: q?.dbsize ?? q?.disk ?? null, limitKind: q?.kind ?? null };
  // File storage is an organisation quota; this project's own files are a lower bound of it.
  const files: Reading = { ...base, kind: "files", scope: org, bound: "lower", used: sample?.files ?? null, limit: q?.files ?? null, limitKind: q?.kind ?? null };
  const egress: Reading = { kind: "egress", scope: org, bound: "lower", used: null, limit: q?.egress ?? null, limitKind: q?.kind ?? null, limitSource: q ? "plan-docs" : null,
    unit: "bytes", asOf: null, resetAt: o.resetAt ?? null, resetSource: o.resetAt ? "user" : null, freshness: "live", complete: false, state: "unavailable", source: "none (dashboard only)" };
  return [db, files, egress];
}
/** A project the app has no measurement link to (Cincee, unconfigured on purpose). */
export function notLinkedReading(project: string): Reading {
  return { kind: "dbsize", scope: { level: "project", provider: "supabase", id: project }, bound: "lower", used: null, limit: null, unit: "bytes",
    limitKind: null, limitSource: null, asOf: null, resetAt: null, resetSource: null, freshness: "live", complete: false, state: "notLinked", source: "none" };
}

export interface DeviceSpace { available: number; total: number; asOf: number }
/** The bridge reply ({available, total, asOf} bytes, the app's own volume): checked, else null (an {error} reply too). */
export function cleanDevice(v: unknown): DeviceSpace | null {
  const o = v && typeof v === "object" ? v as Record<string, unknown> : null;
  if (!o || o.error !== undefined) return null;
  if (typeof o.available !== "number" || typeof o.total !== "number") return null;
  const available = o.available, total = o.total;
  const asOf = typeof o.asOf === "string" ? Date.parse(o.asOf) : o.asOf;
  if (typeof asOf !== "number" || !Number.isSafeInteger(asOf) || asOf <= 0 || !Number.isSafeInteger(available) || !Number.isSafeInteger(total) || total <= 0 || available < 0 || available > total) return null;
  return { available, total, asOf };
}
export function deviceReading(d: DeviceSpace | null, source: "macOS volume" | "Android StatFs", now: number): Reading {
  return { kind: "device", scope: { level: "device", provider: "local", id: source === "macOS volume" ? "mac" : "phone" }, bound: "exact",
    used: d ? d.total - d.available : null, limit: d ? d.total : null, limitKind: d ? "hard" : null, limitSource: d ? "provider" : null, unit: "bytes",
    asOf: d?.asOf || null, resetAt: null, resetSource: null, freshness: d && d.asOf && now - d.asOf > STALE_MS ? "stale" : "live", complete: !!d,
    state: d ? "ok" : "unknown", source };
}
/** navigator.storage.estimate(): the browser's allowance for this site, never the disk. Never warns. */
export function browserReading(e: { usage?: number; quota?: number } | null, now: number): Reading {
  const ok = !!e && Number.isSafeInteger(e.usage) && (e.usage as number) >= 0 && Number.isSafeInteger(e.quota) && (e.quota as number) > 0;
  return { kind: "browser", scope: { level: "browser", provider: "local", id: "browser" }, bound: "exact", used: ok ? e!.usage! : null,
    limit: ok ? e!.quota! : null, limitKind: null, limitSource: ok ? "provider" : null, unit: "bytes", asOf: ok ? now : null, resetAt: null, resetSource: null,
    freshness: "live", complete: ok, state: ok ? "ok" : "unknown", source: "StorageManager estimate" };
}

// ---------- the 10% rule (exact) and the 90% rule (lower bound) ----------
export const WARN_LEFT = 0.10, REARM_LEFT = 0.15;
export const LOWER_WARN = 0.90, LOWER_REARM = 0.85;
export interface AlertRec { cycle: string; limit: number; fired: boolean; dismissed: boolean }
export type Alerts = Record<string, AlertRec>;
export const alertKey = (r: Pick<Reading, "kind" | "scope">) => `${r.scope.provider}:${r.scope.level}:${r.scope.id}:${r.kind}`;

/** The cycle a warning belongs to: the reset day the person entered (1 to 28), else the calendar month (UTC). */
export function cycleKey(resetDay: number | null, now: number): string {
  const d = new Date(now);
  if (resetDay && resetDay >= 1 && resetDay <= 28) {
    let y = d.getUTCFullYear(), m = d.getUTCMonth();
    if (d.getUTCDate() < resetDay) { m--; if (m < 0) { m = 11; y--; } }
    return `d:${y}-${String(m + 1).padStart(2, "0")}-${String(resetDay).padStart(2, "0")}`;
  }
  return `m:${d.toISOString().slice(0, 7)}`;
}

/** A reading the rules may judge: live, measured, against a real number (the provider's, or plan docs). */
export function judgeable(r: Reading): boolean {
  return r.state === "ok" && r.freshness === "live" && r.complete && r.used !== null && typeof r.limit === "number" && r.limit > 0
    && (r.limitSource === "provider" || r.limitSource === "plan-docs") && r.kind !== "egress" && r.kind !== "browser" && r.kind !== "block";
}

export interface Warning { key: string; kind: Kind; scope: Scope; bound: Bound; limitKind: Reading["limitKind"]; used: number; limit: number }
/** Applies the rules to the readings. Once per (scope, kind, cycle); re-armed by a live reading back under the line (15%
 *  left, or a lower bound under 85%), a new cycle, or a raised limit. A fired warning stays until dismissed (or re-armed). */
export function applyRule(readings: Reading[], prev: Alerts, resetDay: number | null, now: number): { alerts: Alerts; shown: Warning[] } {
  const alerts: Alerts = { ...prev };
  const shown: Warning[] = [];
  const cycle = cycleKey(resetDay, now);
  for (const r of readings) {
    const key = alertKey(r);
    let rec: AlertRec | undefined = alerts[key];
    if (rec && rec.cycle !== cycle) rec = undefined;
    if (judgeable(r)) {
      const limit = r.limit as number, used = r.used as number;
      if (rec && limit > rec.limit) rec = undefined;
      const low = r.bound === "exact" ? limit - used <= WARN_LEFT * limit : used >= LOWER_WARN * limit;
      const back = r.bound === "exact" ? limit - used >= REARM_LEFT * limit : used < LOWER_REARM * limit;
      if (rec?.fired && back) rec = undefined;
      if (!rec?.fired && low) rec = { cycle, limit, fired: true, dismissed: false };
      if (rec) rec = { ...rec, limit };
    }
    if (rec) alerts[key] = rec; else delete alerts[key];
    if (rec?.fired && !rec.dismissed && judgeable(r) && typeof r.limit === "number" && r.used !== null) {
      shown.push({ key, kind: r.kind, scope: r.scope, bound: r.bound, limitKind: r.limitKind, used: r.used, limit: r.limit });
    }
  }
  return { alerts, shown };
}
export function dismissAlert(prev: Alerts, key: string): Alerts {
  return prev[key] ? { ...prev, [key]: { ...prev[key], dismissed: true } } : prev;
}
export function cleanAlerts(v: unknown): Alerts {
  const out: Alerts = {};
  if (!v || typeof v !== "object") return out;
  for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 40)) {
    const o = x && typeof x === "object" ? x as Record<string, unknown> : null;
    if (o && typeof o.cycle === "string" && Number.isFinite(Number(o.limit))) out[k.slice(0, 200)] = { cycle: o.cycle.slice(0, 20), limit: Number(o.limit), fired: o.fired === true, dismissed: o.dismissed === true };
  }
  return out;
}

// ---------- words for rows, warnings, blocks and sign in (all from capacitywords.ts) ----------
export function rowName(r: Pick<Reading, "kind">): string {
  switch (r.kind) {
    case "dbsize": return CW.rowDb;
    case "disk": return CW.rowDisk;
    case "files": return CW.rowFiles;
    case "egress": return CW.rowEgress;
    case "device": return CW.rowDevice;
    case "browser": return CW.rowBrowser;
    default: return "";
  }
}
export function scopeName(r: Pick<Reading, "scope">): string {
  return r.scope.level === "project" ? CW.scopeProject : r.scope.level === "org" ? CW.scopeOrg : r.scope.level === "browser" ? CW.scopeBrowser : CW.scopeDevice;
}
/** The value line and the notes under it, for the Capacity panel. */
export function rowLines(r: Reading, now: number): { value: string; notes: string[] } {
  const notes: string[] = [];
  const when = r.asOf ? fill(r.freshness === "stale" ? CW.stale : r.freshness === "cached" ? CW.cached : CW.measured, { ago: fmtAgo(now - r.asOf) }) : "";
  if (r.kind === "egress") return { value: CW.egress, notes: [] };
  if (r.state === "notLinked") return { value: CW.notLinked, notes: [] };
  if (r.state === "notSetUp") return { value: CW.notSetUp, notes: [] };
  if (r.state === "primaryOnly") return { value: CW.primaryOnly, notes: [] };
  if (r.state !== "ok" || r.used === null) return { value: CW.failed, notes: [] };
  if (r.kind === "browser") return { value: fill(CW.browser, { used: fmtBytes(r.used), quota: fmtBytes(Number(r.limit)) }), notes: [CW.browserNote] };
  if (r.kind === "device") return { value: fill(CW.deviceFree, { free: fmtBytes(Number(r.limit) - r.used), total: fmtBytes(Number(r.limit)) }), notes: when ? [when] : [] };
  let value: string;
  if (typeof r.limit !== "number") value = fill(CW.noPlan, { used: fmtBytes(r.used, r.bound === "lower") });
  else if (r.kind === "dbsize" && r.bound === "lower") value = fill(CW.paidDb, { used: fmtBytes(r.used, true), limit: fmtBytes(r.limit) });
  else if (r.bound === "lower") { value = fill(CW.atLeast, { used: fmtBytes(r.used, true), limit: fmtBytes(r.limit) }); notes.push(CW.atLeastNote); }
  else value = fill(CW.exact, { used: fmtBytes(r.used), limit: fmtBytes(r.limit), left: fmtBytes(Math.max(0, r.limit - r.used)) });
  if (typeof r.limit === "number") notes.push(r.limitKind === "hard" ? CW.hardNote : CW.allowanceNote);
  if (when) notes.push(when);
  if (r.refreshFailed) notes.push(CW.failed);
  return { value, notes };
}
/** The list line of a warning. Device warnings never mention plans or Supabase. */
export function warningLine(w: Warning): string {
  if (w.kind === "device") return fill(w.scope.id === "phone" ? CW.phoneLow : CW.macLow, { free: fmtBytes(Math.max(0, w.limit - w.used)) });
  const resource = rowName(w);
  if (w.bound === "lower") {
    const pct = Math.floor(w.used / (w.limit / 100));
    return fill(w.kind === "dbsize" ? CW.paidDbWarning : CW.lowerBound, { resource, pct });
  }
  if (w.limitKind === "allowance") return fill(CW.allowance, { resource });
  return fill(CW.nearlyFull, { resource, left: fmtBytes(Math.max(0, w.limit - w.used)) });
}
export interface BlockLike { code: string; quota: string | null }
/** The block's list lines: what happened, the help that matches the quota and the plan, and the saved line only when
 *  everything on this device is saved (Grace's saving lines win otherwise). */
export function blockLines(b: BlockLike, plan: Plan | null, allSaved: boolean): string[] {
  const first = b.code === "restricted" || !b.quota ? CW.restricted : fill(CW.blockSync, { quota: quotaName(b.quota, b.code) });
  return [first, blockHelp(b, plan), ...(allSaved ? [CW.savedStay] : [])];
}
/** The packet help line that matches the quota and the plan (Free, Pro or Team, unset; database; file; any other; a 402
 *  that gave no reason). Device space and unrelated errors never get it. */
export function blockHelp(b: BlockLike, plan: Plan | null): string {
  if (b.code === "restricted" || !b.quota) return CW.restrictedHelp;
  const fam = quotaFamily(b.quota);
  return fam === "egress" ? (plan === "free" ? CW.helpEgressFree : plan ? CW.helpEgressPaid : CW.helpEgressNoPlan)
    : fam === "db" ? CW.helpDb : fam === "files" ? CW.helpFiles : CW.helpOther;
}
/** The verified, unlocked list in local only mode (review r1, 3): the sign in block, that the copy was opened (Grace
 *  verified the passphrase), and the help for that quota and plan. */
export function localBlockLines(b: BlockLike, plan: Plan | null): string[] {
  return [...signInLines(b, { hasCopy: true, opened: true }), blockHelp(b, plan)];
}
/** The lock and sign in screens' note (review r1, 3): the stored block line only while no refusal is shown; a refusal says
 *  its own reason (a block refusal already carries the block's words), so an unrelated one never gets the block attached. */
export function lockNote(blockLine: string | null, err: string | null | undefined): string | null {
  return blockLine && !err ? blockLine : null;
}
/** The sign in and lock lines: the block, and whether this device has a copy. "Opened from this device's copy." only after
 *  Grace's local unlock verified the passphrase and opened it (opened true). No account details, no contents. */
export function signInLines(b: BlockLike, o: { hasCopy: boolean | null; opened: boolean }): string[] {
  const first = b.code === "restricted" || !b.quota ? CW.signInRestricted : fill(CW.signInQuota, { quota: quotaName(b.quota, b.code) });
  if (o.opened) return [first, CW.opened];
  if (o.hasCopy === false) return [first, CW.noCopy];
  return [first];
}

// ---------- blocks: one row per project, never combined (no organisation id is known to the client) ----------
export interface ProjectBlock { project: string; org: string | null; block: { code: string; quota: string | null; since: number } | null }
/** Two projects are shown as one only when both carry the same provider confirmed organisation id (none do today). */
export function blockRows(list: ProjectBlock[]): { scope: Scope; block: NonNullable<ProjectBlock["block"]>; projects: string[] }[] {
  const out = new Map<string, { scope: Scope; block: NonNullable<ProjectBlock["block"]>; projects: string[] }>();
  for (const p of list) {
    if (!p.block) continue;
    const id = p.org ? `org:${p.org}` : `project:${p.project}`;
    const have = out.get(id);
    if (have) { have.projects.push(p.project); if (p.block.since < have.block.since) have.block = { ...have.block, since: p.block.since }; continue; }
    out.set(id, { scope: { level: p.org ? "org" : "project", provider: "supabase", id: p.org ?? p.project }, block: p.block, projects: [p.project] });
  }
  return [...out.values()];
}

// ---------- the sampler: single flight, every 6 h at most, never while local, paused, blocked, hidden or not primary ----------
export type RpcResult = { ok: true; data: unknown } | { ok: false; why: "missing" | "denied" | "failed" | "offline" | "quota" };
export type Reason = "open" | "nudge" | "panel" | "manual";
export const DUE_AGE = 6 * 3_600_000, PANEL_AGE = 15 * 60_000, MANUAL_GAP = 60_000;
export const RETRY_AFTER = [5 * 60_000, 30 * 60_000, 2 * 3_600_000] as const;
export interface SampleCache { load(): CloudSample | null; save(s: CloudSample | null): void }
export interface SamplerDeps {
  read(): Promise<RpcResult>;
  now(): number;
  /** Unlocked, signed in, the primary owner, not local only, not paused, not blocked, the page visible. */
  may(): boolean;
}

export class CapacitySampler {
  sample: CloudSample | null = null;
  /** The sample was read in this session (else it came from the scoped cache). */
  live = false;
  state: CloudState = "unknown";
  lastTry = 0;
  fails = 0;
  nextRetry = 0;
  calls = 0;
  private cache: SampleCache | null = null;
  private inflight: Promise<void> | null = null;
  private subs = new Set<() => void>();
  private deps: SamplerDeps;
  constructor(deps: SamplerDeps) { this.deps = deps; }
  /** A session starts (an unlock of one account on one project): its own scoped cache, if any. */
  begin(cache: SampleCache | null) {
    this.cache = cache; this.state = "unknown"; this.live = false; this.lastTry = 0; this.fails = 0; this.nextRetry = 0;
    try { this.sample = cache?.load() ?? null; } catch { this.sample = null; }
    this.emit();
  }
  /** Lock, sign out, forget this device, another project or account: memory and the scoped cache go. */
  end() {
    try { this.cache?.save(null); } catch { /* gone already */ }
    this.cache = null; this.sample = null; this.live = false; this.state = "unknown"; this.lastTry = 0; this.fails = 0; this.nextRetry = 0;
    this.emit();
  }
  /** Would this reason send the one read now? */
  due(reason: Reason): boolean {
    const now = this.deps.now();
    if (this.inflight || this.state === "notSetUp" || this.state === "denied" || !this.deps.may()) return false;
    if (reason === "manual") return now - this.lastTry >= MANUAL_GAP;
    if (this.fails > 0) return now >= this.nextRetry;
    const age = this.sample ? now - this.sample.got : Infinity;
    return age > (reason === "panel" ? PANEL_AGE : DUE_AGE);
  }
  /** One opportunity (unlock, the existing 5 s nudge or a return to the page, the panel, Measure now). true: a read went out. */
  poke(reason: Reason): boolean {
    if (!this.due(reason)) return false;
    this.lastTry = this.deps.now();
    this.calls++;
    this.inflight = this.run().finally(() => { this.inflight = null; this.emit(); });
    return true;
  }
  settled(): Promise<void> { return this.inflight ?? Promise.resolve(); }
  private async run() {
    const cache = this.cache;
    let r: RpcResult;
    try { r = await this.deps.read(); } catch { r = { ok: false, why: "failed" }; }
    if (cache !== this.cache) return;   // the session ended meanwhile: its answer is dropped
    const now = this.deps.now();
    if (r.ok) {
      const s = parseCapacity(r.data, now);
      if (s) { this.sample = s; this.live = true; this.state = "ok"; this.fails = 0; this.nextRetry = 0; try { cache?.save(s); } catch { /* memory only */ } return; }
      r = { ok: false, why: "failed" };
    }
    this.live = false;
    if (r.why === "missing" || r.why === "denied") {
      this.sample = null;
      try { cache?.save(null); } catch { /* memory only */ }
      this.state = r.why === "missing" ? "notSetUp" : "denied";
      return;
    }
    if (this.sample) this.state = "failed";
    // Review r1, 1: a quota answer stops the reads only while it leaves the sampler ineligible (the block was recorded);
    // otherwise it is a failure like any other, with the bounded backoff.
    if (r.why === "quota" && !this.deps.may()) return;
    this.fails++;
    this.nextRetry = this.fails <= RETRY_AFTER.length ? now + RETRY_AFTER[this.fails - 1] : Infinity;   // then stop until the next unlock
    this.state = "failed";
  }
  subscribe(f: () => void) { this.subs.add(f); return () => { this.subs.delete(f); }; }
  private emit() { this.subs.forEach((f) => { try { f(); } catch { /* listener */ } }); }
}

// ---------- the early repeat-sync signal (counts only; never ids, titles or contents) ----------
/** One record's retry facts, its id already dropped: how many times it met a newer copy or was refused, and when last. */
export interface RetryFact { n: number; last: number }
export const REPEAT_RECORDS = 3, REPEAT_ONE = 6, REPEAT_WINDOW = 3_600_000, REPEAT_QUIET = 30 * 60_000;
export class RepeatWatch {
  episode: { start: number; n: number; dismissed: boolean } | null = null;
  /** The facts now: the line's record count, or 0 when nothing shows. */
  update(facts: RetryFact[], now: number): number {
    const recent = facts.filter((f) => now - f.last <= REPEAT_WINDOW);
    const backoff = recent.filter((f) => f.n >= REPEAT_RECORDS).length;   // three or more: a backoff wait has started
    const hot = backoff >= REPEAT_RECORDS || recent.some((f) => f.n >= REPEAT_ONE);
    const lastAny = facts.reduce((t, f) => Math.max(t, f.last), 0);
    // Drained, or 30 quiet minutes: the episode ends (and a new one needs fresh retries).
    if (!facts.length || now - lastAny >= REPEAT_QUIET) { this.episode = null; return 0; }
    if (hot) {
      const n = Math.max(backoff, 1);
      if (!this.episode) this.episode = { start: now, n, dismissed: false };
      else this.episode.n = n;
    }
    return this.episode && !this.episode.dismissed ? this.episode.n : 0;
  }
  dismiss() { if (this.episode) this.episode.dismissed = true; }
}
export const repeatLine = (n: number) => (n > 1 ? fill(CW.repeatMany, { n }) : CW.repeatOne);
