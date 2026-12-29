// G Squad chat (V1.40) for screens. In Master's Tab list: the plain view the main page sent (no keys here) and the one
// way back (a `sqChatOp` through Master's looks patch). On the website: the engine runs in this very page, so the screen
// reads it and calls it directly.
import { useSyncExternalStore } from "react";
import { cleanChatView, EMPTY_CHAT, type ChatOp, type ChatView } from "./chatview";
import { chatStore, runChatOp } from "./chatengine";

const MASTER_MAC = import.meta.env.MODE === "ps";
let mirror: ChatView = EMPTY_CHAT;
let devMirror = false;   // the dev pictures fill the mirror on the website too (src/dev/gsquad-fake.ts), like squad/mirror.ts
let mirrorJson = "";
const subs = new Set<() => void>();
const sub = (l: () => void) => { subs.add(l); return () => { subs.delete(l); }; };

/** From the state Master hands the Tab list (null while locked). */
export function setChatMirror(v: unknown) {
  const next = v ? cleanChatView(v) : EMPTY_CHAT;
  if (v && !MASTER_MAC) devMirror = true;
  const json = JSON.stringify(next);
  if (json === mirrorJson) return;
  mirror = next; mirrorJson = json;
  subs.forEach((l) => l());
}
export function useChat(): ChatView {
  return useSyncExternalStore(MASTER_MAC || devMirror ? sub : chatStore.subscribe, MASTER_MAC || devMirror ? () => mirror : chatStore.get);
}
export function chatNow(): ChatView { return MASTER_MAC || devMirror ? mirror : chatStore.get(); }

type W = Window & { webkit?: { messageHandlers?: { ps?: { postMessage(m: string): void } } } };
/** A button in the chat: in Master to the main page (which checks it again, squad/chatview.ts cleanChatOp, and runs it);
 *  on the website straight to the engine. */
export function chatOp(o: ChatOp) {
  if (!MASTER_MAC) { void runChatOp(o); return; }
  try { (window as W).webkit?.messageHandlers?.ps?.postMessage(JSON.stringify({ type: "looks", patch: { sqChatOp: o } })); } catch { /* not inside Master */ }
}
