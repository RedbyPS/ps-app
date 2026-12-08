import { sleepAccount } from "./sleepmode.ts";

export const PLAN_ACK = "planTodaySaved";
export const PLAN_WAIT_MS = 15_000;
export type PlanReply = { type: typeof PLAN_ACK; id: string; account: string; ok: boolean };
type Request = { id: string; account: string; edit: unknown; expires: number };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The main window answers only a correlated request, after its encrypted writer settles. */
export async function answerPlanRequest(raw: unknown, write: (account: string, edit: unknown, expires: number) => Promise<void>, reply: (ack: PlanReply) => void) {
  const r = raw as Partial<Request> | null;
  if (!r || typeof r.id !== "string" || !uuid.test(r.id) || !sleepAccount(r.account) || typeof r.account !== "string") return;
  let ok = false;
  try {
    const now = Date.now();
    if (typeof r.expires === "number" && Number.isFinite(r.expires) && r.expires > now && r.expires <= now + PLAN_WAIT_MS) {
      await write(r.account, r.edit, r.expires);
      ok = true;
    }
  } finally { reply({ type: PLAN_ACK, id: r.id, account: r.account, ok }); }
}

/** A mirror update alone can precede a failed disk write. Only the writer's matching receipt
 * confirms the action. Nothing is replayed on reload, and a late receipt has no listener. */
export function waitForPlanSave(account: string, edit: unknown, env: {
  events: EventTarget; active: () => boolean; subscribe: (fn: () => void) => () => void;
  post: (request: Request) => void; refresh: () => void;
}, wait = PLAN_WAIT_MS): Promise<void> {
  if (!env.active()) return Promise.reject(new Error("Planner is unavailable."));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const cancel = () => finish(false);
    const check = () => { if (!env.active()) cancel(); };
    const receive = (e: Event) => {
      const ack = (e as CustomEvent<PlanReply>).detail;
      if (ack?.id === id && ack.account === account) finish(ack.ok === true && env.active());
    };
    const timer = setTimeout(() => {
      finish(false);
      if (env.active()) env.refresh();
    }, wait);
    const unsubscribe = env.subscribe(check);
    function finish(ok: boolean) {
      clearTimeout(timer); unsubscribe();
      env.events.removeEventListener(PLAN_ACK, receive);
      env.events.removeEventListener("pagehide", cancel);
      if (ok) resolve(); else reject(new Error("The task change was not confirmed."));
    }
    env.events.addEventListener(PLAN_ACK, receive);
    env.events.addEventListener("pagehide", cancel);
    try { env.post({ id, account, edit, expires: Date.now() + wait }); } catch { cancel(); }
  });
}
