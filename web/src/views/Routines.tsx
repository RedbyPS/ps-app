import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { calRefreshIfStale } from "../calrefresh";
import { calStatus } from "../core/calstatus";
import { dndMutes } from "../core/dnd";
import { shortHash } from "../core/meetalerts";
import { cleanRoutineOp, routineDay, routineDayStart, routineOccurrences, routineWeekday, shiftRoutineDay, unnamedTutors, upcomingRoutines, type RoutineBlock, type RoutineOp } from "../core/routines";
import { settingsData } from "../core/select";
import { wall } from "../core/tz";
import type { Snapshot } from "../core/vault";
import { psInOverlay, psPost, psSleepAccountNow } from "../ps";
import { markRoutine, noticesFor, routineSources, routineZone, saveRoutine, seenRoutine } from "../routinewatch";
import { Icon, useVault } from "../ui/kit";
import { sfx } from "../ui/sfx";
import { DatePicker } from "./DatePicker";
import "./routines.css";

export const ROUTINE_MAP_EVENT = "ps:open-routine-map";
export const openRoutineMap = (anchor?: HTMLElement) => window.dispatchEvent(new CustomEvent(ROUTINE_MAP_EVENT, { cancelable: true, detail: anchor }));

const accountOf = (s: Snapshot) => s.status === "unlocked" && s.role === "owner" ? (psInOverlay() ? psSleepAccountNow() : s.userId) : null;
async function apply(s: Snapshot, op: RoutineOp) {
  const account = accountOf(s);
  const value = cleanRoutineOp(op);
  if (!account || !value) throw new Error("Enter a name and a valid time.");
  if (psInOverlay()) {
    const id = crypto.randomUUID();
    return new Promise<void>((resolve, reject) => {
      const finish = (ok: boolean) => {
        window.clearTimeout(timer);
        window.removeEventListener("ps-routine-saved", receive);
        if (ok && psSleepAccountNow() === account) resolve(); else reject(new Error("Routine could not be saved."));
      };
      const receive = (event: Event) => {
        const result = (event as CustomEvent<{ id: string; ok: boolean }>).detail;
        if (result.id === id) finish(result.ok);
      };
      const timer = window.setTimeout(() => finish(false), 15_000);
      window.addEventListener("ps-routine-saved", receive);
      psPost({ type: "looks", patch: { routineOp: { account, value, id } } });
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

export function RoutinesWidget({ active }: { active: boolean }) {
  const s = useVault(), st = settingsData(s), account = accountOf(s), now = useRoutineClock(active);
  useSyncExternalStore(calStatus.subscribe, calStatus.get);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [label, setLabel] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDismissed(new Set()); setSaved(null); setLabel(""); setError(""); }, [account]);
  const hasLessons = Object.keys(st.routineLessons ?? {}).length > 0;
  useEffect(() => {
    if (!active || !s.red || !hasLessons || !account || account === "dev" || psInOverlay() || document.documentElement.classList.contains("gos")) return;
    const check = () => { if (document.visibilityState !== "hidden") calRefreshIfStale(10 * 60_000); };
    check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [active, account, hasLessons, s.red]);
  if (!account) return null;
  const tz = routineZone(st.tmHomeTz);
  const sources = routineSources(s);
  const blocks = st.routineBlocks ?? {};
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

  return <div className="rt-widget-shell" onMouseDown={(e) => e.stopPropagation()}>
    <button type="button" className="rt-widget" onClick={(e) => { sfx.click(); openRoutineMap(e.currentTarget); }} aria-label="Routines, open the Map">
      <span className="rt-widget-head"><Icon name="cal" size={14} /> Routines <span aria-hidden="true">↗</span></span>
      <span className="rt-widget-time num" key={current?.id ?? next?.id ?? "empty"}>
        {current ? leftText(current.end - now) : next ? leftText(next.start - now) : "Open Map"}
      </span>
      <span className="rt-widget-detail">{current ? `left in ${st.privateMode ? "your routine" : current.title}` : next ? `until ${st.privateMode ? "your next routine" : next.title}` : "Plan your next block"}</span>
      {current && next && !st.privateMode && <span className="rt-widget-follow">Next · {next.title}</span>}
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
  </div>;
}

type Editing = { id: string; block: RoutineBlock };

export function RoutineCalendar({ day, week, editRef }: { day: string; week: boolean; editRef: React.MutableRefObject<(() => boolean) | null> }) {
  const s = useVault(), st = settingsData(s), tz = routineZone(st.tmHomeTz), own = !!accountOf(s);
  const now = useRoutineClock(true);
  const days = Array.from({ length: week ? 7 : 1 }, (_, i) => shiftRoutineDay(day, i));
  const from = routineDayStart(day, tz), to = routineDayStart(shiftRoutineDay(day, days.length), tz);
  const sources = routineSources(s), labels = st.routineLessons ?? {};
  const blocks = routineOccurrences(st.routineBlocks ?? {}, labels, sources, from, to);
  const pending = unnamedTutors(sources, labels, now);
  const [edit, setEdit] = useState<Editing | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [manage, setManage] = useState(false);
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
      if (dateOpen) { setDateOpen(false); return true; }
      if (edit) { setEdit(null); return true; }
      if (manage) { setManage(false); return true; }
      return false;
    };
    return () => { editRef.current = null; };
  }, [editRef, dateOpen, edit, manage]);
  const add = (date = day, hour = 10) => {
    sfx.click(); setError(""); setDateOpen(false);
    setEdit({ id: crypto.randomUUID(), block: { title: "", date, time: `${String(hour).padStart(2, "0")}:00`, minutes: 60, repeat: "once", tz } });
  };
  const save = async (block: RoutineBlock | null) => {
    if (!edit || busy || dateOpen) return;
    setBusy(true); setError("");
    try { await apply(s, { type: "block", id: edit.id, block }); sfx.drop(); setDateOpen(false); setEdit(null); }
    catch { setError("Could not save this block. Check the name, date and time."); }
    finally { setBusy(false); }
  };
  const pick = (block: Partial<RoutineBlock>) => setEdit((e) => e ? { ...e, block: { ...e.block, ...block } } : null);
  const repeatOn = (repeat: RoutineBlock["repeat"]) => {
    if (!edit) return;
    const weekdays = repeat === "weekdays" ? edit.block.weekdays ?? [edit.block.date ? routineWeekday(edit.block.date) : 0] : undefined;
    pick({ repeat, weekdays });
  };
  const list = (d: string) => {
    const start = routineDayStart(d, tz), end = routineDayStart(shiftRoutineDay(d, 1), tz);
    return blocks.filter((b) => b.end > start && b.start < end).map((b) => {
      const begin = wall(Math.max(b.start, start), tz);
      const finish = wall(b.end, tz);
      const top = begin.h * 60 + begin.mi;
      const bottom = b.end >= end ? 1440 : Math.max(top + 1, finish.h * 60 + finish.mi);
      return { ...b, top, length: bottom - top };
    });
  };
  return <section className="rt-calendar" aria-label="Routines schedule">
    <header>
      <span className="rt-widget-head"><Icon name="cal" size={15} /> Routines</span>
      <span className="rt-zone">{tz.replace(/_/g, " ")}</span>
      {own && <div className="rt-actions"><button type="button" onClick={() => { sfx.click(); setManage(!manage); }}>{manage ? "Close lessons" : "Lesson names"}{pending.length ? ` (${pending.length})` : ""}</button>
        <button type="button" className="primary" onClick={() => add()}>+ Add routine</button></div>}
    </header>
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
      <strong>{st.routineBlocks?.[edit.id] ? "Edit routine" : "New routine"}</strong>
      <div className="rt-fields">
        <label className="rt-field-name">Name<input className="input" required autoFocus maxLength={72} value={edit.block.title} onChange={(e) => pick({ title: e.target.value })} placeholder="Gym or Russian lesson" /></label>
        <DatePicker date={edit.block.date} today={routineDay(now, edit.block.tz)} caption={edit.block.repeat === "once" ? "Date" : "Start date"}
          label="Pick routine date" guided open={dateOpen} onOpen={setDateOpen} onDate={(date) => pick({ date })} />
        <label>Start time<input className="input" required type="time" value={edit.block.time} onChange={(e) => pick({ time: e.target.value })} /></label>
        <label>Duration in minutes<input className="input" required type="number" min={1} max={1440} value={edit.block.minutes || ""} onChange={(e) => pick({ minutes: Number(e.target.value) })} /></label>
        <label>Repeat<select className="input" value={edit.block.repeat} onChange={(e) => repeatOn(e.target.value as RoutineBlock["repeat"])}><option value="once">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week</option><option value="weekdays">On selected days</option></select></label>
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
      <div className="rt-actions">{st.routineBlocks?.[edit.id] && <button type="button" disabled={busy || dateOpen} onClick={() => void save(null)}>Remove</button>}
        <button type="button" onClick={() => { setDateOpen(false); setEdit(null); }}>Cancel</button><button type="submit" className="primary" disabled={busy || dateOpen || (edit.block.repeat === "weekdays" && !edit.block.weekdays?.length)}>Save routine</button></div>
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
                const style = { top: `${b.top / 14.4}%`, height: `${b.length / 14.4}%` };
                const title = `${b.title} · ${shortTime.format(b.start)}`;
                const key = `${b.id}:${b.start}`;
                return b.source === "block" && b.block && own ? <button key={key} type="button" className="rt-event" style={style} title={title}
                  onClick={() => { sfx.click(); setError(""); setDateOpen(false); setEdit({ id: b.id, block: b.block! }); }}><b>{b.title}</b><small>{shortTime.format(b.start)}</small></button>
                  : <div key={key} className="rt-event lesson" style={style} title={title}><b>{b.title}</b><small>{shortTime.format(b.start)}</small></div>;
              })}
            </div>
          </div>;
        })}
      </div>
    </div>
  </section>;
}
