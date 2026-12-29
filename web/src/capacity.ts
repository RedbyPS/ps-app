// Capacity warnings (next release; design master-capacity v2 section 2): the runtime around the pure rules in
// core/capacity.ts. One store the Settings panel, the list line and the Mac's Tab list (a mirror of the main page) draw.
// - Cloud: the guarded vault_capacity read through core/vault.ts readVaultCapacity, from the sampler (single flight, every
//   6 h at most, asked by the existing 5 s nudge and the return to the page, never a timer of its own). Cached in memory and
//   in local storage keyed by project and account; cleared on lock, sign out, project or account change.
// - Device: the native bridge 'capacity:device' (Mac app volume, phone app files volume), or the browser's estimate for
//   this site. Memory only, never the vault, never synced.
// - Alerts, plan and reset day: this device's local storage only.
// - The block: core/vault.ts quotaBlock (per project, no account details).
import { useSyncExternalStore } from "react";
import {
  CapacitySampler, RepeatWatch, applyRule, blockLines, browserReading, cleanAlerts, cleanDevice, cleanPlan, cleanResetDay, cleanSample, cloudReadings,
  deviceReading, dismissAlert, localBlockLines, notLinkedReading, repeatLine, signInLines, warningLine, type Alerts, type DeviceSpace, type Plan, type Reading, type SampleCache, type Warning,
} from "./core/capacity";
import { PROJECT, allSaved, blockState, capacityQuiet, capacityScope, localMode, quotaBlock, readVaultCapacity, retryFacts, roleConfirmed, setCapacityHook, vaultStore } from "./core/vault";
import { GOS, gosPost, onShell } from "./gos/bridge";

type W = Window & { webkit?: { messageHandlers?: { ps?: { postMessage(m: string): void } } } };
const NATIVE_MAC = import.meta.env.MODE === "ps";
const DEVICE_GAP = 30 * 60_000;
const ls = {
  get(k: string): unknown { try { const t = localStorage.getItem(k); return t ? JSON.parse(t) : null; } catch { return null; } },
  set(k: string, v: unknown) { try { if (v === null || v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* this page only */ } },
  keys(prefix: string): string[] { try { return Object.keys(localStorage).filter((k) => k.startsWith(prefix)); } catch { return []; } },
};
const CLOUD = "ps.cap.cloud:", ALERTS = "ps.cap.alerts", PLAN = "ps.cap.plan:", RESET = "ps.cap.reset:";

export interface CapLine { kind: "block" | "warn" | "repeat"; key: string; lines: string[]; dismissable: boolean }
export interface CapView {
  /** A session is open (unlocked, synced). Locked and signed out screens get nothing but the block's first line. */
  open: boolean;
  primary: boolean;
  plan: Plan | null;
  resetDay: number | null;
  rows: { reading: Reading; project: "vault" | "cincee" | "device" }[];
  partial: boolean;
  busy: boolean;
  line: CapLine | null;
}
const EMPTY: CapView = { open: false, primary: false, plan: null, resetDay: null, rows: [], partial: false, busy: false, line: null };

// ---------- state ----------
const sampler = new CapacitySampler({
  read: readVaultCapacity,
  now: () => Date.now(),
  may: () => {
    const sc = capacityScope();
    return !!sc && sc.primary && !capacityQuiet() && navigator.onLine !== false && document.visibilityState !== "hidden";
  },
});
const repeat = new RepeatWatch();
let scopeKey = "", sampling = false;
let device: DeviceSpace | null = null, deviceAskedAt = 0;
/** Review r1, 5: the Mac's bridge answers only once native holds the unlocked state (the main page's state message, sent up
 *  to 120 ms after the unlock), so the first ask waits for it (capNativeState); an ask left unanswered is sent again at most
 *  twice, 5 s apart, then waits for the normal 30 minute cadence. */
let nativeUnlocked = false;
let devicePending: { at: number; tries: number } | null = null;
const DEVICE_RETRY = 5_000, DEVICE_TRIES = 2;
let browser: { usage?: number; quota?: number } | null = null;
let repeatN = 0;
let view: CapView = EMPTY;
let mirror: CapView | null = null;
const subs = new Set<() => void>();

const cacheFor = (k: string): SampleCache => ({ load: () => cleanSample(ls.get(CLOUD + k)), save: (s) => ls.set(CLOUD + k, s) });
const planKey = () => { const sc = capacityScope(); return sc ? `${sc.project}|${sc.userId}` : ""; };
export const capPlan = (): Plan | null => { const k = planKey(); return k ? cleanPlan(ls.get(PLAN + k)) : null; };
export const capResetDay = (): number | null => { const k = planKey(); return k ? cleanResetDay(ls.get(RESET + k)) : null; };

function readings(now: number): CapView["rows"] {
  const sc = capacityScope();
  const rows: CapView["rows"] = [];
  if (sc) {
    const plan = capPlan();
    for (const r of cloudReadings({ sample: sampler.sample, live: sampler.live, state: sc.primary ? sampler.state : roleConfirmed() ? "denied" : "unknown", plan, project: sc.project, now })) rows.push({ reading: r, project: "vault" });
    // Cincee (the developer's second project, same organisation): unconfigured on purpose (design v2), on the developer's own project only.
    if (sc.primary && vaultStore.get().red) rows.push({ reading: notLinkedReading("cincee"), project: "cincee" });
  }
  if (NATIVE_MAC || GOS) rows.push({ reading: deviceReading(device, GOS ? "Android StatFs" : "macOS volume", now), project: "device" });
  else rows.push({ reading: browserReading(browser, now), project: "device" });
  return rows;
}

function compute() {
  const now = Date.now();
  const sc = capacityScope();
  const rows = vaultStore.get().status === "unlocked" && (sc || NATIVE_MAC || GOS) ? readings(now) : [];
  const resetDay = capResetDay();
  const before = cleanAlerts(ls.get(ALERTS));
  const { alerts, shown } = applyRule(rows.map((r) => r.reading), before, resetDay, now);
  if (JSON.stringify(alerts) !== JSON.stringify(before)) ls.set(ALERTS, Object.keys(alerts).length ? alerts : null);
  const b = blockState();
  let line: CapLine | null = null;
  if (b && sc) {
    // In local only mode the sign in is what is blocked; the copy was opened by Grace's verified local unlock.
    line = localMode()
      ? { kind: "block", key: `block:${b.since}`, lines: localBlockLines(b, capPlan()), dismissable: false }
      : { kind: "block", key: `block:${b.since}`, lines: blockLines(b, capPlan(), safeAllSaved()), dismissable: false };
  } else if (shown.length && sc) line = warnLine(shown[0]);
  else if (shown.length && shown[0].kind === "device") line = warnLine(shown[0]);
  else if (repeatN && sc) line = { kind: "repeat", key: "repeat", lines: [repeatLine(repeatN)], dismissable: true };
  const cloud = rows.filter((r) => r.project === "vault" && r.reading.kind !== "egress");
  view = {
    open: !!sc, primary: !!sc?.primary, plan: capPlan(), resetDay, rows, busy: busyNow,
    partial: cloud.some((r) => r.reading.complete) && cloud.some((r) => !r.reading.complete && r.reading.state === "ok"),
    line,
  };
  subs.forEach((f) => f());
}
const warnLine = (w: Warning): CapLine => ({ kind: "warn", key: w.key, lines: [warningLine(w)], dismissable: true });
function safeAllSaved(): boolean { try { return allSaved(); } catch { return false; } }
let busyNow = false;

/** The session changed (unlock, lock, another account or project): scoped caches follow, never leak. */
function onVault() {
  const sc = capacityScope();
  const k = sc ? `${sc.project}|${sc.userId}` : "";
  if (k !== scopeKey) {
    if (sampling) sampler.end();
    sampling = false;
    scopeKey = k;
    repeat.episode = null; repeatN = 0;
    // Any other account's or project's cached reading goes (only this scope's may be read).
    for (const key of ls.keys(CLOUD)) if (!k || key !== CLOUD + k) ls.set(key, null);
    if (sc) askDevice(false);
  }
  if (!!sc?.primary !== sampling) {
    sampling = !!sc?.primary;
    if (sampling) { sampler.begin(cacheFor(k)); sampler.poke("open"); }
    else sampler.end();
  }
  compute();
}

function postDevice() {
  if (NATIVE_MAC) { try { (window as W).webkit?.messageHandlers?.ps?.postMessage(JSON.stringify({ type: "capacity:device" })); } catch { /* not inside the app */ } }
  else if (GOS) gosPost({ type: "capacity:device" });
}
function askDevice(force: boolean) {
  const now = Date.now();
  if (vaultStore.get().status !== "unlocked") return;
  if (NATIVE_MAC && !nativeUnlocked) return;   // native would drop it: asked once it holds the unlocked state
  if (!force && now - deviceAskedAt < DEVICE_GAP) return;
  deviceAskedAt = now;
  if (NATIVE_MAC || GOS) { devicePending = { at: now, tries: 0 }; postDevice(); }
  else {
    const est = (navigator as Navigator & { storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }> } }).storage?.estimate;
    if (est) void est.call(navigator.storage).then((e) => { browser = e; compute(); }).catch(() => { browser = null; compute(); });
  }
}
/** The native reply: the Mac's {type: 'capacity:device:reply', available, total, asOf} (nulls when it cannot say), the
 *  phone's {type: 'capacity:device', available, total, asOf} or {error}. true when it was one. */
export function deviceCapMessage(m: { type?: string }): boolean {
  if (m?.type !== "capacity:device:reply" && m?.type !== "capacity:device") return false;
  devicePending = null;
  if (vaultStore.get().status !== "unlocked") return true;
  device = cleanDevice(m);
  compute();
  return true;
}

// ---------- wiring (once, on the main page and the phone; the Mac's Tab list only mirrors) ----------
let started = false;
export function startCapacity() {
  if (started) return;
  started = true;
  // Review r1: a page that starts locked drops cached readings of any other project at once (not only at the next unlock).
  for (const key of ls.keys(CLOUD)) if (!key.startsWith(`${CLOUD}${PROJECT.url}|`)) ls.set(key, null);
  sampler.subscribe(() => { busyNow = false; compute(); });
  quotaBlock.subscribe(compute);
  vaultStore.subscribe(onVault);
  if (GOS) onShell((m) => { deviceCapMessage(m as { type?: string }); });
  setCapacityHook(() => {
    if (sampler.poke("nudge")) busyNow = true;
    if (capacityScope()) {
      const n = repeat.update(retryFacts(Date.now()), Date.now());
      if (n !== repeatN) { repeatN = n; compute(); }
    }
    if (NATIVE_MAC || GOS) {
      const now = Date.now();
      if (devicePending && now - devicePending.at >= DEVICE_RETRY) {
        if (devicePending.tries < DEVICE_TRIES && vaultStore.get().status === "unlocked" && (!NATIVE_MAC || nativeUnlocked)) {
          devicePending = { at: now, tries: devicePending.tries + 1 };
          postDevice();
        }
        else devicePending = null;
      }
      askDevice(false);
    }
  });
  onVault();
}

/** src/master.ts, right after it posts the main page's state to native: native now holds this unlocked state, so the first
 *  device ask can be answered (the bridge's own unlocked and main frame guards stay). */
export function capNativeState(unlocked: boolean) {
  if (unlocked === nativeUnlocked) return;
  nativeUnlocked = unlocked;
  if (!unlocked) { devicePending = null; return; }
  askDevice(true);
}

// ---------- actions (the panel's and the line's buttons) ----------
export function capOpenPanel() { if (sampler.poke("panel")) busyNow = true; askDevice(true); compute(); }
export function capMeasureNow() { if (sampler.poke("manual")) busyNow = true; askDevice(true); compute(); }
export function capSetPlan(p: Plan | null) { const k = planKey(); if (!k) return; ls.set(PLAN + k, p); compute(); }
export function capSetResetDay(d: number | null) { const k = planKey(); if (!k) return; ls.set(RESET + k, cleanResetDay(d)); compute(); }
export function capDismiss(key: string) {
  if (key === "repeat") repeat.dismiss();
  else ls.set(ALERTS, dismissAlert(cleanAlerts(ls.get(ALERTS)), key));
  if (key === "repeat") repeatN = 0;
  compute();
}
/** The Mac's Tab list: the same buttons, run on the main page. */
export function capOp(op: unknown) {
  const o = op && typeof op === "object" ? op as Record<string, unknown> : null;
  if (!o) return;
  if (o.op === "panel") capOpenPanel();
  else if (o.op === "measure") capMeasureNow();
  else if (o.op === "plan") capSetPlan(cleanPlan(o.plan));
  else if (o.op === "reset") capSetResetDay(cleanResetDay(o.day));
  else if (o.op === "dismiss" && typeof o.key === "string") capDismiss(o.key.slice(0, 200));
}

// ---------- the Mac's Tab list mirror ----------
const inOverlay = () => vaultStore.get().userId === "ps-overlay";
/** Main page: what the Tab list draws (no account details: words, sizes and states only). */
export function capMirrorOut(): CapView | null { return view.open ? view : null; }
export function setCapMirror(v: unknown) {
  const o = v && typeof v === "object" ? v as CapView : null;
  const next = o && Array.isArray(o.rows) ? { ...EMPTY, ...o, rows: o.rows.slice(0, 8) } : null;
  if (JSON.stringify(next) === JSON.stringify(mirror)) return;
  mirror = next;
  subs.forEach((f) => f());
}
export const capStore = { get: (): CapView => (inOverlay() ? mirror ?? EMPTY : view), subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; } };
export function useCapacity(): CapView { return useSyncExternalStore(capStore.subscribe, capStore.get, capStore.get); }
/** Runs a button where the vault is (the main page), from wherever it was pressed. */
export function capAct(op: Record<string, unknown>) {
  if (inOverlay()) (window as W).webkit?.messageHandlers?.ps?.postMessage(JSON.stringify({ type: "looks", patch: { capOp: op } }));
  else capOp(op);
}
/** Lock and sign in screens: the block's first line only (no account details, no readings, no contents). */
export function useBlockLine(): string | null {
  const b = useSyncExternalStore((f) => quotaBlock.subscribe(f), () => quotaBlock.state, () => quotaBlock.state);
  return b ? signInLines(b, { hasCopy: null, opened: false })[0] : null;
}
