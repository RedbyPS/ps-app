// Web review closeout 2: text typed into a box and handed over (Enter, or an editor that is closing) is acknowledged only
// once the vault that owns it confirms that exact item is on this device's disk. Each op below adds one item, by its own id,
// to the newest copy (so a retry never adds it twice) and is done only when that id is there after the write; a parent that
// is missing or not shown (a covered or locked vault) keeps the draft and nothing is called saved.
// The Mac Tab list holds no keys: it asks the main page over the kept relay ("draft", core/keptbridge.ts), naming the account
// the text was typed in; the main page answers only after the write. Posting a message is never an acknowledgement.
// core/savenow.ts handOff holds each draft until then, tries it again at every save round, and lets it go only on that
// acknowledgement or the person's explicit discard.
import { handOff } from "./savenow";
import { committedOnDisk, doc, heldAccount, isObscured, vaultStore } from "./vault";
import { privOf, saveSettings, setMailRule, subtaskOp, updatePrivate } from "./actions";
import { cleanRuleEntry, ruleList } from "./mailrules";
import { cleanSenders, dndApply, MAX_SENDERS, modesOf } from "./dnd";
import { okTaskId, runAddMsg, type AddMsg } from "./addtask";
import { settings } from "./select";
import { cleanRules, RULE_MAX, RULE_TEXT_MAX } from "./rules";
import { meetingTitleKey, type DimxItem, type MeetingNote, type Settings, type StandingNote, type Todo } from "./model";

export type DraftOp =
  | { k: "sub"; task: string; id: string; title: string }
  | { k: "task"; m: AddMsg }
  | { k: "rule"; id: string; text: string; at: string }
  | { k: "meet"; id: string; text: string; key: string; title: string; start: string }
  | { k: "standing"; id: string; text: string; title: string }
  | { k: "idea"; id: string; text: string; zone: DimxItem["zone"]; at: string }
  | { k: "reason"; text: string }
  | { k: "check"; project: string; id: string; text: string }
  | { k: "mailRule"; entry: string; list: "notify" | "mute" }
  | { k: "sender"; mode: string; v: string };

const FAILED = "Could not save. Try again.";   // the existing words
const okId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_:.-]{1,80}$/.test(v);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const iso = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : new Date().toISOString());

/** What the main page accepts from the Tab list: one op, field by field. */
export function cleanDraftOp(v: unknown): DraftOp | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  switch (o.k) {
    case "sub": { const title = str(o.title, 300); return okId(o.task) && okId(o.id) && title ? { k: "sub", task: o.task, id: o.id, title } : null; }
    case "task": {
      // The message is checked field by field when it runs (core/addtask.ts runAddMsg); here only its own id and a title.
      const m = o.m as Record<string, unknown> | null;
      return m && typeof m === "object" && okTaskId(m.id) && typeof m.title === "string" && m.title.trim() ? { k: "task", m: m as AddMsg } : null;
    }
    case "rule": { const text = str(o.text, RULE_TEXT_MAX); return okId(o.id) && text ? { k: "rule", id: o.id, text, at: iso(o.at) } : null; }
    case "meet": { const text = str(o.text, 300), key = str(o.key, 300); return okId(o.id) && text && key ? { k: "meet", id: o.id, text, key, title: str(o.title, 200), start: iso(o.start) } : null; }
    case "standing": { const text = str(o.text, 300), title = str(o.title, 200); return okId(o.id) && text && title ? { k: "standing", id: o.id, text, title } : null; }
    case "idea": { const text = str(o.text, 500); return okId(o.id) && text && (o.zone === "act" || o.zone === "soon" || o.zone === "x") ? { k: "idea", id: o.id, text, zone: o.zone, at: iso(o.at) } : null; }
    case "reason": { const text = str(o.text, 40); return text ? { k: "reason", text } : null; }
    case "check": { const text = str(o.text, 300); return okId(o.project) && okId(o.id) && text ? { k: "check", project: o.project, id: o.id, text } : null; }
    case "mailRule": { const e = cleanRuleEntry(str(o.entry, 300)); return !("error" in e) && (o.list === "notify" || o.list === "mute") ? { k: "mailRule", entry: e.v, list: o.list } : null; }
    case "sender": { const v = cleanSenders([o.v])[0]; return okId(o.mode) && v ? { k: "sender", mode: o.mode, v } : null; }
  }
  return null;
}

/** Main page: the op, on the newest copy, then checked by its id. Throws (the draft stays held) when it is not there. */
export async function runDraft(op: DraftOp): Promise<void> {
  const open = () => { const s = vaultStore.get(); if (s.status !== "unlocked" || isObscured()) throw new Error("Vault is locked."); };
  open();
  const st = () => settings(vaultStore.get())?.data as Settings | undefined;
  const there = (ok: boolean) => { if (!ok) throw new Error(FAILED); };
  // Web review closeout 3: the item, by its id and text, in the record's version that is committed to this device's disk (a
  // retry whose item is already in memory writes nothing, so memory alone is never the answer); not committed: refused.
  const onDisk = async (id: string | undefined) => there(!!id && await committedOnDisk(id));
  const settingsOnDisk = () => onDisk(settings(vaultStore.get())?.id);
  switch (op.k) {
    case "sub": {
      await subtaskOp(op.task, { op: "add", id: op.id, title: op.title });
      there(!!doc<Todo>(op.task)?.data.subtasks?.some((x) => x.id === op.id && x.title === op.title));
      await onDisk(op.task);
      return;
    }
    case "task": {
      if (!doc(op.m.id)) await runAddMsg(op.m);   // added once, by its own id (a retry finds it there)
      there(doc<Todo>(op.m.id)?.kind === "todo" && doc<Todo>(op.m.id)?.data.title === op.m.title.trim().slice(0, 500));
      await onDisk(op.m.id);
      return;
    }
    case "rule": {
      await saveSettings((cur) => { open(); const l = cur?.rules ?? []; return l.some((r) => r.id === op.id) || l.length >= RULE_MAX ? null : { rules: cleanRules([...l, { id: op.id, text: op.text, createdAt: op.at }]) }; });
      there(!!st()?.rules?.some((r) => r.id === op.id && r.text === op.text));
      await settingsOnDisk();
      return;
    }
    case "meet": {
      await saveSettings((cur) => {
        open();
        const notes: MeetingNote[] = cur?.meetingNotes ?? [], n = notes.find((x) => x.key === op.key);
        if (n?.items.some((i) => i.id === op.id)) return null;
        const next: MeetingNote = n ? { ...n, items: [...n.items, { id: op.id, text: op.text, done: false }] } : { key: op.key, title: op.title, start: op.start, items: [{ id: op.id, text: op.text, done: false }], doneStanding: [] };
        return { meetingNotes: [...notes.filter((x) => x.key !== op.key), next] };
      });
      there(!!st()?.meetingNotes?.find((x) => x.key === op.key)?.items.some((i) => i.id === op.id && i.text === op.text));
      await settingsOnDisk();
      return;
    }
    case "standing": {
      const t = meetingTitleKey(op.title);
      await saveSettings((cur) => {
        open();
        const all: StandingNote[] = cur?.standingNotes ?? [], n = all.find((x) => x.title === t);
        if (n?.items.some((i) => i.id === op.id)) return null;
        return { standingNotes: [...all.filter((x) => x.title !== t), { title: t, items: [...(n?.items ?? []), { id: op.id, text: op.text }] }] };
      });
      there(!!st()?.standingNotes?.find((x) => x.title === t)?.items.some((i) => i.id === op.id && i.text === op.text));
      await settingsOnDisk();
      return;
    }
    case "idea": {
      await saveSettings((cur) => { open(); const l = cur?.dimx ?? []; return l.some((x) => x.id === op.id) ? null : { dimx: [...l, { id: op.id, text: op.text, zone: op.zone, createdAt: op.at }] }; });
      there(!!st()?.dimx?.some((x) => x.id === op.id && x.text === op.text));
      await settingsOnDisk();
      return;
    }
    case "reason": {
      const has = (l: string[]) => l.some((x) => x.toLowerCase() === op.text.toLowerCase());
      await saveSettings((cur) => { open(); const l = cur?.awayReasons ?? []; return has(l) ? null : { awayReasons: [...l, op.text].slice(-30) }; });
      there(has(st()?.awayReasons ?? []));
      await settingsOnDisk();
      return;
    }
    case "check": {
      there(!!privOf(op.project));   // missing or not shown: the draft is kept (never a new record over a hidden one)
      await updatePrivate(op.project, (d) => { open(); const l = d.checklist ?? []; return l.some((x) => x.id === op.id) ? null : { checklist: [...l, { id: op.id, text: op.text, done: false, at: null }] }; });
      there(!!privOf(op.project)?.data.checklist?.some((x) => x.id === op.id && x.text === op.text));
      await onDisk(privOf(op.project)?.id);
      return;
    }
    case "mailRule": {
      const e = cleanRuleEntry(op.entry);
      if ("error" in e) throw new Error(e.error);
      if (!ruleList(st()?.mailRules, op.list).includes(e.v)) await setMailRule(e.v, op.list);   // sets that entry's list: the same twice is one rule
      there(ruleList(st()?.mailRules, op.list).includes(e.v));
      await settingsOnDisk();
      return;
    }
    case "sender": {
      const senders = (d: Settings["dnd"]) => modesOf(d).find((m) => m.id === op.mode)?.senders ?? [];
      await saveSettings((cur) => {
        open();
        if (!modesOf(cur?.dnd).some((m) => m.id === op.mode)) throw new Error(FAILED);   // the mode is gone: kept, not saved
        const l = senders(cur?.dnd);
        return l.includes(op.v) || l.length >= MAX_SENDERS ? null : { dnd: dndApply(cur?.dnd, { op: "senders", mode: op.mode, list: [...l, op.v] }) };
      });
      there(senders(st()?.dnd).includes(op.v));
      await settingsOnDisk();
      return;
    }
  }
}

// ---------- where a draft goes, and in which unlock it is tried again ----------
let relay: ((op: DraftOp, sid: string | null) => Promise<unknown>) | null = null, relaySid: () => string | null = () => null;
/** Tab list only (master.ts startMasterOverlay): drafts go to the main page through the kept relay, named by the account they were
 *  typed in (the account the list mirrors; a covered or locked vault mirrors none, and the draft waits). */
export function setDraftRelay(send: ((op: DraftOp, sid: string | null) => Promise<unknown>) | null, sid: () => string | null) { relay = send; relaySid = sid; }
/** The account a draft belongs to: this page's, or on the Tab list the main page's account it mirrors. */
export const draftScope = (): string | null => (relay ? relaySid() : heldAccount());
/** The op, acknowledged: on a page holding the vault the write itself; on the Tab list the main page's answer after it. */
export function submitDraft(op: DraftOp, sid: string | null = draftScope()): Promise<unknown> {
  return relay ? relay(op, sid) : runDraft(op);
}
/** An Enter's hand over: held until acknowledged, tried again at every save round (core/savenow.ts handOff). */
export function handDraft(op: DraftOp): Promise<unknown> {
  const sid = draftScope();
  return handOff(op, (x) => submitDraft(x, sid), draftScope);
}
