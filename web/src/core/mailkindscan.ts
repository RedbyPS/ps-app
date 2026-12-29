// Master 1.89 human or automated: WHAT the Mac checks and WHETHER it may leave the Mac. Pure (no vault, no page, no timers).
//
// Review Astra H6: the cloud test used to see one address per email. An Instantly reply carries two identities, the campaign's
// lead and the actual sender; a client's thread answered by a colleague from a personal mailbox matched no client by the sender
// alone and went to Claude or Codex. Every check is now built here, with every identity and any client association, and
// core/mailkind.ts staysOnMac decides: a client's, an ambiguous or an unknown identity, or an incomplete client list stays on
// the Mac.
//
// Review Astra M10: the checks used to come from the pop up cards, after the notification switch and inside the 20 card
// window, so with pop ups off (or in a burst) an email never reached the model and the quieter list and the follow up radar
// had only the rules. kindChecks lists every new email the vault holds instead; notifications and display limits apply only
// when cards are drawn or announced (src/mailcards.ts).
import type { Doc, LeadCardState, Reply } from "./model";
import { groupReplies } from "./mailcards.ts";
import { isLeadReply, type IRep, type LeadCard } from "./leadcards.ts";
import { QUIET_DAYS, cleanHints, leadKey, leadKind, mailKindOf, mailKindOnOf, replyKey, replyKind, rulesKind, staysOnMac,
  type KindLookup, type MailKind } from "./mailkind.ts";

/** One check as the page asks it (src/mailkind.ts checkMsg): the email's key, what the rules say, whether it stays on the Mac,
 *  and the three fields a model may read. */
export interface Checkable {
  key: string; check?: boolean; kind?: MailKind; rules?: MailKind; client: boolean;
  from?: string | null; name?: string | null; subject?: string | null; opening?: string | null;
}
export type Matcher = (email: string | null) => string | null;
/** The client test, ready to use: the matcher over every client record and whether that list is complete. */
export interface ClientTest { match: Matcher; ready: boolean }

/** A Gmail email's check. Its record's own client (set from the sender or from the thread, core/mail.ts clientForInbound)
 *  keeps it on the Mac; otherwise its sender is tested. */
export function replyCheckable(c: { key: string; check?: boolean; kind?: MailKind; rules?: MailKind; client: boolean; from?: string | null; fromName?: string | null; subject?: string | null; opening?: string | null }, t: ClientTest): Checkable {
  return { key: c.key, check: c.check, kind: c.kind, rules: c.rules, from: c.from, name: c.fromName, subject: c.subject, opening: c.opening,
    client: staysOnMac({ ids: [c.from], associated: c.client, ready: t.ready, match: (e) => t.match(e) }) };
}
/** An Instantly reply's check: the sender AND the campaign's lead are both tested. */
export function leadCheckable(c: Pick<LeadCard, "email" | "check" | "kind" | "rules" | "from" | "name" | "subject" | "opening" | "sender" | "lead">, t: ClientTest): Checkable {
  return { key: `n:${c.email}`, check: c.check, kind: c.kind, rules: c.rules, from: c.from, name: c.name, subject: c.subject, opening: c.opening,
    client: staysOnMac({ ids: [c.sender, c.lead], associated: false, ready: t.ready, match: (e) => t.match(e) }) };
}

/**
 * Every email the Mac still has to check: each Gmail reply record's newest email and each Instantly reply (every email, not
 * only the newest of its thread) from the last week (core/mailkind.ts QUIET_DAYS) that no saved or local answer settles yet.
 * Whatever the pop ups, the Do Not Disturb holds or the card stack's size. `leadSince`: Instantly replies count from there, as
 * the lead cards do (settings.leadCards.since), so old ones never flood in.
 */
export function kindChecks(docs: Iterable<Doc<unknown>>, feed: { replies?: IRep[]; sent?: IRep[] } | null | undefined, leads: LeadCardState | undefined,
  t: ClientTest, now: number, local?: KindLookup): Checkable[] {
  const all = [...docs];
  const settings = all.filter((d) => d.kind === "settings") as Doc<{ mailKind?: unknown; mailKindOff?: unknown }>[];
  const mk = mailKindOf(settings), on = mailKindOnOf(settings);
  if (!on) return [];
  const oldest = new Date(now - QUIET_DAYS * 864e5).toISOString();
  const out: Checkable[] = [];
  for (const g of groupReplies(all)) {
    const r = g.merged as Reply;
    if (!r.date || r.date < oldest) continue;
    const k = replyKind(r, mk, true, local);
    if (k.final) continue;
    const opening = (r.opening || r.snippet || "").slice(0, 600);
    out.push(replyCheckable({ key: `m:${replyKey(r)}`.slice(0, 260), check: true, kind: k.kind, client: !!r.clientId, from: r.from, fromName: r.fromName ?? null,
      subject: r.subject || "", opening, rules: rulesKind({ from: r.from, subject: r.subject, opening, hints: r.hintsFor && r.hintsFor === r.lastKey ? cleanHints(r.hints) : undefined }).kind }, t));
  }
  if (feed && leads?.since) {
    const hand = new Set((feed.sent || []).map((s) => s.threadId).filter((x): x is string => !!x));
    const seen = new Set<string>();
    for (const r of feed.replies || []) {
      const e = leadKey(r.id);
      if (!e || seen.has(e) || !isLeadReply(r, hand) || r.at! <= leads.since || r.at! < oldest) continue;
      seen.add(e);
      const k = leadKind(r, mk, true, local);
      if (k.final) continue;
      out.push(leadCheckable({ email: e, check: true, kind: k.kind, rules: rulesKind({ from: r.from || r.lead, subject: r.subject, opening: r.opening, type: r.type }).kind,
        from: (r.from || r.lead || "").trim().toLowerCase().slice(0, 254), name: r.fromName ?? undefined, subject: (r.subject || "").trim().slice(0, 200),
        opening: (r.opening || "").slice(0, 600), sender: (r.from || "").trim().toLowerCase().slice(0, 254), lead: (r.lead || "").trim().toLowerCase().slice(0, 254) }, t));
    }
  }
  return out;
}
