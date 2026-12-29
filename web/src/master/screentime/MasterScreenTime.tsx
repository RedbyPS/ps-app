// The new Screen time (2.00): how long today, is that more or less than usual, what took most of it. The rest is one press away. It draws in the
// place of the old one (views/TaskMap.tsx ScreenTimePop): in the Mac's side pane, as a small card with "Keep on screen", and as a page on the
// phones. Every number of a day comes from one place (core/stday.ts). Counting and saving are not touched here.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { ScreenTimeDevice, Settings } from "../../core/model";
import { screenLines, screenTimeDays, settingsData, tabLayoutDoc } from "../../core/select";
import { HOUR, clipTimeline, joinLines, type Timeline } from "../../core/stline";
import { awayToday, compareNow, compareWhole, fewOf, openBreak, reasonAt, reasonsBefore, rowsOf, secsOf, todayView, usualDay, weekOf, type Compare, type Row } from "../../core/stday";
import { macStEmptyText, macStOff, macStOffText } from "../../core/screentime";
import { cleanLayout, emptyLayout } from "../../core/tablayout";
import { overdueZone } from "../../core/overdue";
import { resetMinOf } from "../../core/resetday";
import { appName } from "../../core/appname";
import { handDraft } from "../../core/drafts";
import { MASTER } from "../../gos/master/on";
import { MASTER_MAC, askPresence, askTimeline, masterPost, useAppIcons, usePresence, useMasterSettings, useTimeline } from "../../master";
import { askPhoneLine, usePhoneLine } from "../../stlive";
import { useVault } from "../../ui/kit";
import { sfx } from "../../ui/sfx";
import { ST_HERE, downloadScreenTime } from "../../views/ScreenTime";
import { StTimeline } from "../../views/StTimeline";
import { taskMapActions } from "../../views/TaskMap";
import { keptNow, onKept, paneKept } from "../mac/kept";
import { useInPane, setPane } from "../mac/store";
import { DEV, TW, minutes } from "./words";
import "./screentime.css";

const sv = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const KEEPS = 48;   // hours the Mac keeps of its own line (ps-mac ScreenTime.swift): yesterday until now is in it

function useMinute() {
  const [now, set] = useState(() => Date.now());
  useEffect(() => { let t = 0; const next = () => { t = window.setTimeout(() => { set(Date.now()); next(); }, 60_000 - (Date.now() % 60_000) + 40); }; next(); return () => window.clearTimeout(t); }, []);
  return now;
}

/** One device's today, and what it is held against. */
function useDay(dev: ScreenTimeDevice, looking: boolean) {
  const s = useVault(), st = settingsData(s), minute = useMinute();
  const days = useMemo(() => screenTimeDays(s, dev), [s, dev]), lines = useMemo(() => screenLines(s), [s]);
  const macLive = useTimeline(), phoneLive = usePhoneLine();
  const live = dev !== ST_HERE ? null : ST_HERE === "mac" ? macLive : phoneLive;
  const tz = overdueZone(st.tmHomeTz), atMin = resetMinOf(st);
  // A record or a line may be a little newer than the minute: never cut its last seconds off.
  const now = Math.max(minute, live?.now ?? 0);
  const saved = useMemo(() => (live ? null : joinLines(lines, dev, now - 24 * HOUR, now)), [live, lines, dev, now]);
  const tl = live ?? saved;
  const long = useRef<{ dev: ScreenTimeDevice; tl: Timeline } | null>(null);
  if (live && live.now - live.from > 25 * HOUR) long.current = { dev, tl: live };
  const past = long.current?.dev === dev ? long.current.tl : null;
  const view = useMemo(() => todayView({ device: dev, days, tl, now, tz, atMin }), [dev, days, tl, now, tz, atMin]);
  const than = useMemo(() => (looking ? compareNow({ device: dev, view, days, tl, past, saved: !live, now, tz, atMin }) : null), [looking, dev, view, days, tl, past, live, now, tz, atMin]);
  return { s, st, days, live, tl, view, than, now, tz };
}

const cmpText = (view: { secs: number }, than: Compare | null, usual: number | null) => (than ? TW.than(than) : usual !== null && view.secs > usual + 300 ? TW.past : "");
function Total({ min, some }: { min: number; some: boolean }) {
  const h = Math.floor(min / 60);
  if (min < 1) return <b className="sx-n">{minutes(0, some)}</b>;
  return <b className="sx-n num">{h > 0 && <>{h}<i>h</i></>}{h > 0 && min % 60 > 0 && " "}{(h < 1 || min % 60 > 0) && <>{min % 60}<i>m</i></>}</b>;
}
function Sign({ id, name, icons }: { id: string; name: string; icons: Record<string, string> }) {
  return icons[id] ? <img className="sx-ic" src={icons[id]} alt="" width={28} height={28} draggable={false} /> : <span className="sx-ic sx-letter" aria-hidden="true">{[...name][0]?.toUpperCase()}</span>;
}

export interface PopState { openHere: boolean; setOpen: Dispatch<SetStateAction<boolean>>; t: MutableRefObject<number> }

export function MasterScreenTime({ openHere, setOpen, t }: PopState) {
  const [dev, setDev] = useState<ScreenTimeDevice>(ST_HERE);
  const inPane = useInPane("screentime"), open = openHere || inPane;
  const mine = useDay(ST_HERE, open);
  const kept = useSyncExternalStore(onKept, keptNow), doc = tabLayoutDoc(mine.s);
  const mini = useMemo(() => !MASTER && paneKept(kept, doc ? cleanLayout(doc.data) : emptyLayout(), "screentime"), [kept, doc]);
  const masterSet = useMasterSettings(), off = macStOff(MASTER_MAC && ST_HERE === "mac", masterSet?.screenTime);
  useEffect(() => { if (MASTER_MAC && ST_HERE === "mac") masterPost({ type: "psSettings:get" }); }, []);
  const ask = () => { askPresence(); askTimeline(KEEPS); askPhoneLine(); if (MASTER_MAC) masterPost({ type: "psSettings:get" }); };
  // Asked when it opens, and again every ten minutes while it is to be seen.
  const looking = open || mini, tenth = Math.floor(mine.now / 600_000);
  useEffect(() => { if (looking) ask(); }, [looking, tenth]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) setDev(ST_HERE); }, [open]);
  const shownAt = useRef(0), GOS_UI = import.meta.env.MODE === "gos";
  // The phones: back closes it.
  useEffect(() => {
    if (!MASTER || !open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); setOpen(false); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open, setOpen]);
  const hover = !MASTER && !mini;   // a button someone placed themselves (Edit pages) still opens under the mouse
  const show = () => { if (!hover) return; window.clearTimeout(t.current); if (!open) { shownAt.current = Date.now(); sfx.hover(); setOpen(true); } };
  const hide = () => { if (!hover) return; window.clearTimeout(t.current); t.current = window.setTimeout(() => setOpen(false), 220); };
  const { min } = rowsOf(mine.view.apps), chip = mine.view.secs ? minutes(min) : off ? "Off" : "0m";
  const press = () => { if (GOS_UI && Date.now() - shownAt.current < 600) return; if (mini) { sfx.click(); setPane("screentime"); return; } setOpen((v) => !v); };
  return (
    <div className={`tm-pop-wrap tm-st sx-wrap${open ? " open" : ""}${mini ? " sx-kept" : ""}`} onMouseEnter={show} onMouseLeave={hide} onMouseDown={(e) => e.stopPropagation()}>
      <button type="button" className={`tm-pill-btn tm-st-btn${open ? " on" : ""}`} onClick={press} aria-expanded={open} aria-label={`${TW.title}: ${chip}`} title={TW.title} hidden={mini}>
        <svg {...sv} width={16} height={16}>{ST_HERE === "gos" ? <><rect x="7" y="2.5" width="10" height="19" rx="2.2" /><path d="M11 18.5h2" /></> : <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>}</svg>
        <span className="tm-st-v num">{chip}</span>
      </button>
      {mini && <Mini d={mine} onOpen={press} />}
      {open && (
        <div className={`tm-pop tm-st-pop sx${MASTER ? " sx-page" : ""}`} role="dialog" aria-label={TW.title}>
          {MASTER && <header className="sx-h"><h1>{TW.title}</h1><button type="button" className="sx-x" aria-label={TW.close} onClick={() => setOpen(false)}><svg {...sv} strokeWidth={2.2}><path d="M6 6l12 12M18 6L6 18" /></svg></button></header>}
          <Day key={dev} dev={dev} off={off && dev === "mac"} pick={(d) => { sfx.click(); setDev(d); }} />
        </div>
      )}
    </div>
  );
}

/** "Keep on screen": the number, one line, and the three that took most. A click opens the rest. */
function Mini({ d, onOpen }: { d: ReturnType<typeof useDay>; onOpen: () => void }) {
  const { rows, min } = rowsOf(d.view.apps), icons = useAppIcons(rows.slice(0, 3).map((r) => r.id));
  return (
    <button type="button" className="sx sx-mini" onClick={onOpen} aria-label={TW.open}>
      <span className="sx-cap">{TW.kept}{sinceText(d.view.start, d.view.midnight, d.now)}</span>
      <Total min={min} some={d.view.secs > 0} />
      {rows.slice(0, 3).map((r) => <span key={r.id} className="sx-mini-r"><Sign id={r.id} name={r.name} icons={icons} /><span>{r.name}</span><b className="num">{minutes(r.min)}</b></span>)}
    </button>
  );
}

/** Said when it is not plain: his day starts at another time than midnight, or it is still night. */
function sinceText(start: number, midnight: boolean | undefined, now: number) {
  const d = new Date(start), zero = d.getHours() === 0 && d.getMinutes() === 0;
  return !zero ? TW.since(clock(start)) : midnight || new Date(now).getHours() < 6 ? TW.since(TW.midnight) : "";
}

function Day({ dev, off, pick }: { dev: ScreenTimeDevice; off: boolean; pick: (d: ScreenTimeDevice) => void }) {
  const d = useDay(dev, true), { days, view, st, now } = d, isMac = dev === "mac";
  const [other, setOther] = useState<string | null>(null);      // another day of the week
  const [all, setAll] = useState(false), [line, setLine] = useState(false), [week, setWeek] = useState(false), [hit, setHit] = useState<string | null>(null);
  const masterSet = useMasterSettings();
  const apps = other ? days.get(other)?.data.apps ?? [] : view.apps, secs = secsOf(apps);
  const { rows, min } = useMemo(() => rowsOf(apps), [apps]), { top, rest } = fewOf(rows), list = all || !rest ? rows : top;
  const icons = useAppIcons(isMac ? [...rows.slice(0, 30).map((r) => r.id), ...(line ? d.tl?.apps.map((a) => a.id) ?? [] : [])] : []);
  const usual = useMemo(() => usualDay(days, view.day), [days, view.day]);
  const wide = compareWhole(secs, usual), first = other ? (wide && secs ? TW.thanUsual(wide) : "") : cmpText(view, d.than, usual);
  const day = other ? new Date(other + "T12:00").toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }) : "";
  const newest = d.live ? 0 : Date.parse(days.get(view.day)?.data.updatedAt ?? "") || d.tl?.upTo || 0;
  const go = (id: string) => { if (other) return; sfx.click(); const same = hit === id && line; setHit(same ? null : id); setLine(true); };
  return (
    <div className="sx-day">
      <div className="sx-top">
        <span className="sx-cap">{other ? TW.on(day, DEV[dev]) : <>{TW.today(DEV[dev])}{sinceText(view.start, view.midnight, now)}</>}</span>
        <div className="sx-dev" role="radiogroup" aria-label={TW.which}>
          {(["mac", "gos"] as const).map((x) => <button key={x} type="button" role="radio" aria-checked={dev === x} onClick={() => { if (x !== dev) pick(x); }}>{x === "mac" ? TW.mac : TW.phone}</button>)}
        </div>
      </div>
      <Total min={min} some={secs > 0} />
      {rows.length > 0 && <p className="sx-say">{[first, TW.most(rows[0].name, rows[0].part)].filter(Boolean).join(" ")}</p>}
      {other && <button type="button" className="sx-link" onClick={() => { sfx.click(); setOther(null); }}>{TW.backToday}</button>}

      {rows.length > 0 ? (
        <ul className="sx-apps">
          {list.map((r) => <AppRow key={r.id} r={r} icons={icons} on={!other && line && hit === r.id} press={other || !d.tl ? undefined : () => go(r.id)} />)}
          {rest && <li><button type="button" className="sx-row sx-rest" aria-expanded={all} onClick={() => { sfx.click(); setAll(!all); }}><span>{all ? TW.fewer : TW.rest(rest.n)}</span>{!all && <b className="num">{minutes(rest.min)}</b>}<Chev open={all} /></button></li>}
        </ul>
      ) : off ? (
        <div className="sx-note"><p>{macStOffText(appName())}</p><button type="button" className="sx-btn" onClick={() => { sfx.click(); masterPost({ type: "psSettings:screenTime", on: true }); }}>{TW.turnOn}</button></div>
      ) : <p className="sx-note">{other ? TW.noneDay : isMac ? (MASTER_MAC && ST_HERE === "mac" ? macStEmptyText(masterSet?.screenTime, appName()) : TW.none(DEV.mac)) : `${TW.none(DEV.gos)} ${TW.phoneHow}`}</p>}

      {isMac && !other && <Away st={st} start={view.start} />}

      <div className="sx-mores">
        {!other && <>
          <button type="button" className="sx-row sx-more" aria-expanded={line} onClick={() => { sfx.click(); setLine(!line); setHit(null); }}><span>{TW.line}</span><Chev open={line} /></button>
          {line && <Line d={d} dev={dev} icons={icons} hit={rows.find((r) => r.id === hit) ?? null} clear={() => setHit(null)} />}
        </>}
        <button type="button" className="sx-row sx-more" aria-expanded={week} onClick={() => { sfx.click(); setWeek(!week); }}><span>{TW.days}</span><Chev open={week} /></button>
        {week && <Week d={d} usual={usual} sel={other ?? view.day} pick={(k) => { sfx.click(); setOther(k === view.day ? null : k); setAll(false); }} />}
        {secs > 0 && <button type="button" className="sx-row sx-more" onClick={() => { sfx.click(); downloadScreenTime(dev, other ?? view.day, apps); }}><span>{TW.save}</span><svg {...sv}><path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4" /></svg></button>}
      </div>
      <p className="sx-foot">{newest > 0 && now - newest > 3 * 60_000 && !other ? `${TW.sent(DEV[dev], clock(newest))} ` : ""}{TW.counted(DEV[dev])}</p>
    </div>
  );
}

const Chev = ({ open }: { open: boolean }) => <svg {...sv} className={`sx-chev${open ? " open" : ""}`}><path d="M6 9.5l6 6 6-6" /></svg>;
function AppRow({ r, icons, on, press }: { r: Row; icons: Record<string, string>; on: boolean; press?: () => void }) {
  const inside = <><Sign id={r.id} name={r.name} icons={icons} /><span className="sx-app"><span className="sx-app-n">{r.name}</span><b className="num">{minutes(r.min)}</b><i className="sx-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.max(.006, r.part)})` }} /></i></span></>;
  const tip = r.name.length > 26 ? r.name : undefined;   // only what may be cut short
  return <li>{press ? <button type="button" className={`sx-row${on ? " on" : ""}`} aria-pressed={on} title={tip} onClick={press}>{inside}</button> : <span className="sx-row" title={tip}>{inside}</span>}</li>;
}

/** The last break, asked about in one line. One press answers it with a reason used before. */
const later = new Set<number>();   // "Not now", until the app starts again
function useLast(): [number, number] | null {
  const p = usePresence();
  return useMemo(() => (p.lastOn && p.back ? [Date.parse(p.lastOn), Date.parse(p.back)] : null), [p.lastOn, p.back]);
}
function useReasons(st: Settings) {
  const log = st.awayLog ?? [], saved = st.awayReasons ?? [];
  const set = (g: [number, number], reason: string) => {
    const s = Math.round(g[0] / 1000), e = Math.round(g[1] / 1000), at = (x: { s: number }) => Math.abs(x.s - s) < 90, back = log.find(at)?.back;   // the AFK timer's first input stays with the break
    void taskMapActions.away({ awayLog: [...log.filter((x) => !at(x)), ...(reason ? [{ s, e, reason, ...(back ? { back } : {}) }] : [])].slice(-500) });
  };
  const keep = (r: string) => { if (!saved.some((x) => x.toLowerCase() === r.toLowerCase())) void handDraft({ k: "reason", text: r }); };
  return { log, saved, set, keep, drop: (r: string) => void taskMapActions.away({ awayReasons: saved.filter((x) => x !== r) }) };
}
function Away({ st, start }: { st: Settings; start: number }) {
  const last = useLast(), R = useReasons(st), [said, setSaid] = useState<{ g: [number, number]; r: string } | null>(null), [, redraw] = useState(0);
  useEffect(() => { if (!said) return; const t = window.setTimeout(() => setSaid(null), 8000); return () => window.clearTimeout(t); }, [said]);
  const gap = openBreak(last, R.log, start);
  if (said) return <p className="sx-away sx-said" role="status">{TW.saved(said.r)} <button type="button" className="sx-link" onClick={() => { sfx.click(); R.set(said.g, ""); setSaid(null); }}>{TW.undo}</button></p>;
  if (!gap || later.has(gap[0])) return null;
  return (
    <div className="sx-away">
      <p>{TW.away(minutes(Math.round((gap[1] - gap[0]) / 60_000)), clock(gap[1]))}<button type="button" className="sx-x sx-later" aria-label={TW.notNow} title={TW.notNow} onClick={() => { later.add(gap[0]); redraw((n) => n + 1); }}><svg {...sv} width={15} height={15}><path d="M6 6l12 12M18 6L6 18" /></svg></button></p>
      <Reasons R={R} few onPick={(r, keep) => { sfx.drop(); R.set(gap, r); if (keep) R.keep(r); setSaid({ g: gap, r }); }} />
    </div>
  );
}
function Reasons({ R, few, now, onPick }: { R: ReturnType<typeof useReasons>; few?: boolean; now?: string; onPick: (r: string, keep: boolean) => void }) {
  const [more, setMore] = useState(!few), [text, setText] = useState(""), known = reasonsBefore(R.log, R.saved), list = more ? known : known.slice(0, 3);
  const use = (keep: boolean) => { const v = text.trim().slice(0, 40); if (v) { onPick(v, keep); setText(""); } };
  return (
    <div className="sx-why">
      {list.map((r) => <span key={r} className="sx-chip-w"><button type="button" className="sx-chip" aria-pressed={now === r} onClick={() => onPick(r, false)}>{r}</button>
        {more && R.saved.includes(r) && <button type="button" className="sx-chip-x" aria-label={TW.drop(r)} title={TW.drop(r)} onClick={() => R.drop(r)}><svg {...sv} width={13} height={13}><path d="M6 6l12 12M18 6L6 18" /></svg></button>}</span>)}
      {!more && <button type="button" className="sx-chip sx-quiet" onClick={() => { sfx.click(); setMore(true); }}>{TW.other}</button>}
      {more && <form className="sx-type" onSubmit={(e) => { e.preventDefault(); use(false); }}>
        <input value={text} maxLength={40} autoFocus={few} placeholder={TW.type} aria-label={TW.type} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && text) { e.preventDefault(); e.stopPropagation(); setText(""); } }} />
        {text.trim() && <><button type="submit" className="sx-chip">{TW.once}</button><button type="button" className="sx-chip" onClick={() => use(true)}>{TW.keep}</button></>}
      </form>}
    </div>
  );
}

/** The day as a line, in one colour: on, or away. An app pressed above stands out in it. */
function Line({ d, dev, icons, hit, clear }: { d: ReturnType<typeof useDay>; dev: ScreenTimeDevice; icons: Record<string, string>; hit: Row | null; clear: () => void }) {
  const isMac = dev === "mac", { st, view, now } = d, R = useReasons(st), last = useLast(), hours = st.tmStHours ?? 24;
  const [range, setRange] = useState<"today" | "hours">("today"), [picked, setPicked] = useState<[number, number] | null>(null);
  const tl = useMemo(() => {
    if (!d.tl) return null;
    const from = Math.max(d.tl.from, range === "today" ? view.start : d.tl.now - hours * HOUR);
    return clipTimeline(d.tl, Math.max(1, (d.tl.now - from) / HOUR));
  }, [d.tl, range, hours, view.start]);
  const own = last && last[1] >= view.start ? last : null, gap = picked ?? own, reason = gap ? reasonAt(R.log, gap[0]) : undefined, away = isMac ? awayToday(R.log, view.start, now) : [];
  if (!tl) return <p className="sx-note">{isMac ? TW.noLineMac : TW.noLinePhone}</p>;
  return (
    <div className="sx-line">
      <div className="sx-line-h">
        {hit ? <span className="sx-line-t">{TW.onLine(hit.name, minutes(hit.min))}</span> : <span className="sx-line-t sx-dim">{TW.tapApp}{isMac ? ` ${TW.tapGap}` : ""}</span>}
        {hit && <button type="button" className="sx-link" onClick={() => { sfx.click(); clear(); }}>{TW.all}</button>}
      </div>
      <div className="sx-dev sx-range" role="radiogroup">
        {(["today", "hours"] as const).map((x) => <button key={x} type="button" role="radio" aria-checked={range === x} onClick={() => { sfx.click(); setRange(x); }}>{x === "today" ? TW.rangeToday : TW.range(hours)}</button>)}
      </div>
      <StTimeline key={range} tl={tl} icons={icons} device={dev} plain={{ hit: hit?.id ?? null }} reasonOf={isMac ? (s) => reasonAt(R.log, s) : () => undefined} onPickAway={isMac ? setPicked : undefined} />
      {isMac && gap && (
        <div className="sx-away sx-in">
          <p><span>{TW.awayFrom(clock(gap[0]), clock(gap[1]), minutes(Math.round((gap[1] - gap[0]) / 60_000)))}{reason ? ` ${TW.because(reason)}` : ""}</span>{!picked && <button type="button" className="sx-link" onClick={() => { sfx.click(); setPicked(gap); }}>{reason ? TW.change : TW.sayWhy}</button>}</p>
          {picked && <Reasons key={gap[0]} R={R} now={reason} onPick={(r, keep) => { sfx.drop(); R.set(gap, r); if (keep) R.keep(r); }} />}
        </div>
      )}
      {away.length > 0 && <p className="sx-dim sx-sum">{TW.awayToday}: {away.map(([r, secs]) => `${r} ${minutes(Math.round(secs / 60))}`).join(", ")}</p>}
    </div>
  );
}

/** Seven days. One colour: the day shown above is lit. The thin line is a usual whole day. */
function Week({ d, usual, sel, pick }: { d: ReturnType<typeof useDay>; usual: number | null; sel: string; pick: (day: string) => void }) {
  const week = weekOf(d.days, d.view), max = Math.max(...week.map((w) => w.secs), usual ?? 0, 3600);
  const from0 = new Date(d.view.start).getHours() !== 0 || new Date(d.view.start).getMinutes() !== 0;
  return (
    <div className="sx-week">
      <div className="sx-week-b">
        {usual !== null && <i className="sx-usual" style={{ bottom: `${(usual / max) * 100}%` }} aria-hidden="true" />}
        {week.map((w) => { const at = new Date(w.day + "T12:00"), t = minutes(Math.floor(w.secs / 60), w.secs > 0); return (
          <button key={w.day} type="button" className="sx-wd" aria-pressed={sel === w.day} title={t} aria-label={`${at.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}: ${t}`} onClick={() => pick(w.day)}>
            <i style={{ transform: `scaleY(${w.secs ? Math.max(.02, w.secs / max) : 0})` }} /></button>); })}
      </div>
      <div className="sx-week-l" aria-hidden="true">{week.map((w) => <span key={w.day} className={sel === w.day ? "on" : ""}>{new Date(w.day + "T12:00").toLocaleDateString(undefined, { weekday: "short" })}</span>)}</div>
      <p className="sx-dim">{[usual !== null ? TW.usual(minutes(Math.round(usual / 60))) + "." : "", from0 ? TW.midnightDays : ""].filter(Boolean).join(" ")}</p>
    </div>
  );
}
