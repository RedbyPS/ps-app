// A Dismiss never comes back (the developer, 3 Nov 2026: dismissed Instantly and chat cards kept returning on the Mac
// and the phone). Lead and chat Dismisses live in the ONE settings record and client email Dismisses on each
// reply record, and the vault used to send a device's whole copy as it was: the phone (or a background check,
// or an unsent change kept from before a restart) still holding the copy from before the Mac's Dismiss wrote it
// back over the server's, and the card returned on both devices. These mergers join the two copies instead
// (core/vault.ts setMerger: before an unsent change goes up, the server's newer copy is merged into it).
// Everything else in the settings stays as this device has it, the same as before.
import { mergeDesigns } from "./designs.ts";
import type { Settings } from "./model";
import { mergeLeadState } from "./leadcards.ts";
import { mergeChatDone } from "./chatdone.ts";
import { mergeAiMsgs } from "./aimessage.ts";
import { mergeMailRules } from "./mailrules.ts";
import { mergeMailKind } from "./mailkind.ts";
import { mergeMailReply } from "./mailreply.ts";
import { mergePicks } from "./devicebg.ts";
import { LIST_KEYS, mergeLists } from "./keepunknown.ts";
import { mergeIslandPrefs } from "./island.ts";
import { mergeCountdownAnswers } from "./daycount.ts";
import { mergeBedLog } from "./bedcheck.ts";
import { mergeSeen, mergeWidgets } from "./timelinewidgets.ts";
import { mergeStale, same } from "./keepedits.ts";
import { mergeWidgetConf } from "./widgetconn.ts";

/** Recover which fields this pending copy changed if the page's localStorage was cleared during an update. */
export function changedSettings(base: Settings, local: Settings): Set<string> {
  const b = base as unknown as Record<string, unknown>, l = local as unknown as Record<string, unknown>;
  return new Set([...new Set([...Object.keys(b), ...Object.keys(l)])].filter((k) => !same(b[k], l[k])));
}
const resetStamp = (k: string) => k === "lastResetAt" || k === "lastResetDay";
export const privateSettingsBase = (k: string) => k === "routineBlocks" || k === "routineLessons" || k === "mapTimeBlocks";
/** Merge base data that is private (Gate 2 review finding 7): never kept in browser storage (core/actions.ts ps.settingsBase,
 *  cleaned from an existing copy on load); the merge takes it from the vault's decrypted copy the change was made on. Master 1.90:
 *  the timeline widgets (reminder days and times, timeline and page ids, places, Keep on desktop) and their seen marks. */
export const privateMergeBase = (k: string) => privateSettingsBase(k) || k === "timelineWidgets" || k === "timelineWidgetSeen";
// Master 1.87 lookFx (core/lookfx.ts): saved colours swatch by swatch, the island's text colour and effect field by field.
const mergeByKey = (k: string) => privateSettingsBase(k) || k === "productivity" || k === "productivitySet" || k === "lookFx";
export const settingsMergeBase = (k: string) => k === "productivity" || k === "productivitySet" || k === "lookFx" || k === "timelineWidgets" || LIST_KEYS.has(k) || k === "island" || k === "cdAns" || resetStamp(k);
/** Undo can restore a previous stamp if the server still holds the reset being undone. Concurrent resets keep the later stamp. */
function mergeResetStamp(base: unknown, local: unknown, remote: unknown): unknown {
  if (same(local ?? null, base ?? null)) return remote;
  if (same(remote ?? null, base ?? null)) return local;
  return typeof local === "string" && (typeof remote !== "string" || local > remote) ? local : remote;
}

// Master 1.68 (Jan, 18 Nov 2026: "on every single update it resets my things ... it deletes all of it and moves it all on the
// main page", and "sometimes it's resetting my settings"). The cause: every device writes the WHOLE settings record from
// its own copy, and this merger used to keep that whole copy. A device that had been closed for a while (the phone, a
// second Mac, a website tab) wakes up after an update, writes one small thing at once (What's new seen, the setup menu,
// the tips), and its old copy of everything else went up with it: the pages made since on the Mac (tmPages), so every
// panel on them fell back to the main page, and any setting changed elsewhere went back to its old value. Now the
// device says which settings it really changed (`changed`, from settingsWrite below): only those come from its copy,
// everything else stays as the server has it. Without `changed` (a change kept from before a restart whose list was
// lost) it does what it always did.
// Master 1.71 (core/keepunknown.ts mergeLists): a list this device changed (its pages, their order, the section order, the
// groups) is merged item by item with the server's, from `base` (the list as it was here before the change): pages made
// on another device meanwhile stay, even when this device's copy was old when the person changed a list here.
/** `baseKnown` (Master 1.91 round 2): `base` is the record's own copy both were changed from (not only the browser's legacy base). */
export function mergeSettings(local: Settings, remote: Settings, changed?: ReadonlySet<string>, base?: Readonly<Record<string, unknown>>, baseKnown = false): Settings {
  let out: Settings = { ...local };
  if (changed) {
    const o = { ...remote } as Record<string, unknown>, l = local as unknown as Record<string, unknown>;
    for (const k of changed) {
      if (base && k === "timelineWidgets") { o[k] = mergeWidgets(base[k], l[k], o[k]); continue; }   // Master 1.90: per widget, part by part (core/timelinewidgets.ts, finding 3)
      if (base && mergeByKey(k)) { o[k] = mergeStale(base[k] ?? {}, l[k] ?? {}, o[k] ?? {}); continue; }
      if (base && k === "cdAns") { o[k] = mergeCountdownAnswers(base[k], local.cdAns, remote.cdAns); continue; }
      if (k === "bedLog") { o[k] = mergeBedLog(l[k], o[k]); continue; }
      if (k === "timelineWidgetSeen") { o[k] = mergeSeen(l[k], o[k]); continue; }   // Master 1.90: per widget, the later shown occurrence (core/timelinewidgets.ts)   // Master 1.87 the bedtime check-in's nights: a union (core/bedcheck.ts)
      if (k === "widgetConn") continue;   // Master 1.91: always merged below
      if (base && resetStamp(k)) {
        const stamp = mergeResetStamp(base[k], l[k], o[k]);
        if (stamp === undefined) delete o[k]; else o[k] = stamp;
        continue;
      }
      if (!(k in l) || l[k] === undefined) { delete o[k]; continue; }
      o[k] = base && k in base
        ? k === "island" ? mergeIslandPrefs(base[k], l[k], o[k]) : LIST_KEYS.has(k) ? mergeLists(k, base[k], l[k], o[k]) : l[k]
        : l[k];
    }
    out = o as unknown as Settings;
  }
  // Master 1.91 round 1 and 2 review (9): the Claude widget connector is always merged permission by permission, whatever is
  // known about what this device changed (core/widgetconn.ts mergeWidgetConf): revoked keys and the revocation floor of
  // both copies are always joined first, so no path (no list of changed settings, no base, an older copy) brings one back.
  // This device did not change it: its own copy is the base (the server's choices stand). It did, or nobody knows: the copy
  // it was changed from when that is the record's own; with no trustworthy base, the narrower of the two.
  const wl = (local as unknown as Record<string, unknown>).widgetConn, wr = (remote as unknown as Record<string, unknown>).widgetConn;
  if (wl !== undefined || wr !== undefined) {
    const b = changed && !changed.has("widgetConn") ? wl ?? {}
      : base && "widgetConn" in base ? base.widgetConn
      : baseKnown ? {}
      : undefined;
    (out as unknown as Record<string, unknown>).widgetConn = mergeWidgetConf(b, wl, wr);
  }
  const lead = mergeLeadState(local.leadCards, remote.leadCards);
  if (lead) out.leadCards = lead;
  const chat = mergeChatDone(local.chatDone, remote.chatDone);
  if (chat) out.chatDone = chat;
  const msgs = mergeAiMsgs(local.aiMsgs, remote.aiMsgs);   // V1.58: messages from AIs, a Dismiss on either device holds
  if (msgs) out.aiMsgs = msgs;
  const rules = mergeMailRules(local.mailRules, remote.mailRules);   // Always notify me and Muted, entry by entry
  if (rules) out.mailRules = rules;
  const kinds = mergeMailKind(local.mailKind, remote.mailKind);   // Master 1.89 human or automated: "This is a person" per sender, the Mac's results per email
  if (kinds) out.mailKind = kinds;
  const reply = mergeMailReply(local.mailReply, remote.mailReply);   // signatures and saved responses: the newer change
  if (reply) out.mailReply = reply;
  const picks = mergePicks(local.tmBgDev, remote.tmBgDev);   // a background for each device (Master 1.65): per device, the later pick wins
  if (picks) out.tmBgDev = picks;
  const designs = mergeDesigns(local.designs, remote.designs);   // New or Old for each kind of device: per kind, the newer word wins (core/designs.ts)
  if (designs) out.designs = designs;
  return out;
}

/** One settings save (core/actions.ts saveSettings): the record to write and the settings it really changes (a value the
 *  same as before is no change, so the other device's newer value of it wins). base: this device's copy, or null when
 *  the account has no settings record here yet: then only the change is written, never the defaults, so the record that
 *  is about to arrive keeps every choice in it (core/select.ts folds two records by time, the newer one's keys win).
 *  fresh: the first download is done and there really is no record (a new account): the defaults go in as before. */
export function settingsWrite(base: Settings | null | undefined, patch: Partial<Settings>, defaults: Settings, fresh = false): { data: Settings; changed: string[] } {
  const b = (base ?? {}) as Record<string, unknown>, p = patch as Record<string, unknown>;
  // A key set to undefined takes that setting away (as it always did): a change too, when there was one.
  const changed = Object.keys(p).filter((k) => JSON.stringify(p[k]) !== JSON.stringify(b[k]));
  return { data: (base ? { ...defaults, ...base, ...patch } : { ...(fresh ? defaults : {}), ...patch }) as Settings, changed };
}

/** What one page run remembers of the cards the developer dismissed on it (src/mailcards.ts), so a Dismiss lost on the way
 *  (a race with the other device, a save that never left) is written again instead of the card coming back.
 *  A client email or a chat counts only for the email or the finish it was on; a lead card is one email. */
export type Dismissed = Map<string, { at: string; t: number }>;
export const DISMISS_HOLD_MS = 24 * 3600_000;

export function heldDismissed(d: Dismissed, id: string, at: string, now: number): boolean {
  const x = d.get(id);
  if (!x || now - x.t > DISMISS_HOLD_MS) return false;
  return id.startsWith("n:") || (!!x.at && x.at === at);
}
