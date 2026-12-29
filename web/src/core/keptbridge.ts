// 1.93 Grace (design section 3): the Mac Tab list holds no keys and no kept versions. Its Kept versions screen asks the main
// page, which answers with plaintext projections only (never keys or sealed text), and only while the same unlock is open.
// The native app relays "kept:request" (Tab list to main page) and "kept:reply" (main page to Tab list), like crm:request.
import { keptAct, keptScreenRows, vaultStore, type KeptAction, type KeptHandle, type KeptRowView } from "./vault";
import { uid } from "./model";
import { cleanDraftOp, runDraft, type DraftOp } from "./drafts";

const TIMEOUT = 20_000;
const pending = new Map<string, (v: unknown, error?: string) => void>();
let send: ((m: object) => void) | null = null;
/** Tab list only: where requests go (master.ts startMasterOverlay). */
export function setKeptRelay(post: ((m: object) => void) | null) { send = post; }
export const keptRelayed = () => !!send;

type Page = { rows: KeptRowView[]; next: number | null; unlock: string };
function request(op: "list" | "act" | "draft", data: object = {}): Promise<unknown> {
  if (!send) return Promise.reject(new Error("Could not save. Try again."));
  const req = uid();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => { pending.delete(req); reject(new Error("Could not save. Try again.")); }, TIMEOUT);
    pending.set(req, (v, error) => { window.clearTimeout(timer); pending.delete(req); if (error) reject(new Error(error)); else resolve(v); });
    send?.({ type: "kept:request", req, op, ...data });
  });
}
/** Closeout 2, Tab list: a typed draft, written by the main page; the answer comes only after that write is on its disk (a
 *  post alone is never an acknowledgement). `sid`: the account it was typed in (the one the list mirrors); another account refuses it. */
export function relayDraft(op: DraftOp, sid: string | null): Promise<unknown> {
  if (!sid) return Promise.reject(new Error("Vault is locked."));
  return request("draft", { d: op, sid });
}
/** Tab list: a lock drops every question still waiting. */
export function cancelKeptRequests() { for (const f of [...pending.values()]) f(undefined, "Vault is locked."); }
/** Tab list: an answer from the main page. */
export function applyKeptReply(m: { type?: string; req?: unknown; value?: unknown; error?: unknown }): boolean {
  if (m.type !== "kept:reply") return false;
  if (typeof m.req === "string") pending.get(m.req)?.(m.value, typeof m.error === "string" ? m.error : undefined);
  return true;
}
/** Main page: a question from the Tab list, answered while unlocked. */
export function runKeptRequest(m: Record<string, unknown>, post: (m: object) => void, sidNow: () => string | null = () => null): boolean {
  if (m.type !== "kept:request") return false;
  const req = typeof m.req === "string" ? m.req : "";
  const answer = (value: unknown, error?: string) => post({ type: "kept:reply", req, value, ...(error ? { error } : {}) });
  const s = vaultStore.get();
  if (s.status !== "unlocked" || !req) { answer(undefined, "Vault is locked."); return true; }
  const run = async () => {
    // One page under the relay limit at a time (web review r1 finding 2); the unlock it belongs to travels with it.
    if (m.op === "draft") {
      // Closeout 2: only in the account the text was typed in, then answered after the write (core/drafts.ts).
      const sid = sidNow();
      if (!sid || m.sid !== sid) throw new Error("Vault changed.");
      const op = cleanDraftOp(m.d);
      if (!op) throw new Error("Could not save. Try again.");
      await runDraft(op);
      return "done";
    }
    if (m.op === "list") return keptScreenRows(typeof m.page === "number" && Number.isSafeInteger(m.page) && m.page >= 0 ? m.page : 0);
    if (m.op === "act" && typeof m.key === "string" && typeof m.action === "string" && m.expect && typeof m.expect === "object") {
      const e = m.expect as Record<string, unknown>;
      const h: KeptHandle = { v: String(e.v ?? ""), d: String(e.d ?? ""), base: typeof e.base === "string" ? e.base : null, u: String(e.u ?? "") };
      return keptAct(m.key, m.action as KeptAction, h, typeof m.copyId === "string" ? m.copyId : undefined);
    }
    throw new Error("Could not save. Try again.");
  };
  void run().then((v) => answer(v), (e) => answer(undefined, (e as Error)?.message || "Could not save. Try again."));
  return true;
}
/** The screen's two calls: direct on a page holding the vault, through the main page on the Tab list. */
export const keptApi = {
  /** Every page, in order; a page from another unlock than the first one ends the list (the vault changed meanwhile). */
  list: async (): Promise<KeptRowView[]> => {
    const all: KeptRowView[] = [];
    let page: number | null = 0, unlock: string | null = null;
    for (let n = 0; page !== null && n < 1000; n++) {
      const p: Page = send ? await request("list", { page }) as Page : await keptScreenRows(page);
      if (unlock !== null && p.unlock !== unlock) throw new Error("Vault changed.");
      unlock = p.unlock; all.push(...p.rows); page = p.next;
    }
    return all;
  },
  act: (key: string, action: KeptAction, expect: KeptHandle, copyId?: string) =>
    (send ? request("act", { key, action, expect, copyId }) : keptAct(key, action, expect, copyId)) as Promise<"done" | "stale" | "connect" | "denied">,
};
