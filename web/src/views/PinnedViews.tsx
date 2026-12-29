import { useState } from "react";
import type { Doc, Todo } from "../core/model";
import { savedViews, VIEW_LIMIT, viewMatches, type SmartView, type TaskFilter, type ViewEdit } from "../core/smartviews";
import { plusDays } from "../core/repeat";
import { estLabel } from "../core/timeest";
import { settingsData } from "../core/select";
import { vaultStore } from "../core/vault";
import { masterInOverlay, masterPost, masterSleepAccountNow } from "../master";
import { saveViewEdit } from "../taskviewwrites";
import { productivityOn } from "../core/productivity";

/** The overlay has no writer. Wait for the main window's account-specific settings mirror. */
async function saveEdit(account: string, edit: ViewEdit) {
  if (!productivityOn(settingsData(vaultStore.get()), "smart-views")) throw new Error("Smart views are off.");
  if (!masterInOverlay()) return saveViewEdit(account, edit);
  if (masterSleepAccountNow() !== account) throw new Error("Account changed.");
  return new Promise<void>((resolve, reject) => {
    const stop = vaultStore.subscribe(() => {
      const s = vaultStore.get();
      if (s.status !== "unlocked" || masterSleepAccountNow() !== account || !productivityOn(settingsData(s), "smart-views")) { finish(false); return; }
      const id = edit.op === "pin" ? edit.view.id : edit.id;
      const view = savedViews(settingsData(s)).find(v => v.id === id);
      if (edit.op === "remove" ? !view : view?.name === (edit.op === "pin" ? edit.view.name : edit.name)) finish(true);
    });
    const timer = window.setTimeout(() => finish(false), 12_000);
    function finish(ok: boolean) {
      stop(); window.clearTimeout(timer);
      if (ok) resolve(); else reject(new Error("Save not confirmed."));
    }
    masterPost({ type: "looks", patch: { smartViewOp: { account, edit } } });
  });
}

type Clients = { id: string; name: string }[];
function filterName(f: TaskFilter, clients: Clients) {
  const parts = [f.priority && "Priority 1", f.short && "30 min or less", f.upcoming && "Due in 7 days",
    f.client && (clients.find(c => c.id === f.client)?.name || "Client")].filter(Boolean);
  return parts.join(" · ") || "Open tasks";
}

export function PinnedViews({ account, pins, initial, tasks, clients, day, close }: {
  account: string; pins: SmartView[]; initial: string | null; tasks: Doc<Todo>[]; clients: Clients; day: string; close: () => void;
}) {
  const [selected, setSelected] = useState(initial);
  const [draft, setDraft] = useState<TaskFilter>({});
  const [rename, setRename] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const pin = pins.find(v => v.id === selected), filter = pin?.filter ?? draft;
  const name = filterName(filter, clients);
  const last = plusDays(day, 6);
  const matches = tasks.filter(d => viewMatches(d.data, filter, day, last));
  const select = (id: string | null) => { setSelected(id); setDraft({}); setRename(null); setError(""); };
  const save = async (op: ViewEdit) => {
    setBusy(true); setError("");
    try {
      await saveEdit(account, op);
      if (op.op === "pin") select(op.view.id);
      if (op.op === "rename") setRename(null);
      if (op.op === "remove") select(null);
    } catch { setError("Couldn’t confirm this change. Check your pinned views and try again."); }
    finally { setBusy(false); }
  };
  return <>
    <fieldset disabled={busy} className="tv-tools">
      <legend>Smart views</legend>
      {pins.length > 0 && <div className="tv-filter-row">
        <label>Pinned view <select value={pin?.id ?? ""} onChange={e => select(e.target.value || null)}>
          <option value="">New view</option>{pins.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select></label>
      </div>}
      {pin ? <>
        <p>{name}</p>
        {rename !== null ? <form className="tv-filter-row" onSubmit={e => { e.preventDefault(); if (rename.trim()) void save({ op: "rename", id: pin.id, name: rename.trim() }); }}>
          <input aria-label="View name" maxLength={80} value={rename} autoFocus onChange={e => setRename(e.target.value)} />
          <button disabled={!rename.trim() || rename.trim() === pin.name}>Save name</button>
          <button type="button" onClick={() => setRename(null)}>Cancel</button>
        </form> : <div className="tv-filter-row">
          <button type="button" onClick={() => setRename(pin.name)}>Rename</button>
          <button type="button" onClick={() => void save({ op: "remove", id: pin.id })}>Unpin</button>
        </div>}
      </> : <>
        <div className="tv-filter-row">
          {([["priority", "Priority 1"], ["short", "30 min or less"], ["upcoming", "Due in the next 7 days"]] as const).map(([key, label]) =>
            <label key={key}><input type="checkbox" checked={!!draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.checked || undefined })} /> {label}</label>)}
        </div>
        {clients.length > 0 && <label>Client <select value={draft.client ?? ""} onChange={e => setDraft({ ...draft, client: e.target.value || undefined })}>
          <option value="">All clients</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>}
        <button type="button" disabled={pins.length >= VIEW_LIMIT} onClick={() => void save({ op: "pin", view: { id: crypto.randomUUID(), name: name.slice(0, 80), filter } })}>Pin this view</button>
        {pins.length >= VIEW_LIMIT && <small>Unpin a view to add another.</small>}
      </>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div className="tv-filter-row"><b aria-live="polite">{matches.length} open {matches.length === 1 ? "task" : "tasks"}</b><button type="button" onClick={close}>Clear view</button></div>
    <ul className="tv-rows">{matches.map(({ id, data }) => <li key={id}>
      {data.title}
      {(filter.short || filter.upcoming) && <small className="tv-detail">
        {[filter.short && estLabel(data.est!), filter.upcoming && (data.deadline?.date ?? data.due?.slice(0, 10))].filter(Boolean).join(" · ")}
      </small>}
    </li>)}</ul>
  </>;
}
