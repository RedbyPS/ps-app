// Claude or Codex on this Mac: the page's side of the talk with the Mac (mac/Sources/AssistProviders.swift is the other end). The words
// are in core/assist.ts, the Connect message in core/assistlink.ts. The Settings row (views/AssistSettings.tsx), the Tab list's offer and
// the next call's time (views/MeetingFollowups.tsx) all read this one small store. The chat bot that used the same bridge is gone.
//
//   page to Mac:  assist:status {}   assist:order {pick, backup}   assist:model {pick, model, effort}   assist:test {pick}
//                 assist:link {pick?, vol}   assist:key:remove {pick}   assist:offer {}   assist:setupDecision {later}
//                 assist:meeting {id, slots}   assist:cancel {id}
//   Mac to page:  assist:status {providers, pick, tested?}   assist:offer {show, retryAt?}   assist:meetingResult {id, slot?}
// Anything else (an older Mac build's bot messages) is ignored.
import { useSyncExternalStore } from "react";
import { MASTER_MAC, masterPost } from "./master";
import { vaultStore } from "./core/vault";
import { settingsData } from "./core/select";
import { PAGE_WAIT_MS, PICKS, cleanSay, type AiPick } from "./core/assist";
import { leaveClass, leaveMs, linkMessage } from "./core/assistlink";

export interface ProviderStatus { ready: boolean; how?: string; why?: string }
export type ExternalAi = Exclude<AiPick, "apple">;
export interface ProviderModel { model: string; effort: string }
export interface AssistStatus { providers: Partial<Record<AiPick, ProviderStatus>>; pick: AiPick; backup?: boolean; models?: Partial<Record<ExternalAi, ProviderModel>>; tested?: { pick: AiPick; ok: boolean; line: string } }
export interface AState { status: AssistStatus | null; offer: { show: boolean; retryAt: number | null } | null }
let st: AState = { status: null, offer: null };
const subs = new Set<() => void>();
const set = (p: Partial<AState>) => { st = { ...st, ...p }; subs.forEach((f) => f()); };
export function useAssist(): AState { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => st); }

const reduceNow = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- a time for the next call ----------
const meetingAnswers = new Map<string, (slot: number | null) => void>();

export function askMeetingTime(slots: string[], answer: (slot: number | null) => void) {
  const id = crypto.randomUUID();
  const finish = (slot: number | null) => {
    if (!meetingAnswers.delete(id)) return;
    window.clearTimeout(timer);
    answer(slot !== null && Number.isInteger(slot) && slot >= 0 && slot < slots.length ? slot : null);
  };
  const timer = window.setTimeout(() => {
    masterPost({ type: "assist:cancel", id });
    finish(null);
  }, PAGE_WAIT_MS);
  meetingAnswers.set(id, finish);
  masterPost({ type: "assist:meeting", id, slots });
  return () => {
    if (!meetingAnswers.delete(id)) return;
    window.clearTimeout(timer);
    masterPost({ type: "assist:cancel", id });
  };
}

/** Everything the Mac sends. */
export function fromMac(raw: unknown) {
  if (!raw || typeof raw !== "object") return;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case "assist:meetingResult":
      if (typeof m.id === "string") meetingAnswers.get(m.id)?.(typeof m.slot === "number" ? m.slot : null);
      break;
    case "assist:offer": {
      const at = m.retryAt;
      set({ offer: { show: m.show === true, retryAt: typeof at === "number" && Number.isFinite(at) && at > 0 ? at : null } });
      break;
    }
    case "assist:status": {
      const prov: AssistStatus["providers"] = {};
      const p = (m.providers && typeof m.providers === "object" ? m.providers : {}) as Record<string, unknown>;
      for (const k of PICKS) {
        const v = (p[k] && typeof p[k] === "object" ? p[k] : null) as Record<string, unknown> | null;
        if (v) prov[k] = { ready: v.ready === true, ...(typeof v.how === "string" ? { how: cleanSay(v.how, 10) } : {}), ...(typeof v.why === "string" ? { why: cleanSay(v.why, 160) } : {}) };
      }
      const t = (m.tested && typeof m.tested === "object" ? m.tested : null) as Record<string, unknown> | null;
      const tested = t && PICKS.includes(t.pick as AiPick) && typeof t.line === "string" ? { pick: t.pick as AiPick, ok: t.ok === true, line: cleanSay(t.line, 160) } : undefined;
      const pick = PICKS.includes(m.pick as AiPick) ? (m.pick as AiPick) : "apple";
      const models: NonNullable<AssistStatus["models"]> = {};
      const profile = m.models as Partial<Record<ExternalAi, Partial<ProviderModel>>> | undefined;
      for (const k of ["claude", "chatgpt"] as const) {
        const v = profile?.[k];
        if (v) models[k] = { model: cleanSay(v.model, 96), effort: cleanSay(v.effort, 8) };
      }
      set({ status: { providers: Object.keys(prov).length ? prov : st.status?.providers ?? {}, pick,
        backup: m.backup === true, models, ...(tested ? { tested } : {}) } });
      break;
    }
  }
}

// ---------- the AI choice, keys (Mac only) ----------
export const askStatus = () => { if (MASTER_MAC) masterPost({ type: "assist:status" }); };
export const setProviderOrder = (pick: AiPick, backup: boolean) => masterPost({ type: "assist:order", pick, backup });
export const setProviderModel = (pick: ExternalAi, profile: ProviderModel) => masterPost({ type: "assist:model", pick, ...profile });
export const testProvider = (pick: AiPick) => masterPost({ type: "assist:test", pick });
/** Connect Claude or Codex at the Mac's island (Master 1.87, core/assistlink.ts). `away`: from the Tab list's task, the list goes first. */
export const linkProvider = (pick?: ExternalAi, away = false) => {
  const st = settingsData(vaultStore.get());
  const m = linkMessage({ pick, vol: st.tmMuted ? 0 : (st.tmSound ?? 40) / 100, away, reduce: reduceNow() });
  masterPost(m);
};
/** The Mac calls this on the list's page once it has said yes to Connect: the list lifts away while its window fades, then
 *  the island opens. The class goes again by itself (and the Mac clears it whenever the list shows). */
export function installLeave(): () => void {
  const g = window as Window & { __psAssistLeave?: (reduce: boolean) => number };
  let timer = 0;
  const leave = (reduce: boolean) => {
    const html = document.documentElement, cls = leaveClass(!!reduce);
    html.classList.remove("as-leaving", "as-leaving-soft");
    html.classList.add(cls);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => html.classList.remove(cls), leaveMs(!!reduce) + 400);
    return leaveMs(!!reduce);
  };
  g.__psAssistLeave = leave;
  return () => { if (g.__psAssistLeave === leave) delete g.__psAssistLeave; };
}
export const askProviderOffer = () => masterPost({ type: "assist:offer" });
export const decideProviderOffer = (later: boolean) => {
  set({ offer: { show: false, retryAt: null } });
  masterPost({ type: "assist:setupDecision", later });
};
export const removeKey = (pick: "claude" | "chatgpt") => masterPost({ type: "assist:key:remove", pick });

let bridgeUsers = 0;
/** The list prompt, Settings and calendar review share one native callback. */
export function installBridge(): () => void {
  const g = window as Window & { __psAssist?: (m: unknown) => void };
  bridgeUsers += 1;
  g.__psAssist = fromMac;
  return () => {
    bridgeUsers -= 1;
    if (bridgeUsers === 0 && g.__psAssist === fromMac) delete g.__psAssist;
  };
}
