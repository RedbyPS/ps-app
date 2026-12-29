// Mini tasks under a task (the developer, 24 Oct 2026: a task "Follow-ups" with an expand button that shows
// all its mini tasks). Used by the Tab list rows (Master and the To-do page) and the Today page. A click on the chevron opens or closes the list under the task; which tasks are
// open is saved in settings (tmSubOpen) so Master and the website match.
// Inside: a tick per mini task, double click edits, Backspace deletes the selected (or hovered)
// one when not typing, with Undo (Cmd+Z), drag to reorder, and an "Add mini task" box where
// Enter adds one and stays ready for the next. Every change shows straight away and is saved as a
// small op on the newest copy of the task (core/subtasks.ts).
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Doc, Todo } from "../core/model";
import { settingsData } from "../core/select";
import { applySubOp, newSubId, subCount, type SubOp, type Subtask } from "../core/subtasks";
import { useDragOrder } from "../ui/dragOrder";
import { useVault } from "../ui/kit";
import { sfx } from "../ui/sfx";
import { playTaskTick } from "../ui/ticksfx";
import { Chevron, Collapse } from "./Accordion";
import { StreakBadge } from "../ui/RepeatPicker";
import { dimxIsOpen } from "./DimensionX";
import { pushUndoAction, taskMapActions } from "./TaskMap";
import { openMiniMenu, openMiniMenuAt } from "./TaskMenu";
import { isMenuKey, miniBinShown, miniMenuFor, splitMiniRef } from "../core/minimenu";
import { vaultStore } from "../core/vault";
import { draftScope, handDraft, submitDraft, type DraftOp } from "../core/drafts";
import { holdDraft } from "../core/savenow";
import "./minitasks.css";

// ---------- what shows: the saved list, or the one just changed until the save comes back ----------
const pending = new Map<string, { list: Subtask[]; until: number }>();
const openLocal = new Map<string, { open: boolean; until: number }>();
const listeners = new Set<() => void>();
let version = 0;
const emit = () => { version++; listeners.forEach((l) => l()); };
function useMiniStore() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => version);
}
const same = (a: Subtask[] | undefined, b: Subtask[] | undefined) => JSON.stringify(a || []) === JSON.stringify(b || []);

export function miniList(d: Doc<Todo>): Subtask[] {
  const p = pending.get(d.id);
  if (p) {
    if (Date.now() < p.until && !same(p.list, d.data.subtasks)) return p.list;
    pending.delete(d.id);
  }
  return d.data.subtasks || [];
}

/** One change: shown at once, then saved (Master: through its main window, as an op on the newest copy). */
export function miniAct(d: Doc<Todo>, op: SubOp): Promise<unknown> {
  const next = miniShow(d, op);
  const saved = Promise.resolve(taskMapActions.sub(d.id, op, next));
  saved.catch(() => {});   // the saved copy normally comes back well within 5 s (miniShow); then the pending one steps aside
  return saved;   // 1.93 Grace: the save's own answer (core/savenow.ts awaits it before saying everything is saved)
}

/** The change shown at once (the saved copy steps in when it comes back). */
function miniShow(d: Doc<Todo>, op: SubOp): Subtask[] {
  const next = applySubOp(miniList(d), op, new Date().toISOString(), d.data.type === "daily");
  pending.set(d.id, { list: next, until: Date.now() + 5000 });
  emit();
  window.setTimeout(emit, 5100);
  return next;
}
/** Closeout 2: a typed mini task, shown at once and handed over as a draft (core/drafts.ts "sub"): held until the vault says
 *  that mini task, by its id, is on disk; a parent missing or not shown keeps it. */
export function miniAdd(d: Doc<Todo>, title: string): Promise<unknown> {
  const id = newSubId();
  miniShow(d, { op: "add", id, title });
  return handDraft({ k: "sub", task: d.id, id, title });
}

/** Is this task's list open, and the click that opens or closes it (saved for Master and the website). */
export function useMiniOpen(d: Doc<Todo>, saved: string[] | undefined) {
  useMiniStore();
  const l = openLocal.get(d.id);
  const savedOpen = !!saved?.includes(d.id);
  if (l && (Date.now() > l.until || l.open === savedOpen)) openLocal.delete(d.id);
  const open = openLocal.get(d.id)?.open ?? savedOpen;
  const toggle = () => {
    const next = !open;
    openLocal.set(d.id, { open: next, until: Date.now() + 5000 });
    focusNext = next ? d.id : null;
    emit();
    sfx.click();
    const ids = (saved || []).filter((x) => x !== d.id);
    void taskMapActions.looks({ tmSubOpen: next ? [...ids, d.id] : ids });
  };
  return { open, toggle };
}

// ---------- Backspace and Cmd+Z: one listener for every open list ----------
type UndoFn = (id: string, title: string, run: () => void) => void;
type Pick = { d: Doc<Todo>; s: Subtask; index: number; undo: UndoFn };
const keys: { sel: Pick | null; hover: Pick | null; users: number } = { sel: null, hover: null, users: 0 };
const GOS = import.meta.env.MODE === "gos";
const miniEl = (ref: string) => document.querySelector(`[data-mini="${CSS.escape(ref)}"]`);
/** Master 1.74: the Menu key or Shift+F10 on a focused or clicked mini task opens ITS menu (core/minimenu.ts), never its
 *  task's. This listener sits on the window in the capture phase, so the task row's own Menu key never sees the key. */
function onMenuKey(e: KeyboardEvent) {
  if (!isMenuKey(e) || dimxIsOpen()) return;
  const a = document.activeElement as HTMLElement | null;
  // A name being typed keeps the key (its own text menu), as Backspace does: the mini menu would take the focus, and the
  // name box saves its half typed words on its way out. The bin beside the box deletes; the box's own list stops the key.
  if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
  const focused = (a?.closest?.("[data-mini]") as HTMLElement | null)?.dataset.mini ?? null;
  const picked = keys.sel ? `${keys.sel.d.id}/${keys.sel.s.id}` : null;
  const pickedEl = picked ? miniEl(picked) : null;
  const ref = miniMenuFor({ focused, picked, pickedShown: !!pickedEl, focusHoldsPicked: !a || !!pickedEl && a.contains(pickedEl), menuOpen: !!document.querySelector(".tm-ctx") });
  const at = splitMiniRef(ref), el = ref ? miniEl(ref) : null;
  if (!at || !el) return;
  e.preventDefault(); e.stopPropagation();
  openMiniMenuAt(el, at.id, at.subId);
}
function onKey(e: KeyboardEvent) {
  if (isMenuKey(e)) { onMenuKey(e); return; }
  if (e.key !== "Backspace" && e.key !== "Delete") return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const a = document.activeElement as HTMLElement | null;
  if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
  if (dimxIsOpen()) return;
  if (document.querySelector(".tm-ctx")) return;   // a right click menu is open: its own Backspace decides (Master 1.73)
  const p = keys.sel ?? keys.hover;
  if (!p || !document.querySelector(`[data-mini="${p.d.id}/${p.s.id}"]`)) return;
  e.preventDefault(); e.stopPropagation();
  removeMini(p);
}
function onDown(e: PointerEvent) {
  if (!(e.target as Element | null)?.closest?.(".mt-item")) { if (keys.sel) { keys.sel = null; emit(); } }
}
function useKeys() {
  useEffect(() => {
    if (keys.users++ === 0) { window.addEventListener("keydown", onKey, true); window.addEventListener("pointerdown", onDown, true); }
    return () => { if (--keys.users === 0) { window.removeEventListener("keydown", onKey, true); window.removeEventListener("pointerdown", onDown, true); } };
  }, []);
}

let focusNext: string | null = null;   // the task just opened with the chevron: its add box takes the keys
/** The newest copy of the task (an Undo can come long after the change it undoes). */
const fresh = (d: Doc<Todo>) => (vaultStore.get().docs.get(d.id) as Doc<Todo> | undefined) ?? d;
/** Deletes ONE mini task: only its own entry leaves the task's list (core/subtasks.ts "remove"). The task, its other
 *  mini tasks, its priority, timers and Priority 1 clock stay. Undo puts back just that mini task, in its place. */
function removeMini({ d, s, undo }: Pick) {
  // Its place and copy from the newest list, never the ones a click or hover remembered: a delete, a drag or a sync since
  // then moves it, and Undo would put it back in the wrong place (and the old copy would show a deleted one again).
  const cur = fresh(d), l = miniList(cur), index = l.findIndex((x) => x.id === s.id);
  if (index < 0) return;
  const item = l[index];
  sfx.drop();
  if (keys.sel?.s.id === s.id) keys.sel = null;
  if (keys.hover?.s.id === s.id) keys.hover = null;
  miniAct(cur, { op: "remove", id: s.id });
  undo(`mini-rm:${d.id}/${s.id}`, item.title, () => miniAct(fresh(d), { op: "restore", item, index }));
}

// ---------- a mini task's own right click menu (Master 1.73, views/TaskMenu.tsx MiniMenu) ----------
// The developer, 21 Nov 2026: "when you have a mini task under a task and you delete the mini task, I don't want you to delete the
// whole task. I want you to delete just the mini task." A right click on a mini task used to open its TASK's menu (the
// mini task sits inside the task's row), so Delete there took the whole task. Now it opens the mini task's own menu.
const findMini = (d: Doc<Todo>, subId: string) => { const l = miniList(d), index = l.findIndex((x) => x.id === subId); return index < 0 ? null : { s: l[index], index }; };
/** The menu's Delete (and Backspace in it): just this mini task, with Undo. */
export function deleteMini(d: Doc<Todo>, subId: string, undo: UndoFn = pushUndoAction) {
  const f = findMini(d, subId);
  if (f) removeMini({ d, s: f.s, index: f.index, undo });
}
/** The menu's Mark done or Untick: the same as its tick. */
export function tickMini(d: Doc<Todo>, subId: string, undo: UndoFn = pushUndoAction) {
  const f = findMini(d, subId);
  if (!f) return;
  if (!f.s.done) { playTaskTick(`${d.id}/${subId}`); undo(`mini:${d.id}/${subId}`, f.s.title, () => miniAct(fresh(d), { op: "tick", id: subId })); }
  else playTaskTick(`${d.id}/${subId}`, { undo: true });
  miniAct(d, { op: "tick", id: subId });
}
/** The mini task as it shows now (for the menu's title, Mark done or Untick, Copy text). */
export const miniOf = (d: Doc<Todo>, subId: string): Subtask | null => findMini(d, subId)?.s ?? null;
/** The menu's Edit: that mini task's name opens for typing, as a double click does. */
let editReq: string | null = null;
export function editMini(taskId: string, subId: string) { editReq = `${taskId}/${subId}`; emit(); }

// ---------- the pieces ----------
/** The chevron and the quiet count ("2/5"). With no mini tasks it shows only on hover of the row. */
export function MiniToggle({ d, open, onToggle }: { d: Doc<Todo>; open: boolean; onToggle: () => void }) {
  useMiniStore();
  const { done, total } = subCount(miniList(d));
  return (
    <button type="button" className={`mt-toggle no-drag${total ? "" : " empty"}${open ? " open" : ""}${total && done === total ? " all" : ""}`}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onToggle(); }}
      aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} mini tasks${total ? `, ${done} of ${total} done` : ""}`}
      title={total ? `${done} of ${total} mini tasks done` : "Add mini tasks"}>
      {total > 0 && <span className="mt-count num">{done}/{total}</span>}
      <Chevron open={open} size={16} />
    </button>
  );
}

/** Every mini task done but the task itself not ticked: a quiet glow (never ticks it for him). */
export function miniAllDone(d: Doc<Todo>) {
  const { done, total } = subCount(miniList(d));
  return total > 0 && done === total && !d.data.done;
}

export function MiniList({ d, open, onUndo }: { d: Doc<Todo>; open: boolean; onUndo?: UndoFn }) {
  useMiniStore();
  useKeys();
  const undo = onUndo ?? pushUndoAction;
  const list = miniList(d);
  const ids = list.map((s) => s.id);
  const { order, row } = useDragOrder(ids, (next) => miniAct(d, { op: "order", ids: next }), { onDrop: () => sfx.drop() });
  const byId = new Map(list.map((s) => [s.id, s]));
  return (
    <Collapse open={open} lazy className="mt-panel">
      {/* Master 1.73: a right click anywhere in the mini list never opens the task's menu (its Delete takes the whole task). */}
      <div className="mt-box" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => { e.stopPropagation(); if (!(e.target as Element).closest("input, textarea")) e.preventDefault(); }}
        // Master 1.74: the Menu key or Shift+F10 anywhere else in the mini list (its Add box) never opens the task's menu either.
        onKeyDown={(e) => { if (isMenuKey(e)) e.stopPropagation(); }}>
        {order.length > 0 && (
          <ul className="mt-list">
            {order.map((id, i) => {
              const s = byId.get(id);
              return s ? <MiniItem key={id} d={d} s={s} index={i} drag={row(id)} undo={undo} /> : null;
            })}
          </ul>
        )}
        <MiniAdd d={d} open={open} />
      </div>
    </Collapse>
  );
}

function MiniItem({ d, s, index, drag, undo }: { d: Doc<Todo>; s: Subtask; index: number; drag: ReturnType<ReturnType<typeof useDragOrder>["row"]>; undo: UndoFn }) {
  const [edit, setEdit] = useState(false);
  const [title, setTitle] = useState(s.title);
  useEffect(() => { if (!edit) setTitle(s.title); }, [s.title, edit]);
  const claude = !!s.claudeDoneAt && !s.done;
  const sel = keys.sel?.s.id === s.id && keys.sel.d.id === d.id;
  const gone = useRef(false);   // deleted from its bin: the name box closing must not save a rename on top
  useEffect(() => { if (editReq === `${d.id}/${s.id}`) { editReq = null; setEdit(true); } });
  const tick = () => {
    if (!s.done) { playTaskTick(`${d.id}/${s.id}`); undo(`mini:${d.id}/${s.id}`, s.title, () => miniAct(d, { op: "tick", id: s.id })); }
    else playTaskTick(`${d.id}/${s.id}`, { undo: true });
    miniAct(d, { op: "tick", id: s.id });
  };
  const save = () => {
    if (gone.current) return;
    setEdit(false);
    const v = title.trim();
    if (v && v !== s.title) miniAct(d, { op: "rename", id: s.id, title: v });
    else setTitle(s.title);
  };
  return (
    <li className={`mt-item${s.done ? " done" : ""}${claude ? " claude" : ""}${sel ? " sel" : ""}`} data-mini={`${d.id}/${s.id}`}
      ref={drag.ref} style={drag.style} data-dragging={drag["data-dragging"]}
      onPointerDown={(e) => { if (!edit) drag.onPointerDown(e); }}
      onClick={() => { keys.sel = { d, s, index, undo }; emit(); }}
      onMouseEnter={() => { keys.hover = { d, s, index, undo }; }} onMouseLeave={() => { if (keys.hover?.s.id === s.id) keys.hover = null; }}
      // Master 1.73: its own menu, never its task's (whose Delete took the whole task).
      onContextMenu={(e) => { if (edit) e.stopPropagation(); else openMiniMenu(e, d.id, s.id); }}>
      <button type="button" className="mt-tick no-drag" onClick={(e) => { e.stopPropagation(); tick(); }} aria-pressed={s.done}
        aria-label={`${s.done ? "Untick" : "Tick off"}: ${s.title}`} title={claude ? `Claude did this: ${s.claudeNote || "done"}. Click to confirm` : undefined}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
      </button>
      {edit ? (
        <input className="mt-edit" autoFocus value={title} maxLength={300} aria-label="Mini task name"
          onChange={(e) => setTitle(e.target.value)} onBlur={save} onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setTitle(s.title); setEdit(false); } }} />
      ) : (
        <span className="mt-t" onDoubleClick={() => setEdit(true)} title="Double click to edit">{s.title}</span>
      )}
      {claude && <span className="mt-claude">Claude</span>}
      {/* Master 1.68: each mini task of a repeating task has its own streak (core/subtasks.ts), a tiny flame from 2 in a row. */}
      {d.data.type === "daily" && !edit && <StreakBadge n={s.streak} className="mt-streak" rule={d.data.repeat} best={s.bestStreak} mini />}
      {/* Master 1.74: a bin on a mini task being renamed (every device) and on a tapped one on the phone, which has no right
          click. It removes only this mini task; Undo (Cmd+Z, or the Undo note) puts it back in its place. It keeps the
          name box focused while pressed, so the half typed name is never saved first. */}
      {miniBinShown({ editing: edit, phone: GOS, picked: sel }) && (
        <button type="button" className="mt-bin no-drag" aria-label="Delete" title="Delete"
          onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => { e.stopPropagation(); gone.current = true; removeMini({ d, s, index, undo }); }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v6M14 11v6" /></svg>
        </button>
      )}
    </li>
  );
}

function MiniAdd({ d, open }: { d: Doc<Todo>; open: boolean }) {
  const [on, setOn] = useState(false);
  const [v, setV] = useState("");
  const box = useRef<HTMLInputElement>(null);
  // Opening a task with no mini tasks (a click on its chevron) goes straight to the box.
  useEffect(() => {
    if (open && focusNext === d.id) { focusNext = null; if (!(d.data.subtasks || []).length) setOn(true); }
    if (!open) setOn(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Master 1.74 (core/savenow.ts): a mini task typed but not yet added with Enter is added when Master updates, reloads or quits.
  const latest = useRef({ d, v, on });
  latest.current = { d, v, on };
  // Web review closeout: the typed text is handed to core/savenow.ts holdDraft, which keeps it until its own save is
  // acknowledged (a refused save is tried again at the next save round, under the same id, in the same account).
  useEffect(() => holdDraft((): DraftOp | null => {
    const { d: task, v: text, on: shown } = latest.current, t = text.trim();
    if (!shown || !t) return null;
    setV("");
    const id = newSubId(), title = t.slice(0, 300);
    miniShow(task, { op: "add", id, title });
    return { k: "sub", task: task.id, id, title };
  }, (x) => submitDraft(x),   // closeout 2: acknowledged only by the vault confirming that mini task on disk (core/drafts.ts)
  "leave", draftScope), []);
  const add = () => {
    const t = v.trim();
    if (!t) return;
    void miniAdd(d, t.slice(0, 300));   // closeout 2: held until it is on disk, never dropped with the box
    sfx.plop();
    setV("");
    box.current?.focus();
  };
  if (!on) return (
    <button type="button" className="mt-add" onClick={() => setOn(true)}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      Add mini task
    </button>
  );
  return (
    <div className="mt-addrow">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      <input ref={box} className="mt-input" autoFocus value={v} maxLength={300} placeholder="Mini task, Enter to add"
        aria-label="New mini task" onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setV(""); setOn(false); } }}
        onBlur={() => { if (!v.trim()) setOn(false); }} />
    </div>
  );
}

/** For views that only need the saved open list (one read of the settings). */
export function useSubOpenList(): string[] | undefined {
  const s = useVault();
  return s.status === "unlocked" ? settingsData(s).tmSubOpen : undefined;
}
