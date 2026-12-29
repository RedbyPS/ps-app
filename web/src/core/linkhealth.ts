// Master 1.89 link (the developer, 11 Dec 2026: "phone and Mac always linked"): the pure half. Is this device really syncing, when did
// it last sync, when was the other device (the Mac or the phone) last seen syncing, and what the quiet line says.
// The engine is core/linkwatch.ts (timers, recovery, the watchdog); the line is views/LinkLine.tsx.
//
// Why: in 1.87 the Mac lost its server login after an update and nothing said so for 11 hours (v188 cal401). 1.88 signs
// in again by itself. This adds the proof: a link that stops is seen within seconds, mended silently where it can be,
// said calmly when it cannot, and raised as a card after 10 minutes (contract-189 C2).
//
// Quiet: a healthy link is one muted line. No sound, no notification, no card.
// Zero knowledge: nothing here talks to a server. What travels (core/linkwatch.ts) is a random number per unlock and,
// encrypted with the vault key, this device's kind, name and times.
// Pure: no vault, no React, no timers. Tested in tests/linkhealth.test.ts.
import { isQuotaRefusal } from "./refused.ts";

export type LinkRole = "mac" | "phone" | "web";
const ROLES: LinkRole[] = ["mac", "phone", "web"];

/** A fault younger than this is mended silently and never shown (a blip while the VPN reconnects). */
export const GRACE_MS = 15_000;
/** A break that lasts this long while this device is online raises the card (C2). */
export const CARD_AFTER_MS = 10 * 60_000;
/** The watchdog: with nothing heard on the live channel for this long, one tiny echo proves it still delivers. */
export const ECHO_EVERY_MS = 5 * 60_000;
/** How long the echo may take to come back. */
export const ECHO_WAIT_MS = 8_000;
/** After a wake or a network change the socket is the first suspect: its echo gets less time. */
export const ECHO_WAIT_KICK_MS = 4_000;
/** Changes normally leave within a second. Waiting this long, the engine quietly looks why (nothing is shown yet). */
export const PENDING_SLOW_MS = 10_000;
/** Changes that have waited this long to go up, with none leaving, count as stuck. */
export const PENDING_STUCK_MS = 90_000;
/** No download that worked for this long while unlocked and online: the sync loop itself is stuck. */
export const STALE_MS = 30 * 60_000;
/** The other device counts as "here now" while it was heard within the echo beat plus a little. */
export const HERE_MS = ECHO_EVERY_MS + 60_000;
/** The lasting "last seen" record is written at most this often, and only while the device is in use. */
export const BEAT_EVERY_MS = 3_600_000;
/** A device not seen for this long is forgotten (its record is deleted by the next beat). */
export const SEEN_KEEP_MS = 90 * 86_400_000;
/** Times from a clock more than this far ahead are ignored (they would read "just now" for ever). */
export const FUTURE_SKEW_MS = 5 * 60_000;
/** "Look now" pace (review M3): at most one per this long per device; saves inside it go with one message at its end. */
export const LOOK_EVERY_MS = 5_000;
/** Forced sign ins by the silent tries (review L1): this many, then at most one per FORCE_EVERY_MS until healthy. */
export const FORCE_MAX = 3;
export const FORCE_EVERY_MS = 10 * 60_000;
/** The page was frozen (the laptop slept, the phone paused the app) when a 5 s tick comes this late. */
export const GAP_MS = 30_000;

/** Wait before the next silent recovery try: 2 s doubling to a 60 s cap, spread a little so two devices never knock at once. */
export const BACKOFF_MS = [2_000, 4_000, 8_000, 16_000, 32_000, 60_000] as const;
export function backoff(tries: number, rnd = Math.random()): number {
  const base = BACKOFF_MS[Math.min(Math.max(0, Math.floor(tries)), BACKOFF_MS.length - 1)];
  return Math.round(base * (0.85 + 0.3 * Math.min(1, Math.max(0, rnd))));
}

// ---------- the phone's native live link (contract-189 "live:state") ----------
export interface NativeLive { up: boolean; since: number; lastEventAt: number; mode: "service" | "pulse" | "off" }
/** What the phone shell said, or null when it is not that message (an older shell never answers: the page's own channel decides). */
export function cleanNativeLive(m: unknown): NativeLive | null {
  const o = m && typeof m === "object" ? m as Record<string, unknown> : null;
  if (!o || typeof o.up !== "boolean") return null;
  const mode = o.mode === "service" || o.mode === "pulse" || o.mode === "off" ? o.mode : null;
  if (!mode) return null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  return { up: o.up, since: n(o.since), lastEventAt: n(o.lastEventAt), mode };
}

// ---------- who else is there ----------
export interface Seen { dev: string; role: LinkRole; name: string; at: number }
const DEV = /^[a-z0-9:_-]{4,40}$/i;
const cleanName = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 40) : "");
const okTime = (t: unknown, now: number) => (typeof t === "number" && Number.isFinite(t) && t > 0 && t - now < FUTURE_SKEW_MS ? Math.round(t) : 0);

/** What a device says about itself on the live channel (sealed with the vault key before it leaves). */
export interface Beat { v: 1; d: string; r: LinkRole; n: string; at: number }
export function makeBeat(dev: string, role: LinkRole, name: string, now: number): Beat {
  return { v: 1, d: dev, r: role, n: cleanName(name), at: now };
}
export function cleanBeat(v: unknown, now: number): Seen | null {
  const o = v && typeof v === "object" ? v as Record<string, unknown> : null;
  if (!o || o.v !== 1 || typeof o.d !== "string" || !DEV.test(o.d) || !ROLES.includes(o.r as LinkRole)) return null;
  return { dev: o.d, role: o.r as LinkRole, name: cleanName(o.n), at: okTime(o.at, now) || now };
}

/** The lasting record (kind "linkdev"): one tiny encrypted record per Mac and phone, so "last seen" survives the two
 *  not being open at the same time. Same shape as the Backgrounds per device record, its own kind so switching that
 *  feature off still writes nothing of its own. */
export interface LinkDev { dev: string; kind: LinkRole; name: string; seen: string }
export function cleanLinkDev(v: unknown): LinkDev | null {
  const o = v && typeof v === "object" ? v as Record<string, unknown> : null;
  if (!o || typeof o.dev !== "string" || !DEV.test(o.dev) || !ROLES.includes(o.kind as LinkRole) || typeof o.seen !== "string" || !Number.isFinite(Date.parse(o.seen))) return null;
  return { dev: o.dev, kind: o.kind as LinkRole, name: cleanName(o.name), seen: new Date(Date.parse(o.seen)).toISOString() };
}
/** Should this device write its lasting record now? New, renamed, or an hour went by AND it was used since the last
 *  one: an idle Mac that only keeps asking "anything new?" writes nothing (so it never wakes the phone for nothing). */
export function beatDue(prev: LinkDev | null, next: { kind: LinkRole; name: string }, activeAt: number, now: number): boolean {
  if (!prev) return true;
  const seen = Date.parse(prev.seen);
  if (prev.kind !== next.kind || (cleanName(next.name) && prev.name !== cleanName(next.name))) return now - seen > 60_000;
  if (seen - now > FUTURE_SKEW_MS) return true;   // written by a wrong clock: put it right
  return now - seen >= BEAT_EVERY_MS && activeAt > seen;
}
/** The record this device writes for itself (review M13): the stored record with its four fields put in and every
 *  other field kept as it was, so what a newer build added survives this build's beat. */
export function linkDevRecord(raw: unknown, next: LinkDev): Record<string, unknown> {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return { ...o, dev: next.dev, kind: next.kind, name: next.name, seen: next.seen };
}
/** Records of devices not seen for 90 days (a browser whose storage was cleared never comes back under its old id).
 *  Only a record this build understands, with a time it can read that is really that old (review M13): a kind of
 *  device a newer build knows, or a time it cannot read, is left alone. */
export function staleLinkDevs(recs: { id: string; data: unknown }[], now: number): string[] {
  return recs.filter((r) => {
    const d = cleanLinkDev(r.data);
    const at = d ? Date.parse(d.seen) : NaN;
    return !!d && Number.isFinite(at) && at <= now && now - at > SEEN_KEEP_MS;
  }).map((r) => r.id);
}

/** The other devices from records this vault already holds: the link's own records first, then what older builds
 *  write anyway (the device record for backgrounds, the phone's record, screen time saves). Nothing is asked for. */
export function seenFromDocs(docs: Iterable<{ kind: string; data: unknown }>, me: { dev: string; role: LinkRole }, now: number): Seen[] {
  const out = new Map<string, Seen>();
  const take = (s: Seen) => { if (!s.at || s.dev === me.dev) return; const o = out.get(s.dev); if (!o || s.at > o.at) out.set(s.dev, o && !s.name ? { ...s, name: o.name } : s); };
  for (const d of docs) {
    const x = d.data && typeof d.data === "object" ? d.data as Record<string, unknown> : null;
    if (!x) continue;
    if (d.kind === "linkdev") {
      const r = cleanLinkDev(x);
      if (r) take({ dev: r.dev, role: r.kind, name: r.name, at: okTime(Date.parse(r.seen), now) });
    } else if (d.kind === "bgdev") {
      if (typeof x.dev === "string" && DEV.test(x.dev) && ROLES.includes(x.kind as LinkRole)) take({ dev: x.dev, role: x.kind as LinkRole, name: cleanName(x.name), at: okTime(Date.parse(String(x.seen || "")), now) });
    } else if (d.kind === "phonedev") {
      if (typeof x.dev === "string" && DEV.test(x.dev)) take({ dev: `p:${x.dev}`, role: "phone", name: cleanName(x.name), at: okTime(Date.parse(String(x.seen || "")), now) });
    } else if (d.kind === "screentime") {
      // A screen time save names where it was counted: the phone app ("gos") or a Mac. Never this device's own kind.
      const role: LinkRole | null = x.device === "gos" ? "phone" : x.device === "mac" ? "mac" : null;
      if (role && role !== me.role) take({ dev: `st:${role}`, role, name: "", at: okTime(Date.parse(String(x.updatedAt || "")), now) });
    }
  }
  return [...out.values()];
}
/** Two lists of sightings as one: the newest time per device, a name from either. */
export function mergeSeen(a: Seen[], b: Seen[]): Seen[] {
  const out = new Map<string, Seen>();
  for (const s of [...a, ...b]) { const o = out.get(s.dev); if (!o) out.set(s.dev, s); else out.set(s.dev, { ...(s.at > o.at ? s : o), name: (s.at > o.at ? s.name : o.name) || o.name || s.name }); }
  return [...out.values()];
}
/** The device this one is linked with: for a Mac its phone, for a phone its Mac, for a browser whichever was seen
 *  last. With none of that kind, the newest other device; null when this is the only one. */
export function pickOther(role: LinkRole, others: Seen[]): Seen | null {
  const newest = (l: Seen[]) => l.reduce<Seen | null>((b, s) => (!b || s.at > b.at ? s : b), null);
  const want: LinkRole[] = role === "mac" ? ["phone"] : role === "phone" ? ["mac"] : ["mac", "phone"];
  return newest(others.filter((s) => want.includes(s.role))) ?? newest(others.filter((s) => s.role !== "web")) ?? null;
}

// ---------- health ----------
export interface LinkFacts {
  /** Unlocked as the owner of a synced account. Anything else shows nothing. */
  open: boolean;
  role: LinkRole;
  online: boolean;
  /** Since when this device has been online (0: not known). A break only counts while online. */
  onlineSince: number;
  /** The last download that worked (0: never). */
  lastSyncAt: number;
  syncError: string | null;
  /** When the sync error appeared (0: none). */
  errorSince: number;
  /** The server refused the login this vault holds (a new passphrase elsewhere): only Lock and unlock helps. */
  refused: boolean;
  /** Since when this vault has had no login in hand and none held to sign in with (0 or missing: it has one). Not the
   *  server's refusal: the client may still renew it, so it gets the grace time and the tries go on (review L8). */
  noLoginSince?: number;
  pending: number;
  /** Since when changes have waited to go up with none leaving (0: nothing waits). */
  pendingSince: number;
  /** This page's own live channel. "none": this page has none (and needs none). */
  live: "none" | "joining" | "up" | "down";
  /** Since when the live channel has not been up (0: it is up). */
  liveDownSince: number;
  /** The phone shell's own live link, or null (not a phone, or an older shell that does not answer). */
  native: NativeLive | null;
  others: Seen[];
}
export type LinkState = "hidden" | "ok" | "slow" | "offline" | "broken";
export type LinkWhy = "" | "refused" | "server" | "stuck" | "stale" | "live" | "native";
export interface LinkView {
  state: LinkState;
  why: LinkWhy;
  /** Broken or slow since (0 otherwise). */
  since: number;
  /** Broken long enough, online, for the card. */
  card: boolean;
  /** A fault is being mended silently right now (inside the grace time, or slow): the engine keeps trying. */
  mending: boolean;
  role: LinkRole;
  lastSyncAt: number;
  other: (Seen & { here: boolean }) | null;
}

export function linkHealth(f: LinkFacts, now: number): LinkView {
  const o = pickOther(f.role, f.others);
  const other = o ? { ...o, here: now - o.at < HERE_MS } : null;
  const base = { why: "" as LinkWhy, since: 0, card: false, mending: false, role: f.role, lastSyncAt: f.lastSyncAt, other };
  if (!f.open) return { ...base, state: "hidden", other: null };
  if (!f.online) return { ...base, state: "offline" };
  // A change the server holds back for the account's storage limit has its own words (core/refused.ts): not a broken link.
  const quota = isQuotaRefusal(f.syncError);
  let why: LinkWhy = "", since = 0;
  let soft = false;
  if (f.refused) { why = "refused"; since = f.errorSince || now; }
  else if (f.noLoginSince) { why = "refused"; since = f.noLoginSince; soft = true; }
  // A sync error that a later download outlived is not the link (that download worked).
  else if (f.syncError && !quota && f.errorSince > 0 && f.errorSince >= f.lastSyncAt) { why = "server"; since = f.errorSince; }
  else if (!quota && f.pending > 0 && f.pendingSince > 0 && now - f.pendingSince >= PENDING_STUCK_MS) { why = "stuck"; since = f.pendingSince; }
  // Counted from the last download or from when this device came online or was unlocked, whichever is later: a Mac
  // opened after a day off is not "stale" while its first download is still on its way.
  else if (Math.max(f.lastSyncAt, f.onlineSince) > 0 && now - Math.max(f.lastSyncAt, f.onlineSince) >= STALE_MS) { why = "stale"; since = Math.max(f.lastSyncAt, f.onlineSince) + STALE_MS; }
  // Changes that should have left by now: nothing to say yet, but the engine looks (a login the server stopped taking shows up here first).
  const slowSave = !why && !quota && f.pending > 0 && f.pendingSince > 0 && now - f.pendingSince >= PENDING_SLOW_MS;
  if (why) {
    since = Math.max(since, f.onlineSince);   // time spent offline is not a break
    const age = now - since;
    if ((why !== "refused" || soft) && age < GRACE_MS) return { ...base, state: "ok", mending: true };
    return { ...base, state: "broken", why, since, card: age >= CARD_AFTER_MS };
  }
  // Still syncing (the paced check every 25 s), only not within seconds: said calmly, never a card.
  if (f.live === "down" && f.liveDownSince > 0) {
    const s = Math.max(f.liveDownSince, f.onlineSince);
    return now - s < GRACE_MS ? { ...base, state: "ok", mending: true } : { ...base, state: "slow", why: "live", since: s, mending: true };
  }
  if (f.native && f.native.mode === "service" && !f.native.up) {
    const s = Math.max(f.native.since || now, f.onlineSince);
    return now - s < GRACE_MS ? { ...base, state: "ok", mending: true } : { ...base, state: "slow", why: "native", since: s, mending: true };
  }
  return { ...base, state: "ok", mending: slowSave };
}

// ---------- words ----------
/** "just now", "4 min ago", "2 h ago", "3 days ago" (the same steps as the Meetings line, core/calstatus.ts). */
export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "1 day ago" : `${d} days ago`;
}
const ROLE_WORD: Record<LinkRole, string> = { mac: "Mac", phone: "Phone", web: "Browser" };
const THIS_WORD: Record<LinkRole, string> = { mac: "This Mac", phone: "This phone", web: "This browser" };
export const SIGNED_OUT_WORDS = "Signed out on the server. Lock and unlock to reconnect.";   // the existing line (core/vault.ts)
export const OFFLINE_WORDS = "Offline. Changes are saved on this device and will sync.";      // the existing line (core/vault.ts)

/** The headline of a broken link: the two devices by name when they are a Mac and a phone. */
export function brokenTitle(v: LinkView): string {
  const o = v.other?.role;
  if ((v.role === "mac" && o === "phone") || (v.role === "phone" && o === "mac")) return "Mac and phone are not syncing";
  if (o) return "Your devices are not syncing";
  return `${THIS_WORD[v.role]} is not syncing`;
}
export interface LinkWords {
  tone: "ok" | "calm" | "bad";
  /** The one line. Empty: show nothing. */
  line: string;
  /** A second, smaller sentence (broken only). */
  detail: string;
  /** The button, or null. "signin": sign in again with the held login. "lock": the existing Lock, for a refused login. */
  action: { id: "signin" | "lock"; label: string } | null;
}
export function linkWords(v: LinkView, now: number): LinkWords {
  if (v.state === "hidden") return { tone: "ok", line: "", detail: "", action: null };
  const synced = v.lastSyncAt ? `Synced ${ago(v.lastSyncAt, now)}` : "Not synced yet";
  const other = v.other ? `${ROLE_WORD[v.other.role]} seen ${ago(v.other.at, now)}` : "";
  const both = other ? `${synced} · ${other}` : synced;
  if (v.state === "offline") return { tone: "calm", line: OFFLINE_WORDS, detail: "", action: null };
  if (v.state === "slow") return { tone: "calm", line: `${both} · ${v.why === "native" ? "instant notifications are reconnecting" : "live updates are reconnecting"}`, detail: "", action: null };
  if (v.state === "broken") {
    const last = v.lastSyncAt ? `Last synced ${ago(v.lastSyncAt, now)}.` : "";
    if (v.why === "refused") return { tone: "bad", line: brokenTitle(v), detail: SIGNED_OUT_WORDS, action: { id: "lock", label: "Lock" } };
    return { tone: "bad", line: brokenTitle(v), detail: `${last} Master keeps trying by itself.`.trim(), action: { id: "signin", label: "Sign in again" } };
  }
  return { tone: "ok", line: both, detail: "", action: null };
}

/** What a screen reader is told (review L9): the line's words once when the state changes, never again as the minutes
 *  move on ("4 min ago" every 20 seconds). Nothing at first sight: the line itself is there to be read. */
export interface LinkSaid { key: string; text: string }
export function linkAnnounce(prev: LinkSaid | null, v: LinkView, now: number): LinkSaid {
  const key = `${v.state}:${v.why}:${v.card ? 1 : 0}`;
  if (!prev) return { key, text: "" };
  return prev.key === key ? prev : { key, text: linkWords(v, now).line };
}

// ---------- the Mac's card and what goes to the Tab list ----------
/** The island card after a break of 10 minutes (ps-mac Toast.showCard: an id, a title, a line, up to three buttons). */
export function linkCard(v: LinkView, now: number): { id: string; title: string; sub: string; sticky: boolean; actions: { id: string; label: string }[] } | null {
  if (v.state !== "broken" || !v.card) return null;
  const w = linkWords(v, now);
  // One card per break: the id carries when it began, so a dismissed card stays away until the next break.
  return { id: `lk:${Math.round(v.since / 1000).toString(36)}`, title: w.line, sub: w.detail, sticky: false,
    actions: [...(w.action ? [{ id: w.action.id, label: w.action.label }] : []), { id: "dismiss", label: "Dismiss" }] };
}
/** The engine's view as it travels to the Mac's Tab list (the main page holds the vault; the list only draws it). */
export function cleanLinkView(v: unknown): LinkView | null {
  const o = v && typeof v === "object" ? v as Record<string, unknown> : null;
  const states: LinkState[] = ["hidden", "ok", "slow", "offline", "broken"], whys: LinkWhy[] = ["", "refused", "server", "stuck", "stale", "live", "native"];
  if (!o || !states.includes(o.state as LinkState) || !ROLES.includes(o.role as LinkRole)) return null;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.round(x) : 0);
  const ot = o.other && typeof o.other === "object" ? o.other as Record<string, unknown> : null;
  const other = ot && ROLES.includes(ot.role as LinkRole) && n(ot.at)
    ? { dev: typeof ot.dev === "string" ? ot.dev.slice(0, 40) : "", role: ot.role as LinkRole, name: cleanName(ot.name), at: n(ot.at), here: ot.here === true } : null;
  return { state: o.state as LinkState, why: whys.includes(o.why as LinkWhy) ? o.why as LinkWhy : "", since: n(o.since), card: o.card === true, mending: o.mending === true,
    role: o.role as LinkRole, lastSyncAt: n(o.lastSyncAt), other };
}
/** The contract's `link:state` for the Mac shell (contract-189, Interfaces): sent only if the island ever shows the link. */
export function linkStateMessage(v: LinkView): { ok: boolean; lastSyncAt: number; otherDevice: { name: string; lastSeenAt: number } | null; reason: string } {
  return { ok: v.state === "ok" || v.state === "hidden", lastSyncAt: v.lastSyncAt,
    otherDevice: v.other ? { name: v.other.name || ROLE_WORD[v.other.role], lastSeenAt: v.other.at } : null, reason: v.state === "ok" || v.state === "hidden" ? "" : v.why || v.state };
}
