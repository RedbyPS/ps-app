// Master 1.89 link: the engine half (core/linkhealth.ts decides and words it; views/LinkLine.tsx draws it).
// Runs on the page that holds the vault (the Mac's main page, the phone, the website, the iPhone web app), as the owner
// of a synced account, from unlock to lock. core/vault.ts hands it a small port and tells it what the live channel
// hears; nothing here reaches into the vault.
//
// What it does, silently:
// - Mends first. A session that is gone is signed in again with the held login (1.88 ensureSession), the live channel
//   is joined again, and one change only download follows: after a wake, when the network comes back, when the app
//   comes to the front, at unlock, and after any gap. Tries wait 2 s doubling to 60 s.
// - A watchdog. "Connected" is not believed: every 5 minutes with nothing heard, one tiny message must be acknowledged
//   by the server within 8 s. If it is not, the socket is replaced.
// - Seconds, not half a minute. After changes are saved, one tiny "look now" goes to the owner's other devices on the
//   private topic they already share (second:<id>, migration 026). They answer with their usual change only download.
//   Paced (review M3): only for what a person edits, only while another device is here now, one per burst and at most
//   one per 5 s per device (the last save of a busy stretch always goes with one message at its end).
// - Who is there. A device says hello when it joins and the others answer once, each sealed with the vault key.
//
// Egress: no new polling and no new table. The messages are about 100 bytes each (a sealed hello about 250) on a
// socket Master already keeps open, and the downloads they start are the change only ones (a probe of a few hundred bytes).
import { BACKOFF_MS, ECHO_EVERY_MS, ECHO_WAIT_KICK_MS, ECHO_WAIT_MS, FORCE_EVERY_MS, FORCE_MAX, GAP_MS, GRACE_MS, HERE_MS, LOOK_EVERY_MS, SEEN_KEEP_MS, backoff, cleanBeat, cleanLinkView,
  linkHealth, makeBeat, mergeSeen, seenFromDocs, type LinkFacts, type LinkRole, type LinkView, type NativeLive, type Seen } from "./linkhealth.ts";
import { checksFirst } from "./keepedits.ts";

export type SessionAnswer = "ok" | "offline" | "signedout";
export interface LinkSnap { status: string; role: string | null; online: boolean; lastSync: string | null; syncError: string | null; pendingCount: number; local: unknown; docs: Map<string, { kind: string; data: unknown }> }
export interface LinkPort {
  role: LinkRole;
  /** Which project and owner this vault is (review M11): the devices heard are kept on this device per owner, so
   *  another owner on the same browser never sees them. Empty: kept for this unlock only. */
  scope?: string;
  snap(): LinkSnap;
  subscribe(f: () => void): () => void;
  /** Whether the client holds this vault's login, signing in again with the held one when it does not. force: the
   *  server just refused the login in hand, so sign in again anyway. now: asked by the person, so skip the 30 s gap. */
  session(force: boolean, now?: boolean): Promise<SessionAnswer>;
  /** No login to use now: the server refused the held one, or none is in hand and none held to sign in with. */
  refused(): boolean;
  /** Only the server's own refusal of the held login (only Lock and unlock helps). Missing: refused() is final. */
  refusedFinal?(): boolean;
  /** Fresh live channels on a fresh socket. */
  resubscribe(): void;
  /** Save what waits, then one change only download. */
  sync(): Promise<void>;
  /** A change only download soon (a burst of signals is one download). */
  pullSoon(): void;
  /** One message on the owner's private topic; "ok" once the server acknowledged it. */
  send(payload: Record<string, unknown>, timeoutMs: number): Promise<"ok" | "error" | "timed out" | "closed">;
  seal(body: unknown): Promise<string | null>;
  open(cipher: string): Promise<unknown>;
  lock(): void;
}

export interface LinkNow { view: LinkView; busy: boolean; note: string }
const HIDDEN: LinkView = { state: "hidden", why: "", since: 0, card: false, mending: false, role: "web", lastSyncAt: 0, other: null };
let now: LinkNow = { view: HIDDEN, busy: false, note: "" };
const subs = new Set<() => void>();
function publish(p: Partial<LinkNow>) {
  const next = { ...now, ...p };
  if (JSON.stringify(next) === JSON.stringify(now)) return;
  now = next;
  subs.forEach((f) => f());
}
export const linkStore = { get: (): LinkNow => now, subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; } };

// ---------- the Mac's Tab list (no vault there: it draws the main page's copy) ----------
let mirror: LinkNow | null = null;
/** Main page: what the Tab list needs. */
export function linkMirrorOut(): LinkNow | null { return now.view.state === "hidden" ? null : now; }
/** The Tab list: the main page's copy. */
export function setLinkMirror(v: unknown) {
  const o = v && typeof v === "object" ? v as Record<string, unknown> : null;
  const view = o ? cleanLinkView(o.view) : null;
  const next = view ? { view, busy: o!.busy === true, note: typeof o!.note === "string" ? o!.note.slice(0, 160) : "" } : null;
  if (JSON.stringify(next) === JSON.stringify(mirror)) return;
  mirror = next;
  subs.forEach((f) => f());
}
export const linkMirror = (): LinkNow | null => mirror;

// ---------- state ----------
let port: LinkPort | null = null;
let unsub: (() => void) | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null, sayTimer: ReturnType<typeof setTimeout> | null = null;
let nonce = "";
let chan: LinkFacts["live"] = "none", liveDownSince = 0, lastHeardAt = 0, echoBusy = false, echoMissed = 0;
let errorSince = 0, lastError: string | null = null, pendingSince = 0, lastPending = 0, onlineSince = 0, wasOnline = true;
let tries = 0, nextTryAt = 0, mending = false, lastTickAt = 0, helloAt = 0, askAt = 0;
let mends = 0;                            // silent tries since the unlock (for tests and the report)
let peerAt = 0;                           // another device was last heard on the live channel (its Master open now)
let lookAt = 0;                           // this device's last "look now"
let saidAt = 0;                           // this device was last heard by the server (an acknowledged message of its own)
let forcedN = 0, forcedAt = 0;            // forced sign ins by the silent tries since the link was last healthy (review L1)
let noLoginSince = 0;                     // since when no login is in hand and none held (review L8)
/** Forced sign ins by the silent tries are capped (review L1): a few at first, then one per 10 minutes. */
const forceAllowed = () => forcedN < FORCE_MAX || T() - forcedAt >= FORCE_EVERY_MS;
let deadLogin = false;                    // the server refused the login in hand: the next try signs in again, whatever this device believes
let native: NativeLive | null = null, nativeKick: (() => void) | null = null;
let hadUp = false;                        // the live channel was up before in this unlock (a later join is a comeback)
let subTries = 0;                         // sockets replaced by a silent try since the channel was last up (or since the last kick)
// The watchdog trusts the server's acknowledgement of a message. Should a server not give any (never seen, but this
// cannot be tried against the real one from a test), the proof would fail for ever and the socket would be replaced
// again and again. So: no acknowledgement on a socket that was replaced and joined again a moment ago means the server
// gives none. From then on, in this unlock, the join's own answer and the library's heartbeat are the proof.
let noAck = false, replaced = false, freshJoinAt = 0;
// Review M12: the fallback is cleared by any acknowledgement, a failed echo never counts as proof that the channel
// carries, and while it lasts the socket is proved afresh every NOACK_RECHECK_MS (one fresh socket, then judged again).
let noAckAt = 0, echoAt = 0;
const NOACK_RECHECK_MS = 30 * 60_000;
/** The server acknowledged a message of this device: the channel carries, and it does give acknowledgements. */
function acked() { lastHeardAt = saidAt = T(); echoMissed = 0; noAck = false; noAckAt = 0; }
/** A project whose server never lets the live channel join (its own Supabase without the topic's rule) is left alone
 *  after this many fresh sockets: the ordinary check every 25 s carries on as it always has, and nothing is said. */
const NEVER_JOINED_TRIES = 3;
let docSeen: Seen[] = [], docSeenOf: unknown = null, docSeenAt = 0;
// Who this device is, for the others (src/devicebeat.ts sets it: the id this device keeps in its own storage and its
// name). Until then a random id for this run, so a page that never says still works.
let ident = { dev: "", name: "" };
export function setLinkIdentity(dev: string, name: string) {
  if (dev === ident.dev && name === ident.name) return;
  ident = { dev, name };
  if (port && chan === "up") void hello("b");
}
export const linkIdentity = () => ident;
const peers = new Map<string, Seen>();   // the random number a device uses this unlock -> who it said it is
let heard: Seen[] = [];                  // who was heard on the live channel, kept on this device between runs
/** The draft's one key for every owner on this device (review M11): whose devices it holds is not known, so it is dropped. */
const OLD_SEEN_KEY = "ps.link.seen";
let seenKey = "";                         // "ps.link.seen:<project>:<owner>" for this unlock, or none
const T = () => Date.now();

function loadHeard(): Seen[] {
  if (!seenKey) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(seenKey) || "[]") as unknown;
    return Array.isArray(raw) ? raw.map((x) => cleanBeat({ v: 1, d: (x as Seen)?.dev, r: (x as Seen)?.role, n: (x as Seen)?.name, at: (x as Seen)?.at }, T()))
      .filter((x): x is Seen => !!x && T() - x.at < SEEN_KEEP_MS && !x.dev.startsWith("run")).slice(0, 12) : [];
  } catch { return []; }
}
let heardSavedAt = 0;
/** Kept on this device (never sent anywhere), written at most every 30 s. */
function saveHeard(now = false) {
  if (!seenKey || (!now && T() - heardSavedAt < 30_000)) return;
  heardSavedAt = T();
  try { localStorage.setItem(seenKey, JSON.stringify(heard.slice(0, 12))); } catch { /* storage off: known again at the next hello */ }
}

function facts(): LinkFacts | null {
  const p = port;
  if (!p) return null;
  const s = p.snap(), t = T();
  const open = s.status === "unlocked" && s.role === "owner" && !s.local;
  // The records are read again only when they changed, and at most every 2 s (a busy sync publishes often).
  if (open && s.docs !== docSeenOf && t - docSeenAt >= 2_000) { docSeenOf = s.docs; docSeenAt = t; docSeen = seenFromDocs(s.docs.values(), { dev: ident.dev, role: p.role }, t); }
  const others = open ? mergeSeen(docSeen, heard.filter((h) => h.dev !== ident.dev)) : [];
  const final = finalRefusal(p), none = !final && p.refused();
  noLoginSince = none ? noLoginSince || t : 0;
  return { open, role: p.role, online: s.online, onlineSince, lastSyncAt: s.lastSync ? Date.parse(s.lastSync) || 0 : 0, syncError: s.syncError, errorSince, refused: final,
    noLoginSince, pending: s.pendingCount, pendingSince, live: liveNow(t), liveDownSince, native, others };
}
/** The server's own refusal (only Lock helps), as against no login in hand for now (review L8: the client may renew it). */
function finalRefusal(p: LinkPort): boolean {
  return p.refusedFinal ? p.refusedFinal() : p.refused();
}
/** A join that has not finished within the grace time counts as down. */
function liveNow(t: number): LinkFacts["live"] {
  return chan === "joining" && liveDownSince > 0 && t - liveDownSince > GRACE_MS ? "down" : chan;
}
function refresh(): LinkView {
  const f = facts();
  const view = f ? linkHealth(f, T()) : HIDDEN;
  publish({ view, ...(view.state === "ok" && !view.mending ? { note: "" } : {}) });
  return view;
}

/** What the vault says now: when an error appeared, since when changes wait, when this device came online. */
function onSnap() {
  const p = port;
  if (!p) return;
  const s = p.snap(), t = T();
  // Since when there has been an error without a break: one error giving way to another is still the same trouble.
  if (!s.syncError) errorSince = 0; else if (!lastError) errorSince = t;
  lastError = s.syncError;
  if (s.pendingCount === 0) pendingSince = 0;
  else if (lastPending === 0 || s.pendingCount < lastPending || !pendingSince) pendingSince = t;   // new, or some left: progress
  lastPending = s.pendingCount;
  if (s.online && !wasOnline) { onlineSince = t; linkKick("online"); }
  wasOnline = s.online;
  schedule(refresh());
}

/** Plan the next silent try (or none: healthy, offline, or a refused login that only Lock mends). */
function schedule(view: LinkView) {
  const p = port;
  if (!p) return;
  const sick = view.state === "broken" || view.state === "slow" || view.mending;
  if (!sick || (view.why === "refused" && finalRefusal(p)) || !p.snap().online) {
    if (!sick) { tries = 0; nextTryAt = 0; forcedN = 0; }
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    return;
  }
  if (retryTimer || mending) return;
  const wait = Math.max(0, nextTryAt - T());
  retryTimer = setTimeout(() => { retryTimer = null; void mend(); }, wait);
}

/** One silent recovery try. */
let mendRun: Promise<SessionAnswer> | null = null;
function mend(byHand = false): Promise<SessionAnswer> {
  if (mendRun) return byHand ? mendRun.catch(() => "offline" as const).then(() => mend(true)) : mendRun;   // the person's press waits for the try in flight, then has its own
  const run = mendOnce(byHand).finally(() => { if (mendRun === run) mendRun = null; });
  mendRun = run;
  return run;
}
async function mendOnce(byHand: boolean): Promise<SessionAnswer> {
  const p = port;
  if (!p) return "offline";
  mending = true; mends++;
  nextTryAt = T() + backoff(tries++);
  let answer: SessionAnswer = "offline";
  try {
    const s = p.snap();
    if (s.status !== "unlocked" || !s.online) return answer;
    // The server refused the login in hand (expired, revoked): sign in again with the held one. Only then, or on a
    // press (review L1): any other fault (the server down, offline) is never mended by a new login. And not for ever:
    // a server that keeps refusing every token gets a few sign ins, then one per 10 minutes, never one a minute.
    const authLike = /jwt|\b401\b|unauthori[sz]ed|permission denied|42501|PGRST30\d|not authenticated|invalid.*token/i.test(s.syncError || "");
    const force = byHand || ((authLike || deadLogin) && forceAllowed());
    if (force && !byHand) { forcedN++; forcedAt = T(); }
    answer = await p.session(force, byHand);
    if (port !== p || answer !== "ok") return answer;
    if (force) deadLogin = false;
    // The library joins again by itself after a socket drops. A fresh socket from here is for the cases it cannot see:
    // on the first try, then every fifth (about every 5 minutes at the 60 s cap), never a reconnect a minute for a day.
    if (liveNow(T()) === "down" && (tries === 1 || tries % 5 === 0)) {
      if (!hadUp && subTries >= NEVER_JOINED_TRIES) { chan = "none"; liveDownSince = 0; }   // this server never lets it join: left alone
      else { subTries++; p.resubscribe(); }
    }
    if (native && native.mode === "service" && !native.up) nativeKick?.();
    await p.sync();
  } catch { /* the next try comes by itself */ }
  finally {
    mending = false;
    if (port === p) schedule(refresh());
  }
  return answer;
}

/** core/vault.ts: the server answered a save with "this login has ended" (expired, revoked). Sign in again now, silently. */
export function linkDeadLogin() {
  const p = port;
  if (!p || deadLogin) return;
  deadLogin = true;
  // Signed in again a moment ago and refused again (review L1): the server is at fault, not the login. The tries go on
  // at their own pace (and the cap) instead of starting over at once.
  if (forcedAt && T() - forcedAt < 3 * 60_000) return;
  tries = 0; nextTryAt = 0;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  setTimeout(() => { if (port === p) void mend(); }, 0);
}
/** Something happened that can break or mend a link (a wake, the network back, the app in front, an unlock): try now. */
export function linkKick(_why: "wake" | "online" | "visible" | "unlock" | "net" | "gap" = "wake") {
  const p = port;
  if (!p || p.snap().status !== "unlocked") return;
  tries = 0; nextTryAt = 0; subTries = 0;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  // After a gap the socket may look open and carry nothing: prove it now instead of at the next 5 minute beat. And
  // when no other device has been heard within the beat (the app was away a while), ask who is here: they answer at
  // once, so the first change made now is said at once (a look now goes only to a device that is here, review M3).
  if (chan === "up") void echo(ECHO_WAIT_KICK_MS).then(() => { if (port === p && chan === "up" && !otherHere()) void hello("h"); });
  void mend();
}

/** From the vault's own nudge: every 5 s, and Master's 20 s one, which still runs when a hidden page's timers are slowed. */
export function linkTick() {
  const p = port;
  if (!p) return;
  const t = T();
  const late = lastTickAt > 0 && t - lastTickAt > GAP_MS;
  lastTickAt = t;
  if (late) linkKick("gap");   // the page was frozen (the laptop slept, the phone paused the app): prove the socket and look now
  const view = refresh();
  // Also when this device has said nothing for 5 minutes, though it heard plenty: the others count it as here only
  // while they hear it (a look now goes only to a device that is here, review M3).
  if (!late && chan === "up" && !echoBusy && t - Math.min(lastHeardAt, saidAt) >= ECHO_EVERY_MS && t - echoAt >= ECHO_EVERY_MS) void echo();
  // A try whose time has come runs from here too: a hidden page's own timers can be held back for minutes.
  if (retryTimer && !mending && nextTryAt <= t) { clearTimeout(retryTimer); retryTimer = null; }
  schedule(view);
}

// ---------- the live channel ----------
/** The watchdog's echo: one tiny message the server must acknowledge. It also tells the other devices this one is here. */
async function echo(waitMs = ECHO_WAIT_MS) {
  const p = port;
  if (!p || echoBusy || chan !== "up") return;
  echoBusy = true;
  echoAt = T();
  try {
    const r = await p.send({ t: "e", s: nonce }, waitMs);
    if (port !== p) return;
    if (r === "ok") { acked(); return; }
    if (chan !== "up") return;   // it closed meanwhile: the status change already started the mending
    // No acknowledgement just after a fresh join: this server gives none. Not proof of anything (the join's answer and
    // the library's heartbeat stay the proof), and proved afresh now and then, never believed for the rest of the unlock.
    if (freshJoinAt > 0 && T() - freshJoinAt < 60_000) { if (!noAck) noAckAt = T(); noAck = true; echoMissed = 0; return; }
    if (noAck && T() - noAckAt < NOACK_RECHECK_MS) return;
    if (noAck) noAckAt = T();
    // "Connected", and nothing comes back: replace the socket now.
    echoMissed++;
    chan = "down"; liveDownSince = liveDownSince || T();
    replaced = true;
    p.resubscribe();
    schedule(refresh());
  } finally { echoBusy = false; }
}
/** Say who this device is (sealed): at each join, and once when another device asks. */
async function hello(t: "h" | "b") {
  const p = port;
  if (!p || chan !== "up") return;
  const c = await p.seal(makeBeat(ident.dev, p.role, ident.name, T()));
  if (!c || port !== p || chan !== "up") return;
  const r = await p.send({ t, s: nonce, c }, ECHO_WAIT_MS);
  if (port !== p) return;
  if (r === "ok") acked();
  else if (chan === "up") void echo();   // joined, and the first message got no answer: let the watchdog judge it now
}
/** core/vault.ts: the channel's status changed. */
export function linkChannel(status: string) {
  const p = port;
  if (!p) return;
  if (status === "SUBSCRIBED") {
    const comeback = hadUp && chan !== "up";
    chan = "up"; liveDownSince = 0; lastHeardAt = T(); saidAt = saidAt || T(); echoMissed = 0; hadUp = true; subTries = 0;
    if (replaced) { replaced = false; freshJoinAt = T(); }
    void hello("h");
    if (comeback) p.pullSoon();   // signals may have been missed while it was down: one change only download
  } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
    if (chan !== "down") { chan = "down"; liveDownSince = liveDownSince || T(); }
  }
  schedule(refresh());
}
/** core/vault.ts: a fresh channel was made (joining) or dropped for good (none). */
export function linkChannelMade(on: boolean) {
  if (!port) return;
  if (!on) { chan = "none"; liveDownSince = 0; }
  else if (chan !== "down") { chan = "joining"; liveDownSince = T(); }   // down stays down (since when it broke) until the new one is joined
  refresh();
}
/** core/vault.ts: a "link" message from another of the owner's devices. */
export function linkHeard(payload: unknown) {
  const p = port;
  const m = payload && typeof payload === "object" ? payload as { t?: unknown; s?: unknown; c?: unknown } : null;
  if (!p || !m || typeof m.s !== "string" || m.s.length > 24 || m.s === nonce) return;
  const t = T(), from = m.s;
  lastHeardAt = t; peerAt = t;
  const known = (who: Seen) => {
    peers.set(from, who);
    heard = mergeSeen(heard.filter((h) => h.dev !== who.dev), [{ ...who, at: t }]).sort((a, b) => b.at - a.at);
    saveHeard();
    refresh();
  };
  if (typeof m.c === "string" && m.c.length <= 1024) {
    void p.open(m.c).then((body) => { const who = cleanBeat(body, T()); if (who && port === p && who.dev !== ident.dev) known(who); }).catch(() => {});
  } else {
    const who = peers.get(from);
    if (who) known(who);
    else if (t - askAt > 20_000) { askAt = t; void hello("h"); }   // heard, not known: ask once (it answers with who it is)
  }
  if (m.t === "s") p.pullSoon();                                   // it saved something: look now
  if (m.t === "h" && t - helloAt > 20_000) { helloAt = t; void hello("b"); }   // it just joined: tell it who is here
}
/** Kinds whose saves are routine bookkeeping, never something the other device waits for. */
const QUIET_KINDS = new Set(["screentime", "stline", "sstat", "linkdev", "bgdev", "phonedev"]);
/** Saves a person made (review M3): not the bookkeeping above, and not what machines write (calendar, brief, the mail
 *  feeds, the Second Computer's jobs and messages: core/keepedits.ts checksFirst). Those reach the other device with
 *  its ordinary paced check, as they did before 1.89. */
const lookKind = (k: string) => !QUIET_KINDS.has(k) && checksFirst(k);
/** Another device was heard within the beat: its Master is open now and listening. */
const otherHere = () => peerAt > 0 && T() - peerAt < HERE_MS;
/** core/vault.ts: changes of these kinds just reached the server. One "look now" for a burst, at most one per 5 s
 *  (a save inside that time is carried by one message at its end), and none while no other device is here now. */
export function linkSaved(kinds: Iterable<string>) {
  if (!port || chan !== "up" || !otherHere() || ![...kinds].some(lookKind)) return;
  if (sayTimer) return;   // one is planned already: it carries this save too
  const wait = Math.min(LOOK_EVERY_MS, Math.max(150, lookAt + LOOK_EVERY_MS - T()));
  sayTimer = setTimeout(() => {
    sayTimer = null;
    const p = port;
    if (!p || chan !== "up" || !otherHere()) return;
    lookAt = T();
    void p.send({ t: "s", s: nonce }, ECHO_WAIT_MS).then((r) => { if (port === p && r === "ok") acked(); });
  }, wait);
}

// ---------- the phone's native live link (contract-189 live:state; src/linkphone.ts feeds it) ----------
export function setNativeLive(v: NativeLive | null, kick?: () => void) {
  native = v;
  if (kick) nativeKick = kick;
  if (port) schedule(refresh());
}

// ---------- the buttons ----------
/** "signin": sign in again now with the held login, join again, download. "lock": the existing Lock (a refused login). */
export async function linkAct(op: unknown): Promise<void> {
  const p = port;
  if (!p || now.busy) return;
  if (op === "lock") { p.lock(); return; }
  if (op !== "signin") return;
  publish({ busy: true, note: "" });
  tries = 0; nextTryAt = 0;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  let r: SessionAnswer = "offline";
  try { r = await mend(true); } finally {
    if (port === p) {
      const v = refresh();
      publish({ busy: false, note: v.state !== "broken" ? "" : r === "ok" ? "Signed in. Still no answer from the server." : r === "signedout" && p.refused() ? "" : "No answer from the server yet." });
    }
  }
}

// ---------- start and stop (core/vault.ts startLoops, stopLoops) ----------
export function startLink(p: LinkPort) {
  stopLink();
  port = p;
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  nonce = Array.from(b, (x) => "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36]).join("");
  try { localStorage.removeItem(OLD_SEEN_KEY); } catch { /* storage off */ }
  seenKey = p.scope ? `${OLD_SEEN_KEY}:${p.scope}` : "";
  heard = loadHeard();
  if (!ident.dev) ident = { dev: `run${nonce}`, name: "" };
  const s = p.snap(), t = T();
  wasOnline = s.online; onlineSince = t; lastError = s.syncError; errorSince = s.syncError ? t : 0; lastPending = s.pendingCount; pendingSince = s.pendingCount ? t : 0;
  lastTickAt = t; lastHeardAt = t; saidAt = t;
  unsub = p.subscribe(onSnap);
  refresh();
}
export function stopLink() {
  unsub?.(); unsub = null;
  if (retryTimer) clearTimeout(retryTimer);
  if (sayTimer) clearTimeout(sayTimer);
  retryTimer = sayTimer = null;
  if (port && heard.length) saveHeard(true);
  heard = []; seenKey = "";   // review M11: nothing of this owner's stays in memory for the next unlock
  port = null; mendRun = null;
  chan = "none"; liveDownSince = 0; echoBusy = false; echoMissed = 0; tries = 0; nextTryAt = 0; mending = false; hadUp = false; deadLogin = false; mends = 0; subTries = 0; noAck = false; replaced = false; freshJoinAt = 0; noAckAt = 0; echoAt = 0;
  docSeen = []; docSeenOf = null; docSeenAt = 0;
  errorSince = 0; lastError = null; pendingSince = 0; lastPending = 0; helloAt = 0; askAt = 0;
  peerAt = 0; lookAt = 0; saidAt = 0; forcedN = 0; forcedAt = 0; noLoginSince = 0;
  peers.clear();
  publish({ view: HIDDEN, busy: false, note: "" });
}
/** Dev pages and render captures only (fictional data, no vault session): show the line in a given state. */
export function __devLink(v: LinkNow | null) { publish(v ?? { view: HIDDEN, busy: false, note: "" }); }
/** For tests and the report: the numbers behind the line. */
export const linkDebug = () => ({ chan, liveDownSince, lastHeardAt, echoMissed, tries, mends, subTries, noAck, nextTryAt, errorSince, pendingSince, heard: heard.length, peers: peers.size, backoffCap: BACKOFF_MS[BACKOFF_MS.length - 1], grace: GRACE_MS,
  peerAt, lookAt, saidAt, forcedN });
