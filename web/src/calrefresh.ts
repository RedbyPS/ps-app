// The Meetings panel's refresh (the developer, 2 Nov 2026; made live 4 Nov 2026). The server reads Google Calendar every
// minute (calendar-inbox cron) and stores a new sealed copy only when an event changed; the vault's Realtime inbox
// INSERT and vault_probe bring that copy here, so new, moved and cancelled meetings land within about a minute.
// This page also asks: when the refresh icon is pressed (always, straight to Google), every 2 minutes while Master
// runs (Mac) or is on screen (phone), when the Tab list opens or the Mac wakes on data over a minute old, and
// right after unlocking. Every answer goes into calStatus (src/core/calstatus.ts): "Updated X ago", "Google not
// linked", the spin. A read that finds nothing new moves a few hundred bytes. Never on the main thread's way:
// all of it is async fetches in the web page.
import { linkCalendar, refreshCalendar, vaultStore } from "./core/vault";
import { calStatus, calStatusFrom, type CalStatus } from "./core/calstatus";
import { appName } from "./core/appname";
import { settingsData } from "./core/select";
import { bindLocalCalendar, calMayAsk, calMode, localCalendarReplyAccount, type LocalCalendarScope, type LocalCalendarSession } from "./core/localcal";
import { lpInterval, lowPower } from "./core/lowpower.ts";

export const CAL_REFRESH = { every: 2 * 60_000, staleOnOpen: 60_000, minGap: 15_000, pressGap: 3_000 } as const;
let askedAt = 0;
let inFlight: Promise<unknown> | null = null;
let serverEpoch = 0;
let localTimeout: ReturnType<typeof setTimeout> | null = null;
function clearLocalTimeout() { if (localTimeout !== null) clearTimeout(localTimeout); localTimeout = null; }

// Never from the fictional dev page (/dev): only the developer's real, unlocked vault asks the server.
const allowed = () => { const s = vaultStore.get(); return s.status === "unlocked" && s.role === "owner" && !!s.red && s.userId !== "dev"; };

// Everyone else (the public Master, 7 Nov 2026): the meetings come from the Calendar app on their Mac (ps-mac
// LocalCalendar.swift through master.ts), never from the developer's server. Only Master on a Mac sets a reader; the website and the
// phone show the copy the Mac keeps in the vault. `ask`: macOS may ask for Calendar access (once per Mac), only
// when the panel is about to show (Tab held) or the refresh icon was pressed.
let localReader: ((ask: boolean, session: string) => void) | null = null;
let localStop: (() => void) | null = null;
let localSession: LocalCalendarSession | null = null;
let grantedSession: string | null = null;
let stoppingAccount: string | null = null;

function localScope(): LocalCalendarScope | null {
  const s = vaultStore.get();
  if (!localReader || s.status !== "unlocked" || s.role !== "owner" || s.red || !s.userId || s.userId === "dev" || s.userId === stoppingAccount) return null;
  const mode = calMode(settingsData(s).macCalendar);
  return mode === "off" ? null : { account: s.userId, mode, localSince: s.local?.since ?? null };
}

function syncLocalSession() {
  const s = vaultStore.get();
  if (s.status !== "unlocked" || s.userId !== stoppingAccount) stoppingAccount = null;
  const prior = localSession;
  localSession = bindLocalCalendar(prior, localScope(), () => crypto.randomUUID());
  if (localSession !== prior) {
    if (prior) localStop?.();
    clearLocalTimeout();
    grantedSession = null;
    askedAt = 0;
    calStatus.set({ connected: null, checkedAt: null, feedsCheckedAt: {}, error: null, busy: false });
  }
  return localSession;
}

export function setLocalCalReader(f: (ask: boolean, session: string) => void, stop?: () => void) {
  // A new WebView can inherit an observer from the former page even with no in-memory session.
  (localStop ?? stop)?.();
  localSession = null;
  grantedSession = null;
  clearLocalTimeout();
  localReader = f;
  localStop = stop ?? null;
  if (started) { syncLocalSession(); calRefreshIfStale(); }
}

/** Ignore late replies without touching the active read's timer or status. */
export const localCalReplyOwner = (session: unknown) => localCalendarReplyAccount(localSession, localScope(), session);
export const localCalConnected = () => localCalReplyOwner(grantedSession) !== null;
export function localCalAnswered(session: unknown, patch: Partial<CalStatus>): string | null {
  const account = localCalReplyOwner(session);
  if (!account) return null;
  clearLocalTimeout();
  grantedSession = patch.connected === true && typeof session === "string" ? session : null;
  calStatus.set(patch);
  return account;
}

/** Stop immediately while the encrypted Off preference is still being saved. */
export function pauseLocalCal(account: string) {
  stoppingAccount = account;
  syncLocalSession();
  return () => {
    if (stoppingAccount !== account) return;
    stoppingAccount = null;
    if (syncLocalSession()) calRefreshIfStale();
  };
}

/** The Mac nudges its hidden web page even when WebKit throttles its timer. Respect Low power mode. */
export function localCalNudge() { if (localScope() && !lowPower.asleep("calendar")) calRefreshIfStale(CAL_REFRESH.every); }

/** Read the calendar now. `pressed` (the refresh icon): straight to Google unless a read started in the last
 *  3 seconds; otherwise at most every 15 seconds. One read at a time; a press during one waits for it. */
export function calRefreshNow(pressed = false, ask = pressed): Promise<unknown> {
  const local = syncLocalSession();
  if (local) {
    if (!pressed && Date.now() - askedAt < CAL_REFRESH.minGap) return Promise.resolve();
    askedAt = Date.now();
    if (pressed) calStatus.set({ busy: true });   // the Mac's answer (master.ts "localCal") stops the spin
    clearLocalTimeout();
    localTimeout = setTimeout(() => {
      if (!localCalReplyOwner(local.session)) return;
      localTimeout = null;
      grantedSession = null;
      calStatus.set({ connected: null, checkedAt: null, error: "Calendar did not respond. Try Refresh or update Master.", busy: false, doneAt: Date.now() });
    }, 45_000);
    localReader!(calMayAsk(local.mode, ask), local.session);
    return Promise.resolve();
  }
  if (inFlight) { if (pressed) calStatus.set({ busy: true }); return inFlight; }
  if (!allowed()) { if (pressed) calStatus.set({ doneAt: Date.now() }); return Promise.resolve(); }
  if (Date.now() - askedAt < (pressed ? CAL_REFRESH.pressGap : CAL_REFRESH.minGap)) {
    if (pressed) calStatus.set({ doneAt: Date.now() });   // read seconds ago: the icon can stop
    return Promise.resolve();
  }
  askedAt = Date.now();
  // Only a press spins the icon (a background read would resend the Tab list's state twice for nothing).
  if (pressed) calStatus.set({ busy: true });
  const account = vaultStore.get().userId, epoch = serverEpoch;
  const stillCurrent = () => allowed() && vaultStore.get().userId === account && epoch === serverEpoch;
  inFlight = refreshCalendar()
    .then((r) => { if (stillCurrent()) calStatus.set(calStatusFrom(r, Date.now())); })
    .catch(() => { if (stillCurrent()) calStatus.set(calStatusFrom({ error: "network" }, Date.now())); })
    .finally(() => { inFlight = null; });
  return inFlight;
}
/** Read it only when this device has not for `age` ms (the list opening, a wake: a minute). */
export function calRefreshIfStale(age: number = CAL_REFRESH.staleOnOpen, ask = false) {
  if (Date.now() - askedAt >= age) void calRefreshNow(false, ask);
}

/** The developer pasted his calendar's secret iCal address (the Meetings panel's "Link Google"). */
export async function calLinkNow(url: string, feed?: string): Promise<{ ok: boolean; error?: string }> {
  if (!allowed()) return { ok: false, error: `Unlock ${appName()} first` };
  // V1.55: one more calendar for one Meetings panel (core/calfeeds.ts). It never touches the usual calendar's status.
  if (feed) { const r = await linkCalendar(url, feed); return r.ok ? { ok: true } : { ok: false, error: r.error || "Could not link" }; }
  calStatus.set({ busy: true });
  askedAt = Date.now();
  const r = await linkCalendar(url);
  calStatus.set({ ...calStatusFrom(r, Date.now()), ...(r.ok ? {} : { connected: calStatus.get().connected, error: r.error || "Could not link" }) });
  return r.ok ? { ok: true } : { ok: false, error: r.error || "Could not link" };
}

let started = false;
/** Every 2 minutes while `active()` (the phone: only while Master is on screen). */
export function startCalRefresh(active: () => boolean = () => true) {
  if (started) return;
  started = true;
  lpInterval("calendar", () => { if (active()) calRefreshIfStale(CAL_REFRESH.every); }, 30_000);   // Master 1.65: asleep in Low power mode, one catch up on wake (core/lowpower.ts)
  let wasServer = false;
  const check = () => {
    const prior = localSession, local = syncLocalSession(), server = allowed();
    const newServer = server && !wasServer;
    if (server !== wasServer) {
      wasServer = server;
      serverEpoch++;
      askedAt = 0;
      if (!server && !local) calStatus.set({ connected: null, checkedAt: null, feedsCheckedAt: {}, error: null, busy: false });
    }
    if ((newServer || (local && local !== prior)) && active()) calRefreshIfStale(CAL_REFRESH.staleOnOpen);
  };
  vaultStore.subscribe(check);
  check();
  // A page that was hidden (a sleeping Mac, a backgrounded phone) catches up as soon as it is seen again.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && active()) calRefreshIfStale(); });
}
