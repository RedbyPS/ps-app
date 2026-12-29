// Client email cards in Master (main window only, where the vault is open). Replaces the old 14 second
// pop-ups: every client email the developer has not dismissed stays as a card in the top right stack until he
// clicks its Dismiss button (or Clear all). The list lives in the vault (core/mailcards.ts), so the
// cards come back after a restart, a rebuild, sleep or a lock, and a Dismiss on the website clears
// them here (and the reverse). Cards travel as {type:"meetCard"} with tone "mail" (Toast.showMeet:
// discreet during a calendar meeting, never takes focus) and leave as {type:"cardHide"}.
// "Remind me in N mins" (cardAction "remind:N", or "remindUntil:<ms>" from a phone notification tapped
// while the page slept) hides the card everywhere until then (core/mailcards.ts); a timer here brings
// it back on time, and the phone shell is told when, so it can wake this page even in the background.
// Claude Code chats that just finished ride along as tone "done" cards (core/chatdone.ts): id "c:...",
// the chat's name only, gone on Dismiss (both devices) or by themselves after a few hours. They have
// Remind me in 2 mins too (core/chatdone.ts), and Master chimes when one finishes or comes back.
// V1.58: messages AIs sent through the Task API (core/aimessage.ts) ride along as tone "ai" cards: id "c:msg-...", who it
// is from, the message and its detail, kept like a chat card (Remind me in, Dismiss on every device, the chats' sound and
// time on screen). A chat that sent one gets no plain card as well; Settings can show plain cards only, or neither.
// Instantly replies from leads (core/leadcards.ts, the developer 30 Oct 2026) ride along as tone "lead" cards: id "n:...",
// human replies only, Open in Instantly (read only), Remind me in, Dismiss on every device; they chime too.
// Do Not Disturb (core/dnd.ts) holds a muted kind: not sent, taken off the Mac's stack (left alone in the
// phone's shade), and sent again the moment DND ends or that kind is let through. No chime while sounds are muted.
// Which sound, and whether a kind makes one at all, is the developer's pick in Settings, Notifications (core/notelook.ts, V1.36):
// by default chats and leads chime (Glass) and client emails stay quiet, as before. One sound per look, the newest card's.
import { feature } from "./core/features";
import { pokeCardsAfterSave, sync as syncVault, vaultStore } from "./core/vault";
import { openReplies, settings, settingsData } from "./core/select";
import { saveSettings, saveSettingsTap, savedAfter, savedCopy, setReplyHandled, setReplyRemind, setReplySeen, setTodoDone } from "./core/actions";
import { tapMayTick, type TapResult } from "./core/phonetaps";
import { tickLive } from "./core/ticksound";
import { playTaskTick } from "./ui/ticksfx";
import { mailCards, nextRemind, REMIND } from "./core/mailcards";
import { CHAT_REMIND, chatDoneAnswer, chatLife, nextChatRemind } from "./core/chatdone";
import { AI_MSG_DONE, AI_MSG_PRIVATE, aiCardsNow, aiMsgAnswer, aiMsgOfCard, isAiMsgCard, MARK_DONE_WAIT_MS, markDoneFor, markDoneOk, nextAiMsgRemind, tapFresh, tapWait, type TapWait, type MarkDoneScopes } from "./core/aimessage";
import type { Todo } from "./core/model";
import { LEAD_REMIND, feedFloor, kindOpts, leadAnswer, leadCards, nextLeadRemind, type IRep } from "./core/leadcards";
import { CHECKS, kindHold, kindMessage, kindScan, localKind, onKindChange, peerHold, saveKinds } from "./mailkind";
import { kindChecks, leadCheckable, replyCheckable, type ClientTest } from "./core/mailkindscan";
import { macHereNow } from "./core/mailkind";
import { linkStore } from "./core/linkwatch";
import { splitReplies } from "./core/overlaymail";
import { buildMatcher } from "./core/mail";
import type { ClientRec, Doc } from "./core/model";
import { cardKind, dndEndsAt, dndLetsSender, dndMutes, type DndKind } from "./core/dnd";
import { heldDismissed, type Dismissed } from "./core/cardsync";
import { notePrefs, noteSoundName, pickChime } from "./core/notelook";
import type { Snapshot } from "./core/vault";
import { mailOnSnap } from "./core/mailsnap";
import { waOnSnap } from "./core/wasnap";
import { isWaCard, nextWaRemind, prefsOf, waCards } from "./core/whatsapp";
import { saveWaPrefs, setWaRemind, setWaSeen } from "./core/waactions";
import { cleanLedger, ledgerDecide, noteKey, type Ledger } from "./core/maildedupe";
import { lpInterval } from "./core/lowpower.ts";

/** The Instantly reply feed (one "irep" record: replies and the developer's own Unibox sends). */
export function irepFeed(s: Snapshot): { replies?: IRep[]; sent?: IRep[] } | null {
  type Feed = { at?: string; replies?: IRep[]; sent?: IRep[] };
  let best: Feed | null = null;
  for (const d of s.docs.values()) {
    if ((d.kind as string) !== "irep") continue;
    const x = d.data as Feed;
    if (!best || (x.at || "") > (best.at || "")) best = x;
  }
  return best;
}

type Post = (m: object) => void;
/** The phone shows these as notifications; its "Phone notifications" toggle mutes them all. */
const DEVICE = import.meta.env.MODE === "gos" ? "phone" : "mac";
/** Reply from Master (src/replyengine.ts, V1.44): the Mac's cards get a Reply button. The phone and the website have none. */
const REPLY = import.meta.env.MODE === "ps" ? { reply: true } : {};
let post: Post = () => {};
/** Master 1.74 Mark done on an AI message's card (core/aimessage.ts markDoneOk): the Mac's AI task API switches now (master.ts passes
 *  them), or null on the phone, which has none (the Task API's check when the message came stands). */
let doneScopes: () => MarkDoneScopes | null = () => null;
const todoIn = (s: Snapshot, id: string | undefined): Todo | null => { const d = id ? s.docs.get(id) : undefined; return d && d.kind === "todo" ? d.data as Todo : null; };
/** What the pop-up stack is showing right now (card id -> what was sent), this run of the page only. */
let shown = new Map<string, string>();
/** Dismissed (or reminded) a moment ago: not sent again while its vault save is still on its way. */
const justDismissed = new Map<string, number>();
/** Dismissed on this page run (for which email or finish): if the vault still shows it, the Dismiss is written
 *  again (at most once a minute) and the card stays away, so a save lost to the other device never brings it back. */
const dismissedHere: Dismissed = new Map();
const reapplied = new Map<string, number>();
/** The time each card on the stack carries (card id -> its "at"), for dismissedHere. */
const cardAt = new Map<string, string>();
/** Answers that came while the vault was still locked (a phone notification tapped while the page slept). */
/** Master 1.89 taps189: a tap the phone's shell keeps on its disk (src/phonetaps.ts): its account, when it was tapped, the saves
 *  it made, and its answer ("saved" once every save it made is saved; "retry" when it could not be done now). */
type Kept = { account: string; at: number; done: (r: TapResult) => void; writes?: Promise<unknown>[]; retry?: boolean;
  /** fix2 (Astra M5): the email or message the notification showed (the first part of its card's rev). */
  shows?: string };
let waiting: { id: string; action: string; tap?: TapWait; kept?: Kept }[] = [];
let onNext: (at: number) => void = () => {};
let nextTimer = 0, lastNext = -1;
/** Master 1.89 review L7: when the phone's wait for the Mac's answer ends (0: none). The shell wakes this page then. */
let holdTill = 0;
/** A full look has run since the cards last left the screen: only then does a client email new on the stack chime
 *  (after a sign in or with pop-ups switched back on, every card is "new" here, and none of them is news). */
let primed = false;

/** The emails this device has already announced (per device, kept across restarts): the same email never chimes twice here. */
const LEDGER_KEY = "ps-mail-announced";
let ledger: Ledger | null = null;
function announce(key: string): boolean {
  try { if (!ledger) ledger = cleanLedger(JSON.parse(localStorage.getItem(LEDGER_KEY) || "{}")); } catch { ledger = ledger ?? {}; }
  const r = ledgerDecide(ledger!, key, Date.now());
  ledger = r.ledger;
  if (r.fresh) { try { localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger)); } catch { /* storage blocked: the page's own list still holds this run */ } }
  return r.fresh;
}

function sync(force = false) {
  const s = vaultStore.get();
  // Signed out (Master Lock): the cards leave the screen; they come back on the next sign in.
  if (s.status !== "unlocked" || s.role !== "owner") { hideAll(); dropKept(); return; }
  const st = settingsData(s);
  // Client emails and lead replies only with the Client emails switch on (core/mailswitch.ts, fails closed). The finished chat
  // and AI message cards below are everyone's and do not depend on it.
  const mailOn = mailOnSnap(s);
  if (mailOn && !st.mailCardsSince) { void saveSettings({ mailCardsSince: new Date().toISOString() }); return; }   // first run: start from now
  if (mailOn && !st.leadCards?.since) { void saveSettings({ leadCards: { since: new Date().toISOString() } }); return; }   // the same for Instantly replies
  const waOn = feature("whatsapp") && waOnSnap(s), waPrefs = prefsOf(st);   // the feature "whatsapp" (default on) and its switch
  if (waOn && !waPrefs.since) { void saveWaPrefs({ since: new Date().toISOString() }); return; }   // first run: start from now
  // A Mark done tap waiting for a fresh copy (the phone) stays queued until it has one (apply says false).
  if (waiting.length) { const w = waiting; waiting = []; w.forEach((a) => { if (!applyWaiting(a)) waiting.push(a); }); }
  // The next reminded card: back on time here, and the phone shell wakes this page for it.
  // Do Not Disturb ending by itself counts too: the held cards come back on time (and the phone wakes for them).
  const now = Date.now();
  const next = [mailOn ? nextRemind(s.docs.values(), st.mailCardsSince) : 0, nextChatRemind(st.chatDone), nextAiMsgRemind(st.aiMsgs), mailOn ? nextLeadRemind(st.leadCards) : 0, waOn ? nextWaRemind(s.docs.values(), waPrefs.since, waPrefs) : 0, dndEndsAt(st.dnd, now), holdTill > now ? holdTill : 0].filter(Boolean).sort((a, b) => a - b)[0] || 0;
  clearTimeout(nextTimer);
  if (next) nextTimer = window.setTimeout(() => sync(), Math.min(Math.max(next - Date.now() + 300, 300), 2 ** 31 - 1));
  if (next !== lastNext) { lastNext = next; onNext(next); }
  // Master 1.89 review Astra M10: every new email is checked (core/mailkindscan.ts), whatever the pop ups, Do Not Disturb or the
  // card stack's size: the quieter list and the follow up radar read the answers too. Review H6: each check carries every
  // identity of its email and the client list's state, and anything that is or may be a client's stays on the Mac.
  const kindTest: ClientTest = { match: buildMatcher([...s.docs.values()].filter((d): d is Doc<ClientRec> => d.kind === "client")), ready: !!s.lastSync || !!s.local };
  if (CHECKS && mailOn && st.mailKindOff !== true) kindScan(post, kindChecks(s.docs.values(), irepFeed(s), st.leadCards, kindTest, now, localKind), st.mailKindCloud !== false, now);
  if (st.tmNotify === false) { hideAll(); return; }                                                    // pop-ups switched off in the gear
  const muted = (k: DndKind) => dndMutes(st.dnd, k, now, DEVICE);
  // Master 1.89 human or automated (core/mailkind.ts, src/mailkind.ts): only an email a person wrote raises a card. The Mac's own
  // answers count before their save lands. A card already on the stack stays until dismissed: nothing is ever taken back.
  saveKinds();
  const mailAll = mailOn ? mailCards(s.docs.values(), st.mailCardsSince, 20, now, { local: localKind }) : [];
  const mailQuiet = mailOn ? mailCards(s.docs.values(), st.mailCardsSince, 20, now, { want: "auto", local: localKind }) : [];
  mailAll.push(...mailQuiet.filter((c) => shown.has(c.id)));
  // V1.43: people the focus mode on now always lets through (its "Always gets through" list) are never held.
  const letThrough = new Set(mailAll.filter((c) => dndLetsSender(st.dnd, c.from, c.fromName, now)).map((c) => c.id));
  const held = (id: string) => { if (letThrough.has(id)) return false; const k = cardKind(id); return !!k && muted(k); };
  const waAll = waOn ? waCards(s.docs.values(), waPrefs.since, waPrefs) : [];   // WhatsApp (core/whatsapp.ts): the same cards, one per chat
  const ai = aiCardsNow(st, now);   // V1.58: the plain finished cards still to show, and the AI messages
  const doneAll = ai.chats;
  const leadsAll = mailOn ? leadCards(irepFeed(s), st.leadCards, now, 20, kindOpts(st, { local: localKind })) : [];
  const leadsQuiet = mailOn ? leadCards(irepFeed(s), st.leadCards, now, 20, kindOpts(st, { want: "auto", local: localKind })) : [];
  leadsAll.push(...leadsQuiet.filter((c) => shown.has(c.id)));
  // The Mac checks each new email once (the phone and the website ask nothing). waits: a new email whose check is still
  // running; its pop up and sound hold for it, a few seconds at most (core/mailkind.ts HOLD_MS). A client's email is
  // marked as one, so it never leaves the Mac (the sender matched to a client, or the thread a client's).
  const waits = new Set<string>();
  if (CHECKS && mailOn && st.mailKindOff !== true) {
    const cloud = st.mailKindCloud !== false;
    for (const c of [...mailAll, ...mailQuiet]) if (kindHold(post, replyCheckable(c, kindTest), cloud, now)) waits.add(c.id);
    for (const c of [...leadsAll, ...leadsQuiet]) if (kindHold(post, leadCheckable(c, kindTest), cloud, now)) waits.add(c.id);
  } else if (mailOn && st.mailKindOff !== true) {
    // Master 1.89 review L7: the phone asks nothing. While the link says a Mac is online now, a new email a person may have
    // written by the rules waits a few seconds for the Mac's saved answer (src/mailkind.ts peerHold), so a machine's email
    // never notifies here first and moves after. The shell wakes this page when the wait ends, even in the background.
    const peer = { macHere: macHereNow(linkStore.get().view.other), on: true };
    let till = 0;
    const hold = (id: string, k: { key: string; check?: boolean; kind?: "human" | "auto" }) => {
      if (shown.has(id)) return;
      const end = peerHold(k, peer, now);
      if (end) { waits.add(id); till = till ? Math.min(till, end) : end; }
    };
    for (const c of mailAll) hold(c.id, c);
    for (const c of leadsAll) hold(c.id, { key: `n:${c.email}`, check: c.check, kind: c.kind });
    if (till !== holdTill) {
      holdTill = till;
      const at = [next, till].filter(Boolean).sort((x, y) => x - y)[0] || 0;
      clearTimeout(nextTimer);
      if (at) nextTimer = window.setTimeout(() => sync(), Math.min(Math.max(at - Date.now() + 300, 300), 2 ** 31 - 1));
      if (at !== lastNext) { lastNext = at; onNext(at); }
    }
  }
  // Dismissed here but still in the vault: the save went missing. Write it again, keep the card away.
  const gone = (c: { id: string; at: string }) => {
    if (!heldDismissed(dismissedHere, c.id, c.at, now)) return false;
    if ((reapplied.get(c.id) || 0) < now - 60_000) { reapplied.set(c.id, now); apply(c.id, "dismiss"); }
    return true;
  };
  const wa = waAll.filter((c) => !gone(c)), want = mailAll.filter((c) => !gone(c)), done = doneAll.filter((c) => !gone(c)), leads = leadsAll.filter((c) => !gone(c)), msgs = ai.msgs.filter((c) => !gone(c));
  for (const c of [...want, ...wa, ...done, ...leads, ...msgs]) cardAt.set(c.id, c.at);
  const ids = new Set([...want.map((c) => c.id), ...wa.map((c) => c.id), ...done.map((c) => c.id), ...leads.map((c) => c.id), ...msgs.map((c) => c.id)]);
  // Held by Do Not Disturb: off the Mac's stack until it ends; a notification already in the phone's shade stays.
  for (const id of [...shown.keys()]) if (!ids.has(id) || (DEVICE === "mac" && held(id))) { post({ type: "cardHide", id }); shown.delete(id); }
  const look = notePrefs(st);
  const chimes: { at: string; name: string | null }[] = [];
  // Oldest first, so the newest ends up in front of the stack.
  for (const c of [...want].reverse()) {
    if (held(c.id)) continue;
    if ((justDismissed.get(c.id) || 0) > Date.now() - 15_000) continue;
    if (!shown.has(c.id) && waits.has(c.id)) continue;   // Master 1.89: its check is still running (src/mailkind.ts)
    // rev: the phone shows each revision of a card once, across restarts (ps-gos NoteLedger.kt).
    const card = { id: c.id, rev: c.rev, tone: "mail", icon: "mail", title: c.title, sub: c.sub, body: c.body, url: c.url, at: c.at, discreetText: c.client ? "New client email" : "New email", ...REPLY,
      ...(letThrough.has(c.id) && muted("mail") ? { dndPass: true } : {}) };   // the Mac's own stack lets it through too (Toast.swift)
    const json = JSON.stringify(card);
    if (!force && shown.get(c.id) === json) continue;   // forced: send again anyway (the stack ignores an identical card)
    // New, or back from Remind me in, and never announced on this device before: one chime per email (core/maildedupe.ts ledger).
    if (!shown.has(c.id) && primed && announce(noteKey(c.rev.split("|")[0], c.rev.split("|")[1] || null))) chimes.push({ at: c.at, name: noteSoundName(look.mail) });
    shown.set(c.id, json);
    post({ type: "meetCard", card });
  }
  for (const c of [...wa].reverse()) {   // WhatsApp: tone "mail" with the green bubble icon (Toast.swift), Open in WhatsApp, Remind me in, Dismiss on every device
    if (held(c.id)) continue;
    if ((justDismissed.get(c.id) || 0) > Date.now() - 15_000) continue;
    const card = { id: c.id, rev: c.rev, tone: "mail", icon: "whatsapp", title: c.title, sub: c.sub, body: c.body, url: c.url, at: c.at, discreetText: "New WhatsApp message", ...REPLY };
    const json = JSON.stringify(card);
    if (!force && shown.get(c.id) === json) continue;
    // Each message notifies once per device: keyed by the WhatsApp message id (the chat's newest incoming message), and again when a Remind comes due.
    if (!shown.has(c.id) && primed && waPrefs.sound !== false && announce(`wa:${noteKey(c.rev.split("|")[0], c.rev.split("|")[1] || null)}`)) chimes.push({ at: c.at, name: noteSoundName(look.mail) });
    else if (!shown.has(c.id)) announce(`wa:${noteKey(c.rev.split("|")[0], c.rev.split("|")[1] || null)}`);
    shown.set(c.id, json);
    post({ type: "meetCard", card });
  }
  for (const c of [...done].reverse()) {
    if (held(c.id)) continue;
    if ((justDismissed.get(c.id) || 0) > Date.now() - 15_000) continue;
    const card = { id: c.id, rev: c.rev, tone: "done", icon: "done", title: c.chat, sub: c.sub, at: c.at, discreetText: `A ${c.sub.replace(/ finished$/, "")} chat finished`, remind: CHAT_REMIND,
      ...chatLife(st.chatFade) };   // V1.55: goes by itself after that many seconds (core/chatdone.ts chatFade)
    const json = JSON.stringify(card);
    if (!force && shown.get(c.id) === json) continue;
    if (!shown.has(c.id) && c.fresh) chimes.push({ at: c.at, name: noteSoundName(look.done) });   // new on screen and new in fact (not a restart sending it again)
    shown.set(c.id, json);
    post({ type: "meetCard", card });
  }
  for (const c of [...msgs].reverse()) {   // V1.58: a message from an AI (core/aimessage.ts)
    if (held(c.id)) continue;
    if ((justDismissed.get(c.id) || 0) > Date.now() - 15_000) continue;
    // The phone shows title and sub (ps-gos Notifier.kt chat()); the Mac's card also folds the detail (AiMessageCard.swift).
    // Master 1.74: Mark done, only while it may tick the task (an open task, the switch on); the card goes back to plain otherwise.
    const markDone = !!c.task && markDoneOk(todoIn(s, c.task), doneScopes());
    const card = { id: c.id, rev: c.rev, tone: "ai", icon: "ai", title: c.from, sub: c.text, ...(c.detail ? { body: c.detail } : {}), at: c.at,
      discreetText: AI_MSG_PRIVATE, remind: CHAT_REMIND, ...chatLife(st.chatFade), ...(markDone ? { markDone: true } : {}) };
    const json = JSON.stringify(card);
    if (!force && shown.get(c.id) === json) continue;
    if (!shown.has(c.id) && c.fresh) chimes.push({ at: c.at, name: noteSoundName(look.done) });   // the AI chats' sound
    shown.set(c.id, json);
    post({ type: "meetCard", card });
  }
  for (const c of [...leads].reverse()) {
    if (held(c.id)) continue;
    if ((justDismissed.get(c.id) || 0) > Date.now() - 15_000) continue;
    if (!shown.has(c.id) && waits.has(c.id)) continue;   // Master 1.89: its check is still running (src/mailkind.ts)
    const card = { id: c.id, rev: c.rev, tone: "lead", icon: "reply", title: c.title, sub: c.sub, body: c.body, url: c.url, at: c.at, discreetText: "New lead reply", remind: LEAD_REMIND, ...REPLY };
    const json = JSON.stringify(card);
    if (!force && shown.get(c.id) === json) continue;
    if (!shown.has(c.id) && c.fresh && announce(`lead:${c.id}|${c.rev}`)) chimes.push({ at: c.at, name: noteSoundName(look.lead) });
    shown.set(c.id, json);
    post({ type: "meetCard", card });
  }
  const chime = pickChime(chimes);
  // card: a card's own sound, which Master on the Mac skips while private mode is on (V1.57, ps-mac PrivateCore.swift).
  if (chime && !muted("sounds")) post({ type: "sfx", name: chime, vol: 0.55, card: true });
  primed = true;
}
function hideAll() { for (const id of shown.keys()) post({ type: "cardHide", id }); shown = new Map(); primed = false; }

/** Master 1.89 taps189: kept taps waiting here when the vault closes: not now (the shell keeps them and offers them again). */
function dropKept() {
  if (!waiting.some((a) => a.kept)) return;
  const kept = waiting.filter((a) => a.kept);
  waiting = waiting.filter((a) => !a.kept);
  kept.forEach((a) => a.kept!.done("retry"));
}
/** A waiting answer, now. A kept tap: only in its own account's open vault, and answered "saved" once every save it made is
 *  saved. False: still waiting (the vault, or a fresh copy for Mark done). */
function applyWaiting(a: { id: string; action: string; tap?: TapWait; kept?: Kept }): boolean {
  if (!a.kept) return apply(a.id, a.action, a.tap);
  const s = vaultStore.get();
  if (s.status !== "unlocked") return false;
  if (s.userId !== a.kept.account || s.role !== "owner") { a.kept.done("retry"); return true; }
  const k: Kept = { ...a.kept, writes: [], retry: false };
  let r = false;
  try { r = apply(a.id, a.action, a.tap, k); } catch { a.kept.done("retry"); return true; }
  if (r) void Promise.all(k.writes!).then(() => a.kept!.done(k.retry ? "retry" : "saved"), () => a.kept!.done("retry"));
  return r;
}

/** Dismiss, or Remind me in N mins, on one card: saved on its reply record, so every device follows. `k` (Master 1.89 taps189):
 *  a phone tap kept on its shell's disk: every save is bound to its account and collected, and what is already saved (a
 *  replay) is made sure of instead of written again. */
function apply(id: string, action: string, tap?: TapWait, k?: Kept): boolean {
  const s = vaultStore.get();
  if (s.status !== "unlocked" || s.role !== "owner") return false;
  const acct = k?.account;
  const w = <T,>(p: Promise<T>): Promise<T> => { k?.writes!.push(p); return p; };
  const settingsId = () => settings(vaultStore.get())?.id;
  // The phone's Mark done: only on a copy fetched after the tap (core/aimessage.ts tapFresh). A device with no other device
  // (local mode) has nothing newer to wait for.
  if (tap && DEVICE === "phone" && !s.local && action === AI_MSG_DONE.action) {
    // Never fetched in time: dropped, the card stays as it is. A kept tap (taps189) is not dropped: it waits on the phone's
    // disk and is tried again later, with a new wait for a fresh copy.
    if (Date.now() - tap.at > MARK_DONE_WAIT_MS) { if (k) k.retry = true; return true; }
    const f = tapFresh(tap, s.lastSync);
    if (f.fetch) void syncVault();
    if (!f.fresh) return false;
  }
  pokeCardsAfterSave();   // V1.59: the other devices hear it within seconds (core/vault.ts)
  const mins = action.startsWith("remind:") ? Number(action.slice(7))
    : action.startsWith("remindUntil:") ? (Number(action.slice(12)) - Date.now()) / 60_000 : NaN;
  if (isAiMsgCard(id)) {   // V1.58: a message from an AI: Dismiss or Remind me in, on every device
    if (action === AI_MSG_DONE.action && k && acct) {   // taps189: a kept tap, on a fresh copy. Both parts saved before "saved".
      const m = aiMsgOfCard(settingsData(s).aiMsgs, id);
      const t = m?.task ? todoIn(s, m.task) : null;
      if (m?.seen) { w(savedCopy(settingsId(), acct)); return true; }   // dismissed already (here or anywhere): nothing left
      // Not a task any more, or one the switches do not let it tick: back as a plain card, as before.
      if (!m?.task || !t || (!t.done && !t.clearedAt && !markDoneOk(t, doneScopes()))) { shown.delete(id); justDismissed.delete(id); window.setTimeout(() => sync(true), 0); return true; }
      const task = m.task, at = k.at;
      w((async () => {
        // The tick, unless the task was ticked, unticked or changed after the tap (the newer change stays), then the
        // message's dismiss. A replay after the tick was saved does the dismiss that is missing.
        const d = vaultStore.get().docs.get(task);
        if (d && d.kind === "todo" && !(d.data as Todo).done && tapMayTick(d, at, true)) {
          playTaskTick(task, { remote: !tickLive(tap?.at, Date.now()) });
          await setTodoDone(task, true, { account: acct, at });
        } else if (d) await savedCopy(task, acct);
        await saveSettingsTap((cur) => { const list = aiMsgAnswer(cur?.aiMsgs, id, "dismiss"); return list ? { aiMsgs: list } : null; }, acct);
      })());
      return true;
    }
    if (action === AI_MSG_DONE.action) {   // Master 1.74: Mark done ticks its task (checked again now), then the message is dismissed
      const m = aiMsgOfCard(settingsData(s).aiMsgs, id);
      if (!m?.task || !markDoneFor(m, todoIn(s, m.task), doneScopes())) { shown.delete(id); justDismissed.delete(id); window.setTimeout(() => sync(true), 0); return true; }   // not allowed now: back as a plain card
      const task = m.task;
      if (!todoIn(s, task)?.done) playTaskTick(task, { remote: !tickLive(tap?.at, Date.now()) });   // Master 1.87: a press just now, not a late one
      void setTodoDone(task, true).then(() => { const list = aiMsgAnswer(settingsData(vaultStore.get()).aiMsgs, id, "dismiss"); if (list) void saveSettings({ aiMsgs: list }); });
      return true;
    }
    if (action !== "dismiss" && !(mins > 0)) return true;
    if (acct) { w(saveSettingsTap((cur) => { const l = aiMsgAnswer(cur?.aiMsgs, id, action === "dismiss" ? "dismiss" : mins); return l ? { aiMsgs: l } : null; }, acct)); return true; }
    const list = aiMsgAnswer(settingsData(s).aiMsgs, id, action === "dismiss" ? "dismiss" : mins);
    if (list) void saveSettings({ aiMsgs: list });
    return true;
  }
  if (id.startsWith("c:")) {   // a finished chat: Dismiss (the X, a swipe) or Remind me in, on every device
    if (action !== "dismiss" && !(mins > 0)) return true;
    if (acct) { w(saveSettingsTap((cur) => { const l = chatDoneAnswer(cur?.chatDone, id, action === "dismiss" ? "dismiss" : mins); return l ? { chatDone: l } : null; }, acct)); return true; }
    const list = chatDoneAnswer(settingsData(s).chatDone, id, action === "dismiss" ? "dismiss" : mins);
    if (list) void saveSettings({ chatDone: list });
    return true;
  }
  if (isWaCard(id)) {   // WhatsApp: Dismiss or Remind me in, on every device (saved on the chat record)
    if (!waOnSnap(s)) return true;
    const chat = [...s.docs.values()].find((x) => x.kind === "wachat" && `w:${x.id}`.slice(0, 40) === id);
    if (!chat) return true;
    if (acct) {   // taps189: bound to the tap's account, and saved (or made sure of) before "saved"
      if (action === "dismiss") w(savedAfter(chat.id, acct, () => setWaSeen(chat.id, acct, k!.shows)));
      else if (mins > 0) w(savedAfter(chat.id, acct, () => setWaRemind(chat.id, Math.round(mins), Date.now(), acct, k!.shows)));
      return true;
    }
    if (action === "dismiss") void setWaSeen(chat.id);
    else if (mins > 0) void setWaRemind(chat.id, Math.round(mins));
    return true;
  }
  if ((id.startsWith("n:") || id.startsWith("m:")) && !mailOnSnap(s)) return true;   // Client emails is off: nothing to answer
  if (id.startsWith("n:")) {   // an Instantly reply: Dismiss or Remind me in, on every device (nothing changes in Instantly)
    if (action !== "dismiss" && !(mins > 0)) return true;
    const st = settingsData(s);
    if (!st.leadCards?.since) return true;
    // Every reply, not only the 20 newest: with more than 20 since leadCards.since, a Dismiss on an older card
    // found nothing to save and the card came back a minute later (3 Nov 2026).
    // Master 1.89: both lists (a card that went quiet after it was shown is answered under its own email only, core/leadcards.ts).
    const every = { ...st.leadCards, seen: {}, remind: {} };
    const cards = [...leadCards(irepFeed(s), every, Date.now(), Infinity, kindOpts(st, { local: localKind })), ...leadCards(irepFeed(s), every, Date.now(), Infinity, kindOpts(st, { want: "auto", local: localKind }))];
    // Master 1.90: worked out on the settings as they are when the save runs, not as they were at the click, so two Dismisses
    // close together (Clear all, a second click while the first save is on its way) both stay (the second used to write over
    // the first, and that card came back). keepFrom: Dismiss marks the feed still needs are never dropped (core/leadcards.ts).
    const floor = feedFloor(irepFeed(s)), at = Date.now();
    const answer = (cur: { leadCards?: typeof st.leadCards } | undefined) => {
      const next = cur?.leadCards?.since ? leadAnswer(cur.leadCards, cards, id, action === "dismiss" ? "dismiss" : mins, at, floor) : null;
      return next ? { leadCards: next } : null;
    };
    if (acct) { w(saveSettingsTap(answer, acct)); return true; }   // taps189
    void saveSettings(answer);
    return true;
  }
  const d = [...s.docs.values()].find((x) => x.kind === "reply" && `m:${x.id}`.slice(0, 40) === id);
  if (!d) return true;
  if (acct) {   // taps189: bound to the tap's account, and saved (or made sure of) before "saved"
    if (action === "dismiss") w(savedAfter(d.id, acct, () => setReplySeen(d.id, acct, k!.shows)));
    else if (mins > 0) w(savedAfter(d.id, acct, () => setReplyRemind(d.id, Math.min(REMIND.max, Math.max(REMIND.min, Math.round(mins))), Date.now(), acct, k!.shows)));
    return true;
  }
  if (action === "dismiss") { void setReplySeen(d.id); return true; }
  if (!Number.isFinite(mins)) return true;
  // A late phone answer whose time has already come: nothing to hide any more.
  if (mins > 0) void setReplyRemind(d.id, Math.min(REMIND.max, Math.max(REMIND.min, Math.round(mins))));
  return true;
}

/** Master 1.89 taps189: a phone tap kept on its shell's disk (src/phonetaps.ts): answered like mailCardMessage, but only in
 *  `account`'s vault, and "saved" only once every save it made is saved. Mark done keeps its wait for a copy fetched after
 *  the tap (started when the page gets it); a wait that runs out is "retry", never a success with nothing written. Not one
 *  of these cards: undefined. */
export function mailCardTap(m: Record<string, unknown>, account: string, tapAt: number): Promise<TapResult> | undefined {
  const id = m.id, action = String(m.action || "");
  if (typeof id !== "string" || !(id.startsWith("m:") || id.startsWith("c:") || id.startsWith("n:") || id.startsWith("w:"))) return undefined;
  const markDone = action === AI_MSG_DONE.action && isAiMsgCard(id);
  if (!markDone && action !== "dismiss" && !action.startsWith("remind")) return Promise.resolve("saved");   // nothing to save
  shown.delete(id);
  justDismissed.set(id, Date.now());
  if (action === "dismiss") dismissedHere.set(id, { at: cardAt.get(id) || "", t: Date.now() });
  else if (!markDone) dismissedHere.delete(id);
  const tap = markDone ? tapWait(Date.now(), vaultStore.get().lastSync) : undefined;
  if (markDone && DEVICE === "phone") void syncVault();   // the tap is applied on a copy fetched after it
  return new Promise<TapResult>((done) => {
    // fix2 (Astra M5): a reply or WhatsApp tap answers the email or message its notification showed, never a newer one.
    const shows = typeof m.rev === "string" && (id.startsWith("m:") || id.startsWith("w:")) ? m.rev.split("|")[0] || undefined : undefined;
    const a = { id, action, tap, kept: { account, at: tapAt, done, shows } };
    if (!applyWaiting(a)) waiting.push(a);
  });
}

/** The card's Dismiss or Remind button (or Clear all) in the pop-up stack, or the phone's notification. */
export function mailCardMessage(m: { type?: string; id?: string; action?: string }) {
  if (kindMessage(m)) return true;   // Master 1.89: the Mac's answer to a human or automated check (src/mailkind.ts)
  if (m.type === "cardAction" && typeof m.id === "string" && (m.id.startsWith("m:") || m.id.startsWith("c:") || m.id.startsWith("n:") || m.id.startsWith("w:"))) {
    const action = String(m.action || "");
    if (action === AI_MSG_DONE.action && isAiMsgCard(m.id)) {   // Master 1.74 Mark done: the card goes for now, the tick dismisses it for good
      shown.delete(m.id);
      justDismissed.set(m.id, Date.now());
      const tap = tapWait(Date.now(), vaultStore.get().lastSync);
      if (DEVICE === "phone") void syncVault();   // fetch now: the tap is applied on a copy fetched after it
      if (!apply(m.id, action, tap)) waiting.push({ id: m.id, action, tap });
      return true;
    }
    if (action === "dismiss" || action.startsWith("remind")) {
      shown.delete(m.id);
      justDismissed.set(m.id, Date.now());
      if (action === "dismiss") dismissedHere.set(m.id, { at: cardAt.get(m.id) || "", t: Date.now() });
      else dismissedHere.delete(m.id);   // Remind me in: it comes back on time
      if (!apply(m.id, action)) waiting.push({ id: m.id, action });   // the vault opens in a moment (sync applies it)
    }
    return true;
  }
  if (m.type === "wake") { window.setTimeout(() => sync(true), 3000); return false; }   // re-send after sleep (others handle wake too)
  return false;
}

/** A background check on the phone: look again now (a remind may be due without anything changing). */
export function refreshMailCards() { sync(true); }

/** Master main window only. */
export function startMailCards(p: Post, next?: (at: number) => void, scopes?: () => MarkDoneScopes | null) {
  post = p;
  if (next) onNext = next;
  if (scopes) doneScopes = scopes;
  onKindChange(() => sync());   // Master 1.89: a check was answered, or a card's wait for it ran out
  let t = 0;
  vaultStore.subscribe(() => { clearTimeout(t); t = window.setTimeout(sync, 400); });
  lpInterval("mail-cards", () => sync(true), 60_000);   // Master 1.65: asleep in Low power mode. Self healing: whatever happened to the stack, it matches the vault within a minute
  sync();
}


/** Dismiss the existing email panel items without changing the source mailboxes. */
export async function dismissEmailPanel(at: number) {
  const snap = vaultStore.get();
  if (snap.status !== "unlocked" || !mailOnSnap(snap)) return;
  // Master 1.89: the emails people wrote (the quieter list has its own Clear, clearQuietMail below).
  const kinds = settingsData(snap);
  const ids = splitReplies(openReplies(snap), kinds.mailKind, kinds.mailKindOff !== true, at).people.filter((row) => Date.parse(row.data.date) <= at).map((row) => row.id);
  const feed = irepFeed(snap);
  await saveSettings((st) => {
    const before = st?.leadCards;
    if (!before?.since) return null;
    const cards = leadCards(feed, before, at, Infinity, kindOpts(st)).filter((card) => Date.parse(card.at) <= at);
    const next = cards.reduce((state, card) => leadAnswer(state, [card], card.id, "dismiss", at, feedFloor(feed)) ?? state, before);
    return next === before ? null : { leadCards: next };
  });
  for (const id of ids) await setReplyHandled(id, true);
}

/** Master 1.89 (core/mailkind.ts): Clear on the quieter list. Every automated email in it is done with: a Gmail one is marked
 *  handled, an Instantly one dismissed like its Done. Nothing changes in Gmail or Instantly. */
export async function clearQuietMail(at: number) {
  const snap = vaultStore.get();
  if (snap.status !== "unlocked" || !mailOnSnap(snap)) return;
  const kinds = settingsData(snap);
  const ids = splitReplies(openReplies(snap), kinds.mailKind, kinds.mailKindOff !== true, at).quiet.filter((row) => Date.parse(row.data.date) <= at).map((row) => row.id);
  const feed = irepFeed(snap);
  await saveSettings((st) => {
    const before = st?.leadCards;
    if (!before?.since) return null;
    const cards = leadCards(feed, before, at, Infinity, kindOpts(st, { want: "auto" })).filter((card) => Date.parse(card.at) <= at);
    const next = cards.reduce((state, card) => leadAnswer(state, [card], card.id, "dismiss", at, feedFloor(feed)) ?? state, before);
    return next === before ? null : { leadCards: next };
  });
  for (const id of ids) await setReplyHandled(id, true);
}
