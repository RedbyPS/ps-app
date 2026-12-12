// Connect Claude or Codex from the Tab list (PS 1.87), the pure part: the task's words, the one message Connect sends, and the
// timing of the list's way out. The developer, 9 Dec 2026: clicking Connect plays one smooth move: the Tab list animates out by itself,
// then the Mac's Dynamic Island grows into a small card that takes the key step by step (mac/Sources/AssistLink.swift).
//
// The task shows only on the Mac (views/TaskMap.tsx mounts AssistLinkOffer behind `PS &&`; the phone, the iOS web app and
// the website are other builds), and the key is never typed into this page: it goes only into the Mac's own secure field.
// Tests: tests/assistlink.test.ts.
import type { AiPick } from "./assist.ts";

export const LINK_WORDS = {
  /** The task's title in the Tab list (the Mac's card uses the same, AssistLinkCore.swift AssistLinkWords.title). */
  title: "Enter Claude or Codex API key",
  connect: "Connect",
  later: "Ask me later",
  never: "No thanks",
} as const;

/** How long the list's own lift takes before the island opens. The Mac waits the same (AssistLinkRules.listOut). */
export const LEAVE_MS = 240;
/** Under Reduce Motion (or Low Power Mode on the Mac) the list only fades, faster. */
export const LEAVE_SOFT_MS = 120;
export const leaveMs = (reduce: boolean): number => (reduce ? LEAVE_SOFT_MS : LEAVE_MS);
export const leaveClass = (reduce: boolean): string => (reduce ? "as-leaving-soft" : "as-leaving");

export interface LinkMessage { type: "assist:link"; on: true; vol: number; pick?: "claude" | "chatgpt"; away?: true; reduce?: true }

/** The only message Connect or a Link button sends: who (optional), the sound volume, and whether the list should go first.
 *  Never a key, never anything typed. */
export function linkMessage(o: { pick?: AiPick | string; vol: number; away?: boolean; reduce?: boolean; on: boolean }): LinkMessage | null {
  // PS 1.88 (review finding 7): the assistant's Off switch governs every way in. Off: no message at all; the Mac opens the card
  // only for a message that says the switch is on.
  if (o.on !== true) return null;
  const vol = typeof o.vol === "number" && Number.isFinite(o.vol) ? Math.max(0, Math.min(1, o.vol)) : 0;
  const m: LinkMessage = { type: "assist:link", on: true, vol };
  if (o.pick === "claude" || o.pick === "chatgpt") m.pick = o.pick;
  if (o.away) m.away = true;
  if (o.reduce) m.reduce = true;
  return m;
}
/** PS 1.88: the switch went Off while the card may be up: the Mac puts it back into the island. */
export const LINK_CLOSE = { type: "assist:linkClose" } as const;
