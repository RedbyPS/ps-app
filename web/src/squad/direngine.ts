// G Squad directory (V1.42) on the page that holds the vault (Master's main page on the Mac, the phone app's page).
// It adds to the plain squad view (squad/engine.ts patchSquadView): `dir` (See available squads and your request)
// and `asks` (requests waiting for you, the admin). Keys stay here, like the rest of the engine.
//
// V1.49 one squad, everyone in: nobody asks any more (squad/autoengine.ts joins by itself). This stays only for Master
// versions before V1.49 that still send Ask to join: the admin's Master lets each checked request in by itself, with no
// card and no button, and nobody lists or claims a squad from here any more.
//
// V1.57 invite only (the developer, 13 Nov 2026): Approve and Decline are back, for people whose Master joined The G Squad by itself
// (their Ask to join, hub wait_list). Approve (admit) lets them in, and members' Master then hand them the squad key;
// Decline (turn_away) removes the ask and keeps that Master from asking again by itself. Nothing is let in by itself.
//
// Egress: the directory is read only when you open See available squads. A request waiting for approval is
// checked every 3 minutes (every 20 s while the pop-up is open), a few dozen bytes. The admin's requests are read
// only when the pulse says the number changed, or when the pop-up opens.
import { docs, put, remove, vaultStore } from "../core/vault";
import { ownsVault } from "../core/account";
import { askAgainAt, checkCode, cleanAskRec, LISTED_NAME, NO_NAME_ASK, openAsk, waitAsRequest, type AskRec, type AskView } from "../core/squaddir";
import type { SquadRec } from "../core/squadrec";
import type { HubApi } from "./hub";
import { askToJoin, cancelAsk, checkAsk, listSquads, sayDir } from "./dirflows";
import type { DirView, SquadOp, SquadView } from "./view";
import { lpClear, lpInterval } from "../core/lowpower.ts";   // Master 1.65 Low power mode: these timers stop while asleep

type Post = (m: object) => void;
export interface DirCtx {
  rec: () => SquadRec | null;
  api: () => HubApi | null;
  view: () => SquadView;
  patch: (p: Partial<SquadView>) => void;
  adopt: (r: SquadRec, userId: string) => Promise<void>;
  pull: () => void;
  post: Post | null;
}
const MASTER_PAGE = import.meta.env?.MODE === "ps";
const WAIT_MS = 3 * 60_000, OPEN_MS = 20_000;

let ctx: DirCtx | null = null;
let list: { id: string; name: string; adminBox: string }[] | null = null;
let ask: AskRec | null = null, askId: string | null = null, askCode = "";
let asks = new Map<string, AskView>();
let asksKnown = -1;          // the number of requests the last list had (the pulse says when it changed)
let askRefresh = 0;
let open = false, busy: string | null = null, error: string | null = null;
let timer: number | undefined, checking = false, retiring = false;
const cards = new Map<string, string>();

function dirView(): DirView {
  return {
    list: list ? list.map((e) => ({ id: e.id, name: e.name })) : null,
    canCreate: false,
    ask: ask ? { squadId: ask.squadId, name: ask.name, me: ask.me, state: ask.state, code: askCode, at: ask.at, againAt: askAgainAt(ask) } : null,
    busy, error,
  };
}
function show() {
  if (!ctx) return;
  const v = ctx.view();
  // V1.57: the people asking to join, for the admin (in the window and as a card on the Mac). Never let in by itself.
  const mine = v.in && v.creator ? [...asks.values()].map((a) => ({ id: a.id, name: a.name, code: a.code, at: a.at, ok: a.ok })) : [];
  ctx.patch({ dir: v.in ? null : dirView(), asks: mine });
  showCards(v.in ? v.name || LISTED_NAME : LISTED_NAME, mine);
}

// ---------- your request (kind "squadask" in your own vault) ----------
function readAsk() {
  const top = docs<AskRec>("squadask").map((d) => ({ d, r: cleanAskRec(d.data) })).filter((x) => !!x.r).sort((a, b) => b.r!.at.localeCompare(a.r!.at))[0];
  const next = top?.r ?? null;
  const changed = JSON.stringify(next) !== JSON.stringify(ask);
  ask = next; askId = top?.d.id ?? null;
  if (changed) {
    askCode = "";
    if (ask) { const a = ask; void checkCode(a.squadId, a.sign.pub, a.box.pub, a.adminBox).then((c) => { if (ask === a) { askCode = c; show(); } }); }
    restart();
    show();
  }
}
async function saveAsk(next: AskRec | null, userId: string) {
  if (!ownsVault(vaultStore.get(), userId)) return;
  const id = askId;
  ask = next;
  if (next) await put<AskRec>("squadask", next, { id: id ?? undefined, ws: null, expectedAccount: userId });
  else { askId = null; if (id) await remove(id, userId).catch(() => {}); }
  if (!ownsVault(vaultStore.get(), userId)) return;
  readAsk();
  show();
}
async function check() {
  if (!ctx || !ask || ask.state !== "open" || ctx.rec() || checking || !navigator.onLine) return;
  const userId = vaultStore.get().userId;
  if (!userId || !ownsVault(vaultStore.get(), userId)) return;
  checking = true;
  const a = ask;
  try {
    const out = await checkAsk(a);
    if (ask !== a || !ownsVault(vaultStore.get(), userId)) return;
    if (out.state === "in") {
      await ctx.adopt(out.rec, userId);
      if (ask === a) await saveAsk(null, userId);
      return;
    }
    if (out.state === "declined") await saveAsk({ ...a, state: "declined", settledAt: out.at }, userId);
    else if (out.state === "cancelled" || out.state === "gone") await saveAsk(null, userId);
  } catch { /* try again next time */ } finally { checking = false; }
}
function restart() {
  if (timer !== undefined) lpClear(timer);
  timer = undefined;
  if (!ask || ask.state !== "open") return;
  timer = lpInterval("squad-join", () => void check(), open ? OPEN_MS : WAIT_MS);
  void check();
}

// ---------- the admin's requests ----------
async function refreshAsks() {
  if (!ctx) return;
  const rec = ctx.rec(), api = ctx.api();
  if (!rec || !api || !ctx.view().creator) { if (asks.size) { asks = new Map(); show(); } return; }
  const refresh = ++askRefresh;
  try {
    // Each sealed request is checked against the hub's keys. A malformed request can only be declined.
    const rows = (await api.waitList()).rows ?? [];
    const list = await Promise.all(rows.map((r) => openAsk(rec, waitAsRequest(r, rec.box.pub))));
    if (refresh !== askRefresh || ctx.rec()?.memberId !== rec.memberId) return;
    asks = new Map(list.map((a) => [a.id, a]));
    asksKnown = list.length;
    show();
  } catch { /* the pulse brings it back */ }
}
/** The pulse's w (V1.57): people asking to join (admin only). Read them only when the number changed. */
export function dirPulse(w: number | undefined) {
  if (typeof w !== "number") return;
  if (w !== asksKnown) void refreshAsks();
}
/** The squad view changed (pulled, joined, left): the directory part follows. */
export function dirSync() { if (ctx && !ctx.rec() && asks.size) asks = new Map(); show(); }
export function dirOpen(on: boolean) {
  open = on;
  restart();
  if (on && ctx?.rec() && ctx.view().creator) void refreshAsks();
  if (!on) { error = null; show(); }
}

// ---------- the request card on the Mac (top right, Approve and Decline; it stays until answered) ----------
function showCards(squad: string, mine: { id: string; name: string; code: string; ok: boolean }[]) {
  const post = ctx?.post;
  if (!post || !MASTER_PAGE) return;
  const want = new Map<string, string>();
  for (const a of mine) {
    const id = `sqa:${a.id}`;
    want.set(id, JSON.stringify({ id, sticky: true, title: `${a.name} asked to join ${squad}`, sub: "G Squad",
      body: a.ok ? `Check code ${a.code}. Approve lets them in and gives them the squad key.` : NO_NAME_ASK,
      actions: a.ok ? [{ id: "approve", label: "Approve" }, { id: "decline", label: "Decline" }] : [{ id: "decline", label: "Decline" }] }));
  }
  for (const [id, json] of want) if (cards.get(id) !== json) { cards.set(id, json); post({ type: "cardShow", card: JSON.parse(json) }); }
  for (const id of [...cards.keys()]) if (!want.has(id)) { cards.delete(id); post({ type: "cardHide", id }); }
}
/** The card's buttons (Mac): Approve, Decline. */
export function dirCardMessage(m: { type?: string; id?: string; action?: string }): boolean {
  if (m.type !== "cardAction" || typeof m.id !== "string" || !m.id.startsWith("sqa:")) return false;
  const id = m.id.slice(4);
  if (m.action === "approve" || m.action === "decline") void runDirOp({ op: m.action, id });
  return true;
}

// ---------- what the Tab list asks for ----------
function setBusy(b: string | null, e: string | null = null) { busy = b; error = e; show(); }
export async function runDirOp(o: SquadOp): Promise<void> {
  const s = vaultStore.get(), userId = s.userId;
  if (!ctx || !userId || !ownsVault(s, userId)) return;
  const rec = ctx.rec(), api = ctx.api();
  try {
    switch (o.op) {
      case "dir": {
        if (rec) return;
        setBusy("Looking", null);
        try {
          const next = await listSquads(ask?.sign);
          if (!ownsVault(vaultStore.get(), userId)) return;
          list = next;
        }
        catch (e) { if (ownsVault(vaultStore.get(), userId)) list = null; throw e; }
        setBusy(null);
        return;
      }
      case "ask": {
        if (rec || (ask && ask.state === "open")) return;
        const entry = list?.find((e) => e.id === o.squad);
        if (!entry) { setBusy(null, "Open the list again and try once more."); return; }
        setBusy("Asking");
        const next = await askToJoin(entry, o.me, ask);
        await saveAsk(next, userId);
        if (ownsVault(vaultStore.get(), userId)) setBusy(null);
        return;
      }
      case "askCancel": {
        if (!ask || ask.state !== "open") return;
        setBusy("Cancelling");
        await cancelAsk(ask);
        await saveAsk(null, userId);
        if (ownsVault(vaultStore.get(), userId)) setBusy(null);
        return;
      }
      case "askClear": {
        if (ask && ask.state !== "open") await saveAsk(null, userId);
        return;
      }
      case "approve": case "decline": {
        if (!rec || !api) return;
        const a = asks.get(o.id);
        if (!a) return;
        if (o.op === "approve" && !a.ok) return;
        if (o.op === "approve") await api.admit(a.id); else await api.turnAway(a.id);
        if (ctx.rec()?.memberId !== rec.memberId) return;
        ++askRefresh;
        asks.delete(a.id); asksKnown = asks.size;
        show();
        ctx.pull();
        return;
      }
    }
  } catch (e) {
    if (!ownsVault(vaultStore.get(), userId)) return;
    setBusy(null, sayDir(e));
    if (o.op === "approve" || o.op === "decline") { ctx.patch({ error: sayDir(e) }); void refreshAsks(); }
  }
}

/** Once, from the engine's start. */
export function startDir(c: DirCtx) {
  if (ctx) return;
  ctx = c;
  vaultStore.subscribe(() => {
    const s = vaultStore.get();
    const userId = s.userId;
    if (!userId || !ownsVault(s, userId) || userId === "ps-overlay" || userId === "dev") {
      if (ask || list) { ask = null; askId = null; list = null; asks = new Map(); restart(); }
      return;
    }
    readAsk();
    // V1.49: a request from before (Ask to join) is called off; this Master joins The G Squad by itself instead.
    if (ask && !retiring) {
      retiring = true;
      const a = ask;
      void (a.state === "open" ? cancelAsk(a) : Promise.resolve()).catch(() => {})
        .then(() => ask === a ? saveAsk(null, userId) : undefined).finally(() => { retiring = false; });
    }
  });
  window.addEventListener("online", () => void check());
}
