// Enrollment starts from a Join action or a friend link. Background passes only finish a saved request
// or maintain existing membership. The hub also verifies admission and admin rights.
import { docs, put, sb, vaultStore, PROJECT } from "../core/vault";
import { isRedAccount } from "../core/account";
import { onRedProject } from "../core/project";
import { settingsData } from "../core/select";
import { autoStage, newPending, pickJoinRec, sayAuto, shouldJoin, squadNameFromSettings, whoHash, type AutoView, type JoinRec } from "../core/squadauto";
import { cleanName, type SquadRec } from "../core/squadrec";
import { HubError, type HubApi } from "./hub";
import { askAdmin, autoCheck, autoJoin, handOut, theSquadId } from "./autoflows";
import { checkCode } from "../core/squaddir";
import type { SquadView } from "./view";
import { lpClear, lpInterval } from "../core/lowpower.ts";

export interface AutoCtx {
  rec: () => SquadRec | null;
  api: () => HubApi | null;
  view: () => SquadView;
  patch: (p: Partial<SquadView>) => void;
  adopt: (r: SquadRec, userId: string) => Promise<void>;
  pull: () => void;
}
const WAIT_MS = 3 * 60_000, OPEN_MS = 20_000, OTHER_MS = 10 * 60_000;

let ctx: AutoCtx | null = null;
let owner = "";
let join: { id: string | null; rec: JoinRec | null } = { id: null, rec: null };
let problem: { kind: "full" | "removed" | "error"; text: string } | null = null;
let running: Promise<boolean> | null = null;
let again = false, open = false, timer: number | undefined;
let holdUntil = 0;
let adminTried = "";
let handing = false;
let asked: { code: string } | null = null;
let awaitingChoice = false;

function eligible() {
  const s = vaultStore.get();
  return s.status === "unlocked" && s.role === "owner" && s.userId !== "ps-overlay" && s.userId !== "dev" ? s.userId : null;
}
function owns(userId: string) { return userId === eligible(); }
function readJoin() {
  const top = pickJoinRec(docs<JoinRec>("squadjoin"));
  join = { id: top?.doc.id ?? null, rec: top?.rec ?? null };
}
async function saveJoin(userId: string, next: JoinRec) {
  const id = await put<JoinRec>("squadjoin", next, { id: join.id ?? undefined, ws: null, expectedAccount: userId });
  if (owns(userId)) join = { id, rec: next };
}
function show() {
  if (!ctx) return;
  const stage = autoStage(join.rec, problem?.kind ?? null);
  const auto: AutoView | null = ctx.rec() ? null : stage === "joining" && asked
    ? { stage: "asked", error: null, code: asked.code || null }
    : { stage: stage === "joining" && awaitingChoice ? "off" : stage, error: problem?.text ?? null };
  ctx.patch({ auto });
}

/** Only send the shared project's own session. The hub independently checks its account and role. */
async function account(userId: string) {
  if (!onRedProject() || vaultStore.get().local || !PROJECT.key) return null;
  const session = (await sb.auth.getSession().catch(() => null))?.data.session;
  return session?.user.id === userId ? { token: session.access_token, anon: PROJECT.key } : null;
}

type Intent = { userId: string; name: string; squadId?: string };
/** Serialize enrollment with polling so a retry uses the same keys. */
export async function autoStep(intent?: Intent): Promise<boolean> {
  const userId = eligible();
  if (!ctx || !userId || (intent && intent.userId !== userId)) return false;
  if (running) {
    if (!intent) { again = true; return false; }
    await running;
    return autoStep(intent);
  }
  running = Promise.resolve().then(async () => {
    if (!owns(userId) || !ctx) return false;
    if (owner !== userId) {
      owner = userId;
      problem = null;
      asked = null;
      awaitingChoice = false;
      holdUntil = 0;
      adminTried = "";
    }
    readJoin();
    try {
      const rec = ctx.rec();
      return rec ? await inSquad(userId, rec) : await notIn(userId, intent);
    } catch (e) {
      if (!owns(userId)) return false;
      if (e instanceof HubError) {
        const s = sayAuto(e.status, e.message);
        problem = { kind: s.problem, text: s.text };
        if (s.problem === "removed" && join.rec) await saveJoin(userId, { ...join.rec, removed: true, pending: null });
      } else {
        problem = { kind: "error", text: "G Squad could not be reached. Try again in a moment." };
      }
      return false;
    }
  }).finally(() => {
    running = null;
    if (owns(userId)) { show(); restart(); }
    if (again) { again = false; void autoStep(); }
  });
  return running;
}

async function inSquad(userId: string, rec: SquadRec) {
  problem = null;
  asked = null;
  awaitingChoice = false;
  const j = join.rec;
  if (j?.pending || j?.left || j?.removed) await saveJoin(userId, { v: 1, gs: rec.squadId });
  // An existing squad record keeps its own membership. Only the verified developer may claim admin.
  if (!ctx!.view().creator && isRedAccount(vaultStore.get()) && adminTried !== rec.memberId) {
    const credentials = await account(userId);
    if (credentials && owns(userId) && isRedAccount(vaultStore.get()) && ctx!.rec()?.memberId === rec.memberId) {
      adminTried = rec.memberId;
      try { await ctx!.api()?.admin(credentials.token, credentials.anon); ctx!.pull(); } catch { /* next session tries again */ }
    }
  }
  return true;
}

async function notIn(userId: string, intent?: Intent) {
  let j = join.rec ?? { v: 1 as const };
  if (j.removed) return false;
  if (Date.now() < holdUntil && !intent) return false;
  let p = j.pending ?? null;
  const confirmingLegacy = !!intent && !!p && !p.requested;
  if (intent) {
    if (intent.squadId && (await theSquadId(p?.sign)) !== intent.squadId) return false;
    if (!owns(userId)) return false;
    if (!p) p = await newPending(intent.name);
    p = { ...p, me: intent.name, requested: true, asked: p.me === intent.name ? p.asked : undefined };
    j = { ...j, left: false, pending: p };
    await saveJoin(userId, j);
    awaitingChoice = false;
  }
  if (!p) return false;
  if (!p.requested && (!p.asked || !squadNameFromSettings(p.me, isRedAccount(vaultStore.get())))) {
    awaitingChoice = true;
    return false;
  }
  if (shouldJoin(false, j) || confirmingLegacy) {
    const who = await whoHash(PROJECT.url, userId);
    const credentials = await account(userId);
    if (!owns(userId) || ctx!.rec()) return false;
    try {
      const r = await autoJoin(who, p, undefined, credentials);
      p = r.pending;
      j = { ...j, pending: p, gs: p.squadId };
      await saveJoin(userId, j);
    } catch (e) {
      if (e instanceof HubError && e.status === 409 && /already in/.test(e.message)) {
        // The other device's membership comes through the vault. A later, explicit retry can start again.
        holdUntil = Date.now() + OTHER_MS;
        await saveJoin(userId, { ...j, left: true, pending: null });
        problem = null;
        return false;
      }
      throw e;
    }
  }
  if (!p.memberId || !owns(userId) || ctx!.rec()) return false;
  problem = null;
  try {
    const out = await autoCheck(p);
    if (!owns(userId) || ctx!.rec()) return false;
    if (out.state === "in") {
      await ctx!.adopt(out.rec, userId);
      await saveJoin(userId, { v: 1, gs: out.rec.squadId });
      asked = null;
      return true;
    }
    if (out.admitted === false) {
      if (!p.asked) {
        const box = await askAdmin(p);
        if (!owns(userId)) return false;
        if (box) { p = { ...p, asked: box }; await saveJoin(userId, { ...j, pending: p }); }
      }
      asked = { code: p.asked && p.squadId ? await checkCode(p.squadId, p.sign.pub, p.box.pub, p.asked) : "" };
    } else asked = null;
    return true;
  } catch (e) {
    if (e instanceof HubError && e.status === 403 && e.message === "not a member") {
      // Older hubs did not distinguish expiry from a decline. Stop in either case until a new Join action.
      asked = null;
      await saveJoin(userId, { ...j, left: true, pending: null });
      return false;
    }
    throw e;
  }
}

function restart() {
  if (timer !== undefined) lpClear(timer);
  timer = undefined;
  if (!ctx || !eligible() || ctx.rec() || join.rec?.removed || awaitingChoice || !join.rec?.pending) return;
  timer = lpInterval("squad-auto", () => void autoStep(), open ? OPEN_MS : WAIT_MS);
}

/** The pulse: k people are waiting for the squad key, and you hold it. */
export function autoPulse(k: number | undefined) {
  if (!k || handing || !ctx) return;
  const rec = ctx.rec(), api = ctx.api();
  if (!rec || !api) return;
  handing = true;
  void handOut(rec, api).then((n) => { if (n && ctx?.rec()?.memberId === rec.memberId) ctx.pull(); })
    .catch(() => { /* the next pulse tries again */ }).finally(() => { handing = false; });
}
export function autoOpen(on: boolean) { open = on; restart(); if (on) void autoStep(); }

/** An explicit Join action, or a retry of an existing request. */
export async function autoAgain(name?: string, squadId?: string) {
  const s = vaultStore.get();
  const userId = eligible();
  if (!userId) return false;
  const me = cleanName(name) || (squadId ? squadNameFromSettings(settingsData(s).ownerName, isRedAccount(s)) : "");
  return me ? autoStep({ userId, name: me, squadId }) : autoStep();
}
export function startAuto(c: AutoCtx) {
  if (ctx) return;
  ctx = c;
  let last = "";
  vaultStore.subscribe(() => {
    const userId = eligible();
    if (!userId) { last = ""; restart(); return; }
    let sig = userId;
    for (const d of vaultStore.get().docs.values()) {
      if (d.kind === "squad" || d.kind === "squadjoin") sig += `|${d.id}:${d.updatedAt}:${d.pending ? 1 : 0}`;
    }
    if (sig !== last) { last = sig; void autoStep(); }
  });
  window.addEventListener("online", () => void autoStep());
  void autoStep();
}
