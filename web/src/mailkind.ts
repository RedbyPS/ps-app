// Master 1.89 human or automated, the part that touches the page (the rules and the words are in core/mailkind.ts):
//  - on the Mac's main window, each new email that can raise a card is checked once: the sender, the subject and the opening
//    already in the vault go to Master on this Mac ({type:"mailkind:check"}, ps-mac Sources/MailKind.swift), which asks Apple
//    Intelligence on the Mac (or Claude or Codex when the person connected one, never for a client's email) off the main
//    thread with a time limit, and answers {type:"mailkind:result"};
//  - the card's pop up and sound wait for that answer, at most HOLD_MS, so a machine's email never notifies first and
//    disappears after. The email shows in the email panel at once either way;
//  - the answer is saved where the other devices read it: on the email's own reply record (Gmail), or in
//    settings.mailKind.v (Instantly, several at once, and only when it adds something to what the rules already say);
//  - "This is a person" and its Undo save the sender in settings.mailKind.people, from any device.
// The phone and the website never ask anything: they use the Mac's saved answer, and the rules until it arrives.
// Nothing here sends, labels, moves or marks anything in Gmail or Instantly.
import { doc, put, vaultStore } from "./core/vault";
import { saveSettings } from "./core/actions";
import type { Doc, Reply } from "./core/model";
import { KEEP_DAYS, MAX_RESULTS, RESULT, addResults, checkMsg, cleanBy, cleanKind, cleanPeerHeld, cleanResult, holdLeft, peerHoldLeft, replyKey, replyKindPatch, setPerson, worthSaving,
  type KindLookup, type KindMark, type MailKind, type PeerHeld } from "./core/mailkind";
import type { Checkable } from "./core/mailkindscan";

type Post = (m: object) => void;
/** Only Master on the Mac has a model to ask. */
const MAC = import.meta.env.MODE === "ps";
export const CHECKS = MAC;

// ---------- whose run this is (review Astra M9) ----------
// Every ask, cached answer, retry and save belongs to the owner whose page asked, in the unlock it asked in. A page that
// locks and opens another owner's vault (two owners on one Mac) never hands that owner anything of the first one's: a late
// answer is kept for the owner who asked, in that owner's own cache, and saved into that owner's vault when it opens again.
let runOwner: string | null = null, runGen = 0, runTok = "";
/** The owner of the open vault (null: locked, a client, or not an owner's vault). */
function ownerNow(): string | null {
  const s = vaultStore.get();
  return s.status === "unlocked" && s.role === "owner" && s.userId ? s.userId : null;
}
/** The run as it is now. A change of owner, or a lock, starts a new run: this page's waits and timers start afresh. */
function run(): { owner: string; gen: number; tok: string } | null {
  const owner = ownerNow();
  if (owner !== runOwner) {
    runOwner = owner; runGen++;
    runTok = Math.random().toString(36).slice(2, 8).padEnd(6, "0");
    firstSeen.clear(); silent = false; heldSeen = null;
  }
  return owner ? { owner, gen: runGen, tok: runTok } : null;
}
try { vaultStore.subscribe?.(() => { run(); }); } catch { /* no store yet (tests): run() is also called on every use */ }

// ---------- the Mac's own answers: per owner, this run and across restarts, so one email is never asked about twice ----------
/** One answer, and whether it still has to be saved into its owner's vault (p: the Mac's answer came while that vault was
 *  closed, or its record had not arrived yet). */
type Kept = KindMark & { p?: boolean };
const MEMO_KEY = "ps-mailkind";
const memoKey = (owner: string) => `${MEMO_KEY}:${owner}`;
const memos = new Map<string, Map<string, Kept>>();
function answers(owner: string): Map<string, Kept> {
  let memo = memos.get(owner);
  if (memo) return memo;
  memo = new Map();
  memos.set(owner, memo);
  try {
    localStorage.removeItem(MEMO_KEY);   // 1.89 before review M9: one cache for every owner. Whose answers were in it is unknown: dropped.
    const cut = Date.now() - KEEP_DAYS * 864e5;
    for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(memoKey(owner)) || "{}") as Record<string, unknown>)) {
      const a = Array.isArray(v) ? v : [], kind = cleanKind(a[0]), by = cleanBy(a[1]);
      if (kind && by && typeof a[2] === "number" && a[2] > cut) memo.set(k, { kind, kindBy: by, kindAt: a[2], ...(a[3] === 1 ? { p: true } : {}) });
    }
  } catch { /* storage blocked or an odd value: this run's answers still hold */ }
  return memo;
}
function keep(owner: string) {
  const all = answers(owner);
  const kept = [...all].sort((a, b) => b[1].kindAt - a[1].kindAt).slice(0, MAX_RESULTS);
  memos.set(owner, new Map(kept));
  // Only a model's answer is kept across restarts. "rules" from the Mac means no model could answer just now (Apple
  // Intelligence still getting ready, a time limit): it holds for this run, and the email is asked about again next time.
  try { localStorage.setItem(memoKey(owner), JSON.stringify(Object.fromEntries(kept.filter(([, v]) => v.kindBy !== "rules").map(([k, v]) => [k, [v.kind, v.kindBy, v.kindAt, ...(v.p ? [1] : [])]])))); } catch { /* storage blocked */ }
}
function remember(owner: string, key: string, m: KindMark, pending: boolean) {
  answers(owner).set(key, { ...m, ...(pending ? { p: true } : {}) });
  keep(owner);
}
function saved(owner: string, keys: string[], marks: Map<string, KindMark>) {
  const all = answers(owner);
  for (const k of keys) { const v = all.get(k), m = marks.get(k); if (v?.p && m && v.kindAt === m.kindAt) all.set(k, { kind: v.kind, kindBy: v.kindBy, kindAt: v.kindAt }); }
  keep(owner);
}
/** The Mac's own answer for an email ("m:" and its Message-ID, or "n:" and the Instantly email id), if the open vault's owner has one. */
export const localKind: KindLookup = (key) => {
  if (!MAC) return undefined;
  const r = run(), m = r ? answers(r.owner).get(key) : undefined;
  return m ? { kind: m.kind, kindBy: m.kindBy, kindAt: m.kindAt } : undefined;
};

// ---------- asking ----------
export type { Checkable };
/** What was asked, by the wire id the Mac answers with (the run's token and the email's key): whose ask it was. */
const asked = new Map<string, { owner: string; gen: number; key: string; at: number; rules: MailKind }>();
/** The asks of the run now, by email key (one ask per email per run). */
const askedNow = (r: { gen: number }, key: string) => [...asked.values()].some((a) => a.gen === r.gen && a.key === key);
const firstSeen = new Map<string, number>();
let look: () => void = () => {};
let lookTimer = 0;
/** No answer to a check for this long (the Mac's slowest way takes about half of it): this Master has no checker (an older Mac
 *  app under a newer page). No more waiting; an answer that does come switches it back. */
const SILENT_MS = 60_000;
let silent = false;
/** src/mailcards.ts: how to look at the cards again (an answer came, or a wait ran out). */
export function onKindChange(fn: () => void) { look = fn; }
const lookAt = (ms: number) => { clearTimeout(lookTimer); lookTimer = window.setTimeout(() => look(), Math.max(0, ms)); };

/** Asks the Mac about one email, once per run. False: nothing to ask (not this Mac, already answered, no owner). */
function ask(post: Post, c: Checkable, cloud: boolean, now: number): boolean {
  const r = run();
  if (!MAC || !r || !c.check || answers(r.owner).has(c.key)) return false;
  if (!askedNow(r, c.key)) {
    for (const [id, a] of asked) if (now - a.at > 30 * 60_000) asked.delete(id);   // answered long ago or never: forgotten
    const id = `${r.tok}~${c.key}`.slice(0, 260);
    asked.set(id, { owner: r.owner, gen: r.gen, key: c.key, at: now, rules: c.rules ?? "human" });
    post(checkMsg({ id, from: c.from, name: c.name, subject: c.subject, opening: c.opening, client: c.client, cloud, rules: c.rules ?? "human" }));
    window.setTimeout(() => { if (run()?.gen === r.gen && asked.has(id) && !answers(r.owner).has(c.key)) { silent = true; look(); } }, SILENT_MS);
  }
  return true;
}
/**
 * Review Astra M10: every new email the vault holds is asked about once (core/mailkindscan.ts kindChecks), whatever the pop
 * ups, Do Not Disturb or the card stack's size. src/mailcards.ts calls it before it looks at any of those.
 */
export function kindScan(post: Post, items: Checkable[], cloud: boolean, now = Date.now()) {
  for (const c of items) ask(post, c, cloud, now);
}

/**
 * One card that is about to be announced (or sits in the quieter list by the rules alone). On the Mac, asks for its check
 * once. True: hold the pop up and the sound a moment longer (a new email a person may have written, whose check is still
 * running and whose wait has not run out). The quieter list never waits: nothing is announced from it.
 */
export function kindHold(post: Post, c: Checkable, cloud: boolean, now = Date.now()): boolean {
  if (silent || !ask(post, c, cloud, now)) return false;
  if (!firstSeen.has(c.key)) firstSeen.set(c.key, now);
  const left = holdLeft({ checks: MAC, check: c.check, kind: c.kind, answered: false, firstSeen: firstSeen.get(c.key)!, now });
  if (left <= 0) return false;
  lookAt(left + 60);
  return true;
}

// ---------- the phone: a moment for the Mac's answer (review L7) ----------
// The phone asks nothing. While the link says a Mac is online now, a new email a person may have written by the rules waits
// a few seconds (PEER_HOLD_MS) for the Mac's saved answer, so a machine's email never notifies first and moves after. When
// each wait began is kept on disk: a page that a background check opened and closed again picks the same wait up, and
// src/mailcards.ts asks the shell to wake it when the wait ends (remindNext), so a held email is never lost.
const HELD_KEY = "ps-mailkind-held";
let heldSeen: PeerHeld | null = null;
/** Per owner too (review Astra M9): one owner's waits never stand in for another's. */
const heldKey = (owner: string) => `${HELD_KEY}:${owner}`;
function peerHeld(owner: string, now: number): PeerHeld {
  if (!heldSeen) {
    try { localStorage.removeItem(HELD_KEY); heldSeen = cleanPeerHeld(JSON.parse(localStorage.getItem(heldKey(owner)) || "{}"), now); } catch { heldSeen = {}; }
  }
  return heldSeen;
}
/** One card about to be announced on a device that asks nothing. Returns when its wait ends (ms), 0: announce it now. */
export function peerHold(c: { key: string; check?: boolean; kind?: MailKind }, o: { macHere: boolean; on: boolean }, now = Date.now()): number {
  const r = run();
  if (MAC || !r || !c.check || c.kind !== "human") return 0;
  const seen = peerHeld(r.owner, now), first = seen[c.key];
  const left = peerHoldLeft({ ...o, check: c.check, kind: c.kind, firstSeen: first ?? now, now });
  if (left <= 0) return 0;
  if (first === undefined) {
    heldSeen = cleanPeerHeld({ ...seen, [c.key]: now }, now);
    try { localStorage.setItem(heldKey(r.owner), JSON.stringify(heldSeen)); } catch { /* storage blocked: this run still waits once */ }
  }
  lookAt(left + 60);
  return now + left;
}

// ---------- the answer ----------
/** The reply records of the open vault whose newest email this key is. */
function repliesFor(key: string): Doc<Reply>[] {
  const out: Doc<Reply>[] = [];
  for (const d of vaultStore.get().docs.values()) if (d.kind === "reply" && `m:${replyKey(d.data as Reply)}`.slice(0, 260) === key) out.push(d as Doc<Reply>);
  return out;
}
/** Saves on their way (owner|key), so a look in between never sends the same one twice. */
const inFlight = new Set<string>();
/** Instantly results waiting for their one batched save, per owner. */
const leadBatch = new Map<string, Map<string, KindMark>>();
let leadTimer = 0;
function saveLeads() {
  const owner = run()?.owner;
  for (const [o, add] of [...leadBatch]) {
    leadBatch.delete(o);
    const keys = [...add.keys()], v = Object.fromEntries([...add].map(([k, m]) => [k.slice(2), m]));
    const done = () => keys.forEach((k) => inFlight.delete(`${o}|${k}`));
    // Another owner's vault is open now: not saved here. They stay to save in their owner's own cache (Kept.p), and that
    // owner's next look (saveKinds) batches them again.
    if (o !== owner) { done(); continue; }
    // Bound to its owner: refused if another vault is open by the time it runs (core/actions.ts saveSettings expectedAccount).
    void saveSettings((cur) => { const next = addResults(cur?.mailKind, v); return next ? { mailKind: next } : null; }, o)
      .then(() => { done(); saved(o, keys, add); }, () => { done(); });
  }
}
/** Writes what the open vault's owner still has to save. Gmail: on the email's own record, unless a newer email took its
 *  place. Instantly: several in one save. Only ever this owner's answers, into this owner's vault. */
export function saveKinds() {
  const r = run();
  if (!r) return;
  const o = r.owner;
  for (const [key, mark] of [...answers(o)]) {
    if (!mark.p || inFlight.has(`${o}|${key}`)) continue;
    if (key.startsWith("n:")) {
      inFlight.add(`${o}|${key}`);
      (leadBatch.get(o) ?? leadBatch.set(o, new Map()).get(o)!).set(key, mark);
      clearTimeout(leadTimer);
      leadTimer = window.setTimeout(saveLeads, 1500);
      continue;
    }
    const recs = repliesFor(key);
    if (!recs.length) { if (Date.now() - mark.kindAt > 10 * 60_000) saved(o, [key], new Map([[key, mark]])); continue; }   // the record never came: let it go
    const writes: Promise<unknown>[] = [];
    for (const d of recs) {
      const now = doc<Reply>(d.id)?.data;
      if (!now || (now.kindFor === replyKey(now) && now.kind === mark.kind && now.kindBy === mark.kindBy)) continue;
      writes.push(put<Reply>("reply", { ...now, ...replyKindPatch(now, mark) }, { id: d.id, ws: null, expectedAccount: o }));
    }
    inFlight.add(`${o}|${key}`);
    void Promise.all(writes).then(() => { inFlight.delete(`${o}|${key}`); saved(o, [key], new Map([[key, mark]])); }, () => { inFlight.delete(`${o}|${key}`); });
  }
}
/** Master on the Mac answered a check. True when the message was one (src/mailcards.ts mailCardMessage hands it over). */
export function kindMessage(m: { type?: string }): boolean {
  if (m.type !== RESULT) return false;
  const res = cleanResult(m);
  const a = res ? asked.get(res.id) : undefined;
  if (!res || !a) return true;   // not something this page asked for
  asked.delete(res.id);
  // A model's answer is saved for the other devices. The Mac's "rules" (no model could answer) is not: every device works
  // the rules out by itself. Instantly: nothing travels either when a model only agrees with the rules about a machine
  // (core/mailkind.ts worthSaving).
  const pending = res.mark.kindBy !== "rules" && (!a.key.startsWith("n:") || worthSaving(a.rules, res.mark));
  // Kept for the owner who asked, whoever's vault is open now.
  remember(a.owner, a.key, res.mark, pending);
  const r = run();
  if (r?.owner !== a.owner) return true;   // another owner's page now: nothing shown, nothing written here
  if (r.gen === a.gen) silent = false;
  saveKinds();
  look();
  return true;
}

// ---------- the person's own word ----------
/** "This is a person" on a quiet email (or its Undo): the sender is remembered on every device. */
export function markPerson(from: string, person: boolean): Promise<void> {
  return saveSettings((cur) => { const next = setPerson(cur?.mailKind, from, person); return next ? { mailKind: next } : null; });
}

/** For tests of the page part only. */
export const _kindState = { asked, firstSeen, reset() { asked.clear(); firstSeen.clear(); memos.clear(); inFlight.clear(); leadBatch.clear(); silent = false; heldSeen = {}; runOwner = null; } };
