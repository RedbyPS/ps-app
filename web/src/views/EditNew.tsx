// The new Edit screen on the Mac (24 Dec 2026, the developer: "make it much more simpler to edit. I also want the backgrounds look better"). One calm picture:
// the page itself, large, on its own background, with nothing on it until the mouse is on a panel. A click on a panel lifts it and one small bar
// says what can be done with it. Add panel, Background and Saved looks open one tray at the bottom, where the pages are when no tray is open. Done stands at
// the top right, always. The moving, sizing and saving are views/EditMode.tsx; the rules core/editplace.ts; the words here are a draft.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MAIN_PAGE, canHide, fromPos, gallery, isWide, kindOf, onPage, sizeOf, slotInfo, type Rect, type TabLayout } from "../core/tablayout";
import { shortName } from "../core/editplace";
import { PANELS, PANEL_BGS, PANEL_DEFAULT, panelLookOf, withPanelLooks } from "../core/panellook";
import { BG_DESIGNS, isImageBg, isVideoBg } from "../core/prio";
import { BG_COLOURS, colourBgCss } from "../core/bgcolour";
import { MASTER_MAC, masterPost, useBgVideos } from "../master";
import type { Settings } from "../core/model";
import { sfx } from "../ui/sfx";
import { NEON_CITY_SMALL } from "./neoncity";
import { bgCss } from "./PhoneEditor";
import { naturalSize, panelBox } from "./editpics";
import "./editnew.css";

export const EW = {
  done: "Done", saved: "Saved", saving: "Saving", add: "Add panel", back: "Background", looks: "Saved looks", close: "Close", undo: "Undo",
  addTo: (p: string) => `Add to ${p}`, find: "Find a panel", addHint: "Click one, or drag it onto the page.", none: "Nothing called that.", island: "Dynamic Island back to the top",
  here: "On this page", there: (p: string) => `On ${p}`, off: "Taken off", pane: "In the side menu", menu: "In the menu", not: "Not on a page", inMeetings: "A button of Meetings",
  smaller: "Smaller", bigger: "Bigger", look: "Look", calendar: "Calendar", take: "Take off", stays: "Stays on every page", nextUnder: "The one under it",
  went: (n: string) => `${n} is off this page`, came: (n: string) => `${n} is on this page`, pageGone: (n: string) => `The page ${n} is deleted`, moved: (n: string) => `${n} moved`, sized: (n: string) => `${n} has a new size`, looked: (n: string) => `${n} has a new look`, backed: "The background is changed", ordered: "The pages are in a new order",
  mac: "Mac", phone: "Phone", onMac: "You are editing", thisMac: "this Mac", which: "Mac or phone",
  hasIt: (n: string) => `${n} has these changes.`, getsIt: (n: string) => `${n} gets them the next time Master is open there.`, inMoment: (n: string) => `Master is open on ${n}: it has them in a moment.`, noChange: (n: string) => `What you change here goes to ${n} by itself.`, noPhone: "They show on the phone once it has signed in.",
  shortcuts: "Shortcuts under More", shortLine: "The first ones stand at the top of More, as large buttons.", up: "Move up", pageLook: "Look", other: "Another phone", today: "Today", meetings: "Meetings", inbox: "Inbox", more: "More", asPhone: "As set on the phone",
  newPage: "New page", rename: "Double click to rename", drop: "Drop it here",
  thisPage: "This page", allPages: "Every page", sameAs: "Like the main page", addVideo: "Add a video",
  usual: "As it was", colour: "Colour", strength: "How strong",
} as const;

// ---------- pictures ----------
/** A panel as it is, scaled into a box of w by h (never larger than real). */
export function PanelPic({ id, w, h, look }: { id: string; w: number; h: number; look?: string }) {
  const at = useRef<HTMLSpanElement>(null);
  const [none, setNone] = useState(false);
  useLayoutEffect(() => {
    const el = at.current;
    if (!el) return;
    const wide = isWide(id) ? Math.min(330, PANELS.find((p) => p.id === kindOf(id))?.shape.w ?? 300) : undefined, box = panelBox(id, wide);
    const n = box ? naturalSize(id, wide) : { w: 0, h: 0 };
    el.replaceChildren(); setNone(!n.w);
    if (!box || !n.w) return;
    const k = Math.min(1, w / n.w, Math.max(h / n.h, Math.min(1, w / n.w) * 0.72));   // a tall panel shows its top part, still readable
    box.style.width = `${n.w}px`; box.style.height = `${n.h}px`; box.style.transform = `scale(${k})`;
    el.style.width = `${Math.round(n.w * k)}px`; el.style.height = `${Math.round(Math.min(h, n.h * k))}px`; el.append(box);
  }, [id, w, h, look]);
  return <span ref={at} className={`en-pp${none ? " none" : ""}`} aria-hidden="true" />;
}
/** A background, still: a colour, a picture, one frame of a video, or the drawing of a moving one. */
export function BackPic({ v, play = false }: { v: string | null; play?: boolean }) {
  const vid = useRef<HTMLVideoElement>(null);
  useEffect(() => { const e = vid.current; if (!e) return; if (play) void e.play().catch(() => {}); else e.pause(); }, [play, v]);
  if (v && isVideoBg(v)) return <video ref={vid} className="en-bk" src={`/client/bg/${v.slice(6)}.mp4#t=2`} muted loop playsInline preload="metadata" aria-hidden="true" />;
  if (v && isImageBg(v)) return <img className="en-bk" src={NEON_CITY_SMALL} alt="" draggable={false} />;
  const c = colourBgCss(v ?? "");
  return <span className={`en-bk${!v || v === "none" ? " plain" : ""}`} style={v && v !== "none" ? { background: c ?? bgCss(v) } : undefined} aria-hidden="true" />;
}
export type PageInfo = { id: string; name: string; bg: string | null; secs: { title: string; tasks: string[] }[] };
/** A whole page, small and real: its background, its lists with their own words, and its panels where they are. */
export function PagePic({ p, layout, red, pages, size, seen, w, fresh, live }: { p: PageInfo; layout: TabLayout; red: boolean; pages: ReadonlySet<string>; size: { w: number; h: number }; seen: (id: string) => Rect | null; w: number; fresh: boolean; live: string }) {
  const at = useRef<HTMLSpanElement>(null), k = w / size.w;
  const ids = onPage(layout, p.id, red, pages).filter((id) => !slotInfo(id)?.keep && (!fresh || !!layout.pos[id]));
  const sig = JSON.stringify([ids.map((id) => [id, layout.pos[id] ?? null, sizeOf(layout, id)]), size, live]);
  useLayoutEffect(() => {
    const el = at.current;
    if (!el) return;
    const out: HTMLElement[] = [];
    const rail = fresh ? document.querySelector<HTMLElement>(".tm-overlay.ed-able .mm-rail") : null;
    if (rail) { const s = document.createElement("i"); s.className = "en-pr-rail"; s.style.width = `${rail.offsetLeft + rail.offsetWidth + 22}px`; out.push(s); }
    for (const id of ids) {
      const q = layout.pos[id], z = sizeOf(layout, id), r = q ? fromPos({ ...q, w: q.w * z, h: q.h * z }, size.w, size.h) : seen(id), box = r && panelBox(id, Math.round(r.width / z));
      if (!r || !box) continue;
      box.style.position = "absolute"; box.style.left = `${r.left}px`; box.style.top = `${r.top}px`; box.style.width = `${r.width / z}px`; box.style.height = `${r.height / z}px`; if (z !== 1) { box.style.transform = `scale(${z})`; }
      out.push(box);
    }
    el.replaceChildren(...out);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="en-page" style={{ width: w, height: size.h * k }} aria-hidden="true">
      <span className="en-page-in" style={{ width: size.w, height: size.h, transform: `scale(${k})` }}>
        <BackPic v={p.bg} />
        {p.secs.length > 0 && <span className={`en-pl${fresh ? " sheet" : ""}`}>{p.secs.slice(0, 3).map((s, i) => <span key={i}><b>{s.title}</b>{s.tasks.slice(0, 7).map((t, n) => <em key={n}><i />{t}</em>)}</span>)}</span>}
        <span ref={at} />
      </span>
    </span>
  );
}

// ---------- the pages, along the bottom ----------
export function Strip({ pages, cur, over, pic, onGo, onAdd, onOrder, onName, onDelete }: {
  pages: PageInfo[]; cur: string; over: string | null; pic: (p: PageInfo, w: number) => ReactNode; onGo: (id: string) => void; onAdd: () => void; onOrder: (ids: string[]) => void; onName: (id: string, n: string) => void; onDelete: (id: string) => void;
}) {
  const W = pages.length > 7 ? 112 : 148, step = W + 14;
  const [d, setD] = useState<{ id: string; dx: number; to: number } | null>(null), g = useRef<{ id: string; x: number; pid: number; moved: boolean } | null>(null);
  const [name, setName] = useState<string | null>(null);
  const ids = pages.map((p) => p.id), from = d ? ids.indexOf(d.id) : -1;
  const shift = (i: number) => (!d || i === from ? 0 : from < d.to && i > from && i <= d.to ? -step : from > d.to && i < from && i >= d.to ? step : 0);
  return (
    <div className="en-strip" role="tablist" aria-label="Pages">
      {pages.map((p, i) => {
        const on = p.id === cur;
        return (
          <div key={p.id} className={`en-th${on ? " on" : ""}${over === p.id ? " over" : ""}${d?.id === p.id ? " lift" : ""}`} style={{ width: W, transform: `translate3d(${d?.id === p.id ? d.dx : shift(i)}px,0,0)` }}
            {...(on ? {} : { "data-ov-page": p.id })}
            onPointerDown={(e) => { if (e.button !== 0 || (e.target as Element).closest("input, .en-th-x")) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); g.current = { id: p.id, x: e.clientX, pid: e.pointerId, moved: false }; }}
            onPointerMove={(e) => { const q = g.current; if (!q || q.pid !== e.pointerId) return; const dx = e.clientX - q.x; if (!q.moved && Math.abs(dx) < 6) return; q.moved = true; setD({ id: q.id, dx, to: Math.max(0, Math.min(ids.length - 1, i + Math.round(dx / step))) }); }}
            onPointerUp={(e) => { const q = g.current; g.current = null; if (!q || q.pid !== e.pointerId) return; const t = d; setD(null); if (!q.moved) { if (!on) onGo(p.id); return; } if (t && t.to !== i) { const o = ids.filter((x) => x !== p.id); o.splice(t.to, 0, p.id); onOrder(o); } }}
            onPointerCancel={() => { g.current = null; setD(null); }} onDoubleClick={(e) => { if (!(e.target as Element).closest("input, .en-th-x")) setName(p.id); }}>
            <button type="button" role="tab" aria-selected={on} aria-label={p.name} className="en-th-b" onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && !on) { e.preventDefault(); onGo(p.id); } }}>{pic(p, W)}</button>
            {name === p.id
              ? <input className="en-th-in" autoFocus defaultValue={p.name} maxLength={30} spellCheck={false} aria-label="Name of the page" onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.preventDefault(); e.currentTarget.value = p.name; e.currentTarget.blur(); } }} onBlur={(e) => { const v = e.target.value.trim(); setName(null); if (v && v !== p.name) onName(p.id, v); }} />
              : <span className="en-th-n" title={EW.rename}>{p.name}</span>}
            {p.id !== MAIN_PAGE && <button type="button" className="en-th-x" aria-label={`Delete the page ${p.name}`} title={`Delete the page ${p.name}`} onClick={() => onDelete(p.id)}><X /></button>}
          </div>
        );
      })}
      <button type="button" className={`en-th en-new${over === "+right" ? " over" : ""}`} data-ov-plus="right" style={{ width: W }} onClick={onAdd}><span className="en-th-b"><svg {...sv} width={26} height={26}><path d="M12 5v14M5 12h14" /></svg></span><span className="en-th-n">{over === "+right" ? EW.drop : EW.newPage}</span></button>
    </div>
  );
}
const sv = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const X = () => <svg {...sv} width={12} height={12} strokeWidth={2.6}><path d="M6 6l12 12M18 6L6 18" /></svg>;

// ---------- the small bar of the panel he clicked ----------
export function PanelBar({ id, layout, st, r, room, more, onSize, onNext, onTake, onCal, onLook }: {
  id: string; layout: TabLayout; st?: Settings; r: Rect; room: { left: number; top: number; right: number; bottom: number }; more: boolean;
  onSize: (d: -1 | 1) => void; onNext: () => void; onTake: () => void; onCal: (x: number, y: number) => void; onLook: (patch: Partial<Settings>, undo: Partial<Settings>) => void;
}) {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(420), [open, setOpen] = useState(false), kind = kindOf(id), keep = !canHide(id);
  useLayoutEffect(() => { setW(ref.current?.offsetWidth ?? 420); });
  useEffect(() => { setOpen(false); }, [id]);
  const H = 48, above = r.top - H - 12 >= room.top, top = above ? r.top - H - 12 : Math.min(room.bottom - H, r.top + r.height + 12);
  const left = Math.max(room.left, Math.min(room.right - w, r.left + r.width / 2 - w / 2)), z = Math.round(sizeOf(layout, id) * 100), can = !!st && PANELS.some((p) => p.id === kind);
  return (
    <div ref={ref} className="en-bar" role="toolbar" aria-label={shortName(id)} style={{ left, top }}>
      <b>{shortName(id)}</b>
      <span className="en-size"><button type="button" aria-label={EW.smaller} title={EW.smaller} disabled={z <= 50} onClick={() => onSize(-1)}><svg {...sv} width={16} height={16}><path d="M5 12h14" /></svg></button><i className="num">{z}%</i><button type="button" aria-label={EW.bigger} title={EW.bigger} disabled={z >= 250} onClick={() => onSize(1)}><svg {...sv} width={16} height={16}><path d="M12 5v14M5 12h14" /></svg></button></span>
      {can && <button type="button" className={open ? "on" : ""} aria-expanded={open} onClick={() => { sfx.click(); setOpen(!open); }}>{EW.look}</button>}
      {kind === "meetings" && <button type="button" onClick={(e) => { const q = e.currentTarget.getBoundingClientRect(); onCal(q.left, q.bottom + 8); }}>{EW.calendar}</button>}
      {more && <button type="button" onClick={onNext}>{EW.nextUnder}</button>}
      {keep ? <em>{EW.stays}</em> : <button type="button" className="off" onClick={onTake}>{EW.take}</button>}
      {open && st && <LookPop kind={kind} st={st} up={top > room.bottom - 260} onLook={onLook} />}
    </div>
  );
}
function LookPop({ kind, st, up, onLook }: { kind: string; st: Settings; up: boolean; onLook: (patch: Partial<Settings>, undo: Partial<Settings>) => void }) {
  const all = (st as { tmPanelLook?: unknown }).tmPanelLook, l = panelLookOf(all, kind);
  const put = (n: typeof l) => onLook({ tmPanelLook: withPanelLooks(all, [kind], n) } as Partial<Settings>, { tmPanelLook: all ?? {} } as Partial<Settings>);
  return (
    <div className={`en-look${up ? " up" : ""}`} role="group" aria-label={EW.colour}>
      <div className="en-sw"><button type="button" className={`usual${l.bg ? "" : " on"}`} onClick={() => put({ ...PANEL_DEFAULT, video: l.video, crop: l.crop, trim: l.trim })}>{EW.usual}</button>
        {PANEL_BGS.map((c) => <button key={c.id} type="button" aria-label={c.label} title={c.label} aria-pressed={l.bg === c.id} className={l.bg === c.id ? "on" : ""} style={{ background: c.id }} onClick={() => put({ ...l, bg: c.id })} />)}</div>
      {l.bg && <label><span>{EW.strength}</span><input type="range" min={10} max={100} step={5} defaultValue={l.tint} key={l.bg} onPointerUp={(e) => put({ ...l, tint: +e.currentTarget.value })} onKeyUp={(e) => put({ ...l, tint: +e.currentTarget.value })} /></label>}
    </div>
  );
}

// ---------- the trays ----------
export function Tray({ title, line, onClose, tools, children }: { title: string; line?: string; onClose: () => void; tools?: ReactNode; children: ReactNode }) {
  return (
    <section className="en-tray" role="dialog" aria-label={title}>
      <header><b>{title}</b>{line && <span>{line}</span>}{tools}<button type="button" className="en-x" aria-label={EW.close} onClick={() => { sfx.click(); onClose(); }}><X /></button></header>
      {children}
    </section>
  );
}
export function AddTray({ layout, red, page, pages, nameOf, has, fresh, onAdd, onGrab, onClose }: {
  layout: TabLayout; red: boolean; page: string; pages: ReadonlySet<string>; nameOf: (id: string) => string; has: (kind: string) => boolean; fresh: boolean; onAdd: (kind: string) => void; onGrab: (kind: string, e: RPE) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const list = useMemo(() => gallery(layout, page, red, MASTER_MAC, pages).filter((g) => has(g.kind)).map((g) => {
    const placed = !fresh || !!layout.pos[g.kind] || !!g.menu || !!g.inner, here = placed ? g.here : Math.max(0, g.here - 1), all = placed ? g.all : Math.max(0, g.all - 1);
    const other = !here && all ? [...pages].find((p) => p !== page && onPage(layout, p, red, pages).some((id) => kindOf(id) === g.kind && (!fresh || !!layout.pos[id]))) : undefined;
    return { kind: g.kind, name: shortName(g.kind), here, say: here ? EW.here : other ? EW.there(nameOf(other)) : g.removed ? EW.off : g.inner ? EW.inMeetings : g.menu ? EW.menu : fresh && !slotInfo(g.kind)?.optIn ? EW.pane : EW.not };
  }).sort((a, b) => Number(!!a.here) - Number(!!b.here)), [layout, page, red, pages, fresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = list.filter((g) => !q.trim() || g.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Tray title={EW.addTo(nameOf(page))} line={EW.addHint} onClose={onClose}
      tools={<>{MASTER_MAC && <button type="button" className="en-isl" onClick={() => { sfx.click(); masterPost({ type: "island:reset" }); }}>{EW.island}</button>}<input value={q} placeholder={EW.find} aria-label={EW.find} spellCheck={false} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); } }} /></>}>
      <div className="en-tiles" role="list">
        {shown.map((g) => (
          <button key={g.kind} type="button" role="listitem" className={`en-tile${g.here ? " here" : ""}`} data-add={g.kind} onPointerDown={(e) => onGrab(g.kind, e)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onAdd(g.kind); } }}>
            <span className="en-tile-p"><PanelPic id={g.kind} w={196} h={104} /><span className="en-tile-f">{g.name}</span></span><b>{g.name}</b><em>{g.say}</em>
          </button>
        ))}
        {!shown.length && <p>{EW.none}</p>}
      </div>
    </Tray>
  );
}
export function BackTray({ st, page, name, own, many, onPick, onClose }: { st: Settings; page: string; name: string; own: string | null; many: boolean; onPick: (v: string | null, all: boolean) => void; onClose: () => void }) {
  const videos = useBgVideos(), [all, setAll] = useState(page === MAIN_PAGE && !many), [over, setOver] = useState<string | null>(null), main = page === MAIN_PAGE;
  const tile = (v: string | null, label: string) => (
    <button key={v ?? "same"} type="button" className={`en-back-t${own === v ? " on" : ""}`} aria-pressed={own === v} onMouseEnter={() => setOver(v)} onMouseLeave={() => setOver(null)} onClick={() => { sfx.click(); onPick(v, all); }}><span><BackPic v={v} play={over === v} /></span><b>{label}</b></button>
  );
  void st;
  return (
    <Tray title={EW.back} line={many ? undefined : name} onClose={onClose} tools={many ? <span className="en-seg" role="group" aria-label={EW.back}>{[[false, name], [true, EW.allPages]].map(([v, t]) => <button key={String(v)} type="button" aria-pressed={all === v} onClick={() => { sfx.click(); setAll(v as boolean); }}>{t as string}</button>)}</span> : undefined}>
      <div className="en-backs">
        {!main && !all && tile(null, EW.sameAs)}
        {videos.map((v) => tile(`video:${v.id}`, v.name))}
        {MASTER_MAC && <button type="button" className="en-back-t add" onClick={() => { sfx.click(); masterPost({ type: "bg:choose" }); }}><span><svg {...sv} width={28} height={28}><path d="M12 5v14M5 12h14" /></svg></span><b>{EW.addVideo}</b></button>}
        {BG_DESIGNS.map((d) => tile(d.id, d.label))}
        {BG_COLOURS.map((c) => tile(`color:${c.id}`, c.label))}
      </div>
    </Tray>
  );
}
/** The panel in hand on its way out of the tray. */
export function Carried({ kind, x, y, k, away }: { kind: string; x: number; y: number; k: number; away: boolean }) {
  const q = naturalSize(kind), n = q.w ? q : { w: 180, h: 56 };
  return createPortal(<div className={`en-carry${away ? " away" : ""}`} style={{ transform: `translate3d(${x - n.w * k / 2}px,${y - n.h * k / 2}px,0)`, width: n.w * k, height: n.h * k }}><PanelPic id={kind} w={n.w * k} h={n.h * k} /></div>, document.body);
}
