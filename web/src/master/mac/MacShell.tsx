// The Master Mac design round the list: the rail on the left (Add, Today, Meetings, Inbox, the four big screens, More, Settings)
// and the side pane on the right, which opens on a click and never lies over the tasks. Meetings, Inbox and the small panels are
// the real ones (views/TaskMap.tsx draws them where it always did); mac.css puts the ones the pane shows inside it.
// Panels someone placed on the screen themselves (Edit mode) stay exactly where they are, pane or not.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import markUrl from "../../assets/master/m-112.webp";
import { useVault } from "../../ui/kit";
import { settingsData, tabLayoutDoc } from "../../core/select";
import { addAnimOf, addColorOf, addInkOn } from "../../core/addbutton";
import { cleanLayout, emptyLayout, toPos, type TabLayout } from "../../core/tablayout";
import { keepAt, keptNow, onKept, setKept, withKept } from "./kept";
import { useNewEdit } from "../../editway";
import { clearLayout, sides } from "../../core/clearrail";
import { RAIL_LINE, usePageSize } from "./pagesize";
import { useEditing, useTabLayout } from "../../views/EditMode";
import { openAddTask, playAddAnim } from "../../views/TaskMap";
import { openSettings } from "../../views/SettingsScreen";
import { openWhatsNew } from "../../views/WhatsNew";
import { macUpdateBadge } from "../../core/macupdate";
import { useMacUpdate } from "../../macupdate";
import { useOverlayShown } from "../../master";
import { lullNow } from "../../sleepmode/lullaby";
import { sfx } from "../../ui/sfx";
import { ITEMS, SWITCHES, type Item } from "./items";
import { useMinute, useWaiting } from "./MacTop";
import { setPane, usePane, type PaneId } from "./store";
import { MW } from "./words";
import "./mac.css";

const LIST = ".tm-overlay:not(.tm-docked):not(.en-pic)";   // en-pic: a small picture of a panel (views/editpics.ts)
const real = (sel: string) => document.querySelector<HTMLElement>(sel.split(",").map((x) => `${LIST} ${x}`).join(","));
const sv = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const Ico = ({ d }: { d: string }) => <svg {...sv}><path d={d} /></svg>;

/** Press the real button. It is laid out where `el` is first, so the screen it opens grows out of what was clicked. */
export function press(sel: string, el: HTMLElement) {
  const b = real(sel);
  if (!b) return false;
  const r = (el.querySelector("svg") ?? el).getBoundingClientRect(), h = document.documentElement.style;
  h.setProperty("--mm-x", `${Math.round(r.left)}px`); h.setProperty("--mm-y", `${Math.round(r.top)}px`);
  b.click();
  return true;
}
function open(it: Item, el: HTMLElement) {
  if (it.pane) { sfx.click(); setPane(it.pane, "more"); return; }
  if (it.id === "goals") { sfx.click(); window.dispatchEvent(new Event("master-open-goals")); return; }
  if (it.id === "whatsnew") { sfx.click(); openWhatsNew(); return; }
  press(it.sel!, el);
}

type Live = { has: Set<string>; on: Record<string, boolean>; val: Record<string, string> };
const text = (sel: string) => real(sel)?.textContent?.replace(/\s+/g, " ").trim() ?? "";
function readLive(): Live {
  const has = new Set<string>(["goals", "whatsnew"]), on: Record<string, boolean> = {};
  for (const i of ITEMS) if (i.sel && real(i.sel)) has.add(i.id);
  for (const s of SWITCHES) { const b = real(s.sel); if (!b) continue; has.add(s.id); on[s.id] = b.getAttribute("aria-pressed") === "true" ; }
  const val = { screentime: text(".tm-st-v"), timelines: text(".tm-tl-pill").replace(/^Timelines\s*/, ""), numerology: text(".nu-pill").match(/\d+/)?.[0] ?? "", afk: text(".tm-menu-dock .afk-badge"),
    clocks: text(".tm-ckpill").match(/\d{1,2}:\d\d(\s?[AP]M)?/)?.[0] ?? "" };
  return { has, on, val };
}
/** What the real buttons say now, kept in step while the pane that lists them is open. */
function useLive(active: boolean): Live {
  const [v, set] = useState<Live>({ has: new Set(), on: {}, val: {} });
  useLayoutEffect(() => {
    let raf = 0, last = "";
    const read = () => { raf = 0; const n = readLive(), k = JSON.stringify([[...n.has], n.on, n.val]); if (k !== last) { last = k; set(n); } };
    read();
    const dock = real(".tm-menu-dock"), t = window.setTimeout(read, 400);
    const mo = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(read); });
    if (active && dock) mo.observe(dock, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-pressed", "class", "aria-label"] });
    return () => { mo.disconnect(); window.clearTimeout(t); if (raf) cancelAnimationFrame(raf); };
  }, [active]);
  return v;
}

/** The two world clocks (ET and PT, or the person's own first two), read from the real Time zones pill as it ticks. */
function useClocks(): string[] {
  const [v, set] = useState<string[]>([]);
  useLayoutEffect(() => {
    const pill = real(".tm-ckpill");
    if (!pill) return;
    const read = () => { const n = (pill.querySelector(":scope > span")?.textContent ?? "").split(" · ").map((x) => x.trim()).filter(Boolean); set((o) => (o.join() === n.join() ? o : n)); };
    read();
    const mo = new MutationObserver(read);
    mo.observe(pill, { subtree: true, childList: true, characterData: true });
    return () => mo.disconnect();
  }, []);
  return v;
}

const PANELS: Partial<Record<PaneId, { slots: string[]; name: string }>> = {
  meetings: { slots: ["meetings"], name: MW.meetings }, inbox: { slots: ["overdue", "newtasks", "mail", "squadp1", "leftovers"], name: MW.inbox },
  clocks: { slots: ["clocks"], name: "Time zones" }, screentime: { slots: ["screentime"], name: "Screen time" }, more: { slots: [], name: MW.everything },
};
const KEEPABLE: Partial<Record<PaneId, string>> = { meetings: "meetings", clocks: "clocks", screentime: "screentime", inbox: "mail" };

export function MacShell() {
  const s = useVault(), st = settingsData(s);
  const now = useMinute(), wait = useWaiting(now), { pane, from } = usePane();
  const calmEdit = useNewEdit(), editing = useEditing() && !calmEdit, shown = useOverlayShown(), upd = macUpdateBadge(useMacUpdate());
  const live = useLive(pane === "more"), clocks = useClocks(), asleep = !!lullNow();
  const doc = tabLayoutDoc(s);
  const saved = useMemo<TabLayout>(() => (doc ? cleanLayout(doc.data) : emptyLayout()), [doc]);
  const own = useTabLayout(saved), kept = useSyncExternalStore(onKept, keptNow);
  const layout = useMemo(() => withKept(own, kept), [own, kept]);   // what is drawn: his own places, and what this pane keeps on screen
  const paneEl = useRef<HTMLElement>(null);
  useLayoutEffect(() => { const d = document.documentElement; if (editing) { d.dataset.mmEdit = ""; setPane(null); } else delete d.dataset.mmEdit; return () => { delete d.dataset.mmEdit; }; }, [editing]);
  useEffect(() => { if (!shown) setPane(null); }, [shown]);   // the next hold of Tab opens on Today
  // Room for panels someone placed on the left or right edge: the list moves over only as far as they need, the same on every page (core/clearrail.ts).
  const size = usePageSize();
  useLayoutEffect(() => {
    const root = document.documentElement.style, s = sides(clearLayout(layout, RAIL_LINE, size.w, size.h), size.w, size.h, 620);
    // Only when it changed: a value set on the whole page has every element's style worked out again.
    for (const [k, v] of [["--mm-need-l", `${s.left}px`], ["--mm-need-r", `${s.right}px`]]) if (root.getPropertyValue(k) !== v) root.setProperty(k, v);
  }, [layout, size, editing]);
  // Gone with the design: the old list has its own room.
  useLayoutEffect(() => () => { const root = document.documentElement.style; root.removeProperty("--mm-need-l"); root.removeProperty("--mm-need-r"); }, []);
  const close = useCallback(() => setPane(null), []);
  // Esc closes the pane first, then the list (core/escape.ts asks the newest listener first).
  useEffect(() => {
    if (!pane) return;
    const key = (e: KeyboardEvent) => { if (e.key !== "Escape" || document.querySelector(`${LIST} :is(.tm-pop, .nt-pop)`)) return; e.preventDefault(); e.stopImmediatePropagation(); if (from) setPane(from); else setPane(null); };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [pane, from]);
  if (editing) return null;

  const count = wait.late + wait.fresh + wait.mail;
  const tab = (id: "today" | "meetings" | "inbox" | "more", label: string, d: string, n = 0) => {
    const on = id === "today" ? !pane : id === "more" ? pane === "more" || from === "more" : pane === id;
    return (
      <button type="button" className={`mm-tab${on ? " on" : ""}`} aria-current={on ? "page" : undefined} data-spot={id}
        onClick={() => { sfx.click(); if (id === "today") { setPane(null); document.querySelector(`${LIST} .tm-scroll`)?.scrollTo({ top: 0, behavior: "smooth" }); } else setPane(pane === id ? null : id); }}>
        <Ico d={d} /><span>{label}</span>{n > 0 && <b className="mm-count num">{n}</b>}
      </button>
    );
  };
  const color = addColorOf(st), tinted = color.toLowerCase() !== "#ffffff";   // a colour picked for Add task in Settings still wins
  const keepId = pane ? KEEPABLE[pane] : undefined, isKept = !!keepId && !!layout.pos[keepId];
  const keep = () => {
    if (!keepId) return;
    sfx.drop();
    if (isKept) { setKept(keepAt(keptNow(), own, keepId, null)); return; }
    const el = real(`[data-slot="${keepId}"] > *`), b = el?.getBoundingClientRect();
    const card = keepId === "screentime";   // its button is small, what stays on the screen is a card (master/screentime/)
    const w = card ? 300 : Math.min(360, Math.max(240, b?.width ?? 320)), h = card ? 206 : Math.min(520, Math.max(44, b?.height ?? 200));
    // Never on top of another panel that is out already: under it, or beside it when there is no room under it.
    const others = [...document.querySelectorAll<HTMLElement>(`${LIST} .ed-slot.ed-moved:not(.ed-hidden)`)].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 8);
    const free = (l: number, t: number) => !others.some((r) => l < r.right + 10 && l + w > r.left - 10 && t < r.bottom + 10 && t + h > r.top - 10);
    const lefts = [innerWidth - w - 24, innerWidth - 2 * w - 40], tops = [Math.max(120, b?.top ?? 160), ...others.map((r) => r.bottom + 14)].filter((t) => t + h <= innerHeight - 12);
    const spot = lefts.flatMap((l) => tops.map((t) => ({ l, t }))).find((p) => free(p.l, p.t)) ?? { l: lefts[0], t: Math.max(120, b?.top ?? 160) };
    setKept(keepAt(keptNow(), own, keepId, toPos({ left: spot.l, top: spot.t, width: w, height: h }, innerWidth, innerHeight)));
    setPane(null);
  };
  return (
    <>
      <i className="mm-sheet" aria-hidden="true" />
      <nav className="mm-rail tm-side-x" aria-label={MW.rail} onMouseDown={(e) => e.stopPropagation()}>
        <span className="mm-brand"><img src={markUrl} width={36} height={36} alt="" draggable={false} /><b>{MW.app}</b></span>
        <span className="mm-add-w"><button type="button" className="mm-add" style={tinted ? { background: color, color: addInkOn(color) } : undefined}
          onClick={(e) => { sfx.click(); playAddAnim(e.currentTarget.parentElement, addAnimOf(st)); openAddTask("tab"); }}>
          <svg {...sv} strokeWidth={2.6}><path d="M12 5v14M5 12h14" /></svg>{MW.add}</button></span>
        {tab("today", MW.today, "M10 6.5h9.5M10 12h9.5M10 17.5h9.5M4 6.6l1.2 1.2 2.1-2.4M4 12.1l1.2 1.2 2.1-2.4M4 17.6l1.2 1.2 2.1-2.4")}
        {tab("meetings", MW.meetings, "M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 10h16M8.5 3v3.4M15.5 3v3.4")}
        {tab("inbox", MW.inbox, "M4 13.5l2.2-7.2a1.5 1.5 0 0 1 1.4-1h8.8a1.5 1.5 0 0 1 1.4 1L20 13.5V18a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18zM4 13.5h4.5l1.2 2h4.6l1.2-2H20", count)}
        <span className="mm-gap" />
        {ITEMS.filter((i) => i.sec === "rail" && live.has.has(i.id)).map((i) => (
          <button type="button" key={i.id} className="mm-tab" data-item={i.id} onClick={(e) => open(i, e.currentTarget)}><Ico d={i.icon} /><span>{i.label}</span></button>
        ))}
        <span className="mm-gap" />
        {ITEMS.filter((i) => i.sec === "now" && live.has.has(i.id)).map((i) => (
          <button type="button" key={i.id} className="mm-tab" data-item={i.id} onClick={(e) => open(i, e.currentTarget)}><Ico d={i.icon} /><span>{i.id === "sleep" && asleep ? MW.wake : i.label}</span></button>
        ))}
        <span className="mm-gap" />
        {tab("more", MW.more, "M6 12a1 1 0 1 0-2 0 1 1 0 0 0 2 0zM13 12a1 1 0 1 0-2 0 1 1 0 0 0 2 0zM20 12a1 1 0 1 0-2 0 1 1 0 0 0 2 0z")}
        <button type="button" className="mm-tab" data-item="settings" onClick={() => { sfx.click(); openSettings("general", { owner: "tab" }); }}>
          <Ico d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5a7.7 7.7 0 0 0 0-3l2-1.5-2-3.4-2.3.9a7.6 7.6 0 0 0-2.6-1.5L14.2 2.5H9.8L9.5 5a7.6 7.6 0 0 0-2.6 1.5l-2.3-.9-2 3.4 2 1.5a7.7 7.7 0 0 0 0 3l-2 1.5 2 3.4 2.3-.9A7.6 7.6 0 0 0 9.5 19l.3 2.5h4.4l.3-2.5a7.6 7.6 0 0 0 2.6-1.5l2.3.9 2-3.4z" />
          <span>{MW.settings}</span>{upd && <i className={`mm-dot ${upd}`} aria-hidden="true" />}
        </button>
        {clocks.length > 0 && (
          <button type="button" className={`mm-clocks${pane === "clocks" ? " on" : ""}`} onClick={() => { sfx.click(); setPane(pane === "clocks" ? null : "clocks"); }} aria-label={`${MW.clocks}: ${clocks.join(", ")}`}>
            {clocks.map((c) => { const i = c.indexOf(" "); return <span key={c.slice(0, i)}><em>{c.slice(0, i)}</em><b className="num">{c.slice(i + 1)}</b></span>; })}
          </button>
        )}
      </nav>
      {pane && (
        <section ref={paneEl} className="mm-pane" aria-label={PANELS[pane]!.name} key={pane === "more" || from === "more" ? "more" : pane} onMouseDown={(e) => e.stopPropagation()}>
          <header className="mm-pane-h">
            {from && <button type="button" className="mm-ic" aria-label={MW.back} onClick={() => { sfx.click(); setPane(from); }}><svg {...sv} strokeWidth={2.2}><path d="M15 5l-7 7 7 7" /></svg></button>}
            <h2>{PANELS[pane]!.name}</h2>
            {keepId && live.has.size > 0 && real(`[data-slot="${keepId}"] > *`) && <button type="button" className="mm-keep" aria-pressed={isKept} onClick={keep}>{isKept ? MW.putAway : MW.keep}</button>}
            <button type="button" className="mm-ic" aria-label={MW.close} onClick={() => { sfx.click(); close(); }}><svg {...sv} strokeWidth={2.2}><path d="M6 6l12 12M18 6L6 18" /></svg></button>
          </header>
          {pane === "more" && <Everything live={live} />}
          {pane === "inbox" && count === 0 && <p className="mm-none">{MW.emptyInbox}</p>}
        </section>
      )}
    </>
  );
}

function Everything({ live }: { live: Live }) {
  const row = (i: Item) => (
    <button type="button" key={i.id} className="mm-row" data-item={i.id} onClick={(e) => open(i, e.currentTarget)}>
      <Ico d={i.icon} /><span className="mm-row-t"><b>{i.label}</b><em>{i.id === "timelines" && live.val.timelines ? `Next: ${live.val.timelines}` : i.line}</em></span>
      {i.id !== "timelines" && live.val[i.id] ? <span className="mm-row-v num">{live.val[i.id]}</span> : null}
    </button>
  );
  const sec = (id: Item["sec"], name: string) => { const l = ITEMS.filter((i) => i.sec === id && live.has.has(i.id)); return l.length ? <section><h3>{name}</h3>{l.map(row)}</section> : null; };
  return (
    <div className="mm-all">
      <div className="mm-sws">
        {SWITCHES.filter((x) => live.has.has(x.id)).map((x) => (
          <span key={x.id} className={`mm-sw${live.on[x.id] ? " on" : ""}`}>
            <button type="button" aria-pressed={!!live.on[x.id]} onClick={(e) => { press(x.sel, e.currentTarget); }}><Ico d={x.icon} /><span><b>{x.label}</b><em>{live.on[x.id] ? MW.on : MW.off}</em></span></button>
          </span>
        ))}
      </div>
      {sec("day", MW.day)}{sec("tools", MW.tools)}{sec("mac", MW.mac)}
    </div>
  );
}
