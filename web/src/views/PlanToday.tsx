import { useEffect, useMemo, useRef, useState } from "react";
import type { Doc, Todo } from "../core/model";
import { vaultStore, type Snapshot } from "../core/vault";
import { cleanEst, estLabel, isRunning, spentMin } from "../core/timeest";
import { deferPlanTask, planFacts } from "../core/dayplan";
import { settingsData } from "../core/select";
import { overdueZone } from "../core/overdue";
import { productivityOn } from "../core/productivity";
import { routineSources } from "../routinewatch";
import { masterInOverlay, masterPost, masterSleepAccountNow } from "../master";
import { savePlanEdit, type PlanEdit } from "../taskviewwrites";
import { plusDays } from "../core/repeat";
import { EstPicker, timeView } from "./TimeEstimate";
import { waitForPlanSave } from "../core/planbridge";

const reloadTasks = (account: string) => masterPost({ type: "looks", patch: { planTodayReload: account } });

async function applyPlanEdit(account: string, edit: PlanEdit) {
  if (!masterInOverlay()) return savePlanEdit(account, edit);
  return waitForPlanSave(account, edit, {
    events: window, subscribe: vaultStore.subscribe,
    active: () => {
      const s = vaultStore.get();
      return s.status === "unlocked" && s.role === "owner" && masterSleepAccountNow() === account && productivityOn(settingsData(s), "plan-today");
    },
    post: request => masterPost({ type: "looks", patch: { planTodayOp: request } }),
    refresh: () => reloadTasks(account),
  });
}

type Save = (edit: PlanEdit, done?: () => void) => Promise<void>;
function PlanRow({ d, tomorrow, saving, save }: { d: Doc<Todo>; tomorrow: string; saving: boolean; save: Save }) {
  const [edit, setEdit] = useState(false), [date, setDate] = useState("");
  const t = d.data, est = cleanEst(t.est);
  const limit = t.deadline?.date;
  const canMove = (day: string) => !!deferPlanTask(t, day, tomorrow);
  const run = (action: PlanEdit) => void save(action, () => setEdit(false));
  const move = (day: string) => {
    if (canMove(day)) run({ op: "defer", id: d.id, day });
  };
  return <li>
    <button type="button" className="tv-task" aria-expanded={edit} disabled={saving} onClick={() => setEdit(!edit)}>
      <span>{t.title}</span><small>{est ? estLabel(est) : "Needs estimate"}</small>
    </button>
    {edit && <fieldset disabled={saving} className="tv-tools">
      <legend>{t.title}</legend>
      <EstPicker compact value={est} onPick={minutes => run({ op: "estimate", id: d.id, minutes })} />
      {t.type === "once" && <>
        <div className="tv-filter-row">
          <button type="button" disabled={!canMove(tomorrow)} onClick={() => move(tomorrow)}>Move to tomorrow</button>
          <input type="date" aria-label="Move to date" min={tomorrow} max={limit} value={date} onChange={e => setDate(e.target.value)} />
          <button type="button" disabled={!canMove(date)} onClick={() => move(date)}>Move to date</button>
        </div>
        {limit && <small>Deadline {limit}</small>}
        <button type="button" onClick={() => run({ op: "dimension", id: d.id })}>Move to Dimension X</button>
      </>}
    </fieldset>}
  </li>;
}

export function PlanToday({ s, tasks, day, working, close, account }: {
  s: Snapshot; tasks: Doc<Todo>[]; day: string; working: readonly string[]; close: () => void; account: string;
}) {
  const [now, setNow] = useState(() => Date.now()), [saving, setSaving] = useState(false), [error, setError] = useState(false);
  const busy = useRef(false), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const save: Save = async (edit, done) => {
    if (busy.current) return;
    busy.current = true; setSaving(true); setError(false);
    try { await applyPlanEdit(account, edit); if (mounted.current) done?.(); }
    catch { if (mounted.current) setError(true); }
    finally { busy.current = false; if (mounted.current) setSaving(false); }
  };
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer); }, []);
  const facts = useMemo(() => {
    const st = settingsData(s), v = timeView(s);
    return planFacts(tasks, st, routineSources(s), overdueZone(st.tmHomeTz), now, id =>
      v.on && v.prefs.track && isRunning(v.live, id) ? spentMin(v.live, id, now, v.away) : 0);
  }, [s, tasks, now]);
  const { free, planned, blocked, missing, scheduled } = facts;
  const available = free + scheduled;
  const next = tasks.find(d => !working.includes(d.id));
  return <>
    <div className="tv-stats" role="status">
      <b>{estLabel(planned)} planned</b><b>{estLabel(available)} available for tasks</b>
      {planned > available && <strong>Over by {estLabel(planned - available)}</strong>}
    </div>
    <p>{estLabel(blocked)} reserved in your remaining work hours.
      {scheduled > 0 && ` Of that, ${estLabel(scheduled)} covers tasks on this plan.`}
      {facts.coverage === "none" && " No calendar data available."}
      {facts.coverage === "no" && " Calendar data covers only part of your work hours."}
      {missing > 0 && ` ${missing} ${missing === 1 ? "task needs an estimate" : "tasks need estimates"}.`}</p>
    {next && <button type="button" className="tv-start" disabled={saving} onClick={() => void save({ op: "start", id: next.id }, close)}>Start next · {next.data.title}</button>}
    {saving && <p role="status">Saving task change…</p>}
    {error && <p role="alert">Couldn’t confirm the change. Check the task before trying again.
      {masterInOverlay() && <> <button type="button" onClick={() => reloadTasks(account)}>Reload tasks</button></>}
    </p>}
    {tasks.length ? <ul className="tv-rows">{tasks.map(d => <PlanRow key={d.id} saving={saving} save={save} d={d} tomorrow={plusDays(day, 1)} />)}</ul> : <p>No open tasks planned for today.</p>}
  </>;
}
