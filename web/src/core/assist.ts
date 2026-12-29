// Claude or Codex on this Mac, the pure part (no React, no DOM, no clock): the AIs a person can choose from and the words of the
// "Connect Claude or Codex" row in Settings. The Mac does the asking (mac/Sources/AssistProviders.swift) for the features that use an
// AI: a time for the next call (views/MeetingFollowups.tsx) and the check for automated emails (mac/Sources/MailKindCore.swift).
//
// The Settings assistant (the chat bot, Master 1.65) lived here too. It was removed on 23 Dec 2026 (the developer: "Remove the AI chat bot in the
// settings menu, it just doesn't work"). Its saved switch, settings.assistant, stays where it is (core/model.ts).
// Tests: tests/assist-gone.test.ts and tests/assistlink.test.ts.
const DASHES = /[\u2013\u2014]/g;
/** Any text from outside that will be shown: no dashes, one line, short, no markup. */
export function cleanSay(v: unknown, max = 240): string {
  if (typeof v !== "string") return "";
  return v.replace(DASHES, ", ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

export type AiPick = "apple" | "claude" | "chatgpt";
export const PICKS: AiPick[] = ["apple", "claude", "chatgpt"];
export const PICK_NAME: Record<AiPick, string> = { apple: "Apple (on this Mac)", claude: "Claude", chatgpt: "Codex" };

/** How long the page waits for the Mac at most. The Mac's own timeouts end before this. */
export const PAGE_WAIT_MS = 75_000;

/** May the Tab list offer to connect Claude or Codex? Someone who had switched the old assistant off never saw the offer, and still does not. */
export const offerAllowed = (saved: unknown): boolean => !(saved && typeof saved === "object" && (saved as { on?: unknown }).on === false);

export const AI_WORDS = {
  ready: "Ready",
  notReady: "Not ready",
  test: "Test",
  remove: "Remove key",
  usesKey: "Uses your saved key.",
  usesClaudeCli: "Uses your own Claude Code on this Mac.",
  usesCodexCli: "Uses your own Codex on this Mac.",
  sendsTo: {
    claude: "Requests go to Anthropic. Only what the feature needs is sent, such as the free times for a call or an email being sorted.",
    chatgpt: "Requests go to OpenAI. Only what the feature needs is sent, such as the free times for a call or an email being sorted.",
  },
  usedFor: "Master asks your AI to pick a time for your next call and to spot automated emails. Custom models and effort levels depend on your provider.",
} as const;
