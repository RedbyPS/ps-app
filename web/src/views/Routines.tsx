import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { calRefreshIfStale } from "../calrefresh";
import { addGoogleMapEvent } from "../core/google-map-event";
import { productivityOn } from "../core/productivity";
import { workingIdsOf } from "../core/model";
import { cleanEst } from "../core/timeest";
import { calStatus } from "../core/calstatus";
import { dndMutes } from "../core/dnd";
import { shortHash } from "../core/meetalerts";
import { blockOnDay, cleanRoutineOp, mapAvailability, mapColumns, mapFormCopy, mapOccurrences, routineDay, routineDayStart, routineEditAllowed, routineOccurrences, routineWeekday, shiftRoutineDay, unnamedTutors, upcomingRoutines, visibleRoutineBlocks, type GoogleMapCopy, type RoutineBlock, type RoutineOp } from "../core/routines";
import { ROUTINE_WIDGET_EFFECTS, routineWidgetAppearance, type RoutineWidgetAppearance } from "../core/routineappearance";
import { settingsData, todos } from "../core/select";
import { wall } from "../core/tz";
import { vaultStore, type Snapshot } from "../core/vault";
import { masterInOverlay, masterPost, masterSleepAccountNow } from "../master";
import { markRoutine, noticesFor, routineSources, routineZone, saveRoutine, seenRoutine, startMapBlock } from "../routinewatch";
import { Icon, useVault } from "../ui/kit";
import { sfx } from "../ui/sfx";
import { useLpAsleep } from "../lowpower";
import { FxLayer, SwatchPicker } from "./LookFx";
import { saveLookFx } from "./IslandFxRows";
import { BOLT_COLOURS, BOLT_DEFAULT, TEXT_COLOURS, lookFx } from "../core/lookfx";
import { createPortal } from "react-dom";
import { DatePicker } from "./DatePicker";
import "./islandsettings.css";
import "./routines.css";

export const ROUTINE_MAP_EVENT = "master:open-routine-map";
export const openRoutineMap = (anchor?: HTMLElement) => window.dispatchEvent(new CustomEvent(ROUTINE_MAP_EVENT, { cancelable: true, detail: anchor }));

const accountOf = (s: Snapshot) => s.status === "unlocked" && s.role === "owner" ? (masterInOverlay() ? masterSleepAccountNow() : s.userId) : null;
async function apply(s: Snapshot, op: RoutineOp, account = accountOf(s)) {
  const value = cleanRoutineOp(op);
  const current = vaultStore.get();
  if (!account || account !== accountOf(current) || !value || !routineEditAllowed(settingsData(current), value)) throw new Error("Routine could not be saved.");
  if (masterInOverlay()) {
    const id = crypto.randomUUID();
    return new Promise<void>((resolve, reject) => {
      const finish = (ok: boolean) => {
        window.clearTimeout(timer);
        window.removeEventListener("master-routine-saved", receive);
        if (ok && masterSleepAccountNow() === account) resolve(); else reject(new Error("Routine could not be saved."));
      };
      const receive = (event: Event) => {
        const result = (event as CustomEvent<{ id: string; ok: boolean }>).detail;
        if (result.id === id) finish(result.ok);
      };
      const timer = window.setTimeout(() => finish(false), 15_000);
      window.addEventListener("master-routine-saved", receive);
      masterPost({ type: "looks", patch: { routineOp: { account, value, id } } });
    });
  }
  await saveRoutine(account, value);
}

function useRoutineClock(enabled: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") setNow(Date.now()); }, 15_000);
    const wake = () => setNow(Date.now());
    document.addEventListener("visibilitychange", wake);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", wake); };
  }, [enabled]);
  return now;
}

function leftText(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d${hours % 24 ? ` ${hours % 24}h` : ""}`;
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`;
}

function widgetSurface(look: RoutineWidgetAppearance, active: boolean) {
  // Master 1.87: a text colour (routineWidgetText) colours every word of the widget; none keeps 1.86's colours.
  const text = look.routineWidgetText ? { color: look.routineWidgetText, "--rt-ink": look.routineWidgetText } : {};
  return {
    "data-effect": look.routineWidgetEffect,
    "data-moving": active ? "yes" : "no",
    style: look.routineWidgetColour || look.routineWidgetText
      ? { ...(look.routineWidgetColour ? { "--rt-accent": look.routineWidgetColour, "--rt-ink": "var(--k-fg, #fff)" } : {}), ...text } as CSSProperties
      : undefined,
  };
}
/** Master 1.87: Rain, Snow and Lightning inside the widget (views/LookFx.tsx, the island's own drawing). */
function WidgetFx({ look, moving }: { look: RoutineWidgetAppearance; moving: boolean }) {
  const e = look.routineWidgetEffect;
  return e === "rain" || e === "snow" || e === "lightning"
    ? <FxLayer kind={e} bolt={look.routineWidgetBolt ?? BOLT_DEFAULT} moving={moving} ink={look.routineWidgetText ?? undefined} />
    : null;
}

function WidgetFace({ time, detail, following, slide }: { time: string; detail: string; following?: string; slide?: string }) {
  return <>
    <span className="rt-widget-head"><Icon name="cal" size={14} /> Routines <span aria-hidden="true">↗</span></span>
    <span className="rt-widget-time num" key={slide}>{time}</span>
    <span className="rt-widget-detail">{detail}</span>
    {following && <span className="rt-widget-follow">Next · {following}</span>}
  </>;
}

export function RoutinesWidget({ active }: { active: boolean }) {
  const s = useVault(), st = settingsData(s), account = accountOf(s), now = useRoutineClock(active);
  const backgroundsAsleep = useLpAsleep("backgrounds");
  useSyncExternalStore(calStatus.subscribe, calStatus.get);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [label, setLabel] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [pop, setPop] = useState<HTMLElement | null>(null);
  useEffect(() => { setDismissed(new Set()); setSaved(null); setLabel(""); setError(""); setPop(null); }, [account]);
  const hasLessons = Object.keys(st.routineLessons ?? {}).length > 0;
  useEffect(() => {
    if (!active || !s.red || !hasLessons || !account || account === "dev" || masterInOverlay() || document.documentElement.classList.contains("gos")) return;
    const check = () => { if (document.visibilityState !== "hidden") calRefreshIfStale(10 * 60_000); };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [active, account, hasLessons, s.red]);
  if (!account) return null;
  const tz = routineZone(st.tmHomeTz);
  const sources = routineSources(s);
  const blocks = visibleRoutineBlocks(st);
  const lessons = st.routineLessons ?? {};
  const upcoming = upcomingRoutines(blocks, lessons, sources, now);
  const current = upcoming.find((item) => item.start <= now);
  const next = upcoming.find((item) => item.start > now);
  const show = active && !st.privateMode && !dndMutes(st.dnd, "meetings", now, document.documentElement.classList.contains("gos") ? "phone" : "mac");
  const notices = show ? noticesFor(s, now) : [];
  const hidden = new Set(seenRoutine(account, "dismiss"));
  const notice = notices.find((n) => !hidden.has(n.id) && !dismissed.has(n.id));
  const tutors = unnamedTutors(sources, lessons, now);
  const tutor = show && !notice ? tutors.find((t) => !dismissed.has(t.key) && saved !== t.key) : undefined;
  const focus = notice?.id ?? tutor?.key;
  const dismiss = (id: string, keep: boolean) => {
    if (keep) markRoutine(account, "dismiss", id);
    setDismissed((old) => new Set(old).add(id)); setLabel(""); setError("");
    sfx.click();
  };
  const submit = async (key: string) => {
    if (saving) return;
    setSaving(true); setError("");
    try {
      await apply(s, { type: "label", key, label });
      setSaved(key); setLabel(""); sfx.drop();
    } catch { setError("Could not save the lesson name. Try again."); }
    finally { setSaving(false); }
  };

  const look = routineWidgetAppearance(st);
  return <div className="rt-widget-shell" onMouseDown={(e) => e.stopPropagation()}>
    <button type="button" className="rt-widget" {...widgetSurface(look, active && !backgroundsAsleep)}
      onClick={(e) => { sfx.click(); openRoutineMap(e.currentTarget); }} aria-label="Routines, open the Map"
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); sfx.click(); setPop(e.currentTarget); }}>
      <WidgetFx look={look} moving={active && !backgroundsAsleep} />
      <WidgetFace slide={current?.id ?? next?.id ?? "empty"}
        time={current ? leftText(current.end - now) : next ? leftText(next.start - now) : "Open Map"}
        detail={current ? `left in ${st.privateMode ? "your routine" : current.title}` : next ? `until ${st.privateMode ? "your next routine" : next.title}` : "Plan your next block"}
        following={current && next && !st.privateMode ? next.title : undefined} />
    </button>
    {focus && <div key={focus} className={`rt-notice${notice ? " warning" : ""}`} role={notice ? "alert" : "region"} aria-label={notice ? "Routine warning" : "Name a lesson"}>
      <span className="rt-notice-icon" aria-hidden="true">{notice ? "!" : "✦"}</span>
      <div>
        <strong>{notice?.title ?? "What type of lesson is this?"}</strong>
        <p>{notice?.detail ?? tutor?.title}</p>
        {tutor && <form onSubmit={(e) => { e.preventDefault(); void submit(tutor.key); }}>
          <input className="input" aria-label="Lesson name" required maxLength={72} placeholder="Spanish, Russian, psychology, or gym" value={label} onChange={(e) => setLabel(e.target.value)} />
          <div className="rt-actions"><button type="button" onClick={() => dismiss(tutor.key, false)}>Later</button><button type="submit" className="primary" disabled={!label.trim() || saving}>Save name</button></div>
          {error && <p role="alert">{error}</p>}
        </form>}
        {notice && <div className="rt-actions"><button type="button" onClick={(e) => openRoutineMap(e.currentTarget)}>Open Map</button><button type="button" onClick={() => dismiss(notice.id, true)}>Dismiss</button></div>}
      </div>
    </div>}
    {pop && <RoutineAppearancePop anchor={pop} vault={s} onClose={() => setPop(null)} />}
  </div>;
}

const WIDGET_COLOURS = ([
  ["#37A2F0", "Blue"], ["#A386FF", "Lilac"], ["#F06FAE", "Pink"],
  ["#53C8AA", "Mint"], ["#F1AD55", "Amber"], ["#F56D65", "Coral"],
] as const).map(([id, label]) => ({ id, label }));

export function RoutineWidgetSettings() {
  const vault = useVault();
  const account = accountOf(vault);
  return account ? <WidgetAppearanceForm key={account} vault={vault} /> : null;
}

/** The fields of the appearance, in the order they are compared and saved (each saved on its own, so an edit of one on
 *  another device merges with an edit of another here). */
const LOOK_KEYS = ["routineWidgetColour", "routineWidgetEffect", "routineWidgetText", "routineWidgetBolt"] as const;

function WidgetAppearanceForm({ vault, onSaved }: { vault: Snapshot; onSaved?: () => void }) {
  const savedLook = routineWidgetAppearance(settingsData(vault));
  const saved = { ...savedLook, routineWidgetText: savedLook.routineWidgetText ?? null, routineWidgetBolt: savedLook.routineWidgetBolt ?? BOLT_DEFAULT };
  const swatches = lookFx(settingsData(vault).lookFx).swatches;
  const [draft, setDraft] = useState<Partial<RoutineWidgetAppearance>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const backgroundsAsleep = useLpAsleep("backgrounds");
  const look = { ...saved, ...draft };
  const patch = Object.fromEntries(LOOK_KEYS.filter((k) => look[k] !== saved[k]).map((k) => [k, look[k]])) as Partial<RoutineWidgetAppearance>;
  const savedKey = LOOK_KEYS.map((k) => String(saved[k])).join("|");
  useEffect(() => setDraft((old) => {
    const next = { ...old };
    for (const k of LOOK_KEYS) if (k in next && next[k] === saved[k]) delete next[k];
    return Object.keys(next).length === Object.keys(old).length ? old : next;
  }), [savedKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (value: Partial<RoutineWidgetAppearance>) => { setDraft((old) => ({ ...old, ...value })); setError(false); };
  const save = async () => {
    setBusy(true); setError(false);
    try { await apply(vault, { type: "appearance", patch }); onSaved?.(); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  const fxOn = look.routineWidgetEffect === "rain" || look.routineWidgetEffect === "snow" || look.routineWidgetEffect === "lightning";
  return <div className="rt-appearance">
    <div className="rt-widget rt-widget-preview" {...widgetSurface(look, !backgroundsAsleep)} aria-label="Routines widget preview">
      {fxOn && <WidgetFx look={look} moving={!backgroundsAsleep} />}
      <WidgetFace time="12m" detail="until Focus block" />
    </div>
    <fieldset disabled={busy}>
      <legend>Widget colour</legend>
      <SwatchPicker label="Widget colour" value={look.routineWidgetColour} presets={WIDGET_COLOURS} saved={swatches} auto="Theme"
        onPick={(c) => pick({ routineWidgetColour: c ? c.toUpperCase() : null })} onSaved={saveLookFx} />
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Text colour</legend>
      <SwatchPicker label="Widget text colour" value={look.routineWidgetText} presets={TEXT_COLOURS} saved={swatches} auto="Theme"
        onPick={(c) => pick({ routineWidgetText: c })} onSaved={saveLookFx} />
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Effect</legend>
      <div className="rt-swatches">
        {ROUTINE_WIDGET_EFFECTS.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={look.routineWidgetEffect === id}
            onClick={() => pick({ routineWidgetEffect: id })}>{label}</button>
        ))}
      </div>
    </fieldset>
    {look.routineWidgetEffect === "lightning" && <fieldset disabled={busy}>
      <legend>Lightning colour</legend>
      <SwatchPicker label="Widget lightning colour" value={look.routineWidgetBolt} presets={BOLT_COLOURS} saved={swatches}
        onPick={(c) => { if (c) pick({ routineWidgetBolt: c }); }} onSaved={saveLookFx} />
    </fieldset>}
    {error && <p role="alert">Could not save the widget appearance. Try again.</p>}
    <button type="button" className="btn primary sm" disabled={busy || !Object.keys(patch).length}
      onClick={() => { void save(); }}>{busy ? "Saving…" : "Save appearance"}</button>
  </div>;
}

/** Master 1.87 (the developer): right click the Routines widget for its appearance, in a pop up styled like the island's settings
 *  window. Esc, the X or a click outside closes it; nothing is saved until Save appearance. */
function RoutineAppearancePop({ anchor, vault, onClose }: { anchor: HTMLElement; vault: Snapshot; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = () => {
      const a = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      const left = Math.max(12, Math.min(vw - w - 12, a.left + a.width / 2 - w / 2));
      const below = a.bottom + 10, above = a.top - 10 - h;
      const top = below + h <= vh - 12 || above < 12 ? Math.max(12, Math.min(vh - h - 12, below)) : above;
      setAt({ left, top });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", place);
    el.focus({ preventScroll: true });
    return () => { ro.disconnect(); window.removeEventListener("resize", place); };
  }, [anchor]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); onClose(); } };
    const down = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", down, true);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("pointerdown", down, true); };
  }, [onClose]);
  return createPortal(
    <div ref={box} className="rt-pop isw" role="dialog" aria-label="Routines widget appearance" tabIndex={-1} style={at}
      onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <header className="isw-head">
        <h3>Routines widget</h3>
        <button type="button" className="isw-x" aria-label="Close the widget appearance" title="Close (Esc)" onClick={() => { sfx.click(); onClose(); }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>
      <WidgetAppearanceForm vault={vault} onSaved={onClose} />
    </div>, document.body);
}

const clockField = (at: number, tz: string) => {
  const { h, mi } = wall(at, tz);
  return [h, mi].map((v) => String(v).padStart(2, "0")).join(":");
};

type Editing = { id: string; block: RoutineBlock };

type CalendarProps = { day: string; week: boolean; editRef: React.MutableRefObject<(() => boolean) | null> };

export function RoutineCalendar(props: CalendarProps) {
  const s = useVault(), account = accountOf(s), mapOn = !!account && productivityOn(settingsData(s), "map-blocks");
  return <CalendarEditor key={JSON.stringify([account, mapOn])} {...props} s={s} account={account} mapOn={mapOn} />;
}

function CalendarEditor({ day, week, editRef, s, account, mapOn }: CalendarProps & { s: Snapshot; account: string | null; mapOn: boolean }) {
  const st = settingsData(s), tz = routineZone(st.tmHomeTz), own = !!account;
  const now = useRoutineClock(true);
  const days = Array.from({ length: week ? 7 : 1 }, (_, i) => shiftRoutineDay(day, i));
  const from = routineDayStart(day, tz), to = routineDayStart(shiftRoutineDay(day, days.length), tz);
  const sources = useMemo(() => routineSources(s), [s]), labels = st.routineLessons ?? {};
  const visibleBlocks = useMemo(() => visibleRoutineBlocks(st), [st]);
  const blocks = useMemo(() => mapOn
    ? mapOccurrences(visibleBlocks, st.routineLessons ?? {}, sources, from, to, tz)
    : routineOccurrences(visibleBlocks, st.routineLessons ?? {}, sources, from, to), [mapOn, visibleBlocks, st.routineLessons, sources, from, to, tz]);
  const tasks = useMemo(() => mapOn ? todos(s).filter((t) => !t.data.done) : [], [mapOn, s]);
  const pending = unnamedTutors(sources, labels, now);
  const [edit, setEdit] = useState<Editing | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [manage, setManage] = useState(false);
  const [alsoGoogle, setAlsoGoogle] = useState(false);
  const [receipt, setReceipt] = useState<{ message: string; confirmation?: { url: string; id: string; copy: GoogleMapCopy } } | null>(null);
  const saving = useRef(false);
  const available = useMemo(() => {
    if (!mapOn || !edit || !edit.block.time || !edit.block.date || edit.block.minutes < 1 || edit.block.minutes > 1440) return null;
    const { block, id } = edit;
    const item = blockOnDay(id, block, block.date);
    if (!item) return null;
    const until = routineDayStart(shiftRoutineDay(block.date, 8), block.tz);
    const others = mapOccurrences(visibleBlocks, st.routineLessons ?? {}, sources, item.start, until, tz)
      .filter((b) => b.source !== "block" || b.id !== id);
    return mapAvailability(item.start, item.end, others, until, block.tz);
  }, [mapOn, edit, visibleBlocks, st.routineLessons, sources, tz]);
  const formId = useId();
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = viewport.current;
    const currentDay = routineDay(Date.now(), tz);
    if (!el || currentDay < day || currentDay >= shiftRoutineDay(day, week ? 7 : 1)) return;
    const first = el.querySelector(".rt-hours span");
    if (first) el.scrollTop = Math.max(0, wall(Date.now(), tz).h - 2) * first.getBoundingClientRect().height;
  }, [day, tz, week]);
  const dayFmt = new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: "short", day: "numeric", month: "short" });
  const shortTime = new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: "numeric", minute: "2-digit" });
  useEffect(() => {
    editRef.current = () => {
      if (saving.current) return true;
      if (dateOpen) { setDateOpen(false); return true; }
      if (edit) { setEdit(null); return true; }
      if (manage) { setManage(false); return true; }
      return false;
    };
    return () => { editRef.current = null; };
  }, [editRef, dateOpen, edit, manage]);
  const open = (entry: Editing) => {
    if (saving.current) return;
    sfx.click(); setError(""); setDateOpen(false); setAlsoGoogle(false); setReceipt(null); setEdit(entry);
  };
  const add = (date = day, hour = 10, kind?: RoutineBlock["kind"]) => {
    open({ id: crypto.randomUUID(), block: { kind, title: "", date, time: `${String(hour).padStart(2, "0")}:00`, minutes: kind === "task" ? 30 : 60, repeat: "once", tz } });
  };
  const save = async (draft: RoutineBlock | null) => {
    if (!edit || !account || saving.current || dateOpen) return;
    const id = edit.id;
    const op = cleanRoutineOp({ type: "block", id, block: draft });
    if (op?.type !== "block") { setError("Check the name, date and time."); return; }
    const block = op.block;
    if (block?.kind === "task" && !tasks.some((task) => task.id === block.taskId) && visibleBlocks[id]?.taskId !== block.taskId) {
      setError("Choose an available task."); return;
    }
    const item = block && blockOnDay(id, block, block.date);
    if (block && item && (routineDay(item.start, block.tz) !== block.date || clockField(item.start, block.tz) !== block.time)) {
      setError("That time does not exist in this time zone. Choose another start time."); return;
    }
    saving.current = true; setBusy(true); setError("");
    let localSaved = false;
    try {
      await apply(s, op, account);
      localSaved = true;
      sfx.drop(); setEdit(null); setDateOpen(false);
      if (block?.kind !== "event" || !item || !alsoGoogle || block.google?.eventId) {
        if (block?.kind) setReceipt({ message: block.kind === "event" ? "Event saved in Master." : "Task block saved in Master." });
        return;
      }
      const active = () => {
        const live = vaultStore.get();
        return accountOf(live) === account && productivityOn(settingsData(live), "map-blocks");
      };
      if (!active()) return;
      setReceipt({ message: "Saved in Master. Checking Google Calendar…" });
      const result = await addGoogleMapEvent({ id, title: block.title, start: item.start, end: item.end, timeZone: block.tz }, account);
      if (!active()) return;
      if (result.kind === "unavailable") { setReceipt({ message: `Saved in Master. ${result.message}` }); return; }
      const copy = { title: block.title, start: item.start, end: item.end };
      setReceipt({ message: "Saved in Master. Review and save the event in Google Calendar to finish.", confirmation: { url: result.url, id, copy } });
    } catch {
      if (localSaved) setReceipt({ message: "Saved in Master. Google Calendar creation could not be confirmed." });
      else setError("Could not save this block. Check the name, date and time.");
    } finally { saving.current = false; setBusy(false); }
  };
  const pick = (block: Partial<RoutineBlock>) => setEdit((e) => e ? { ...e, block: { ...e.block, ...block } } : null);
  const repeatOn = (repeat: RoutineBlock["repeat"]) => {
    if (!edit) return;
    const weekdays = repeat === "weekdays" ? edit.block.weekdays ?? [edit.block.date ? routineWeekday(edit.block.date) : 0] : undefined;
    pick({ repeat, weekdays });
  };
  const list = (d: string) => {
    const start = routineDayStart(d, tz), end = routineDayStart(shiftRoutineDay(d, 1), tz);
    const dayBlocks = blocks.filter((b) => b.end > start && b.start < end);
    return (mapOn ? mapColumns(dayBlocks) : dayBlocks.map((b) => ({ ...b, column: 0, columns: 1 }))).map((b) => {
      const begin = wall(Math.max(b.start, start), tz);
      const finish = wall(b.end, tz);
      const top = begin.h * 60 + begin.mi;
      const bottom = b.end >= end ? 1440 : Math.max(top + 1, finish.h * 60 + finish.mi);
      return { ...b, top, length: bottom - top };
    });
  };
  const kindName = edit?.block.kind === "task" ? "task block" : edit?.block.kind === "event" ? "event" : "routine";
  const linked = tasks.find((t) => t.id === edit?.block.taskId);
  const working = linked && workingIdsOf(st).includes(linked.id);
  const saved = edit && visibleBlocks[edit.id];
  return <section className="rt-calendar" aria-label="Routines schedule">
    <header>
      <span className="rt-widget-head"><Icon name="cal" size={15} /> Routines</span>
      <span className="rt-zone">{tz.replace(/_/g, " ")}</span>
      {own && <div className="rt-actions"><button type="button" onClick={() => { sfx.click(); setManage(!manage); }}>{manage ? "Close lessons" : "Lesson names"}{pending.length ? ` (${pending.length})` : ""}</button>
        {mapOn && <><button type="button" disabled={busy} onClick={() => add(day, 10, "task")}>Block task time</button>
          <button type="button" disabled={busy} onClick={() => add(day, 10, "event")}>Add event</button></>}
        <button type="button" disabled={busy} className="primary" onClick={() => add()}>+ Add routine</button></div>}
    </header>
    {receipt && <p role="status" className="rt-receipt">{receipt.message} {receipt.confirmation && <a href={receipt.confirmation.url} target="_blank" rel="noopener noreferrer" onClick={(e) => {
      const live = vaultStore.get();
      if (accountOf(live) !== account || !productivityOn(settingsData(live), "map-blocks")) { e.preventDefault(); return; }
      const { id, copy } = receipt.confirmation!;
      setReceipt({ message: "Saved in Master. Finish saving in the Google Calendar form." });
      void apply(s, { type: "google-copy", id, copy: mapFormCopy(copy, routineSources(vaultStore.get())) }, account).catch(() => setReceipt({ message: "Saved in Master. Finish saving in Google Calendar. Master could not save the calendar link." }));
    }}>Open Google Calendar</a>}</p>}
    {manage && <div className="rt-edit">
      {!pending.length && !Object.keys(labels).length && <p>Lesson names appear here when Preply bookings arrive in Calendar.</p>}
      {[...Object.entries(labels).map(([key, name]) => ({ key, name, tutor: key.slice(2) })), ...pending.map((p) => ({ key: p.key, name: "", tutor: p.name }))].map(({ key, name, tutor }) =>
        <form className="rt-label-row" key={key} onSubmit={(e) => {
          e.preventDefault();
          const value = String(new FormData(e.currentTarget).get("label") || "");
          setError("");
          void apply(s, { type: "label", key, label: value.trim() || null }).then(() => sfx.drop(), () => setError("Could not save this lesson name."));
        }}>
          <label>Preply · {tutor}<input className="input" name="label" maxLength={72} defaultValue={name} placeholder="Spanish, Russian or psychology" /></label>
          <button type="submit">Save name</button>
        </form>)}
      {!edit && error && <p role="alert">{error}</p>}
    </div>}
    {edit && <form className="rt-edit" id={formId} onSubmit={(e) => { e.preventDefault(); void save(edit.block); }}>
      <div className="rt-editor-head"><strong>{saved ? "Edit" : "New"} {kindName}</strong>
        {mapOn && !saved && <label>Type <select className="input" value={edit.block.kind ?? "routine"} onChange={(e) => {
          const kind = e.target.value === "event" ? "event" : e.target.value === "task" ? "task" : undefined;
          pick({ kind, title: "", taskId: undefined, repeat: "once", weekdays: undefined });
          setAlsoGoogle(false);
        }}><option value="routine">Routine</option><option value="task">Task block</option><option value="event">Event</option></select></label>}
      </div>
      <div className="rt-fields">
        {edit.block.kind === "task" ? <label className="rt-field-name">Task<select className="input" required autoFocus value={edit.block.taskId ?? ""} onChange={(e) => {
          const task = tasks.find((t) => t.id === e.target.value);
          if (task) pick({ taskId: task.id, title: task.data.title, minutes: cleanEst(task.data.est) ?? 30 });
        }}>
          <option value="" disabled>Choose a task</option>
          {edit.block.taskId && !linked && <option value={edit.block.taskId}>{edit.block.title} (unavailable)</option>}
          {tasks.map((t) => <option key={t.id} value={t.id}>{t.data.title}</option>)}
        </select></label> : <label className="rt-field-name">Name<input className="input" required autoFocus maxLength={72} value={edit.block.title} onChange={(e) => pick({ title: e.target.value })} placeholder={edit.block.kind === "event" ? "Event title" : "Gym or Russian lesson"} /></label>}
        <DatePicker date={edit.block.date} today={routineDay(now, edit.block.tz)} caption={edit.block.repeat === "once" ? "Date" : "Start date"}
          label={`Pick ${kindName} date`} guided open={dateOpen} onOpen={setDateOpen} onDate={(date) => pick({ date })} />
        <label>Start time<input className="input" required type="time" value={edit.block.time} onChange={(e) => pick({ time: e.target.value })} /></label>
        <label>Duration in minutes<input className="input" required type="number" min={1} max={1440} value={edit.block.minutes || ""} onChange={(e) => pick({ minutes: Number(e.target.value) })} /></label>
        {!edit.block.kind && <label>Repeat<select className="input" value={edit.block.repeat} onChange={(e) => repeatOn(e.target.value as RoutineBlock["repeat"])}><option value="once">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week</option><option value="weekdays">On selected days</option></select></label>}
        {edit.block.repeat === "weekdays" && <fieldset className="rt-weekdays">
          <legend>Repeat on</legend>
          {(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const).map((name, day) => {
            const selected = edit.block.weekdays ?? [];
            const on = selected.includes(day);
            return <button key={name} type="button" aria-pressed={on} onClick={() => {
              sfx.click(); pick({ weekdays: on ? selected.filter((d) => d !== day) : [...selected, day] });
            }}>{name}</button>;
          })}
        </fieldset>}
      </div>
      {edit.block.tz !== tz && <p>Start time in {edit.block.tz}</p>}
      {!!available?.overlaps.length && <div className="rt-conflicts">
        <p>Overlaps {available.overlaps.map((b) => b.title).join(", ")}.</p>
        {available.slot !== null ? <button type="button" className="btn ghost sm" onClick={() => pick({
          date: routineDay(available.slot!, edit.block.tz), time: clockField(available.slot!, edit.block.tz)
        })}>Use available time · {new Intl.DateTimeFormat(undefined, { timeZone: edit.block.tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(available.slot)}</button>
          : <p>No available slot in the next week.</p>}
      </div>}
      {edit.block.google && !edit.block.google.eventId && <p>A Google Calendar form was opened for this event. Check your calendar before adding another copy.</p>}
      {edit.block.kind === "event" && (edit.block.google?.eventId
        ? <p>Added to Google Calendar. Edits and removal here apply to Master.</p>
        : <label className="rt-google"><input type="checkbox" checked={alsoGoogle} onChange={(e) => setAlsoGoogle(e.target.checked)} /> Also add to Google Calendar</label>)}
      <div className="rt-actions">{saved?.kind === "task" && saved.taskId === linked?.id && linked && <button type="button" disabled={busy || working} onClick={() => {
        if (!account || accountOf(vaultStore.get()) !== account) return;
        if (masterInOverlay()) masterPost({ type: "looks", patch: { mapStart: { account, id: edit.id } } });
        else void startMapBlock(account, edit.id).catch(() => setError("Could not start this task."));
      }}>{working ? "Working on this task" : "Start working on this task"}</button>}
      {saved && <button type="button" disabled={busy || dateOpen} onClick={() => void save(null)}>Remove</button>}
        <button type="button" disabled={busy} onClick={() => { setDateOpen(false); setEdit(null); }}>Cancel</button><button type="submit" className="primary" disabled={busy || dateOpen || (edit.block.repeat === "weekdays" && !edit.block.weekdays?.length)}>Save {kindName}</button></div>
      {error && <p role="alert">{error}</p>}
    </form>}
    <div ref={viewport} className={`rt-grid-scroll${week ? " week" : ""}`}>
      <div className="rt-grid" style={{ "--rt-days": days.length } as React.CSSProperties}>
        <div className="rt-hours"><div className="rt-date-label">Time</div>{Array.from({ length: 24 }, (_, h) => <span key={h}>{String(h).padStart(2, "0")}:00</span>)}</div>
        {days.map((d) => {
          const current = routineDay(now, tz) === d, clock = wall(now, tz);
          const date = routineDayStart(d, tz);
          return <div key={d} className="rt-grid-day">
            <div className="rt-date-label">{dayFmt.format(date)}</div>
            <div className="rt-day-slots">
              {Array.from({ length: 24 }, (_, h) => own ? <button type="button" className="rt-hour-cell" key={h} aria-label={`Add routine ${dayFmt.format(date)} at ${h}:00`} onClick={() => add(d, h)} /> : <div key={h} className="rt-hour-cell" />)}
              {current && <div className="rt-now" aria-hidden="true" style={{ top: `${(clock.h * 60 + clock.mi) / 14.4}%` }} />}
              {list(d).map((b) => {
                const style = { top: `${b.top / 14.4}%`, height: `${b.length / 14.4}%`, left: `calc(${100 * b.column / b.columns}% + 2px)`, width: `calc(${100 / b.columns}% - 4px)` };
                const title = `${b.title} · ${shortTime.format(b.start)}`;
                const key = `${b.source}:${b.id}:${b.start}`;
                return b.source === "block" && b.block && own ? <button key={key} type="button" className={`rt-event ${b.block.kind ?? "routine"}`} style={style} title={title}
                  onClick={() => open({ id: b.id, block: b.block! })}><b>{b.title}</b><small>{shortTime.format(b.start)}</small></button>
                  : <div key={key} className={`rt-event ${b.source}`} style={style} title={title}><b>{b.title}</b><small>{shortTime.format(b.start)}</small></div>;
              })}
            </div>
          </div>;
        })}
      </div>
    </div>
  </section>;
}
