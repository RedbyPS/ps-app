import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { TabLists } from "../core/groups";
import { orderedPlanTasks } from "../core/dayplan";
import { legacyPlaced, pieceShown, productivityOn, PRODUCTIVITY_PIECES } from "../core/productivity";
import { workingIdsOf } from "../core/model";
import type { Snapshot } from "../core/vault";
import { settingsData, todos } from "../core/select";
import { savedViews } from "../core/smartviews";
import { kindOf, setPiecesOn, type TabLayout } from "../core/tablayout";
import { masterInOverlay, masterPost, masterSleepAccountNow } from "../master";
import { InlineCopies, Slot, useInSlots } from "./EditMode";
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
    if (!masterInOverlay()) return;
    const w = window as Window & { __psDimxClose?: () => boolean };
    const dismiss = () => { onClose.current(); return true; };
    w.__psDimxClose = dismiss;
    masterPost({ type: "dimx", open: true });
    return () => {
      if (w.__psDimxClose === dismiss) delete w.__psDimxClose;
      masterPost({ type: "dimx", open: false });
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

const PLAN = [PRODUCTIVITY_PIECES["plan-today"]] as const, VIEWS = [PRODUCTIVITY_PIECES["smart-views"]] as const;
const hasCopy = (layout: TabLayout | undefined, kind: string) => (layout?.extra ?? []).some((id) => kindOf(id) === kind);

type Props = { s: Snapshot; lists: TabLists; sections: string[]; clients: { id: string; name: string }[]; day: string };
/** Master 1.87: Plan Today and Smart views are buttons only for a person who switched the feature On in Settings and then
 *  added the button with Edit, then Add panel (core/tablayout.ts plantoday, smartviews). A feature switched On in 1.85 or
 *  1.86 keeps its button here with no Edit step (core/productivity.ts legacyPlaced). Where there is no Edit mode (the
 *  phone, the website's docked list) the buttons follow the same synced choice and Tab layout. */
export function TaskViews(props: Props & { layout?: TabLayout }) {
  const { s, layout } = props;
  const slots = useInSlots();
  const account = s.status === "unlocked" && s.role === "owner" ? (masterInOverlay() ? masterSleepAccountNow() : s.userId) : null;
  const st = settingsData(s), plan = !!account && productivityOn(st, "plan-today"), views = !!account && productivityOn(st, "smart-views");
  setPiecesOn([...(plan ? PLAN : []), ...(views ? VIEWS : [])]);   // the Add panel gallery offers a piece only while its feature is On
  if (!account || (!plan && !views)) return null;
  const planEl = <PlanLauncher {...props} account={account} />, viewsEl = <ViewsLauncher {...props} account={account} />;
  const plan1 = plan && legacyPlaced(st, "plan-today") && !hasCopy(layout, PLAN[0]);
  const views1 = views && legacyPlaced(st, "smart-views") && !hasCopy(layout, VIEWS[0]);
  if (!slots) {
    const p = plan && pieceShown(st, "plan-today", layout?.extra), v = views && pieceShown(st, "smart-views", layout?.extra);
    // The originals hand a phone's page of panels the button (gos/PhonePages.tsx); they draw nothing here.
    return <>
      {plan && <Slot id="plantoday">{planEl}</Slot>}
      {views && <Slot id="smartviews">{viewsEl}</Slot>}
      {(p || v) && <div key={account} className="tv-bar" role="group" aria-label="Task views">{p && planEl}{v && viewsEl}</div>}
    </>;
  }
  const copies = (plan && hasCopy(layout, PLAN[0])) || (views && hasCopy(layout, VIEWS[0]));
  return <>
    {/* The originals are never drawn (optIn): they hand Edit mode the button its copies draw. */}
    {plan && <Slot id="plantoday">{planEl}</Slot>}
    {views && <Slot id="smartviews">{viewsEl}</Slot>}
    {(plan1 || views1 || copies) && <div key={account} className="tv-bar" role="group" aria-label="Task views">
      {plan1 && planEl}
      {plan && <InlineCopies kinds={PLAN} />}
      {views1 && viewsEl}
      {views && <InlineCopies kinds={VIEWS} />}
    </div>}
  </>;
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
