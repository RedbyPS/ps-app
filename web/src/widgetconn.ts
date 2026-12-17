// The Claude widget connector, the part that runs (rules and the ONE tool schema: core/widgetconn.ts; its ties to the vault and
// every settings write: core/widgetenv.ts; the Mac's half: ps-mac WidgetConn.swift; Settings: views/WidgetConn.tsx).
// PS 1.91 local build only: nothing deployed, nothing registered.
//
// Main page only (the one that holds the vault keys). PS on the Mac sends each call as
// {type:"widget:req", id, via, auth, body} (auth: the SHA-256 of the connector key, never the key) and this answers
// {type:"widget:res", id, status, body}. Calls run one at a time, in order, so a repeat always sees the first one's result.
// It also tells the Mac when each way in may be open ({type:"widget:state"}): only while the vault is open, the connector
// is on, and that way in is on. Signed out, locked or another account: both close at once (fail closed at the door too).
import { psPost, psUnlockSidNow } from "./ps";
import { unlockToken, vaultStore } from "./core/vault";
import { taskApiStore } from "./taskapi";
import { handleWidget, type Via, type WidgetConf } from "./core/widgetconn";
import { acceptMinted, mintRequest, openAccount, revokeKeyNow, setWidgetConfNow, widgetDoorState, widgetEnv } from "./core/widgetenv";

const env = widgetEnv(taskApiStore);
const ID = /^[a-z0-9]{8,40}$/, HEX64 = /^[0-9a-f]{64}$/;
let lane: Promise<unknown> = Promise.resolve();
/** From PS on the Mac (main page). True when the message was one of ours. */
export function widgetMessage(m: { type?: string; [k: string]: unknown }): boolean {
  if (m.type === "widget:minted") { void acceptMinted(m, unlockToken); return true; }   // round 1 review (10): checked there
  if (m.type !== "widget:req") return false;
  const id = typeof m.id === "string" && ID.test(m.id) ? m.id : null;
  if (!id) return true;
  const via: Via | null = m.via === "relay" || m.via === "local" ? m.via : null;
  const auth = typeof m.auth === "string" && HEX64.test(m.auth) ? m.auth : null;
  const body = typeof m.body === "string" ? m.body : "";
  const run = async () => {
    const res = via ? await handleWidget({ via, auth, body }, env) : { status: 400, body: null };
    psPost({ type: "widget:res", id, status: res.status, body: res.body });
  };
  const p = lane.then(run, run);
  lane = p.catch(() => psPost({ type: "widget:res", id, status: 503, body: { error: "unavailable" } }));
  return true;
}

// ---------- the doors (main page) ----------
let lastState = "";
/** Tells the Mac which ways in may be open now. Called on every vault change; only a change is sent. */
export function widgetDoors() {
  const state = widgetDoorState();   // round 1 and 2 review (8): offline, a failed sync or sign in, or not confirmed yet: both closed
  const key = JSON.stringify(state);
  if (key === lastState) return;
  lastState = key;
  psPost(state);
}
let started = false;
export function startWidgetConn() {
  if (started) return;
  started = true;
  vaultStore.subscribe(widgetDoors);
  widgetDoors();
}

// ---------- Settings (views/WidgetConn.tsx) ----------
export const setWidgetConf = (patch: Partial<Omit<WidgetConf, "creds" | "room" | "revoked" | "floor">>) => setWidgetConfNow(patch);
/** A new connector key for this way in: PS on the Mac makes it, puts it on the clipboard once and sends back only its SHA-256.
 *  Round 1 review (10): the request names a one use nonce and the unlock it was made in (the main page's own, or the one the
 *  Tab list's mirror names), and the Mac's answer carries both back; widgetMessage registers it only for that same unlock. */
export function newWidgetKey(via: Via) {
  const req = openAccount() ? mintRequest(via, vaultStore.get().userId === "ps-overlay" ? psUnlockSidNow() : unlockToken()) : null;
  if (req) psPost(req);
}
/** Revokes one key at once: the next call with it is refused. */
export const revokeWidgetKey = (id: string) => revokeKeyNow(id);
