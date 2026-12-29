// Everything (the More button of the Master phone design): every screen that is not on the bottom bar, one tap away, in one
// sheet that comes up under the thumb. It takes the place of the menu top left, the crowded dock and the floating moon and
// bed. The items are the menu's own (gos/navitems.ts), with the same rules for what shows for whom, and they open the same way.
// Top: Do Not Disturb and Sleep, the two switches. Then eight shortcuts: the buttons this person put on their old navbar
// first (their phone layout), the most used after them. Then the rest, each said in one line. Nothing is listed twice.
// Closes on a tap beside it, a pull down on its top, the X, Back and Esc.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import markUrl from "../../assets/master/m-112.webp";
import { primeSfx } from "../../ui/sfx";
import { haptic } from "../bridge";
import { ENDDAY_LINE_FRIEND, MENU } from "../menu";
import type { NavId, NavItem, Pt } from "../navitems";
import { extras } from "./extras";
import { MX, RELABEL } from "./words";

const ON_BAR = new Set<NavId>(["plan", "inbox", "settings"]);
const SWITCHES = new Set<NavId>(["dnd", "sleep"]);
const FILL: NavId[] = ["gym", "clients", "vault", "sounds", "gsquad", "receipts", "clocks", "timelines", "screentime"];
const FROM_NAV: Record<string, NavId> = { gym: "gym", soundboard: "sounds", clients: "clients", vault: "vault", rules: "rules" };
const SHORT = 8;
const OUT_MS = 260;
const sv = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const Ico = ({ it, size = 22 }: { it: NavItem; size?: number }) => it.id === "rules"
  ? <svg {...sv} width={size} height={size}><path d="M5 4.5h11.5A2.5 2.5 0 0 1 19 7v12.5H7.5A2.5 2.5 0 0 1 5 17zM5 17a2.5 2.5 0 0 1 2.5-2.5H19M9 8.5h6" /></svg>
  : <svg {...sv} width={size} height={size}><path d={it.icon} /></svg>;

export type SheetPage = { id: string; name: string };
/** What sits where: the shortcuts (this person's old navbar first) and the rest. Pure, for tests. */
export function sheetPlan(items: NavItem[], nav: string[]): { short: NavItem[]; day: NavItem[]; tools: NavItem[] } {
  const by = new Map(items.map((i) => [i.id, i]));
  const ids = [...new Set([...nav.map((n) => FROM_NAV[n]).filter(Boolean), ...FILL])].filter((i) => by.has(i)).slice(0, SHORT);
  const rest = items.filter((i) => !ids.includes(i.id) && !ON_BAR.has(i.id) && !SWITCHES.has(i.id));
  const dayIds = new Set<NavId>(["endday", "brief", "goals", "timelines", "clocks", "screentime", "series", "numerology"]);
  return { short: ids.map((i) => by.get(i)!), day: rest.filter((i) => dayIds.has(i.id)), tools: rest.filter((i) => !dayIds.has(i.id)) };
}

export function MasterSheet({ open, version, items: itemsNow, nav, pages, dndOn, asleep, onClose, onLaunch, onPage, onSettings }: {
  open: boolean; version: string; items: () => NavItem[]; nav: string[]; pages: SheetPage[]; dndOn: boolean; asleep: boolean;
  onClose: () => void; onLaunch: (id: NavId, at: Pt, size: number) => void; onPage: (id: string) => void; onSettings: () => void;
}) {
  const [here, setHere] = useState(false);
  const [items, setItems] = useState<NavItem[]>([]);
  const [live, setLive] = useState<Partial<Record<NavId, string>>>({});
  const [cleared, setCleared] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) {
      setItems(itemsNow().map((i) => ({ ...i, ...RELABEL[i.id], ...(i.id === "endday" && i.line === ENDDAY_LINE_FRIEND ? { line: i.line } : {}) })));   // no rule book on that account: its own line stays
      const text = (sel: string) => document.querySelector(`.gos-home ${sel}`)?.textContent?.replace(/\s+/g, " ").trim() || "";
      setLive({ screentime: text(".tm-st-v"), timelines: text(".tm-tl-pill").replace(/^Timelines\s*/, ""), numerology: text(".nu-pill").match(/\d+/)?.[0] ?? "" });
      setCleared(false); setHere(true);
      return;
    }
    const t = window.setTimeout(() => setHere(false), OUT_MS);
    return () => window.clearTimeout(t);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open, onClose]);
  // A pull down on the top of the sheet closes it (the sheet follows the finger).
  const pull = useRef<{ y: number; dy: number } | null>(null);
  const grab = {
    onPointerDown: (e: React.PointerEvent) => {
      if ((e.target as Element).closest("button")) return;
      pull.current = { y: e.clientY, dy: 0 };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* gone */ }
      sheet.current?.classList.add("pull");
    },
    onPointerMove: (e: React.PointerEvent) => {
      const p = pull.current; if (!p) return;
      p.dy = Math.max(0, e.clientY - p.y);
      if (sheet.current) sheet.current.style.transform = `translate3d(0, ${p.dy}px, 0)`;
    },
    onPointerUp: () => { const p = pull.current; pull.current = null; sheet.current?.classList.remove("pull"); if (sheet.current) sheet.current.style.transform = ""; if (p && p.dy > 80) { haptic("press"); onClose(); } },
    onPointerCancel: () => { pull.current = null; sheet.current?.classList.remove("pull"); if (sheet.current) sheet.current.style.transform = ""; },
  };
  if (!open && !here) return null;
  const { short, day, tools } = sheetPlan(items, nav);
  const by = new Map(items.map((i) => [i.id, i]));
  const go = (it: NavItem, el: HTMLElement) => {
    haptic("press");
    if (it.id === "clipboard") {   // done right here, and it says so
      primeSfx();
      const m = MENU.find((x) => x.id === "clipboard");
      if (m?.sel) document.querySelector<HTMLElement>(`.gos-home ${m.sel}`)?.click();
      setCleared(true); window.setTimeout(() => setCleared(false), 1800);
      return;
    }
    const r = (el.querySelector(".mx-ic") ?? el).getBoundingClientRect();
    onClose();
    onLaunch(it.id, { x: r.left + r.width / 2, y: r.top + r.height / 2 }, Math.max(r.width, r.height));
  };
  const sw = (id: NavId, on: boolean) => { const it = by.get(id); return it ? (
    <button type="button" key={id} className={`mx-sw${on ? " on" : ""}`} aria-pressed={on} onClick={(e) => go(it, e.currentTarget)}>
      <span className="mx-ic"><Ico it={it} /></span><span className="mx-sw-t"><b>{it.label}</b><em>{on ? MX.on : MX.off}</em></span>
    </button>) : null; };
  const row = (it: NavItem) => {
    const kind = MENU.find((m) => m.id === it.id)?.live, got = live[it.id];
    const line = it.id === "clipboard" && cleared ? "Nothing is on the clipboard now." : kind === "line" && got ? `Next: ${got}` : it.line;
    return (
      <button type="button" key={it.id} className="mx-row" data-menu={it.id} onClick={(e) => go(it, e.currentTarget)}>
        <span className="mx-ic"><Ico it={it} /></span>
        <span className="mx-row-t"><b>{it.label}</b><em>{line}</em></span>
        {it.id === "clipboard" && cleared ? <span className="mx-row-v">Cleared</span> : kind === "value" && got ? <span className="mx-row-v num">{got}</span> : null}
      </button>
    );
  };
  return createPortal(
    <div className={`mx-sheet-wrap${open ? " open" : ""}`}>
      <div className="mx-dim" aria-hidden="true" onClick={() => { haptic("press"); onClose(); }} />
      <div ref={sheet} className="mx-sheet" role="dialog" aria-modal="true" aria-label={MX.sheet}>
        <header className="mx-sheet-h" {...grab}>
          <i className="mx-grip" aria-hidden="true" />
          <img src={markUrl} width={40} height={40} alt="" draggable={false} />
          <span className="mx-sheet-n"><b>{extras.name ?? "Master"}</b><em className="num">{extras.version ?? version}</em></span>
          <button type="button" className="mx-set" onClick={() => { haptic("press"); onClose(); onSettings(); }}>{MX.settings}</button>
          <button type="button" className="mx-x" onClick={() => { haptic("press"); onClose(); }} aria-label={MX.close}><svg {...sv} strokeWidth={2.2}><path d="M6 6l12 12M18 6L6 18" /></svg></button>
        </header>
        <div className="mx-sheet-b">
          <div className="mx-sws">{sw("dnd", dndOn)}{sw("sleep", asleep)}</div>
          <div className="mx-short" role="group" aria-label={MX.shortcuts}>
            {short.map((it) => (
              <button type="button" key={it.id} className="mx-sc" data-menu={it.id} onClick={(e) => go(it, e.currentTarget)}>
                <span className="mx-ic"><Ico it={it} size={26} /></span><span>{it.label}</span>
              </button>
            ))}
          </div>
          {pages.length > 0 && <div className="mx-pages">{pages.map((p) => <button type="button" key={p.id} onClick={() => { haptic("press"); onClose(); onPage(p.id); }}>{p.name}</button>)}</div>}
          {day.length > 0 && <section><h2>{MX.day}</h2>{day.map(row)}</section>}
          {tools.length > 0 && <section><h2>{MX.tools}</h2>{tools.map(row)}</section>}
          {extras.rows.length > 0 && <section>{extras.rows.map((x) => (
            <button type="button" key={x.id} className="mx-row" data-menu={x.id} onClick={() => { haptic("press"); onClose(); x.run(); }}>
              <span className="mx-ic"><svg {...sv}><path d={x.icon} /></svg></span><span className="mx-row-t"><b>{x.label}</b><em>{x.line}</em></span>
            </button>))}</section>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
