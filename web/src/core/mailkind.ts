// Master 1.89: did a person write this email, or a machine? (the developer, 11 Dec 2026: "when any email arrives, AI first checks
// whether a real person wrote it or an automated system".)
//
// Every email that can raise a card (a client's or an "Always notify me" sender's Gmail, a lead's Instantly reply) gets a
// kind: "human" or "auto" (an auto reply, an out of office, a newsletter, a notification, a receipt, a bounce, a customer
// service bot). Automated mail goes to a quieter list in the email panel and stays out of the pop up cards, the phone's
// notifications, the island and the follow up radar. "This is a person" on a quiet row moves it back with one click and
// remembers the sender.
//
// Who decides (the shared contract's "Mail kind": kind, kindBy, kindAt):
//  - the Mac checks each new email with Apple Intelligence on the Mac itself, or with Claude or Codex when the person
//    connected one, never for a client's email (those stay on the Mac). ps-mac MailKindCore.swift holds the same table;
//  - a machine's own marks (the Auto-Submitted, Precedence, X-Autoreply and List-Unsubscribe headers, a no reply or
//    mailer daemon sender, Instantly's own auto reply mark) settle it without a model: no model is asked;
//  - every device has the rules below as the fallback until the Mac's result arrives, marked kindBy "rules". The phone
//    and the website never ask a model and never change a result the Mac wrote.
// Where the Mac's result lives: a Gmail email's on its own reply record (kind, kindBy, kindAt, kindFor), an Instantly
// reply's in settings.mailKind.v by the email's id. Both are encrypted like the rest; an older build keeps both when it
// saves (tests/keep-unknown.test.ts). Nothing here sends, labels, moves or marks anything in Gmail or Instantly.
// Pure (no DOM, no vault): tests/mailkind.test.ts.

export type MailKind = "human" | "auto";
export type MailKindBy = "apple" | "claude" | "codex" | "rules";
/** The contract's three fields. kindAt: when it was decided (ms since 1970; 0 for a rules answer worked out on the spot). */
export interface KindMark { kind: MailKind; kindBy: MailKindBy; kindAt: number }
/** A kind as the cards carry it. final: nothing more to ask (a Mac result, the person's own choice, or a machine's own mark). */
export interface KindNow extends KindMark { final: boolean; why: string }

// ---------- the header marks sealed with a Gmail email (supabase/functions/gmail-inbox/lib.ts autoHints) ----------
/** as: Auto-Submitted (lower case, without "no"); pr: Precedence (bulk, list, junk, auto_reply); lu: a List-Unsubscribe
 *  header is there; xa: an X-Autoreply, X-Autorespond or X-Autoresponder header is there. Never a header's full text. */
export interface MailHints { as?: string; pr?: string; lu?: 1; xa?: 1 }
const PRECEDENCE = new Set(["bulk", "list", "junk", "auto_reply"]);
export function cleanHints(v: unknown): MailHints | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>, out: MailHints = {};
  const as = typeof o.as === "string" ? o.as.trim().toLowerCase().split(/[;\s]/)[0].slice(0, 24) : "";
  if (/^auto-[a-z]+$/.test(as)) out.as = as;
  const pr = typeof o.pr === "string" ? o.pr.trim().toLowerCase().slice(0, 24) : "";
  if (PRECEDENCE.has(pr)) out.pr = pr;
  if (o.lu === 1 || o.lu === true) out.lu = 1;
  if (o.xa === 1 || o.xa === true) out.xa = 1;
  return Object.keys(out).length ? out : undefined;
}

// ---------- the rules ----------
/** Lower case, accents off, every run of anything that is not a letter or a digit as one space, a space at each end: so
 *  " out of office " finds the words in any punctuation and any script (no word boundary tricks, which only know a to z). */
export function plain(s: string | null | undefined): string {
  const t = String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").replace(/ß/g, "ss").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return ` ${t} `;
}
const words = (list: string[]) => list.map((p) => plain(p));
const has = (text: string, list: string[]) => list.some((p) => text.includes(p));

/** A sender no person writes from. */
const FROM_MACHINE = /^(mailer-daemon|postmaster|no[-_.]?reply|do[-_.]?not[-_.]?reply|bounces?|auto[-_.]?repl(y|ies)|autorespond(er)?|notifications?|notify|alerts?|newsletters?|digest|receipts?)([-+_.][^@]*)?@/i;
/** A shared mailbox that is mostly a system's. Not proof: the Mac's check may still say a person wrote it. */
const FROM_LIKELY = /^(billing|invoices?|orders?|shipping|updates?|news|marketing|mailer|automated|system)([-+_.][^@]*)?@/i;

// The subject is only read before any "Re:" (the part after it is the other side's own subject).
const SUBJECT = words([
  // English
  "automatic reply", "auto reply", "autoreply", "automated reply", "auto response", "automatic response", "automated response", "out of office",
  "out of the office", "ooo", "on vacation", "on holiday", "on leave", "annual leave", "away from the office", "away from my desk", "undeliverable",
  "delivery status notification", "delivery failure", "delivery has failed", "mail delivery failed", "mail delivery subsystem", "returned mail",
  "failure notice", "undelivered mail returned to sender", "message not delivered",
  // German
  "abwesenheitsnotiz", "abwesenheitsnachricht", "abwesenheitsmeldung", "automatische antwort", "nicht im büro", "außer haus", "abwesend", "im urlaub",
  // French
  "réponse automatique", "message d'absence", "absence du bureau", "absent du bureau", "absente du bureau", "en congé", "en congés", "en vacances",
  // Spanish
  "respuesta automática", "fuera de la oficina", "fuera de oficina", "ausente de la oficina", "de vacaciones",
  // Italian
  "risposta automatica", "fuori sede", "fuori ufficio", "in ferie",
  // Portuguese
  "resposta automática", "fora do escritório", "ausência temporária", "de férias",
  // Dutch
  "automatisch antwoord", "afwezigheidsbericht", "afwezig", "niet aanwezig", "buiten kantoor", "op vakantie", "met vakantie",
  // Russian
  "автоответ", "автоматический ответ", "вне офиса", "нет в офисе", "не в офисе", "нет на месте", "в отпуске", "отсутствую",
  // Ukrainian
  "автовідповідь", "автоматична відповідь", "у відпустці", "не в офісі", "поза офісом",
  // Polish
  "automatyczna odpowiedź", "autoodpowiedź", "poza biurem", "nieobecność", "na urlopie",
  // Swedish, Norwegian, Danish, Finnish
  "autosvar", "automatiskt svar", "automatisk svar", "frånvaro", "frånvaromeddelande", "fraværsmelding", "fraværende", "inte på kontoret",
  "ikke på kontoret", "automaattinen vastaus", "poissa toimistolta", "lomalla",
  // Turkish, Czech, Georgian
  "otomatik yanıt", "otomatik cevap", "ofis dışında", "izindeyim", "automatická odpověď", "mimo kancelář", "ავტომატური პასუხი",
]);
// The opening: narrower, because a person may mention a holiday in a real reply. Only the words auto responders and
// mailing systems use about themselves.
const BODY = words([
  // English (beside the patterns below)
  "i am out of the office", "i m out of the office", "i am currently out of the office", "i m currently out of the office", "i will be out of the office",
  "i am out of office", "i m out of office", "this is an automated", "this is an automatic", "this is an auto generated", "automatically generated",
  "this message was sent automatically", "please do not reply to this", "do not reply to this", "this mailbox is not monitored", "unmonitored mailbox",
  "to unsubscribe", "unsubscribe here", "unsubscribe from this list", "click here to unsubscribe", "view this email in your browser", "view in browser",
  "manage your subscription", "email preferences", "you are receiving this email because", "you re receiving this email because",
  // German
  "nicht im büro", "außer haus", "abwesenheitsnotiz", "automatische antwort", "automatisch generierte", "automatisch erstellte", "ich bin im urlaub",
  "befinde mich im urlaub", "derzeit nicht erreichbar", "zurzeit nicht erreichbar", "bitte antworten sie nicht auf diese",
  // French
  "réponse automatique", "message automatique", "je suis absent", "je suis absente", "absent du bureau", "absente du bureau", "je suis actuellement en congé",
  "en congé jusqu", "merci de ne pas répondre", "ne pas répondre à ce",
  // Spanish
  "respuesta automática", "mensaje automático", "fuera de la oficina", "estoy de vacaciones", "estaré fuera", "no responda a este", "no responder a este",
  // Italian
  "risposta automatica", "messaggio automatico", "fuori ufficio", "fuori sede", "sono in ferie", "sarò assente", "non rispondere a questa",
  // Portuguese
  "resposta automática", "mensagem automática", "fora do escritório", "estou de férias", "estarei ausente", "não responda a este", "não responder a este",
  // Dutch
  "automatisch antwoord", "afwezigheidsbericht", "ik ben afwezig", "niet op kantoor", "buiten kantoor", "ik ben op vakantie", "ik ben met vakantie",
  "automatisch gegenereerd",
  // Russian
  "автоответ", "автоматический ответ", "автоматическое сообщение", "автоматическое уведомление", "сформировано автоматически", "отправлено автоматически",
  "я в отпуске", "нахожусь в отпуске", "буду в отпуске", "меня нет в офисе", "меня не будет в офисе", "нахожусь вне офиса", "буду отсутствовать",
  "временно отсутствую", "не отвечайте на это письмо", "отвечать на это письмо не нужно", "отвечать на него не нужно", "вернусь в офис",
  // Ukrainian
  "автовідповідь", "автоматична відповідь", "я у відпустці", "перебуваю у відпустці", "мене немає в офісі", "не відповідайте на цей лист",
  // Polish
  "automatyczna odpowiedź", "poza biurem", "jestem na urlopie", "wiadomość wygenerowana automatycznie", "nie odpowiadaj na tę wiadomość",
  // Swedish, Norwegian, Danish, Finnish
  "autosvar", "automatiskt svar", "automatisk svar", "inte på kontoret", "ikke på kontoret", "automaattinen vastaus", "poissa toimistolta",
  // Turkish, Czech, Georgian
  "otomatik yanıt", "otomatik cevap", "ofis dışındayım", "izindeyim", "yıllık izinde", "automatická odpověď", "mimo kancelář", "ავტომატური პასუხი",
  "ოფისში არ ვარ", "შვებულებაში ვარ",
]);

// English auto replies (moved here from core/leadcards.ts, where the developer's Instantly replies shaped them since 30 Oct 2026).
const EN_SUBJECT = [
  /\bauto(matic|mated)?[\s-]*(reply|response|answer)\b/i, /\bout of (the )?office\b/i, /\bOOO\b/, /\bundeliverable\b/i,
  /\bdelivery (status notification|failure|has failed)\b/i, /\bmail delivery (failed|subsystem)\b/i, /\breturned mail\b/i,
  /\bthank(s| you) for (your (e-?mail|message|inquiry|enquiry)|contacting|reaching out|getting in touch|writing)\b/i,
  /\b(away|on (vacation|holiday|leave|annual leave|pto))\b/i, /\b(ticket|request|case) (#|no\.?|number)?\s*\w*\s*(has been )?(received|created|opened)\b/i,
];
const EN_BODY = [
  /\bthis is an? (automated|automatic|auto-generated|auto)[\s-]*(response|reply|message|e-?mail|notification)?\b/i,
  /\bauto(matic|mated)?[\s-]*(reply|response)\b/i,
  /\bout of (the )?office\b/i,
  /\bon (annual|maternity|paternity|parental|medical|sick) leave\b/i,
  /\blimited (access to|availability (on|via)) (my )?e-?mail\b/i,
  /\b(i('m| am| will be|'ll be) (currently )?(away|travel?ling|on (vacation|holiday|leave|pto))).{0,80}\b(until|return|back|limited)\b/is,
  /\b(will|i'll|i will) (be )?(back|return(ing)?) (in the office |to the office )?(on|from|after)\b/i,
  /\bno longer (with|at|employed|working (at|for|with))\b/i, /\bhas left (the company|the business|the team|us|[A-Z][\w&.-]*)\b/,
  /\bthis (mailbox|inbox|e-?mail( address)?|account) is (no longer|not) (monitored|in use|active|checked)\b/i,
  /\b(we('ve| have)|your (e-?mail|message|request) (has been|was)) received\b/i, /\bwe('ve| have) received your\b/i,
  /\b(get back to you|respond to you|reply to you|be in touch|respond to your (e-?mail|message|inquiry))\b.{0,40}\b(as soon as (possible|we can)|within \d+|shortly|asap|in the order)\b/is,
  /\b(do not|don't|please don't) reply to this (e-?mail|message)\b/i,
  /\b(ticket|case|request) \(?(#|number|no\.?|id)\s*:?\s*[\w-]*\d/i, /\b(has been|was) received and (is|will be)\b/i,
  /\bdelivery (to the following recipient|has failed)|\baddress (couldn't|could not) be found\b|\bmessage (wasn't|was not) delivered\b/i,
];
const EN_FROM = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|donotreply|bounce[s]?|auto-?reply|notifications?)@/i;
/** The subject before any reply mark ("Re:", "AW:", "Fwd:", "SV:", "Antw:"): what the sender's own system wrote. */
export const subjectHead = (subject: string | null | undefined) => (subject || "").split(/\b(re|aw|fwd?|sv|antw)\s*:/i)[0] || "";
/** An English auto reply by its sender, its subject or its opening (core/leadcards.ts isAutoReply is this). */
export function englishAuto(r: { type?: string | null; from?: string | null; lead?: string | null; subject?: string | null; opening?: string | null }): boolean {
  if (r.type && /auto/i.test(r.type)) return true;   // Instantly's own "auto_reply_received"
  if (EN_FROM.test((r.from || r.lead || "").trim())) return true;
  const subject = subjectHead(r.subject);
  if (subject && EN_SUBJECT.some((x) => x.test(subject))) return true;
  const body = (r.opening || "").slice(0, 600);
  return EN_BODY.some((x) => x.test(body));
}

export interface RuleInput { from?: string | null; subject?: string | null; opening?: string | null; hints?: MailHints | null; type?: string | null }
/** sure: a machine said so about itself (a header, the sender, Instantly's mark). No model is asked then. */
export interface RuleVerdict { kind: MailKind; sure: boolean; why: string }
/** The rules only answer: on every device until the Mac's result arrives, and the Mac's own answer when no model can run. */
export function rulesKind(m: RuleInput): RuleVerdict {
  const auto = (why: string, sure: boolean): RuleVerdict => ({ kind: "auto", sure, why });
  const h = cleanHints(m.hints);
  if (h?.as) return auto("auto-submitted", true);
  if (h?.xa) return auto("x-autoreply", true);
  if (h?.pr) return auto("precedence", true);
  if (h?.lu) return auto("list-unsubscribe", true);
  if (m.type && /auto/i.test(m.type)) return auto("instantly", true);
  const from = (m.from || "").trim().toLowerCase();
  if (FROM_MACHINE.test(from)) return auto("sender", true);
  if (FROM_LIKELY.test(from)) return auto("sender", false);
  const head = subjectHead(m.subject);
  if (head.trim() && has(plain(head), SUBJECT)) return auto("subject", false);
  const opening = (m.opening || "").slice(0, 600);
  if (opening && has(plain(opening), BODY)) return auto("opening", false);
  if (englishAuto({ from, subject: m.subject, opening })) return auto("phrase", false);
  return { kind: "human", sure: false, why: "none" };
}

// ---------- what is saved ----------
const DAY = 864e5;
export const KEEP_DAYS = 30;
/** The quieter list only looks back this far: older automated mail leaves it by itself. */
export const QUIET_DAYS = 7;
export const MAX_RESULTS = 400;
/** settings.mailKind. people: "This is a person", per sender address (p false: taken back; the later one wins).
 *  v: the Mac's result for an Instantly reply, by the email's id. */
export interface MailKindState {
  people?: Record<string, { p: boolean; at: string }>;
  v?: Record<string, { k: MailKind; by: MailKindBy; at: number }>;
}
const BY = new Set<MailKindBy>(["apple", "claude", "codex", "rules"]);
export const cleanBy = (v: unknown): MailKindBy | null => (typeof v === "string" && BY.has(v as MailKindBy) ? (v as MailKindBy) : null);
export const cleanKind = (v: unknown): MailKind | null => (v === "human" || v === "auto" ? v : null);
const ADDR = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+$/;
export const senderKey = (email: string | null | undefined): string => { const e = (email || "").trim().toLowerCase(); return e.length <= 254 && ADDR.test(e) ? e : ""; };

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => !!v && typeof v === "object" && !Array.isArray(v);
/** One saved map split into what this build reads and the rest (a newer build's entries, written back as they were). */
function readPeople(raw: unknown): { ok: NonNullable<MailKindState["people"]>; rest: Raw } {
  const ok: NonNullable<MailKindState["people"]> = {}, rest: Raw = {};
  for (const [k, x] of Object.entries(isObj(raw) ? raw : {})) {
    const y = x as { p?: unknown; at?: unknown } | null;
    if (senderKey(k) === k && y && typeof y.p === "boolean" && typeof y.at === "string" && !Number.isNaN(Date.parse(y.at))) ok[k] = { p: y.p, at: y.at };
    else rest[k] = x;
  }
  return { ok, rest };
}
function readResults(raw: unknown): { ok: NonNullable<MailKindState["v"]>; rest: Raw } {
  const ok: NonNullable<MailKindState["v"]> = {}, rest: Raw = {};
  for (const [k, x] of Object.entries(isObj(raw) ? raw : {})) {
    const y = x as { k?: unknown; by?: unknown; at?: unknown } | null;
    const kind = cleanKind(y?.k), by = cleanBy(y?.by);
    if (/^[\w-]{1,40}$/.test(k) && kind && by && typeof y?.at === "number" && Number.isFinite(y.at)) ok[k] = { k: kind, by, at: y.at };
    else rest[k] = x;
  }
  return { ok, rest };
}
/** The state this build reads: the senders and results it understands, nothing else. */
export function cleanMailKind(v: unknown): MailKindState {
  const out: MailKindState = {};
  if (!isObj(v)) return out;
  const people = readPeople(v.people).ok, res = readResults(v.v).ok;
  if (Object.keys(people).length) out.people = people;
  if (Object.keys(res).length) out.v = res;
  return out;
}
/** What this build writes, with every field and entry of the stored copy it cannot read put back as it was (a newer
 *  build's: another kind of result, a field this build has never heard of). Nothing it can read is brought back. */
export function carryMailKind(next: MailKindState, stored: unknown): MailKindState {
  if (!isObj(stored)) return next;
  const out: Raw = { ...next };
  for (const [k, val] of Object.entries(stored)) if (k !== "people" && k !== "v" && !(k in out)) out[k] = val;
  const people = readPeople(stored.people).rest, res = readResults(stored.v).rest;
  if (Object.keys(people).length) out.people = { ...people, ...(out.people as Raw | undefined) };
  if (Object.keys(res).length) out.v = { ...res, ...(out.v as Raw | undefined) };
  return out as MailKindState;
}

/** A model's answer beats a rules answer; between two of the same sort the later one wins. */
const better = (a: { by: MailKindBy; at: number }, b: { by: MailKindBy; at: number }) =>
  (a.by !== "rules") !== (b.by !== "rules") ? a.by !== "rules" : a.at >= b.at;

/** Two devices' copies joined (the vault's settings merger, core/cardsync.ts): per sender the later choice, per email the
 *  better result. What this build cannot read in either copy is kept (the server's first). */
export function mergeMailKind(a: unknown, b: unknown, now = Date.now()): MailKindState | undefined {
  if (a === undefined && b === undefined) return undefined;
  const x = cleanMailKind(a), y = cleanMailKind(b);
  const people = { ...(y.people || {}) };
  for (const [k, p] of Object.entries(x.people || {})) if (!people[k] || p.at >= people[k].at) people[k] = p;
  const v = { ...(y.v || {}) };
  for (const [k, r] of Object.entries(x.v || {})) if (!v[k] || better(r, v[k])) v[k] = r;
  // Results past their month are let go here too, so an old copy never brings them back.
  for (const [k, r] of Object.entries(v)) if (r.at <= now - KEEP_DAYS * DAY) delete v[k];
  const out: MailKindState = {};
  if (Object.keys(people).length) out.people = people;
  if (Object.keys(v).length) out.v = v;
  return carryMailKind(carryMailKind(out, b), a);
}
/** The state as every settings record of the account holds it, joined (as core/mailrules.ts mailRulesOf does for the lists). */
export function mailKindOf(records: Iterable<{ ws?: string | null; data?: { mailKind?: unknown } | null }>): MailKindState {
  let out: MailKindState | undefined;
  for (const r of records) if (!r.ws && r.data?.mailKind !== undefined) out = mergeMailKind(out, r.data.mailKind);
  return out ? cleanMailKind(out) : {};
}
/** The switch (Settings, "Sort automated emails"): on unless switched off. The newest settings record that says so wins. */
export function mailKindOnOf(records: Iterable<{ ws?: string | null; updatedAt?: string | null; data?: { mailKindOff?: unknown } | null }>): boolean {
  let best: { at: string; off: boolean } | null = null;
  for (const r of records) {
    if (r.ws || typeof r.data?.mailKindOff !== "boolean") continue;
    const at = r.updatedAt || "";
    if (!best || at >= best.at) best = { at, off: r.data.mailKindOff };
  }
  return !best?.off;
}

/** Did the person say this sender is a person? */
export const isPerson = (st: MailKindState | undefined, email: string | null | undefined): boolean => {
  const e = senderKey(email);
  return !!e && st?.people?.[e]?.p === true;
};
/** "This is a person" (or its Undo) for one sender. Later than any mark already there, so it wins on every device. */
export function setPerson(st: MailKindState | undefined, email: string, person: boolean, now = Date.now()): MailKindState | null {
  const e = senderKey(email);
  if (!e) return null;
  const prior = Date.parse(st?.people?.[e]?.at || "");
  const at = new Date(Number.isFinite(prior) ? Math.max(now, prior + 1) : now).toISOString();
  // A choice taken back is forgotten after 30 days (the mark only has to outlive the other devices' old copies).
  const people = Object.fromEntries(Object.entries(st?.people || {}).filter(([, x]) => x.p || Date.parse(x.at) > now - KEEP_DAYS * DAY));
  people[e] = { p: person, at };
  return carryMailKind({ ...cleanMailKind(st), people }, st);
}
/** The Mac's results for Instantly replies folded in (several at once: one save). null when nothing changes. Old ones go. */
export function addResults(st: MailKindState | undefined, add: Record<string, KindMark>, now = Date.now()): MailKindState | null {
  const was = cleanMailKind(st).v || {};
  const v = Object.fromEntries(Object.entries(was).filter(([, r]) => r.at > now - KEEP_DAYS * DAY));
  let changed = false;
  for (const [k, m] of Object.entries(add)) {
    if (!/^[\w-]{1,40}$/.test(k)) continue;
    const next = { k: m.kind, by: m.kindBy, at: m.kindAt };
    if (v[k] && (v[k].k === next.k && v[k].by === next.by || !better(next, v[k]))) continue;
    v[k] = next; changed = true;
  }
  if (!changed) return null;
  const kept = Object.entries(v).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_RESULTS);
  return carryMailKind({ ...cleanMailKind(st), v: Object.fromEntries(kept) }, st);
}

// ---------- the kind of one email, now ----------
/** A result this device holds beside the vault (the Mac's own answers of this run, src/mailkind.ts). */
export type KindLookup = (key: string) => KindMark | undefined;
const human = (why: string): KindNow => ({ kind: "human", kindBy: "rules", kindAt: 0, final: true, why });

/** The email a Gmail reply record's result is for: its newest email (the Message-ID, the date for older records). */
export const replyKey = (r: { lastKey?: string | null; date?: string | null }) => r.lastKey || r.date || "";
export interface ReplyLike {
  from?: string | null; subject?: string | null; snippet?: string | null; opening?: string | null; lastKey?: string | null; date?: string | null;
  hints?: unknown; hintsFor?: unknown; kind?: unknown; kindBy?: unknown; kindAt?: unknown; kindFor?: unknown;
}
/** A Gmail email's kind: the person's own choice for the sender, then the Mac's result for this very email, then the rules. */
export function replyKind(r: ReplyLike, st: MailKindState | undefined, on = true, local?: KindLookup): KindNow {
  if (!on) return human("off");
  if (isPerson(st, r.from)) return human("person");
  const key = replyKey(r);
  const kind = cleanKind(r.kind), by = cleanBy(r.kindBy);
  if (kind && by && key && r.kindFor === key) return { kind, kindBy: by, kindAt: typeof r.kindAt === "number" ? r.kindAt : 0, final: true, why: "saved" };
  const mine = key ? local?.(`m:${key}`) : undefined;
  if (mine) return { ...mine, final: true, why: "mac" };
  // The header marks count only for the email they came with (an older build folds a newer email and keeps the old marks).
  const v = rulesKind({ from: r.from, subject: r.subject, opening: r.opening || r.snippet, hints: r.hintsFor && r.hintsFor === r.lastKey ? cleanHints(r.hints) : undefined });
  return { kind: v.kind, kindBy: "rules", kindAt: 0, final: v.sure && v.kind === "auto", why: v.why };
}
/** The fields the Mac's result writes on the reply record. */
export const replyKindPatch = (r: { lastKey?: string | null; date?: string | null }, m: KindMark) =>
  ({ kind: m.kind, kindBy: m.kindBy, kindAt: m.kindAt, kindFor: replyKey(r) });
/** Two copies of one reply record: the result for the newer copy's email, the better one when both have it. */
export function mergeReplyKind<T extends ReplyLike>(base: T, a: ReplyLike, b: ReplyLike): T {
  const key = replyKey(base);
  const marks = [a, b].map((r) => ({ kind: cleanKind(r.kind), by: cleanBy(r.kindBy), at: typeof r.kindAt === "number" ? r.kindAt : 0, ok: !!key && r.kindFor === key }))
    .filter((m): m is { kind: MailKind; by: MailKindBy; at: number; ok: boolean } => m.ok && !!m.kind && !!m.by);
  if (!marks.length) return base;
  const m = marks.length > 1 && better(marks[1], marks[0]) ? marks[1] : marks[0];
  return { ...base, kind: m.kind, kindBy: m.by, kindAt: m.at, kindFor: key };
}

export interface LeadLike { id?: string; from?: string | null; lead?: string | null; subject?: string | null; opening?: string | null; type?: string | null }
/** An Instantly reply's key in settings.mailKind.v: its email id, as the lead card carries it (core/leadcards.ts). */
export const leadKey = (id: string | null | undefined) => String(id || "").replace(/[^\w-]/g, "").slice(0, 36);
/** An Instantly reply's kind: the person's own choice for the sender, then the Mac's result, then the rules. */
export function leadKind(r: LeadLike, st: MailKindState | undefined, on = true, local?: KindLookup): KindNow {
  const from = r.from || r.lead;
  // Switched off: exactly as before 1.89 (auto replies raise no card and are not listed).
  if (!on) return englishAuto(r) ? { kind: "auto", kindBy: "rules", kindAt: 0, final: true, why: "off" } : human("off");
  if (isPerson(st, from)) return human("person");
  const key = leadKey(r.id);
  const saved = key ? st?.v?.[key] : undefined;
  if (saved) return { kind: saved.k, kindBy: saved.by, kindAt: saved.at, final: true, why: "saved" };
  const mine = key ? local?.(`n:${key}`) : undefined;
  if (mine) return { ...mine, final: true, why: "mac" };
  const v = rulesKind({ from, subject: r.subject, opening: r.opening, type: r.type });
  return { kind: v.kind, kindBy: "rules", kindAt: 0, final: v.sure && v.kind === "auto", why: v.why };
}
// ---------- the follow up radar's three questions (core/radar.ts): did a machine send this? ----------
/** A client's email: the Mac's saved result, the person's own choice, then the rules. */
export const radarSkipsReply = (r: ReplyLike, st: MailKindState | undefined, on: boolean): boolean => replyKind(r, st, on).kind === "auto";
/** A lead's newest Instantly reply: the same. Switched off: the radar's own older test stands alone. */
export const radarSkipsLead = (r: LeadLike, st: MailKindState | undefined, on: boolean): boolean => on && leadKind(r, st, true).kind === "auto";
/** Gmail that matches no client (it has no record to hold a result): the rules, with the email's own header marks. */
export const radarSkipsProspect = (m: { from?: string | null; subject?: string | null; opening?: string | null; snippet?: string | null; hints?: unknown }, st: MailKindState | undefined, on: boolean): boolean =>
  on && !isPerson(st, m.from) && rulesKind({ from: m.from, subject: m.subject, opening: m.opening || m.snippet, hints: cleanHints(m.hints) }).kind === "auto";

/** Is the Mac's result for an Instantly reply worth a save? Not when it only repeats what the rules say about a machine:
 *  every device works that out by itself, so nothing has to travel (Supabase egress). A person, or a change of mind, is saved. */
export const worthSaving = (rules: MailKind, m: KindMark) => !(m.kind === "auto" && rules === "auto");

// ---------- the engines (the same table as ps-mac Sources/MailKindCore.swift MailKindEngine.order) ----------
export type AiPick = "apple" | "claude" | "chatgpt";
/**
 * Who checks one email, in order (the first that answers decides; "rules" always answers).
 *  - a client's email: Apple Intelligence on the Mac only, whatever is connected (NDA). Never a cloud model.
 *  - anyone else's: Claude or Codex when the person connected one (and did not switch that off), then Apple, then the rules.
 *  - Apple Intelligence not available (an older Mac, switched off, not downloaded yet): it is left out; nothing is sent anywhere new.
 */
export function enginesFor(o: { pick: AiPick; client: boolean; apple: boolean; cloud: boolean }): MailKindBy[] {
  const out: MailKindBy[] = [];
  if (!o.client && o.cloud && o.pick !== "apple") out.push(o.pick === "claude" ? "claude" : "codex");
  if (o.apple) out.push("apple");
  out.push("rules");
  return out;
}

// ---------- who may go to a cloud model (review Astra H6) ----------
/**
 * Does this email stay on the Mac (Apple Intelligence, then the rules), whatever Claude or Codex is connected? Every identity
 * the email carries goes in: the sender, and for an Instantly reply the campaign's lead as well (a client's thread answered by
 * a colleague from a personal mailbox has the colleague as sender and the client as lead). It may leave only when the client
 * list is complete (`ready`), nothing already ties it to a client (`associated`: the record's client, its thread), every
 * identity is a usable address, they are one and the same address, and none of them is a client's. Any doubt keeps it here.
 */
export function staysOnMac(o: { ids: (string | null | undefined)[]; associated: boolean; ready: boolean; match: (email: string) => string | null }): boolean {
  if (o.associated || !o.ready || !o.ids.length) return true;
  const keys = o.ids.map((e) => senderKey(e));
  if (keys.some((k) => !k) || new Set(keys).size > 1) return true;
  return keys.some((k) => !!o.match(k));
}

// ---------- the Mac's check (src/mailkind.ts sends it; ps-mac Sources/MailKind.swift answers) ----------
export const CHECK = "mailkind:check", RESULT = "mailkind:result";
/** The notification waits at most this long for the Mac's check, then goes by the rules (the check still counts when it ends). */
export const HOLD_MS = 6000;
/** How much longer a card's pop up and sound wait for the Mac's check (ms; 0: go now). Only a new email a person may have
 *  written by the rules, whose check has not answered yet, counted from when this page first saw it. The quieter list
 *  never waits (nothing is announced from it), and nothing waits where no check runs (the phone, the website). */
export function holdLeft(o: { checks: boolean; check?: boolean; kind?: MailKind; answered: boolean; firstSeen: number; now: number }): number {
  if (!o.checks || !o.check || o.answered || o.kind !== "human") return 0;
  return Math.max(0, HOLD_MS - Math.max(0, o.now - o.firstSeen));
}

// ---------- the phone: a moment for the Mac's answer (review L7) ----------
/** The phone asks nothing, so it would notify by the rules at once and the Mac's later "auto" would only move the card
 *  after the notification. While the link says a Mac is online now, a new email a person may have written by the rules
 *  waits this long for the Mac's saved answer: the Mac's own wait (HOLD_MS) plus the save reaching the phone. */
export const PEER_HOLD_MS = 8000;
/** How much longer a card's notification waits on a device that asks nothing (ms; 0: go now). Only while a Mac is here now
 *  (core/linkhealth.ts "here"), the sorting is on, and the card is a new email a person may have written by the rules
 *  alone (no Mac answer yet). Counted from when this device first saw it, which is kept on disk (PeerHeld), so a page
 *  that sleeps and wakes again never waits twice. */
export function peerHoldLeft(o: { macHere: boolean; on: boolean; check?: boolean; kind?: MailKind; firstSeen: number; now: number }): number {
  if (!o.macHere || !o.on || !o.check || o.kind !== "human") return 0;
  return Math.max(0, PEER_HOLD_MS - Math.max(0, o.now - o.firstSeen));
}
/** When each card's wait began, per device (card key -> ms). Kept a day, 200 at most. */
export type PeerHeld = Record<string, number>;
export function cleanPeerHeld(v: unknown, now: number): PeerHeld {
  const out: PeerHeld = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  const keep = Object.entries(v as Record<string, unknown>)
    .filter((e): e is [string, number] => e[0].length <= 260 && typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] <= now + 60_000 && now - e[1] < 864e5)
    .sort((a, b) => b[1] - a[1]).slice(0, 200);
  for (const [k, t] of keep) out[k] = t;
  return out;
}
/** The Mac is online now by the link's own word: the device this one is linked with is a Mac, heard within its beat. */
export const macHereNow = (other: { role?: string; here?: boolean } | null | undefined): boolean => !!other && other.role === "mac" && other.here === true;
export interface CheckMsg { type: typeof CHECK; id: string; from: string; name: string; subject: string; opening: string; client: boolean; cloud: boolean; rules: MailKind }
/** The one message a check sends: the sender, the subject and the opening already in the vault, cut short. Never a body,
 *  an attachment, a thread or anyone else's address. client: the sender is a client (stays on the Mac). */
export function checkMsg(o: { id: string; from?: string | null; name?: string | null; subject?: string | null; opening?: string | null; client: boolean; cloud: boolean; rules: MailKind }): CheckMsg {
  const cut = (s: string | null | undefined, n: number) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
  return { type: CHECK, id: o.id.slice(0, 260), from: cut(o.from, 120), name: cut(o.name, 80), subject: cut(o.subject, 200), opening: cut(o.opening, 600), client: o.client === true, cloud: o.cloud === true && o.client !== true, rules: o.rules };
}
/** The Mac's answer, checked: {type, id, kind, by}. Anything else is dropped. */
export function cleanResult(m: unknown, now = Date.now()): { id: string; mark: KindMark } | null {
  if (!m || typeof m !== "object") return null;
  const o = m as { type?: unknown; id?: unknown; kind?: unknown; by?: unknown };
  const kind = cleanKind(o.kind), by = cleanBy(o.by);
  if (o.type !== RESULT || typeof o.id !== "string" || !o.id || o.id.length > 260 || !kind || !by) return null;
  return { id: o.id, mark: { kind, kindBy: by, kindAt: now } };
}

/** "This is a person" (or its Undo) as the Tab list sends it to the main page (it holds no keys; the main page saves). */
export function cleanPersonOp(v: unknown): { from: string; person: boolean } | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { from?: unknown; person?: unknown };
  const from = typeof o.from === "string" ? senderKey(o.from) : "";
  return from && typeof o.person === "boolean" ? { from, person: o.person } : null;
}

// ---------- the words (the developer approves them; no em or en dashes) ----------
export const KIND_WORDS = {
  /** The quiet list's header in the email panel, with its count. */
  section: "Automated",
  sectionTip: "Emails a machine sent: auto replies, newsletters, notifications. No notification, not in the follow up radar.",
  person: "This is a person",
  personTip: "Moves this email back up and always treats this sender as a person.",
  moved: (who: string) => `${who} is back with your emails.`,
  undo: "Undo",
  clear: "Clear",
  clearTip: "Clears the automated emails from this list. Nothing changes in Gmail or Instantly.",
  setting: "Sort automated emails",
  settingLine: "Auto replies, newsletters and notifications go to a quieter list, with no notification.",
  cloud: "Let Claude or Codex check emails",
  cloudLine: "Only for emails that are not from a client. Client emails are always checked on this Mac.",
  by: (by: MailKindBy): string => by === "apple" ? "Checked by Apple Intelligence on your Mac" : by === "claude" ? "Checked by Claude" : by === "codex" ? "Checked by Codex" : "Sorted by Master's own rules",
} as const;
