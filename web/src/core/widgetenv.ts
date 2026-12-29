// The Claude widget connector's ties to the open vault (Master 1.91): what core/widgetconn.ts needs from the real app, and every
// write of its settings. No page messages here (src/widgetconn.ts has those), so tests/widgetlanes.test.ts runs this against
// the real action queues with only the vault's storage swapped.
// - Writes of tasks go through the same queues as the Tab list (core/actions.ts addTodo and setTodoDone), bound to the account
//   the key was checked in, with the connector's guard run inside the queue right before the encrypted write.
// - Writes of the connector's settings and its ledger are read, change and write against the settings as they are when the
//   save runs (saveSettings' own queue), so an older copy can never bring back a revoked key or a dropped choice.
import { vaultStore } from "./vault";
import { settingsData } from "./select";
import { addTodo, saveSettings, setTodoDone } from "./actions";
import type { ApiStore } from "./taskapi";
import { WIDGET_CREDS_MAX, cleanLedger, cleanWidgetConf, type LedgerRow, type Via, type WidgetConf, type WidgetEnv } from "./widgetconn";

export const openAccount = (): string | null => { const s = vaultStore.get(); return s.status === "unlocked" && s.role === "owner" && s.userId ? s.userId : null; };
/** Round 1 review (8): the account the connector may answer for. Only while this device is online, and only once the open
 *  account was confirmed by the server since the connector last closed (a sync that ended well after the vault opened or
 *  came back online; an account kept only on this device has no server to ask). Offline, back online with no such sync
 *  yet, locked, signed out or another account: null, and every call fails closed with the same "unavailable" as locked
 *  (views/WidgetConn.tsx: "Locked, signed out or offline: nothing answers."). Watched on every vault change, so going
 *  offline closes it even when no call comes meanwhile.
 *  Round 2 review (8): the vault's own link state decides, not the system's network flag alone. Snapshot.confirmed is the
 *  last download that confirmed this account with the server (core/vault.ts pullNow); any failed download, failed sign in
 *  again, upload without a login or network, or failed role check clears it. Cleared: closed at once (both ways in, through
 *  widgetDoorState), and only a later confirming download opens it again, even while the system still says online. */
let link: { account: string; since: string | null; ok: boolean } | null = null;
/** The confirmation that was current when the system went offline: coming back online never reopens on it. */
let offAt: { account: string; stamp: string | null } | null = null;
let watching = false;
export function connectorAccount(): string | null {
  if (!watching) { watching = true; vaultStore.subscribe(() => { connectorAccount(); }); }
  const s = vaultStore.get(), account = openAccount();
  const online = s.online === true && (typeof navigator === "undefined" || navigator.onLine !== false);
  if (!account) { link = null; offAt = null; return null; }
  if (!online) { if (offAt?.account !== account) offAt = { account, stamp: s.confirmed ?? null }; link = null; return null; }
  if (!link || link.account !== account) { link = { account, since: offAt?.account === account ? offAt.stamp : null, ok: false }; offAt = null; }
  if (s.local) link.ok = true;   // kept only on this device: no server to confirm it (online and unlocked are the gate)
  else if (!s.confirmed) { link.ok = false; link.since = null; }   // a failure since: closed until the next confirmation
  else if (!link.ok && s.confirmed !== link.since) link.ok = true;
  return link.ok ? account : null;
}
/** The state the Mac opens its two ways in by (src/widgetconn.ts widgetDoors): both closed unless connectorAccount says yes. */
export function widgetDoorState(): { type: "widget:state"; relay: boolean; local: boolean; room: string | null } {
  const c = connectorAccount() ? widgetConfNow() : null;
  return { type: "widget:state", relay: !!(c && c.on && c.relay && c.room), local: !!(c && c.on && c.local), room: c && c.on && c.relay ? c.room : null };
}
export const widgetConfNow = (): WidgetConf => cleanWidgetConf(settingsData(vaultStore.get()).widgetConn);
const sha256 = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const never = (what: string) => () => Promise.reject(new Error(`The widget never ${what}.`));

/** The connector's view of the open vault, over the task API's store (src/taskapi.ts taskApiStore). */
export function widgetEnv(base: ApiStore): WidgetEnv {
  return {
    store: base,
    account: connectorAccount,
    conf: widgetConfNow,
    ledger: () => cleanLedger(settingsData(vaultStore.get()).widgetLedger, Date.now()),
    saveLedger: (change: (rows: LedgerRow[]) => LedgerRow[], account: string) =>
      saveSettings((cur) => ({ widgetLedger: change(cleanLedger(cur?.widgetLedger, Date.now())) }), account),
    bound: (account: string, guard: () => string | null, id?: string): ApiStore => ({
      ...base,
      add: (t) => addTodo(t, { expectedAccount: account, guard, ...(id ? { id } : {}) }),
      setDone: (id, done) => setTodoDone(id, done, { account, guard }),
      update: never("edits"), remove: never("deletes"), saveSettings: never("changes settings"), saveRemind: never("changes reminders"),
      setFocus: never("sets focus"), startSentry: never("starts Sentry mode"),
    }),
    sha256,
  };
}

// ---------- the connector's settings: every write reads the settings as they are when it runs ----------
/** A change to the switches, lists and fields. The keys are never part of it (only addKey and revokeKey change those). */
export function setWidgetConfNow(patch: Partial<Omit<WidgetConf, "creds" | "room" | "revoked" | "floor">>, room = randomHex(16)): Promise<void> {
  const account = openAccount();
  if (!account) return Promise.resolve();
  return saveSettings((cur) => {
    const was = cleanWidgetConf(cur?.widgetConn);
    const next = cleanWidgetConf({ ...was, ...patch, creds: was.creds, room: was.room, revoked: was.revoked, floor: was.floor });
    if (next.relay && !next.room) next.room = room;   // a new relay gets its room once
    return { widgetConn: next };
  }, account);
}
/** A new key's SHA-256 (Master on the Mac made the key and copied it), kept for this account and this way in. `still`
 *  (round 1 review 10): the unlock that asked for the key is still the open one, checked again when the save runs. */
export function addKeyNow(via: Via, hash: string, tail: string, id = randomHex(4), still: () => boolean = () => true): Promise<void> {
  const account = openAccount();
  if (!account || !/^[0-9a-f]{64}$/.test(hash) || !still()) return Promise.resolve();
  return saveSettings((cur) => {
    if (!still()) return null;
    const was = cleanWidgetConf(cur?.widgetConn);
    if (was.revoked.some((x) => x.hash === hash) || was.creds.some((c) => c.hash === hash)) return null;   // a key is added once, and never again once revoked
    return { widgetConn: { ...was, creds: [...was.creds, { id, via, hash, account, made: Date.now(), tail: tail.slice(-4) }].slice(-WIDGET_CREDS_MAX) } };
  }, account);
}
// ---------- round 1 review (10): a new key is registered only for the unlock that asked for it ----------
const NONCE = /^[0-9a-f]{32}$/, SID = /^[0-9a-f-]{36}$/;
/** The request to the Mac (src/widgetconn.ts newWidgetKey): a one use nonce and `sid`, the unlock it was made in (core/vault.ts
 *  unlockToken: a lock, a sign out or another account replaces it). Null with no unlock. */
export function mintRequest(via: Via, sid: string | null): { type: "widget:mint"; via: Via; nonce: string; sid: string } | null {
  return sid && SID.test(sid) ? { type: "widget:mint", via, nonce: randomHex(16), sid } : null;
}
/** Round 2 review (MEDIUM): every nonce taken in this unlock, never forgotten while it lasts (a nonce registers one key once). */
let used: { sid: string; nonces: Set<string> } | null = null;
/** The Mac's answer ({type:"widget:minted", via, hash, tail, nonce, sid}): registered only when its unlock is the one open
 *  now (`session`, the main page's unlockToken), each nonce once, and that unlock is checked again when the save runs. A
 *  key made for an unlock that has locked or changed account since is never added to the one open now. */
export function acceptMinted(m: Record<string, unknown>, session: () => string | null): Promise<void> {
  const via = m.via === "relay" || m.via === "local" ? m.via : null;
  const nonce = typeof m.nonce === "string" && NONCE.test(m.nonce) ? m.nonce : null, sid = typeof m.sid === "string" && SID.test(m.sid) ? m.sid : null;
  const same = () => !!sid && session() === sid;
  if (!via || !nonce || !sid || !same() || typeof m.hash !== "string" || !/^[0-9a-f]{64}$/.test(m.hash) || typeof m.tail !== "string") return Promise.resolve();
  if (!used || used.sid !== sid) used = { sid, nonces: new Set() };
  if (used.nonces.has(nonce)) return Promise.resolve();
  used.nonces.add(nonce);
  return addKeyNow(via, m.hash, m.tail, undefined, same);
}
/** Revokes one key: gone from the settings as they are when the save runs, so the next call with it is refused. Round 1
 *  review (9): its SHA-256 stays in `revoked`, so no merge with an older copy ever brings it back. */
export function revokeKeyNow(id: string): Promise<void> {
  const account = openAccount();
  if (!account) return Promise.resolve();
  return saveSettings((cur) => {
    const was = cleanWidgetConf(cur?.widgetConn);
    const gone = was.creds.filter((c) => c.id === id).map((c) => ({ hash: c.hash, made: c.made }));
    return { widgetConn: { ...was, creds: was.creds.filter((c) => c.id !== id), revoked: [...was.revoked, ...gone] } };
  }, account);
}
export function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
