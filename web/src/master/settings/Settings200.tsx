// 2.00: the new Settings, on the Mac's new design, the GrapheneOS app and the iPhone web app. The developer, 24 Dec 2026: "it's a bit of a mess no one
// can really navigate". Eight groups in plain words with a few rows each and one More, a search that is the main way in and answers with the
// setting itself, and "Changed by you" with a way back. Which setting stands where: core/settingsplaces.ts, one list for all three.
// The screen around it (opening, closing, Esc, the Looks preview) is still views/SettingsScreen.tsx, and every row is its own old control
// (views/SettingsGroups.tsx, gos/PhoneRows.tsx) with its own save: nothing is rewritten here.
// The Mac: title, search and groups in one column on the left, which the island never covers (useClear), the page beside it. A phone, or a
// narrow window: the groups first, then a page, then back.
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { settingsData } from "../../core/select";
import { activeMode, modeUntil, moonMode } from "../../core/dnd";
import { homeTz } from "../../core/tz";
import { macUpdateBadge } from "../../core/macupdate";
import { useMacUpdate } from "../../macupdate";
import { appName } from "../../core/appname";
import { BACK, changeOf, undoOf, WHY, type Changed } from "../../core/settingsback";
import { findSettings } from "../../core/settingsfind";
import { groupById, visibleTo, type Ctx, type Go, type GroupId, type SetEntry } from "../../core/settingsindex";
import { ALL, entryOf, GYM_AT, OLD_DOOR, OLD_OF, pageOf, placeById, placesFor, rowOf, sectionOf, spotOf, STAYS_OPEN, VALUE_FROM, type PlaceId } from "../../core/settingsplaces";
import { topClear, topIsland } from "../../core/islandclear";
import { islandBox, onIsland } from "../../ui/islandspot";
import { useVault } from "../../ui/kit";
import { sfx } from "../../ui/sfx";
import { CinceeCredit } from "../../views/CinceeCredit";
import { useDndNow } from "../../views/Dnd";
import { SLEEP_CONTROLS } from "../../views/SleepSettings";
import { WhatsNewButton } from "../../views/WhatsNew";
import { DefaultRow, OpenButton, RowContext, SetRow, type Controls, type Preview, type RowCtx, type RowProps } from "../../views/SettingsScreen";
import { Choice, taskMapActions } from "../../views/TaskMap";
import { knownHere, send, useNow } from "./back";
import { inRow, useNotSaved, watchSaves } from "./saves";
import { SW, TRY } from "./words";
import "./settings.css";

export interface Inner { /** One step back; false: there is none, Settings closes. */ back(fromEsc: boolean): boolean; find(): void }
type View = PlaceId | "home" | "changed";
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const Ico = ({ d, size = 20 }: { d: string; size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const BACK_D = "M15 6l-6 6 6 6", X_D = "M6 6l12 12M18 6L6 18", FIND_D = "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4", DOWN_D = "M6 9l6 6 6-6", UNDO_D = "M4 9h10a6 6 0 0 1 0 12h-3M4 9l4-4M4 9l4 4";

/** Do Not Disturb on or off right here, by the moon's own order; its modes are one press further. */
function DndRow({ e }: RowProps) {
  const st = settingsData(useVault()), on = useDndNow(st), moon = moonMode(st.dnd), mode = on ? activeMode(st.dnd) : null;
  const set = (v: boolean) => { sfx.hover(); void taskMapActions.dnd(v ? { op: "on", mode: moon.id, until: modeUntil(moon, Date.now(), homeTz()) } : { op: "off" }); };
  return <SetRow e={mode && mode.name !== e.name ? { ...e, line: `${mode.name} is on.` } : e} right={<>
    <div className="tm-ed-seg" role="radiogroup" aria-label={e.name}><Choice selected={on} onPick={() => set(true)}>{SW.on}</Choice><Choice selected={!on} onPick={() => set(false)}>{SW.off}</Choice></div>
    <OpenButton e={e} label={SW.modes} /></>} />;
}

/** The island never lies over the title, the search or the page's name: a column it reaches moves down just as far as it needs, closed or open,
 *  wherever it was dragged at the top. On the screen the change is one short glide. */
function useClear(ref: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const had = Number(el.dataset.down ?? 0), r = el.getBoundingClientRect(), top = r.top - had + 20;   // where its words begin
      if (r.width < 1) return;
      const down = Math.max(0, topClear({ left: r.left, right: r.right }, [topIsland(islandBox(), window.innerHeight)], top, 8) - Math.round(top));
      if (down !== had) { el.dataset.down = String(down); el.style.setProperty("--ns-down", `${down}px`); }
    };
    fit();
    const off = onIsland(fit), t = window.setTimeout(fit, 700);   // once more when the opening has settled
    window.addEventListener("resize", fit);
    return () => { off(); window.clearTimeout(t); window.removeEventListener("resize", fit); };
  }, [ref]);
}

function Foot({ id }: { id: string }) {
  const again = useNotSaved(id);
  return again ? <p className="ns-notsaved" role="alert"><b>{SW.notSaved}</b><button type="button" onClick={() => { inRow(id); again(); }}>{SW.again}</button></p> : null;
}

export function Settings200({ ref, ask, at, ctx, controls, preview, narrow, onGo, onClose, onAt }: {
  ref: Ref<Inner>; /** What opened Settings, or a door into it while it is open. */ ask: { group: GroupId; jump: string | null; home: boolean; n: number }; at: GroupId;
  ctx: Ctx; controls: Controls; preview: Preview; narrow: boolean; onGo: (go: Go, e: SetEntry) => void; onClose: () => void; onAt: (g: GroupId) => void;
}) {
  const places = useMemo(() => placesFor(ctx, narrow ? 44 : 30), [ctx, narrow]);
  const [view, setView] = useState<View>(() => (ask.home ? (narrow ? "home" : "tasks") : OLD_DOOR[at].place));
  const [q, setQ] = useState(""), [all, setAll] = useState(false), [more, setMore] = useState<Set<View>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set()), [shut, setShut] = useState<Set<string>>(() => new Set());
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null), [sec, setSec] = useState<{ id: string; n: number } | null>(null), [seen, setSeen] = useState<string | null>(null);
  const [done, setDone] = useState<(Changed & { at: number }) | null>(null);
  const root = useRef<HTMLDivElement>(null), side = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const waits = macUpdateBadge(useMacUpdate()) === "update";   // the Mac says a new version is there
  const now = useNow(), searching = q.trim().length > 0;
  useClear(side); useClear(page);
  useEffect(() => watchSaves(), []);
  useEffect(() => () => inRow(""), []);

  // ---------- going somewhere ----------
  const go = (v: View, section?: string) => { setQ(""); setAll(false); setFlash(null); setDone(null); setView(v); setSec(section ? { id: section, n: Date.now() } : null); if (v !== "home" && v !== "changed") onAt(OLD_OF[v]); };
  const land = (id: string) => {
    const row = rowOf(id), spot = spotOf(id);
    if (!spot) return;
    setQ(""); setAll(false); setDone(null); setSec(null); setView(spot.place); onAt(OLD_OF[spot.place]);
    if (spot.rare) setMore((m) => new Set(m).add(spot.place));
    setExpanded((x) => new Set(x).add(row)); setShut((x) => { const n = new Set(x); n.delete(row); return n; });
    setFlash({ id: row, n: Date.now() });
  };
  // A screen of its own (the gym, Security, the sleep screen, focus modes): Settings steps aside. The gym's settings then come to the right heading.
  const leave = (g: Go, e: SetEntry) => {
    onGo(g, e);
    const h = g === "fitness" ? GYM_AT[e.id] : undefined;
    if (!h) return;
    let n = 0;
    const t = window.setInterval(() => { const el = document.getElementById(h); if (el || ++n > 40) window.clearInterval(t); el?.scrollIntoView({ block: "start", behavior: reduced() ? "auto" : "smooth" }); }, 100);
  };
  const jump = (e: SetEntry) => { const g = e.go ?? entryOf(rowOf(e.id))?.go; if (g) leave(g, e); else { sfx.click(); land(e.id); } };
  const first = useRef(true);
  useEffect(() => {
    if (first.current && !ask.jump && ask.home) { first.current = false; return; }
    first.current = false;
    if (ask.jump) { land(ask.jump); return; }
    if (ask.home) { go(narrow ? "home" : "tasks"); return; }
    const d = OLD_DOOR[ask.group];
    if (d.row && visibleTo(entryOf(d.row)!, ctx)) land(d.row); else go(d.place, d.section);
  }, [ask.n]); // eslint-disable-line react-hooks/exhaustive-deps
  useImperativeHandle(ref, () => ({
    back(fromEsc) {
      if (fromEsc && q) { setQ(""); search.current?.focus(); return true; }
      if (narrow && (view !== "home" || q)) { sfx.hover(); go("home"); return true; }
      return false;
    },
    find() { if (narrow && view !== "home") go("home"); window.setTimeout(() => { search.current?.focus({ preventScroll: true }); search.current?.select(); }, 0); },
  }));

  // ---------- where the page is ----------
  useLayoutEffect(() => { if (!flash && !sec) scroll.current?.scrollTo({ top: 0 }); }, [view, searching]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!flash && !sec) return;
    const t = window.setTimeout(() => {
      const el = scroll.current?.querySelector<HTMLElement>(flash ? `[data-set="${CSS.escape(flash.id)}"]` : `[data-sec="${sec!.id}"]`);
      el?.scrollIntoView({ block: flash ? "center" : "start", behavior: reduced() ? "auto" : "smooth" });
      if (flash) el?.querySelector<HTMLElement>(".gs-set-c button, .gs-set-c select, .gs-set-c input, .gs-set-x")?.focus({ preventScroll: true });
    }, 40), off = window.setTimeout(() => { setFlash((f) => (f && flash && f.n === flash.n ? null : f)); setSec((x) => (x && sec && x.n === sec.n ? null : x)); }, 2200);
    return () => { window.clearTimeout(t); window.clearTimeout(off); };
  }, [flash, sec, view]);
  // The section in sight, marked in the groups on the left.
  useEffect(() => {
    const el = scroll.current;
    if (!el || narrow) return;
    let raf = 0;
    const look = () => { raf = 0; const top = el.getBoundingClientRect().top + 90, heads = [...el.querySelectorAll<HTMLElement>("[data-sec]")]; let id = heads[0]?.dataset.sec ?? null;
      if (el.scrollTop > 4) for (const h of heads) if (h.getBoundingClientRect().top <= top) id = h.dataset.sec!;
      if (heads.length && el.scrollTop > 4 && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) id = heads[heads.length - 1].dataset.sec!;
      setSeen(id); };
    const on = () => { if (!raf) raf = requestAnimationFrame(look); };
    look(); el.addEventListener("scroll", on, { passive: true });
    return () => { el.removeEventListener("scroll", on); if (raf) cancelAnimationFrame(raf); };
  }, [view, searching, narrow, more]);

  // ---------- changed by the person ----------
  const changed = useMemo(() => ALL.filter((e) => BACK[e.id] && visibleTo(e, ctx)).map((e) => changeOf(e.id, now)).filter((c): c is Changed => !!c && knownHere(c.back))
    .sort((a, b) => (spotOf(a.id)?.n ?? 0) - (spotOf(b.id)?.n ?? 0)), [now, ctx]);
  const isChanged = useMemo(() => new Map(changed.map((c) => [c.id, c])), [changed]);
  const putBack = (c: Changed) => { sfx.click(); inRow(c.id); send(c.back); setDone({ ...c, at: Date.now() }); };
  const undo = () => { if (!done) return; sfx.click(); inRow(done.id); send(undoOf(done, now)); setDone(null); };
  useEffect(() => { if (!done || view === "changed") return; const t = window.setTimeout(() => setDone(null), 12_000); return () => window.clearTimeout(t); }, [done, view]);

  /** Where a setting stands, in words. */
  const whereOf = (id: string) => { const s = spotOf(id)!, sec = sectionOf(s); return `${placeById(s.place).label}, ${ctx.where === "phone" && sec.phone ? sec.phone[0] : sec.label}`; };

  // ---------- one row ----------
  const table = useMemo<Controls>(() => ({ ...controls, ...SLEEP_CONTROLS, dnd: DndRow }), [controls]);
  const inFind = searching, SHOWN = narrow ? 5 : 7;
  const answer = useMemo(() => (searching ? findSettings(q, ctx) : null), [q, ctx, searching]);
  // Pieces of one control that has no part of its own to show stand once, under the name that fits best.
  const hits = useMemo(() => { const used = new Set<string>(); return (answer?.hits ?? []).filter(({ e }) => { const own = table[e.id] ? e.id : e.go && !table[rowOf(e.id)] ? e.id : rowOf(e.id); if (used.has(own)) return false; used.add(own); return true; }).map((h) => h.e.id); }, [answer, table]);
  /** The best answer stands open, ready to use; the others show what they are set to. */
  const best = inFind && hits[0] ? rowOf(hits[0]) : null;
  const open = (id: string) => (inFind ? id === best : STAYS_OPEN.has(id));
  const rowCtx = useMemo<RowCtx>(() => ({
    expanded, flash, jump,
    toggle: (id) => { const flip = (s: Set<string>) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }; if (open(id) || shut.has(id)) { setShut(flip); setExpanded((x) => { const n = new Set(x); n.delete(id); return n; }); } else setExpanded(flip); },
    calm: {
      folds: (id) => (open(id) ? shut.has(id) && !expanded.has(id) : true),
      mark: (id) => { const c = isChanged.get(id); return c && !inFind ? <button type="button" className="ns-back" onClick={(e) => { e.stopPropagation(); putBack(c); }} aria-label={`${SW.changed}. ${SW.putBack}: ${c.came}`} title={`${SW.putBack}: ${c.came}`}><Ico d={UNDO_D} size={14} /></button> : null; },
      value: (id) => { const from = VALUE_FROM[id] ?? id, b = BACK[from], v = b?.now(now); return b && v !== undefined && b.came(now) !== undefined ? <em className="ns-value">{b.say(v as never, now)}</em> : null; },
      foot: (id) => <Foot id={id} />,
    },
  }), [expanded, shut, flash, isChanged, now, inFind, best]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A setting as a row: its own control, or the control it is inside, under its own name. */
  const row = (id: string, key = id): ReactNode => {
    const own = table[id] || spotOf(id) && rowOf(id) === id ? id : rowOf(id), C = table[own] ?? DefaultRow, e = entryOf(own)!, me = entryOf(id)!;
    return <C key={key} e={own === id ? e : { ...e, name: me.name, line: me.line, ...(table[own] ? {} : { id, go: me.go ?? e.go }) }} preview={preview} />;
  };
  const sections = (list: ReturnType<typeof pageOf>["sections"], rare = false) => list.map((s) => (
    <section key={s.id} className={`ns-sec${sec?.id === s.id ? " lit" : ""}`} aria-label={s.label} {...(rare ? {} : { "data-sec": s.id })}>
      <h4>{s.label}</h4><div className="ns-rows">{s.rows.map((e) => row(e.id))}</div>
    </section>));

  const pg = view !== "home" && view !== "changed" ? pageOf(view, ctx) : null, rareCount = pg ? pg.rare.reduce((n, s) => n + s.rows.length, 0) : 0;
  const moreOpen = more.has(view);
  // The version is the door to the updates: the shortest way there (the developer, 12 Nov 2026: the update check is the first thing people find).
  const version = <div className="ns-ver"><button type="button" onClick={() => { sfx.hover(); go("safe", "update"); }}><b>{appName()} {__MASTER_VERSION__.name}{__MASTER_VERSION__.keyword ? ` ${__MASTER_VERSION__.keyword}` : ""}</b><span>{waits ? SW.waits : SW.updates}</span></button><WhatsNewButton /><CinceeCredit /></div>;
  const field = (
    <label className="ns-find">
      <Ico d={FIND_D} size={18} />
      <input ref={search} type="search" value={q} placeholder={SW.search} aria-label={SW.search} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="none" enterKeyHint="search"
        onChange={(e) => { setQ(e.target.value); setAll(false); setFlash(null); setShut(new Set()); }}
        onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { e.preventDefault(); land(hits[0]); } else if (e.key === "ArrowDown") { e.preventDefault(); root.current?.querySelector<HTMLElement>(".ns-hit button, .ns-hit select, .ns-hit input")?.focus(); } }} />
      {q && <button type="button" className="ns-clear" onClick={() => { setQ(""); search.current?.focus(); }} aria-label={SW.clear}><Ico d={X_D} size={14} /></button>}
    </label>);
  const own = <div className={`ns-place ns-mine${!searching && view === "changed" ? " on" : ""}`}><button type="button" className="ns-go" aria-current={view === "changed" ? "page" : undefined} onClick={() => { sfx.hover(); go("changed"); }}><Ico d={UNDO_D} /><span><b>{SW.changed}</b></span><i>{changed.length}</i></button></div>;
  const nav = (
    <nav className="ns-nav" aria-label={SW.title}>
      {places.map(({ place, line, sections: ss }) => { const on = !searching && view === place.id; return (
        <div key={place.id} className={`ns-place${on ? " on" : ""}`}>
          <button type="button" className="ns-go" aria-current={on ? "page" : undefined} onClick={() => { sfx.hover(); go(place.id); }}><Ico d={place.icon} /><span><b>{place.label}</b>{(narrow || !on) && <em>{line}</em>}</span>{narrow && <Ico d="M9 6l6 6-6 6" size={16} />}</button>
          {on && !narrow && ss.length > 1 && <div className="ns-subs">{ss.map((s) => <button key={s.id} type="button" className={seen === s.id ? "on" : ""} onClick={() => { sfx.hover(); if (!pg?.sections.some((x) => x.id === s.id)) setMore((m) => new Set(m).add(view)); setSec({ id: s.id, n: Date.now() }); }}>{s.label}</button>)}</div>}
        </div>); })}
      {narrow && own}
    </nav>);

  // ---------- the pages ----------
  const found = (
    <div className="ns-in" key="found">
      {!hits.length ? (
        <div className="ns-none" role="status"><h3>{SW.none(q.trim())}</h3><p>{SW.tryThese}</p><div className="ns-try">{TRY.map((w) => <button key={w} type="button" onClick={() => { setQ(w); search.current?.focus(); }}>{w}</button>)}</div>
          <p>{SW.orLook}</p><div className="ns-try">{places.map(({ place }) => <button key={place.id} type="button" onClick={() => go(place.id)}>{place.label}</button>)}</div></div>
      ) : (<>
        {answer?.near && <p className="ns-near" role="status">{SW.near}</p>}
        <div className="ns-hits" role="list" aria-label={SW.search}>
          {hits.slice(0, all ? 40 : SHOWN).map((id) => { return (
            <div key={id} role="listitem" className="ns-hit" data-hit={id}>
              <button type="button" className="ns-where" onClick={() => { sfx.click(); land(id); }} title={SW.there}>{whereOf(id)}</button>
              {row(id)}
            </div>); })}
        </div>
        {!all && hits.length > SHOWN && <button type="button" className="ns-more" onClick={() => setAll(true)}>{SW.rest(Math.min(40, hits.length) - SHOWN)}<Ico d={DOWN_D} size={15} /></button>}
      </>)}
    </div>);
  const kept = useMemo(() => ALL.filter((e) => WHY[e.id] === "kept" && spotOf(e.id) && visibleTo(e, ctx)).map((e) => entryOf(e.id)!.name), [ctx]);
  // One just put back stays where it was, with Undo, until the page is left.
  const listed = useMemo(() => { const l = [...changed]; if (done && !l.some((c) => c.id === done.id)) l.push(done); return l.sort((a, b) => (spotOf(a.id)?.n ?? 0) - (spotOf(b.id)?.n ?? 0) || a.id.localeCompare(b.id)); }, [changed, done]);
  const mine = (
    <div className="ns-in" key="mine">
      {!narrow && <h3 className="ns-h">{SW.changed}</h3>}
      <p className="ns-say">{changed.length ? SW.changedLine(changed.length) : SW.changedNone}</p>
      {listed.length > 0 && <div className="ns-rows">{listed.map((c) => { const e = entryOf(c.id)!, back = done?.id === c.id && !isChanged.has(c.id); return (
        <div key={c.id} className="gs-set ns-mine-row" data-set={c.id}>
          <div className="gs-set-row"><div className="gs-set-t"><b>{e.name}</b><span>{back ? SW.isBack(c.came) : `${SW.now(c.now)} ${SW.came(c.came)}`}</span><button type="button" className="ns-where" onClick={() => land(c.id)} title={SW.there}>{whereOf(c.id)}</button></div>
            <div className="gs-set-c"><button type="button" className="ns-btn" onClick={() => (back ? undo() : putBack(c))}>{back ? SW.undo : SW.putBack}</button></div></div>
          <Foot id={c.id} />
        </div>); })}</div>}
      <section className="ns-sec ns-noway" aria-label={SW.noWay}><h4>{SW.noWay}</h4><p>{SW.noWayOwn}</p>{kept.length > 0 && <p>{SW.noWayKept(kept.join(", "))}</p>}</section>
    </div>);
  const body = searching ? found : view === "changed" ? mine : pg ? (
    <div className="ns-in" key={view} data-place={view}>
      {!narrow && <h3 className="ns-h">{placeById(view as PlaceId).label}</h3>}
      {sections(pg.sections)}
      {rareCount > 0 && <div className="ns-rare"><button type="button" className="ns-more" aria-expanded={moreOpen} onClick={() => { sfx.hover(); setMore((m) => { const n = new Set(m); if (n.has(view)) n.delete(view); else n.add(view); return n; }); }}>{moreOpen ? SW.less : SW.more(rareCount)}<Ico d={DOWN_D} size={15} /></button>
        {moreOpen && sections(pg.rare, true)}</div>}
    </div>) : null;
  const watchRow = (e: { target: EventTarget }) => { const id = (e.target as HTMLElement).closest?.<HTMLElement>("[data-set]")?.dataset.set; if (id) inRow(id); };
  const undoBar = done && view !== "changed" && !isChanged.has(done.id) ? <div className="ns-undo" role="status"><span>{entryOf(done.id)!.name}: {SW.isBack(done.came)}</span><button type="button" onClick={undo}>{SW.undo}</button></div> : null;
  const name = narrow && !searching ? (view === "home" ? SW.title : view === "changed" ? SW.changed : placeById(view).label) : SW.title, home = !narrow || view === "home" || searching;
  void groupById;
  return (
    <div ref={root} className={`cs-content ns${narrow ? " ns-narrow" : ""}`} onPointerDownCapture={watchRow} onFocusCapture={watchRow}
      // Leaving a box in here is not the end of typing for the list (views/TaskMap.tsx onBlur): Settings holds the keyboard until it closes, so Tab goes on from one control to the next.
      onFocus={(e) => e.stopPropagation()} onBlur={(e) => e.stopPropagation()}>
      <div ref={side} className="ns-side">
        <div className="ns-top">
          <button type="button" className="ns-x" onClick={() => { if (narrow && (view !== "home" || searching)) { sfx.hover(); go("home"); } else onClose(); }} aria-label={narrow && (view !== "home" || searching) ? SW.back : SW.close}><Ico d={narrow && (view !== "home" || searching) ? BACK_D : X_D} /></button>
          <h2>{name}</h2>
        </div>
        {home && field}
        {!narrow && nav}
        {!narrow && own}
        {!narrow && version}
      </div>
      <div ref={page} className="ns-page">
        <div ref={scroll} className="ns-scroll cs-scroll">
          <RowContext.Provider value={rowCtx}>{narrow && view === "home" && !searching ? <div className="ns-in">{nav}{version}</div> : body}</RowContext.Provider>
        </div>
        {undoBar}
      </div>
    </div>);
}
