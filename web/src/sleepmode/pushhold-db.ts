// Master 1.88 Lullaby (Gate 2, Astra 8): sleepmode/pushhold.ts's queue through Supabase. Row level security keeps it to this
// owner's own phones; only row ids, HELD_AT or null and "now" are sent.
import { sb } from "../core/vault";
import { HELD_AT, type PushDb, type QRow } from "./pushhold";

// ---------- the owner's own queue through Supabase (row level security: this owner's phones only) ----------
const COLS = "id,sub_id,rem_id,fire_at,sent_at";
const chunks = (ids: number[]) => Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) => ids.slice(i * 200, i * 200 + 200));
const check = (r: { error: unknown }) => { if (r.error) throw r.error; };
export const supabasePushDb: PushDb = {
  async pending(now) {
    const r = await sb.from("push_queue").select(COLS).is("sent_at", null).gte("fire_at", new Date(now).toISOString()).limit(2000);
    check(r); return (r.data ?? []) as QRow[];
  },
  async held() {
    const r = await sb.from("push_queue").select(COLS).eq("sent_at", HELD_AT).limit(2000);
    check(r); return (r.data ?? []) as QRow[];
  },
  async hold(ids) { for (const c of chunks(ids)) check(await sb.from("push_queue").update({ sent_at: HELD_AT }).in("id", c).is("sent_at", null)); },
  async release(ids) { for (const c of chunks(ids)) check(await sb.from("push_queue").update({ sent_at: null }).in("id", c).eq("sent_at", HELD_AT)); },
  async drop(ids) { for (const c of chunks(ids)) check(await sb.from("push_queue").delete().in("id", c).eq("sent_at", HELD_AT)); },
};
