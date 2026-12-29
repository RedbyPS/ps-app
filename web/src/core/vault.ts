import { readDailyPriority, writeDailyPriority } from "./repeat";
import { routineChanges } from "./routines";
// The vault engine: sign in, unlock, encrypted sync with an offline copy, invites.
// Keys live only in memory while unlocked (non-extractable where possible) and are
// dropped on lock. The local copy in IndexedDB is ciphertext only.
import { mergeSettings, changedSettings } from "./cardsync";
import { createClient } from "@supabase/supabase-js";
import * as C from "./crypto";
import type { CalendarSnap, ClientRec, Doc, IEmail, IThread, Kind, Reply, Settings } from "./model";
import { replyIdFor } from "./maildedupe";
import { mailOnSnap } from "./mailsnap";
import { setMailAllowed, setSecondAllowed } from "./mailflag";
import { secondOnSnap } from "./secondsnap";
import { waOnSnap } from "./wasnap";
import { applyInbound as applyWaInbound, applyStatus, chatKey, groupChats, matchClient, prefsOf, waChatIdFor, type WaChat, type WaEvent, type WaStatusEvent } from "./whatsapp";
import { applyInbound, applySent, buildMatcher, clientForInbound, parseAddress, type GmailInbound, type GmailSent } from "./mail";
import { logInbound, mailRulesOf, mailVerdict, ownAccounts, staleSenders, type MailSender } from "./mailrules";
import { DEFAULT_SETTINGS, uid } from "./model";
import { OpenCache, mapPool, sameDoc } from "./opencache";
import { SavedMark } from "./savedmark";
import { IdLane, WriteWatch, askServerFirst, carrySent, checksFirst, copyStale, inDoubtBase, keepWritten, landedIn, markSent, mergeRecordEdit, notLanded, sentAfterMerge, sentAfterOwn, settleSent, staleEditGone } from "./keepedits";
import { FLOOR_MS, SKEW_MS, SyncClock, deleteTime, editNewerThanDelete, joinTimes, keepTimes, landedTimes, mergeTimed, newDeviceId, setTimes, splitTimes, stampEdit, timedKind, timesOf, tombstone, type Copy, type Times } from "./fieldtimes.ts";   // Master 1.89 syncmerge
import { newerInBackup } from "./backup";
import { notify } from "./notify";
import { ownerInviteLink, publicBase, type OwnerInviteRow } from "./ownerInvite";
import { parseRole } from "./account";
import { accountDerive, accountLogin, projectAccountId, projectHandle } from "./accountid";
import { authStorageKey, chooseProject, isMobilePath, localDbName, onRedProject, setActiveProject } from "./project";
import { localCommit, localLogin, localUserId, outKey, rowsKey, type LocalHead } from "./localstore";
import { localKv } from "./localidb";
import type { MoveTarget } from "./move";
import { noteDevice } from "./whatsnew";
import { sealForPhone, type LinkPayload, type MacSide } from "./phonepair";
import { forgetPhoneKeys, readPhoneKeys, savePhoneKeys } from "./phonekeys";
import { checkDue, phoneVerdict, setStay, shouldKeep, stayOn } from "./phonestay";
import { calendarNewerFirst, feedOfAccount, isFeedSource, okFeedId } from "./calfeeds";
import { lowPower } from "./lowpower.ts";
import { heldLog, heldWords, isQuotaRefusal, nextTry, refusedAgain, sendable, type Held } from "./refused.ts";
import { addKept, distinctCopies, joinedSends, mergeOut, olderBase, readKept, takeKept, type Kept } from "./keptout.ts";   // Master 1.89 keep189
import { COPYABLE as _COPYABLE, HAS_FILE, MACHINE_ONLY, copyData, kindClass, preview, putBackData, type KindClass, type PreviewLine } from "./keptkinds.ts";   // 1.93 Grace
import { freezeFor, freezeGate, isFrozen, pendingFlushes, retryHeldDrafts, sealRound } from "./savenow";   // 1.93 Grace (native review 2)
import { cleanItem, keepRetryMs, keptKey, keptPrefix, legacyIndex, legacyPrefixes, legacySingles, readEntry, readLegacyItem, readVersions, sameVersion, ctHash, type KeptSrc, type KeptVersion, type KeptWhy } from "./keptversions.ts";   // 1.93 Grace
import { LoopPause, PAUSE_FIRST_MS, PAUSE_MAX_MS, isLoopPath, isQuotaAnswer, pauseLog, staleAgain, staleLog, staleWaiting, type StaleRun } from "./quotagate.ts";   // egress incident 19 Dec 2026
import { QuotaBlocked, parseQuota, type BlockOperation, type BlockRequest, type BlockState } from "./quotagate.ts";   // capacity warnings: the confirmed block, per project
import { signInLines, type RetryFact, type RpcResult } from "./capacity.ts";
import { linkChannel, linkChannelMade, linkDeadLogin, linkHeard, linkKick, linkSaved, linkTick, startLink, stopLink, type LinkPort } from "./linkwatch.ts";   // Master 1.89 link

// The Supabase project: the build's own (the developer's vault), or in the Master Mac app the one this Mac was linked to
// in Master's "Connect your own Supabase" setup (core/project.ts; the shell sets window.__psProject first).
export const PROJECT = chooseProject(import.meta.env.MODE, (globalThis as { __psProject?: unknown }).__psProject,
  import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY,
  // The mobile web app (src/mobile/boot.ts sets the flag before this runs), and only on its own address.
  (globalThis as { __psMobile?: unknown }).__psMobile === true && typeof location !== "undefined" && isMobilePath(location.pathname));
setActiveProject(PROJECT);
const SB_URL = PROJECT.url;
const SB_KEY = PROJECT.key;
/** V1.49: on a Supabase project of the person's own, the hidden handle that stands in for a username (core/accountid.ts).
 *  Null on the developer's project and the build's own project, where usernames stay. */
export const PROJECT_HANDLE = projectHandle(PROJECT);
const acctLogin = (username: string) => accountLogin(username, PROJECT);
const acctDerive = (passphrase: string, username: string, iters?: number, extractableKek = false) => accountDerive(passphrase, username, PROJECT, iters, extractableKek);
export const BASE = import.meta.env.BASE_URL; // "/client/"
// The two native apps (Master on the Mac, Master GOS on the developer's GrapheneOS phone) keep the derived keys in the
// device's own key store (Keychain, Keystore) instead of a saved session in web storage.
const NATIVE = import.meta.env.MODE === "ps" || import.meta.env.MODE === "gos";

// Every request gives up in the end (the developer, 28 Oct 2026: the phone's rules never arrived). A phone that
// sleeps, or a VPN that reconnects, can leave a request with no answer forever; without a limit the
// sync that sent it never finished, and every later sync saw "one is already running" and did nothing
// until Master was restarted. Uploads of files get longer.
const LIMIT_MS = 30_000, UPLOAD_LIMIT_MS = 180_000;
function limitedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const ms = /\/storage\/v1\/|\/functions\/v1\//.test(url) ? UPLOAD_LIMIT_MS : LIMIT_MS;
  if (typeof AbortSignal.timeout !== "function") return fetch(input, init);   // an old browser: as before
  const limit = AbortSignal.timeout(ms);
  if (!init?.signal) return fetch(input, { ...init, signal: limit });
  return typeof AbortSignal.any === "function" ? fetch(input, { ...init, signal: AbortSignal.any([init.signal, limit]) }) : fetch(input, init);
}
// Master 1.88 (endday): a request that went out with the publishable key alone, because this unlocked vault had no login at that
// moment (opened from its saved copy, cal401), and was refused for it (PostgREST 42501 "permission denied" answers 401 or
// 403, an owner only function 401) signs in again with the held login (ensureSession: at most every 30 s, never after the
// server refused the login) and is sent once more with it. Before this only the sync's download and the owner only
// functions signed in again: the 12 hour background video check, the upload of saved changes, files, devices and the
// rest failed for good, and End day waited for a download that could never come ("Your list is still syncing").
// A request that carried a login is never repeated here: its refusal is real and its caller decides. Sign in itself is
// never repeated either, nor a body that can be read only once.
// Master 1.88 Gate 2 r2 (Astra 4): a request belongs to the unlock it was sent in. The unlock and its held login are taken
// before the first send; the retry goes only while that same unlock is still open, with a login that is that account's
// own (checked again right before the second send). A slow refusal that lands after a lock, or after another account
// opened, is answered as it came: one account's request is never sent again with another account's login.
// ---------- 1.93 Grace: local only mode after an explicit quota refusal at sign in (design section 4, R6, R7, R8) ----------
const QUOTA_TOKEN = /(?:^|[^a-z0-9_])exceed_[a-z_]{1,40}_quota(?![a-z0-9_])/;
/** Capacity warnings: the sign in's 402 without the quota token (a restriction that names no reason). */
export function restricted402(e: unknown): boolean {
  const o = e as { name?: unknown; status?: unknown } | null;
  return !!o && o.name === "AuthApiError" && Number(o.status) === 402 && !quotaSignIn(e);
}
/** The project's quota refusal, recognised only on the password sign in (or its refresh): the SDK's AuthApiError, HTTP 402,
 *  and the provider's bounded token in its code or in its message (the real answer has only a message, ending in a stop). */
export function quotaSignIn(e: unknown): boolean {
  const o = e as { name?: unknown; status?: unknown; code?: unknown; message?: unknown } | null;
  return !!o && o.name === "AuthApiError" && Number(o.status) === 402
    && (/^exceed_[a-z_]{1,40}_quota$/.test(String(o.code ?? "")) || QUOTA_TOKEN.test(String(o.message ?? "")));
}
let quotaLocal: { login: string; userId: string } | null = null;
/** Opened from this device's copy under the quota refusal: nothing goes to the project but the bounded sign in. */
export const localMode = () => !!quotaLocal && !!meta && quotaLocal.userId === meta.userId && quotaLocal.login === meta.login;
let authAllowed = false, reauthTimer: number | null = null;
const REAUTH_KEY = "ps.vault.reauthAt:" + SB_URL;
function reauthDeadline(at?: number): number {
  try { if (at !== undefined) localStorage.setItem(REAUTH_KEY, String(at)); return Number(localStorage.getItem(REAUTH_KEY)) || 0; } catch { return 0; }
}
/** R6 and R8: its own wake (not the sync loops), at most one sign in per 30 s for the device: inside the Web Lock the shared
 *  deadline is read and moved before the request (without Web Locks the bound is per page). Normal mode resumes only when the
 *  sign in returns this same account. */
let reauthRunning: Promise<void> | null = null;
/** One reauth opportunity (the wake's timer, a sync or the paced loop): bounded by the shared deadline. */
function reauthNow(): Promise<void> {
  return reauthRunning ??= reauthTick().finally(() => { reauthRunning = null; });
}
async function reauthTick(): Promise<void> {
    const account = meta, c = authCreds;
    if (!localMode() || !account || !c || c.userId !== account.userId) return;
    const attempt = async () => {
      if (Date.now() < reauthDeadline()) return;
      reauthDeadline(Date.now() + RESIGN_GAP_MS);
      signInTriedAt = Date.now();
      const blocked = quotaBlock.state;
      authAllowed = true;
      try {
        if (await signIn(c.login, c.auth) === account.userId && meta === account && authCreds === c) {
          quotaLocal = null;
          quotaBlock.prove(blocked);   // only this same account, with no newer refusal
          startLoops(); void sync(); void confirmRole();
          emit({ syncError: null });
        }
      } catch { /* still refused or offline: the next wake */ }
      finally { authAllowed = false; }
    };
    const locks = (navigator as Navigator & { locks?: { request: (n: string, o: object, f: (l: unknown) => Promise<void>) => Promise<void> } }).locks;
    try { if (locks?.request) await locks.request("vogel-reauth:" + SB_URL, { ifAvailable: true }, async (l) => { if (l) await attempt(); }); else await attempt(); }
    catch { /* try again at the next wake */ }
}
function startReauthWake() {
  if (reauthTimer) clearTimeout(reauthTimer);
  const tick = async () => {
    reauthTimer = null;
    await reauthNow();
    if (localMode()) reauthTimer = window.setTimeout(() => void tick(), RESIGN_GAP_MS);
  };
  reauthTimer = window.setTimeout(() => void tick(), Math.max(1000, reauthDeadline() - Date.now()));
}
const CAPACITY_PATH = "/rest/v1/rpc/vault_capacity";
interface CapacityDispatch {
  account: Meta;
  project: string;
  userId: string;
  path: typeof CAPACITY_PATH | "/rest/v1/rpc/vault_probe" | "/rest/v1/records";
  // A non-null episode permits only a designated small probe, never the aggregate.
  recovery: BlockState | null;
}
const capacityDispatches = new WeakMap<AbortSignal, CapacityDispatch>();
function dispatchSignal(d: CapacityDispatch) {
  const signal = new AbortController().signal;
  capacityDispatches.set(signal, d);
  return signal;
}
function canDispatch(d: CapacityDispatch) {
  const sc = capacityScope();
  if (!sc || d.account !== meta || sc.project !== d.project || sc.userId !== d.userId ||
      !navigator.onLine || document.visibilityState === "hidden" || localMode() || loopPause.paused()) return false;
  if (d.recovery) return d.account.role === "owner" && d.path !== CAPACITY_PATH && d.recovery === quotaBlock.state && d.recovery.op === "capacity";
  return d.path === CAPACITY_PATH && sc.primary && !quotaBlock.blocked();
}

async function serverFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // 1.93 Grace (Fable review 1): in local only mode a request to the project is refused here, before it is sent, like a lost
  // network (never a made up answer, which would make the SDK drop its stored sign in); only the wake's sign in passes.
  if (localMode() && !(authAllowed && /\/auth\/v1\/token\?grant_type=password/.test(String(typeof input === "string" || input instanceof URL ? input : input.url)))) throw new TypeError("Failed to fetch");
  // The SDK awaits its own token after ensureSession. Check the actual outgoing bearer here, with no await
  // between this decision and limitedFetch. Neither a capacity read nor its recovery probe gets a generic 401 retry.
  const dispatch = init?.signal && capacityDispatches.get(init.signal);
  const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(target, SB_URL);
  if (url.origin === SB_URL) syncStoredBlock();
  if (dispatch || url.pathname === CAPACITY_PATH) {
    const bearer = new Headers(init?.headers).get("Authorization")?.match(/^Bearer ([^ ]+)$/i)?.[1];
    if (!dispatch || url.origin !== dispatch.project || url.pathname !== dispatch.path ||
        !bearer || bearer === SB_KEY || tokenOwner(bearer) !== dispatch.userId || !canDispatch(dispatch))
      throw new TypeError("Failed to fetch");
    return watchedFetch(input, init);
  }
  const account = meta, creds = authCreds;
  const res = await watchedFetch(input, init);
  // Web review r1 finding 8: the project's quota refusal of a session refresh is answered to the SDK like a lost network, so it
  // keeps its stored session (it removes it on a non retryable refusal); the app then opens local only (quota mode).
  if (res.status === 402 && /\/auth\/v1\/token\?grant_type=refresh_token/.test(String(typeof input === "string" || input instanceof URL ? input : input.url))) {
    const text = await res.clone().text().catch(() => "");
    if (QUOTA_TOKEN.test(text)) throw new TypeError("Failed to fetch");
  }
  if ((res.status !== 401 && res.status !== 403) || !account || account.local || !creds) return res;
  const same = () => meta === account && authCreds === creds && creds.userId === account.userId;
  if (!same()) return res;
  if (typeof input !== "string" && !(input instanceof URL)) return res;
  if (/\/auth\/v1\//.test(String(input))) return res;
  const body = init?.body as { getReader?: unknown } | null | undefined;
  if (body && typeof body.getReader === "function") return res;
  const headers = new Headers(init?.headers);
  if (headers.get("Authorization") !== `Bearer ${SB_KEY}`) return res;
  if (await ensureSession() !== "ok" || !same()) return res;
  const session = (await sb.auth.getSession().catch(() => null))?.data.session ?? null;
  const token = session?.access_token;
  if (!token || !same() || session!.user?.id !== account.userId || tokenOwner(token) !== account.userId) return res;
  if (url.origin === SB_URL) syncStoredBlock();
  headers.set("Authorization", `Bearer ${token}`);
  return watchedFetch(input, { ...init, headers });
}
// Egress incident (19 Dec 2026, core/quotagate.ts, round 2): every answer is looked at, none is blocked or changed. A quota
// answer (402, or the provider's exceed_*_quota code) to one of the background loops' own requests to this vault project
// pauses those loops only (flush, the paced pull, the probe, the Realtime reconnect); everything a person does runs as before.
const OFFLINE_WORDS = "Offline. Changes are saved on this device and will sync.";   // the existing sync line (also core/linkhealth.ts)
/** Per project (the stored pause of one linked project never holds another's loops). */
const QUOTA_KEY = "ps.vault.loopPause:" + SB_URL;
const loopPause = new LoopPause({
  load: () => { try { const t = localStorage.getItem(QUOTA_KEY); return t ? JSON.parse(t) : null; } catch { return null; } },
  save: (v) => { try { if (v) localStorage.setItem(QUOTA_KEY, JSON.stringify(v)); else localStorage.removeItem(QUOTA_KEY); } catch { /* this page only */ } },
}, Date.now());
/** Closeout (review r3, 1): the designated probe's own requests (vault_probe and its fallback read). Their answers change the
 *  pause only through the probe's generation checked completion (probeLoops), never through the shared observer below. */
const probeSignals = new WeakSet<AbortSignal>();
/** Only a successful retry of the same fixed read may lift its block here. Query variants, arbitrary bodies,
 *  object paths, password sign ins and probes require designated proof. Never store a request URL. */
function blockOperation(url: URL, method: string, body: RequestInit["body"]): BlockOperation | undefined {
  if (method !== "POST") return;
  // A refresh response can still be discarded by the SDK. It is never proof of recovery here.
  if (url.search || (body != null && body !== "{}")) return;
  switch (url.pathname) {
    case "/rest/v1/rpc/vault_role": return "role";
    case CAPACITY_PATH: return "capacity";
    case "/rest/v1/rpc/whatsapp_status": return "whatsapp";
  }
}
async function watchedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = quotaBlock.observeRequest(Date.now()), blocked = quotaBlock.state;
  const res = await limitedFetch(input, init);
  // Observe the provider response without changing it. A successful independent loop read proves nothing.
  try {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin === SB_URL) {
      const op = typeof input === "string" || input instanceof URL
        ? blockOperation(url, (init?.method ?? "GET").toUpperCase(), init?.body) : undefined;
      // A 402 that names no quota counts only from the database and sign in paths (an edge function may answer 402 for a
      // reason of its own); one that names the provider's quota counts from any path of this project.
      if (res.status === 402) { const hit = confirmedBlock(402, await res.clone().text().catch(() => ""), url.pathname); if (hit) blockSeen(hit, request, op); }
      // Review r1, 6: only a successful retry of the refused operation, sent after its newest refusal, proves recovery here
      // (another resource answering is no proof; the probe and a sign in are the designated proofs elsewhere).
      else if (res.ok && quotaBlock.recovered(op, request.sentAt) && quotaBlock.prove(blocked)) blockLifted();
    }
  } catch { /* not a URL this client knows: left alone */ }
  if (res.status >= 400 && !(init?.signal && probeSignals.has(init.signal))) {
    try {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.href.startsWith(SB_URL) && isLoopPath(url.pathname) && isQuotaAnswer(res.status, res.status === 402 ? "" : await res.clone().text())) {
        if (loopPause.refused(Date.now())) loopsPaused(res.status);
      }
    } catch { /* not a URL this client knows: left alone */ }
  }
  return res;
}
// ---------- capacity warnings: one confirmed block state per project (core/quotagate.ts QuotaBlocked) ----------
// Only the quota, times and a fixed operation name are stored. No paths or account details reach the lock screen.
// It gates the background work that is not a loop path: the Realtime
// socket, whatsapp_status, the WhatsApp guide and the capacity read. It never blocks or rewrites a request itself.
const BLOCK_KEY = "ps.vault.quotaBlocked:" + SB_URL;
export const quotaBlock = new QuotaBlocked({
  load: () => { try { const t = localStorage.getItem(BLOCK_KEY); return t ? JSON.parse(t) : null; } catch { return null; } },
  save: (v) => { try { if (v) localStorage.setItem(BLOCK_KEY, JSON.stringify(v)); else localStorage.removeItem(BLOCK_KEY); } catch { /* this page only */ } },
});
export const quotaBlocked = () => quotaBlock.blocked();
export const blockState = (): BlockState | null => quotaBlock.state;
const RESTRICTED = { code: "restricted", quota: null };
/** The confirmed block rule (review decision 2, used by the request observer and the capacity read alike): HTTP 402 with
 *  the provider's named quota from any path, or a 402 naming none from the database and sign in paths only. */
function confirmedBlock(status: number, body: unknown, pathname: string) {
  const hit = parseQuota(status, body);
  return hit && (hit.code !== "restricted" || /^\/(rest|auth)\/v1\//.test(pathname)) ? hit : null;
}
/** The sign in screen's words for THIS attempt's answer (review decision 4: an older stored block never replaces it),
 *  from core/capacitywords.ts through core/capacity.ts signInLines; with noCopy, the line that this device has no copy. */
function signInRefusal(b: { code: string; quota: string | null }, noCopy: boolean): string {
  return signInLines(b, { hasCopy: noCopy ? false : null, opened: false }).join(" ");
}
function blockSeen(hit: ReturnType<typeof parseQuota>, request: BlockRequest, op?: BlockOperation) {
  if (!hit) return;
  const was = quotaBlock.blocked();
  const changed = quotaBlock.hit(hit, Date.now(), request, op);
  // hit also reconciles pending storage events. Do not lose the socket transition if it consumed a peer's clear.
  if (was && !quotaBlock.blocked()) { blockLifted(); return; }
  if (!changed && (was || !quotaBlock.blocked())) return;
  // One line, no code and no content (the loops' own pause keeps its own line, core/quotagate.ts pauseLog).
  console.warn("vault: the server's 402 restriction is recorded; the live socket and background extras stay off until it answers again");
  try { void sb.realtime?.disconnect?.(); } catch { /* already closed */ }
}
// The pause and block can end in separate storage events. Queue one reconnect once both have ended.
let pendingReconnect: Meta | null = null;
function blockLifted() {
  const account = meta;
  if (!account || account.local || capacityQuiet() || pendingReconnect === account) return;
  pendingReconnect = account;
  window.setTimeout(() => {
    if (pendingReconnect !== account) return;
    pendingReconnect = null;
    if (account !== meta || capacityQuiet() || snap.status !== "unlocked") return;
    if (snap.role === "owner") {
      void linkResubscribe();
      if (!roleConfirmed()) void confirmRole();
    } else try { sb.realtime?.connect?.(); } catch { /* the next join opens it */ }
  }, 0);
}
// Another open page of this project saw or ended the block: this one follows, tells its subscribers (QuotaBlocked.load
// publishes a change) and opens the live socket again on a recovery (review r1, 6).
function syncStoredBlock() {
  const was = quotaBlock.blocked();
  if (!quotaBlock.load()) return;
  if (!was && quotaBlock.blocked()) { try { void sb.realtime?.disconnect?.(); } catch { /* closed */ } }
  else if (was && !quotaBlock.blocked()) blockLifted();
}
try {
  window.addEventListener("storage", (e: StorageEvent) => { if (e.key === BLOCK_KEY) syncStoredBlock(); });
} catch { /* no window events here */ }
function loopsPaused(status: number) {
  console.warn(pauseLog(status, loopPause.step, Date.now(), loopPause.until));
  // The live socket goes too (its reconnects get a socket that never connects, below); the existing offline words show.
  try { void sb.realtime?.disconnect?.(); } catch { /* already closed */ }
  if (meta && !meta.local) emit({ syncError: OFFLINE_WORDS, confirmed: null, live: false });
}
function loopsResumed() {
  console.warn("vault: the server answers again; background sync resumed");
  if (snap.syncError === OFFLINE_WORDS) emit({ syncError: null });
  blockLifted();
  window.setTimeout(() => { void runSync(); }, 0);
}
/** Paused: the loops send nothing; when a probe is due, the one designated read goes (single flight). */
function loopsHeld(): boolean {
  if (!loopPause.paused()) return false;
  if (meta && !meta.local) emit({ syncError: OFFLINE_WORDS });
  void probeLoops();
  return true;
}
/** The designated read: vault_probe with this account's login. Only its own result (its generation) changes the pause.
 *  Egress r3 (review r2 blocker 2): a project without vault_probe (the missing function answer, as pullNow already allows)
 *  is asked one small read of a required table instead (one id of its own records), under the same generation. */
async function probeLoops() {
  const gen = loopPause.begin(Date.now());
  if (gen === null) return;
  try {
    if (await ensureSession() !== "ok") { loopPause.failed(Date.now(), gen); return; }
    const blocked = quotaBlock.state;
    const mark = new AbortController().signal;
    probeSignals.add(mark);
    let { error, status } = await sb.rpc("vault_probe").abortSignal(mark);
    if (error && probeMissing({ code: error.code, status })) ({ error, status } = await sb.from("records").select("id").limit(1).abortSignal(mark));
    if (isQuotaAnswer(status, error ? JSON.stringify(error) : "")) { if (loopPause.refused(Date.now(), gen)) console.warn(pauseLog(status, loopPause.step, Date.now(), loopPause.until)); return; }
    if (error || status < 200 || status >= 300) { loopPause.failed(Date.now(), gen); return; }
    // A peer follows the block and pause independently. A pause event alone is never a recovery proof.
    if (loopPause.succeeded(gen)) { quotaBlock.prove(blocked); loopsResumed(); }
  } catch { loopPause.failed(Date.now(), gen); }
}
// Another open page of this project paused or resumed: this one follows (the storage event; this page's own writes never fire it).
try {
  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== QUOTA_KEY) return;
    const was = loopPause.paused();
    loopPause.load(Date.now());
    if (!was && loopPause.paused()) { try { void sb.realtime?.disconnect?.(); } catch { /* closed */ } }
    else if (was && !loopPause.paused()) loopsResumed();
  });
} catch { /* no window events here */ }
/** The Realtime socket's transport: while the loops are paused, a socket that never connects (closed at once, nothing leaves
 *  the device); the library's own reconnect timer then ends in the same place until the pause ends. */
function quotaSocket(url: string, protocols?: string | string[]): WebSocket {
  // Capacity warnings (audit, 20 Dec 2026: about 325 reconnects an hour under the 402): also dead in local only mode and
  // while the provider's block is confirmed. A handshake's 402 is invisible to page code, so the socket cannot see it itself.
  if (!loopPause.paused() && !localMode() && !quotaBlock.blocked()) return new WebSocket(url, protocols);
  const dead = { readyState: 3, bufferedAmount: 0, binaryType: "arraybuffer", url, protocol: "", extensions: "",
    onopen: null as unknown, onerror: null as ((e: unknown) => void) | null, onmessage: null as unknown, onclose: null as ((e: unknown) => void) | null,
    send() {}, close() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false };
  window.setTimeout(() => { dead.onerror?.({ type: "error" }); dead.onclose?.({ code: 1006, reason: "paused", wasClean: false }); }, 0);
  return dead as unknown as WebSocket;
}
/** The account an access token was issued to (its sub), or null when it cannot be read. */
function tokenOwner(token: string): string | null {
  try {
    const part = token.split(".")[1] || "";
    const sub = (JSON.parse(new TextDecoder().decode(C.unb64url(part))) as { sub?: unknown }).sub;
    return typeof sub === "string" ? sub : null;
  } catch { return null; }
}

export const sb = createClient(SB_URL, SB_KEY, {
  // Master (Mac app) keeps nothing in web storage: it signs in again from the macOS Keychain on launch.
  auth: { persistSession: import.meta.env.MODE !== "ps", autoRefreshToken: true, detectSessionInUrl: false, storageKey: authStorageKey(PROJECT) },
  global: { fetch: serverFetch },
  realtime: { transport: quotaSocket as unknown as typeof WebSocket },   // egress incident: no socket while paused
  // A project shared with someone's own app keeps Master in the schema ps (core/project.ts), never in public.
  db: { schema: PROJECT.schema as "public" },
});

const OWNER_KINDS = new Set<Kind>(["client", "pprivate", "todo", "meeting", "draft", "settings", "reply", "brief", "calendar", "iemail", "ithread", "agenda", "journal", "quote", "note", "daylog", "screentime", "stline", "cstats", "cpage", "fup", "irep", "msender", "fprog", "fwork", "fit", "psnote", "tzperson", "tzzones", "tablayout", "remind", "fsleep", "squad", "squadask", "squadjoin", "fact", "phonelayout", "phonedev", "rout", "wachat", "srec", "srkey", "rwd", "sqpast", "bgdev", "rcpt", "mhist", "ttime", "ptpl",
  "sdev", "spair", "sjob", "sjobst", "smsg", "sfile", "sack", "sstat", "scmd", "sidx", "sget", "sgot", "sbudget", "sojob", "sores", "meetfire", "meetdismiss"]);   // f*: Fitness (core/fitness.ts); s*: Second Computer (core/second.ts)
OWNER_KINDS.add("linkdev");   // Master 1.89 link: the "last seen syncing" record of each Mac and phone (core/linkhealth.ts)
// Offline merge (Fitness, 31 Oct 2026): records two devices may change at the same time (a workout logged
// on the phone with no signal while the Mac fixes a weight in it) merge instead of the last write winning.
// A kind with a merger: a remote copy that arrives while this device still has an unsent change of the
// same record is merged into the unsent one (pullRecords), and an unsent change looks at the server first.
type Merger = (local: unknown, remote: unknown, original?: unknown) => unknown;
const mergers = new Map<Kind, Merger>();
export function setMerger(kind: Kind, fn: Merger) { mergers.set(kind, fn); }
const mergeable = () => [...outbox.entries()].some(([id, r]) => {
  const k = snap.docs.get(id)?.kind;
  // Master 1.68: an edit of a task made on a copy from the server is checked against the server first (a tiny probe when
  // nothing moved), so a task deleted or moved away on another device is not brought back by it (pullRecords).
  // Master 1.74 (core/keepedits.ts): every kind does, so a newer copy there is merged into this one, never replaced by it.
  // Master 1.89 syncmerge (core/fieldtimes.ts): a person's delete asks too, so it is never sent over a newer edit (deleteByTime).
  if (r.deleted && r.updated_at !== null && personDeletes.has(r.ct)) return true;
  if (r.deleted && r.updated_at !== null && versionDeletes.has(r.ct)) return true;   // Master 1.91 r2: asks too, never sent over another version
  return !!k && (mergers.has(k) || (!r.deleted && r.updated_at !== null && checksFirst(k)));
});

interface Row {
  id: string;
  workspace_id: string | null;
  author_id: string | null;
  ct: string;
  deleted: boolean;
  updated_at: string | null;
  /** Outbox only (break-it 1.74, core/keepedits.ts markSent): copies of it sent with no answer yet. Never sent. */
  sent?: string[];
  /** Outbox only (break-it 1.74 round 2, core/keepedits.ts settleSent): sends no longer in doubt, only to know them. */
  past?: string[];
  /** Outbox only (egress incident r2): the server refused this copy for a newer one; it is not sent again before a successful
   *  read of the server's times for it (settleStale). Never sent. */
  recheck?: true;
  /** Outbox only (egress incident r2): this change could not be made on the server's copy (a deletion there, or a kind that
   *  is never rebased); it waits, kept encrypted, sending nothing, until the server's copy changes from this time. Never sent. */
  waitOn?: string;
}
/** The kinds whose merger keeps both copies' content (1.93 deletion fix, audited merger by merger): every item and field of
 *  both copies is kept, and where both changed the same item or field the newer change by its own stamp wins (the rule the
 *  timed kinds use). Only their merged copy is made on the server's copy (its exact time) and goes up under the conditional
 *  update.
 *   daylog  core/daylog.ts:62 mergeDayLog: items and events joined by key; the missed list is the newer Reset's view.
 *   ttime   core/intelsave.ts:141 mergeTtime: runs, breaks, finishes and marks joined (core/intelrec.ts:118 mergeRuns,
 *           core/timeest.ts:259 mergeLive, :600 mergeTMonth, :665 mergeTFix): unions and maxima.
 *   msender core/mailrules.ts:134 mergeSender: message ids and accounts joined, name and subject kept from either.
 *   wachat  core/whatsapp.ts:161 mergeChat: messages joined by id (best ticks), seen and remind the later, name and client
 *           kept from either; the rest follows the newest message.
 *   remind  core/remind.ts:543 mergeRemind: reminders joined by id (each the newer edit), deletions as tombstones, each
 *           state, due setting and answer the newer.
 *   fit     core/fitness.ts:514 mergePrefs: field by field, each field's own stamp.
 *  Not here (their merger can drop one copy's content, so a refused copy waits on the server's: settleStale waitOn):
 *   reply   core/mailcards.ts:82 mergeReply: the newer email's copy wins whole except seen, remind, kind and hints (an
 *           older copy's handled or msgIds can be dropped).
 *   mhist   core/monthhist.ts:48 mergeMonth: one copy's mine and the other's boards, never both.
 *   fsleep  core/sleep.ts:148 mergeLog, fprog core/fitness.ts:532 mergeProgram, fact core/activity.ts:31 mergeActivity:
 *           the newer whole record.
 *   fwork   core/fitness.ts:487 mergeWorkout: exercises and sets joined, but the header (day, date, note) is the newer
 *           header whole.
 *   settings core/actions.ts:62: its own three way merge, already made on the server's copy (mergeInto).
 *  None of the OWN_DEVICE kinds is rebased (rout is shared by two Macs, src/replyengine.ts; bgdev can be renamed from
 *  another device; screentime is keyed by day). */
const UNION_KINDS = new Set<string>(["daylog", "ttime", "msender", "wachat", "remind", "fit"]);
/** Master 1.89 import189: the `updated_at` of a backup's copy of a record (addFromBackup). It counts as the server's oldest
 *  copy: older than anything the server holds. A change made on it carries it as the copy it was made on, so it goes up
 *  only where the server has nothing for that id (flush, insert only) and otherwise is decided against the server's copy
 *  (settleImport). Never sent, never shown (decryptRow). */
const IMPORT_BASE = "1970-01-01T00:00:00.000Z";
/** The copy an edit of a record never synced was made on: the backup's, while its import waits (import189). */
const importBase = (id: string) => (outbox.get(id) ?? rows.get(id))?.updated_at === IMPORT_BASE ? IMPORT_BASE : null;
interface KeysRow {
  user_id: string;
  kdf: unknown;
  wrapped_vk: string;
  wrapped_vk_recovery: string | null;
  wrapped_vk_prev?: string | null;
  recovery_check: string | null;
  public_key: string | null;
  wrapped_private_key: string | null;
}
interface Meta {
  login: string;
  userId: string;
  role: "owner" | "client";
  red?: boolean;                // the primary owner (the developer): the only account the sealed feeds are sealed to
  primary?: boolean;            // the primary owner of whatever project this is (not clamped to the developer's): client emails may switch on (core/mailswitch.ts)
  keys: KeysRow;
  wsKeys: { workspace_id: string; wrapped_key: string }[];
  cursor: string | null;
  lastSync: string | null;
  /** Local first (V1.44, core/localstore.ts): this vault lives on this device only, its "server" is the device. */
  local?: { since: string } | null;
}

/** What a feature that needs the person's own server says in local mode. */
export const NEEDS_SYNC = "This needs sync: right now your list lives only on this device. Turn on sync in Settings, under Sync and account.";
const localOnly = () => !!meta?.local;

// ---------- tiny IndexedDB key/value store ----------
let dbp: Promise<IDBDatabase> | null = null;
function idb(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(localDbName(PROJECT), 1);   // each linked project keeps its own offline copy
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}
async function kvGet<T>(key: string): Promise<T | undefined> {
  if (meta?.local) return localKv.get<T>(key);
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction("kv").objectStore("kv").get(key);
    q.onsuccess = () => res(q.result as T | undefined);
    q.onerror = () => rej(q.error);
  });
}
async function kvSet(key: string, val: unknown, current?: () => boolean, fenced?: Fenced): Promise<void> {
  if (current?.() === false) return;
  if (meta?.local) return localKv.set(key, val);
  const db = await idb();
  if (current?.() === false) return;
  if (fenced && key === kOut(fenced.login)) throw new Error("The outbox is written by commitEdit only.");   // 1.93 Grace design C1
  if (fenced) return fencedSet(key, val, fenced);   // Master 1.89 keep189: only while the account was not forgotten
  return new Promise((res, rej) => {
    // Master 1.88 (offline1): the unsent changes are flushed to the disk before the write counts as done (Chromium, the phone's
    // WebView, otherwise answers before the OS has it, so a power cut or a phone crash right after could lose the last one).
    const t = db.transaction("kv", "readwrite", key.endsWith(":outbox") ? { durability: "strict" } : undefined);
    t.objectStore("kv").put(val, key);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}
// Never routed to the local vault's database: the engine has no way to delete anything there (core/localstore.ts
// discardLocalBackup is the only delete, after a verified move and the person's confirm).
async function kvDel(key: string): Promise<void> {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction("kv", "readwrite");
    t.objectStore("kv").delete(key);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}

// ---------- state ----------
export type Status = "locked" | "busy" | "unlocked";
export interface Snapshot {
  status: Status;
  role: "owner" | "client" | null;
  red: boolean;                 // The developer's own account (core/account.ts). False for every other owner and client.
  primary: boolean;             // The primary owner of the project this vault is on, any project (core/mailswitch.ts). False until the database says so.
  userId: string | null;
  username: string | null;
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  lastSync: string | null;
  syncError: string | null;
  live?: boolean;               // realtime channel connected
  /** Master 1.91 round 2 (widget connector, core/widgetenv.ts connectorAccount): the time of the last download that confirmed this
   *  account with the server; null once a download, a sign in again, an upload's login or the network has failed since. */
  confirmed?: string | null;
  /** Local first (V1.44): the data lives only on this device until sync is on. null for every synced account. */
  local: { since: string } | null;
  docs: Map<string, Doc>;
  version: number;
  /** 1.93 Grace: something shown is not on this device's disk yet (allSaved() is false). */
  unsaved?: boolean;
  /** 1.93 Grace: pending rows waiting on another device's newer copy (parked); they are not counted as ready to sync. */
  waitingCount?: number;
}

let snap: Snapshot = {
  status: "locked", role: null, red: false, primary: false, userId: null, username: null,
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  syncing: false, pendingCount: 0, lastSync: null, syncError: null, local: null,
  docs: new Map(), version: 0,
};
const listeners = new Set<() => void>();
function emit(patch: Partial<Snapshot> = {}) {
  if (patch.red && !onRedProject()) patch = { ...patch, red: false };   // The developer's features: the developer's project only (fails closed)
  let unsaved = false, waitingCount = 0;
  try { unsaved = !allSaved(); for (const r of outbox.values()) if (r.waitOn !== undefined) waitingCount++; } catch { /* module still loading */ }
  snap = { ...snap, ...patch, unsaved, waitingCount, version: snap.version + 1 };
  setMailAllowed(snap.primary && (mailOnSnap(snap) || waOnSnap(snap)));   // WhatsApp shares the email panel's place (Master 1.60)
    // the layout, Do Not Disturb and island choices follow the Client emails switch (core/mailflag.ts)
  setSecondAllowed(secondOnSnap(snap));   // Master 1.65: the Second Computer panel in Edit mode follows its switch
  listeners.forEach((l) => l());
}
export const vaultStore = {
  subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); },
  get: () => snap,
};

// Secrets held only while unlocked.
let VK: CryptoKey | null = null;
let inboxPriv: CryptoKey | null = null;
const WKS = new Map<string, CryptoKey>();
let meta: Meta | null = null;
/** 1.93 Grace (Fable review 6): the cached server rows, counting every change, so a save writes them only when they changed. */
class RowMap extends Map<string, Row> {
  ver = 0;
  /** Web review r1 finding 7: rows this page removed (a hard delete on the server, a workspace cleanup), with the stamp each
   *  had, so a save removes them from the stored cache too (only where the stored row still has that stamp). */
  removed = new Map<string, string | null>();
  /** Review round 2 (2): the ids this page set since it last wrote them; a save writes only these (an old page's untouched
   *  cache never puts back a row another page removed). */
  changed = new Set<string>();
  set(k: string, v: Row) { this.ver++; this.removed?.delete(k); this.changed?.add(k); return super.set(k, v); }
  delete(k: string) { this.ver++; const had = super.get(k); if (had) this.removed.set(k, had.updated_at); return super.delete(k); }
  clear() { this.ver++; for (const [k, r] of this) this.removed.set(k, r.updated_at); super.clear(); }
}
let rows: RowMap = new RowMap();
/** What this page last wrote or read of the cached rows and the meta (Fable review 6). */
let rowsSaved: { map: RowMap; ver: number } | null = null, metaSaved = "";
let outbox = new Map<string, Row>();
let undecryptable = new Set<string>();
let timers: number[] = [];
let lastActivity = Date.now();

const kMeta = (login: string) => `${login}:meta`;
const kRows = (login: string) => `${login}:rows`;
const kOut = (login: string) => `${login}:outbox`;
const kLastUser = "last-username";

// ---------- Master 1.89 keep189: Sign out and forget keeps what is not on the server yet (core/keptout.ts) ----------
// What could not go up when the person chose Sign out and forget stays on this device, sealed, under this account's own
// key (another account never reads it), and goes up at this same account's next sign in, merged through the per field
// change times. The offline copy goes in ONE transaction that first reads the latest stored outbox (another open page of
// the same account may have saved a change this page never held) and keeps it. From then on every write of that account,
// from any page, and a save that was still on its way, finds the fence (a new `gen`) and lands in the kept changes
// instead of bringing the removed copy back.
const kKept = (login: string, userId: string) => `${login}:${userId}:kept:outbox`;   // ends in ":outbox": the strict disk flush
const kGen = (login: string) => `${login}:gen`;
/** The fence an account has after Sign out and forget, until it is opened again on this device. */
const FORGOT = "forgot-";
type Fenced = { login: string; userId: string; gen: string; base?: Record<string, Row> };
/** The fence each account was opened under on this page (login to it). Kept after a lock: a save still on its way is
 *  judged by the fence it started under. */
const fences = new Map<string, Fenced>();
/** Unlocks whose account was forgotten (on this page or another): a save of theirs landing later goes to the kept changes. */
const shut = new WeakSet<Meta>();
let keepCh: BroadcastChannel | null | undefined;
function keepChannel(): BroadcastChannel | null {
  if (keepCh === undefined) {
    try { keepCh = typeof BroadcastChannel === "function" ? new BroadcastChannel(`ps-keep:${localDbName(PROJECT)}`) : null; } catch { keepCh = null; }
    if (keepCh) keepCh.onmessage = (e) => onKeepMessage(e.data);
  }
  return keepCh;
}
function post(m: { t: "forgot" | "kept"; login: string; userId: string }) { try { keepChannel()?.postMessage(m); } catch { /* closed */ } }
/** The fence for writing `login`'s copy, bound now with the rows its changes were made on (persist binds it with the
 *  account, before any wait). */
function fenceOf(login: string, base?: Record<string, Row>): Fenced | undefined {
  const f = fences.get(login);
  return f && { ...f, base };
}
/** Opens `login`'s fence on this page: the stored generation, or a new one when there is none (one transaction, so two
 *  pages opening at once agree). */
async function openFence(login: string, userId: string): Promise<void> {
  let gen = "";
  await kvTx((s, ask) => ask<string>(kGen(login), (v) => { gen = typeof v === "string" && v && !v.startsWith(FORGOT) ? v : uid(); if (gen !== v) s.put(gen, kGen(login)); }));
  if (gen) fences.set(login, { login, userId, gen });
  keepChannel();
}
/** One transaction on the vault's store. `body` makes its requests; `ask` reads a key and runs `then` inside the
 *  transaction (so a write made there is part of it). Done once it committed and every `then` ran; rejected, with
 *  nothing written, if it fails or a `then` throws. */
async function kvTx(body: (s: IDBObjectStore, ask: <T>(key: string, then: (v: T | undefined) => void) => void) => void, strict = false): Promise<void> {
  const db = await idb();
  return new Promise<void>((res, rej) => {
    const t = db.transaction("kv", "readwrite", strict ? { durability: "strict" } : undefined);
    const s = t.objectStore("kv");
    let open = 0, complete = false, failed = false;
    const fail = (e: unknown) => { if (failed) return; failed = true; try { t.abort(); } catch { /* already over */ } rej(e); };
    const check = () => { if (complete && !open && !failed) res(); };
    const ask = <T,>(key: string, then: (v: T | undefined) => void) => {
      open++;
      const q = s.get(key);
      q.onsuccess = () => { try { if (!failed) then(q.result as T | undefined); } catch (e) { fail(e); } finally { open--; check(); } };
    };
    t.oncomplete = () => { complete = true; check(); };
    t.onerror = () => fail(t.error);
    t.onabort = () => fail(t.error ?? new Error("Vault changed."));   // the existing words: nothing of it was written
    try { body(s, ask); } catch (e) { fail(e); }
  });
}
/** kvSet of an account's copy: written only while `f` is still that account's fence (the check and the write are one
 *  transaction, so they never straddle a Sign out and forget on another page). */
async function fencedSet(key: string, val: unknown, f: Fenced): Promise<void> {
  let kept = false;
  await kvTx((s, ask) => fenceWrite(s, ask, f, key, val, () => { kept = true; }), key.endsWith(":outbox"));
  if (kept) forgotHere(f);
}
type Ask = <T>(key: string, then: (v: T | undefined) => void) => void;
/** Review fix 2 (Astra High 3): per account (login), what this page last saw of each of its rows in the stored outbox,
 *  written or read by it. 1.93 Grace (design R1): a fingerprint (sealed text, base, deletion and the pending flags), not
 *  the sealed text alone, so the same text parked on two server copies is two different rows. Only this page's own copies. */
const outKnown = new Map<string, Map<string, string>>();
const rowPrint = (r: Row) => JSON.stringify([r.ct, r.updated_at, r.deleted, r.waitOn ?? null, !!r.recheck, r.sent ?? [], r.past ?? []]);
const knowOut = (login: string, out: Map<string, Row> | Record<string, Row>) =>
  outKnown.set(login, new Map((out instanceof Map ? [...out] : Object.entries(out)).map(([id, r]) => [id, rowPrint(r)])));

// ---------- 1.93 Grace kept versions (core/keptversions.ts, design sections 1, 2 and 8) ----------
/** Captures made in memory by a sync decision, a merge, an import, a re-adopt or a local replacement, waiting for the commit
 *  that also carries the change displacing them; they leave this list only once that commit is known to be durable. Per
 *  account; Lock does not clear it (sealed text only). */
const capQ = new Map<string, KeptVersion[]>();
const capKey = (login: string, userId: string) => `${login}\n${userId}`;
const queuedFor = (login: string, userId: string) => capQ.get(capKey(login, userId)) ?? [];
/** Sync, a merge or a local replacement drops, replaces or parks this row (or goes up over this server copy): kept. */
function keepVersion(row: Row | undefined, why: KeptWhy, src: KeptSrc = "local", machine = false) {
  const m = meta;
  if (!row?.ct || !m || m.local) return;
  const k = capKey(m.login, m.userId), list = capQ.get(k) ?? [];
  // Fable review 7: a record of a read only kind (Master writes it by itself; nothing a person typed) keeps its first and latest.
  const known = snap.docs.get(row.id)?.kind;
  machine = !!known && MACHINE_ONLY.has(known);   // web review r1 finding 1: a positive list of kinds only Master writes
  const x: KeptVersion = { id: row.id, ws: row.workspace_id, ct: row.ct, deleted: row.deleted, base: row.updated_at, why, src, at: Date.now(), ...(machine ? { machine: true } : {}) };
  if (!list.some((y) => sameVersion(y, x))) list.push(x);
  capQ.set(k, list);
}
/** K1: a local edit or removal replaces this outbox row: kept when it was waiting, refused or still in doubt (not an
 *  ordinary unsent earlier copy of this device's own, which the new one simply follows). */
function keepReplaced(prev: Row | undefined, kind?: string) {
  // Fable review 7: a waiting row of a read only kind (Master writes it by itself) is marked, so only its first and latest
  // versions stay; anything a person typed is in another class and is always kept.
  if (prev && (prev.waitOn !== undefined || prev.recheck || prev.sent?.length || prev.past?.length)) keepVersion(prev, prev.waitOn !== undefined ? "parked" : "superseded", "local", !!kind && MACHINE_ONLY.has(kind));
}
function capsWritten(login: string, userId: string, done: KeptVersion[]) {
  const k = capKey(login, userId), left = (capQ.get(k) ?? []).filter((x) => !done.includes(x));
  if (left.length) capQ.set(k, left); else capQ.delete(k);
}
/** The keys of the store in [lower, upper], inside a transaction, in order. */
function keysIn(s: IDBObjectStore, lower: string, upper: string, then: (keys: string[]) => void) {
  const st = s as IDBObjectStore & { getAllKeys?: (r: unknown) => IDBRequest<IDBValidKey[]> };
  const range = typeof IDBKeyRange !== "undefined" ? IDBKeyRange.bound(lower, upper) : { lower, upper };
  if (typeof st.getAllKeys === "function") {
    const q = st.getAllKeys(range);
    q.onsuccess = () => then(((q.result ?? []) as unknown[]).filter((k): k is string => typeof k === "string"));
    return;
  }
  if (typeof (s as IDBObjectStore).openKeyCursor !== "function") { then([]); return; }   // a store that cannot list keys: none
  const keys: string[] = [], c = (s as IDBObjectStore).openKeyCursor(range as IDBKeyRange);
  c.onsuccess = () => { const cur = c.result; if (cur) { if (typeof cur.key === "string") keys.push(cur.key); cur.continue(); } else then(keys); };
}
let keptSeq = Date.now() * 1000;
/** K3, inside a transaction: one kept version under its own key, verified first (the same version already there: nothing
 *  written; a different one: the next free slot after the highest used). `alloc` serializes slots within one transaction. */
function writeKept(s: IDBObjectStore, ask: Ask, login: string, userId: string, x: KeptVersion, alloc: Map<string, number>) {
  if (x.machine) {
    // Fable review 7: of a machine written record's waiting versions, the first and this latest one stay.
    const p = `${keptPrefix(login, userId)}${x.id}:`;
    keysIn(s, p, p + "\uffff", (keys) => {
      const seen: { k: string; seq: number }[] = [];
      let left = keys.length;
      for (const k of keys) ask<unknown>(k, (v) => {
        const e = readEntry(v, userId);
        if (e?.machine && e.id === x.id && !sameVersion(e, x)) seen.push({ k, seq: e.seq });   // never the version being kept now
        if (--left === 0 && seen.length > 1) for (const o of seen.sort((a, b) => a.seq - b.seq).slice(1)) s.delete(o.k);   // the first stays
      });
    });
  }
  const base = keptKey(login, userId, x);
  const entry = (n: number) => { s.put({ v: 1, userId, item: x, seq: ++keptSeq }, keptKey(login, userId, x, n)); alloc.set(base, n); };
  keysIn(s, base, base + ":\uffff", (all) => {
    const keys = all.filter((k) => k === base || k.startsWith(base + ":"));
    let max = alloc.has(base) ? alloc.get(base)! : -1, found = false, left = keys.length;
    if (!left) { entry(max + 1); return; }
    for (const k of keys) ask<unknown>(k, (v) => {
      const n = k === base ? 0 : Number(k.slice(base.length + 1));
      if (Number.isFinite(n)) max = Math.max(max, n);
      const e = readEntry(v, userId);
      if (e && sameVersion(e, x)) found = true;
      if (--left === 0 && !found) entry((alloc.has(base) ? Math.max(max, alloc.get(base)!) : max) + 1);
    });
  });
}
const kReceipt = (login: string, userId: string, opId: string) => `${login}:${userId}:receipt:${opId}`;
/** Attempts whose outcome is unknown (a transaction that did not answer in time): the page is not saved while any is. */
const unknownOps = new Set<string>();
let txWait = 10_000;
/** Tests only: how long a commit may go unanswered before its outcome counts as unknown. */
export function __setTxWait(ms: number) { txWait = ms; }

// ---------- 1.93 Grace freeze first (Fable review action A) ----------
// At the first unlock of an account on Grace, before adoptKept and before any pull or flush, every row of the stored outbox
// and of the keep189 store is copied exactly as stored into write once entries, read back and checked; a marker then lets
// this account sync. A device that cannot store its checkpoint stays local only (the existing line) and tries again.
const kFrozen = (login: string, userId: string) => `${login}:${userId}:kept:frozen:`;
const kFrozenDone = (login: string, userId: string) => `${login}:${userId}:kept:frozen-done`;
let frozenFor: string | null = null;
const frozenOk = () => !!meta && (meta.local || frozenFor === capKey(meta.login, meta.userId));
async function freezeFirst(login: string, userId: string): Promise<boolean> {
  const k = capKey(login, userId);
  if (frozenFor === k) return true;
  const done = await kvGet<{ count?: number }>(kFrozenDone(login, userId)).catch(() => undefined);
  if (done && typeof done.count === "number") { frozenFor = k; return true; }
  const want: { key: string; x: KeptVersion }[] = [];
  await kvTx((s, ask) => {
    ask<Record<string, Row>>(kOut(login), (out) => {
      ask<unknown>(kKept(login, userId), (raw) => {
        const list: { r: Row; src: KeptSrc }[] = [];
        for (const r of Object.values(out ?? {})) if (r && typeof r.ct === "string" && typeof r.id === "string") list.push({ r, src: "local" });
        const kept = readKept<Row>(raw, userId);
        for (const rs of Object.values(kept?.out ?? {})) for (const r of rs) list.push({ r, src: "readopt" });
        list.forEach(({ r, src }, i) => {
          const x: KeptVersion = { id: r.id, ws: r.workspace_id, ct: r.ct, deleted: r.deleted, base: r.updated_at, why: r.waitOn !== undefined ? "parked" : "superseded", src, at: Date.now() };
          const key = `${kFrozen(login, userId)}${r.id}:${ctHash(r.ct)}:${i}`;
          want.push({ key, x });
          ask<unknown>(key, (have) => { if (have === undefined) s.put({ v: 1, userId, item: x, seq: ++keptSeq }, key); });   // write once
        });
      });
    });
  }, true);
  // Read back and compare every copy before the marker is written.
  let ok = true;
  await kvTx((s, ask) => {
    for (const w of want) ask<unknown>(w.key, (v) => { const e = readEntry(v, userId); if (!e || e.ct !== w.x.ct || e.id !== w.x.id || e.deleted !== w.x.deleted) ok = false; });
    ask<unknown>(kFrozenDone(login, userId), () => {
      if (ok) s.put({ count: want.length, digest: ctHash(want.map((w) => `${w.x.id}:${w.x.ct}`).join("\n")), at: Date.now() }, kFrozenDone(login, userId));
    });
  }, true);
  if (!ok) throw new Error("Vault changed.");
  frozenFor = k;
  return true;
}
/** A copy of an outbox row as it is now (its in place marks included), for a commit. */
const copyRow = (r: Row): Row => ({ ...r, ...(r.sent ? { sent: [...r.sent] } : {}), ...(r.past ? { past: [...r.past] } : {}) });
/** One attempt (design C2): built from memory when it is admitted, never changed after. */
type Attempt = {
  f: Fenced; owner: Meta; pending: Record<string, Row>;
  /** Per cause isolation (design C2, C7): the ids this attempt owns. Every other stored row stays exactly as it is on disk
   *  (absence never means delete), and this page's knowledge changes only for these ids. */
  only: Set<string>;
  /** Keep the stored pull cursor (a record of this save's cause was held back, R2). */
  cursorHold?: boolean;
  /** A Kept versions action's precondition (web review r1 finding 3): the digest of what the disk must hold for these ids
   *  ("none": no row), checked inside this transaction; a mismatch writes nothing and answers stale. */
  expectStored?: Map<string, ActExpect>;
  /** The cached rows and the meta, only when they changed since this page last wrote or read them (Fable review 6). */
  records?: Record<string, Row>; meta?: Meta;
  /** Cached rows this page removed, with their stamps: removed from the stored cache only where it still has that stamp. */
  rowRemovals?: Map<string, string | null>;
  caps: KeptVersion[];
  /** Per id, the sealed texts of this page's own earlier unsent copies a newer edit of the person replaced (Fable B). */
  succ: Map<string, Set<string>>;
  /** Ran inside the same transaction (adoptKept's consumption of keep189, a screen action's removal). */
  extra?: (s: IDBObjectStore, ask: Ask) => void;
  /** No fence could be read at unlock: written without the generation check (as the baseline did). */
  open?: boolean;
};
type Outcome = { escrowed: boolean; mine: Record<string, Row>; caps: KeptVersion[]; live: Set<string> };
/** The receipts this page left for attempts it has resolved: deleted at its next commit. */
const myReceipts = new Set<string>();
/** Design C1, R1 and Fable B: the one transaction that writes an account's outbox, its kept versions and (when they changed)
 *  its cached rows and meta, with the fence read last. Every stored outbox row whose sealed text changes or disappears here
 *  is kept in this same transaction unless the transaction sees it is safe: it landed (the cached server row now has the
 *  same sealed text), it is one of this page's own earlier unsent copies the person replaced, or it goes to keep189. */
async function commitEdit(a: Attempt): Promise<Outcome> {
  const { login, userId } = a.f, key = kOut(login), known = outKnown.get(login) ?? new Map<string, string>();
  const opId = uid(), rk = kReceipt(login, userId, opId);
  const caps = a.caps.filter((x) => a.only.has(x.id));
  const out: Outcome = { escrowed: false, mine: {}, caps, live: new Set() };
  const old = [...myReceipts];
  const body = (s: IDBObjectStore, ask: Ask) => {
    let before: Record<string, Row> | undefined, storedRows: Record<string, Row> | undefined, storedMeta: Meta | undefined;
    ask<Record<string, Row>>(key, (v) => { before = v; });
    const exps = [...(a.expectStored ?? [])];
    if (a.records || a.rowRemovals?.size || exps.length) ask<Record<string, Row>>(kRows(login), (v) => { storedRows = v; });
    // Review round 2 (3): the selected kept version must still be there, with its exact identity (and not removed).
    const keptSeen = new Map<string, boolean>();
    for (const [, x] of exps) if (x.kept) {
      const kk = x.kept, store = kk.key.includes("#") ? kk.key.slice(0, kk.key.indexOf("#")) : kk.key;
      ask<unknown>(store, (raw) => {
        const same = (y: KeptVersion | null) => !!y && y.id === kk.id && y.ct === kk.ct && y.ws === kk.ws && y.deleted === kk.deleted;
        keptSeen.set(kk.key, same(readEntry(raw, userId)) || readVersions(raw, userId).some(same));
      });
      ask<unknown>(kGone(login, userId, kk), (mark) => { if (isGone(mark, userId, { ...kk, why: "superseded", src: "local", base: null, at: 0 })) keptSeen.set(kk.key, false); });
    }
    if (a.meta) ask<Meta>(kMeta(login), (v) => { storedMeta = v; });
    ask<string>(kGen(login), (g) => {   // requests answer in order: the ones above are here
      const alloc = new Map<string, number>();
      for (const x of caps) writeKept(s, ask, login, userId, x, alloc);
      for (const r of old) s.delete(r);
      const mine: Record<string, Row> = {}, stored: Record<string, Row> = {};
      for (const id of a.only) { if (a.pending[id]) mine[id] = a.pending[id]; if (before?.[id]) stored[id] = before[id]; }
      // A Kept versions action's displayed state, all inside this transaction (web review r1 finding 3, round 2 (3)): the
      // stored outbox row, the stored server base, and the selected kept version itself.
      for (const [id, x] of exps) {
        const stale = (before?.[id] ? ctHash(rowPrint(before[id])) : "none") !== x.d
          || (x.base !== undefined && (storedRows?.[id]?.updated_at ?? null) !== x.base)
          || (x.kept !== undefined && keptSeen.get(x.kept.key) !== true)
          || (x.parent !== undefined && !((p) => !!p && !p.deleted && p.ct === x.parent!.ct)(before?.[x.parent.id] ?? storedRows?.[x.parent.id]));
        if (stale) throw Object.assign(new Error("stale"), { stale: true });
      }
      if (!a.open && g !== a.f.gen) {
        // R1: the account was forgotten or opened again since: this attempt's rows go to ITS account's kept changes (with
        // their captures, above), and this transaction commits that escrow; nothing live is written.
        keepInto(s, ask, login, userId, mine, a.f.base);
        out.escrowed = true;
        s.put({ opId, at: Date.now(), escrowed: true }, rk);
        return;
      }
      // The owned ids only, by the reviewed rule: this page's row goes live, another page's displaced row goes to keep189, a
      // row this page no longer holds is removed only where the disk still has exactly the copy it knew.
      const m = mergeOut(stored, mine, known, rowPrint);
      const next: Record<string, Row> = { ...(before ?? {}) };
      for (const id of a.only) delete next[id];
      Object.assign(next, m.next);
      s.put(next, key);
      if (Object.keys(m.theirs).length) keepInto(s, ask, login, userId, m.theirs, a.f.base);
      let cached = storedRows;
      if (a.records || a.rowRemovals?.size) {
        // R2: a cached row is written only when it is not older than the stored one.
        const nextRows: Record<string, Row> = { ...(storedRows ?? {}) };
        for (const [id, r] of Object.entries(a.records ?? {})) {
          const st = nextRows[id];
          if (!st || !st.updated_at || !r.updated_at || r.updated_at >= st.updated_at) nextRows[id] = r;
        }
        // Removals: only where the stored row is still the one this page removed (another page's newer row stays).
        for (const [id, stamp] of a.rowRemovals ?? []) if (nextRows[id] && nextRows[id].updated_at === stamp) delete nextRows[id];
        s.put(nextRows, kRows(login));
        cached = nextRows;
      }
      if (a.meta) {
        const sc = storedMeta && storedMeta.userId === userId ? storedMeta.cursor : null;
        s.put({ ...a.meta, cursor: a.cursorHold ? sc : sc && a.meta.cursor && a.meta.cursor < sc ? sc : a.meta.cursor }, kMeta(login));
      }
      // Fable B: default keep of every stored outbox row this transaction changes or removes.
      const succ: string[] = [];
      for (const [id, b] of Object.entries(stored)) {
        if (!b || typeof b.ct !== "string" || b.id !== id) continue;
        const n = next[id];
        if (n && n.ct === b.ct) continue;
        if (m.theirs[id] === b) continue;                                  // in keep189
        if (cached?.[id]?.ct === b.ct && !b.deleted === !cached[id].deleted) continue;   // it landed
        if (a.succ.get(id)?.has(b.ct)) { succ.push(b.ct); continue; }       // the person's own newer edit of a plain unsent copy
        if (caps.some((c) => c.id === id && c.ct === b.ct && c.deleted === b.deleted && c.ws === b.workspace_id)) continue;   // kept above, by its call site
        writeKept(s, ask, login, userId, { id, ws: b.workspace_id, ct: b.ct, deleted: b.deleted, base: b.updated_at, why: b.waitOn !== undefined ? "parked" : "superseded", src: "local", at: Date.now() }, alloc);
      }
      a.extra?.(s, ask);
      s.put({ opId, at: Date.now(), escrowed: false, succ }, rk);
      out.mine = mine;
      for (const id of a.only) if (mine[id] || !next[id]) out.live.add(id);   // a foreign row that stayed is not this page's
    });
  };
  // R1 and the review (hung transactions): a transaction that does not answer within TX_WAIT is UNKNOWN, not rolled back.
  // Its receipt decides; until it does (the transaction answers late, or a later read finds the receipt), the page stays not
  // saved, with no failure reason (it is a save still on its way), and nothing is acknowledged or sent for it.
  const run = kvTx(body, true);
  const outcome = await Promise.race([run.then(() => "ok" as const, (e: unknown) => ({ e })), new Promise<"wait">((r) => setTimeout(() => r("wait"), txWait))]);
  if (outcome === "wait") {
    unknownOps.add(opId);
    emit();
    void run.then(() => { unknownOps.delete(opId); emit(); void persist().catch(() => {}); }, () => { unknownOps.delete(opId); emit(); });
    const r = await Promise.race([kvGet<{ opId?: string; escrowed?: boolean }>(rk).catch(() => undefined), new Promise<undefined>((res) => setTimeout(() => res(undefined), txWait))]);
    if (r?.opId !== opId) throw Object.assign(new Error("Vault changed."), { unknown: true });
    unknownOps.delete(opId);
    out.escrowed = !!r.escrowed;
  } else if (outcome !== "ok") {
    // R1: a failure report does not prove nothing was written: the receipt decides.
    const r = await kvGet<{ opId?: string; escrowed?: boolean }>(rk).catch(() => undefined);
    if (r?.opId !== opId) throw outcome.e;
    out.escrowed = !!r.escrowed;
  }
  for (const r of old) myReceipts.delete(r);
  myReceipts.add(rk);
  return out;
}
/** Fable B: this page's own earlier unsent copies, per id, that a newer edit of the person replaced. */
const succ = new Map<string, Set<string>>();
function noteSuccessor(prev: Row | undefined) {
  if (!prev || prev.waitOn !== undefined || prev.recheck || prev.sent?.length || prev.past?.length) return;
  const set = succ.get(prev.id) ?? new Set<string>();
  set.add(prev.ct);
  succ.set(prev.id, set);
}

// ---------- 1.93 Grace durability (design C4, C6, R1) ----------
/** A refused save: the reason, and the ids it left on disk as they were (null: every change of the attempt). */
let saveFail: { e: unknown; ids: Set<string> | null } | null = null;
let failTries = 0, retryAt = 0, retryTimer: number | null = null;
const SAVE_FAILED = (e: unknown) => `Could not save on this device: ${String((e as Error)?.message || e).slice(0, 120)}`;   // the existing line (localFlush)
let failEditGen = -1;
function saveFailed(e: unknown, ids: Set<string> | null) {
  // Per cause: the failing ids add up (null: not tied to records, e.g. the freeze); each clears when its own attempt commits.
  const prev = saveFail?.ids;
  saveFail = { e, ids: ids === null || prev === null ? null : new Set([...(prev ?? []), ...ids]) };
  failEditGen = editGenN;
  failTries++;
  retryAt = Date.now() + keepRetryMs(failTries);
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = window.setTimeout(() => { retryTimer = null; retryDue(); }, Math.max(1000, retryAt - Date.now()));
  emit({ syncError: SAVE_FAILED(e) });
}
/** An attempt for `ids` committed: those ids are no longer refused; when none is left, the refusal is over. */
function saveSucceeded(ids: Set<string>) {
  if (!saveFail) return;
  if (saveFail.ids === null) return;   // not tied to records: cleared by its own success (saveOk)
  for (const id of ids) saveFail.ids.delete(id);
  if (!saveFail.ids.size) saveOk();
}
function saveOk() {
  if (!saveFail) return;
  saveFail = null; failTries = 0; retryAt = 0;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  if (snap.syncError?.startsWith("Could not save on this device:")) emit({ syncError: null });
}
/** The retry's deadline is due (its timer, a save, an unlock or the paced loop only look): one more attempt. */
function retryDue() {
  if (!saveFail || Date.now() < retryAt || !meta) return;
  const m = meta;
  if (!m.local && !frozenOk()) {
    void freezeFirst(m.login, m.userId).then(() => { saveOk(); void adoptKept(m, true).catch(() => {}); void sync(); }, (e) => saveFailed(e, null));
    return;
  }
  retrying = true;
  void persist().catch(() => {}).finally(() => { retrying = false; });
}
let retrying = false;
/** Is this row, as this page holds it, exactly what the disk holds for it? */
const durableRow = (r: Row) => !!meta && outKnown.get(meta.login)?.get(r.id) === rowPrint(r);
/** Bumped by every local edit, removal and Tab list write on this page (the native preflight compares it, design R6). */
let editGenN = 0;
export const editGen = () => editGenN;
/** Leave readiness (design C6): nothing shown is missing from this device's disk. Separate from the pending count. */
export function allSaved(): boolean {
  if (saveFail || inflight.size || mirrorUnacked.size || escrowed.size || unknownOps.size || unsealed.size || pendingFlushes() > 0) return false;   // round 3: an editor's flush answer still outstanding is not saved
  const m = meta;
  if (!m) return true;
  if (m.local) return !localDirty;
  if (queuedFor(m.login, m.userId).length) return false;
  const known = outKnown.get(m.login) ?? new Map<string, string>();
  for (const [id, r] of outbox) if (known.get(id) !== rowPrint(r)) return false;
  for (const id of known.keys()) if (!outbox.has(id)) return false;
  return true;
}
let localDirty = false;

// ---------- 1.93 Grace escrow (design R3): what Lock could not write, sealed, per account, never plaintext ----------
const escrowed = new Map<string, { login: string; userId: string; rows: Record<string, Row>; base: Record<string, Row>; caps: KeptVersion[] }>();
let escrowTries = 0, escrowTimer: number | null = null;
async function writeEscrow(): Promise<void> {
  for (const [k, x] of [...escrowed]) {
    try {
      await kvTx((s, ask) => {
        const alloc = new Map<string, number>();
        for (const c of x.caps) writeKept(s, ask, x.login, x.userId, c, alloc);
        keepInto(s, ask, x.login, x.userId, x.rows, x.base);
      }, true);
      escrowed.delete(k);
      post({ t: "kept", login: x.login, userId: x.userId });
    } catch { /* stays in memory, tried again */ }
  }
  if (escrowTimer) { clearTimeout(escrowTimer); escrowTimer = null; }
  if (escrowed.size) { escrowTries++; escrowTimer = window.setTimeout(() => { escrowTimer = null; void writeEscrow(); }, keepRetryMs(escrowTries)); }
  else escrowTries = 0;
}
/** Inside a write's transaction: the write stands only while `f` is still the account's fence (read in the same
 *  transaction, after the write). Otherwise the account was forgotten since this page opened it: the write is taken back
 *  (the copy stays removed, or another unlock's outbox stays as it was) and an outbox goes to the kept changes. The write
 *  comes first and the check after, so the transaction asks for nothing more in the usual case. */
function fenceWrite(s: IDBObjectStore, ask: Ask, f: Fenced, key: string, val: unknown, onShut: () => void) {
  const out = key === kOut(f.login);
  let before: unknown;
  if (out) ask(key, (v) => { before = v; });   // the outbox only (it is small): to put back if this write must not stand
  s.put(val, key);
  ask<string>(kGen(f.login), (g) => {
    if (g === f.gen) return;
    if (typeof g !== "string" || g.startsWith(FORGOT)) s.delete(key);   // still forgotten
    else if (out) { if (before === undefined) s.delete(key); else s.put(before, key); }   // opened again since: as it was
    // (a page's meta or rows over a newer unlock's are only a cached copy: that unlock writes its own again)
    if (!out) return;
    keepInto(s, ask, f.login, f.userId, val as Record<string, Row>, f.base);
    onShut();
  });
}
/** Inside a transaction: adds unsent copies to the account's kept changes. */
function keepInto(s: IDBObjectStore, ask: Ask, login: string, userId: string, out: Record<string, Row> | undefined, base: Record<string, Row> | undefined) {
  if (!out || !Object.keys(out).length) return;
  const k = kKept(login, userId);
  ask(k, (prev) => { const next = addKept(prev, userId, out, base); if (next) s.put(next, k); });
}
/** An outbox write of `f`'s account found it forgotten, and what it held is kept: this page, while still on that unlock,
 *  signs out too (the person chose Sign out and forget on another page); a page open again on that account takes the
 *  kept changes in now. */
function forgotHere(f: Fenced) {
  post({ t: "kept", login: f.login, userId: f.userId });
  const m = meta;
  if (!m || m.local || m.login !== f.login) return;
  if (fences.get(f.login)?.gen === f.gen) { shut.add(m); lock(); }
  else if (m.userId === f.userId && !shut.has(m)) void adoptKept(m, true).catch(() => {});
}
function onKeepMessage(d: { t?: unknown; login?: unknown; userId?: unknown } | null) {
  const m = meta;
  if (!d || !m || m.local || d.login !== m.login || shut.has(m)) return;
  // Another page of this account chose Sign out and forget: what this page holds unsent goes to the kept changes (its
  // fence is the old one now), then this page signs out too.
  if (d.t === "forgot") void persist(undefined, () => meta === m).catch(() => {}).finally(() => { if (meta === m) { shut.add(m); lock(); } });
  else if (d.t === "kept" && d.userId === m.userId) void adoptKept(m, true).catch(() => {});
}
/** A save of `owner` that landed after its vault was locked or forgotten: kept for that account only (never put in the
 *  vault open now), and it goes up at that account's next sign in. */
async function keepLate(owner: Meta, out: Record<string, Row>, base: Record<string, Row>) {
  if (owner.local) throw new Error("Vault changed.");
  await kvTx((s, ask) => keepInto(s, ask, owner.login, owner.userId, out, base), true);
  post({ t: "kept", login: owner.login, userId: owner.userId });
  const m = meta;
  // Review fix 2 (Astra Medium 1): its own vault too, when it is open again (a Forget whose transaction failed).
  if (m && !m.local && m.login === owner.login && m.userId === owner.userId && !shut.has(m)) void adoptKept(m, true).catch(() => {});
}
/** Sign out and forget's one transaction: reads the latest stored outbox and this page's own (in that same moment),
 *  keeps every unsent copy for this account, sets the fence and removes the offline copy. Nothing is removed if any of
 *  it fails (it throws, and the person stays signed in). */
async function forgetCopy(account: Meta): Promise<void> {
  const { login, userId } = account;
  try { await forgetTx(account); }
  catch (e) {
    // Review fix 2 (Astra Medium 1): the transaction failed, so nothing was removed and the vault stays open. Its closing
    // state is undone, and an edit admitted meanwhile (kept by keepLate, as for a forgotten vault) comes back into it.
    shut.delete(account);
    if (meta === account) await adoptKept(account, true).catch(() => {});
    throw e;
  }
  post({ t: "forgot", login, userId });
}
async function forgetTx(account: Meta): Promise<void> {
  const { login, userId } = account;
  // 1.93 Grace: the captures waiting and the escrow of this account are written in Forget's own transaction (all or nothing).
  const k = capKey(login, userId), caps = [...(capQ.get(k) ?? [])], esc = escrowed.get(k);
  await kvTx((s, ask) => {
    const alloc = new Map<string, number>();
    for (const x of [...caps, ...(esc?.caps ?? [])]) writeKept(s, ask, login, userId, x, alloc);
    let disk: Record<string, Row> = {}, diskRows: Record<string, Row> = {};
    ask<Record<string, Row>>(kOut(login), (v) => { disk = v ?? {}; });
    ask<Record<string, Row>>(kRows(login), (v) => { diskRows = v ?? {}; });
    ask(kKept(login, userId), (prev) => {   // requests answer in order: the two above are here
      // This page's own copy is read now too: a save of this unlock landing after this moment finds `shut` (putRecord) or
      // the new fence (persist) and is kept as well.
      const live = meta === account;
      if (live) shut.add(account);
      const mem: Record<string, Row> = live ? Object.fromEntries(outbox) : {};
      const base: Record<string, Row> = {};
      for (const id of new Set([...Object.keys(disk), ...Object.keys(mem)])) {
        const b = olderBase<Row>(diskRows[id], live ? rows.get(id) : undefined);
        if (b) base[id] = b;
      }
      const kept = addKept(addKept(addKept(prev, userId, disk, base), userId, mem, base), userId, esc?.rows ?? {}, esc?.base ?? {});
      if (kept) s.put(kept, kKept(login, userId));
      s.put(FORGOT + uid(), kGen(login));
      s.delete(kMeta(login)); s.delete(kRows(login)); s.delete(kOut(login)); s.delete(kLastUser);
    });
  }, true);
  capsWritten(login, userId, caps);
  if (esc && escrowed.get(k) === esc) escrowed.delete(k);
}
/** Takes `m`'s kept changes back into its outbox (at its sign in, or later while it is open): each record's copies fold
 *  into one (foldKept) on the server's copy they were made on, so the next sync merges them with what other devices
 *  changed meanwhile (mergeInto, deleteByTime) and sends them. Copies kept after this read stay for the next time. */
async function adoptKept(m: Meta, live: boolean): Promise<void> {
  if (m.local) return;
  const k = kKept(m.login, m.userId);
  const raw = await kvGet<unknown>(k);
  const current = () => meta === m && !shut.has(m);
  const kept = readKept<Row>(raw, m.userId);
  if (!kept || !current()) return;
  const used: Record<string, string[]> = {};
  let behind = false;
  for (const [id, list] of Object.entries(kept.out)) {
    const take = async () => {
      if (!current()) return;
      const mine = outbox.get(id), base = kept.base[id];
      const copies = distinctCopies<Row>([...(mine ? [mine] : []), ...list]);
      const got = copies.length === 1 ? { row: copies[0], used: list.map((r) => r.ct) } : await foldKept(copies, base, current);
      if (!got || !current() || outbox.get(id) !== mine) return;
      // 1.93 Grace: the outbox copy and every kept input the fold does not take as they are, kept in the commit that writes
      // the fold (persist below), before the keep189 inputs are taken out.
      if (mine && mine.ct !== got.row.ct) keepVersion(mine, "superseded");
      for (const r of list) if (r.ct !== got.row.ct && got.used.includes(r.ct)) keepVersion(r, "not-adopted", "readopt");
      outbox.set(id, got.row);
      const have = rows.get(id);
      if (base && (!have || have.ct !== base.ct)) { if (have) behind = true; rows.set(id, base); }
      used[id] = list.map((r) => r.ct).filter((ct) => got.used.includes(ct));
    };
    if (live) await putLane.run(id, take); else await take();
  }
  if (!current() || !Object.keys(used).length) return;
  // A newer server copy was already here: the next download lists every record again, so each one is merged with it.
  if (behind) m.cursor = null;
  recordsNeedRebuild = true;
  await persist(undefined, current);
  if (!current()) return;
  if (queuedFor(m.login, m.userId).length || !allSaved()) return;   // 1.93 Grace: the inputs stay in keep189 until the fold and its captures are on disk
  await kvTx((s, ask) => ask(k, (v) => { const left = takeKept(v, m.userId, used); if (left) s.put(left, k); else s.delete(k); }), true);
  if (live && current()) { await rebuildDocs(current); emit({ pendingCount: outbox.size }); scheduleFlush(); }
}
/** Several unsent copies of one record (two open pages, or a save that landed after the copy was taken), each made on
 *  `base`: one copy with every change, merged as two devices' copies are (mergeInto): what both changed goes to the
 *  newer change where both carry a time for it; a delete against an edit by time, the delete winning without times (as
 *  pullRecords). A copy that cannot be opened now stays kept (it is not in `used`). */
async function foldKept(copies: Row[], base: Row | undefined, current: () => boolean): Promise<{ row: Row; used: string[] } | null> {
  await timesReady();
  const edits: { r: Row; d: Doc }[] = [], dels: { r: Row; at: number | null }[] = [];
  for (const r of copies) {
    if (r.deleted) {
      const key = r.workspace_id ? WKS.get(r.workspace_id) : VK;
      if (!key) continue;
      dels.push({ r, at: (await openDelete(r))?.at ?? null });
    } else {
      const d = await decryptRow(r, false, current);
      if (d) edits.push({ r, d });
    }
    if (!current()) return null;
  }
  const used = [...edits, ...dels].map((x) => x.r.ct);
  const sends = joinedSends(copies);
  const at = (r: Row) => base?.updated_at ?? r.updated_at;
  // 1.90 Gate 2 r1 finding 5: the order copies were kept in is not when they were made. The deletion that stands is one
  // Master made by itself or one from an older build (no person's time: it always wins), else the person's latest by time.
  const lastDel = dels.find((x) => x.at === null) ?? dels.reduce<(typeof dels)[number] | undefined>((a, x) => (!a || x.at! >= a.at! ? x : a), undefined);
  if (!edits.length) return lastDel ? { row: { ...lastDel.r, ...sends, updated_at: at(lastDel.r) }, used } : null;
  const kind = edits[0].d.kind, ws = edits[0].r.workspace_id;
  const b = base && !base.deleted ? await decryptRow(base, false, current) : null;
  if (!current()) return null;
  const newest = edits[edits.length - 1].r;
  if (edits.some((e) => e.d.kind !== kind || e.r.workspace_id !== ws) || (b && b.kind !== kind)) return { row: { ...newest, ...sends }, used: [newest.ct] };
  const from: unknown = b ? b.data : {}, fromCopy: Copy = { data: from, times: timesOf(from) };
  const timed = timedKind(kind, ws), fn = mergers.get(kind), floor = floorOf(base?.updated_at ?? null);
  let data: unknown = edits[0].d.data, times: Times | null = timesOf(data);
  for (const e of edits.slice(1)) {
    if (fn) { data = fn(data, e.d.data, kind === "settings" ? b?.data : undefined); times = null; continue; }
    const m = timed ? safely(() => mergeTimed(kind, fromCopy, { data, times, cap: fieldClock.cap() }, { data: e.d.data, times: timesOf(e.d.data), cap: fieldClock.cap() }, floor, ftDevice)) : null;
    if (m) { data = m.data; times = m.times; } else { data = mergeRecordEdit(kind, from, data, e.d.data); times = null; }
  }
  if (lastDel) {
    // The edit comes back only when it is newer than every deletion kept with it.
    const editWins = timed && !!b && !!times && dels.every((x) => x.at !== null
      && safely(() => editNewerThanDelete(fromCopy, { data, times, cap: fieldClock.cap() }, { at: x.at!, cap: fieldClock.cap() }, floor)) === true);
    if (!editWins) return { row: { ...lastDel.r, ...sends, updated_at: at(lastDel.r) }, used };
  }
  const key = ws ? WKS.get(ws) : VK;
  if (!key) return null;
  if (kind === "todo") data = writeDailyPriority(data);
  if (times) setTimes(data, times);
  const ct = await C.encryptJson(key, { kind, data: times ? joinTimes(data, times, ftDevice) : data }, C.aad.record(newest.id, ws));
  if (!current()) return null;
  return { row: { id: newest.id, workspace_id: ws, author_id: newest.author_id, ct, deleted: false, updated_at: at(newest), ...sends }, used };
}

async function persist(expectedAccount?: string, current?: () => boolean, cause?: Iterable<string>) {
  if (current?.() === false) return;
  if (expectedAccount != null && (!meta || meta.userId !== expectedAccount || snap.status !== "unlocked")) throw new Error("Vault changed.");
  if (!meta) return;
  // Bind disk keys and rows before the first wait: signing in elsewhere cannot move a save on its way (design C2: the attempt
  // is built now and never changed).
  // Gate finding (finished rows left on disk): rows are copied now, because sync marks them in place (sends, recheck, waitOn)
  // while a commit is on its way; the commit and what this page records as written must be the same copy.
  const owner = meta, records = Object.fromEntries(rows), pending = Object.fromEntries([...outbox].map(([id, r]) => [id, copyRow(r)]));
  if (owner.local) {
    // The local vault: meta, records and unsaved changes in ONE transaction (on this device it is the only copy).
    localDirty = true;
    try { await localKv.setMany([[kMeta(owner.login), owner], [kRows(owner.login), records], [kOut(owner.login), pending]]); }
    catch (e) { saveFailed(e, null); throw e; }
    knowOut(owner.login, pending);   // on the disk now: putRecord and remove ask durableRow for a local list too, or everything with a second step stopped after the first
    if (meta === owner && outbox.size === Object.keys(pending).length && [...outbox].every(([id, r]) => pending[id] === r)) localDirty = false;
    saveOk();
    return;
  }
  // Master 1.80 (core/savedmark.ts): on the phone, a save with no record changed since the last save writes the meta only.
  if (expectedAccount == null && !cause && ONE_PAGE && allSaved() && saved.same(owner.login, rows, outbox)) {
    const f = fenceOf(owner.login);
    await kvTx((s, ask) => ask<string>(kGen(owner.login), (g) => { if (!f || g === f.gen) s.put(owner, kMeta(owner.login)); }), true);
    return;
  }
  // Review (design C7): while a save is refused, a sync or download does not try again before the backoff is due; only the
  // person's new edit, the due time or an unlock does (the page stays not saved meanwhile).
  // Per cause: only the refused records wait for their backoff; every other cause still saves.
  const backoff = !!saveFail && !cause && expectedAccount == null && Date.now() < retryAt && editGenN === failEditGen && !retrying;
  if (backoff && saveFail!.ids === null) return;
  const waitIds = backoff ? new Set(saveFail!.ids ?? []) : new Set<string>();
  // Web review r1 (backup and durability controls): no live write is acknowledged without a verified fence. One more try to
  // read it; still none: the account stays usable in memory, this save is refused (not saved, the existing line), and tried again.
  if (!fences.has(owner.login)) await openFence(owner.login, owner.userId).catch(() => {});
  if (!fences.has(owner.login)) { const e = new Error("Vault changed."); saveFailed(e, new Set(["\u0000fence"])); throw e; }
  saveSucceeded(new Set(["\u0000fence"]));
  const f: Fenced = fenceOf(owner.login, records)!;
  const caps = [...queuedFor(owner.login, owner.userId)];
  const sr = saved.snap(rows), so = saved.snap(outbox);
  const rowsRef = rows, rowsVer = rows.ver, metaStr = JSON.stringify(owner), removedNow = new Map(rows.removed);
  const changedIds = new Set(rows.changed), changedRows = changedIds.size > 0 || rows.removed.size > 0;
  const succNow = new Map([...succ].map(([id, set]) => [id, new Set(set)]));
  // Per cause isolation (design C2, C7): the edit's own ids are one attempt; each record whose captures must be written
  // with it is its own attempt; everything else this page has not on disk yet (and the cached rows and meta, when they
  // changed) is the last one, which keeps the stored cursor and cached rows of any record held back before it.
  const known = outKnown.get(owner.login) ?? new Map<string, string>();
  const dirty = new Set<string>();
  for (const [id, r] of outbox) if (known.get(id) !== rowPrint(r)) dirty.add(id);
  for (const id of known.keys()) if (!outbox.has(id)) dirty.add(id);
  const capIds = new Set(caps.map((x) => x.id));
  for (const id of capIds) dirty.add(id);
  const own = new Set(cause ?? []);
  const held = new Set<string>();
  const alone = [...capIds].filter((id) => !own.has(id) && !waitIds.has(id));
  const rest = new Set([...dirty].filter((id) => !own.has(id) && !capIds.has(id) && !waitIds.has(id)));
  for (const id of waitIds) if (dirty.has(id)) held.add(id);   // waiting for its backoff: its cached row and the cursor stay
  const pick = (ids: Iterable<string>) => { const o: Record<string, Row> = {}; for (const id of ids) if (records[id] && changedIds.has(id)) o[id] = records[id]; return o; };
  const base: Omit<Attempt, "only"> = { f, owner, pending, caps, succ: succNow };
  saved.forget();   // until it is on disk, nothing counts as saved
  let ownErr: unknown = null, anyErr: unknown = null;
  // Design C5: one attempt at a time per page, in the order they were built.
  const run = saveChain.then(async () => {
    if (own.size) {
      const expectStored = new Map<string, ActExpect>();
      for (const id of own) { const d = actExpect.get(id); if (d !== undefined) { expectStored.set(id, d); actExpect.delete(id); } }
      // Review round 2 (7): the account's meta (what reopens this copy offline) is written with the edit itself whenever it
      // changed or was never written, so an edit is never reported saved before the copy it belongs to can be reopened.
      try { await commitAll({ ...base, only: own, records: changedRows ? pick(own) : undefined, meta: metaStr !== metaSaved ? owner : undefined, expectStored: expectStored.size ? expectStored : undefined }); }
      catch (e) { ownErr = anyErr = e; }
    }
    for (const id of alone) {
      try { await commitAll({ ...base, only: new Set([id]), records: changedRows ? pick([id]) : undefined }); }
      catch (e) { anyErr = anyErr ?? e; held.add(id); }
    }
    if (rest.size || changedRows || metaStr !== metaSaved || !own.size) {
      const recs = changedRows ? pick([...changedIds].filter((id) => !held.has(id) && !(ownErr && own.has(id)))) : undefined;
      const removals = new Map([...removedNow].filter(([id]) => !held.has(id)));
      try {
        await commitAll({ ...base, only: rest, records: recs, rowRemovals: removals.size ? removals : undefined, meta: metaStr !== metaSaved ? owner : undefined, cursorHold: held.size > 0 || !!ownErr });
        for (const [id, st] of removals) if (rowsRef.removed.get(id) === st) rowsRef.removed.delete(id);
      }
      catch (e) { anyErr = anyErr ?? e; }
    }
  });
  saveChain = run.then(() => {}, () => {});
  await run;
  // What was written is no longer changed (unless it changed again meanwhile); a held back id stays changed.
  if (rows === rowsRef) for (const id of changedIds) if (!held.has(id) && !(ownErr && own.has(id)) && !anyErr && rowsRef.get(id) === records[id]) rowsRef.changed.delete(id);
  if (!anyErr) {
    if (meta === owner && rows === rowsRef) rowsSaved = { map: rowsRef, ver: Math.max(rowsSaved?.map === rowsRef ? rowsSaved.ver : -1, rowsVer) };
    metaSaved = metaStr;
  }
  for (const [id, set] of succNow) { const cur = succ.get(id); if (cur) { for (const ct of set) cur.delete(ct); if (!cur.size) succ.delete(id); } }
  if (!anyErr && current?.() !== false && meta === owner) saved.done(owner.login, sr, so);
  if (cause ? ownErr : anyErr) throw cause ? ownErr : anyErr;
}
let saveChain: Promise<void> = Promise.resolve();
/** One attempt, all or nothing. A failure acknowledges nothing for its ids: they stay not saved, the existing line shows,
 *  and they are tried again on the backoff (retryDue) or with a new edit; other causes commit on their own. */
async function commitAll(a: Attempt): Promise<void> {
  let o: Outcome;
  // What a failure of this attempt leaves unsaved: its ids, and the cached rows or meta when it carries them (a marker, so a
  // later commit of them clears it).
  const marks = new Set(a.only);
  if (a.records || a.meta || a.rowRemovals) marks.add("\u0000cache");
  try { o = await commitEdit(a); }
  catch (e) {
    if (!(e as { unknown?: boolean }).unknown && !isStale(e)) saveFailed(e, marks);   // unknown: still on its way; stale: an action's precondition
    emit(); throw e;
  }
  capsWritten(a.f.login, a.f.userId, o.caps);
  if (o.escrowed) { forgotHere(a.f); return; }
  // This page's knowledge changes only for the ids it owned and wrote (never another page's row that stayed).
  const known = outKnown.get(a.f.login) ?? new Map<string, string>();
  for (const id of a.only) { if (!o.live.has(id)) continue; const r = o.mine[id]; if (r) known.set(id, rowPrint(r)); else known.delete(id); }
  outKnown.set(a.f.login, known);
  saveSucceeded(marks);
  emit();
}
// The phone app is the only page on its vault copy (no second tab writing the same copy), so only there.
const ONE_PAGE = import.meta.env.MODE === "gos";
const saved = new SavedMark();

export async function lastUsername(): Promise<string> {
  return (await kvGet<string>(kLastUser)) || "";
}

// ---------- helpers ----------
async function callAuthFn(body: Record<string, unknown>) {
  const r = await fetch(`${SB_URL}/functions/v1/vault-auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SB_KEY },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

/** Web review r1 finding 8: an answer the server gave (an explicit HTTP status) is never a lost network, whatever its words. */
function explicitStatus(e: unknown): boolean {
  const st = Number((e as { status?: unknown } | null)?.status);
  return Number.isFinite(st) && st >= 100;
}
/** A genuine network failure at sign in: no HTTP status, and the transport's own words. */
const lostNetwork = (e: unknown) => !explicitStatus(e) && isNetworkError(e);
function isNetworkError(e: unknown) {
  const m = String((e as Error)?.message || e);
  return /fetch|network|Failed to fetch|NetworkError|Load failed|timed? ?out|abort/i.test(m);   // a request past its limit counts as offline
}

async function signIn(login: string, password: string) {
  const { data, error } = await sb.auth.signInWithPassword({ email: login, password });
  if (error) {
    if (/invalid login credentials/i.test(error.message)) throw new Error("Wrong username or passphrase.");
    throw error;
  }
  return data.user!.id;
}

// Master 1.88 (cal401): the login that opened this vault, held in memory while it is unlocked (the derived login password,
// never the passphrase or a key), so a vault that opened from its saved copy because the network was not up yet (right
// after an update or a wake, the VPN still connecting) signs in again by itself once the server answers. Before 1.88
// nothing did: Master on the Mac keeps no login in web storage, so every server call then went out with the publishable key
// alone, sync stopped and the owner only functions (calendar-inbox) answered 401. Cleared by lock().
let authCreds: { login: string; auth: string; userId: string } | null = null;
let signingIn: Promise<"ok" | "offline" | "signedout"> | null = null;
let signInTriedAt = 0;
let authRefused = false;   // the server refused this login (a new passphrase elsewhere): only Lock and unlock helps
const RESIGN_GAP_MS = 30_000;
const fnStatus = (e: unknown) => (e as { context?: { status?: number } } | null)?.context?.status;
/** Whether the Supabase client holds this vault's own login, signing in again with the held one when it does not (at
 *  most every 30 seconds). force: the server just answered 401, so sign in again even with a login in hand. */
async function ensureSession(force = false): Promise<"ok" | "offline" | "signedout"> {
  const account = meta;
  if (!account || account.local) return "signedout";
  if (localMode()) return "offline";   // 1.93 Grace: only the reauth wake signs in
  if (!navigator.onLine) return "offline";
  const s = (await sb.auth.getSession().catch(() => null))?.data.session ?? null;
  if (!force && s && s.user.id === account.userId) return "ok";
  const c = authCreds;
  if (!c || c.userId !== account.userId || authRefused) return "signedout";
  if (!signingIn) {
    if (Date.now() - signInTriedAt < RESIGN_GAP_MS) return force ? "signedout" : "offline";   // tried just now: not again yet
    signInTriedAt = Date.now();
    signingIn = (async (): Promise<"ok" | "offline" | "signedout"> => {
      try {
        const blocked = quotaBlock.state;
        if (await signIn(c.login, c.auth) === c.userId) {
          if (meta === account && authCreds === c && quotaBlock.prove(blocked)) blockLifted();
          return "ok";
        }
        await sb.auth.signOut().catch(() => {});
      } catch (e) {
        if (isNetworkError(e)) return "offline";
        if (!/wrong username or passphrase/i.test((e as Error)?.message || "")) return "offline";   // a server hiccup: try again later
      }
      if (authCreds === c) authRefused = true;
      return "signedout";
    })().finally(() => { signingIn = null; });
  }
  const r = await signingIn;
  if (r !== "ok" || meta !== account) return meta === account ? r : "signedout";
  startRealtime();   // the private channel joined without a login hears nothing
  if (roleConfirmedFor !== account.userId) void confirmRole();
  return "ok";
}
const SIGNED_OUT = "Signed out on the server. Lock and unlock to reconnect.";
/** Whether the Supabase client holds this vault's own login right now (local: getSession sends nothing). */
async function ownLogin(): Promise<boolean> {
  const s = (await sb.auth.getSession().catch(() => null))?.data.session ?? null;
  return !!meta && !!s && s.user.id === meta.userId;
}
/** Master 1.88 (endday): null while this vault holds its own login or gets it back now (signing in again at most every 30 s);
 *  else the existing words for a vault that is not signed in on the server. End day says this, never "still syncing",
 *  when the download it needs cannot happen for want of a login. */
export async function signInProblem(): Promise<string | null> {
  if (!meta || meta.local) return null;
  return await ensureSession() === "ok" ? null : SIGNED_OUT;
}
/** A change the server refused because this vault had no login: never dropped (flush). */
class NoLogin extends Error {}
/** Master 1.89 link: PostgREST's answer to a login that has ended (PGRST301 to 303, "JWT expired"). */
const loginEnded = (e: unknown) => /^PGRST30[123]$/.test(String((e as { code?: unknown } | null)?.code ?? "")) || /jwt expired|invalid jwt/i.test(String((e as { message?: unknown } | null)?.message ?? ""));
/** Master 1.91 round 3: a request that failed for the network or the login (not for what was asked): the download fails. */
const linkFailed = (e: unknown) => isNetworkError(e) || loginEnded(e) || [401, 403].includes(Number((e as { status?: unknown } | null)?.status))
  || /^(42501|PGRST301|PGRST302|PGRST303)$/.test(String((e as { code?: unknown } | null)?.code ?? ""));
/** Master 1.91 round 3 and closeout: every request that failed while a download ran (a read inside an upload it awaited, an inbox
 *  cleanup, an upload, a backup's record looked up): that download confirms nothing. A latch, never cleared: each failure gets
 *  the next number, and a download looks only at the failures numbered after its own start (faultsSince), so a failure seen
 *  by an overlapping upload is never erased by another download starting. */
let faultSeq = 0;
let lastFault: { seq: number; e: unknown } = { seq: 0, e: null }, lastLinkFault: { seq: number; e: unknown } = { seq: 0, e: null };
const noteFault = (e: unknown) => {
  if (!e) return;
  const f = { seq: ++faultSeq, e };
  lastFault = f;
  if (linkFailed(e) || e instanceof NoLogin) lastLinkFault = f;
};
/** The worst failure noted after `start` (a lost network or login first), or null. */
function faultsSince(start: number): { e: unknown; link: boolean } | null {
  if (lastLinkFault.seq > start) return { e: lastLinkFault.e, link: true };
  return lastFault.seq > start ? { e: lastFault.e, link: false } : null;
}
/** An older database without vault_probe (the function is not there): not a failure, every step then runs. */
const probeMissing = (e: unknown) => /^(PGRST202|42883)$/.test(String((e as { code?: unknown } | null)?.code ?? "")) || Number((e as { status?: unknown } | null)?.status) === 404;
/** Master 1.91 round 3: a download that saw another request fail meanwhile; it confirms nothing (its own words are already shown). */
class PullFault extends Error { fault: unknown; constructor(f: unknown) { super(""); this.fault = f; } }
/** An owner only edge function, only with this vault's own login: never with the publishable key alone, which the
 *  function refuses with 401. A 401 signs in again once with the held login and asks once more. */
async function invokeOwner(name: string, body: Record<string, unknown>): Promise<{ data: any; error: unknown }> {   // eslint-disable-line @typescript-eslint/no-explicit-any
  const s = await ensureSession();
  if (s !== "ok") return { data: null, error: new Error(s === "offline" ? "Offline" : "unauthorized") };
  let r = await sb.functions.invoke(name, { body });
  if (fnStatus(r.error) === 401 && await ensureSession(true) === "ok") r = await sb.functions.invoke(name, { body });
  return r;
}

// ---------- Master 1.89 link (core/linkwatch.ts): what the link engine may ask of the session and the live channel ----------
// The engine mends a link by itself and proves it works; it never reaches into the vault, it gets this port.
let linkNoLogin = false;   // no login in hand and none held to sign in with (a session restored from storage that has ended)
/** ensureSession for the engine. byHand: the person pressed Sign in again, so the 30 s gap does not hold it back. */
async function linkSession(force: boolean, byHand = false): Promise<"ok" | "offline" | "signedout"> {
  if (!byHand && loopPause.paused()) return "offline";   // egress incident: the link engine is a background loop too
  if (byHand && !signingIn) signInTriedAt = 0;
  // Forcing a sign in needs the held login. Without one (a website session restored from storage), ask without force:
  // the client then renews its own login if it still can.
  const r = await ensureSession(force && !!authCreds);
  linkNoLogin = r === "signedout" && !authCreds && !authRefused;
  return r;
}
/** Fresh live channels on a fresh socket: every channel is dropped and the socket closed first, so a socket that
 *  looks open and carries nothing (after a sleep, a network change) is replaced. The library gives a silent socket
 *  about 1.5 s to close and then lets go of it; a join made before that would wait on the old one for ever. */
let linkResubbing = false;
/** Master 1.89 link (review open point): other live channels on this client (src/master.ts, the "Master is open" presence) are
 *  told when the socket was replaced. A socket that died silently is let go without a close, so its channels are never
 *  marked broken and would stay "joined" on a socket the server no longer has: their owner joins them afresh. */
const liveRenewed = new Set<() => void>();
export function onLiveRenewed(f: () => void): () => void { liveRenewed.add(f); return () => { liveRenewed.delete(f); }; }
async function linkResubscribe() {
  const account = meta;
  if (linkResubbing || !account || account.local || snap.status !== "unlocked") return;
  linkResubbing = true;
  try {
    const hadSecond = !!secondCh, wasSecondary = secondary;
    if (rtChannel) { void sb.removeChannel(rtChannel); rtChannel = null; }
    if (secondCh) { if (fitCh === secondCh) fitCh = null; void sb.removeChannel(secondCh); secondCh = null; }
    if (fitCh) { void sb.removeChannel(fitCh); fitCh = null; }
    try { await sb.realtime?.disconnect?.(); } catch { /* already closed */ }
    if (meta !== account || snap.status !== "unlocked") return;
    startRealtime();
    if (hadSecond) setSecondChannel(true, wasSecondary); else listenFitPoke();
    liveRenewed.forEach((f) => { try { f(); } catch { /* one owner's trouble is not the link's */ } });
    try { sb.realtime?.connect?.(); } catch { /* the first join opens it */ }   // a channel another caller made meanwhile could not open the socket while it was closing
  } finally { linkResubbing = false; }
}
/** One "link" message on the owner's private topic. "ok" only once the server acknowledged it (the channels ask for
 *  acknowledgements), so it doubles as the watchdog's proof that the channel really carries. Never by the REST fallback. */
async function linkSend(payload: Record<string, unknown>, timeoutMs: number): Promise<"ok" | "error" | "timed out" | "closed"> {
  const ch = fitCh ?? secondCh;
  if (!ch || ch.state !== "joined") return "closed";
  try { return await ch.send({ type: "broadcast", event: "link", payload }, { timeout: timeoutMs }) as "ok" | "error" | "timed out"; }
  catch { return "error"; }
}
const LINK_AAD = (uid: string) => "ps-link-v1:" + uid;
/** Review M11: which project and owner the link's "devices heard" belong to on this device (a short tag of the
 *  project's address and the owner's id; kept in this device's own storage only, never sent). */
function linkScope(): string {
  if (!meta) return "";
  let h = 2166136261;
  for (const ch of PROJECT.url) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `${h.toString(36)}:${meta.userId}`;
}
function linkPort(): LinkPort {
  return {
    role: import.meta.env.MODE === "ps" ? "mac" : import.meta.env.MODE === "gos" || MOBILE_PAGE ? "phone" : "web",
    scope: linkScope(),
    snap: () => snap,
    subscribe: (f) => vaultStore.subscribe(f),
    session: linkSession,
    refused: () => authRefused || linkNoLogin,
    refusedFinal: () => authRefused,   // review L8: no login in hand for now is not final (the client may still renew it)
    resubscribe: () => { void linkResubscribe(); },
    sync,
    pullSoon: onRemoteChange,
    send: linkSend,
    // Sealed with the vault key, as the paired Macs' screen signals are: the server never reads a device's name.
    seal: async (body) => (VK && meta ? C.encryptJson(VK, body, LINK_AAD(meta.userId)) : null),
    open: async (cipher) => (VK && meta ? C.decryptJson(VK, cipher, LINK_AAD(meta.userId)) : null),
    lock,
  };
}

async function fetchKeys(userId: string): Promise<KeysRow | null> {
  const { data, error } = await sb.from("user_keys").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data as KeysRow | null;
}
// Which account this is. vault_role() (migration 025) answers "red", "owner" or "client". Until 025 is
// applied it does not exist, and is_owner() (true only for the developer then) answers instead.
async function fetchRole(): Promise<{ role: "owner" | "client"; red: boolean }> {   // red here is the database's answer: the primary owner of THIS project (clamped later)
  const { data, error } = await sb.rpc("vault_role");
  if (!error) return parseRole(data);
  if (error.code !== "PGRST202" && error.code !== "42883") throw error;
  const { data: own, error: e2 } = await sb.rpc("is_owner");
  if (e2) throw e2;
  return own ? { role: "owner", red: true } : { role: "client", red: false };
}
async function fetchWsKeys(userId: string) {
  const { data, error } = await sb.from("workspace_keys").select("workspace_id, wrapped_key").eq("user_id", userId);
  if (error) throw error;
  return (data || []) as { workspace_id: string; wrapped_key: string }[];
}

// Master 1.80 (ios + gos-perf, core/opencache.ts): what each record decrypted to, IN MEMORY ONLY while the vault is open,
// reused by a rebuild only for the very same sealed text, workspace and key object, so a rebuild after a sync decrypts
// only the records that changed. One cache for every build; lock() clears it. Nothing new is written to disk, the AAD
// is unchanged, and the scope rule below runs on every rebuild, cached or not.
const opened = new OpenCache<CryptoKey>();
/** `cached`: rebuildDocs only. The merges below always get a fresh copy, so a merger can never change a cached record. */
async function decryptRow(r: Row, cached = false, current?: () => boolean): Promise<Doc | null> {
  if (current?.() === false) return null;
  const key = r.workspace_id ? WKS.get(r.workspace_id) : VK;
  if (!key) { undecryptable.add(r.id); return null; }
  try {
    let p = cached ? opened.get(r.id, r.ct, r.workspace_id, key) as { kind: Kind; data: unknown } | undefined : undefined;
    if (!p) {
      p = await C.decryptJson<{ kind: Kind; data: unknown }>(key, r.ct, C.aad.record(r.id, r.workspace_id));
      if (current?.() === false) return null;
      p = openTimes(r, p);   // Master 1.89 syncmerge: the change times ride next to the data, never in it (core/fieldtimes.ts)
      // Only while that key is still the vault's (a lock meanwhile clears the keys: nothing is kept after it).
      if (cached && key === (r.workspace_id ? WKS.get(r.workspace_id) : VK)) opened.set(r.id, r.ct, r.workspace_id, key, p);
    }
    undecryptable.delete(r.id);
    if (r.deleted || (p.kind as string) === "_deleted") return null;
    if (!scopeOk(p.kind, r)) return null;
    return { id: r.id, ws: r.workspace_id, kind: p.kind, data: p.kind === "todo" ? keepTimes(p.data, readDailyPriority(p.data)) : p.data, author: r.author_id, updatedAt: r.updated_at === IMPORT_BASE ? null : r.updated_at };
  } catch {
    if (current?.() !== false) undecryptable.add(r.id);
    return null;
  }
}

// A record's kind must match its scope, and in a client workspace only the owner may
// author the documents that describe the project. Stops a client planting fake to-dos,
// settings or projects that would show up in the developer's lists.
const OWNER_AUTHORED_SHARED = new Set<Kind>(["project", "ctask", "update", "wsmeta", "doc"]);
// Claude, the trusted assistant the developer allowed into client workspaces (Settings > Claude access):
// its records count as the developer's. The list comes from the developer's own encrypted settings, never the server.
let trustedAgents = new Set<string>();
export function setTrustedAgents(ids: string[]) {
  const next = new Set(ids.filter(Boolean));
  if (next.size === trustedAgents.size && [...next].every((x) => trustedAgents.has(x))) return;
  trustedAgents = next;
  void rebuildDocs();
}
function scopeOk(kind: Kind, r: Row): boolean {
  if (r.workspace_id === null) return OWNER_KINDS.has(kind) || kind === "project" || kind === "doc";
  if (OWNER_KINDS.has(kind)) return false;
  if (meta?.role === "owner" && OWNER_AUTHORED_SHARED.has(kind) && r.author_id && r.author_id !== meta.userId && !trustedAgents.has(r.author_id)) return false;
  // A client takes a project, its tasks, updates, files and the workspace name only from the workspace's owner,
  // never from another member (who could otherwise plant a fake one, or a fake owner name).
  if (meta?.role === "client" && OWNER_AUTHORED_SHARED.has(kind) && trustedAuthors) {
    const t = trustedAuthors.get(r.workspace_id);
    if (!t || !r.author_id || !t.has(r.author_id)) return false;
  }
  return true;
}

async function loadWsKeys(list: { workspace_id: string; wrapped_key: string }[], current?: () => boolean) {
  for (const w of list) {
    if (current?.() === false) return;
    if (WKS.has(w.workspace_id)) continue;
    try {
      const key = await C.unwrapKey(VK!, w.wrapped_key, C.aad.wk(w.workspace_id));
      if (current?.() !== false) WKS.set(w.workspace_id, key);
    } catch { /* not ours */ }
  }
}

// Master 1.74 (core/keepedits.ts): the records written while a rebuild decrypts everything keep their newest copy, and a
// rebuild that finishes after a newer one never puts its older list on screen.
const writes = new WriteWatch();
const putLane = new IdLane();
let rebuildSeq = 0, rebuiltSeq = 0;
async function rebuildDocs(active?: () => boolean) {
  const seq = ++rebuildSeq;
  const account = meta;   // a lock or another account while this ran: its documents never reach the screen
  const current = () => meta === account && active?.() !== false;
  const written = writes.start();
  const docs = new Map<string, Doc>();
  try {
    // Master 1.80 (ios + gos-perf): many at a time (WebCrypto runs them side by side) and only what changed since the last
    // rebuild (the cache above); unchanged documents keep the same object, which cuts redraws after a sync.
    const list: [Row, boolean][] = [];
    // Deletion fix: a deletion waiting on the server's newer live copy shows that copy (the item stays), still counted pending.
    for (const r of rows.values()) { const pending = outbox.get(r.id); list.push([pending && !(pending.deleted && pending.waitOn !== undefined && !r.deleted) ? pending : r, !!pending]); }
    for (const [id, r] of outbox) if (!rows.has(id)) list.push([r, true]);
    const out = await mapPool(list, 16, ([r]) => decryptRow(r, true, current));
    if (!current()) return;
    list.forEach(([, pending], i) => { const d = out[i]; if (d) docs.set(d.id, sameDoc(snap.docs.get(d.id), { ...d, pending })); });
    if (VK) opened.keepOnly(new Set(list.map(([r]) => r.id)));
  } finally {
    writes.stop(written);
  }
  if (!current()) return;
  if (seq < rebuiltSeq) return;
  rebuiltSeq = seq;
  emit({ docs: keepWritten(docs, snap.docs, written), pendingCount: outbox.size });
}

// ---------- unlock / lock ----------
/** V1.53 (What's new): did this device already hold an offline copy when this build first opened it? Told once, on the
 *  first unlock, so a device updated from an old version (that kept no What's new record) lists the last few
 *  versions, and a brand new device lists nothing old (core/whatsnew.ts). */
function markDevice(hadCopy: boolean) {
  try { if (typeof localStorage !== "undefined") noteDevice(hadCopy, localStorage); } catch { /* storage not there */ }
}
async function finishUnlock(login: string, username: string, userId: string, role: "owner" | "client", keys: KeysRow, vk: CryptoKey, red = false, fresh = false): Promise<boolean> {
  // Turn on sync (local first, V1.44): a local vault waiting to move goes into this account BEFORE the account opens,
  // so nothing else writes into it meanwhile. The gate (src/localfirst.ts) answers the verified rows, or null when there
  // is nothing to move; it throws when the person went back to their data on this device instead.
  let moved: Row[] | null = null;
  if (moveGate && role === "owner" && !red) moved = await moveGate({ target: serverTarget(vk), userId, fresh });
  VK = vk;
  seen = {}; lastResync = 0; recordsNeedRebuild = false; inboxRetry = false;
  const cached = await kvGet<Meta>(kMeta(login));
  markDevice(!!cached && cached.userId === userId && !!cached.lastSync);
  meta = {
    login, userId, role, red: role === "owner" && red && onRedProject(), primary: role === "owner" && (red || (!!cached && cached.userId === userId && !!cached.primary)), keys,
    wsKeys: cached?.wsKeys ?? [],
    cursor: cached && cached.userId === userId ? cached.cursor : null,
    lastSync: cached?.lastSync ?? null,
  };
  await openFence(login, userId).catch(() => {});   // Master 1.89 keep189: before this account's copy is read or written
  if (cached && cached.userId === userId) {
    rows = new RowMap(Object.entries((await kvGet<Record<string, Row>>(kRows(login))) || {})); rowsSaved = { map: rows, ver: rows.ver };
    outbox = new Map(Object.entries((await kvGet<Record<string, Row>>(kOut(login))) || {}));
    knowOut(login, outbox);   // review fix 2: what this page holds of the stored outbox
    adoptEscrow(login, userId);   // 1.93 Grace (design R3)
    migrateKept(login, userId);   // 1.93 Grace (design K4)
  } else {
    rows = new RowMap(); outbox = new Map(); rowsSaved = null;
    // Review fix 2: a stored outbox of another account under this login (never sent as this one) goes at the first save,
    // as the whole map write always did.
    knowOut(login, (await kvGet<Record<string, Row>>(kOut(login)).catch(() => undefined)) || {});
  }
  if (moved) for (const r of moved) rows.set(r.id, r);   // already read back and checked: nothing is downloaded twice
  if (role === "owner" && keys.wrapped_private_key) {
    try { inboxPriv = await C.importInboxPrivate(await C.decryptBytes(vk, keys.wrapped_private_key, C.aad.priv)); } catch { inboxPriv = null; }
  }
  await loadWsKeys(meta.wsKeys);
  // Master 1.89 keep189: what this account left waiting at a Sign out and forget comes back into its outbox and goes up with
  // this sync, merged with what other devices changed meanwhile. Another account never reads it (its own key and id).
  // Fable A: the freeze first; until it is on disk this account stays local only (the existing line) and it is tried again.
  await freezeFirst(meta.login, meta.userId).catch((e) => saveFailed(e, null));
  if (frozenOk()) await adoptKept(meta, false).catch((e) => console.warn(`vault: kept changes not taken back now (${String((e as Error)?.message || e).slice(0, 80)})`));
  await kvSet(kLastUser, username);
  await rebuildDocs();
  lastActivity = Date.now();
  emit({ status: "unlocked", role, red: !!meta.red, primary: !!meta.primary, userId, username, lastSync: meta.lastSync, syncError: saveFail ? SAVE_FAILED(saveFail.e) : null, confirmed: null });   // 1.93 Grace: a refused freeze or save stays said
  retryHeldDrafts();   // closeout 2: drafts this account handed over and still held are tried again (core/savenow.ts)
  if (localMode()) { void saveSession(); startReauthWake(); return !!moved; }   // 1.93 Grace: local only, no loops, no sync, no role read
  startLoops();
  void saveSession();
  void sync();
  void confirmRole();
  return !!moved;
}

// ---------- Turn on sync: the move's way into this account (core/move.ts MoveTarget) ----------
export type MoveGate = (a: { target: MoveTarget; userId: string; fresh: boolean }) => Promise<Row[] | null>;
let moveGate: MoveGate | null = null;
/** src/localfirst.ts: set while a local vault on this device waits to move into the account that opens next. */
export function setMoveGate(g: MoveGate | null) { moveGate = g; }
function serverTarget(vk: CryptoKey): MoveTarget {
  return {
    stamps: async () => (await listStamps(null)).map((s) => ({ id: s.id, deleted: s.deleted })),
    fetch: async (ids) => {
      if (!ids.length) return [];
      const { data, error } = await sb.from("records").select("id, workspace_id, author_id, ct, deleted, updated_at").in("id", ids);
      if (error) throw error;
      return (data || []) as Row[];
    },
    upsert: async (list) => {
      const { data, error } = await sb.from("records").upsert(list, { onConflict: "id" }).select("id, workspace_id, author_id, deleted, updated_at");
      if (error) throw error;
      const ct = new Map(list.map((r) => [r.id, r.ct]));
      return ((data || []) as Omit<Row, "ct">[]).map((r) => ({ ...r, ct: ct.get(r.id)! })) as Row[];
    },
    encrypt: (id, p) => C.encryptJson(vk, p, C.aad.record(id, null)),
    decrypt: (r) => C.decryptJson(vk, r.ct, C.aad.record(r.id, r.workspace_id)),
    isNetworkError,
  };
}

// ---------- local first: the local vault (core/localstore.ts opens it; this runs it) ----------
/** Opens the local vault with its key (from core/localstore.ts openLocalVault). Same records, same put and remove,
 *  same docs; saving commits on this device instead of sending to a server. No network at all. */
export async function unlockLocal(head: LocalHead, vk: CryptoKey) {
  if (meta) lock();
  emit({ status: "busy" });
  try {
    VK = vk;
    seen = {}; lastResync = 0; recordsNeedRebuild = false; inboxRetry = false;
    const login = localLogin(head), userId = localUserId(head);
    markDevice(Date.parse(head.createdAt) < Date.now() - 10 * 60_000);   // a local vault made just now is a brand new device
    const keys: KeysRow = { user_id: userId, kdf: { local: 1 }, wrapped_vk: "", wrapped_vk_recovery: null, recovery_check: null, public_key: null, wrapped_private_key: null };
    meta = { login, userId, role: "owner", red: false, keys, wsKeys: [], cursor: null, lastSync: null, local: { since: head.createdAt } };
    rows = new RowMap(Object.entries((await localKv.get<Record<string, Row>>(rowsKey(head))) || {}));
    outbox = new Map(Object.entries((await localKv.get<Record<string, Row>>(outKey(head))) || {}));
    if (outbox.size) await flush();   // changes saved but not committed when the app last closed
    meta.lastSync = new Date().toISOString();
    await rebuildDocs();
    lastActivity = Date.now();
    emit({ status: "unlocked", role: "owner", red: false, userId, username: head.name || null, lastSync: meta.lastSync, syncError: null, confirmed: null, local: { since: head.createdAt } });
    startLoops();
  } catch (e) {
    lock();
    throw e;
  }
}
export const isLocal = () => !!meta?.local;

// The role as the server sees it, once per unlock while online (cached copies and saved sessions can be old).
// Until it is confirmed, nothing writes the owner's name into a client's workspace (actions.ts).
let roleConfirmedFor: string | null = null;
export function roleConfirmed() { return !!meta && roleConfirmedFor === meta.userId; }
async function confirmRole() {
  if (!meta || !navigator.onLine) return;
  const m = meta;
  try {
    const own = (await sb.auth.getSession())?.data.session;
    if (!own || own.user.id !== m.userId || meta !== m) { if (meta === m) emit({ confirmed: null }); return; }   // cal401: opened offline; ensureSession asks again once signed in (1.91 round 2: not confirmed)
    const r = await fetchRole();
    const primary = r.role === "owner" && r.red;   // the database says primary owner of THIS project (any project)
    r.red = r.red && onRedProject();   // the first owner of any other project is "red" there; never the developer here
    if (meta !== m) return;
    const firstConfirmation = roleConfirmedFor !== m.userId && primary === !!m.primary;
    roleConfirmedFor = m.userId;
    if (primary !== !!m.primary) { m.primary = primary; await persist(); emit({ primary }); }
    if (r.role !== m.role) { lock(); return; }   // an owner became a client or the reverse: sign in again
    if (r.red !== !!m.red) {
      m.red = r.red;
      await persist();
      emit({ red: r.red });
      startRealtime();
    }
    // A cached primary flag alone is insufficient. Wake the sampler on confirmation even if that flag was unchanged.
    if (firstConfirmation && meta === m && primary) emit({ primary });
    if (m.role === "client") await loadTrustedAuthors();
  } catch { if (meta === m) emit({ confirmed: null }); /* offline or old database: try again next unlock (1.91 round 2: not confirmed) */ }
}

// Clients only: who may write a workspace's project documents (its owner, the developer's assistant in the developer's
// workspaces). From workspace_trusted_authors() (migration 025); before 025 it does not exist and nothing changes.
let trustedAuthors: Map<string, Set<string>> | null = null;
async function loadTrustedAuthors() {
  const { data, error } = await sb.rpc("workspace_trusted_authors");
  if (error || !Array.isArray(data)) return;
  const m = new Map<string, Set<string>>();
  for (const r of data as { workspace_id: string; user_id: string }[]) {
    if (!m.has(r.workspace_id)) m.set(r.workspace_id, new Set());
    m.get(r.workspace_id)!.add(r.user_id);
  }
  trustedAuthors = m;
  await rebuildDocs();
}

// ---------- stay unlocked across a page refresh (until auto-lock) ----------
// The unlocked keys are CryptoKey objects that cannot be exported; IndexedDB can hold them
// as they are, so a refresh on this device reopens the vault without the passphrase until
// the auto-lock window passes. Lock (or auto-lock) deletes them immediately.
const kSession = "session";
const SESSION_MAX_MIN = 12 * 60;
interface SavedSession {
  login: string; username: string; userId: string; role: "owner" | "client"; red?: boolean;
  vk: CryptoKey; wks: [string, CryptoKey][]; inboxPriv: CryptoKey | null; expires: number;
}
function sessionWindowMs() {
  const m = autoLockMinutes();
  return (m > 0 ? Math.min(m, SESSION_MAX_MIN) : SESSION_MAX_MIN) * 60_000;
}
let sessionSavedFor = 0;
async function saveSession() {
  if (NATIVE) return; // Master keeps its keys in the macOS Keychain instead (src/master.ts), Master GOS in the Keystore (src/gos)
  if (!meta || !VK || !snap.username || meta.local) return;   // the local vault opens with its device key anyway
  sessionSavedFor = lastActivity;
  const s: SavedSession = {
    login: meta.login, username: snap.username, userId: meta.userId, role: meta.role, red: !!meta.red,
    vk: VK, wks: [...WKS.entries()], inboxPriv, expires: lastActivity + sessionWindowMs(),
  };
  try { await kvSet(kSession, s); } catch { /* storage blocked: refresh will ask for the passphrase */ }
}

/** Reopen the vault after a refresh if this device still holds an unexpired session. */
export async function restoreSession(): Promise<boolean> {
  if (NATIVE) {
    // Master: clear anything an earlier Master build kept in web storage; the Keychain replaces it.
    await kvDel(kSession).catch(() => {});
    // (Master GOS keeps its Supabase login there: its background checks share it, see unlockOnDevice.)
    if (import.meta.env.MODE === "ps") try { localStorage.removeItem("cincee-vault-auth"); } catch { /* ignore */ }
    return false;
  }
  let s: SavedSession | undefined;
  try { s = await kvGet<SavedSession>(kSession); } catch { return restorePhone(); }
  if (!s || !s.vk) return restorePhone();
  if (Date.now() > s.expires) { await kvDel(kSession).catch(() => {}); return restorePhone(); }
  const cached = await kvGet<Meta>(kMeta(s.login));
  if (!cached || cached.userId !== s.userId) { await kvDel(kSession).catch(() => {}); return restorePhone(); }
  markDevice(!!cached.lastSync);
  emit({ status: "busy" });
  try {
    VK = s.vk;
    inboxPriv = s.inboxPriv ?? null;
    WKS.clear();
    for (const [ws, k] of s.wks) WKS.set(ws, k);
    meta = { ...cached, role: s.role, red: s.role === "owner" && (s.red ?? true) && onRedProject() };   // saved before multi-owner: the only owner was the developer
    await openFence(s.login, s.userId).catch(() => {});   // Master 1.89 keep189
    rows = new RowMap(Object.entries((await kvGet<Record<string, Row>>(kRows(s.login))) || {})); rowsSaved = { map: rows, ver: rows.ver };
    outbox = new Map(Object.entries((await kvGet<Record<string, Row>>(kOut(s.login))) || {}));
    knowOut(s.login, outbox);   // review fix 2: as finishUnlock
    adoptEscrow(s.login, s.userId);   // 1.93 Grace (design R3)
    migrateKept(s.login, s.userId);   // 1.93 Grace (design K4)
    await loadWsKeys(meta.wsKeys);
    await freezeFirst(meta.login, meta.userId).catch((e) => saveFailed(e, null));   // Fable A
    if (frozenOk()) await adoptKept(meta, false).catch(() => {});   // Master 1.89 keep189: as finishUnlock
    await rebuildDocs();
    lastActivity = Date.now();
    emit({ status: "unlocked", role: s.role, red: !!meta.red, primary: !!meta.primary, userId: s.userId, username: s.username, lastSync: meta.lastSync, syncError: saveFail ? SAVE_FAILED(saveFail.e) : null, confirmed: null });
    startLoops();
    void saveSession();
    void sync();
    if (s.role === "owner" && !capacityQuiet()) void confirmRole();
    if (MOBILE_PAGE) void readPhoneKeys(PROJECT.url).then((k) => { if (k && k.u === s!.username && meta) { phoneDevice = k.d; phoneCreds = { u: k.u, a: k.a, k: k.k }; void phoneCheck(true); } });
    return true;
  } catch {
    lock();
    return false;
  }
}

// Master Mac app only: after a sign-in with the passphrase, hand the DERIVED keys (never the
// passphrase) to the app, which keeps them in the macOS Keychain to sign in again next launch.
let masterRememberHook: ((username: string, authPassword: string, kekRaw: string) => void) | null = null;
export function setMasterRememberHook(fn: typeof masterRememberHook) { if (NATIVE) masterRememberHook = fn; }

/** Master Mac app only: sign in with the derived keys from the Keychain. */
export async function unlockRemembered(username: string, authPassword: string, kekRaw: string) {
  if (!NATIVE) throw new Error("Master only.");
  const kek = await C.importAesRaw(C.unb64url(kekRaw));
  await unlock(username, "", { authPassword, kek });
  holdLinkCreds(username, authPassword, kekRaw);
}

/** Master GOS only: open with the derived keys from the phone's Keystore and the Supabase login this
 *  phone already holds, so reopening (and each background check) is not a new sign in. Falls back
 *  to a normal sign in when that login is gone or belongs to someone else. */
/** The SDK's stored login for this project has already run out (or is about to): read only, nothing refreshed. */
function storedSessionExpired(): boolean {
  try {
    const raw = localStorage.getItem(authStorageKey(PROJECT));
    if (!raw) return true;
    const exp = Number((JSON.parse(raw) as { expires_at?: unknown }).expires_at);
    return !Number.isFinite(exp) || exp * 1000 <= Date.now() + 90_000;
  } catch { return true; }
}
export async function unlockOnDevice(username: string, authPassword: string, kekRaw: string) {
  if (import.meta.env.MODE !== "gos") throw new Error("Master GOS only.");
  const kek = await C.importAesRaw(C.unb64url(kekRaw));
  if (obscured) return unlock(username, "", { authPassword, kek });   // 1.93 Grace (R8)
  const login = await acctLogin(username);
  const cached = await kvGet<Meta>(kMeta(login));
  // Web review r1 finding 8: a stored login that has already run out is not refreshed here (under the project's quota refusal
  // the refresh would be retried for up to 30 s before giving up); the password sign in decides, and a quota refusal of it
  // opens this device's copy local only. The stored login itself is kept (the refresh's quota answer never removes it).
  const session = navigator.onLine && !storedSessionExpired() ? (await sb.auth.getSession().catch(() => null))?.data.session ?? null : null;
  if (!cached || !session || session.user.id !== cached.userId) return unlock(username, "", { authPassword, kek });
  emit({ status: "busy" });
  let vk: CryptoKey;
  try { vk = await C.unwrapKey(kek, cached.keys.wrapped_vk, C.aad.vk); }
  catch { return unlock(username, "", { authPassword, kek }); }   // passphrase changed elsewhere: sign in properly
  authCreds = { login, auth: authPassword, userId: cached.userId }; authRefused = false; signInTriedAt = 0;
  try { await finishUnlock(login, username.trim(), cached.userId, cached.role, cached.keys, vk, cached.red ?? cached.role === "owner"); }
  catch (e) { authCreds = null; emit({ status: "locked" }); throw e; }
}

export async function unlock(username: string, passphrase: string, derived?: { authPassword: string; kek: CryptoKey }, opts: { remember?: boolean } = {}) {
  if (!username.trim() || (!passphrase && !derived)) throw new Error("Enter your username and passphrase.");
  if (obscured) {
    // 1.93 Grace (R8): the vault an auto lock covered over an unsealed draft opens for its own account only.
    const login = await acctLogin(username);
    const d = derived ?? await acctDerive(passphrase, username, undefined, NATIVE || MOBILE_PAGE);
    if (await resumeObscured(login, d.kek)) return;
  }
  if (meta) lock();   // never carry one account's keys or caches into the next
  emit({ status: "busy" });
  try {
    const login = await acctLogin(username);
    const ps = NATIVE;
    // Master 1.71: the phone web app derives the key exportable too (the same bytes), so Stay signed in can keep it.
    const d = derived ?? await acctDerive(passphrase, username, undefined, ps || MOBILE_PAGE);
    let userId: string | null = null;
    let keys: KeysRow | null = null;
    let role: "owner" | "client" | null = null;
    let red = false;
    let offline = !navigator.onLine, quota = false;
    let attempt: ReturnType<typeof parseQuota> = null;   // capacity warnings: this sign in's own 402 answer
    if (!offline) {
      // 1.93 Grace (design R7, Fable review 1): only the password sign in may be classified as the project's quota refusal;
      // a key or role refusal never is.
      const blocked = quotaBlock.state;
      try { userId = await signIn(login, d.authPassword); quotaBlock.prove(blocked); }
      catch (e) {
        if (quotaSignIn(e)) { quota = true; offline = true; attempt = parseQuota(402, e); }
        // Capacity warnings: a 402 without the provider's quota token is a restriction with no reason given. The same
        // refusal as before (nothing opens), named honestly, with no usage or upgrade claim.
        else if (restricted402(e)) throw new Error(signInRefusal(RESTRICTED, false));
        else if (!lostNetwork(e)) throw e;
        else offline = true;
      }
      if (!offline) {
        try {
          keys = await fetchKeys(userId!);
          ({ role, red } = await fetchRole());
        } catch (e) {
          if (!lostNetwork(e)) throw e;
          offline = true;
        }
      }
    }
    const cached = await kvGet<Meta>(kMeta(login));
    if (offline) {
      // Capacity warnings: the provider's block, named, instead of the offline words (only for its exceed_*_quota answer).
      const refusal = quota && attempt ? signInRefusal(attempt, true) : "";
      if (!cached) throw new Error(refusal || "You are offline and this device has no saved copy yet. Connect once to sign in.");
      // A sign in that did answer, for another account than the one cached under this login, never opens that cached copy.
      if (userId && cached.userId !== userId) throw new Error("Wrong username or passphrase.");
      userId = cached.userId; keys = cached.keys; role = cached.role; red = cached.red ?? cached.role === "owner";
    }
    if (!keys) throw new Error("This account has no vault keys yet. Finish setup from your invite link.");
    let vk: CryptoKey;
    // 1.93 Grace (Fable review 1): under a quota refusal the server could not be asked, so a key that does not open this
    // cached copy keeps the remembered sign in (the existing words, marked so Master does not forget the Keychain item).
    const wrong = () => quota ? Object.assign(new Error("Wrong username or passphrase."), { keepRemembered: true }) : new Error("Wrong username or passphrase.");
    try { vk = await C.unwrapKey(d.kek, keys.wrapped_vk, C.aad.vk); }
    catch {
      // An interrupted passphrase change leaves the previous wrap: the old passphrase still works.
      if (!keys.wrapped_vk_prev) throw wrong();
      try { vk = await C.unwrapKey(d.kek, keys.wrapped_vk_prev, C.aad.vk); } catch { throw wrong(); }
      if (!offline) {
        await sb.from("user_keys").update({ wrapped_vk: keys.wrapped_vk_prev, wrapped_vk_prev: null }).eq("user_id", userId!);
        keys = { ...keys, wrapped_vk: keys.wrapped_vk_prev, wrapped_vk_prev: null };
      }
    }
    if (keys.wrapped_vk_prev && !offline) {
      await sb.from("user_keys").update({ wrapped_vk_prev: null }).eq("user_id", userId!);
      keys = { ...keys, wrapped_vk_prev: null };
    }
    authCreds = { login, auth: d.authPassword, userId: userId! }; authRefused = false; signInTriedAt = 0;   // cal401: see ensureSession
    // 1.93 Grace (design section 4, R6, R8): opened from this device's copy under the project's quota refusal: local only
    // until a sign in with these same keys returns this same account (the first attempt counts against the shared deadline).
    if (quota) { quotaLocal = { login, userId: userId! }; signInTriedAt = Date.now(); reauthDeadline(Date.now() + RESIGN_GAP_MS); }
    else quotaLocal = null;
    await finishUnlock(login, username.trim(), userId!, role!, keys, vk, red);
    let kekRaw = "";
    if ((ps || MOBILE_PAGE) && d.kek.extractable) { try { kekRaw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", d.kek))); } catch { /* not exportable */ } }
    if (kekRaw) holdLinkCreds(username.trim(), d.authPassword, kekRaw);
    if (kekRaw && MOBILE_PAGE) { phoneCreds = { u: username.trim(), a: d.authPassword, k: kekRaw }; if (!offline) void keepPhoneSignIn(); }
    if (ps && (opts.remember ?? !derived) && masterRememberHook && kekRaw) {
      try { masterRememberHook(username.trim(), d.authPassword, kekRaw); }
      catch { /* not remembered: Master asks for the password next launch */ }
    }
    // An account made with a username, signed in with its passphrase on a project of the person's own: keep the sealed
    // account hint up to date, so any new device opens it with the passphrase alone (V1.55, writeAccountHint).
    if (passphrase && !offline) void writeAccountHint(passphrase, username.trim());
  } catch (e) {
    if (!meta) authCreds = null;
    emit({ status: "locked" });
    throw e;
  }
}

// ---------- V1.55: passphrase only sign in for every account, and phones signed in from the Mac ----------
// The Mac's own sign in, held in memory while unlocked, for "Link your iPhone" (src/core/phonepair.ts). These are the
// same derived keys Remember me keeps in the Keychain (never the passphrase). Master on the Mac only; cleared by lock().
let linkCreds: { username: string; auth: string; kek: string } | null = null;
function holdLinkCreds(username: string, auth: string, kek: string) {
  if (import.meta.env.MODE === "ps") linkCreds = { username, auth, kek };
}
/** Whether this Mac can sign a phone in right now (unlocked, with its keys in memory). */
export function canLinkPhone(): boolean { return !!linkCreds && !!meta && !meta.local; }

/** Where passphrase only sign in applies: a project of the person's own, never the developer's (many accounts there). */
function hintProject(): string | null {
  return PROJECT_HANDLE && PROJECT.custom && !onRedProject() ? projectAccountId(PROJECT) : null;
}
/** After a passphrase sign in of an account made with a username: seal its username for new devices (ps_hint_set).
 *  Best effort and quiet: without migration 029 or offline, nothing changes and the username field stays the way. */
async function writeAccountHint(passphrase: string, username: string) {
  const id = hintProject();
  if (!id || !username || username === PROJECT_HANDLE || !meta || meta.local) return;
  try {
    const d = await C.deriveForProjectWithHint(passphrase, id);
    const h = await C.sealHint(d, username);
    await sb.rpc("ps_hint_set", { p_check: h.check, p_sealed: h.sealed });
  } catch { /* old project or offline: next sign in tries again */ }
}

/** Sign in with the passphrase alone on a project of the person's own (views/Lock.tsx). First as the passphrase only
 *  account (V1.49), with the exact keys it always had; if this project's account was made with a username instead,
 *  its sealed hint gives the username and it signs in with the same keys and login id it always had. */
export async function unlockPassphraseOnly(passphrase: string) {
  const id = hintProject();
  if (!id || !PROJECT_HANDLE) throw new Error("Enter your username and passphrase.");
  if (!passphrase) throw new Error("Enter your passphrase.");
  emit({ status: "busy" });
  let d: C.ProjectDerived;
  try { d = await C.deriveForProjectWithHint(passphrase, id, undefined, NATIVE || MOBILE_PAGE); }
  catch (e) { emit({ status: "locked" }); throw e; }
  try {
    await unlock(PROJECT_HANDLE, passphrase, { authPassword: d.authPassword, kek: d.kek }, { remember: true });
    return;
  } catch (e) {
    if (!/wrong username or passphrase/i.test((e as Error).message || "") || !navigator.onLine) throw e;
    let name: string | null = null;
    try {
      const { data } = await sb.rpc("ps_hint_get", { p_token: d.hintToken });
      if (typeof data === "string") name = await C.openHint(d, data);
    } catch { /* no hint table yet, or too many tries: the username field is the way */ }
    if (!name || name === PROJECT_HANDLE) throw e;
    await unlock(name, passphrase);
  }
}

// The Mac, after Allow: the sign in for the phone that claimed this offer, sealed so only it can open it, plus a row in
// this account's phone list (Remove device). Never the passphrase; never logged.
export async function sealLinkFor(m: MacSide, phonePub: string): Promise<{ sealed: string; device: string }> {
  if (!linkCreds || !meta || meta.local) throw new Error("Lock Master and sign in again on this Mac, then show a new code.");
  const { data, error } = await sb.from("ps_devices").insert({ kind: "phone" }).select("id").single();
  if (error || !data) throw new Error("Master could not add the phone to your account. Update Master on this Mac, then try again.");
  const device = String((data as { id: string }).id);
  try {
    return { sealed: await sealForPhone(m, phonePub, { v: 1, u: linkCreds.username, a: linkCreds.auth, k: linkCreds.kek, d: device }), device };
  } catch (e) {
    await sb.from("ps_devices").delete().eq("id", device);
    throw e;
  }
}
export interface LinkedPhone { id: string; kind: string; created_at: string }
export async function listPhones(): Promise<LinkedPhone[]> {
  if (!meta || meta.local) return [];
  const { data, error } = await sb.from("ps_devices").select("id, kind, created_at").order("created_at", { ascending: true });
  if (error) return [];
  return (data || []) as LinkedPhone[];
}
/** Remove device: the phone forgets its keys the next time it opens (phoneStillLinked). */
export async function removePhone(id: string): Promise<boolean> {
  const { error } = await sb.from("ps_devices").delete().eq("id", id);
  return !error;
}

// The phone (mobile web app): open with the keys the Mac sent (src/core/phonekeys.ts), the way Remember me opens a Mac.
const MOBILE_PAGE = (globalThis as { __psMobile?: unknown }).__psMobile === true && !NATIVE;
let phoneDevice: string | null = null;
async function restorePhone(): Promise<boolean> {
  if (!MOBILE_PAGE) return false;
  const k = await readPhoneKeys(PROJECT.url);
  if (!k) return false;
  try {
    await unlock(k.u, "", { authPassword: k.a, kek: await C.importAesRaw(C.unb64url(k.k)) });
  } catch (e) {
    // Passphrase changed on another device: these keys are done. Offline or a hiccup: keep them for next time.
    if (/wrong username or passphrase|no vault keys/i.test((e as Error).message || "") && !(e as { keepRemembered?: unknown }).keepRemembered) await forgetPhoneKeys(PROJECT.url);   // 1.93 Grace: kept under a quota refusal
    return false;
  }
  phoneDevice = k.d;
  phoneCreds = { u: k.u, a: k.a, k: k.k };
  void phoneCheck(true);
  return true;
}
/** Removed on the Mac: forget the keys here and lock. Only a clear "not in the list" counts (offline keeps it). */
async function phoneStillLinked() {
  const d = phoneDevice;
  if (!d || !navigator.onLine) return;
  const { data, error } = await sb.from("ps_devices").select("id").eq("id", d);
  if (error || !Array.isArray(data) || data.length || phoneDevice !== d) return;
  phoneDevice = null;
  if (import.meta.env.MODE === "gos") { try { localStorage.removeItem(GOS_DEVICE); } catch { /* ignore */ } onPhoneRemoved?.(); }
  else await forgetPhoneKeys(PROJECT.url);
  lock();
}
/** The phone's own Lock: forget the Mac's keys here and take this phone off the list; the passphrase opens it again. */
export async function lockPhone() {
  const d = phoneDevice;
  phoneDevice = null;
  await forgetPhoneKeys(PROJECT.url);
  if (d && meta && navigator.onLine) await sb.from("ps_devices").delete().eq("id", d).then(() => {}, () => {});
  lock();
}
/** The phone, after the Mac's Allow (src/mobile/Pair.tsx): sign in with what the Mac sealed for it. The iPhone web app
 *  keeps it under a non extractable WebCrypto key (core/phonekeys.ts); Master GOS hands it to its Keystore the same way a
 *  passphrase sign in does (remember:save, behind the fingerprint). */
export async function unlockFromMac(p: LinkPayload) {
  if (import.meta.env.MODE === "gos") {
    await unlock(p.u, "", { authPassword: p.a, kek: await C.importAesRaw(C.unb64url(p.k), true) }, { remember: true });
    try { localStorage.setItem(GOS_DEVICE, JSON.stringify({ u: p.u, d: p.d })); } catch { /* the Remove check is skipped */ }
    phoneDevice = p.d;
    return;
  }
  if (!MOBILE_PAGE) throw new Error("Only a phone signs in this way.");
  await unlock(p.u, "", { authPassword: p.a, kek: await C.importAesRaw(C.unb64url(p.k)) });
  await savePhoneKeys(PROJECT.url, { u: p.u, a: p.a, k: p.k, d: p.d });
  phoneDevice = p.d;
  phoneCreds = { u: p.u, a: p.a, k: p.k };
}
const GOS_DEVICE = "ps.gos.device";
let onPhoneRemoved: (() => void) | null = null;
/** Master GOS: what to do when the Mac removed this phone (forget the Keystore keys). */
export function setOnPhoneRemoved(f: (() => void) | null) { onPhoneRemoved = f; }
/** Master GOS: after a fingerprint sign in, check this phone was not removed on the Mac. */
export function gosPhoneCheck(username: string) {
  if (import.meta.env.MODE !== "gos") return;
  try {
    const o = JSON.parse(localStorage.getItem(GOS_DEVICE) || "null") as { u?: string; d?: string } | null;
    if (o?.u === username && typeof o.d === "string") { phoneDevice = o.d; void phoneStillLinked(); }
  } catch { /* nothing kept */ }
}
/** Whether this phone stays signed in (no auto lock, like Stay signed in on Master GOS): by the Mac's scan, or since 1.71 by
 *  its own passphrase sign in with Stay signed in on. */
export const phoneKept = () => !!phoneDevice;

// ---------- Master 1.71: the phone web app stays signed in after a passphrase sign in (core/phonestay.ts) ----------
// What a sign in on the phone web app derived (the login password and the key that opens the vault key, never the
// passphrase), held in memory while unlocked, like linkCreds on the Mac. Cleared by lock().
let phoneCreds: { u: string; a: string; k: string } | null = null;
let keeping: Promise<boolean> | null = null;
/** Keep this sign in on the phone: its row on the account's phone list first (the Mac's Remove), then the keys under the
 *  phone's non extractable device key (core/phonekeys.ts). No row (offline, a project without migration 029): nothing
 *  is kept, as before 1.71, and the next check or sign in tries again. */
function keepPhoneSignIn(): Promise<boolean> {
  return keeping ??= keepNow().finally(() => { keeping = null; });
}
async function keepNow(): Promise<boolean> {
  const c = phoneCreds;
  if (!c || !meta || !shouldKeep({ mobilePage: MOBILE_PAGE, stay: stayOn(), online: navigator.onLine, local: !!meta.local, kept: !!phoneDevice, haveKeys: true })) return false;
  // The same phone signing in again (a Lock that kept its keys, an error): its own row on the list, not a second one.
  const old = await readPhoneKeys(PROJECT.url);
  let d: string | null = null;
  if (old && old.u === c.u) {
    const r = await sb.from("ps_devices").select("id").eq("id", old.d).then((x) => x, () => null);
    if (r && !r.error && Array.isArray(r.data) && r.data.length) d = old.d;
  }
  const reused = !!d;
  if (!d) {
    const r = await sb.from("ps_devices").insert({ kind: "phone" }).select("id").single().then((x) => x, () => null);
    if (!r || r.error || !r.data) return false;
    d = String((r.data as { id: string }).id);
  }
  const drop = (row: boolean) => row ? sb.from("ps_devices").delete().eq("id", d!).then(() => {}, () => {}) : Promise.resolve();
  if (phoneCreds !== c || !stayOn()) { await drop(!reused); return false; }   // locked, signed in again, or switched off meanwhile
  try { await savePhoneKeys(PROJECT.url, { u: c.u, a: c.a, k: c.k, d }); }
  catch { await drop(!reused); return false; }   // storage off: nothing kept
  if (phoneCreds !== c || !stayOn()) { await forgetPhoneKeys(PROJECT.url); await drop(true); return false; }
  phoneDevice = d;
  void askPersist();
  return true;
}
// iOS 17 and later: ask once that this app's storage is not cleared under storage pressure (WebKit grants it on its own
// rules, for example to a Home Screen web app; there is no prompt). Best effort: if it is cleared, the passphrase opens it.
let persistAsked = false;
async function askPersist() {
  if (persistAsked) return;
  persistAsked = true;
  try { const st = navigator.storage; if (st?.persist && !(await st.persisted?.())) await st.persist(); } catch { /* best effort */ }
}
/** When Master app opens (force) and each time it comes back to the front, at most every 5 minutes, online only: removed on
 *  the Mac, or a new passphrase (the kept key no longer opens the account's vault key)? Then forget the keys and lock.
 *  A failed request never counts as an answer. A phone that signed in offline is kept here once it is online. */
let phoneCheckedAt = 0;
async function phoneCheck(force = false) {
  if (!MOBILE_PAGE || snap.status !== "unlocked" || !meta || meta.local || !navigator.onLine) return;
  const now = Date.now();
  if (!checkDue(phoneCheckedAt, now, force)) return;
  phoneCheckedAt = now;
  if (!phoneDevice) { if (stayOn() && phoneCreds) void keepPhoneSignIn(); return; }
  const session = (await sb.auth.getSession().catch(() => null))?.data.session;
  if (!session) return;   // no login to ask with: the next open signs in properly
  const d = phoneDevice, c = phoneCreds, userId = meta.userId;
  const listed = await sb.from("ps_devices").select("id").eq("id", d).then(
    ({ data, error }) => (error || !Array.isArray(data) ? null : data.length > 0), () => null);
  let opens: boolean | null = null;
  if (c && listed !== false) {
    const r = await sb.from("user_keys").select("wrapped_vk, wrapped_vk_prev").eq("user_id", userId).maybeSingle().then((x) => x, () => null);
    const row = r && !r.error ? r.data as { wrapped_vk?: string; wrapped_vk_prev?: string | null } | null : null;
    if (row?.wrapped_vk) {
      opens = false;
      try {
        const kek = await C.importAesRaw(C.unb64url(c.k));
        for (const w of [row.wrapped_vk, row.wrapped_vk_prev]) {
          if (!w) continue;
          try { await C.unwrapKey(kek, w, C.aad.vk); opens = true; break; } catch { /* not this one */ }
        }
      } catch { opens = null; }
    }
  }
  if (phoneDevice !== d) return;   // locked or signed out meanwhile
  const v = phoneVerdict({ listed, opens });
  if (v !== "removed" && v !== "new-passphrase") return;
  phoneDevice = null;
  await forgetPhoneKeys(PROJECT.url);
  if (v === "new-passphrase") await sb.from("ps_devices").delete().eq("id", d).then(() => {}, () => {});
  lock();
}
/** Stay signed in, this phone's switch (gos/PhoneRows.tsx "mweb-stay"). Off: forget the kept sign in and take this phone
 *  off the Mac's list; it stays unlocked now and the auto lock applies again. On: keep this sign in now if it can (a
 *  passphrase sign in in this open), else at the next sign in. */
export async function setPhoneStay(on: boolean): Promise<void> {
  if (!MOBILE_PAGE) return;
  setStay(on);
  if (on) { await keepPhoneSignIn(); return; }
  const d = phoneDevice;
  phoneDevice = null;
  await forgetPhoneKeys(PROJECT.url);
  if (d && meta && navigator.onLine) await sb.from("ps_devices").delete().eq("id", d).then(() => {}, () => {});
  lastActivity = Date.now();
  void saveSession();   // the refresh session again, for the auto lock time
}

/** 1.93 Grace (design R3): before Lock clears memory, every sealed row and capture of this account that is not on disk yet
 *  moves to the escrow (sealed text only: no keys, no plaintext) and is written to the account's kept changes as soon as
 *  storage takes it; allSaved() stays false meanwhile. */
function escrowDirty() {
  const m = meta;
  if (!m || m.local) return;
  const known = outKnown.get(m.login) ?? new Map<string, string>();
  const out: Record<string, Row> = {}, base: Record<string, Row> = {};
  for (const [id, r] of outbox) if (known.get(id) !== rowPrint(r)) { out[id] = r; const b = rows.get(id); if (b) base[id] = b; }
  const k = capKey(m.login, m.userId), caps = [...(capQ.get(k) ?? [])];
  if (!Object.keys(out).length && !caps.length) return;
  const prev = escrowed.get(k);
  escrowed.set(k, { login: m.login, userId: m.userId, rows: { ...prev?.rows, ...out }, base: { ...prev?.base, ...base }, caps: [...(prev?.caps ?? []), ...caps] });
  capQ.delete(k);
  void writeEscrow();
}
/** At unlock: what an earlier Lock of this account could not write comes back into its outbox (it is saved by the next commit). */
function adoptEscrow(login: string, userId: string) {
  const k = capKey(login, userId), x = escrowed.get(k);
  if (!x) return;
  escrowed.delete(k);
  for (const [id, r] of Object.entries(x.rows)) outbox.set(id, r);
  for (const [id, b] of Object.entries(x.base)) if (!rows.has(id)) rows.set(id, b);
  if (x.caps.length) capQ.set(k, [...(capQ.get(k) ?? []), ...x.caps]);
}
export function lock() {
  obscured = null; obscuredDrafts = new Map(); if (obscureWatch) { clearTimeout(obscureWatch); obscureWatch = null; }
  unsealed.clear();
  escrowDirty();
  quotaLocal = null; if (reauthTimer) { clearTimeout(reauthTimer); reauthTimer = null; }
  succ.clear(); frozenFor = null;
  mirrorUnacked.clear();
  void kvDel(kSession).catch(() => {});
  linkCreds = null; phoneDevice = null; phoneCreds = null; authCreds = null; authRefused = false;
  stopLoops();
  VK = null; inboxPriv = null; WKS.clear(); meta = null; trustedAuthors = null; roleConfirmedFor = null;
  rows = new RowMap(); rowsSaved = null; metaSaved = ""; outbox = new Map(); undecryptable = new Set(); held.clear(); staleRuns.clear(); opened.clear(); saved.forget();
  latestPull = null; if (freshTimer) { clearTimeout(freshTimer); freshTimer = null; }   // the next vault starts stale
  mailCache = new Map(); mailSkip = new Set(); mailGone = new Set(); sentCache = new Map();
  pkgQueue = []; importing.clear();
  seen = {}; lastResync = 0; recordsNeedRebuild = false; inboxRetry = false;
  blobCache.clear();
  emit({ status: "locked", docs: new Map(), role: null, red: false, primary: false, userId: null, pendingCount: 0, syncing: false, local: null, confirmed: null });
}

export async function signOutAndForget() {
  if (meta?.local) { lock(); return; }   // the local vault is the only copy: signing out never deletes it
  const account = meta;
  // Master 1.89 keep189 (the developer): a change not on the server yet is never lost. What is waiting goes up first while it can (at
  // most 10 s); what cannot (offline, refused, out of time, a save still on its way, another open page's) is kept on this
  // device for this account only (forgetCopy) and goes up at its next sign in.
  if (account) {
    if (inflight.size) await settled(3000);   // a save still on its way reaches the outbox first (a later one is kept too)
    const end = Date.now() + 10_000;
    while (meta === account && outbox.size && navigator.onLine && Date.now() < end && sendNow(Date.now()).length) {   // egress r2: not the waiting ones
      await flush();
      if (meta !== account || !outbox.size) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    if (meta && meta !== account) throw new Error("Vault changed.");   // another sign in meanwhile: that one stays signed in
  }
  // Master 1.71: on the phone web app, Change project also ends Stay signed in for the project it leaves (keys and list row).
  const phone = MOBILE_PAGE ? phoneDevice ?? (await readPhoneKeys(PROJECT.url))?.d ?? null : null;
  if (meta && meta !== account) throw new Error("Vault changed.");
  if (account) await forgetCopy(account);   // throws: nothing is removed and the person stays signed in
  lock();
  if (MOBILE_PAGE) {
    await forgetPhoneKeys(PROJECT.url);
    if (phone && navigator.onLine) await sb.from("ps_devices").delete().eq("id", phone).then(() => {}, () => {});
  }
  await sb.auth.signOut().catch(() => {});
  if (!account) await kvDel(kLastUser);
}

// ---------- owner setup / recovery / passphrase change ----------
async function seedOwner(red: boolean, name?: string) {
  // V1.49: no name at sign up any more. Empty until they give one (G Squad asks for it in plain words); greetings
  // and email drafts read fine without it.
  await put("settings", { ...DEFAULT_SETTINGS, ownerName: red ? "Owner" : (name || "").trim().slice(0, 40) }, { ws: null });
  const now = new Date().toISOString();
  // The developer's own first tasks; everyone else starts with one neutral example they can delete.
  const seeds = red ? [
    { title: "Gym", type: "daily" },
    { title: "Psychology lesson", type: "daily" },
    { title: "Check client replies and follow ups", type: "daily" },
  ] : [{ title: "Add your first task", type: "once" }];
  let i = 0;
  for (const s of seeds) await put("todo", { ...s, done: false, order: i++, source: "manual", createdAt: now }, { ws: null });
}

/** Start now (local first): the same first settings and task as a new account's own Create account. */
export function seedNewOwner(name?: string) { return seedOwner(false, name); }

export async function ownerSetup(code: string, username: string, passphrase: string, onRecovery?: (key: string) => void, name?: string): Promise<string> {
  if (meta) lock();
  emit({ status: "busy" });
  try {
    const login = await acctLogin(username);
    const d = await acctDerive(passphrase, username);
    await callAuthFn({ action: "owner_setup", code: code.trim(), email: login, password: d.authPassword });
    const userId = await signIn(login, d.authPassword);
    const vk = await C.newAesKey();
    const recovery = C.randomBytes(32);
    const r = await C.deriveFromRecovery(recovery);
    const kp = await C.newInboxKeypair();
    const keys: KeysRow = {
      user_id: userId,
      kdf: C.KDF_PARAMS,
      wrapped_vk: await C.wrapKey(d.kek, vk, C.aad.vk),
      wrapped_vk_recovery: await C.wrapKey(r.kek, vk, C.aad.vkRecovery),
      recovery_check: await C.sha256hex(r.authToken),
      public_key: kp.publicKey,
      wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv),
    };
    const { error } = await sb.from("user_keys").insert(keys);
    if (error) throw error;
    const vkLocked = await C.unwrapKey(d.kek, keys.wrapped_vk, C.aad.vk);
    onRecovery?.(C.formatRecovery(recovery)); // show the key before the app opens
    // owner_setup only ever creates the primary owner (app_owner): the developer on his own project. On a project
    // someone linked themselves (Master "Create account", 5 Nov 2026) it is them, with none of the developer's features.
    const red = onRedProject();
    const moved = await finishUnlock(login, username.trim(), userId, "owner", keys, vkLocked, red, true);
    if (!moved) await seedOwner(red, name);   // a moved local vault brings its own settings and tasks
    return C.formatRecovery(recovery);
  } catch (e) {
    emit({ status: "locked" });
    throw e;
  }
}

// A new owner from one of the developer's "Invite someone" links: their own vault, keys and recovery key, exactly like
// The developer's own setup, but never the primary owner (none of the developer's sealed feeds, which stay sealed to his key).
export async function ownerJoin(inviteId: string, token: string, name: string, username: string, passphrase: string, onRecovery?: (key: string) => void): Promise<string> {
  if (meta) lock();
  emit({ status: "busy" });
  try {
    const login = await acctLogin(username);
    const d = await acctDerive(passphrase, username);
    await callAuthFn({ action: "owner_join", inviteId, token, email: login, password: d.authPassword });
    const userId = await signIn(login, d.authPassword);
    const { role, red } = await fetchRole();
    if (role !== "owner" || red) throw new Error("This invite did not create an owner account. Ask for a new link.");
    const vk = await C.newAesKey();
    const recovery = C.randomBytes(32);
    const r = await C.deriveFromRecovery(recovery);
    const kp = await C.newInboxKeypair();
    const keys: KeysRow = {
      user_id: userId,
      kdf: C.KDF_PARAMS,
      wrapped_vk: await C.wrapKey(d.kek, vk, C.aad.vk),
      wrapped_vk_recovery: await C.wrapKey(r.kek, vk, C.aad.vkRecovery),
      recovery_check: await C.sha256hex(r.authToken),
      public_key: kp.publicKey,
      wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv),
    };
    const { error } = await sb.from("user_keys").insert(keys);
    if (error) throw error;
    const vkLocked = await C.unwrapKey(d.kek, keys.wrapped_vk, C.aad.vk);
    onRecovery?.(C.formatRecovery(recovery));
    await finishUnlock(login, username.trim(), userId, "owner", keys, vkLocked, false);
    await seedOwner(false, name);
    return C.formatRecovery(recovery);
  } catch (e) {
    emit({ status: "locked" });
    throw e;
  }
}

// ---------- The developer only: invite new owners ----------
function redOnly() {
  if (!meta || meta.role !== "owner" || !meta.red) throw new Error("Only the developer's account can invite owners.");
  if (!navigator.onLine) throw new Error("Connect to the internet first.");
}

/** A one-time link that creates one new owner account. The secret never reaches the server. */
export async function createOwnerInvite(): Promise<{ id: string; link: string; expiresAt: string }> {
  redOnly();
  const token = C.b64url(C.randomBytes(32));
  const { data, error } = await sb.rpc("create_owner_invite", { p_token_hash: await C.sha256hex(token) });
  if (error) throw new Error(error.message);
  const id = String(data);
  return { id, link: ownerInviteLink(location.origin, BASE, id, token), expiresAt: new Date(Date.now() + 7 * 864e5).toISOString() };
}

export async function listOwnerInvites(): Promise<OwnerInviteRow[]> {
  redOnly();
  const { data, error } = await sb.rpc("list_owner_invites");
  if (error) throw new Error(error.message);
  return (data || []) as OwnerInviteRow[];
}

export async function revokeOwnerInvite(id: string): Promise<boolean> {
  redOnly();
  const { data, error } = await sb.rpc("revoke_owner_invite", { p_id: id });
  if (error) throw new Error(error.message);
  return !!data;
}

export async function ownerRecover(username: string, recoveryText: string, newPassphrase: string) {
  emit({ status: "busy" });
  try {
    const login = await acctLogin(username);
    const r = await C.deriveFromRecovery(C.parseRecovery(recoveryText));
    const d = await acctDerive(newPassphrase, username);
    await callAuthFn({ action: "owner_recover", email: login, recoveryAuth: r.authToken, password: d.authPassword });
    const userId = await signIn(login, d.authPassword);
    const keys = await fetchKeys(userId);
    if (!keys?.wrapped_vk_recovery) throw new Error("No recovery copy found.");
    const vk = await C.unwrapKey(r.kek, keys.wrapped_vk_recovery, C.aad.vkRecovery, true);
    const wrapped_vk = await C.wrapKey(d.kek, vk, C.aad.vk);
    const { error } = await sb.from("user_keys").update({ wrapped_vk }).eq("user_id", userId);
    if (error) throw error;
    emit({ status: "locked" });
    await unlock(username, newPassphrase);
  } catch (e) {
    emit({ status: "locked" });
    throw e;
  }
}

export async function changePassphrase(oldPass: string, newPass: string) {
  if (meta?.local) throw new Error(NEEDS_SYNC);
  if (!meta || !snap.username) throw new Error("Unlock first.");
  if (!navigator.onLine) throw new Error("Connect to the internet to change your passphrase.");
  const username = snap.username;
  const d1 = await acctDerive(oldPass, username);
  const keys = await fetchKeys(meta.userId);
  if (!keys) throw new Error("Keys not found.");
  let vk: CryptoKey;
  try { vk = await C.unwrapKey(d1.kek, keys.wrapped_vk, C.aad.vk, true); } catch { throw new Error("Current passphrase is wrong."); }
  const d2 = await acctDerive(newPass, username, undefined, MOBILE_PAGE);   // the phone web app keeps it (same bytes)
  const wrapped_vk = await C.wrapKey(d2.kek, vk, C.aad.vk);
  // Keep the old wrap as wrapped_vk_prev until the login password has changed, so a failure
  // between the two steps can never lock you out (unlock falls back to the previous wrap).
  const { error } = await sb.from("user_keys").update({ wrapped_vk, wrapped_vk_prev: keys.wrapped_vk }).eq("user_id", meta.userId);
  if (error) throw error;
  const { error: e2 } = await sb.auth.updateUser({ password: d2.authPassword });
  if (e2) {
    await sb.from("user_keys").update({ wrapped_vk: keys.wrapped_vk, wrapped_vk_prev: null }).eq("user_id", meta.userId);
    throw e2;
  }
  // The old wrap must not outlive the old passphrase.
  await sb.from("user_keys").update({ wrapped_vk_prev: null }).eq("user_id", meta.userId);
  meta.keys = { ...keys, wrapped_vk, wrapped_vk_prev: null };
  await persist();
  // This Mac's pairing keys follow the new passphrase; phones signed in with the old ones need it typed again.
  if (linkCreds && NATIVE) {
    try { const d3 = await acctDerive(newPass, username, undefined, true); holdLinkCreds(username, d3.authPassword, C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", d3.kek)))); }
    catch { linkCreds = null; }
  }
  // Master 1.71: a phone web app that stays signed in keeps the new keys, or its own check would end it. Not kept: the next
  // open asks for the new passphrase.
  if (MOBILE_PAGE && phoneCreds) {
    try {
      const k = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", d2.kek)));
      phoneCreds = { u: phoneCreds.u, a: d2.authPassword, k };
      if (phoneDevice) await savePhoneKeys(PROJECT.url, { u: phoneCreds.u, a: phoneCreds.a, k: phoneCreds.k, d: phoneDevice });
    } catch { /* see above */ }
  }
  void writeAccountHint(newPass, username);
}

// ---------- clients joining ----------
export interface InviteHint { name?: string; email?: string; user?: string; words?: boolean; owner?: string } // owner: inviting owner's first name (never set on the developer's links)
// "#<invite id>.<secret>" plus, optionally, ".<base64url JSON {n, e}>": the client's first name and
// email to greet them and fill in their username. All of it stays in the fragment, which browsers
// never send to any server.
export function parseInviteFragment(hash: string): { inviteId: string; secret: string; hint: InviteHint } | null {
  const m = hash.replace(/^#/, "").match(/^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{1,800}))?$/);
  if (!m) return null;
  let hint: InviteHint = {};
  if (m[3]) {
    try {
      const j = JSON.parse(new TextDecoder().decode(C.unb64url(m[3])));
      hint = { name: typeof j.n === "string" ? j.n.slice(0, 60) : undefined, email: typeof j.e === "string" ? j.e.slice(0, 120) : undefined,
        user: typeof j.u === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(j.u) ? j.u : undefined, words: j.w === 1,
        owner: typeof j.o === "string" && /^\p{L}[\p{L}' -]{0,23}$/u.test(j.o.trim()) ? j.o.trim() : undefined };
    } catch { hint = {}; }
  }
  return { inviteId: m[1], secret: m[2], hint };
}

async function adoptWorkspace(userId: string, d: C.Derived, ws: string, wk: CryptoKey) {
  let keys = await fetchKeys(userId);
  let vk: CryptoKey | null = null;
  if (keys) {
    try { vk = await C.unwrapKey(d.kek, keys.wrapped_vk, C.aad.vk, true); } catch { vk = null; }
    if (!vk && keys.wrapped_vk_prev) { try { vk = await C.unwrapKey(d.kek, keys.wrapped_vk_prev, C.aad.vk, true); } catch { vk = null; } }
    // An owner's vault key is never replaced here (that would destroy their vault): only a client's.
    if (!vk && (keys.wrapped_vk_recovery || keys.public_key)) throw new Error("Wrong username or passphrase.");
  }
  if (!vk) {
    // No usable vault key: either a new account, or the developer re-invited a client who forgot their
    // passphrase. In the second case the old key is unrecoverable by design (zero knowledge),
    // so a fresh one replaces it; the developer re-invites them to any other workspace they had.
    vk = await C.newAesKey();
    const row = { user_id: userId, kdf: C.KDF_PARAMS, wrapped_vk: await C.wrapKey(d.kek, vk, C.aad.vk) };
    const { error } = await sb.from("user_keys").upsert(row);
    if (error) throw error;
  }
  const { error } = await sb.from("workspace_keys").upsert({
    workspace_id: ws, user_id: userId, wrapped_key: await C.wrapKey(vk, wk, C.aad.wk(ws)),
  });
  if (error) throw error;
}

export async function joinWithInvite(inviteId: string, secretB64: string, username: string, passphrase: string) {
  emit({ status: "busy" });
  try {
    const login = await acctLogin(username);
    const m = await C.inviteMaterial(C.unb64url(secretB64));
    const d = await acctDerive(passphrase, username);
    const res = await callAuthFn({ action: "client_join", inviteId, token: m.token, email: login, password: d.authPassword });
    const wk = await C.unwrapKey(m.key, res.wrappedKey, C.aad.invite(res.workspaceId, inviteId), true);
    const userId = await signIn(login, d.authPassword);
    await adoptWorkspace(userId, d, res.workspaceId, wk);
    emit({ status: "locked" });
    await unlock(username, passphrase);
  } catch (e) {
    emit({ status: "locked" });
    throw e;
  }
}

/**
 * A three word login link: sign in if their account exists, otherwise use the link's invite to
 * create it (first visit). Same page, same words, every time.
 */
export async function openWithWords(inviteId: string, linkSecretB64: string, username: string, words: string) {
  const pass = C.normWords(words);
  if (pass.split(" ").length < 3) throw new Error("Type all three words.");
  try { await unlock(username, pass); return; } catch { /* no account yet, or wrong words: try the invite */ }
  const secret = C.b64url(await C.wordsSecret(C.unb64url(linkSecretB64), pass));
  try { await joinWithInvite(inviteId, secret, username, pass); }
  catch (e) {
    const msg = (e as Error).message || "";
    if (/not valid|expired|already been used/i.test(msg)) throw new Error("Those words did not work. Check the three words you were sent, or ask for a fresh link.");
    throw e;
  }
}

// Already has an account: sign in with the existing passphrase, then add this workspace.
export async function joinExisting(inviteId: string, secretB64: string, username: string, passphrase: string) {
  emit({ status: "busy" });
  try {
    const login = await acctLogin(username);
    const m = await C.inviteMaterial(C.unb64url(secretB64));
    const d = await acctDerive(passphrase, username);
    const userId = await signIn(login, d.authPassword);
    if ((await fetchRole()).role === "owner") throw new Error("This is an owner account. Client invites are for client accounts only.");
    const { data, error } = await sb.rpc("redeem_invite", { invite: inviteId, token: m.token });
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Invite is invalid or has expired");
    const { data: inv } = await sb.from("members").select("workspace_id").eq("user_id", userId);
    // The invite tells us the workspace through the wrap AAD; try each membership.
    let done = false;
    for (const row of inv || []) {
      try {
        const wk = await C.unwrapKey(m.key, data as string, C.aad.invite(row.workspace_id, inviteId), true);
        await adoptWorkspace(userId, d, row.workspace_id, wk);
        done = true; break;
      } catch { /* try next */ }
    }
    if (!done) throw new Error("Could not open this invite.");
    emit({ status: "locked" });
    await unlock(username, passphrase);
  } catch (e) {
    emit({ status: "locked" });
    throw e;
  }
}

// ---------- documents ----------
export function docs<T = any>(kind: Kind, ws?: string | null): Doc<T>[] {
  const out: Doc<T>[] = [];
  for (const d of snap.docs.values()) {
    if (d.kind !== kind) continue;
    if (ws !== undefined && d.ws !== ws) continue;
    out.push(d as Doc<T>);
  }
  return out;
}
export function doc<T = any>(id: string): Doc<T> | undefined {
  return snap.docs.get(id) as Doc<T> | undefined;
}

// Master Mac app, the Tab list (overlay) only: it holds no keys, so a write it is allowed to make (Fitness, now a
// screen inside the Tab list) lands on screen at once and goes to the page that holds the vault, which encrypts
// and saves it. That page's next copy replaces this one; a write is kept on top of copies older than it for a
// few seconds, so a set ticked here never flickers back while it travels.
type MirrorWrite = { op: "put"; kind: Kind; id: string; data: unknown } | { op: "remove"; id: string };
let mirrorWriter: ((w: MirrorWrite) => boolean) | null = null;
const mirrorPending = new Map<string, { doc: Doc | null; at: number }>();
const MIRROR_HOLD = 4000;
/** master.ts (overlay only): where writes go; it answers false for a kind the Tab list may not write. */
export function setMirrorWriter(f: ((w: MirrorWrite) => boolean) | null) { mirrorWriter = f; }
const mirrored = () => snap.userId === "ps-overlay" && !!mirrorWriter;
/** 1.93 Grace (design section 4): Tab list writes the main page has not shown back yet (cleared only by that echo, or a
 *  lock): until then this page is not saved (an uncertain write is unknown, never permission). */
const mirrorUnacked = new Map<string, Doc | null>();
function mirrorApply(id: string, doc: Doc | null) {
  editGenN++;
  mirrorUnacked.set(id, doc);
  mirrorPending.set(id, { doc, at: Date.now() });
  const docsMap = new Map(snap.docs);
  if (doc) docsMap.set(id, doc); else docsMap.delete(id);
  emit({ docs: docsMap });
}

// Master 1.74 (core/savenow.ts): every save on its way, so a page about to update, reload or quit can wait until each one has
// reached this device's storage.
const inflight = new Set<Promise<unknown>>();
function track<T>(p: Promise<T>): Promise<T> {
  inflight.add(p);
  void p.then(() => inflight.delete(p), () => inflight.delete(p));
  return p;
}
/** True once no save is on its way (checked twice, a moment apart, so a save that starts right after another is waited for
 *  too); false when maxMs ran out first. */
export async function settled(maxMs = 3000): Promise<boolean> {
  const end = Date.now() + maxMs;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
  for (let quiet = 0; quiet < 2;) {
    const left = end - Date.now();
    if (left <= 0) return false;
    if (inflight.size) { quiet = 0; await Promise.race([Promise.allSettled([...inflight]), wait(left)]); }
    else { quiet++; await wait(Math.min(40, left)); }
  }
  return allSaved();   // 1.93 Grace: a save that ended without reaching the disk is not settled
}

type PutOptions = { id?: string; ws?: string | null; expectedAccount?: string; current?: () => boolean;
  /** Master 1.89 syncmerge (review L4): a Reset's change, which belongs to the day boundary at this moment (this device's clock,
   *  ms), not to when the Reset ran (core/actions.ts resetTodos, core/fieldtimes.ts stampEdit). */
  resetAt?: number;
  /** Master 1.89 taps189: a change made earlier on this device: a phone notification tap saved when the page got it
   *  (src/phonetaps.ts). Its time ON THE VAULT'S CLOCK (serverTime, fix2 Astra M6), never more than a day back, so a tap
   *  made at T counts as an edit made at T (core/fieldtimes.ts). */
  madeAt?: number;
  /** Master 1.91 r1 (review 4): a guarded background write (the suggestions' recorder, core/intelsave.ts): when its `current` check or
   *  account fails, or its vault is forgotten or closed while it is on its way, it is cancelled, never kept for a later sign in,
   *  and the copy it showed is put back while it is still the one shown. A person's own edits never set it. */
  drop?: boolean };
export function put<T>(kind: Kind, data: T, opts: PutOptions = {}): Promise<string> {
  return track(putRecord(kind, data, opts));
}
async function putRecord<T>(kind: Kind, data: T, opts: PutOptions): Promise<string> {
  let owner: Meta | null = null;   // Master 1.89 keep189: the vault this edit is made in (set below)
  const checkAccount = () => {
    if (owner && shut.has(owner) && !opts.drop) return;   // Master 1.89 keep189: that vault was forgotten: the edit is kept (below), never refused
    if (opts.drop && owner && (shut.has(owner) || meta !== owner)) throw new Error("Vault changed.");   // Master 1.91 r1: cancelled, never kept
    if (opts.current?.() === false || (opts.expectedAccount != null && (snap.status !== "unlocked" || snap.userId !== opts.expectedAccount))) throw new Error("Vault changed.");
  };
  checkAccount();
  if (isFrozen()) await freezeGate();   // 1.93 Grace (native review 2): a frozen page holds new writes until the native app decides (unfrozen: still shown at once)
  checkAccount();
  editGenN++;   // 1.93 Grace (design R6)
  if (kind === "todo") data = writeDailyPriority(data);
  if (mirrored()) {
    const id = opts.id ?? uid(), old = snap.docs.get(id);
    if (!mirrorWriter!({ op: "put", kind, id, data })) throw new Error("Not from the Tab list.");
    mirrorApply(id, { id, ws: old?.ws ?? null, kind, data, author: old?.author ?? "ps-overlay", updatedAt: old?.updatedAt ?? null, pending: true });
    return id;
  }
  // DEV ONLY (/dev, fictional data): changes stay on screen, nothing is encrypted or saved.
  if (import.meta.env.DEV && snap.userId === "dev") {
    const id = opts.id ?? uid(), docsMap = new Map(snap.docs), old = snap.docs.get(id);
    docsMap.set(id, { id, ws: old?.ws ?? null, kind, data, author: "dev", updatedAt: new Date().toISOString() });
    emit({ docs: docsMap });
    return id;
  }
  if (!meta || !VK) throw new Error("Vault is locked.");
  const id = opts.id ?? uid();
  // Master 1.89 keep189: the vault this edit is made in.
  owner = meta;
  const baseRow = rows.get(id);
  let late: Row | null = null;
  const existing = snap.docs.get(id);
  const privateProject = (kind === "project" && opts.ws === null && !!(data as { clientWs?: string }).clientWs)
    || (kind === "doc" && opts.ws === null);
  const ws = OWNER_KINDS.has(kind) || privateProject ? null : (opts.ws ?? existing?.ws ?? null);
  if (!OWNER_KINDS.has(kind) && !privateProject && !ws) throw new Error(`A ${kind} needs a workspace.`);
  // The server keeps a record's scope forever (and the AAD names it), so never move one.
  const known = existing ?? (rows.get(id) ? { ws: rows.get(id)!.workspace_id } : undefined);
  if (known && known.ws !== ws) throw new Error("A record cannot change scope. Create a new one instead.");
  const key = ws ? WKS.get(ws) : VK;
  if (!key) throw new Error("Missing key for this workspace.");
  // Master 1.74 (core/keepedits.ts): the new copy is in memory at once, so an edit started right after this one builds on
  // it (it used to land only after encrypting, and a second edit in that moment saved over the first). The encrypted
  // copies of one record reach the outbox in the order they were made.
  const author = existing?.author ?? meta.userId, base = existing?.updatedAt ?? importBase(id);   // import189: a backup's copy
  // Master 1.89 syncmerge: when this change was made (core/fieldtimes.ts). A Reset's counts from the day boundary it belongs
  // to (review L4), held to the server's clock as every time is, and never more than a day back.
  const madeAt = fieldClock.now();
  const resetAt = opts.resetAt !== undefined && Number.isFinite(opts.resetAt) ? madeAt - Math.min(FLOOR_MS, Math.max(0, Date.now() - opts.resetAt)) : undefined;
  // taps189 fix2 (Astra M6): madeAt is already on the vault's clock (serverTime, taken once when the tap arrived); here it is
  // only kept between a day back and now.
  const tapAt = opts.madeAt !== undefined && Number.isFinite(opts.madeAt) ? Math.min(madeAt, Math.max(madeAt - FLOOR_MS, opts.madeAt)) : undefined;   // taps189
  const editAt = resetAt ?? tapAt ?? madeAt;
  const docsMap = new Map(snap.docs);
  const shown: Doc = { id, ws, kind, data, author, updatedAt: base, pending: true };
  docsMap.set(id, shown);
  writes.begin(id);
  emit({ docs: docsMap });
  try {
    await putLane.run(id, async () => {
      checkAccount();
      // Master 1.89 syncmerge (review 2 High 1): a record put back (Undo) is made on the copy this device holds of it (its
      // deletion's, waiting or downloaded), so it replaces that copy on the server; with no base it would go up insert
      // only and the server's row would stop it. A record new everywhere has none.
      let out: unknown = data, made = existing ? base : ((outbox.get(id) ?? rows.get(id))?.updated_at ?? null);
      // Master 1.89 syncmerge: every field this edit changed is timed (core/fieldtimes.ts stampEdit).
      let times = timedKind(kind, ws) ? await timeEdit(existing, data, editAt, !existing && !!(outbox.get(id) ?? rows.get(id))?.deleted, resetAt !== undefined ? { made: madeAt } : undefined).catch(() => null) : null;
      checkAccount();
      // This device already holds a newer copy than the one this edit was made on: the unsent copy was merged with the
      // server's (mergeInto), or a download landed before the screen caught up. Keep both, never only this edit's copy.
      const prev = outbox.get(id), row = rows.get(id);
      const newer = (r: Row | undefined) => !!r && !r.deleted && r.updated_at !== null && (base === null || r.updated_at > base);
      const other = prev ? (newer(prev) ? prev : undefined) : newer(row) ? row : undefined;
      if (existing && other && checksFirst(kind) && (!mergers.has(kind) || kind === "settings")) {
        const o = await decryptRow(other, false, opts.current);
        checkAccount();
        if (o && o.kind === kind) {
          // Master 1.89 syncmerge: what both copies changed goes to the newer change (the unsent copy counts to now, the
          // server's to its upload). Review L2: the other copy is already on this device, so all of it is older than the
          // change being made now, whatever its times say (an unsent copy merged with the server's carries that copy's
          // times, which may come from another device's wrong clock).
          const mine = times, before = (c: number | undefined) => Math.min(madeAt - 1, c ?? Infinity);
          const m = mine && safely(() => mergeTimed(kind, { data: existing.data, times: timesOf(existing.data) }, { data, times: mine, cap: fieldClock.cap() },
            { data: o.data, times: timesOf(o.data), cap: before(other === prev ? fieldClock.cap() : uploadCap(other)) }, floorOf(base), ftDevice));
          times = m ? m.times : null;
          if (m) out = m.data;
          else out = kind === "settings"
            ? mergeSettings(data as Settings, o.data as Settings, changedSettings(existing.data as Settings, data as Settings), existing.data as Record<string, unknown>, true)
            : mergeRecordEdit(kind, existing.data, data, o.data);
          made = other.updated_at;
        }
      }
      if (kind === "todo") out = writeDailyPriority(out);
      if (times) setTimes(out, times);   // Master 1.89 syncmerge: the next edit of this copy starts from these times
      const ct = await C.encryptJson(key, { kind, data: times ? joinTimes(out, times, ftDevice) : out }, C.aad.record(id, ws));
      // Master 1.89 keep189: that vault was forgotten (Sign out and forget) or is no longer the open one: the edit is kept for
      // its own account and goes up at that account's next sign in (keepLate), never put in the vault open now.
      const keep = (): Row => ({ id, workspace_id: ws, author_id: author, ct, deleted: false, updated_at: made });
      if (opts.drop) checkAccount();   // Master 1.91 r1 (review 4): a guarded write is cancelled here, before anything is kept for later
      if (shut.has(owner)) { late = keep(); return; }
      checkAccount(); // a delayed native write cannot land in another vault after encryption
      if (meta !== owner) { late = keep(); return; }
      // Master 1.89 syncmerge (review 2 High 1): a send of this record landed while this save was on its way: the save was
      // made on that copy (a save builds on the copy in memory), so it goes up on the copy the server now holds.
      const moved = landedDuring.get(id);
      landedDuring.delete(id);
      if (moved && made === moved.from) made = moved.to;
      // Sends of the copies before this one still in doubt stay known (core/keepedits.ts markSent, inDoubtBase).
      keepReplaced(outbox.get(id), kind);   // 1.93 Grace (K1): a waiting, refused or in doubt row this edit replaces is kept
      noteSuccessor(outbox.get(id));   // Fable B: an ordinary earlier unsent copy is followed, not kept
      outbox.set(id, { id, workspace_id: ws, author_id: author, ct, deleted: false, updated_at: made, ...carrySent(outbox.get(id)) });
      unsealed.delete(id);   // 1.93 Grace (R8): sealed now
      if (out !== data && snap.docs.get(id) === shown) { const m = new Map(snap.docs); m.set(id, { ...shown, data: out, updatedAt: made }); emit({ docs: m }); }
    });
  } catch (e) {
    // Master 1.91 r1 (review 4): a cancelled guarded write takes back the copy it showed, only while that copy is still the one shown
    // (a later edit of the record, a download or another vault owns what is shown then). Nothing of it reached the queue.
    if (opts.drop && snap.docs.get(id) === shown) unshow(id, existing);
    // 1.93 Grace (R8): an edit still shown whose sealing failed is an unsealed draft (in memory only, never called saved).
    else if (snap.docs.get(id) === shown && meta === owner) unsealed.add(id);
    throw e;
  } finally {
    writes.end(id);
  }
  if (late) { await keepLate(owner!, { [id]: late }, baseRow ? { [id]: baseRow } : {}); return id; }   // Master 1.89 keep189
  checkAccount();
  if (snap.pendingCount !== outbox.size) emit({ pendingCount: outbox.size });
  const mineRow = outbox.get(id);
  await persist(opts.expectedAccount, opts.current, [id]);   // 1.93 Grace: this edit is its own cause (design C7)
  checkAccount();
  scheduleFlush();
  // 1.93 Grace (design C6): the edit's promise resolves only once its copy is on disk (a later edit of the record reports
  // for itself); otherwise it rejects with the existing line, and the edit stays on screen, not saved.
  if (mineRow && outbox.get(id) === mineRow && !durableRow(mineRow)) throw new Error(snap.syncError ?? SAVE_FAILED(""));
  return id;
}

/** drop (Master 1.91 r1, review 4): a guarded background removal (the suggestions' recorder), cancelled as PutOptions.drop.
 *  seen (Master 1.91 r2, review 7): remove only that version: the record as the caller folded it (its data, as shown). A copy that
 *  changed (another device's change merged into it, a download of it, an edit of it) is kept, both when the removal starts and when
 *  it is sealed; a removal with `seen` is also a guarded one (drop). */
export function remove(id: string, expectedAccount?: string, current?: () => boolean, drop = false, seen?: unknown): Promise<void> {
  return track(removeRecord(id, expectedAccount, current, undefined, drop || seen !== undefined, seen));
}
/** Master 1.91 r1 (review 4): a cancelled write's copy taken off the screen, the one shown before it back (none: the record goes). The
 *  next download builds the records again from what this device holds. */
function unshow(id: string, before: Doc | undefined) {
  const m = new Map(snap.docs);
  if (before) m.set(id, before); else m.delete(id);
  recordsNeedRebuild = true;
  emit({ docs: m });
}
/** Master 1.89 syncmerge (core/fieldtimes.ts): a delete someone made by hand. It carries its time, so a newer edit made on
 *  another device before that device knew brings the record back. Every delete through `remove` is Master's own (a clean
 *  up, a move, a folded duplicate) and always wins, as all deletes did in 1.88. */
export function removeByHand(id: string, expectedAccount?: string): Promise<void> {
  return track(removeRecord(id, expectedAccount, undefined, "person"));
}
async function removeRecord(id: string, expectedAccount?: string, current?: () => boolean, by?: "person", drop = false, seen?: unknown) {
  let owner: Meta | null = null;   // Master 1.89 keep189: as putRecord
  const checkAccount = () => {
    if (owner && shut.has(owner) && !drop) return;   // Master 1.89 keep189: as putRecord
    if (drop && owner && (shut.has(owner) || meta !== owner)) throw new Error("Vault changed.");   // Master 1.91 r1: as putRecord
    if (current?.() === false || (expectedAccount != null && (snap.status !== "unlocked" || snap.userId !== expectedAccount))) throw new Error("Vault changed.");
  };
  checkAccount();
  if (isFrozen()) await freezeGate();   // 1.93 Grace (native review 2)
  checkAccount();
  editGenN++;   // 1.93 Grace (design R6)
  if (mirrored()) {
    if (!snap.docs.has(id)) return;
    if (!mirrorWriter!({ op: "remove", id })) throw new Error("Not from the Tab list.");
    mirrorApply(id, null);
    return;
  }
  // DEV ONLY (/dev, fictional data): gone from the screen, nothing is saved (the same as put above).
  if (import.meta.env.DEV && snap.userId === "dev") {
    if (!snap.docs.has(id)) return;
    const docsMap = new Map(snap.docs);
    docsMap.delete(id);
    emit({ docs: docsMap });
    return;
  }
  if (!meta || !VK) throw new Error("Vault is locked.");
  const existing = snap.docs.get(id);
  if (!existing) return;
  if (seen !== undefined && existing.data !== seen) throw new Error("Record changed.");   // Master 1.91 r2: another version: kept
  owner = meta;
  const baseRow = rows.get(id), baseOut = outbox.get(id);
  let late: Row | null = null;
  const key = existing.ws ? WKS.get(existing.ws) : VK;
  if (!key) return;
  // Master 1.74: gone from memory at once, and after any copy of it still being encrypted (core/keepedits.ts).
  const docsMap = new Map(snap.docs);
  docsMap.delete(id);
  const deletedAt = fieldClock.now();   // Master 1.89 syncmerge: when this delete was made (core/fieldtimes.ts)
  writes.begin(id);
  emit({ docs: docsMap });
  try {
    await putLane.run(id, async () => {
      checkAccount();
      // Master 1.89 syncmerge: the deletion of a timed record says whether a person made it and when (core/fieldtimes.ts tombstone).
      const timed = timedKind(existing.kind, existing.ws);
      if (timed) { await timesReady(); checkAccount(); }
      // Master 1.91 r2 (review 7): a removal of one version only says so in its sealed copy (ver), so it is never sent over another version,
      // here or after a restart (versionDeletes, takeServerRow). An older build reads it as an ordinary deletion.
      const gone = timed ? tombstone(by === "person", deletedAt, ftDevice) : { kind: "_deleted", data: null };
      const ct = await C.encryptJson(key, seen !== undefined ? { ...gone, ver: 1 } : gone, C.aad.record(id, existing.ws));
      if (drop) checkAccount();   // Master 1.91 r1 (review 4): as putRecord
      // Master 1.91 r2 (review 7): a version removal is sealed only while the record is still that version here (no download of it, no
      // other change of it queued meanwhile).
      if (seen !== undefined && (rows.get(id) !== baseRow || outbox.get(id) !== baseOut)) throw new Error("Record changed.");
      if (shut.has(owner)) { late = { id, workspace_id: existing.ws, author_id: existing.author, ct, deleted: true, updated_at: existing.updatedAt ?? importBase(id) }; return; }   // Master 1.89 keep189
      checkAccount();
      if (meta !== owner) { late = { id, workspace_id: existing.ws, author_id: existing.author, ct, deleted: true, updated_at: existing.updatedAt ?? importBase(id) }; return; }
      if (timed && by === "person") personDeletes.add(ct);
      if (seen !== undefined) versionDeletes.add(ct);
      keepReplaced(outbox.get(id));   // 1.93 Grace (K1)
      noteSuccessor(outbox.get(id));   // Fable B: an ordinary earlier unsent copy is followed, not kept
      outbox.set(id, { id, workspace_id: existing.ws, author_id: existing.author, ct, deleted: true, updated_at: existing.updatedAt ?? importBase(id) });   // import189
    });
  } catch (e) {
    // Master 1.91 r1 (review 4): a cancelled guarded removal puts the record back on the screen, only while nothing else showed it again.
    if (drop && meta === owner && !snap.docs.has(id)) unshow(id, existing);
    throw e;
  } finally {
    writes.end(id);
  }
  if (late) { await keepLate(owner!, { [id]: late }, baseRow ? { [id]: baseRow } : {}); return; }   // Master 1.89 keep189
  checkAccount();
  if (snap.pendingCount !== outbox.size) emit({ pendingCount: outbox.size });
  const mineRow = outbox.get(id);
  await persist(expectedAccount, current, [id]);   // 1.93 Grace: its own cause
  checkAccount();
  scheduleFlush();
  if (mineRow && outbox.get(id) === mineRow && !durableRow(mineRow)) throw new Error(snap.syncError ?? SAVE_FAILED(""));   // 1.93 Grace: as putRecord
}

// ---------- sync ----------
/** Master 1.89 syncmerge (review 2 High 1): records whose send landed while a save of them was on its way, with the server
 *  copy that send was made on and the one the server now holds (used once, by that save). */
const landedDuring = new Map<string, { from: string | null; to: string }>();
let flushTimer: number | null = null;
function scheduleFlush() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => { flushTimer = null; void flush(); }, 400);
}
// Master 1.72: changes the server refused for the storage limit, waiting before their next try (core/refused.ts).
const held = new Map<string, Held>();
// Egress incident (19 Dec 2026, core/quotagate.ts): records whose change keeps meeting a newer copy on the server, each
// waiting longer after its third refusal in a run. Kept in the outbox; never dropped, never cut down.
const staleRuns = new Map<string, StaleRun>();
/** The changes to send now: neither refused and waiting (core/refused.ts) nor in a stale wait. */
function sendNow(now: number): Row[] {
  // 1.93 Grace (design C8): only a row whose exact copy is on disk and whose captures are written is ready (a held back one
  // makes no request and no quick re-flush).
  const waiting = meta ? new Set(queuedFor(meta.login, meta.userId).map((x) => x.id)) : new Set<string>();
  return sendable(outbox.values(), held, now).filter((r) => !r.recheck && r.waitOn === undefined && !staleWaiting(staleRuns.get(r.id), now) && (meta?.local || (durableRow(r) && !waiting.has(r.id))));
}
let heldTimer: number | null = null;
function holdTimer() {
  if (heldTimer) clearTimeout(heldTimer);
  heldTimer = null;
  let t = nextTry(held);
  for (const r of staleRuns.values()) if (r.until && (t === null || r.until < t)) t = r.until;
  if (t !== null) heldTimer = window.setTimeout(() => { heldTimer = null; void flush(); }, Math.max(1000, t - Date.now()));
}

// A sync that started more than STUCK_MS ago is never waited on again (requests have a limit, this is
// the second guard): the next sync runs instead of seeing "already running" forever.
const STUCK_MS = 90_000;
let flushAccount: Meta | null = null, flushAt = 0;
async function flush() {
  if (meta?.local) return localFlush();
  if (!meta || !outbox.size || !navigator.onLine || localMode() || !frozenOk()) return;
  // Egress incident (19 Dec 2026): the background loops are paused for the server's quota restriction. Nothing goes up
  // (nothing is marked sent either, so nothing is in doubt); the probe decides when sending starts again.
  if (loopsHeld()) { emit({ pendingCount: outbox.size }); return; }
  if (flushAccount === meta && Date.now() - flushAt < STUCK_MS) return;
  const owner = meta, startedAt = Date.now();
  flushAccount = owner; flushAt = startedAt;
  const current = () => meta === owner && flushAccount === owner && flushAt === startedAt;
  try {
    // Egress incident r2: copies the server refused earlier whose reconciliation read failed: that read first, again.
    const unread = [...outbox.values()].filter((r) => r.recheck);
    if (unread.length) {
      if (await settleStale(unread, current).catch((e) => { noteFault(e); return false; })) await rebuildDocs(current);
      if (!current()) return;
      await persist(undefined, current);
      if (!current()) return;
    }
    // 1.93 Grace (design C8): a change a merge or a download just made, or one whose captures wait, is committed first, so it
    // can go in this same round once it is on disk (a refused commit keeps it unsent).
    if (!allSaved() && !saveFail) { await persist(undefined, current).catch(() => {}); if (!current()) return; }
    // Own the flush before waiting for the server copy. Reconnect and scheduled sync cannot replay the same queue.
    const now = Date.now();
    const ready = sendNow(now);
    const inDoubt = ready.some((r) => r.sent?.includes(r.ct));
    const mergeFirst = ready.length > 0 && mergeable();
    const needsPull = inDoubt || (mergeFirst && askServerFirst(accountPull(), now));
    const requested = needsPull ? pull() : null;
    // The inbox can flush after its own pull has confirmed records. Neither path needs the inbox to finish.
    if (requested?.readyAt === null) await requested.beforeInbox;
    if (!current() || !outbox.size || !navigator.onLine) return;
    if ((needsPull && copyStale(requested)) || ((inDoubt || mergeFirst) && copyStale(accountPull()))) {
      flushWhenFresh();
      return;
    }
    // The server's answer leaves out the ciphertext (egress): we already hold what we sent.
    const declined = new Set<string>();   // Master 1.89 import189: a backup's records the server already holds
    const stale = new Map<string, Row>();   // Master 1.89 syncmerge (review High 1): sent copies the server's newer copy stopped
    const send = async (list: Row[]) => {
      if (!current()) return [];
      const body = list.map((r) => ({ id: r.id, workspace_id: r.workspace_id, ct: r.ct, deleted: r.deleted }));
      for (const r of list) if (outbox.get(r.id) === r) markSent(r);   // in place, kept with the outbox
      await persist(undefined, current);   // stored before the request: a page closed mid request still knows what it sent
      if (!current()) return [];
      // 1.93 Grace (design C8): a row whose sent mark did not reach the disk, or whose captures are still waiting, is not sent.
      const wait2 = new Set(queuedFor(owner.login, owner.userId).map((x) => x.id));
      if (list.some((r) => !durableRow(r) || wait2.has(r.id))) {
        list = list.filter((r) => durableRow(r) && !wait2.has(r.id));
        body.splice(0, body.length, ...list.map((r) => ({ id: r.id, workspace_id: r.workspace_id, ct: r.ct, deleted: r.deleted })));
        if (!list.length) return [];
      }
      // Master 1.89 import189: a backup's record (IMPORT_BASE) goes up only where the server has nothing for its id, not even a
      // deletion marker: ON CONFLICT DO NOTHING, decided by the server itself. Left out of the answer, it is declined and
      // decided against the server's copy below (settleImport).
      // Master 1.89 syncmerge (review High 1): every other row too. A new record goes up insert only, and a change of a record
      // the server has replaces it only while the server still holds the very copy this change was merged with (a
      // conditional update on its id and time, decided by the server itself: two devices sending at the same moment can
      // never both replace the copy they started from). Left out of the answer, the server's copy is read and merged in
      // the record's lane below (settleStale), and the merged change goes up on it. It used to be a plain upsert, so the
      // last of two overlapping sends replaced the other's accepted change and both devices ended without it.
      const fresh = new Set(list.filter((r) => r.updated_at === IMPORT_BASE).map((r) => r.id));
      const cols = "id, workspace_id, author_id, deleted, updated_at";
      const insertOnly = async (b: typeof body) => {
        if (!b.length) return [];
        const { data, error } = await sb.from("records").upsert(b, { onConflict: "id", ignoreDuplicates: true }).select(cols);
        if (error) throw error;
        return (data || []) as Omit<Row, "ct">[];
      };
      const replace = async (r: Row) => {
        const { data, error } = await sb.from("records").update({ ct: r.ct, deleted: r.deleted }).eq("id", r.id).eq("updated_at", r.updated_at!).select(cols);
        if (error) throw error;
        return (data || []) as Omit<Row, "ct">[];
      };
      const made = list.filter((r) => r.updated_at !== null && !fresh.has(r.id));
      const data = [...await insertOnly(body.filter((r) => fresh.has(r.id) || !made.some((m) => m.id === r.id)))];
      for (let i = 0; i < made.length; i += 6) for (const got of await Promise.all(made.slice(i, i + 6).map(replace))) data.push(...got);
      const got = new Set(data.map((r) => r.id));
      for (const r of list) if (!got.has(r.id)) { if (fresh.has(r.id)) declined.add(r.id); else stale.set(r.id, r); }
      const sentCt = new Map(list.map((r) => [r.id, r.ct]));
      return data.map((r) => ({ ...r, ct: sentCt.get(r.id)! })) as Row[];
    };
    // Master 1.72 (core/refused.ts): a change the server refused for the account's storage limit waits before its next try,
    // so it never holds up the others; it stays in the outbox (never dropped, never cut down to fit).
    // 1.93 Grace (design C8): what the download just merged is committed first, so it goes in this round once on disk.
    if (!allSaved() && !saveFail) { await persist(undefined, current).catch(() => {}); if (!current()) return; }
    const now0 = Date.now();
    const batch = sendNow(now0).slice(0, 200);
    if (!batch.length) { holdTimer(); emit({ pendingCount: outbox.size, syncError: heldWords(held) }); return; }
    const kinds = new Map(batch.map((r) => [r.id, String(snap.docs.get(r.id)?.kind ?? "")]));
    const sentBase = new Map(batch.map((r) => [r.id, r.updated_at]));   // the server copy each send was made on
    let data: Row[] = [];
    try {
      data = await send(batch);
    } catch (e) {
      if (!current() || isNetworkError(e) || loopPause.paused()) throw e;   // egress incident: a quota answer stops the round
      // Master 1.88 (endday): refused with no login (serverFetch could not sign in again yet): nothing was judged, so nothing is
      // dropped. Before, every new change in the batch was taken for a row the server would never accept (42501).
      if (!await ownLogin()) throw new NoLogin();
      // Master 1.89 link: the server no longer takes the login in hand (expired or revoked, "JWT expired"): nothing was judged
      // either. The queue stays as for no login, and the link engine signs in again now. Before, this went row by row and
      // then round again every 400 ms until the login was renewed.
      if (loginEnded(e)) { linkDeadLogin(); throw new NoLogin(); }
      // One bad row must not block the rest: retry one by one. Master 1.88 (offline1, the developer: a refused upload is never dropped):
      // a row the server refuses with a login (eg edits to a client that was destroyed on another device) waits like a
      // storage limit refusal (core/refused.ts), longer each time, and is tried again at once after the next sign in
      // (lock() clears `held`). It stays in the outbox on disk; before, it was deleted from it and lost for good.
      for (const row of batch) {
        // Break-it 1.74: a row dropped (another device deleted the record, core/keepedits.ts staleEditGone) or replaced
        // while the ones before it were tried is never sent from this old list (it would bring a deleted record back).
        if (outbox.get(row.id) !== row) continue;
        try { data.push(...await send([row])); }
        catch (e2) {
          if (!current() || isNetworkError(e2) || loopPause.paused()) throw e2;   // egress incident: a quota answer stops the rest
          const code = (e2 as { code?: string }).code;
          if (code === "42501" && !await ownLogin()) throw new NoLogin();   // the login went meanwhile: keep the rest too
          if (!current()) throw e2;   // Gate 2 r5 (Astra 1): the unlock changed during the request or the login check
          const forGood = (row.workspace_id && !WKS.has(row.workspace_id)) || code === "42501" || code === "23503";
          // Master 1.89 import189: a refusal waits only for the exact copy it answered; a newer one saved meanwhile goes up as it is.
          if (forGood || isQuotaRefusal(e2)) { if (outbox.get(row.id) !== row) continue; const h = refusedAgain(held.get(row.id), e2, Date.now()); held.set(row.id, h); console.warn(heldLog(row.id, h, Date.now())); }
        }
      }
    }
    if (!current()) return;
    // Master 1.89 import189: a backup's record the server already holds a copy or a deletion marker of: decided against it.
    if (declined.size) await settleDeclined([...declined], current).catch(noteFault);   // Master 1.91 closeout: a failed read reaches the download
    if (!current()) return;
    // Master 1.89 syncmerge (review 2 High 1): a change the server's newer copy stopped did not land (a definite answer, never
    // a send in doubt), and is merged with that copy, then sent again.
    for (const r of stale.values()) for (const row of new Set([r, outbox.get(r.id)])) if (row) notLanded(row, r.ct);
    for (const r of stale.values()) if (outbox.get(r.id) === r) r.recheck = true;   // egress incident r2: not sent again before a read
    // Egress incident (19 Dec 2026): each record's refusals in a run are counted; past two, it waits (1 minute, then longer).
    for (const r of stale.values()) {
      const run = staleAgain(staleRuns.get(r.id), Date.now());
      staleRuns.set(r.id, run);
      if (run.until) console.warn(staleLog(r.id, run, Date.now()));
    }
    if (stale.size) await persist(undefined, current);
    if (!current()) return;
    if (stale.size && await settleStale([...stale.values()], current).catch((e) => { noteFault(e); return false; })) await rebuildDocs(current);   // Master 1.91 closeout: the same
    if (!current()) return;
    noteUpload(data);   // Master 1.89 syncmerge: the server's own time, for the change times (core/fieldtimes.ts SyncClock)
    for (const r of data) {
      held.delete(r.id);   // it went up: the account has room again
      staleRuns.delete(r.id);
      const sent = outbox.get(r.id);
      if (sent && sent.ct === r.ct) outbox.delete(r.id);
      // Master 1.89 syncmerge (review 2 High 1): a save of it on its way right now was made on this copy (see putRecord).
      if (writes.busyWith(r.id)) landedDuring.set(r.id, { from: sentBase.get(r.id) ?? null, to: r.updated_at! });
      // Break-it 1.74 round 2: a newer unsent copy keeps the sends after this one in doubt; this one and the ones before it
      // are settled (left in doubt, a field another device set back to a value one of them held was undone).
      else if (sent) settleSent(sent, r.ct);
      // Master 1.89 import189: a change saved while the backup's copy went up was made on that copy, which the server now holds.
      // Master 1.89 syncmerge (review 2 High 1): any change saved while a copy went up, on the same server copy as it, was made
      // on that copy (a save builds on the copy in memory). It now goes up on the server's answer, the copy the server
      // holds; still named on the old one, its conditional update would never be taken.
      if (sent && sent.ct !== r.ct && (sent.updated_at === IMPORT_BASE || sent.updated_at === sentBase.get(r.id))) sent.updated_at = r.updated_at;
      rows.set(r.id, r);
      const d = snap.docs.get(r.id);
      if (d) d.updatedAt = r.updated_at, d.pending = outbox.has(r.id), d.author = r.author_id;
    }
    await persist(undefined, current);
    if (!current()) return;
    for (const id of [...held.keys()]) if (!outbox.has(id)) held.delete(id);   // sent another way, or deleted
    for (const id of [...staleRuns.keys()]) if (!outbox.has(id)) staleRuns.delete(id);
    emit({ pendingCount: outbox.size, syncError: heldWords(held) });
    if (data.length) pokeSaved(new Set(data.map((r) => kinds.get(r.id) ?? "")));
    // import189: one not decided now (a write of it on its way, or not readable) is tried at the next sync, not at once.
    if (sendNow(Date.now()).some((r) => !(declined.has(r.id) && r.updated_at === IMPORT_BASE))) scheduleFlush();
    else holdTimer();
  } catch (e) {
    const saved = OFFLINE_WORDS;
    noteFault(e);   // Master 1.91 round 3 and closeout: a download running now confirms nothing
    if (current()) emit({ syncError: e instanceof NoLogin ? (authRefused ? SIGNED_OUT : saved) : isNetworkError(e) || loopPause.paused() ? saved : String((e as Error).message || e),
      ...(e instanceof NoLogin || isNetworkError(e) ? { confirmed: null } : {}) });   // Master 1.91 round 2: no login or no network: not confirmed
  } finally {
    if (flushAccount === owner && flushAt === startedAt) flushAccount = null;
  }
}

// Local first: what the server would do on a save, done on this device. One transaction for meta, records and outbox.
let localFlushing: Promise<void> | null = null;
async function localFlush(): Promise<void> {
  if (localFlushing) { await localFlushing; if (!outbox.size) return; }
  const run = (async () => {
    if (!meta?.local || !outbox.size) return;
    const now = new Date().toISOString();
    const r = localCommit(rows, outbox, now, meta.userId);
    rows = new RowMap(r.rows);
    for (const id of r.committed) outbox.delete(id);
    for (const id of r.committed) { const d = snap.docs.get(id); const row = rows.get(id); if (d && row) { d.updatedAt = row.updated_at; d.pending = outbox.has(id); d.author = row.author_id; } }
    meta.lastSync = now;
    await persist();
    emit({ pendingCount: outbox.size, syncError: null, lastSync: now });
  })();
  localFlushing = run;
  try { await run; } catch (e) { emit({ syncError: `Could not save on this device: ${String((e as Error)?.message || e).slice(0, 120)}` }); }
  finally { if (localFlushing === run) localFlushing = null; }
}

// Edit packages wait here until the records they refer to are decrypted (see pull), then
// run one at a time in the order they were sent. Running them earlier, on a fresh login,
// meant a package could look for a client before the client list had loaded.
type QueuedPkg = { id: string; sealed: string; src?: string; at?: string; h: { kind: string; field: string; whole?: boolean; fn: (payload: unknown) => Promise<void> } };
let pkgQueue: QueuedPkg[] = [];
// Master writes one line per package handled (its source and how long it waited; never its content).
let pkgLog: ((source: string, at?: string) => void) | null = null;
export function setPkgLog(f: typeof pkgLog) { pkgLog = f; }
let pkgRunning = false;
async function runPackages() {
  if (pkgRunning) return;
  pkgRunning = true;
  try {
    while (pkgQueue.length) {
      const job = pkgQueue.shift()!;
      try {
        const pkg = await C.openSealed<Record<string, unknown>>(inboxPriv!, job.sealed);
        if (pkg.kind === job.h.kind && pkg[job.h.field]) await job.h.fn(job.h.whole ? pkg : pkg[job.h.field]);
        noteFault((await sb.from("inbox").delete().eq("id", job.id)).error);   // Master 1.91 closeout
        pkgLog?.(job.src || job.h.kind, job.at);
      } catch (e) {
        noteFault(e);   // Master 1.91 closeout
        console.warn("vault: import package failed", e);
        inboxRetry = true;   // still on the server: try again on the next pull
      } finally {
        importing.delete(job.id);
      }
    }
  } finally {
    pkgRunning = false;
  }
}

// Instantly emails: each one becomes its own record, kept forever; a known one only has its
// read state updated. Throwing keeps the sealed copy until everything is on the server.
const INSTANTLY: QueuedPkg["h"] = { kind: "instantly", field: "emails", fn: async (payload) => {
  const have = new Map(docs<IEmail>("iemail").map((d) => [d.data.iid, d]));
  const ids: string[] = [];
  for (const e of payload as IEmail[]) {
    if (!e?.iid) continue;
    const ex = have.get(e.iid);
    if (!ex) ids.push(await put<IEmail>("iemail", e, { ws: null }));
    else if (!!ex.data.unread !== !!e.unread) ids.push(await put<IEmail>("iemail", { ...ex.data, unread: !!e.unread }, { id: ex.id, ws: null }));
  }
  await flush();
  if (ids.some((id) => outbox.has(id))) throw new Error("not on the server yet");
} };
// Instantly conversations (instantly-inbox): one record per thread, the newest 20 only. Threads
// that drop out of the 20 are removed, and the old preview-only emails are cleared.
const THREADS: QueuedPkg["h"] = { kind: "instantly-threads", field: "order", whole: true, fn: async (p) => {
  const pkg = p as { order: string[]; threads: IThread[] };
  const keep = new Set(pkg.order || []);
  const have = new Map(docs<IThread>("ithread").map((d) => [d.data.threadId, d]));
  const ids: string[] = [];
  for (const t of pkg.threads || []) {
    if (!t?.threadId) continue;
    const ex = have.get(t.threadId);
    if (ex && JSON.stringify(ex.data) === JSON.stringify(t)) continue;   // unchanged: no write, no egress
    ids.push(await put<IThread>("ithread", t, { id: ex?.id, ws: null }));
  }
  if (keep.size) for (const [tid, d] of have) if (!keep.has(tid)) await remove(d.id);
  for (const d of docs<IEmail>("iemail")) await remove(d.id);
  await flush();
  if (ids.some((id) => outbox.has(id))) throw new Error("not on the server yet");
} };
// Google Calendar: a newer snapshot replaces the stored one (one record).
// Follow-up Radar feeds: the warm follow-up engine snapshot (source "followup", from the Cincee project) and the
// near real time Instantly reply feed (source "instantly-replies"). One owner record each, replaced only when
// the content changed, so a quiet minute writes nothing.
async function applySnapshot(kind: "fup" | "irep", p: Record<string, unknown>) {
  const { kind: _k, ...data } = p;
  const all = docs<{ at?: string }>(kind).sort((x, y) => (y.data.at || "").localeCompare(x.data.at || ""));
  const ex = all[0];
  if (ex && (ex.data.at || "") > String(data.at || "")) return;
  // The reply feed keeps the lead events that came by webhook (booked meetings and the like) across polls.
  if (kind === "irep" && ex && Array.isArray((ex.data as { events?: unknown[] }).events)) (data as { events?: unknown[] }).events = (ex.data as { events: unknown[] }).events;
  const same = ex && JSON.stringify({ ...ex.data, at: "" }) === JSON.stringify({ ...data, at: "" });
  if (!same) {
    const rid = await put(kind, data, { id: ex?.id, ws: null });
    await flush();
    if (outbox.has(rid)) throw new Error("not on the server yet");
  }
  for (const old of all.slice(1)) await remove(old.id);
}
// Instantly webhook (source "instantly-hook"): one event at a time, folded into the same "irep" record.
type HookEvent = { type: string; id: string; threadId?: string | null; at: string; lead: string; fromName?: string | null; account: string; subject: string; opening: string; campaignId?: string | null; campaignName?: string | null; url: string; meeting?: unknown };
async function applyHook(ev: HookEvent) {
  if (!ev?.id || !ev.type) return;
  const all = docs<{ at?: string; replies?: unknown[]; sent?: unknown[]; events?: unknown[] }>("irep").sort((x, y) => (y.data.at || "").localeCompare(x.data.at || ""));
  const ex = all[0]?.data || { v: 1, at: ev.at, replies: [], sent: [] };
  const next = { ...ex, hookAt: new Date().toISOString() } as Record<string, unknown> & { replies: unknown[]; events?: unknown[] };
  if (/reply/i.test(ev.type)) {
    const r = { id: ev.id, threadId: ev.threadId || null, lead: ev.lead, from: ev.lead, fromName: ev.fromName || null, account: ev.account, at: ev.at, subject: ev.subject, opening: ev.opening, campaignId: ev.campaignId || null, url: ev.url, via: "webhook", type: ev.type };
    next.replies = [r, ...(ex.replies || []).filter((x) => (x as { id?: string }).id !== ev.id)].slice(0, 200);
  } else {
    next.events = [ev, ...(ex.events || []).filter((x) => (x as { id?: string }).id !== ev.id)].slice(0, 50);
  }
  const rid = await put("irep", next, { id: all[0]?.id, ws: null });
  await flush();
  if (outbox.has(rid)) throw new Error("not on the server yet");
}
// WhatsApp (source "whatsapp", core/whatsapp.ts): one chat record per number. A message folds into it (the same message id
// twice changes nothing); a delivery status moves the ticks of a reply the person sent. Only with WhatsApp on (core/wasnap.ts).
async function applyWhatsApp(pkg: Record<string, unknown>) {
  const ev = pkg.event as (WaEvent & WaStatusEvent) | undefined;
  if (!ev?.id) return;
  const all = groupChats(docs("wachat"));
  if (pkg.type === "status") {
    const g = all.find((x) => x.chat.msgs.some((m) => m.id === ev.id && m.dir === "out"));
    // The status can beat the person's own record of the reply: wait for the next pull, give up after ten minutes.
    if (!g) { if (Date.now() - Date.parse(String(pkg.at || "")) < 600_000) throw new Error("reply not recorded yet"); return; }
    const next = applyStatus(g.chat, ev);
    if (next) { const rid = await put("wachat", next, { id: g.id, ws: null }); await flush(); if (outbox.has(rid)) throw new Error("not on the server yet"); }
    return;
  }
  const key = chatKey({ from: ev.from, userId: ev.userId });
  if (!key) return;
  const id = all.find((x) => (x.chat.wa || `u:${x.chat.userId}`) === key)?.id ?? await waChatIdFor(key);
  const ex = all.find((x) => x.id === id)?.chat as WaChat | undefined;
  const country = prefsOf(docs<Settings>("settings")[0]?.data).country;
  const next = applyWaInbound(ex, ev, matchClient(docs<ClientRec>("client"), ev.from, country));
  if (!next) return;
  const rid = await put("wachat", next, { id, ws: null });
  await flush();
  if (outbox.has(rid)) throw new Error("not on the server yet");
}
const WHATSAPP: QueuedPkg["h"] = { kind: "whatsapp", field: "event", whole: true, fn: (p) => applyWhatsApp(p as Record<string, unknown>) };
const IHOOK: QueuedPkg["h"] = { kind: "instantly-hook", field: "event", fn: (e) => applyHook(e as HookEvent) };
const FOLLOWUP: QueuedPkg["h"] = { kind: "followup", field: "leads", whole: true, fn: (p) => applySnapshot("fup", p as Record<string, unknown>) };
const IREPLIES: QueuedPkg["h"] = { kind: "instantly-replies", field: "replies", whole: true, fn: (p) => applySnapshot("irep", p as Record<string, unknown>) };

const CALENDAR: QueuedPkg["h"] = { kind: "calendar", field: "events", whole: true, fn: (p) => applyCalendar(p as CalendarSnap & { kind?: string }) };
async function applyCalendar(p: CalendarSnap & { kind?: string }, expectedAccount?: string) {
  // V1.55: another Google calendar the developer linked to one Meetings panel (account "feed:<id>") keeps its own copy beside the
  // usual one; the usual one (his Google calendar, or the Mac's Calendar) replaces only the usual one (core/calfeeds.ts).
  const mine = feedOfAccount(p.account);
  const all = docs<CalendarSnap>("calendar").filter((d) => feedOfAccount(d.data.account) === mine).sort(calendarNewerFirst);
  const ex = all[0];
  if (ex && calendarNewerFirst(ex, { data: p }) < 0) return;
  const { kind: _k, routineChanges: _incoming, ...snap } = p;
  const before = ex ? { ...ex.data, at: "", routineChanges: undefined } : null;
  if (before && JSON.stringify(before) === JSON.stringify({ ...snap, at: "" })) { for (const old of all.slice(1)) await remove(old.id, expectedAccount); return; }
  const changes = routineChanges(ex?.data, snap);
  const rid = await put<CalendarSnap>("calendar", changes.length ? { ...snap, routineChanges: changes } : snap, { id: ex?.id, ws: null, expectedAccount });
  for (const old of all.slice(1)) await remove(old.id, expectedAccount);
  const current = vaultStore.get();
  if (expectedAccount !== undefined && (current.status !== "unlocked" || current.userId !== expectedAccount)) return;
  await flush();
  if (outbox.has(rid)) throw new Error("not on the server yet");
  // No "Calendar refreshed" pop-up any more (4 Nov 2026): the calendar now arrives within a minute of every change,
  // so it would pop up (and write the notice history) on each one. The Meetings panel's "Updated X ago" says it,
  // and booked, declined and moved calls already get their own meeting alert cards (core/meetalerts.ts).
}

// Egress (25 Oct 2026, free plan quota): every pull starts with vault_probe(), a few hundred bytes of hashes
// computed under the caller's own RLS. Only the parts that changed are fetched: workspace keys when their hash
// moves, records as ids and timestamps first and then the full ciphertext of just the rows that differ from the
// copy on this device, and the inbox list when its hash moves. Nothing is re-downloaded when nothing changed.
type Probe = { r: string | null; rfp: string | null; i: string | null; k: string | null };
let seen: Partial<Probe> = {};       // the last probe values each part was brought up to date with
/** Master 1.89 (gospush): a copy of those values, for the phone's shell (gos/bridge.ts pulse:done, gos/pulsedone.ts). */
export function syncedProbe(): Partial<Probe> { return { ...seen }; }
let lastResync = 0;                  // full id list check (rows committed out of order, hard deletes)
let recordsNeedRebuild = false;      // a pull can update rows and then be replaced before publishing the documents
let inboxRetry = false;              // a package failed or waits for its records: look again on the next pull
/** Master 1.89 (gospush, review L5): this copy knows the inbox must be read again (a read or a package that failed), on an
 *  account that reads the inbox at all. The phone's shell then wakes the page at its next check (gos/pulsedone.ts).
 *  Review fixes 2 (High 7): also while the latest download is still reading the inbox. A read clears the flag when it
 *  starts and an unfinished read is not done (a 503 is retried for seconds), so a check that ends meanwhile says retry. */
export function syncRetry(): boolean { return (inboxRetry || !!accountPull()?.readingInbox) && !!meta && (!!meta.red || (!!meta.primary && mailOnSnap(snap))); }
type Stamp = { id: string; updated_at: string | null; deleted: boolean };

async function listStamps(since: string | null, current?: () => boolean): Promise<Stamp[]> {
  const out: Stamp[] = [];
  for (let page = 0; page < 100; page++) {
    let q = sb.from("records").select("id, updated_at, deleted").order("updated_at").order("id").range(page * 1000, page * 1000 + 999);
    if (since) q = q.gt("updated_at", since);
    const { data, error } = await q;
    if (current?.() === false) return [];
    if (error) throw error;
    out.push(...((data || []) as Stamp[]));
    if ((data || []).length < 1000) break;
  }
  return out;
}

/** One server copy this device did not hold yet (a download, or the copy that stopped an upload: settleStale), settled
 *  against what this device has of it. null: the run ended meanwhile. Otherwise whether what is shown changes. */
async function takeServerRow(r: Row, current: () => boolean): Promise<boolean | null> {
  let changed = false;
  // Egress incident r2: a change waiting on an older server copy is looked at again now that the copy changed.
  const waiting = outbox.get(r.id);
  if (waiting?.waitOn !== undefined && waiting.waitOn !== (r.updated_at ?? "")) delete waiting.waitOn;
  // Master 1.89 syncmerge (review 2 High 2): a deletion while a change of this record is on its way (put encrypting, not in the
  // outbox yet) waits for it in the record's own lane, and is then judged against it below from the copy it was made on.
  // It used to replace that copy at once: the change then queued on a copy that was gone, the deletion was never looked
  // at again, and the change went up live over it.
  if (r.deleted && !outbox.has(r.id) && !putLane.idle(r.id)) { await putLane.run(r.id, async () => {}); if (!current()) return null; }
  const old = rows.get(r.id);
  if (!old || old.ct !== r.ct || old.deleted !== r.deleted) changed = recordsNeedRebuild = true;
  // Master 1.89 import189: a record a backup added on this device and not sent yet: the server's copy decides (settleImport).
  if (outbox.get(r.id)?.updated_at === IMPORT_BASE) { await settleImport(r, current); if (!current()) return null; recordsNeedRebuild = true; return true; }
  // Master 1.89 syncmerge (core/fieldtimes.ts): a person's delete against an edit goes by when each was made. Settled here
  // only when the edit is the newer one (it stays, or comes back); anything else is the 1.88 path below.
  if (outbox.has(r.id) && await deleteByTime(r, old, current)) { if (!current()) return null; recordsNeedRebuild = true; return true; }
  // Master 1.91 r2 (review 7): this device's removal of one version, and the server holds another version now (another device's
  // change reached it): the removal is dropped and that version is kept. In the record's lane, as any change of it.
  const ver = outbox.get(r.id);
  if (ver?.deleted && versionDeletes.has(ver.ct) && !r.deleted && r.updated_at !== ver.updated_at) {
    await putLane.run(r.id, async () => {
      if (!current() || outbox.get(r.id) !== ver) return;
      keepVersion(ver, "superseded");   // 1.93 Grace kept versions
      outbox.delete(r.id); held.delete(r.id); versionDeletes.delete(ver.ct);
      changed = recordsNeedRebuild = true;
    });
    if (!current()) return null;
  }
  if (!current()) return null;
  // Master 1.68: a task another device deleted (or moved to Dimension X) after the copy this device's unsent edit was made
  // on: the edit is dropped, or sending it would bring the task back and it would be in two places (core/dimxmove.ts).
  // Break-it 1.74: for every kind a person edits, not only tasks (core/keepedits.ts staleEditGone).
  const mine = outbox.get(r.id), kind = snap.docs.get(r.id)?.kind;
  // The write may have arrived even if the phone lost its reply. Exact ciphertext identifies that queued copy.
  if (mine && ((mine.ct === r.ct && mine.deleted === r.deleted) || staleEditGone(kind, !!kind && mergers.has(kind), { deleted: mine.deleted, base: mine.updated_at }, r))) {
    if (!(mine.ct === r.ct && mine.deleted === r.deleted)) keepVersion(mine, "deleted-there");   // 1.93 Grace: dropped, not landed
    outbox.delete(r.id); held.delete(r.id); changed = recordsNeedRebuild = true;
  }
  // A write of it still on its way (put encrypting) is merged too, once it is in the outbox (same lane).
  if ((outbox.has(r.id) || !putLane.idle(r.id)) && !r.deleted && (!old || old.ct !== r.ct)) await mergeInto(r, old, current);
  else rows.set(r.id, r);
  if (!current()) return null;
  // Master 1.89 syncmerge (review 2 High 1): this device's deletion, judged above against the server's copy and still standing
  // (the 1.88 rule: a deletion wins unless a person's later edit brought the record back), now goes up over that copy.
  const gone = outbox.get(r.id);
  if (gone?.deleted && gone.updated_at !== r.updated_at && gone.updated_at !== IMPORT_BASE && rows.get(r.id) === r) {
    // Master 1.91 r2 (review 7): a removal of one version never goes up over another version: it is dropped, that version is kept.
    const only = versionDeletes.has(gone.ct) && !r.deleted;
    // Deletion fix (1.93, recovery gate): a deletion of a merger kind (or of a record whose kind cannot be read) made on an
    // older copy never goes up over the server's newer live copy: no times decide between them (deleteByTime is for timed
    // kinds only), so another device's later change would be lost. The server's copy stays (and is shown); the deletion
    // waits on it, kept encrypted in the outbox, until the server's copy changes (waitOn, as every unrebaseable copy).
    await putLane.run(r.id, async () => {
      if (!current() || outbox.get(r.id) !== gone || rows.get(r.id) !== r) return;
      if (only) { keepVersion(gone, "superseded"); outbox.delete(r.id); held.delete(r.id); versionDeletes.delete(gone.ct); changed = recordsNeedRebuild = true; return; }
      if (!r.deleted) {
        const known = snap.docs.get(r.id)?.kind, kind = known ?? (await decryptRow(r, false, current))?.kind;
        if (!current() || outbox.get(r.id) !== gone) return;
        // Capture correction (review finding 7, carried to option B): any kind whose times cannot show the deletion is newer
        // (not a timed kind: deleteByTime judged timed ones above) waits too; a relay job's terminal state is never overwritten.
        if (!kind || mergers.has(kind as Kind) || !timedKind(kind, r.workspace_id)) {
          if (gone.waitOn !== (r.updated_at ?? "")) console.warn(`vault: deletion ${r.id.slice(0, 8)} kept on this device; the server holds a newer copy, which stays`);
          gone.waitOn = r.updated_at ?? ""; delete gone.recheck; keepVersion(gone, "parked");
          changed = recordsNeedRebuild = true;
          return;
        }
      }
      if (!r.deleted) keepVersion(r, "superseded", "server");   // 1.93 Grace (K1): the live server copy this deletion now goes up over
      // 1.93 Grace: made on that copy now, so a wait or refusal mark set on the older one (a refused send read just before)
      // does not stay: the deletion is judged and goes up over this copy.
      const { waitOn: _w, recheck: _rc, ...made } = gone;
      outbox.set(r.id, { ...made, updated_at: r.updated_at });   // a newer copy taken meanwhile makes this update match nothing (conditional)
      if (_w !== undefined) changed = recordsNeedRebuild = true;   // it was shown waiting (the server's copy); now the deletion stands again
    });
    if (!current()) return null;
  }
  return changed;
}

/** Master 1.89 syncmerge (review High 1): sent copies whose conditional upload the server did not take. Its copy of each is
 *  read and settled as a download would be (takeServerRow: merged in the record's lane, the change now made on that copy,
 *  or dropped where a deletion stands), so the next upload goes up on it. Where the server still holds the very copy the
 *  send was made on, it was not taken for another reason (its rules refused it, or the record is not there for this
 *  login): that copy waits as a refused one does (core/refused.ts), never sent blind. A copy that a download merged
 *  meanwhile is left as it is (it goes up next). True when what is shown changed. */
// 1.93 Grace (the recovery gate's intermittent repeat download, review r1 should fix): one download per server version. The
// download and a refused send's reconciliation read could each find a version missing from the cache at the same moment and
// both download its sealed text; now a version already on its way is waited for instead of read again.
const versionReads = new Map<string, Promise<Row | undefined>>();
async function readVersionsOnce(stamps: { id: string; updated_at: string | null }[]): Promise<Map<string, Row>> {
  // Review round 2 (6): a failed read fails for every caller waiting on it, never an empty success (a download must not move
  // past content it did not receive).
  const out = new Map<string, Row>(), mine: { k: string; id: string; done: (r: Row | undefined) => void; fail: (e: unknown) => void }[] = [], waits: [string, Promise<Row | undefined>][] = [], ask: string[] = [];
  for (const t of stamps) {
    const k = `${t.id}@${t.updated_at ?? ""}`, p = versionReads.get(k);
    if (p) { waits.push([t.id, p]); continue; }
    let done!: (r: Row | undefined) => void, fail!: (e: unknown) => void;
    const pr = new Promise<Row | undefined>((r, j) => { done = r; fail = j; });
    pr.catch(() => {});   // the initiating caller throws for itself
    versionReads.set(k, pr);
    mine.push({ k, id: t.id, done, fail }); ask.push(t.id);
  }
  let err: unknown = null;
  try {
    if (ask.length) {
      const { data, error } = await sb.from("records").select("id, workspace_id, author_id, ct, deleted, updated_at").in("id", ask);
      if (error) throw error;
      for (const r of (data || []) as Row[]) out.set(r.id, r);
    }
  } catch (e) { err = e; }
  finally { for (const m of mine) { if (err) m.fail(err); else m.done(out.get(m.id)); versionReads.delete(m.k); } }
  if (err) throw err;
  for (const [id, p] of waits) { const r = await p; if (r) out.set(id, r); }
  return out;
}
async function settleStale(sent: Row[], current: () => boolean): Promise<boolean> {
  let changed = false;
  for (let i = 0; i < sent.length; i += 100) {
    const part = sent.slice(i, i + 100);
    // Egress incident (19 Dec 2026): the server's times first (no ciphertext). A copy this device already holds (the same
    // time) is never downloaded again; only a copy it has not seen is.
    const { data: st, error: se } = await sb.from("records").select("id, updated_at, deleted").in("id", part.map((r) => r.id));
    if (!current()) return changed;
    if (se) throw se;
    const stamps = new Map(((st || []) as Pick<Row, "id" | "updated_at" | "deleted">[]).map((r) => [r.id, r]));
    const held = (id: string) => { const h = rows.get(id), t = stamps.get(id); return h && t && h.updated_at === t.updated_at && h.deleted === t.deleted ? h : undefined; };
    const want = part.filter((s) => { const t = stamps.get(s.id), mine = outbox.get(s.id); return t && t.updated_at !== s.updated_at && mine?.updated_at !== t.updated_at && !held(s.id); }).map((s) => s.id);
    let server = new Map<string, Row>();
    if (want.length) {
      server = await readVersionsOnce(want.map((id) => ({ id, updated_at: stamps.get(id)!.updated_at })));
      if (!current()) return changed;
    }
    for (const s of part) {
      const t = stamps.get(s.id), mine = outbox.get(s.id);
      if (!t || t.updated_at === s.updated_at) { if (mine === s) refuseStale(s); if (mine) delete mine.recheck; continue; }
      if (mine && mine.updated_at === t.updated_at) { delete mine.recheck; continue; }   // already made on that copy (a download merged it)
      const r = server.get(s.id) ?? held(s.id);
      if (!r) continue;   // it moved again between the two reads: still to be read (recheck) before any send
      const step = await takeServerRow(r, current);
      if (step === null) return changed;
      if (step) changed = true;
      const now = outbox.get(s.id);
      if (now && !now.deleted && now.updated_at !== r.updated_at && rows.get(s.id) === r) { if (await rebaseHeld(r, current)) changed = true; if (!current()) return changed; }
      afterRead(r);
    }
  }
  return changed;
}
/** Egress incident (19 Dec 2026): the unsent change of a record whose server copy `r` this device already holds, still made
 *  on an older copy (a merge that ran earlier, or an older build, left it there). It is made on `r` only for a union kind
 *  (UNION_KINDS: merged with `r` again; a union merged twice adds nothing), and never over a deletion. Every other change
 *  waits on `r` (settleStale: waitOn), never sent over it. True when what is shown changed. */
async function rebaseHeld(r: Row, current: () => boolean): Promise<boolean> {
  const kind = snap.docs.get(r.id)?.kind;
  if (r.deleted || !kind || !UNION_KINDS.has(kind) || !mergers.has(kind)) return false;
  const before = outbox.get(r.id);
  await mergeInto(r, r, current);
  return outbox.get(r.id) !== before;
}
/** Egress incident r2: a refused copy whose server copy `r` was just read and settled: it may be sent again only when it is
 *  now made on `r`; otherwise it waits on `r` (kept encrypted, nothing sent) until the server's copy changes. */
function afterRead(r: Row) {
  const o = outbox.get(r.id);
  if (!o?.recheck) return;
  delete o.recheck;
  if (o.updated_at !== r.updated_at) { o.waitOn = r.updated_at ?? ""; keepVersion(o, "parked"); }   // 1.93 Grace kept versions
  else delete o.waitOn;
}
function refuseStale(row: Row) {
  const h = refusedAgain(held.get(row.id), { code: "42501", message: "Refused by the server" }, Date.now());
  held.set(row.id, h);
  console.warn(heldLog(row.id, h, Date.now()));
}

async function pullRecords(full: boolean, account: Meta, current: () => boolean): Promise<boolean> {
  let cursor = account.cursor;
  // One fixed window (5s overlap for rows committed out of order), totally ordered, ids and times only.
  const stamps = await listStamps(full || !cursor ? null : new Date(Date.parse(cursor) - 5000).toISOString(), current);
  if (!current()) return false;
  const want = stamps.filter((s) => { const o = rows.get(s.id); return !o || o.updated_at !== s.updated_at || o.deleted !== s.deleted; });
  let changed = false;
  for (let i = 0; i < want.length; i += 100) {
    const got = await readVersionsOnce(want.slice(i, i + 100));
    if (!current()) return false;
    for (const r of got.values()) {
      const step = await takeServerRow(r, current);
      if (step === null) return false;
      if (step) changed = true;
      afterRead(r);   // egress incident r2: a refused copy read here is settled the same way as in settleStale
    }
  }
  for (const s of stamps) if (s.updated_at && (!cursor || s.updated_at > cursor)) cursor = s.updated_at;
  if (cursor) fieldClock.seen(Date.parse(cursor));   // Master 1.89 syncmerge: the server's time is at least this
  if (full) {
    // Rows removed on the server (an owner hard delete) leave this device too.
    const live = new Set(stamps.map((s) => s.id));
    for (const id of [...rows.keys()]) if (!live.has(id) && !outbox.has(id)) { rows.delete(id); changed = recordsNeedRebuild = true; }
    lastResync = Date.now();
  }
  account.cursor = cursor;
  return changed;
}

/** The server has a newer copy of a record this device has not sent yet: merge the two into the unsent one.
 *  `base`: the server's copy this device had before (the one its change was made on). A kind with its own merger uses
 *  it; every other kind keeps what this device changed since `base` and takes the rest from the server (Master 1.74,
 *  core/keepedits.ts mergeStale). It used to send its whole copy, which put back everything the other device changed. */
async function mergeInto(remote: Row, base: Row | undefined, active: () => boolean) {
  const current = () => active() && rows.get(remote.id) === base;
  // Break-it 1.74: in the record's own lane, so a put of it never overlaps a merge (a put that picked its copy before the
  // merge landed wrote its unmerged copy over it, and no later download merged it again: the other device's change was
  // gone with the next send).
  await putLane.run(remote.id, async () => {
    if (!current()) return;
    try {
      const mine = outbox.get(remote.id);
      if (!mine || mine.deleted || mine.ct === remote.ct) return;
      const inDoubt = [...(mine.sent ?? [])];   // copied now: an answer landing meanwhile never changes what this merge uses
      const own = inDoubt.includes(remote.ct) || !!mine.past?.includes(remote.ct);   // settled sends: only known, never merged from
      const a = await decryptRow(mine, false, current);
      if (!current() || !a) return;
      const fn = mergers.get(a.kind);
      // This device's own earlier send, whose answer was lost: what is unsent now was made on top of it. Never merged
      // (that would bring back what was changed since); it is the copy the unsent one is made on now.
      if ((!fn || a.kind === "settings") && own) {
        if (outbox.get(remote.id) === mine) outbox.set(a.id, { ...mine, updated_at: remote.updated_at, ...sentAfterOwn(mine, remote.ct) });
        return;
      }
      const b = await decryptRow(remote, false, current);
      if (!current() || !b || a.kind !== b.kind) return;
      let data: unknown;
      let merged: Times | null = null;   // Master 1.89 syncmerge: the merged copy's change times
      const seen: string[] = [];   // sends the server's copy shows arrived (core/keepedits.ts landedIn)
      if (fn) {
        const old = a.kind === "settings" && base && !base.deleted ? await decryptRow(base, false, current) : undefined;
        if (!current()) return;
        data = fn(a.data, b.data, old?.kind === a.kind ? old.data : undefined);
      }
      else {
        if (!checksFirst(a.kind) || !base || base.deleted) return;   // no copy it was made on: as before (it waits: settleStale waitOn)
        const o = await decryptRow(base, false, current);
        if (!current() || !o || o.kind !== a.kind) return;
        // A send of this device still in doubt (its answer was lost) may be what the server built on: start from it there.
        const sent: unknown[] = [];
        for (const ct of inDoubt) {
          const x = await decryptRow({ ...mine, ct }, false, current);
          if (!current()) return;
          if (x && x.kind === a.kind) { sent.push(x.data); if (landedIn(o.data, x.data, b.data)) seen.push(ct); }
        }
        if (timedKind(a.kind, a.ws)) {
          const start = sent.length ? inDoubtBase(o.data, sent, b.data) : o.data;
          // Master 1.89 syncmerge (core/fieldtimes.ts): what both changed goes to the newer change, where both copies carry a
          // time for it; anything else is the 1.88 merge. This device's times count to now, the server's to its upload.
          await timesReady();
          if (!current()) return;
          // Where the start is the server's value because one of this device's own sends landed there (inDoubtBase), its
          // time is the server's too: that value is this device's own earlier one, never another device's change.
          const from: Copy = { data: o.data, times: timesOf(o.data) }, theirs: Copy = { data: b.data, times: timesOf(b.data), cap: uploadCap(remote) };
          const m = safely(() => mergeTimed(a.kind, { data: start, times: sent.length ? landedTimes(from, start, theirs) : from.times }, { data: a.data, times: timesOf(a.data), cap: fieldClock.cap() },
            theirs, floorOf(base.updated_at), ftDevice));
          // Every change this device made lost to a newer one and no send is in doubt: the server's copy is the result,
          // so nothing is sent (it used to go up again as it was).
          if (m?.byTime && m.nothingMine && !mine.sent?.length) {
            if (outbox.get(remote.id) !== mine) return;
            keepVersion(mine, "superseded");   // 1.93 Grace: every change of it lost to newer ones
            outbox.delete(remote.id); held.delete(remote.id); recordsNeedRebuild = true;
            const cur = writes.busyWith(a.id) ? undefined : snap.docs.get(a.id);
            if (cur) { const docsMap = new Map(snap.docs); docsMap.set(a.id, { ...b, pending: false }); emit({ docs: docsMap, pendingCount: outbox.size }); }
            return;
          }
          if (m) { data = m.data; merged = m.times; } else data = mergeRecordEdit(a.kind, start, a.data, b.data);
        }
        else data = mergeRecordEdit(a.kind, sent.length ? inDoubtBase(o.data, sent, b.data) : o.data, a.data, b.data);
      }
      const key = a.ws ? WKS.get(a.ws) : VK;
      if (!key) return;
      if (a.kind === "todo") data = writeDailyPriority(data);
      if (merged) setTimes(data, merged);
      const ct = await C.encryptJson(key, { kind: a.kind, data: merged ? joinTimes(data, merged, ftDevice) : data }, C.aad.record(a.id, a.ws));
      if (!current() || outbox.get(remote.id) !== mine) return;
      // Egress incident (19 Dec 2026): a union kind's merged copy holds all of the server's copy, so it is made on it: its exact
      // time, as the server printed it. It used to keep the old time, and every flush sent the same conditional update (never
      // matched) and read the server's copy again, thousands of times an hour. Any other merger kind is as before (settleStale
      // then parks it on that copy: waitOn).
      // 1.93 Grace kept versions: the copy before the merge, for every merger (a union too may trim or replace content), and
      // for a union the server copy it goes up over.
      if (fn && a.kind !== "settings" && ct !== mine.ct) keepVersion(mine, "superseded");
      if (fn && a.kind !== "settings" && UNION_KINDS.has(a.kind) && ct !== remote.ct) keepVersion(remote, "superseded", "server");
      if (fn && a.kind !== "settings") { outbox.set(a.id, UNION_KINDS.has(a.kind) ? { ...mine, ct, updated_at: remote.updated_at } : { ...mine, ct }); return; }
      // Now made on the server's copy: the next newer copy merges against this one. Break-it 1.74: the sends in doubt stay
      // known (one may still be on its way and land after this copy; it comes down later as this device's own, never as
      // another device's copy that would bring back the old values the server's copy changed). Round 2: one this copy shows
      // arrived is known only (past), never a later merge's start (a field another device set back to a value it held
      // looked like this device's own send, and that change was undone).
      if (ct !== mine.ct) keepVersion(mine, "superseded");   // 1.93 Grace: the copy before the merge
      if (ct !== remote.ct) keepVersion(remote, "superseded", "server");   // and the server copy the merged one goes up over
      outbox.set(a.id, { ...mine, ct, updated_at: remote.updated_at, ...sentAfterMerge(mine, seen) });
      const cur = writes.busyWith(a.id) ? undefined : snap.docs.get(a.id);   // a write on its way merges it itself (put)
      if (cur) { const docsMap = new Map(snap.docs); docsMap.set(a.id, { ...cur, data, updatedAt: remote.updated_at, pending: true }); emit({ docs: docsMap }); }
    } catch { /* leave the unsent copy as it is */ }
    finally {
      // Keep the old base if a replacement pull interrupted the merge. It still needs to reconcile this row.
      if (current()) rows.set(remote.id, remote);
    }
  });
}

// ---------- Master 1.89 syncmerge: the newest edit wins (core/fieldtimes.ts) ----------
// Wired above in decryptRow (openTimes), put (timeEdit, mergeTimed), remove (tombstone), flush (noteUpload), pullRecords
// (deleteByTime) and mergeInto (mergeTimed). Nothing here signs in, talks to Realtime or reports link health.
const fieldClock = new SyncClock();
/** Master 1.89 taps189 fix2 (Astra M6): a moment this device's own clock gave earlier (a phone notification tap), on the clock
 *  every change time uses: held to the server's time by the same anchor, never more than a day back. Taken ONCE per tap
 *  (src/phonetaps.ts), so the check that a later change wins and the write compare the same value. */
export function serverTime(deviceMs: number): number {
  return fieldClock.now() - Math.min(FLOOR_MS, Math.max(0, Date.now() - deviceMs));
}
let ftDevice = "";
let ftReady: Promise<void> | null = null;
let ftSavedAt = 0;
const FT_KEY = "fieldtimes";
/** The cts of the deletions a person made (this device's unsent ones and the ones downloaded), known once opened. */
const personDeletes = new Set<string>();
/** Master 1.91 r2 (review 7): this device's removals of one version of a record (remove `seen`): one stands only over that version. */
const versionDeletes = new Set<string>();
/** Review L3: the store has not answered yet (a slow first read): the id in use is for this run only and nothing is
 *  written, so a stored id and clock are never replaced by a guess. */
let ftWaiting = false;
/** This device's id and what it knows of the server's time, kept on the device (not per account, never sent anywhere
 *  but inside encrypted records). Read once; a store that does not answer in time gives an id for this run only, and
 *  what it answers later is taken then (review L3: a slow read used to write a new id over the stored one, with no clock). */
function timesReady(): Promise<void> {
  return ftReady ??= (async () => {
    type Saved = { dev?: unknown; clock?: unknown } | undefined;
    const take = (got: Saved) => {
      if (typeof got?.dev === "string" && /^[a-z0-9]{6,20}$/.test(got.dev)) ftDevice = got.dev;
      if (got?.clock && fieldClock.dump() === null) fieldClock.load(got.clock);
    };
    const LATE = Symbol("late");
    let read: Promise<Saved> | null = null;
    try {
      read = idb().then((db) => new Promise<Saved>((res, rej) => { const q = db.transaction("kv").objectStore("kv").get(FT_KEY); q.onsuccess = () => res(q.result as Saved); q.onerror = () => rej(q.error); }));
      const got = await Promise.race([read, new Promise<typeof LATE>((res) => setTimeout(() => res(LATE), 1500))]);
      if (got === LATE) {
        ftDevice = newDeviceId();
        ftWaiting = true;
        void read.then((late) => { ftWaiting = false; const stored = typeof late?.dev === "string"; take(late); if (!stored) saveTimes(true); }, () => { ftWaiting = false; });
        return;
      }
      take(got);
    } catch { /* no store: an id for this run */ }
    if (!ftDevice) { ftDevice = newDeviceId(); saveTimes(true); }
  })();
}
function saveTimes(now = false) {
  if (!ftDevice || ftWaiting || (!now && Date.now() - ftSavedAt < 60_000 && Date.now() >= ftSavedAt)) return;
  ftSavedAt = Date.now();
  const val = { dev: ftDevice, clock: fieldClock.dump() };
  void idb().then((db) => { db.transaction("kv", "readwrite").objectStore("kv").put(val, FT_KEY); }).catch(() => {});
}
/** The answer to an upload carries the server's own time for it. */
function noteUpload(list: { updated_at: string | null }[]) {
  let newest = 0;
  for (const r of list) { const t = r.updated_at ? Date.parse(r.updated_at) : NaN; if (t > newest) newest = t; }
  if (!newest) return;
  fieldClock.took(newest);
  saveTimes();
}
/** No time in a copy the server holds counts as later than this (it was written before the server took it). */
const uploadCap = (r: Row): number | undefined => { const t = r.updated_at ? Date.parse(r.updated_at) : NaN; return Number.isFinite(t) ? t + SKEW_MS : undefined; };
/** No change made since the copy the server took at `at` counts as older than this. */
const floorOf = (at: string | null): number | undefined => { const t = at ? Date.parse(at) : NaN; return Number.isFinite(t) ? t - FLOOR_MS : undefined; };
/** The change times must never cost a record or an edit: if this code throws, the caller goes on as 1.88 would (the
 *  record opens as it is stored, the edit is saved and merged without times). */
function safely<T>(f: () => T): T | null {
  try { return f(); } catch (e) { console.warn(`vault: change times skipped (${String((e as Error)?.message || e).slice(0, 120)})`); return null; }
}
/** decryptRow: a timed record's change times leave its data (the app never sees them); a person's delete is noted. */
function openTimes<P extends { kind: Kind; data: unknown }>(r: Row, p: P): P {
  void timesReady();
  return safely(() => {
    if ((p.kind as string) === "_deleted") {
      if (r.workspace_id === null && deleteTime(p)) personDeletes.add(r.ct);
      if ((p as { ver?: unknown }).ver === 1) versionDeletes.add(r.ct);   // Master 1.91 r2 (review 7)
      return p;
    }
    if (!timedKind(p.kind, r.workspace_id)) return p;
    const s = splitTimes(p.data);
    if (!s.times) return p;
    setTimes(s.data, s.times);
    return { ...p, data: s.data };
  }) ?? p;
}
/** put: the times of an edit made at `at` on the copy on screen (`existing`; none: new here, or `back` after a delete;
 *  `reset`: a Reset's change, made at `reset.made` and belonging to `at`). */
async function timeEdit(existing: Doc | undefined, data: unknown, at: number, back: boolean, reset?: { made: number }): Promise<Times> {
  await timesReady();
  const times = stampEdit(existing ? { data: existing.data, times: timesOf(existing.data) } : null, data, at, back, reset);
  setTimes(data, times);
  return times;
}
/** A person's delete in a deletion's sealed copy, or null (Master's own delete, an older build's, or not readable now). */
async function openDelete(r: Row): Promise<{ at: number; d: string } | null> {
  const key = r.workspace_id ? WKS.get(r.workspace_id) : VK;
  if (!key || !r.deleted) return null;
  try { return deleteTime(await C.decryptJson<unknown>(key, r.ct, C.aad.record(r.id, r.workspace_id))); } catch { return null; }
}
/**
 * pullRecords: the server's copy `remote` of a record this device has an unsent change of, where one of the two is a
 * deletion and the other an edit. `base`: the server's copy this device had (the one its change was made on). True when
 * the edit is the newer one and this settled it: this device's unsent edit stays and will go up over the deletion (the
 * record comes back everywhere with that edit), or this device's unsent delete is dropped and the server's edited copy
 * is taken. False for everything else (the delete is newer or as new, a time is missing on either side, Master made the
 * delete itself): the caller goes on exactly as 1.88 did, where the delete wins.
 */
async function deleteByTime(remote: Row, base: Row | undefined, active: () => boolean): Promise<boolean> {
  const fits = (m: Row | undefined): m is Row => !!m && m.deleted !== remote.deleted && m.updated_at !== null && m.updated_at !== remote.updated_at
    && !!base && !base.deleted && base.updated_at === m.updated_at && remote.workspace_id === null && (remote.deleted || personDeletes.has(m.ct));
  if (!fits(outbox.get(remote.id))) return false;
  await timesReady();
  let settled = false;
  // In the record's own lane, as a merge is: a put or a delete of it never overlaps this.
  await putLane.run(remote.id, async () => {
    const mine = outbox.get(remote.id);
    const current = () => active() && rows.get(remote.id) === base && outbox.get(remote.id) === mine;
    if (!fits(mine) || !base || !current()) return;
    try {
      const o = await decryptRow(base, false, current);
      if (!current() || !o || !timedKind(o.kind, o.ws)) return;
      const floor = floorOf(base.updated_at), from: Copy = { data: o.data, times: timesOf(o.data) };
      if (remote.deleted) {
        // Another device deleted it; this device edited it meanwhile.
        const gone = await openDelete(remote);
        if (!current() || !gone) return;
        const a = await decryptRow(mine, false, current);
        if (!current() || !a || a.kind !== o.kind) return;
        if (!editNewerThanDelete(from, { data: a.data, times: timesOf(a.data), cap: fieldClock.cap() }, { at: gone.at, cap: uploadCap(remote) }, floor)) return;
        outbox.set(remote.id, { ...mine, updated_at: remote.updated_at });   // now made on the deletion: it goes up over it
      } else {
        // This device deleted it; another device edited it meanwhile.
        const gone = await openDelete(mine);
        if (!current() || !gone) return;
        const b = await decryptRow(remote, false, current);
        if (!current() || !b || b.kind !== o.kind) return;
        if (!editNewerThanDelete(from, { data: b.data, times: timesOf(b.data), cap: uploadCap(remote) }, { at: gone.at, cap: fieldClock.cap() }, floor)) return;
        keepVersion(mine, "superseded");   // 1.93 Grace: this device's deletion, the other device's edit is newer
        outbox.delete(remote.id); held.delete(remote.id); personDeletes.delete(mine.ct);
      }
      rows.set(remote.id, remote);
      settled = true;
    } catch { /* not judged: the 1.88 path decides */ }
  });
  return settled;
}

// ---------- Master 1.89 import189: a backup adds only what the server never had ----------
// localfirst.ts importBackup asks importCheck which records it may add and adds each with addFromBackup. Such a record is
// the backup's copy (IMPORT_BASE), so it goes up insert only (flush) and every conflict with the server is decided in
// one place, settleImport, by the merge every change goes through (core/fieldtimes.ts). No flag rides on the outbox.

/** Of a backup's records missing from this list, the ones it may add: no copy and no deletion of the id on this device (a
 *  deletion waiting to go up included), and none on the server, asked now for ids only (100 a request). `known`: those
 *  the server has (a live record or a deletion marker). Throws the existing words when it cannot be asked. */
export async function importCheck(ids: string[], current: () => boolean): Promise<{ add: Set<string>; known: Set<string> }> {
  const changed = () => { if (!current()) throw new Error("Vault changed."); };
  changed();
  const known = new Set(ids.filter((id) => rows.has(id)));
  const ask = [...new Set(ids.filter((id) => !rows.has(id) && !outbox.has(id) && !snap.docs.has(id)))];
  if (ask.length) {
    if (!navigator.onLine) throw new Error("Offline");
    const s = await ensureSession();
    changed();
    if (s !== "ok") throw new Error(s === "offline" ? "Offline" : SIGNED_OUT);
    for (let i = 0; i < ask.length; i += 100) {
      const { data, error } = await sb.from("records").select("id").in("id", ask.slice(i, i + 100));
      changed();
      if (error) throw isNetworkError(error) ? new Error("Offline") : error;
      for (const r of (data || []) as { id: string }[]) known.add(r.id);
    }
  }
  return { add: new Set(ask.filter((id) => !known.has(id))), known };
}

/** Adds a backup's record to this owner vault as the backup's copy (IMPORT_BASE): in the record's own lane, and only if
 *  nothing of that id is on this device by then. False: nothing was written. */
export async function addFromBackup(kind: Kind, data: unknown, id: string, current: () => boolean): Promise<boolean> {
  const owner = meta;
  const ok = () => current() && !!owner && meta === owner && !shut.has(owner) && snap.status === "unlocked" && !owner.local
    && !snap.docs.has(id) && !rows.has(id) && !outbox.has(id) && !writes.busyWith(id);
  if (!ok() || !VK) return false;
  if (!OWNER_KINDS.has(kind) && !(kind === "doc" || (kind === "project" && !!(data as { clientWs?: string })?.clientWs))) return false;   // as put: no workspace
  const added = await track(putLane.run(id, async () => {
    if (!ok() || !VK) return false;
    const out = kind === "todo" ? writeDailyPriority(data) : data;
    // A new record carries no change time (core/fieldtimes.ts): every change made on it, here or elsewhere, is newer.
    const times = timedKind(kind, null) ? await timeEdit(undefined, out, fieldClock.now(), false).catch(() => null) : null;
    const ct = await C.encryptJson(VK, { kind, data: times ? joinTimes(out, times, ftDevice) : out }, C.aad.record(id, null));
    if (!ok()) return false;
    const row: Row = { id, workspace_id: null, author_id: owner!.userId, ct, deleted: false, updated_at: IMPORT_BASE };
    rows.set(id, row);   // the copy a change of it is made on, until the server's copy replaces it
    outbox.set(id, { ...row });
    const docsMap = new Map(snap.docs);
    docsMap.set(id, { id, ws: null, kind, data: out, author: row.author_id, updatedAt: null, pending: true });
    emit({ docs: docsMap, pendingCount: outbox.size });
    return true;
  }));
  if (!added || !current()) return added;
  await persist(owner!.userId, current);
  scheduleFlush();
  return true;
}

/** Master 1.89 import189 (review 2, Medium 3): records of a backup that this account already has, with their sealed change
 *  times (core/backup.ts newerInBackup). Each is compared with the live server record, asked now: where the backup's
 *  times prove a field newer, that field goes up as an ordinary change made on the server's copy, carrying the backup's
 *  time (so a later change on another device still wins over it). A deletion there stands; a record with a change still
 *  waiting here, or none on the server, stays as it is. Returns the ids it changed. */
export async function importNewer(list: { id: string; kind: string; data: unknown; times: Times | null }[], current: () => boolean): Promise<Set<string>> {
  const done = new Set<string>(), owner = meta;
  const want = new Map(list.filter((r) => timedKind(r.kind, null) && r.times?.ok && Object.keys(r.times.t).length && !outbox.has(r.id)).map((r) => [r.id, r]));
  if (!want.size || !owner || owner.local) return done;
  const ok = (id: string) => current() && meta === owner && !shut.has(owner) && !outbox.has(id) && !writes.busyWith(id);
  if (await ensureSession() !== "ok" || !current()) return done;
  await timesReady();
  const ids = [...want.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb.from("records").select("id, workspace_id, author_id, ct, deleted, updated_at").in("id", ids.slice(i, i + 100));
    if (!current()) return done;
    if (error) throw error;
    for (const r of (data || []) as Row[]) {
      const f = want.get(r.id);
      if (!f || r.deleted || r.workspace_id !== null || !r.updated_at) continue;   // a deletion stands
      await putLane.run(r.id, async () => {
        if (!ok(r.id) || !VK) return;
        const b = await decryptRow(r, false, current);
        if (!b || b.kind !== f.kind || !ok(r.id)) return;
        const m = newerInBackup(f, { data: b.data, times: timesOf(b.data), at: Date.parse(r.updated_at!) }, fieldClock.cap() ?? fieldClock.now() + SKEW_MS);
        if (!m) return;
        const out = f.kind === "todo" ? writeDailyPriority(m.data) : m.data;
        setTimes(out, m.times);
        const ct = await C.encryptJson(VK, { kind: f.kind, data: joinTimes(out, m.times, ftDevice) }, C.aad.record(r.id, null));
        if (!ok(r.id)) return;
        rows.set(r.id, r);   // the server's copy this change is made on (as a download of it would)
        outbox.set(r.id, { id: r.id, workspace_id: null, author_id: r.author_id, ct, deleted: false, updated_at: r.updated_at });
        const docsMap = new Map(snap.docs);
        docsMap.set(r.id, { id: r.id, ws: null, kind: f.kind as Kind, data: out, author: r.author_id, updatedAt: r.updated_at, pending: true });
        emit({ docs: docsMap, pendingCount: outbox.size });
        done.add(r.id);
      });
    }
  }
  if (done.size && current()) { await persist(owner.userId, current); scheduleFlush(); }
  return done;
}

/**
 * The server holds `remote` (a copy or a deletion marker) of a record a backup added here that has not gone up (a
 * download brought it, or the insert only upload was declined). The backup's copy is older than anything there, so the
 * server's copy stands, a deletion included. What the person changed in the imported copy meanwhile is kept as any
 * change is (editedImport). Decided in the record's own lane and applied in one step, only to the entry it looked at
 * and only while no write of the record is on its way (a newer change is decided the next time, by itself).
 */
async function settleImport(remote: Row, active: () => boolean): Promise<void> {
  const id = remote.id;
  await putLane.run(id, async () => {
    const mine = outbox.get(id), base = rows.get(id);
    const current = () => active() && outbox.get(id) === mine && rows.get(id) === base && !writes.busyWith(id);
    if (!mine || mine.updated_at !== IMPORT_BASE || !current()) return;
    if (mine.waitOn !== undefined && mine.waitOn === (remote.updated_at ?? "")) return;   // capture correction: still waiting on this very copy
    let keep: Row | null | "park" = null;   // what still goes up, made on the server's copy; null: the server's copy stands; park: waits on it
    try {
      if (mine.ct === remote.ct) keep = null;   // its own upload landed (the answer was lost)
      else if (mine.sent?.includes(remote.ct)) keep = { ...mine, updated_at: remote.updated_at, ...sentAfterOwn(mine, remote.ct) };   // an earlier copy of its own landed
      else if (base?.updated_at === IMPORT_BASE && base.ct !== mine.ct) keep = await editedImport(mine, base, remote, current);
      // Capture correction: an imported deletion that already waited (its base is a server copy now, set when it parked) waits
      // again on the server's newer copy: no time shows it newer.
      else if (mine.deleted && !remote.deleted && !!base && base.updated_at !== IMPORT_BASE) keep = "park";
    } catch { return; }   // not decided now: the next upload tries again
    if (!current()) return;
    if (keep === "park") {
      // Waits on the server's copy (sending nothing) until that copy changes; the server's copy is shown.
      mine.waitOn = remote.updated_at ?? ""; delete mine.recheck; keepVersion(mine, "parked");
      rows.set(id, remote);
      recordsNeedRebuild = true;
      const s0 = await decryptRow(remote, false, current);
      const docsMap = new Map(snap.docs);
      if (s0) docsMap.set(id, { ...s0, pending: true }); else docsMap.delete(id);
      emit({ docs: docsMap, pendingCount: outbox.size });
      return;
    }
    const shown = await decryptRow(keep ?? remote, false, current);   // null for a deletion
    if (!current()) return;
    if (mine.ct !== remote.ct && (!keep || keep.ct !== mine.ct)) keepVersion(mine, "superseded");   // 1.93 Grace: the imported copy the server's stands over
    if (keep && !keep.deleted && keep.ct !== remote.ct && !remote.deleted) keepVersion(remote, "superseded", "server");   // and the server copy a merge goes up over
    if (keep) outbox.set(id, keep); else { outbox.delete(id); held.delete(id); }
    rows.set(id, remote);
    recordsNeedRebuild = true;
    const docsMap = new Map(snap.docs);
    if (shown) docsMap.set(id, { ...shown, pending: !!keep }); else docsMap.delete(id);
    emit({ docs: docsMap, pendingCount: outbox.size });
  });
}
/** settleImport: the person changed the imported copy (`mine`, made on the backup's copy `base`) before the server's copy
 *  `remote` was known here. Returns what goes up over it, made on it, or null when nothing of the person's is newer: both
 *  copies are merged field by field from the backup's copy (as mergeInto), and a deletion against an edit goes by when
 *  each was made, the deletion winning without a person's time on it (as deleteByTime). */
async function editedImport(mine: Row, base: Row, remote: Row, current: () => boolean): Promise<Row | null | "park"> {
  await timesReady();
  const o = await decryptRow(base, false, current);
  if (!current() || !o) throw new Error("not readable");
  const from: Copy = { data: o.data, times: timesOf(o.data) };
  const up = (ct: string): Row => ({ id: mine.id, workspace_id: mine.workspace_id, author_id: mine.author_id, ct, deleted: mine.deleted, updated_at: remote.updated_at });
  if (mine.deleted && remote.deleted) return null;
  const a = mine.deleted ? null : await decryptRow(mine, false, current), b = remote.deleted ? null : await decryptRow(remote, false, current);
  if (!current() || (!mine.deleted && !a) || (!remote.deleted && !b) || (a ?? b)!.kind !== o.kind) throw new Error("not readable");
  if (mine.deleted || remote.deleted) {
    const gone = await openDelete(mine.deleted ? mine : remote);
    if (!current()) throw new Error("not readable");
    const edit = a ? { data: a.data, times: timesOf(a.data), cap: fieldClock.cap() } : { data: b!.data, times: timesOf(b!.data), cap: uploadCap(remote) };
    // Capture correction (review finding 1): this device's deletion of an imported copy with no time on it never goes up over
    // the server's live copy (it waits on it); only a timed deletion shown newer than the edit does.
    if (mine.deleted && !remote.deleted && !gone) return "park";
    const editWins = !!gone && safely(() => editNewerThanDelete(from, edit, { at: gone.at, cap: mine.deleted ? fieldClock.cap() : uploadCap(remote) }, undefined)) === true;
    return mine.deleted === editWins ? null : up(mine.ct);   // the person's deletion over an older edit, or their newer edit over a deletion
  }
  const kind = o.kind, fn = mergers.get(kind);
  if (fn && kind !== "settings" && !UNION_KINDS.has(kind)) return "park";   // review finding 1: a merger that can drop content never replaces the server's copy
  let data: unknown, times: Times | null = null;
  if (fn) data = fn(a!.data, b!.data, kind === "settings" ? o.data : undefined);
  else {
    const m = timedKind(kind, null) ? safely(() => mergeTimed(kind, from, { data: a!.data, times: timesOf(a!.data), cap: fieldClock.cap() }, { data: b!.data, times: timesOf(b!.data), cap: uploadCap(remote) }, undefined, ftDevice)) : null;
    if (m?.byTime && m.nothingMine) return null;
    if (m) { data = m.data; times = m.times; } else data = mergeRecordEdit(kind, o.data, a!.data, b!.data);
  }
  if (kind === "todo") data = writeDailyPriority(data);
  if (times) setTimes(data, times);
  return up(await C.encryptJson(VK!, { kind, data: times ? joinTimes(data, times, ftDevice) : data }, C.aad.record(mine.id, null)));
}
/** flush: the server declined these backup records (it holds those ids): its copies, each decided by settleImport. */
async function settleDeclined(ids: string[], current: () => boolean): Promise<void> {
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb.from("records").select("id, workspace_id, author_id, ct, deleted, updated_at").in("id", ids.slice(i, i + 100));
    if (!current()) return;
    if (error) throw error;
    for (const r of (data || []) as Row[]) { await settleImport(r, current); if (!current()) return; }
  }
}

type PullRun = {
  account: Meta;
  startedAt: number;
  readyAt: number | null;   // ciphertext and pending writes reconciled, safe to send
  snapshotReady: boolean;  // decrypted documents published, safe for task readers
  beforeInbox: Promise<void>;
  running: boolean;
  readingInbox?: boolean;
  reportsSync?: boolean;
  done: Promise<void>;
};
let latestPull: PullRun | null = null;
const accountPull = () => latestPull?.account === meta ? latestPull : null;
/** A send after going offline has to check records even if they were recently confirmed before disconnect. */
function invalidateRecordRead() {
  const active = accountPull();
  if (!active) return;
  if (active.readingInbox) inboxRetry = true;
  if (active.running) latestPull = null;
  else active.readyAt = null;
}
let freshTimer: number | null = null;
/** A change held by the flush gate above: tried again shortly (the download it waits for brings the server's copy in). */
function flushWhenFresh() {
  if (freshTimer) return;
  freshTimer = window.setTimeout(() => { freshTimer = null; void flush(); }, accountPull()?.running ? 1500 : 10_000);
}
const pullStuck = (run: PullRun) => Date.now() - run.startedAt >= STUCK_MS;
/** Join the current account's download, or start a replacement if it is stuck. Only the current run can publish. */
function pull(refresh = false): PullRun | null {
  if (localMode()) return null;   // 1.93 Grace
  if (!meta || meta.local || !navigator.onLine) return null;
  const active = accountPull();
  if (!refresh && active?.running && !pullStuck(active)) return active;
  if (active?.readingInbox) inboxRetry = true;
  let finishBeforeInbox!: () => void;
  const beforeInbox = new Promise<void>((resolve) => { finishBeforeInbox = resolve; });
  const run: PullRun = { account: meta, startedAt: Date.now(), readyAt: null, snapshotReady: false, beforeInbox,
    running: true, reportsSync: active?.running && active.reportsSync, done: Promise.resolve() };
  latestPull = run;
  lastPull = run.startedAt;
  run.done = pullNow(run, finishBeforeInbox);
  return run;
}
/** True until the latest pull has published its task snapshot. Local vaults have only one copy. */
export function syncStale(): boolean {
  if (!meta || meta.local) return false;
  return !accountPull()?.snapshotReady;
}
/** Wait for a published snapshot. A max age of zero asks the server again even if a previous pull just finished. */
export async function freshCopy(maxAge = 30_000, timeout = 15_000, opts: { background?: boolean } = {}): Promise<boolean> {
  if (!meta || meta.local) return true;
  // Egress r3 (review r2 blocker 3): an automatic check (the carry look) sends nothing while the background loops are paused;
  // the probe owns the network until the service answers.
  if (opts.background && loopPause.paused()) return false;
  const account = meta, recent = accountPull();
  if (maxAge > 0 && recent?.snapshotReady && recent.readyAt !== null && Date.now() - recent.readyAt <= maxAge) return true;
  const requested = pull(maxAge === 0);
  if (!requested) {
    if (maxAge === 0) invalidateRecordRead();
    return false;
  }
  let t = 0;
  await Promise.race([requested.beforeInbox, new Promise<void>((r) => { t = window.setTimeout(r, timeout); })]);
  window.clearTimeout(t);
  if (meta === account && maxAge === 0 && !navigator.onLine) {
    invalidateRecordRead();
    return false;
  }
  return meta === account && !syncStale();
}
/** Egress r3 (review r2 blocker 1): the server's own copy of a record as this device last read it (its authoritative state,
 *  whatever this device holds unsent), and `settled`: this device has nothing of it waiting to go up (no unsent, refused,
 *  parked or in doubt change). For a consumer that must act only on what the server confirmed (the reply relay's handover),
 *  never on a local snapshot. null: no live server copy here. */
export async function serverCopy(id: string): Promise<{ kind: string; data: unknown; settled: boolean } | null> {
  const owner = meta, r = rows.get(id);
  if (!owner || owner.local || !r || r.deleted) return null;
  const d = await decryptRow(r, false, () => meta === owner && rows.get(id) === r);
  if (!d || meta !== owner || rows.get(id) !== r) return null;
  return { kind: d.kind, data: d.data, settled: !outbox.has(id) && !writes.busyWith(id) };
}
/** Closeout (review r3, 4): serverCopy, but only after a fresh read of the server's time for this record (no ciphertext) shows
 *  the server still holds the very copy this device holds. null when that read fails or has no answer (offline), when the
 *  server's copy moved on (another Mac's claim or send), or while the background loops are paused. */
export async function freshServerCopy(id: string): Promise<{ kind: string; data: unknown; settled: boolean } | null> {
  const owner = meta, r = rows.get(id);
  if (!owner || owner.local || !r || r.deleted || loopPause.paused()) return null;
  try {
    const { data, error } = await sb.from("records").select("id, updated_at, deleted").eq("id", id).maybeSingle();
    const t = data as { updated_at?: string | null; deleted?: boolean } | null;
    if (error || !t || meta !== owner || t.deleted || t.updated_at !== r.updated_at || rows.get(id) !== r) return null;
  } catch { return null; }
  return serverCopy(id);
}
// ---------- 1.93 Grace: the Kept versions screen's engine (design sections 3, R4, R5, R8) ----------
const kGone = (login: string, userId: string, x: { id: string; ct: string }) => `${login}:${userId}:kept:gone:${x.id}:${ctHash(x.ct)}`;
const kMigrate = (login: string, userId: string, src: string) => `${login}:${userId}:kept:migrate:${src}`;
type GoneMark = { v: 1; userId: string; items: { ws: string | null; ct: string; deleted: boolean }[] };
const isGone = (mark: unknown, userId: string, x: KeptVersion) => {
  const m = mark as GoneMark | undefined;
  return !!m && m.v === 1 && m.userId === userId && Array.isArray(m.items) && m.items.some((g) => g.ct === x.ct && g.ws === x.ws && g.deleted === x.deleted);
};
/** One kept version as the screen sees it: where it is stored, its plaintext metadata and, opened on this device, its kind
 *  and data (null when this device cannot open it). Never sent anywhere. */
export interface KeptView {
  key: string; id: string; ws: string | null; why: KeptWhy; src: KeptSrc; at: number; deleted: boolean; base: string | null;
  kind: string | null; data: unknown; readable: boolean;
  /** The sealed text: this page only (the screen's rows never carry it). */
  ct: string;
}
/** Web review r1 finding 6: one key per version, also inside an earlier single value (its store key, then the identity). */
const versionKey = (store: string, x: KeptVersion) => `${store}#${x.id}:${ctHash(x.ct)}:${x.deleted ? 1 : 0}:${x.ws ?? ""}`;
/** Every kept version of the open account, from the store and from earlier test builds' layouts not moved yet, read in one
 *  transaction, each version once, removed ones (exact identity) never. */
export async function keptVersions(): Promise<KeptView[]> {
  const m = meta;
  if (!m || m.local) return [];
  const found: { key: string; x: KeptVersion; seq: number; frozen?: boolean }[] = [];
  const marks = new Map<string, unknown>();
  await kvTx((s, ask) => {
    // Fable A: the frozen copies show only once their version left this device's queue without landing.
    const fz = kFrozen(m.login, m.userId);
    keysIn(s, fz, fz + "\uffff", (keys) => { for (const k of keys) ask<unknown>(k, (v) => { const e = readEntry(v, m.userId); if (e) found.push({ key: k, x: e, seq: e.seq, frozen: true }); }); });
    const pre = keptPrefix(m.login, m.userId);
    keysIn(s, pre, pre + "\uffff", (keys) => { for (const k of keys) ask<unknown>(k, (v) => { const e = readEntry(v, m.userId); if (e) found.push({ key: k, x: e, seq: e.seq }); }); });
    for (const p of legacyPrefixes(m.login, m.userId)) keysIn(s, p, p + "\uffff", (keys) => { for (const k of keys) ask<unknown>(k, (v) => { const e = readLegacyItem(v, m.userId); if (e) found.push({ key: k, x: e, seq: Number.MAX_SAFE_INTEGER }); }); });
    for (const k of legacySingles(m.login, m.userId)) ask<unknown>(k, (v) => { for (const x of readVersions(v, m.userId)) found.push({ key: versionKey(k, x), x, seq: Number.MAX_SAFE_INTEGER }); });
    const g = `${m.login}:${m.userId}:kept:gone:`;
    keysIn(s, g, g + "\uffff", (keys) => { for (const k of keys) ask<unknown>(k, (v) => { marks.set(k, v); }); });
  });
  if (meta !== m) return [];
  const out: KeptView[] = [];
  const seenV: KeptVersion[] = [];
  for (const f of found.sort((a, b) => a.seq - b.seq)) {
    if (seenV.some((y) => sameVersion(y, f.x)) || isGone(marks.get(kGone(m.login, m.userId, f.x)), m.userId, f.x)) continue;
    if (f.frozen && (outbox.get(f.x.id)?.ct === f.x.ct || rows.get(f.x.id)?.ct === f.x.ct)) continue;
    seenV.push(f.x);
    const key = f.x.ws ? WKS.get(f.x.ws) : VK;
    let kind: string | null = null, data: unknown = null, readable = false;
    if (key && !f.x.deleted) {
      try { const p = await C.decryptJson<{ kind: string; data?: unknown }>(key, f.x.ct, C.aad.record(f.x.id, f.x.ws)); kind = p.kind; data = p.data ?? null; readable = true; }
      catch { /* not openable here */ }
    } else if (key && f.x.deleted) readable = true;   // a deletion has no content; its kind comes from the current or cached copy
    if (meta !== m) return [];
    out.push({ key: f.key, id: f.x.id, ws: f.x.ws, why: f.x.why, src: f.x.src, at: f.x.at, deleted: f.x.deleted, base: f.x.base, kind, data, readable, ct: f.x.ct });
  }
  return out.reverse();   // newest first
}
/** Remove one kept version (exact identity) everywhere it is stored: the store's entries are deleted, a per item copy of
 *  an earlier layout too, and a removal mark keeps a copy inside an earlier single value from coming back. Resolves only
 *  once that transaction is on disk. Needs no key and no membership. */
export async function removeKept(v: Pick<KeptView, "id" | "ws" | "deleted" | "ct"> & { key: string }): Promise<"done" | "stale"> {
  const m = meta;
  if (!m || m.local) throw new Error("Vault is locked.");
  let res: "done" | "stale" = "stale";
  await kvTx((s, ask) => {
    const store = v.key.includes("#") ? v.key.slice(0, v.key.indexOf("#")) : v.key;
    ask<unknown>(store, (raw) => {
      const e = readEntry(raw, m.userId) ?? readVersions(raw, m.userId).find((x) => x.id === v.id && x.ws === v.ws && x.deleted === v.deleted && x.ct === v.ct) ?? null;
      if (!e || e.id !== v.id) return;   // gone meanwhile (another page removed or moved it)
      res = "done";
      const all = [keptPrefix(m.login, m.userId), ...legacyPrefixes(m.login, m.userId)];
      for (const p of all) {
        const b = `${p}${e.id}:${ctHash(e.ct)}`;
        keysIn(s, b, b + ":\uffff", (keys) => { for (const k of keys.filter((k) => k === b || k.startsWith(b + ":"))) ask<unknown>(k, (r2) => { const y = readEntry(r2, m.userId); if (y && sameVersion(y, e)) s.delete(k); }); });
      }
      const gk = kGone(m.login, m.userId, e);
      ask<unknown>(gk, (mark) => {
        const prev = (mark as GoneMark | undefined)?.v === 1 && (mark as GoneMark).userId === m.userId ? (mark as GoneMark).items : [];
        if (!prev.some((g) => g.ct === e.ct && g.ws === e.ws && g.deleted === e.deleted)) s.put({ v: 1, userId: m.userId, items: [...prev, { ws: e.ws, ct: e.ct, deleted: e.deleted }] }, gk);
      });
    });
  }, true);
  return res;
}
/** What the screen shows for one kept version: plaintext projections only (this crosses to the Mac Tab list; no keys, no
 *  sealed text). `expect` is an opaque handle (digests and the unlock), binding an action to exactly the state shown. */
export interface KeptRowView {
  key: string; id: string; ws: string | null; kind: string | null; title: string; why: KeptWhy; src: KeptSrc; at: number;
  deleted: boolean; readable: boolean; cls: KindClass; hasFile: boolean; preview: PreviewLine[];
  current: { state: "live" | "deleted" | "missing" | "unreadable"; confirmed: boolean; preview: PreviewLine[] };
  parked: boolean; parkedDeletion: boolean; expect: KeptHandle;
}
/** Web review r1 finding 2: no sealed text, only digests: of this page's row, of what the disk holds, and the server base. */
export type KeptHandle = { v: string; d: string; base: string | null; u: string };
const titleOf = (data: unknown, fallback: string) => {
  const o = data && typeof data === "object" ? data as Record<string, unknown> : {};
  const t = [o.title, o.name, o.subject, o.date, o.day].find((x) => typeof x === "string" && x.trim());
  return typeof t === "string" ? t.replace(/<[^>]*>/g, " ").trim().slice(0, 120) : fallback;
};
const keptUnlockIds = new WeakMap<Meta, string>();
const unlockIdOf = (m: Meta) => { let u = keptUnlockIds.get(m); if (!u) { u = uid(); keptUnlockIds.set(m, u); } return u; };
/** Web review r1 finding 3: the current version is the server's copy this device holds (never a waiting local edit), shown as
 *  current only in a session the server confirmed, otherwise as the last known copy. */
async function currentOf(id: string): Promise<KeptRowView["current"] & { kind: string | null; data: unknown }> {
  const row = rows.get(id), doc = snap.docs.get(id);
  const confirmed = !!snap.confirmed && navigator.onLine && !localMode() && !!row;
  if (row?.deleted) return { state: "deleted", confirmed, preview: [], kind: null, data: null };
  if (row) {
    const d = await decryptRow(row, false, () => true).catch(() => null);
    if (!d) return { state: "unreadable", confirmed, preview: [], kind: null, data: null };
    return { state: "live", confirmed, preview: preview(d.kind, d.data), kind: d.kind, data: d.data };
  }
  if (doc && outbox.has(id)) return { state: "live", confirmed: false, preview: preview(doc.kind, doc.data), kind: doc.kind, data: doc.data };   // never on the server yet
  return { state: "missing", confirmed, preview: [], kind: null, data: null };
}
const digest = (r: Row | undefined) => r ? ctHash(rowPrint(r)) : "none";
const handleOf = (id: string, m: Meta): KeptHandle => {
  const known = outKnown.get(m.login)?.get(id);
  return { v: digest(outbox.get(id)), d: known ? ctHash(known) : "none", base: rows.get(id)?.updated_at ?? null, u: unlockIdOf(m) };
};
// Review round 2 (5): pages are measured in the UTF-8 bytes the relay carries (multilingual text takes up to 3 bytes a
// character, more for emoji), with headroom under the native 65,536 byte limit for the message envelope and escaping.
const PAGE_BYTES = 40 * 1024;
const utf8Bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
/** The screen's rows, newest first, one page under the relay limit at a time (the main page; the Tab list asks for them
 *  through core/keptbridge.ts). */
export async function keptScreenRows(page = 0): Promise<{ rows: KeptRowView[]; next: number | null; unlock: string }> {
  const m = meta;
  if (!m || m.local) return { rows: [], next: null, unlock: "" };
  const list = await keptVersions();
  const out: KeptRowView[] = [];
  let bytes = 0, i = page;
  for (; i < list.length; i++) {
    const v = list[i];
    const cur = await currentOf(v.id), o = outbox.get(v.id);
    const kind = v.kind ?? cur.kind;
    const parked = !!o && o.waitOn !== undefined && o.ct === v.ct;   // this exact version is the one waiting
    const row: KeptRowView = {
      key: v.key, id: v.id, ws: v.ws, kind, title: v.readable ? titleOf(v.data, titleOf(cur.data, kind ?? "")) : "", why: v.why, src: v.src, at: v.at,
      deleted: v.deleted, readable: v.readable, cls: kindClass(kind), hasFile: !!kind && HAS_FILE.has(kind), preview: v.readable ? preview(kind, v.data) : [],
      current: { state: cur.state, confirmed: cur.confirmed, preview: cur.preview },
      parked, parkedDeletion: parked && !!o?.deleted, expect: handleOf(v.id, m),
    };
    const size = utf8Bytes(row) + 1;
    if (out.length && bytes + size > PAGE_BYTES) break;
    out.push(row); bytes += size;
  }
  if (meta !== m) return { rows: [], next: null, unlock: "" };
  return { rows: out, next: i < list.length ? i : null, unlock: unlockIdOf(m) };
}
export type KeptAction = "putback" | "copy" | "delete" | "keep" | "remove";
/** Web review r1 finding 4: a shared record is changed only with the current membership confirmed now by the server (owner:
 *  the workspace is visible; client: its membership row), a fresh copy of this account's key for it, and, for a client, its
 *  own records only. Unknown (offline, quota local mode, an error): "connect". */
async function workspaceAuthority(ws: string, authorId: string | null): Promise<"ok" | "connect" | "denied"> {
  const m = meta;
  if (!m || !navigator.onLine || localMode() || await ensureSession() !== "ok") return "connect";
  try {
    const keys = await sb.from("workspace_keys").select("workspace_id").eq("user_id", m.userId).eq("workspace_id", ws);
    if (keys.error) return "connect";
    if (!keys.data?.length || !WKS.has(ws)) return "denied";
    if (m.role === "owner") {
      const w = await sb.from("workspaces").select("id").eq("id", ws);
      if (w.error) return "connect";
      if (!w.data?.length) return "denied";
    } else {
      const mem = await sb.from("members").select("workspace_id").eq("workspace_id", ws).eq("user_id", m.userId);
      if (mem.error) return "connect";
      if (!mem.data?.length) return "denied";
      if (authorId && authorId !== m.userId) return "denied";
    }
  } catch { return "connect"; }
  return meta === m ? "ok" : "connect";
}
/** Expected disk states for the next commit of an id (an action's precondition, checked inside that commit). */
type ActExpect = { d: string; base?: string | null; kept?: { key: string; id: string; ct: string; ws: string | null; deleted: boolean };
  /** Web review round 3: a project task's copy: its project, exactly as checked (in the authorized workspace), still on disk. */
  parent?: { id: string; ct: string } };
const actExpect = new Map<string, ActExpect>();
const isStale = (e: unknown) => !!(e as { stale?: boolean } | null)?.stale;
/** One action on one kept version (design section 3 table, R5, web review r1 findings 3 to 6). "stale": the record, its
 *  waiting row, the disk or the kept version changed since it was shown (checked again inside the write's own transaction);
 *  "connect": a shared record needs a confirmed membership first; "denied": no longer allowed. Every write goes through the
 *  ordinary save and is "done" only once it is on disk. */
export async function keptAct(key: string, action: KeptAction, expect: KeptHandle, copyId?: string): Promise<"done" | "stale" | "connect" | "denied"> {
  const m = meta;
  if (!m || m.local || !VK) throw new Error("Vault is locked.");
  if (expect.u !== unlockIdOf(m)) return "stale";
  await persist().catch(() => {});   // what this page holds is on disk first, so the checks below compare like with like
  if (meta !== m) return "stale";
  const v = (await keptVersions()).find((x) => x.key === key);
  if (!v) return "stale";
  if (action === "remove") return removeKept({ key: v.key, id: v.id, ws: v.ws, deleted: v.deleted, ct: v.ct });
  // Checked again inside the write's own transaction: the stored row, the stored server base, and this kept version.
  const kept = { key: v.key, id: v.id, ct: v.ct, ws: v.ws, deleted: v.deleted };
  const exp: ActExpect = { d: expect.d, base: expect.base, kept };
  const now = handleOf(v.id, m);
  if (now.v !== expect.v || now.d !== expect.d || now.base !== expect.base) return "stale";
  const prev = outbox.get(v.id);
  // Back as it was in memory, when the commit found the disk changed (the precondition inside the transaction).
  const undo = async (id: string, row: Row | undefined) => {
    await putLane.run(id, async () => { if (row) outbox.set(id, row); else outbox.delete(id); recordsNeedRebuild = true; });
    await rebuildDocs(() => meta === m); emit({ pendingCount: outbox.size });
  };
  if (action === "keep") {
    // Only the exact waiting row that was shown leaves the outbox (its kept copy stays); nothing is sent for it.
    if (!prev || prev.waitOn === undefined || prev.ct !== v.ct) return "stale";
    let took = false;
    await putLane.run(v.id, async () => { if (outbox.get(v.id) === prev) { outbox.delete(v.id); held.delete(v.id); recordsNeedRebuild = true; took = true; } });
    if (!took) return "stale";
    actExpect.set(v.id, exp);
    try { await persist(m.userId, () => meta === m, [v.id]); }
    catch (e) { await undo(v.id, prev); if (isStale(e)) return "stale"; throw e; }
    if (!durableAbsent(v.id)) throw new Error(snap.syncError ?? SAVE_FAILED(""));
    await rebuildDocs(() => meta === m); emit({ pendingCount: outbox.size });
    return "done";
  }
  const cur = await currentOf(v.id), kind = v.kind ?? cur.kind, cls = kindClass(kind);
  if (!kind || cls === "readonly") return "stale";
  if (cur.kind && cur.kind !== kind) return "stale";   // the current target must be the same, eligible kind
  if (v.ws) {
    const auth = await workspaceAuthority(v.ws, rows.get(v.id)?.author_id ?? null);
    if (auth !== "ok") return auth;
  }
  if (action === "delete") {
    // Only for the selected deletion, or the deletion waiting as this very version, over the live copy that was shown.
    if (!v.deleted || cur.state !== "live") return "stale";
    actExpect.set(v.id, exp);
    try { await remove(v.id, m.userId, () => meta === m); }
    catch (e) { actExpect.delete(v.id); await undo(v.id, prev); if (isStale(e)) return "stale"; throw e; }
    return "done";
  }
  if (!v.readable || v.deleted) return "stale";
  if (action === "putback") {
    if (cur.state !== "live") return "stale";   // a deleted, missing or unreadable record: Restore as a copy instead
    actExpect.set(v.id, exp);
    try { await put(kind as Kind, putBackData(kind, v.data, cur.data), { id: v.id, ws: v.ws, expectedAccount: m.userId, current: () => meta === m }); }
    catch (e) { actExpect.delete(v.id); await undo(v.id, prev); if (isStale(e)) return "stale"; throw e; }
    return "done";
  }
  if (action === "copy") {
    if (cls !== "copyable" || !copyId || !/^[A-Za-z0-9_-]{8,64}$/.test(copyId)) return "stale";
    // Web review r1 finding 5: done only when this copy is on disk (a shown copy whose save failed is tried again).
    const have = outbox.get(copyId);
    // Round 3: a project task's copy already made counts as done only while its project view finds it.
    const found = () => { if (kind !== "ctask") return true; const c = snap.docs.get(copyId), pd = c ? snap.docs.get((c.data as { projectId?: string }).projectId ?? "") : undefined; return !!c && !!pd && pd.kind === "project" && (pd.ws ?? (pd.data as { clientWs?: string | null } | null)?.clientWs ?? "") === v.ws; };
    if (have && durableRow(have)) return found() ? "done" : "stale";
    if (!have && rows.has(copyId)) return found() ? "done" : "stale";   // it went up already
    const data = have && snap.docs.get(copyId) ? snap.docs.get(copyId)!.data : copyData(kind, v.data);
    // Web review round 3: a project task's copy goes into its project, which must exist in this (authorized) workspace;
    // that project, exactly as checked here, must still be on disk inside the copy's own write. Otherwise: stale.
    let parent: ActExpect["parent"];
    const pid = kind === "ctask" ? (data as { projectId?: unknown } | null)?.projectId : undefined;
    const inProject = () => {
      const pd = typeof pid === "string" ? snap.docs.get(pid) : undefined;
      return !!pd && pd.kind === "project" && !!v.ws && (pd.ws ?? (pd.data as { clientWs?: string | null } | null)?.clientWs ?? "") === v.ws;
    };
    if (kind === "ctask") {
      const pr = typeof pid === "string" ? (outbox.get(pid) ?? rows.get(pid)) : undefined;
      if (!inProject() || !pr || pr.deleted) return "stale";
      parent = { id: pid as string, ct: pr.ct };
    }
    actExpect.set(copyId, { d: have ? (outKnown.get(m.login)?.get(copyId) ? ctHash(outKnown.get(m.login)!.get(copyId)!) : "none") : "none", kept, ...(parent ? { parent } : {}) });
    try { await put(kind as Kind, data, { id: copyId, ws: v.ws, expectedAccount: m.userId, current: () => meta === m }); }
    catch (e) { actExpect.delete(copyId); if (isStale(e)) { await undo(copyId, have); return "stale"; } throw e; }   // round 3: a refused copy is not left shown (or saved later)
    const r = outbox.get(copyId);
    if (!r || !durableRow(r)) throw new Error(snap.syncError ?? SAVE_FAILED(""));
    // Done only for a copy the project view finds (core/select.ts: a project's tasks are those with its id).
    if (kind === "ctask") {
      const c = snap.docs.get(copyId);
      if (!c || c.kind !== "ctask" || (c.data as { projectId?: unknown } | null)?.projectId !== pid || !inProject()) return "stale";
    }
    return "done";
  }
  return "stale";
}
/** The disk holds no outbox row for this id as far as this page knows (a kept row left after its commit). */
const durableAbsent = (id: string) => !!meta && !outKnown.get(meta.login)?.has(id) && !outbox.has(id);
/** K4 and R4: earlier test builds' layouts move into the store, a bounded batch a transaction (at most 50 versions or 2 MB
 *  of new entries, always at least one), each source removed in the transaction that writes its destination; a single value
 *  is copied in batches with a checkpoint and deleted only by the last one. Removed versions (exact identity) are dropped.
 *  One at a time; a failure leaves every source as it was and tries again later; unlock and saves never wait on it. */
let migrating: Promise<void> | null = null, migrateTries = 0;
function migrateKept(login: string, userId: string) {
  if (migrating) return;
  const run = async () => {
    for (let round = 0; round < 1000; round++) {
      const m = meta;
      if (!m || m.local || m.login !== login || m.userId !== userId) return;
      let more = false;
      await kvTx((s, ask) => {
        const alloc = new Map<string, number>();
        let budget = 2 * 1024 * 1024, count = 0;
        const room = (x: KeptVersion) => count === 0 || (count < 50 && budget - x.ct.length >= 0);
        const take = (x: KeptVersion, then: () => void) => {
          const gk = kGone(login, userId, x);
          ask<unknown>(gk, (mark) => { if (!isGone(mark, userId, x)) writeKept(s, ask, login, userId, x, alloc); then(); });
          budget -= x.ct.length; count++;
        };
        for (const p of legacyPrefixes(login, userId)) keysIn(s, p, p + "\uffff", (keys) => {
          for (const k of keys) ask<unknown>(k, (v) => {
            const x = readLegacyItem(v, userId);
            if (!x) return;   // unsupported or another account's: left where it is
            if (!room(x)) { more = true; return; }
            take(x, () => s.delete(k));
          });
        });
        for (const src of legacySingles(login, userId)) {
          const ck = kMigrate(login, userId, src);
          ask<unknown>(src, (v) => {
            if (v === undefined) return;
            // Review round 2 (4): a container this build does not recognise (another version, another owner, no list) is
            // left exactly as it is, before any item is looked at.
            const box = v as { v?: unknown; userId?: unknown; items?: unknown } | null;
            if (!box || typeof box !== "object" || box.v !== 1 || box.userId !== userId || !Array.isArray(box.items)) return;
            const items = readVersions(v, userId);
            const raw = (v as { items?: unknown[] } | null)?.items;
            ask<unknown>(ck, (done) => {
              // Web review r1 finding 6: the checkpoint names exactly which versions were copied (never a position, which
              // means nothing once the source changes); an item this build cannot read is never dropped.
              const copied = new Set(Array.isArray(done) ? done.filter((x): x is string => typeof x === "string") : []);
              const ident = (x: KeptVersion) => `${x.id}:${ctHash(x.ct)}:${x.deleted ? 1 : 0}:${x.ws ?? ""}`;
              for (const x of items) {
                if (copied.has(ident(x))) continue;
                if (!room(x)) { more = true; break; }
                take(x, () => {});
                copied.add(ident(x));
              }
              if (items.every((x) => copied.has(ident(x)))) {
                const unsupported = Array.isArray(raw) ? raw.filter((r) => !cleanItem(r)) : [];
                if (unsupported.length || !Array.isArray(raw)) {
                  if (Array.isArray(raw)) s.put({ ...(v as object), items: unsupported }, src);   // only what this build cannot read stays
                } else s.delete(src);
                s.delete(ck);
              } else s.put([...copied], ck);
            });
          });
        }
      }, true);
      migrateTries = 0;
      if (!more) return;
    }
  };
  migrating = run().catch(() => { migrateTries++; window.setTimeout(() => migrateKept(login, userId), keepRetryMs(migrateTries)); }).finally(() => { migrating = null; });
}
async function pullNow(run: PullRun, finishBeforeInbox: () => void) {
  const { account } = run;
  const current = () => meta === account && latestPull === run;
  const faultStart = faultSeq;   // Master 1.91 closeout: failures from here to the publication below count for this download
  try {
    const { data: s } = await sb.auth.getSession();
    if (!current()) return;
    if (!s.session || s.session.user.id !== account.userId) {
      // cal401: opened from the saved copy while offline (or the login was dropped): sign in again with the held login.
      const back = await ensureSession();
      if (!current()) return;
      if (back === "offline") { emit({ syncError: "Offline. Showing your saved copy.", confirmed: null }); return; }
      if (back !== "ok") { emit({ syncError: SIGNED_OUT, confirmed: null }); return; }
    }
    const { data: pd, error: pe } = await sb.rpc("vault_probe");
    if (!current()) return;
    // Master 1.91 round 3: no part of this download that failed may confirm the account (Snapshot.confirmed, the widget
    // connector). A failed network or login fails the whole download as before (the catch below); anything else that
    // failed leaves it unconfirmed.
    let partial = false;
    if (pe && linkFailed(pe)) throw pe;
    if (pe && !probeMissing(pe)) partial = true;
    // Older database without the probe: behave as if everything changed.
    const p: Probe = pe || !pd ? { r: null, rfp: null, i: null, k: null } : pd as Probe;
    const fresh = (v: string | null, old: string | null | undefined) => v === null || v !== old;
    let changed = false;
    if (fresh(p.k, seen.k)) {
      const wsList = await fetchWsKeys(account.userId);
      if (!current()) return;
      const before = WKS.size;
      await loadWsKeys(wsList, current);
      if (!current()) return;
      account.wsKeys = wsList;
      changed = WKS.size !== before;
      seen.k = p.k ?? undefined;
    }
    if (fresh(p.rfp, seen.rfp)) {
      // The fingerprint moved but the newest time did not: a row landed out of order or vanished. Check every id.
      const full = !account.cursor || (p.r !== null && p.r === seen.r) || Date.now() - lastResync > 6 * 3_600_000;
      changed = (await pullRecords(full, account, current)) || changed;
      if (!current()) return;
      seen.r = p.r ?? undefined; seen.rfp = p.rfp ?? undefined;
    }
    // The server's records are in (or the probe says nothing moved): changes made on this copy may go up now (flush), and this
    // pull's own inbox step below may send without waiting for itself.
    run.readyAt = Date.now();
    if (changed || recordsNeedRebuild || undecryptable.size) await rebuildDocs(current);
    if (!current()) return;
    recordsNeedRebuild = false;
    run.snapshotReady = true;
    finishBeforeInbox();

    // The sealed inbox (Gmail, Telegram, Fireflies, Instantly, calendar, follow-ups, Claude's packages) is the developer's
    // only: sealed to his key and developer-only by RLS. Other owners never even ask for it (egress), unless they switched on
    // Client emails (core/mailswitch.ts): the primary owner of their own project, whose own functions sealed it to their own key.
    let inboxChanged = false;
    if ((account.red || (account.primary && mailOnSnap(snap))) && (fresh(p.i, seen.i) || inboxRetry)) {
      inboxRetry = false;
      run.readingInbox = true;
      // Review High 7: an inbox read that was started is incomplete until it ends well. A failed list or package fetch
      // (ok: false) or a throw marks it to be read again, so the phone's check says retry (gos/pulsedone.ts).
      let complete = false;
      try {
        const r = await pullInbox(current);
        if (!current()) return;
        run.readingInbox = false;
        inboxChanged = r.changed;
        if (r.ok) { seen.i = p.i ?? undefined; complete = true; }
        // Master 1.91 round 3: the inbox read failed (marked to be read again below): a lost network or login fails this
        // download like any other step; anything else leaves the account unconfirmed.
        else if (r.err && linkFailed(r.err)) throw r.err;
        else partial = true;
      } finally {
        if (!complete && current()) inboxRetry = true;
      }
    }
    // Master 1.91 round 3 and closeout: any other request that failed meanwhile (a read inside an upload, an inbox cleanup, an
    // upload, overlapping or nested): the same rule.
    { const f = faultsSince(faultStart); if (f) { if (f.link) throw new PullFault(f.e); partial = true; } }
    account.lastSync = new Date().toISOString();
    await persist(undefined, current);
    if (!current()) return;
    if (inboxChanged) await rebuildDocs(current);
    if (!current()) return;
    { const f = faultsSince(faultStart); if (f) { if (f.link) throw new PullFault(f.e); partial = true; } }   // no await from here to the publication
    emit({ lastSync: account.lastSync, syncError: null, confirmed: partial ? null : account.lastSync });
    if (current() && pkgQueue.length) void runPackages();
  } catch (e) {
    if (current()) emit(e instanceof PullFault ? { confirmed: null, ...(isNetworkError(e.fault) ? { syncError: "Offline. Showing your saved copy." } : {}) }
      : { syncError: isNetworkError(e) || loopPause.paused() ? "Offline. Showing your saved copy." : String((e as Error).message || e), confirmed: null });
  } finally {
    if (current()) {
      run.running = false;
      if (run.reportsSync) emit({ syncing: false });
    }
    finishBeforeInbox();
  }
}

// Sealed import packages (source "import"): encrypted to the developer's public key, opened here and
// handed to the importer, which re-encrypts everything under the right keys.
// Sealed packages by source: "import" (a whole import file) and "ops" (a list of edits).
type PackageHandler = (payload: unknown) => Promise<void>;
const packageHandlers: Record<string, { kind: string; field: string; fn: PackageHandler } | undefined> = {};
const importing = new Set<string>();
export function setImportHandler(h: PackageHandler | null) {
  packageHandlers.import = h ? { kind: "cincee-import", field: "file", fn: h } : undefined;
}
/** Tasks the developer texts his Telegram bot ("AT ..."), sealed by the telegram-inbox function. */
export function setTelegramHandler(h: PackageHandler | null) {
  packageHandlers.telegram = h ? { kind: "telegram", field: "task", fn: h } : undefined;
}
export function setOpsHandler(h: PackageHandler | null) {
  packageHandlers.ops = h ? { kind: "cincee-ops", field: "ops", fn: h } : undefined;
}
// DEV ONLY (/dev, fictional data): a package's ops go straight to the handler, as if they had arrived sealed.
if (import.meta.env.DEV) (globalThis as { __devOps?: (ops: unknown) => Promise<void> | undefined }).__devOps = (ops) => packageHandlers.ops?.fn(ops);

// Gmail (sources "gmail" and "gmail-sent"): sealed by the gmail-inbox function. Inbound mail
// from a known client becomes a "reply" record; the rest stays sealed on the server (pruned
// after 7 days) and is held here in memory only, so adding an address later still catches it.
const MAIL_SOURCES = new Set(["gmail", "gmail-sent"]);
interface MailItem { inboxId: string; p: GmailInbound }
let mailCache = new Map<string, MailItem>();   // opened, unmatched inbound, still on the server
let mailSkip = new Set<string>();              // could not be opened; never fetched again
let mailGone = new Set<string>();              // handled; delete may still be in flight
// "The developer sent" markers for threads with no client record stay sealed on the server (the same 7 day prune as
// unmatched inbound) and are held here, so the Follow-up Radar knows the developer answered a prospect in Gmail.
let sentCache = new Map<string, GmailSent>();  // inbox id -> marker
/** Latest time the developer sent in each Gmail thread with no client record (memory only): "account|threadId" -> ISO. */
export function gmailSentAt(): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of sentCache.values()) { const k = `${s.account}|${s.threadId}`; if (s.date && (m.get(k) || "") < s.date) m.set(k, s.date); }
  return m;
}

/** Recent mail that did not match any client (memory only, newest first), for linking senders. */
export function unmatchedMail(): GmailInbound[] {
  return [...mailCache.values()].map((m) => m.p).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}

async function deleteInbox(ids: string[], current?: () => boolean) {
  for (let i = 0; i < ids.length; i += 100) {
    if (current?.() === false) return;
    const chunk = ids.slice(i, i + 100);
    const { error } = await sb.from("inbox").delete().in("id", chunk);
    noteFault(error);   // Master 1.91 round 3
    if (current?.() !== false && !error) chunk.forEach((id) => mailCache.delete(id));
  }
}

/** Match cached mail (and any new "The developer sent" markers) to clients and fold it into reply records. Senders on the developer's
 *  "Always notify me" list get a reply record too, with no client (core/mailrules.ts). Every sender is also noted in
 *  its "msender" record for Settings' "Who emails me", written only when a message is new to it. */
async function processMail(sent: { inboxId: string; p: GmailSent }[] = [], active?: () => boolean): Promise<boolean> {
  if (!meta || !VK) return false;
  const account = meta, current = () => meta === account && active?.() !== false;
  if (!current()) return false;
  const match = buildMatcher(docs<ClientRec>("client"));
  const rules = mailRulesOf(docs<Settings>("settings", null));   // every settings record, joined (core/mailrules.ts mailRulesOf)
  const replyFor = (account: string, threadId: string) =>
    docs<Reply>("reply").find((d) => d.data.account === account && d.data.threadId === threadId);
  const done = new Map<string, string>(); // inbox id -> record id it landed in ("" = nothing to store)
  const inbound = [...mailCache.values()].sort((a, b) => (a.p.date || "").localeCompare(b.p.date || ""));
  // The developer's own Gmail accounts (every account mail came to, or a client thread lives in): never a colleague.
  const own = ownAccounts(snap.docs.values(), inbound.map((m) => m.p.account));
  let wrote = false;
  for (const m of inbound) {
    if (!current()) return false;
    const ex = replyFor(m.p.account, m.p.threadId);
    const email = parseAddress(m.p.from).email;
    const clientId = clientForInbound(match, m.p, ex?.data, own)
      ?? (mailVerdict(email, null, rules, own).why === "notify" ? "" : null);
    if (clientId === null) continue;
    const next = applyInbound(ex?.data, m.p, clientId);
    // A thread's record id comes from its account and thread when there is none yet: two devices that both see it first write the
    // SAME record (core/maildedupe.ts), so an email never has two cards.
    done.set(m.inboxId, next ? await put<Reply>("reply", next, { id: ex?.id ?? await replyIdFor(m.p.account, m.p.threadId), ws: null, current }) : (ex?.id ?? ""));
  }
  if (!current()) return false;
  // Who emails me: one small record per sender, changed only when one of their messages is new to it.
  const senders = new Map<string, Doc<MailSender>>();
  for (const d of docs<MailSender>("msender")) if (d.data?.email && !senders.has(d.data.email)) senders.set(d.data.email, d);
  for (const m of inbound) {
    if (!current()) return false;
    const email = parseAddress(m.p.from).email;
    if (!email || own.has(email)) continue;
    const ex = senders.get(email);
    const next = logInbound(ex?.data, m.p);
    if (!next) continue;
    const id = await put<MailSender>("msender", next, { id: ex?.id, ws: null, current });
    senders.set(email, { ...(ex || { id, ws: null, kind: "msender", author: null, updatedAt: null }), id, data: next } as Doc<MailSender>);
    wrote = true;
  }
  if (!current()) return false;
  for (const id of staleSenders(snap.docs.values())) { await remove(id, undefined, current); wrote = true; }
  for (const s of sent) {
    if (!current()) return false;
    const ex = replyFor(s.p.account, s.p.threadId);
    const next = applySent(ex?.data, s.p);
    if (!ex) { sentCache.set(s.inboxId, s.p); continue; }   // no client thread: keep it for the radar
    done.set(s.inboxId, next ? await put<Reply>("reply", next, { id: ex.id, ws: null, current }) : "");
  }
  if (!current() || (!done.size && !wrote)) return false;
  await flush();
  if (!current()) return false;
  // Only remove the sealed copy once its record is safely on the server.
  const del = [...done].filter(([, rid]) => !rid || !outbox.has(rid)).map(([iid]) => iid);
  del.forEach((id) => { mailGone.add(id); mailCache.delete(id); });
  if (del.length) await deleteInbox(del, current);
  return current();
}

/** Re-run matching after a client's addresses change (no network unless something matches). */
export async function rematchMail() {
  if (mailCache.size && (await processMail())) emit({});
}

// Sources this build opens. Anything else stays sealed on the server and is never downloaded here.
// Packages that need a handler this page has not registered (eg ops outside the main window) stay unread.
function handlerReady(src: string) {
  if (src === "ops" || src === "ops2" || src === "ops3") return !!packageHandlers.ops;
  if (src === "import" || src === "telegram") return !!packageHandlers[src];
  return true;
}
const PKG_SOURCES = new Set(["import", "ops", "ops2", "ops3", "followup", "instantly-replies", "instantly-hook", "instantly", "instantly2", "calendar", "telegram", "fireflies", "whatsapp"]);
/** V1.55: "calendar:<feed>" is one more Google calendar linked to one Meetings panel (calendar-inbox pollFeed). */
const pkgSource = (src: string) => (isFeedSource(src) ? "calendar" : src);
async function pullInbox(current: () => boolean): Promise<{ changed: boolean; ok: boolean; err?: unknown }> {
  if (!inboxPriv) return { changed: false, ok: true };
  const { data: list, error: listErr } = await sb.from("inbox").select("id, source, created_at").order("created_at");
  if (!current() || listErr || !list) return { changed: false, ok: false, err: listErr };
  const live = new Set(list.map((r) => r.id));
  let dropped = false;
  for (const id of [...mailCache.keys()]) if (!live.has(id)) { mailCache.delete(id); dropped = true; }
  for (const id of [...sentCache.keys()]) if (!live.has(id)) sentCache.delete(id);
  for (const id of [...mailGone]) if (!live.has(id)) mailGone.delete(id);
  const want = list.filter((r) => MAIL_SOURCES.has(r.source)
    ? !(mailCache.has(r.id) || sentCache.has(r.id) || mailSkip.has(r.id) || mailGone.has(r.id))
    : PKG_SOURCES.has(pkgSource(r.source)) && !importing.has(r.id) && handlerReady(pkgSource(r.source)));
  if (!want.length) return { changed: dropped, ok: true };

  const data: { id: string; source: string; sealed: string; created_at: string }[] = [];
  for (let i = 0; i < want.length; i += 100) {
    const { data: part, error } = await sb.from("inbox").select("id, source, sealed, created_at").in("id", want.slice(i, i + 100).map((r) => r.id));
    if (!current() || error) return { changed: dropped, ok: false, err: error };
    data.push(...(part || []));
  }
  data.sort((a, b) => a.created_at.localeCompare(b.created_at));

  const sent: { inboxId: string; p: GmailSent }[] = [];
  let mailNew = false;
  for (const item of data) {
    if (!current()) return { changed: dropped, ok: false };
    if (MAIL_SOURCES.has(item.source)) {
      try {
        const p = await C.openSealed<GmailInbound | GmailSent>(inboxPriv, item.sealed);
        if (!current()) return { changed: dropped, ok: false };
        if (p.kind === "gmail-sent") sent.push({ inboxId: item.id, p });
        else if (p.kind === "gmail") { mailCache.set(item.id, { inboxId: item.id, p }); mailNew = true; }
        else mailSkip.add(item.id);
      } catch { if (current()) mailSkip.add(item.id); }
      continue;
    }
    // "ops2" = edit packages that need this version (tasks, documents). Older app versions
    // leave unknown sources untouched, so a stale tab can never swallow them.
    if (item.source === "import" || item.source === "ops" || item.source === "ops2" || item.source === "ops3") {
      const h = packageHandlers[item.source === "ops2" || item.source === "ops3" ? "ops" : item.source];
      if (!h || importing.has(item.id)) continue;
      importing.add(item.id);
      pkgQueue.push({ id: item.id, sealed: item.sealed, src: item.source, at: item.created_at, h });
      continue;
    }
    if (item.source === "whatsapp") {   // sealed by whatsapp-webhook; only opened with WhatsApp on, else left on the server
      if (importing.has(item.id) || !waOnSnap(snap)) continue;
      importing.add(item.id);
      pkgQueue.push({ id: item.id, sealed: item.sealed, src: item.source, at: item.created_at, h: WHATSAPP });
      continue;
    }
    if (item.source === "followup" || item.source === "instantly-replies" || item.source === "instantly-hook") {
      if (importing.has(item.id)) continue;
      importing.add(item.id);
      pkgQueue.push({ id: item.id, sealed: item.sealed, src: item.source, at: item.created_at, h: item.source === "followup" ? FOLLOWUP : item.source === "instantly-hook" ? IHOOK : IREPLIES });
      continue;
    }
    if (item.source === "instantly" || item.source === "instantly2" || item.source === "calendar" || isFeedSource(item.source)) {
      // Applied after the records are decrypted (see runPackages), so nothing is stored twice.
      if (importing.has(item.id)) continue;
      importing.add(item.id);
      pkgQueue.push({ id: item.id, sealed: item.sealed, src: item.source, at: item.created_at, h: item.source === "instantly" ? INSTANTLY : item.source === "instantly2" ? THREADS : CALENDAR });
      continue;
    }
    if (item.source === "telegram") {
      const h = packageHandlers.telegram;
      if (!h || importing.has(item.id)) continue;
      importing.add(item.id);
      pkgQueue.push({ id: item.id, sealed: item.sealed, src: item.source, at: item.created_at, h });
      continue;
    }
    if (item.source !== "fireflies") continue; // unknown package types are left alone
    try {
      const p = await C.openSealed<any>(inboxPriv, item.sealed);
      if (!current()) return { changed: dropped, ok: false };
      const ffId = p.id ? String(p.id) : null;
      if (ffId && [...snap.docs.values()].some((d) => d.kind === "meeting" && (d.data as { ffId?: string }).ffId === ffId)) {
        noteFault((await sb.from("inbox").delete().eq("id", item.id)).error);   // Master 1.91 round 3
        continue;
      }
      const actionItems = String(p.actionItems || "").split(/\n+/).map((s: string) => s.replace(/^[\s*•-]+/, "").trim()).filter(Boolean);
      const mid = await put("meeting", {
        title: p.title || "Meeting", date: p.date ? new Date(p.date).toISOString() : item.created_at,
        url: p.url || null, overview: p.overview || null, actionItems, bullets: p.bullets || null,
        participants: p.participants || [], source: "fireflies", clientId: null, addedToTodo: [], ffId,
      }, { ws: null, current });
      if (!current()) return { changed: dropped, ok: false };
      await flush();
      // Only remove the sealed copy once the meeting is safely stored on the server.
      if (current() && !outbox.has(mid)) noteFault((await sb.from("inbox").delete().eq("id", item.id)).error);   // Master 1.91 round 3
    } catch (e) { noteFault(e); if (current()) inboxRetry = true; }
  }
  if (current() && (mailNew || sent.length)) await processMail(sent, current);
  return { changed: true, ok: true };
}

/** The Client emails switch was just changed (Settings): look at the sealed inbox on the next sync, even with nothing new. */
export function mailSwitchChanged() { inboxRetry = true; void sync(); }

/** Master, each time the developer holds Tab: asks the gmail-inbox function to read Gmail now (owner only, at
 *  most every 20 seconds there and here), then syncs, so a client's email shows straight away
 *  instead of after the next 2 minute cron run. Nothing comes back but "ok". */
let gmailAskedAt = 0;
export async function refreshGmail() {
  if (snap.status !== "unlocked" || !(snap.red || mailOnSnap(snap)) || Date.now() - gmailAskedAt < 20_000) return;
  gmailAskedAt = Date.now();
  try { await invokeOwner("gmail-inbox", { op: "refresh" }); } catch { /* the cron run catches up */ }
  await sync();
}

/** Meetings refresh: asks the calendar-inbox function to read Google Calendar now (owner only), then syncs so a
 *  new snapshot lands before this returns. `connected` is false when Google is not linked (the server cannot read
 *  it; Master only has Claude's daily copy) and undefined when the server could not be asked. */
export async function refreshCalendar(): Promise<{ ok: boolean; lastOk: string | null; feedsCheckedAt?: unknown; connected?: boolean; error?: string }> {
  let out: Awaited<ReturnType<typeof refreshCalendar>> = { ok: false, lastOk: null };
  if (!snap.red) return out;
  try {
    const { data, error } = await invokeOwner("calendar-inbox", { op: "refresh" });
    if (error) throw fnStatus(error) === 401 ? new Error("unauthorized") : error;   // cal401: a 401 reads "Sign in again", not "Could not reach Google Calendar"
    const off = data?.connected === false || data?.skipped === "not connected";
    out = { ok: !!data?.ok, lastOk: data?.lastOk ?? null, feedsCheckedAt: data?.feedsCheckedAt, connected: !off, error: data?.error };
  } catch (e) {
    out.error = isNetworkError(e) ? "Offline" : String((e as Error).message || e);
  }
  await sync();
  return out;
}

/** This Mac's Calendar (core/localcal.ts, ps-mac LocalCalendar.swift) for any account but the developer's: kept in that
 *  person's own vault like the Google copy, written only when an event changed. The developer's account never takes it. */
export async function saveLocalCalendar(cal: CalendarSnap, expectedAccount: string): Promise<void> {
  if (snap.status !== "unlocked" || snap.role !== "owner" || snap.red || snap.userId !== expectedAccount || expectedAccount === "dev") return;
  try { await applyCalendar(cal, expectedAccount); } catch { /* offline: the outbox sends it later */ }
}

/** Link Google Calendar (4 Nov 2026): the developer pastes his calendar's "Secret address in iCal format" once. The server
 *  checks it is Google's and opens it, keeps it in Supabase Vault and reads the calendar at once. Owner only. */
export async function linkCalendar(url: string, feed?: string): Promise<{ ok: boolean; lastOk: string | null; connected?: boolean; error?: string }> {
  if (!snap.red) return { ok: false, lastOk: null, error: "Only your own vault can link the calendar" };
  let out: { ok: boolean; lastOk: string | null; connected?: boolean; error?: string } = { ok: false, lastOk: null };
  try {
    // V1.55: a panel's own calendar only once the server knows about more calendars. An older calendar-inbox would
    // take the address as the usual calendar's, so it is asked first (op "feeds") and nothing is sent if it does not.
    if (feed) {
      if (!okFeedId(feed)) return { ok: false, lastOk: null, error: "Could not link" };
      const probe = await invokeOwner("calendar-inbox", { op: "feeds" });
      if (probe.error || probe.data?.feeds !== true) return { ok: false, lastOk: null, error: "The server update for more calendars is not live yet" };
    }
    const { data, error } = await invokeOwner("calendar-inbox", { op: "link", url: url.trim(), ...(feed ? { feed } : {}) });
    if (error) {
      // The function's own plain words for a refused link come back in the response body.
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
      throw new Error(body?.error === "unknown op" ? "The server update for linking is not live yet" : body?.error || (error as Error).message);
    }
    out = { ok: !!data?.ok, lastOk: data?.lastOk ?? null, connected: data?.connected !== false, error: data?.error };
  } catch (e) {
    out.error = isNetworkError(e) ? "Offline" : String((e as Error).message || e).slice(0, 200);
  }
  await sync();
  return out;
}

/** Emails refresh button: asks instantly-inbox to read Instantly now (owner only), then syncs. */
export async function refreshInstantly(): Promise<{ ok: boolean; lastOk: string | null; connected: boolean; error?: string }> {
  let out = { ok: false, lastOk: null as string | null, connected: true, error: undefined as string | undefined };
  if (!(snap.red || mailOnSnap(snap))) return { ...out, connected: false };
  try {
    const { data, error } = await invokeOwner("instantly-inbox", { op: "refresh" });
    if (error) throw error;
    out = { ok: !!data?.ok, lastOk: data?.lastOk ?? null, connected: data?.skipped !== "not connected", error: data?.error };
  } catch (e) {
    out.error = isNetworkError(e) ? "Offline" : String((e as Error).message || e);
  }
  await sync();
  return out;
}

/** Cincee Campaigns live numbers (core/campaignsLive.ts): asks campaigns-live (owner only, read only on
 *  Instantly) and opens the sealed reply with the inbox key, here in memory. The developer only; null when locked. */
export async function campaignsLiveFetch(today: string, have: string): Promise<{ data: Record<string, unknown>; payload: unknown | null } | null> {
  if (snap.status !== "unlocked" || !snap.red || !inboxPriv) return null;
  try {
    const { data, error } = await invokeOwner("campaigns-live", { op: "live", today, have });
    const status = (error as { context?: { status?: number } } | null)?.context?.status;
    if (error && typeof status === "number") return { data: { ok: false, error: `http ${status}` }, payload: null };
    if (error) throw error;
    const d = (data || {}) as Record<string, unknown>;
    const payload = typeof d.sealed === "string" ? await C.openSealed(inboxPriv, d.sealed) : null;
    return { data: d, payload };
  } catch (e) {
    return { data: { ok: false, error: isNetworkError(e) ? "Offline" : String((e as Error).message || e).slice(0, 200) }, payload: null };
  }
}

export async function sync() {
  lastPoke = Date.now();
  await runSync();
}
async function runSync() {
  const account = meta;
  if (localMode()) { await reauthNow(); if (localMode()) return; }   // 1.93 Grace: local only until the same account signs in again
  if (!frozenOk()) return;   // Fable A: no sync before this account's freeze is on disk
  if (meta && !meta.local && loopsHeld()) return;   // egress incident: the background loops are paused (the probe goes when due)
  emit({ syncing: true, online: navigator.onLine });
  await flush();
  if (meta !== account) return;
  const run = pull();
  if (run) {
    run.reportsSync = true;
    await run.done;
    if (accountPull() === run && snap.syncing) emit({ syncing: false });
  } else if (!accountPull()?.running) emit({ syncing: false });
}

// Poll pacing (egress): the probe is tiny, but there is no reason to ask every few seconds when nothing is
// watching. Realtime brings inbox packages (Telegram tasks, mail, feeds) within seconds either way; when the
// socket is down the poll stays at 25 s so they still arrive quickly.
let lastPull = 0;
let lastPoke = 0;                    // an explicit sync (Tab held, a button, a wake): counts as the developer being here
function pace(): number {
  if (secondary) return 30_000;      // the M1 at home: nobody touches it, but jobs must still arrive (the probe is tiny)
  if (!snap.live) return 25_000;
  const here = Math.max(lastActivity, lastPoke);
  if (Date.now() - here > 10 * 60_000) return 10 * 60_000;
  if (document.visibilityState === "hidden") return 2 * 60_000;
  return 25_000;
}
/** A paced pull: does nothing until the next one is due (Master's own 20 s nudge lands here). */
export function nudge() {
  if (quotaBlock.state?.op === "capacity") void recoverCapacityBlock();
  try { capacityHook?.("nudge"); } catch { /* capacity: never in the way of sync */ }   // capacity warnings: only checks whether a read is due
  retryDue();   // 1.93 Grace (design C7): the paced loop only looks at the deadline
  linkTick();   // Master 1.89 link: Master's own 20 s nudge still runs when a hidden page's timers are slowed
  const active = accountPull();
  if (snap.status !== "unlocked" || (active?.running && !pullStuck(active))) return;
  if (localOnly()) { if (outbox.size) void flush(); return; }
  if (loopsHeld()) return;   // egress incident: paused (the probe goes when due)
  if (Date.now() - lastPull < lowPower.syncEvery(pace())) { if (outbox.size) void flush(); return; }   // Master 1.65 Low power mode: every 4 minutes, still change only
  void runSync();
}

// ---------- loops: sync, auto lock ----------
function onActivity() { lastActivity = Date.now(); }
function onOnline() { invalidateRecordRead(); emit({ online: true }); void runSync(); }
function onOffline() { emit({ online: false, confirmed: null }); }
function onVisible() { if (document.visibilityState === "visible") { checkAutoLock(); void sync(); void phoneCheck(); try { capacityHook?.("visible"); } catch { /* capacity */ } } }
function onLinkVisible() { if (document.visibilityState === "visible") linkKick("visible"); }   // Master 1.89 link: the app came to the front
function onLinkNet() { linkKick("net"); }   // Master 1.89 link: the network changed (Wi-Fi to mobile data, a VPN reconnect)
type LinkConn = { addEventListener?: (e: string, f: () => void) => void; removeEventListener?: (e: string, f: () => void) => void };
const linkConn = (): LinkConn | undefined => (navigator as Navigator & { connection?: LinkConn }).connection;

// ---------- 1.93 Grace (design R3, R8): auto lock with an edit that is not sealed yet ----------
/** Edits shown on screen whose sealing failed (they exist only in memory). */
const unsealed = new Set<string>();
/** The vault an auto lock covered because an edit could not be sealed: nothing of it is shown, it stays in memory (nothing
 *  torn down, nothing called saved), and only the same account's unlock opens it again. */
let obscured: Meta | null = null, obscuredDrafts = new Map<string, Doc>();
let obscureWatch: number | null = null;
export const isObscured = () => !!obscured;
/** Web review closeout 3: true only when this record's version in memory is the one on this device's disk: nothing of it on
 *  its way or unsealed, and its waiting row committed exactly (or, with none waiting, its cached row written). Otherwise one
 *  commit of it is tried now; a refused commit answers false. An in-memory copy is never taken as saved. */
export async function committedOnDisk(id: string): Promise<boolean> {
  const m = meta;
  if (!m) return false;
  const now = () => {
    if (meta !== m || writes.busyWith(id) || unsealed.has(id)) return false;
    if (m.local) return !localDirty;
    const r = outbox.get(id);
    return r ? durableRow(r) : rows.has(id) && !rows.changed.has(id);
  };
  if (now()) return true;
  try { await persist(m.userId, () => meta === m, [id]); } catch { return false; }
  return now();
}
/** The account whose vault is in memory (open or covered by an auto lock); null when locked. For core/savenow.ts holdDraft. */
export const heldAccount = (): string | null => meta?.userId ?? null;
/** Auto lock: the waiting edits are asked to seal (the page's save hooks), up to 3 s; sealed: the ordinary Lock (with its
 *  escrow); not sealed: the screen is covered at once and access waits for the same account's unlock. */
export async function autoLock(): Promise<void> {
  const m = meta;
  if (!m || obscured) return;
  // Review round 2: the same save round as quit: new input and writes held, every live editor's edit asked for and its
  // answer awaited, then the saves on their way; anything not sealed means the screen is covered, never locked or called saved.
  freezeFor("\u0000autolock", true);
  let sealedOk = false;
  try { sealedOk = await sealRound(3000); } catch { sealedOk = false; }
  for (let i = 0; i < 75 && meta === m && (inflight.size || unsealed.size); i++) await new Promise((r) => setTimeout(r, 40));   // up to 3 s
  freezeFor("\u0000autolock", false);
  if (meta !== m) return;
  if (sealedOk && !inflight.size && !unsealed.size && pendingFlushes() === 0) { lock(); return; }
  obscured = m;
  // The drafts still on their way stay in memory (never shown while covered) and come back on the same account's unlock.
  obscuredDrafts = new Map([...snap.docs].filter(([id]) => writes.busyWith(id) || unsealed.has(id)));
  stopLoops();
  emit({ status: "locked", docs: new Map(), role: null, red: false, primary: false, userId: null, pendingCount: 0, syncing: false, local: null, confirmed: null });
  // Once it is sealed (a save on its way finished), the ordinary Lock runs, with its escrow; a failed seal waits for the person.
  const watch = () => {
    obscureWatch = null;
    if (obscured !== m || meta !== m) return;
    if (!inflight.size && !unsealed.size && pendingFlushes() === 0) {
      // Sealed now? Only when the editors also answer, and the original answers are in (a draft an editor handed to an earlier
      // flush is never purged on a later round's empty answer).
      void sealRound(1000).then((ok) => {
        if (obscured !== m || meta !== m) return;
        if (ok && !inflight.size && !unsealed.size && pendingFlushes() === 0 && allSaved()) { obscured = null; lock(); }
        else obscureWatch = window.setTimeout(watch, 500);
      }, () => { if (obscured === m) obscureWatch = window.setTimeout(watch, 500); });
      return;
    }
    obscureWatch = window.setTimeout(watch, 500);
  };
  obscureWatch = window.setTimeout(watch, 500);
}
/** The covered vault opens again only for the same account, after the same local key check as an unlock. */
async function resumeObscured(login: string, kek: CryptoKey): Promise<boolean> {
  const m = obscured;
  if (!m || meta !== m) return false;
  if (m.login !== login) throw new Error("Could not save. Try again.");   // the existing words: another account cannot open over a draft
  let ok = false;
  try { await C.unwrapKey(kek, m.keys.wrapped_vk, C.aad.vk); ok = true; }
  catch { if (m.keys.wrapped_vk_prev) { try { await C.unwrapKey(kek, m.keys.wrapped_vk_prev, C.aad.vk); ok = true; } catch { /* wrong */ } } }
  if (!ok) throw new Error("Wrong username or passphrase.");
  obscured = null;
  if (obscureWatch) { clearTimeout(obscureWatch); obscureWatch = null; }
  lastActivity = Date.now();
  await rebuildDocs(() => meta === m);
  const shown = new Map(snap.docs);
  for (const [id, d] of obscuredDrafts) if (writes.busyWith(id) || unsealed.has(id)) shown.set(id, d);
  obscuredDrafts = new Map();
  emit({ docs: shown });
  emit({ status: "unlocked", role: m.role, red: !!m.red, primary: !!m.primary, userId: m.userId, username: snap.username ?? null, pendingCount: outbox.size, lastSync: m.lastSync });
  if (!localMode()) { startLoops(); void sync(); }
  retryHeldDrafts();   // closeout 2: the drafts held while it was covered are tried again now (core/savenow.ts)
  return true;
}
export function autoLockMinutes(): number {
  const s = docs<{ autoLockMin?: number }>("settings")[0];
  return s?.data.autoLockMin ?? DEFAULT_SETTINGS.autoLockMin;
}
// Master Mac app with "Remember me", Master GOS with Stay signed in: never locks by itself (only Lock signs out).
let masterKeepOpen = false;
export function setMasterKeepOpen(v: boolean) { if (import.meta.env.MODE === "ps" || import.meta.env.MODE === "gos") masterKeepOpen = v; }   // Master GOS: Stay signed in
function checkAutoLock() {
  if (masterKeepOpen || localOnly()) return;   // the local vault has no passphrase to ask for again
  if (phoneDevice && MOBILE_PAGE) return;   // a kept phone stays signed in (V1.55 the Mac's scan, 1.71 Stay signed in); its Lock forgets that
  const mins = autoLockMinutes();
  if (mins > 0 && Date.now() - lastActivity > mins * 60_000) { void autoLock(); return; }
  // Keep the refresh session alive while you are active (at most one write a minute).
  if (snap.status === "unlocked" && lastActivity - sessionSavedFor > 60_000) void saveSession();
}

// Realtime: the server signals that something changed (the payload is ciphertext we ignore),
// and we pull straight away. RLS decides which signals this user receives. Polling stays as
// a fallback in case the socket drops.
let rtChannel: ReturnType<typeof sb.channel> | null = null;
let rtTimer: number | null = null;
function onRemoteChange() {
  if (rtTimer) clearTimeout(rtTimer);
  rtTimer = window.setTimeout(() => { rtTimer = null; void runSync(); }, 400);
}
function startRealtime() {
  if (localMode()) return;   // 1.93 Grace
  stopRealtime();
  // The developer only: an empty "new inbox package" signal on his own private topic (migration 025). A records
  // subscription sent every changed row, ciphertext and all, to each open window, and the table change feed
  // shows deletes to everyone, so record changes from elsewhere arrive with the next paced probe instead.
  if (!meta?.red || meta.local) return;
  rtChannel = sb.channel(`inbox:${meta.userId}`, { config: { private: true } })
    .on("broadcast", { event: "inbox" }, onRemoteChange)
    .subscribe((status) => emit({ live: status === "SUBSCRIBED" }));
}
/** Master after the Mac wakes (or a long freeze): a fresh Realtime connection and a sync now. */
export function reconnect() {
  linkKick("wake");   // Master 1.89 link: every account (the link engine proves the socket and mends it by itself)
  if (snap.status !== "unlocked") return;
  // Master 1.88 (offline1): every account catches up at once after a wake (the other devices' changes, then this one's
  // outbox), not only one with a Realtime channel; the rest used to wait for the next paced look.
  if (rtChannel) startRealtime();
  void sync();
}
function stopRealtime() {
  if (rtChannel) { void sb.removeChannel(rtChannel); rtChannel = null; }
  emit({ live: false });
}

// Second Computer (core/second.ts, migration 026): an empty "something for you" signal between this owner's
// Macs on their own private topic, so a job, a note or a file is picked up within seconds instead of at the
// next paced probe. The payload is only {k: "job" | "msg" | "file" | "stat"}; the data itself comes through
// the normal change-only pull. Only Macs with the Second Computer on join it.
let secondCh: ReturnType<typeof sb.channel> | null = null;
let secondary = false;
const pokeListeners = new Set<(k: string) => void>();
const screenSignalListeners = new Set<(signal: unknown) => void>();
export function onScreenSignal(fn: (signal: unknown) => void) {
  screenSignalListeners.add(fn);
  return () => screenSignalListeners.delete(fn);
}

function screenSignalContext() {
  return meta?.role === "owner" && !meta.local && snap.status === "unlocked" && VK && secondCh
    ? { key: VK, channel: secondCh, aad: "ps-screen-signal-v1:" + meta.userId }
    : null;
}

/** Only the paired Macs' signed setup messages travel here, encrypted with the vault key. */
export async function sendScreenSignal(signal: unknown) {
  const ctx = screenSignalContext();
  if (!ctx) return;
  const cipher = await C.encryptJson(ctx.key, signal, ctx.aad);
  if (cipher.length > 4096 || screenSignalContext()?.channel !== ctx.channel) return;
  await ctx.channel.send({ type: "broadcast", event: "screen-signal", payload: { cipher } });
}

async function hearScreenSignal(source: typeof secondCh, payload: unknown) {
  const ctx = screenSignalContext();
  if (!ctx || ctx.channel !== source) return;
  const cipher = (payload as { cipher?: unknown } | null)?.cipher;
  if (typeof cipher !== "string" || cipher.length > 4096) return;
  const signal = await C.decryptJson(ctx.key, cipher, ctx.aad);
  if (screenSignalContext()?.channel === source) screenSignalListeners.forEach((fn) => fn(signal));
}
export function setSecondChannel(on: boolean, isSecondary = false) {
  secondary = on && isSecondary;
  if (!on || !meta || meta.local) {
    if (secondCh) {
      if (fitCh === secondCh) fitCh = null;
      void sb.removeChannel(secondCh); secondCh = null;
      if (LISTEN_FROM_UNLOCK && snap.role === "owner") listenFitPoke();   // V1.57: keep hearing the phone layout pokes
    }
    return;
  }
  if (secondCh) return;
  // One channel per topic: the live poke listener (listenFitPoke) is replaced by this one, which pulls on every poke.
  if (fitCh) { void sb.removeChannel(fitCh); fitCh = null; }
  const channel = sb.channel(`second:${meta.userId}`, { config: { private: true, broadcast: { self: false, ack: true } } });   // Master 1.89 link: ack, so a send proves the channel carries
  linkChannelMade(true);
  secondCh = channel
    .on("broadcast", { event: "link" }, (m) => { if (secondCh === channel) linkHeard(m.payload); })   // Master 1.89 link
    .on("broadcast", { event: "screen-signal" }, (m) => { void hearScreenSignal(channel, m.payload).catch(() => {}); })
    .on("broadcast", { event: "poke" }, (m) => {
      onRemoteChange();
      const k = String((m.payload as { k?: unknown } | undefined)?.k ?? "");
      pokeListeners.forEach((f) => f(k));
    })
    .subscribe((status) => { if (secondCh === channel) linkChannel(status); });   // Master 1.89 link: only the current channel reports
}
export function onSecondPoke(f: (k: string) => void) { pokeListeners.add(f); return () => { pokeListeners.delete(f); }; }
/** Save what is waiting, then tell the other Macs to look. */
export async function pokeSecond(k: "job" | "msg" | "file" | "stat" | "cmd" | "idx" | "get") {
  await sync();
  void secondCh?.send({ type: "broadcast", event: "poke", payload: { k } });
}

// Fitness (V1.29): a set saved on one device is pulled by the other within seconds. After a flush that carried a
// Fitness record (fprog, fwork, fit), an empty {k: "fit"} poke goes out on the owner's own
// private "second:<uid>" topic (migration 026: only that owner reads and sends). The data itself still comes through
// the change only pull, so this adds no egress beyond the tiny probe. A device listens once Fitness has been on its
// screen; a Mac with the Second Computer on already pulls on every poke of that topic (the same channel is reused).
// V1.57 (phone-link-fast): the phone layout and the phone records poke too ({k: "pl"}), so a change made in the Mac's
// phone editor lands on the phone within a couple of seconds and the other way round, and a phone that just opened Master
// (its phonedev record) shows up in the Mac's Link your phone card at once. Phones (Master GOS, the iPhone web app) and the
// Mac's main window listen from unlock (startLoops); the Tab list has no session and gets it through the main window.
const pokeKinds = new Set<string>(["fprog", "fwork", "fit", "fsleep", "fact"]);
const phonePokeKinds = new Set<string>(["phonelayout", "phonedev", "rout"]);   // V1.59 rout: a reply from the email panel reaches the Mac that sends it at once
const LIVE_POKES = new Set(["fit", "pl", "card"]);   // V1.59 "card": a card changed on another device (pokeCardsAfterSave)
let fitCh: ReturnType<typeof sb.channel> | null = null;
let fitPokeTimer: number | null = null;
/** Listen for the other devices' Fitness pokes (idempotent; kept until the vault locks, an idle channel costs nothing). */
export function listenFitPoke() {
  if (fitCh || secondCh || !meta || meta.local || snap.status !== "unlocked") return;   // secondCh already pulls on every poke
  const channel = sb.channel(`second:${meta.userId}`, { config: { private: true, broadcast: { self: false, ack: true } } });   // Master 1.89 link: ack, so a send proves the channel carries
  linkChannelMade(true);
  fitCh = channel
    .on("broadcast", { event: "poke" }, (m) => { if (LIVE_POKES.has(String((m.payload as { k?: unknown } | undefined)?.k ?? ""))) onRemoteChange(); })
    .on("broadcast", { event: "link" }, (m) => { if (fitCh === channel) linkHeard(m.payload); })   // Master 1.89 link
    .subscribe((status) => { if (fitCh === channel) linkChannel(status); });   // Master 1.89 link: only the current channel reports
}
let pokeWhat = new Set<string>();
// V1.59 (gos-island-159, the developer: "the notifications are laggy"): a card change made here (a finished chat or an AI message
// kept, a Dismiss or a Remind me in) pokes {k: "card"} on the owner's own "second:<uid>" topic once it is saved, so Master on
// the phone, which listens for it natively while its island or its live link runs (ps-gos LiveLink.kt), shows or clears
// the notification within seconds instead of at its next background check. Only the empty poke goes out, as for "fit".
let cardPokeWanted = false;
/** Ask for a {k: "card"} poke after the next save reaches the server (see above). */
export function pokeCardsAfterSave() { cardPokeWanted = true; }
function pokeSaved(kinds: Set<string>) {
  linkSaved(kinds);   // Master 1.89 link: one tiny "look now" to the owner's other devices, whatever was saved
  const list = [...kinds];
  const fit = list.some((k) => pokeKinds.has(k)), pl = list.some((k) => phonePokeKinds.has(k));
  const card = cardPokeWanted || kinds.has("meetfire") || kinds.has("meetdismiss");
  cardPokeWanted = false;
  if (!meta || meta.local || (!fit && !pl && !card)) return;
  if (fit) pokeWhat.add("fit");
  if (pl) pokeWhat.add("pl");
  if (card) pokeWhat.add("card");
  if (fitPokeTimer) return;
  // One poke per kind for a burst of saves, sent once they are all on the server.
  fitPokeTimer = window.setTimeout(() => {
    fitPokeTimer = null;
    const what = pokeWhat; pokeWhat = new Set();
    if (!meta || snap.status !== "unlocked") return;
    if (!fitCh && !secondCh) listenFitPoke();
    for (const k of what) void (fitCh ?? secondCh)?.send({ type: "broadcast", event: "poke", payload: { k } }).catch(() => {});
  }, 600);
}
/** Phones and the Mac's main window listen for the live pokes from unlock (an idle channel costs nothing). */
const LISTEN_FROM_UNLOCK = import.meta.env.MODE === "ps" || import.meta.env.MODE === "gos" || MOBILE_PAGE;

function startLoops() {
  stopLoops();
  startRealtime();
  // Master 1.89 link: every owner of a synced account, on every device (the website too), so a change lands within seconds
  // and a broken link is seen. The engine starts first, so it hears the channel join.
  if (snap.role === "owner" && meta && !meta.local) { startLink(linkPort()); listenFitPoke(); }
  if (LISTEN_FROM_UNLOCK && snap.role === "owner") listenFitPoke();   // V1.57: the phone layout pokes (see pokeSaved)
  timers.push(window.setInterval(nudge, 5_000));   // only checks whether a pull is due; no network unless it is
  timers.push(window.setInterval(checkAutoLock, 20_000));
  ["pointerdown", "keydown", "scroll", "touchstart"].forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  document.addEventListener("visibilitychange", onVisible);
  document.addEventListener("visibilitychange", onLinkVisible);   // Master 1.89 link
  linkConn()?.addEventListener?.("change", onLinkNet);
}
function stopLoops() {
  stopLink(); linkNoLogin = false;   // Master 1.89 link
  document.removeEventListener("visibilitychange", onLinkVisible);
  linkConn()?.removeEventListener?.("change", onLinkNet);
  if (rtChannel) stopRealtime();
  setSecondChannel(false);
  if (fitCh) { void sb.removeChannel(fitCh); fitCh = null; }
  if (fitPokeTimer) { clearTimeout(fitPokeTimer); fitPokeTimer = null; }
  timers.forEach((t) => clearInterval(t));
  timers = [];
  ["pointerdown", "keydown", "scroll", "touchstart"].forEach((e) => window.removeEventListener(e, onActivity));
  window.removeEventListener("online", onOnline);
  window.removeEventListener("offline", onOffline);
  document.removeEventListener("visibilitychange", onVisible);
}

// ---------- owner: workspaces, invites, access ----------
export async function createWorkspace(): Promise<string> {
  if (meta?.local) throw new Error(NEEDS_SYNC);
  if (!meta || meta.role !== "owner" || !VK) throw new Error("Owner only.");
  if (!navigator.onLine) throw new Error("Connect to the internet to add a new client.");
  const { data, error } = await sb.from("workspaces").insert({}).select("id").single();
  if (error) throw error;
  const ws = data.id as string;
  const wk = await C.newAesKey();
  const wrapped_key = await C.wrapKey(VK, wk, C.aad.wk(ws));
  const { error: e2 } = await sb.from("workspace_keys").insert({ workspace_id: ws, user_id: meta.userId, wrapped_key });
  if (e2) throw e2;
  meta.wsKeys = [...meta.wsKeys, { workspace_id: ws, wrapped_key }];
  WKS.set(ws, await C.unwrapKey(VK, wrapped_key, C.aad.wk(ws)));
  await persist();
  return ws;
}

export async function createInvite(ws: string, hint: InviteHint = {}, opts: { words?: string; days?: number } = {}): Promise<{ link: string; expiresAt: string }> {
  if (meta?.local) throw new Error(NEEDS_SYNC);
  if (!meta || meta.role !== "owner" || !VK) throw new Error("Owner only.");
  const own = meta.wsKeys.find((w) => w.workspace_id === ws);
  if (!own) throw new Error("No key for this client.");
  const wk = await C.unwrapKey(VK, own.wrapped_key, C.aad.wk(ws), true);
  const secret = C.randomBytes(32);
  // Three word logins: the invite only opens with the link AND the words.
  const m = await C.inviteMaterial(opts.words ? await C.wordsSecret(secret, opts.words) : secret);
  const id = uid();
  const expiresAt = new Date(Date.now() + (opts.days ?? 7) * 864e5).toISOString();
  // for_login: the login this invite is for (their email or three-word username), so a forgotten-password reset
  // only ever works for that one person (vault-auth, migration 025).
  const forWho = hint.user || hint.email?.trim();
  const row = {
    id, workspace_id: ws, token_hash: m.tokenHash,
    wrapped_key: await C.wrapKey(m.key, wk, C.aad.invite(ws, id)), expires_at: expiresAt,
    for_login: forWho ? await C.loginEmail(forWho) : null,
  };
  let { error } = await sb.from("invites").insert(row);
  if (error && (error.code === "PGRST204" || error.code === "42703")) {   // database before 025: no for_login yet
    const { for_login: _skip, ...old } = row;
    ({ error } = await sb.from("invites").insert(old));
  }
  if (error) throw error;
  // Owners other than the developer put their own first name in the fragment, so their client's join page names them.
  const myName = ([...snap.docs.values()].find((d) => d.kind === "settings" && !d.ws)?.data as { ownerName?: string } | undefined)?.ownerName;
  const named = (hint.owner || myName || "").trim();
  const owner = !meta.red && /^\p{L}[\p{L}' -]{0,23}$/u.test(named) ? named : undefined;
  const extra = hint.name || hint.email || hint.user || owner
    ? "." + C.b64url(new TextEncoder().encode(JSON.stringify({ n: hint.name?.trim() || undefined, e: hint.email?.trim().toLowerCase() || undefined,
      u: hint.user || undefined, w: opts.words ? 1 : undefined, o: owner })))
    : "";
  return { link: `${publicBase(location.origin, BASE)}join#${id}.${C.b64url(secret)}${extra}`, expiresAt };
}

// ---------- Claude access: client workspaces only, never the developer's own vault ----------
// The developer's vault makes one ordinary invite per client workspace (single use, 7 days) and hands the
// list to Claude as a file on this Mac. Claude's tool redeems them with its own account, whose
// passphrase lives only in the macOS Keychain. The developer's vault then sees who used the invites and
// trusts that one account (agents table + the developer's settings). Revoke removes it everywhere.
export type AgentInvite = { id: string; ws: string; secret: string };
export async function createAgentInvites(agentId: string | null): Promise<AgentInvite[]> {
  if (!meta || meta.role !== "owner" || !meta.red || !VK) throw new Error("Only the developer's account can give Claude access.");
  if (!navigator.onLine) throw new Error("Connect to the internet first.");
  let have = new Set<string>();
  if (agentId) {
    const { data } = await sb.from("members").select("workspace_id").eq("user_id", agentId);
    have = new Set((data || []).map((r) => r.workspace_id as string));
  }
  const out: AgentInvite[] = [];
  for (const w of meta.wsKeys) {
    if (have.has(w.workspace_id)) continue;
    const wk = await C.unwrapKey(VK, w.wrapped_key, C.aad.wk(w.workspace_id), true);
    const secret = C.randomBytes(32);
    const m = await C.inviteMaterial(secret);
    const id = uid();
    const { error } = await sb.from("invites").insert({
      id, workspace_id: w.workspace_id, token_hash: m.tokenHash,
      wrapped_key: await C.wrapKey(m.key, wk, C.aad.invite(w.workspace_id, id)),
      expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
    });
    if (error) throw error;
    out.push({ id, ws: w.workspace_id, secret: C.b64url(secret) });
  }
  return out;
}
/** Who used Claude's invites (one account, or null while Claude has not finished setting up). */
export async function confirmAgent(inviteIds: string[]): Promise<{ agentId: string | null; used: number }> {
  if (!meta || meta.role !== "owner" || !meta.red || !inviteIds.length) return { agentId: null, used: 0 };
  const { data, error } = await sb.from("invites").select("used_by").in("id", inviteIds);
  if (error) throw error;
  const users = [...new Set((data || []).map((r) => r.used_by as string | null).filter(Boolean))] as string[];
  if (users.length !== 1) return { agentId: null, used: 0 };
  const used = (data || []).filter((r) => r.used_by).length;
  const { error: e2 } = await sb.from("agents").upsert({ user_id: users[0] });
  if (e2) throw e2;
  return { agentId: users[0], used };
}
/** Takes Claude out of every client workspace and deletes its copies of their keys. */
export async function revokeAgent(agentId: string | null, pendingInvites: string[] = []) {
  if (!meta || meta.role !== "owner" || !meta.red) throw new Error("Only the developer's account can change Claude access.");
  if (agentId) {
    const a = await sb.from("members").delete().eq("user_id", agentId);
    if (a.error) throw a.error;
    const b = await sb.from("workspace_keys").delete().eq("user_id", agentId);
    if (b.error) throw b.error;
    const c = await sb.from("agents").delete().eq("user_id", agentId);
    if (c.error) throw c.error;
  }
  if (pendingInvites.length) await sb.from("invites").delete().in("id", pendingInvites).is("used_at", null);
}
export async function agentWorkspaceCount(agentId: string) {
  const { count } = await sb.from("members").select("workspace_id", { count: "exact", head: true }).eq("user_id", agentId);
  return count ?? 0;
}

export async function workspaceAccess(ws: string) {
  if (meta?.local) throw new Error(NEEDS_SYNC);
  const [{ data: members }, { data: invites }] = await Promise.all([
    sb.from("members").select("user_id, created_at").eq("workspace_id", ws),
    sb.from("invites").select("id, expires_at, used_at, created_at").eq("workspace_id", ws).order("created_at", { ascending: false }),
  ]);
  return { members: members || [], invites: invites || [] };
}

export async function revokeAccess(ws: string) {
  if (meta?.local) throw new Error(NEEDS_SYNC);
  const { error } = await sb.from("members").delete().eq("workspace_id", ws);
  if (error) throw error;
  await sb.from("invites").delete().eq("workspace_id", ws);
  await sb.from("workspace_keys").delete().eq("workspace_id", ws).neq("user_id", meta!.userId);
}

// Crypto shred: removes the client's workspace, its key and every record in it.
export async function destroyWorkspace(ws: string) {
  if (meta?.local) throw new Error(NEEDS_SYNC);
  if (!meta || meta.role !== "owner") throw new Error("Owner only.");
  const { error } = await sb.from("workspaces").delete().eq("id", ws);
  if (error) throw error;
  WKS.delete(ws);
  meta.wsKeys = meta.wsKeys.filter((w) => w.workspace_id !== ws);
  for (const [id, r] of rows) if (r.workspace_id === ws) rows.delete(id);
  for (const [id, r] of outbox) if (r.workspace_id === ws) outbox.delete(id);
  await persist();
  await rebuildDocs();
}

export async function accessLog() {
  if (meta?.local) throw new Error(NEEDS_SYNC);
  const [{ data: log }, { data: members }] = await Promise.all([
    // No "ip" (V1.57, 030_no_ip.sql): the server keeps no IP addresses, and user_agent is only a rough device name.
    sb.from("access_log").select("user_id, created_at, user_agent").order("created_at", { ascending: false }).limit(200),
    sb.from("members").select("user_id, workspace_id"),
  ]);
  return { log: log || [], members: members || [] };
}

// DEV ONLY: show fictional docs as an unlocked owner vault (no keys, nothing saved).
export function __devLoad(list: Doc[], red = false) {   // red false: as someone else's account (the mobile web app's pictures)
  if (!import.meta.env.DEV) return;
  emit({ status: "unlocked", role: "owner", red, userId: "dev", username: "dev", docs: new Map(list.map((d) => [d.id, d])), lastSync: new Date().toISOString() });
}

// Master Mac app, overlay window only: show the to-do list the main Master window hands over in memory.
// No keys live here; ticks go back to the main window, which encrypts and saves them.
export function __mirrorLoad(unlocked: boolean, list: Doc[], lastSync: string | null, red = false, local: { since: string } | null = null, primary = false) {
  if (import.meta.env.MODE !== "ps") return;
  const docs = new Map(list.map((d) => [d.id, d]));
  // Writes from this list still on their way (see put above) stay on top for a moment.
  const now = Date.now();
  for (const [id, w] of mirrorUnacked) {
    const came = docs.get(id);
    if (w ? came && JSON.stringify(came.data) === JSON.stringify(w.data) : !came) mirrorUnacked.delete(id);
  }
  if (!unlocked) mirrorUnacked.clear();
  for (const [id, w] of mirrorPending) {
    const came = docs.get(id);
    if (now - w.at > MIRROR_HOLD || (w.doc ? came && JSON.stringify(came.data) === JSON.stringify(w.doc.data) : !came)) { mirrorPending.delete(id); continue; }
    if (w.doc) docs.set(id, w.doc); else docs.delete(id);
  }
  if (!unlocked) mirrorPending.clear();
  emit(unlocked
    ? { status: "unlocked", role: "owner", red, primary, userId: "ps-overlay", username: null, docs, lastSync, local: local && typeof local.since === "string" ? { since: local.since } : null }
    : { status: "locked", role: null, red: false, primary: false, userId: null, docs: new Map(), lastSync: null, local: null });
}

// Owner can open a sealed Fireflies style payload pasted by hand (no server involved).
export function isOwner() { return snap.role === "owner"; }

/** Master 1.89 keep189 (Astra r5 7): this unlock's own id, new at every unlock (the same account opened again gets a new
 *  one), null while locked. The 1.87 backup offer carries it from the main page's ask to the Mac and back (src/carry187.ts,
 *  core/carry.ts), so only the unlock that asked can take that offer or have it counted as offered. */
const unlockIds = new WeakMap<Meta, string>();
export function unlockToken(): string | null {
  const m = meta;
  if (!m || snap.status !== "unlocked") return null;
  let t = unlockIds.get(m);
  if (!t) { t = uid(); unlockIds.set(m, t); }
  return t;
}

// ---------- encrypted files (blobs) ----------
// Bytes are encrypted with the project's key (workspace key, or the vault key for a hidden
// project) and stored in public.blobs. Fetched on demand and cached in memory while unlocked.
const blobCache = new Map<string, Uint8Array>();
const blobAad = (id: string, ws: string | null) => `cincee-vault-v1:blob:${id}:${ws ?? "owner"}`;

export async function putBlob(ws: string | null, bytes: Uint8Array, opts: { cache?: boolean } = {}): Promise<string> {
  if (!meta || !VK) throw new Error("Vault is locked.");
  if (meta.local) throw new Error(NEEDS_SYNC);
  if (meta.role !== "owner") throw new Error("Owner only.");
  if (!navigator.onLine) throw new Error("Connect to the internet to attach a file.");
  const key = ws ? WKS.get(ws) : VK;
  if (!key) throw new Error("Missing key for this client.");
  const id = uid();
  const ct = await C.encryptBytes(key, bytes as Uint8Array<ArrayBuffer>, blobAad(id, ws));
  const { error } = await sb.from("blobs").insert({ id, workspace_id: ws, ct, size: bytes.length });
  if (error) throw error;
  if (opts.cache !== false) blobCache.set(id, bytes);   // Second Computer chunks are sent once and never kept
  return id;
}

export async function getBlob(id: string, ws: string | null, opts: { cache?: boolean } = {}): Promise<Uint8Array> {
  const hit = blobCache.get(id);
  if (hit) return hit;
  if (!VK) throw new Error("Vault is locked.");
  if (meta?.local) throw new Error(NEEDS_SYNC);
  const key = ws ? WKS.get(ws) : VK;
  if (!key) throw new Error("Missing key for this file.");
  const { data, error } = await sb.from("blobs").select("ct, workspace_id").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("File not found.");
  if ((data.workspace_id ?? null) !== ws) throw new Error("File is in the wrong place.");
  const bytes = await C.decryptBytes(key, data.ct, blobAad(id, ws));
  if (opts.cache !== false) blobCache.set(id, bytes);
  return bytes;
}

export async function deleteBlob(id: string) {
  blobCache.delete(id);
  if (meta?.local) return;
  await sb.from("blobs").delete().eq("id", id);
}

/** Which of these blobs the server still holds (ids only, a few bytes each: the background videos' 12 hour check). */
export async function blobsPresent(ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (meta?.local) return out;
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await sb.from("blobs").select("id").in("id", ids.slice(i, i + 100));
    if (error) throw error;
    for (const r of data || []) out.add((r as { id: string }).id);
  }
  return out;
}
/** Tests only (web review r1 finding 4): the authority check a shared Kept versions action makes. */
export const __workspaceAuthority = (ws: string, authorId: string | null) => workspaceAuthority(ws, authorId);
/** Tests only: a workspace key in memory, as a workspace this account belongs to would have. */
export function __testWorkspaceKey(ws: string, key: CryptoKey) { WKS.set(ws, key); }
/** Tests only: one download per server version, shared by concurrent readers. */
export const __readVersionsOnce = (stamps: { id: string; updated_at: string | null }[]) => readVersionsOnce(stamps);
/** Tests only: mark an outbox row in place, as sync does (recheck, waitOn), to test commits racing such marks. */
export function __testMarkRow(id: string, patch: Partial<Row>) { const r = outbox.get(id); if (r) Object.assign(r, patch); }
/** Tests only: drop an outbox row as a landed acknowledgement does. */
export function __testDropRow(id: string) { outbox.delete(id); }


// ---------- capacity warnings (design master-capacity v2 section 2.3): the read, the scope and the retry counts ----------
let capacityHook: ((why: "nudge" | "visible") => void) | null = null;
/** src/capacity.ts: the existing 5 s nudge and the return to the page ask it whether a capacity read is due (no timer of its own). */
export function setCapacityHook(f: typeof capacityHook) { capacityHook = f; }
/** The scope a capacity cache belongs to: this project and this account, while it is open and synced (else null). */
export function capacityScope(): { project: string; userId: string; primary: boolean } | null {
  if (snap.status !== "unlocked" || !meta || meta.local) return null;
  // Review r1, 2: the confirmed primary owner of THIS project, any project (meta.primary, from vault_role red, not clamped to
  // the developer's project like meta.red). The function itself checks the owner again on the server.
  return { project: SB_URL, userId: meta.userId, primary: roleConfirmed() && meta.role === "owner" && meta.primary === true };
}
/** Background work may ask the project now: not local only, not paused, not blocked. */
export const capacityQuiet = () => localMode() || loopPause.paused() || quotaBlock.blocked();
// A 402 confined to the aggregate never starts Grace's loop pause. Designate a small vault_probe on the existing
// nudge only, after 15 min, doubling to 4 h. Ordinary pulls do not qualify. A probe 402 enters the normal loop pause.
// Keep the deadline across immediate re-blocks so a healthy probe and a still-refused aggregate cannot alternate fast.
let recoveryBusy = false, recoveryDue = 0, recoveryStep = PAUSE_FIRST_MS;
async function recoverCapacityBlock() {
  const recovery = quotaBlock.state;
  const now = Date.now();
  if (recoveryBusy || recovery?.op !== "capacity" || now < recoveryDue ||
      now < (recovery.at ?? recovery.since) + PAUSE_FIRST_MS || !meta || meta.role !== "owner") return;
  const d: CapacityDispatch = { account: meta, project: SB_URL, userId: meta.userId, recovery, path: "/rest/v1/rpc/vault_probe" };
  if (!canDispatch(d)) return;
  recoveryBusy = true;
  recoveryStep = Math.min(PAUSE_MAX_MS, recoveryStep * 2);
  recoveryDue = now + recoveryStep;
  try {
    if (await ensureSession() !== "ok" || !canDispatch(d)) return;
    let { error, status } = await sb.rpc("vault_probe").abortSignal(dispatchSignal(d));
    if (error && probeMissing({ code: error.code, status }) && canDispatch(d)) {
      const fallback = dispatchSignal({ ...d, path: "/rest/v1/records" });
      ({ error, status } = await sb.from("records").select("id").limit(1).abortSignal(fallback));
    }
    if (!error && status >= 200 && status < 300 && canDispatch(d) && quotaBlock.prove(recovery)) blockLifted();
  } catch { /* an unanswered probe keeps the block and its next deadline */ }
  finally { recoveryBusy = false; }
}

/** Guard the original unlock before and after session lookup, then again in serverFetch after the SDK token wait. */
export async function readVaultCapacity(): Promise<RpcResult> {
  if (!meta) return { ok: false, why: "offline" };
  const d: CapacityDispatch = { account: meta, project: SB_URL, userId: meta.userId, recovery: null, path: CAPACITY_PATH };
  if (!canDispatch(d) || await ensureSession() !== "ok" || !canDispatch(d)) return { ok: false, why: "offline" };
  try {
    const { data, error, status } = await sb.rpc("vault_capacity").abortSignal(dispatchSignal(d));
    if (!error && status >= 200 && status < 300) {
      if (!canDispatch(d)) return { ok: false, why: "offline" };
      recoveryStep = PAUSE_FIRST_MS;
      recoveryDue = 0;
      return { ok: true, data };
    }
    // Review r1, 1: the confirmed block rule only (HTTP 402), never the quota words in another status's body.
    if (confirmedBlock(status, error ?? "", CAPACITY_PATH)) return { ok: false, why: "quota" };
    if (error && probeMissing({ code: error.code, status })) return { ok: false, why: "missing" };
    if (error?.code === "42501" || status === 401 || status === 403) return { ok: false, why: "denied" };
    if (!status || isNetworkError(error)) return { ok: false, why: "offline" };
    return { ok: false, why: "failed" };
  } catch (e) { return { ok: false, why: isNetworkError(e) ? "offline" : "failed" }; }
}
/** Grace's own retry counts on this device, one per record, ids dropped: never ids, titles or contents. */
export function retryFacts(now = Date.now()): RetryFact[] {
  const by = new Map<string, RetryFact>();
  for (const [id, r] of staleRuns) by.set(id, { n: r.n, last: r.last });
  for (const [id, h] of held) {
    const have = by.get(id);
    const last = h.until > now ? now : (have?.last ?? 0);
    by.set(id, { n: Math.max(have?.n ?? 0, h.tries), last: Math.max(have?.last ?? 0, last) });
  }
  return [...by.values()];
}
