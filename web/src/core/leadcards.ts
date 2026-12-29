// Instantly reply cards (the developer, 30 Oct 2026: "notify me of any reply", then "filter out auto replies to
// focus on human replies"). One card per Instantly thread whose newest reply from a lead the developer has not
// dismissed yet, in the same top right stack as client emails (tone "lead"), with Open in Instantly,
// Remind me in, Dismiss and swipe. READ ONLY: nothing here answers, labels or changes anything in Instantly.
// Source: the "irep" record (instantly-replies feed and the webhook, about every minute), which also holds
// promos and newsletters landing in the sending inboxes: only replies to a campaign, or in a thread the developer
// wrote in by hand, count. Auto replies (out of office, "this is an automated response", bounces, ticket
// systems, "no longer with the company") never raise a card.
// Dismissed and reminded are kept in settings.leadCards (encrypted with the rest of the settings), so a
// Dismiss on the Mac clears the phone too. Only replies after leadCards.since count, so old ones never flood in.
// The card id is the Instantly EMAIL id (2 Nov 2026): the same reply first comes by webhook, often without its
// thread id, and a minute later from the feed with it. Keyed by thread, the card changed id in between, so
// the phone took the first notification away and posted a second one for the same email. Dismissed and
// reminded stay keyed by thread (one card per thread) and are also honoured under the email id.
import { plainText } from "./plaintext.ts";
import type { LeadCardState } from "./model";
import { firstSentences } from "./mail.ts";
import { QUIET_DAYS, englishAuto, leadKind, rulesKind, type KindLookup, type MailKind, type MailKindBy, type MailKindState } from "./mailkind.ts";

export interface IRep {
  id?: string; threadId?: string | null; lead?: string; from?: string; fromName?: string | null; account?: string;
  at?: string | null; subject?: string | null; opening?: string | null; campaignId?: string | null; url?: string | null; type?: string;
}
export interface LeadCard { id: string; key: string; email: string; rev: string; title: string; sub: string; body: string; url: string; at: string; fresh: boolean;
  /** For the Tab list's email panel (core/overlaymail.ts): the first name, the company domain and the subject on their own. */
  name?: string; company?: string; subject?: string;
  /** Master 1.89 human or automated (core/mailkind.ts): who wrote it and who decided; check: the Mac's check is still to come;
   *  from and opening: what that check reads (the sender and the opening already in the vault); rules: the rules' own answer. */
  kind?: MailKind; kindBy?: MailKindBy; kindAt?: number; check?: boolean; from?: string; opening?: string; rules?: MailKind;
  /** Review Astra H6: both identities as the feed gave them, for the client test before any cloud check (core/mailkindscan.ts):
   *  the actual sender and the campaign's lead. Empty when the feed had none: an unknown identity keeps the email on the Mac. */
  sender?: string; lead?: string }
/** Master 1.89: whose list to make. mk and on: settings.mailKind and the switch (core/mailkind.ts); want: the people (as always)
 *  or the quieter list; local: the Mac's own answers of this run. */
export interface LeadOpts { mk?: MailKindState; on?: boolean; want?: MailKind; local?: KindLookup }
/** The options from the settings, for every reader: `leadCards(feed, st.leadCards, now, max, kindOpts(st))`. */
export const kindOpts = (st: { mailKind?: MailKindState; mailKindOff?: boolean } | null | undefined, extra: Partial<LeadOpts> = {}): LeadOpts =>
  ({ mk: st?.mailKind, on: st?.mailKindOff !== true, ...extra });

/** The remind picker on a lead card: as client emails, 15 minutes, 5 per wheel step, 5 minutes to 4 hours. */
export const LEAD_REMIND = { start: 15, step: 5, min: 5, max: 240 } as const;
const UNIBOX = "https://app.instantly.ai/app/unibox";
const FREE = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|yandex|zoho)\./i;

// Auto replies: the patterns live in core/mailkind.ts now (Master 1.89), with the other rules.
/** An auto reply, not a person: out of office, automated acknowledgements, bounces, ticket systems. */
export function isAutoReply(r: IRep): boolean { return englishAuto(r); }

/** A real reply: to one of the developer's campaigns, or in a thread he wrote in by hand (not a promo to a sending inbox). */
export function isLeadReply(r: IRep, handThreads: Set<string>): boolean {
  return !!r.id && !!r.at && !Number.isNaN(Date.parse(r.at)) && (!!r.campaignId || (!!r.threadId && handThreads.has(r.threadId)));
}

const clean = (s: string) => s.replace(/[^\w-]/g, "").slice(0, 36);
/** One card per thread: the thread when Instantly gave one, else the email. */
const cardKey = (r: IRep) => clean(r.threadId || r.id || "");
/** The email itself: the same from the webhook and from the minute feed. */
const emailKey = (r: IRep) => clean(r.id || "");
/** A remind for this reply: under the thread for this very reply, or under the email (any time: one email, one reply). */
const remindOf = (st: LeadCardState | undefined, key: string, email: string, at: string) => {
  const m = st?.remind?.[key];
  if (m && m.for === at) return m;
  const e = email && email !== key ? st?.remind?.[email] : undefined;
  return e || undefined;
};
const reminding = (st: LeadCardState | undefined, key: string, email: string, at: string, now: number) => {
  const m = remindOf(st, key, email, at);
  return !!m && Date.parse(m.at) > now;
};
/** a is the same time as b or later. By the clock, not the text: the webhook writes "...00Z" where the feed
 *  writes "...00.000Z" for the same second, and as text the first sorts after the second. */
const notBefore = (a: string, b: string) => { const x = Date.parse(a), y = Date.parse(b); return Number.isNaN(x) || Number.isNaN(y) ? a >= b : x >= y; };
/** Dismissed: this email (one email, one card, whatever time its copy carries), or the thread up to this reply. */
const dismissed = (st: LeadCardState | undefined, key: string, email: string, at: string) =>
  !!(email && st?.seen?.[email]) || !!(st?.seen?.[key] && notBefore(st.seen[key], at));

function nameOf(r: IRep) {
  const n = (r.fromName || "").replace(/["']/g, "").trim();
  if (n && !n.includes("@")) return n.split(/\s+/)[0];
  const local = (r.from || r.lead || "").split("@")[0] || "A lead";
  return local.charAt(0).toUpperCase() + local.slice(1);
}
function companyOf(r: IRep) {
  const d = (r.from || r.lead || "").split("@")[1] || "";
  return d && !FREE.test(d) ? d.toLowerCase() : "";
}

/** Newest human reply per thread, after `since`, not dismissed or reminded for later. Newest first. */
export function leadCards(feed: { replies?: IRep[]; sent?: IRep[] } | null | undefined, st: LeadCardState | undefined, now = Date.now(), max = 20, o: LeadOpts = {}): LeadCard[] {
  if (!feed || !st?.since) return [];
  const hand = new Set((feed.sent || []).map((s) => s.threadId).filter((t): t is string => !!t));
  // Master 1.89 (core/mailkind.ts): people as always; the quieter list holds what a machine sent, for a week.
  const want = o.want ?? "human", on = o.on !== false;
  const oldest = want === "auto" ? new Date(now - QUIET_DAYS * 864e5).toISOString() : "";
  const kinds = new Map<IRep, ReturnType<typeof leadKind>>();
  // One email can be in the feed twice (the webhook's copy without a thread, the feed's with one): keep one,
  // the one with the thread, so it never makes two cards with the same id.
  const byEmail = new Map<string, IRep>();
  for (const r of feed.replies || []) {
    if (!isLeadReply(r, hand) || r.at! <= st.since || (oldest && r.at! < oldest)) continue;
    const kind = leadKind(r, o.mk, on, o.local);
    if (kind.kind !== want || (want === "auto" && !on)) continue;   // switched off: no quieter list, as before 1.89
    kinds.set(r, kind);
    const e = emailKey(r), was = byEmail.get(e);
    if (!was || (!was.threadId && !!r.threadId) || (!was.threadId === !r.threadId && r.at! > was.at!)) byEmail.set(e, r);
  }
  const newest = new Map<string, IRep>();
  for (const r of byEmail.values()) {
    const k = cardKey(r);
    const was = newest.get(k);
    if (k && (!was || r.at! > was.at!)) newest.set(k, r);
  }
  return [...newest.entries()]
    // A quiet email is cleared by itself only (its email id): its thread's mark belongs to the person's own replies.
    .filter(([k, r]) => (want === "auto" ? !st.seen?.[emailKey(r)] : !dismissed(st, k, emailKey(r), r.at!)) && !reminding(st, k, emailKey(r), r.at!, now))
    .sort((a, b) => b[1].at!.localeCompare(a[1].at!))
    .slice(0, max)
    .map(([k, r]) => {
      const e = emailKey(r);
      const m = remindOf(st, k, e, r.at!);
      const shownAt = Math.max(Date.parse(r.at!), m ? Date.parse(m.at) || 0 : 0);
      return {
        // rev: the phone shows each revision once (ps-gos NoteLedger.kt). Not the reply time: the webhook's
        // and the feed's can differ for the same email. Only a remind coming due makes a new one.
        id: `n:${e || k}`.slice(0, 40), key: k, email: e, rev: m ? m.at : "", title: `${nameOf(r)} replied in Instantly`,
        sub: [companyOf(r), (r.subject || "").trim()].filter(Boolean).join(" · ").slice(0, 200),
        body: firstSentences(plainText(r.opening), 4).slice(0, 600),
        url: r.url && /^https:\/\/app\.instantly\.ai\//.test(r.url) ? r.url : UNIBOX, at: r.at!,
        fresh: now - shownAt < 180_000,
        name: nameOf(r), company: companyOf(r), subject: (r.subject || "").trim().slice(0, 200),
        ...kindFields(r, kinds.get(r)),
      };
    });
}
/** The kind a card carries, and what the Mac's check of it reads. */
function kindFields(r: IRep, k: ReturnType<typeof leadKind> | undefined): Partial<LeadCard> {
  if (!k) return {};
  return { kind: k.kind, kindBy: k.kindBy, kindAt: k.kindAt, check: !k.final, from: (r.from || r.lead || "").trim().toLowerCase().slice(0, 254),
    opening: (r.opening || "").slice(0, 600), rules: rulesKind({ from: r.from || r.lead, subject: r.subject, opening: r.opening, type: r.type }).kind,
    sender: (r.from || "").trim().toLowerCase().slice(0, 254), lead: (r.lead || "").trim().toLowerCase().slice(0, 254) };
}

/** The oldest reply the feed still carries (its time), or undefined with none: a Dismiss mark for a reply at or after it is
 *  still needed (leadAnswer keepFrom). The feed is the newest 100 received emails with no age limit (instantly-replies). */
/** At most this many Dismiss marks are kept beyond the ones the feed still needs (about two per dismissed reply). */
export const SEEN_MAX = 1000;
export function feedFloor(feed: { replies?: IRep[] } | null | undefined): string | undefined {
  let floor: string | undefined;
  for (const r of feed?.replies || []) if (r.at && !Number.isNaN(Date.parse(r.at)) && (!floor || Date.parse(r.at) < Date.parse(floor))) floor = r.at;
  return floor;
}

/** Dismiss, or Remind me in N minutes, on one card. Returns the new state, or null when nothing changes.
 *  keepFrom: the oldest reply in the feed (feedFloor). Master 1.90 (the developer: a dismissed Instantly reply kept coming back): a Dismiss
 *  mark is only dropped once it is over 30 days old AND older than every reply the feed still carries (a day's margin). It
 *  used to be dropped after 30 days by the reply's time alone, while the feed still held that reply: each Dismiss of any card
 *  then brought back every dismissed card over 30 days old. Without keepFrom no Dismiss mark is dropped. Size: over SEEN_MAX
 *  earlier marks, the oldest of those the feed no longer needs go first (then this Dismiss adds its own); a mark still
 *  in use is never dropped. */
export function leadAnswer(st: LeadCardState, cards: LeadCard[], id: string, action: "dismiss" | number, now = Date.now(), keepFrom?: string): LeadCardState | null {
  // Not in the list (the feed moved on since the card was drawn): a Dismiss still holds, under the email id the card carries.
  const c = cards.find((x) => x.id === id) || (action === "dismiss" && /^n:[\w-]+$/.test(id) ? { key: id.slice(2), email: id.slice(2), at: new Date(now).toISOString() } : null);
  if (!c) return null;
  if (action === "dismiss" && ((c as { kind?: MailKind }).kind === "auto" && c.email ? !!st.seen?.[c.email] : dismissed(st, c.key, c.email, c.at))) return null;   // already gone: nothing to save (egress)
  // Old marks go: dismissed replies over 30 days old that the feed no longer carries (keepFrom), reminds a day past due.
  const floor = keepFrom ? Date.parse(keepFrom) - 864e5 : NaN;
  const left = (at: string) => !Number.isNaN(floor) && Date.parse(at) < floor;   // its reply has left the feed
  const marks = Object.entries(st.seen || {}).filter(([, at]) => !(left(at) && Date.parse(at) <= now - 30 * 864e5));
  const spare = marks.filter(([, at]) => left(at)).sort((a, b) => Date.parse(a[1]) - Date.parse(b[1]));
  const drop = new Set(spare.slice(0, Math.max(0, marks.length - SEEN_MAX)).map(([k]) => k));
  const seen = Object.fromEntries(marks.filter(([k]) => !drop.has(k)));
  const remind = Object.fromEntries(Object.entries(st.remind || {}).filter(([, v]) => Date.parse(v.at) > now - 864e5));
  // Under the thread and under the email too: the webhook's and the feed's reply time can differ for the same email.
  // Master 1.89: a quiet (automated) email is cleared under its own id only, so it never takes a person's reply in the thread with it.
  const quiet = (c as { kind?: MailKind }).kind === "auto" && !!c.email;
  const keys = quiet ? [c.email] : [c.key, ...(c.email && c.email !== c.key ? [c.email] : [])];
  if (action === "dismiss") for (const k of keys) { seen[k] = c.at; delete remind[k]; }
  else {
    const m = { at: new Date(now + Math.max(LEAD_REMIND.min, Math.min(LEAD_REMIND.max, Math.round(action))) * 60_000).toISOString(), for: c.at };
    for (const k of keys) remind[k] = m;
  }
  return { ...st, seen, remind };
}

/** Two devices' copies of the state joined (the vault's settings merger, core/cardsync.ts): a Dismiss on either
 *  holds (the later time per key), the later remind per key, and a remind for a reply already dismissed goes. */
export function mergeLeadState(a: LeadCardState | undefined, b: LeadCardState | undefined): LeadCardState | undefined {
  if (!a || !b) return a || b;
  const seen: Record<string, string> = { ...(b.seen || {}) };
  for (const [k, at] of Object.entries(a.seen || {})) if (!seen[k] || notBefore(at, seen[k])) seen[k] = at;
  const remind: Record<string, { at: string; for: string }> = { ...(b.remind || {}) };
  for (const [k, m] of Object.entries(a.remind || {})) if (!remind[k] || notBefore(m.at, remind[k].at)) remind[k] = m;
  for (const [k, m] of Object.entries(remind)) if (seen[k] && (!m.for || notBefore(seen[k], m.for))) delete remind[k];
  return { ...b, ...a, seen, remind };
}

/** When the next reminded lead card comes back (ms since 1970), or 0. */
export function nextLeadRemind(st: LeadCardState | undefined, now = Date.now()): number {
  let next = 0;
  for (const v of Object.values(st?.remind || {})) { const at = Date.parse(v.at); if (at > now && (!next || at < next)) next = at; }
  return next;
}
