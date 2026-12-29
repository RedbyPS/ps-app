// Master 1.89 link: the Mac's card (contract-189 C2). A healthy link is silent. A broken one is one calm line in the Tab
// list at once (views/LinkLine.tsx); only when it has stayed broken for 10 minutes while this Mac is online does this
// raise one card under the island, with Sign in again (or Lock, when the server refused the login) and Dismiss.
// One card per break: dismissed, it stays away until the link has worked again and breaks anew. It leaves by itself
// the moment the link works. Main page only (it holds the vault); the card is the shell's own (ps-mac Toast.showCard).
import { linkCard } from "./core/linkhealth";
import { linkAct, linkStore } from "./core/linkwatch";

type Post = (m: object) => void;
let post: Post = () => {};
let shown: { id: string; json: string } | null = null;
const done = new Set<string>();   // breaks already answered

function hide() { if (shown) { post({ type: "cardHide", id: shown.id }); shown = null; } }
function sync() {
  const card = linkCard(linkStore.get().view, Date.now());
  if (!card || done.has(card.id)) { hide(); return; }
  const json = JSON.stringify(card);
  if (shown?.json === json) return;
  if (shown && shown.id !== card.id) post({ type: "cardHide", id: shown.id });
  shown = { id: card.id, json };
  post({ type: "cardShow", card });
}
/** The card's buttons (cardAction "lk:..."). */
export function linkCardMessage(m: { type?: string; id?: string; action?: string }): boolean {
  if (m.type !== "cardAction" || typeof m.id !== "string" || !m.id.startsWith("lk:")) return false;
  done.add(m.id);
  if (m.action === "signin" || m.action === "lock") void linkAct(m.action);
  hide();
  return true;
}
let started = false;
export function startLinkCard(p: Post) {
  if (started) return;
  started = true;
  post = p;
  linkStore.subscribe(sync);
  window.setInterval(sync, 30_000);   // the 10 minutes pass without anything else changing
  sync();
}
