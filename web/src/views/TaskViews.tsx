import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TabLists } from "../core/groups";
import { orderedPlanTasks } from "../core/dayplan";
import { productivityOn } from "../core/productivity";
import { workingIdsOf } from "../core/model";
import type { Snapshot } from "../core/vault";
import { settingsData, todos } from "../core/select";
import { savedViews } from "../core/smartviews";
import { psInOverlay, psPost, psSleepAccountNow } from "../ps";
import { PlanToday } from "./PlanToday";
import { PinnedViews } from "./PinnedViews";
import "./taskviews.css";

function ViewDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const onClose = useRef(close);
  onClose.current = close;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!psInOverlay()) return;
    const w = window as Window & { __psDimxClose?: () => boolean };
    const dismiss = () => { onClose.current(); return true; };
    w.__psDimxClose = dismiss;
    psPost({ type: "dimx", open: true });
    return () => {
      if (w.__psDimxClose === dismiss) delete w.__psDimxClose;
      psPost({ type: "dimx", open: false });
    };
  }, []);
  return <dialog ref={dialog} className="tv-dialog" aria-label={title}
    onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); } }}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="tv-sheet">
      <header><h2>{title}</h2><button type="button" onClick={close} aria-label="Close">×</button></header>
      {children}
    </div>
  </dialog>;
}

type Props = { s: Snapshot; lists: TabLists; sections: string[]; clients: { id: string; name: string }[]; day: string };
export function TaskViews(props: Props) {
  const { s } = props;
  const account = s.status === "unlocked" && s.role === "owner" ? (psInOverlay() ? psSleepAccountNow() : s.userId) : null;
  const st = settingsData(s), plan = productivityOn(st, "plan-today"), views = productivityOn(st, "smart-views");
  if (!account || (!plan && !views)) return null;
  return <div key={account} className="tv-bar" role="group" aria-label="Task views">
    {plan && <PlanLauncher {...props} account={account} />}
    {views && <ViewsLauncher {...props} account={account} />}
  </div>;
}

function PlanLauncher({ s, lists, sections, day, account }: Props & { account: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" accessKey="p" aria-haspopup="dialog" onClick={() => setOpen(true)}>Plan today</button>
    {open && <ViewDialog title="Plan today" close={() => setOpen(false)}>
      <PlanToday account={account} s={s} tasks={orderedPlanTasks(lists, sections, day)} day={day} working={workingIdsOf(settingsData(s))} close={() => setOpen(false)} />
    </ViewDialog>}
  </>;
}

function ViewsLauncher({ s, lists, sections, clients, day, account }: Props & { account: string }) {
  const [open, setOpen] = useState(false);
  const [initial, setInitial] = useState<string | null>(null);
  const pins = useMemo(() => savedViews(settingsData(s)), [s]);
  const tasks = useMemo(() => {
    if (!open) return [];
    const plan = orderedPlanTasks(lists, sections, day);
    const planned = new Set(plan.map(d => d.id));
    return [...plan, ...todos(s).filter(d => d.ws === null && !planned.has(d.id))];
  }, [open, lists, sections, day, s]);
  const view = (id: string | null) => { setInitial(id); setOpen(true); };
  const close = () => setOpen(false);
  return <>
    <button type="button" accessKey="v" aria-haspopup="dialog" onClick={() => view(null)}>Smart views</button>
    {pins.map(v => <button key={v.id} type="button" aria-haspopup="dialog" onClick={() => view(v.id)}>{v.name}</button>)}
    {open && <ViewDialog title="Smart views" close={close}>
      <PinnedViews account={account} pins={pins} initial={initial} tasks={tasks} clients={clients} day={day} close={close} />
    </ViewDialog>}
  </>;
}
