import { useId, useLayoutEffect, useRef, useState } from "react";
import { daysIn, parseYmd, utcDay, ymdIso } from "../core/calendar-date";
import { sfx } from "../ui/sfx";
import "./date-picker.css";

const MIN = "0001-01-01", MAX = "9999-12-31";
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => { const x = parseYmd(iso); return x ? utcDay(x).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" }) : ""; };
const LONG: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" };
const SHORT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clampDate = (d: string, min: string, max: string) => d < min ? min : d > max ? max : d;

export function DatePicker({ date, today, label = "Pick a date", buttonText, caption, min = MIN, max = MAX, first = "day", guided = false, open, onOpen, onDate }: {
  date: string; today: string; label?: string; buttonText?: string; caption?: string; min?: string; max?: string; first?: DatePart; guided?: boolean;
  open: boolean; onOpen: (open: boolean) => void; onDate: (date: string) => void;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (!open && wasOpen.current) button.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);

  const trigger = <button type="button" ref={button} className="nu-cal" aria-label={date ? `${label}, ${fmt(date, LONG)}` : label}
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => { sfx.click(); onOpen(!open); }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
      <span className="num">{buttonText ?? (parseYmd(date) ? fmt(date, SHORT) : label)}</span>
      <span className="nu-cal-caret" aria-hidden="true">⌄</span>
    </button>;
  return <>
    {caption ? <div className="nu-date-field"><span>{caption}</span>{trigger}</div> : trigger}
    {open && <DateChooser id={id} date={parseYmd(date) ? date : today} today={today} min={min} max={max} first={first} guided={guided}
      label={label} onClose={() => onOpen(false)} onDate={(next) => { onDate(next); onOpen(false); }} />}
  </>;
}

export type DatePart = "day" | "month" | "year";
const DATE_PARTS = ["day", "month", "year"] as const;
const PART_NAMES = { day: "Day", month: "Month", year: "Year" };
const MONTH_YEAR: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" };
const decadeOf = (year: number) => Math.floor(year / 10) * 10;

function DateChooser({ id, date, today, min, max, first, label, guided, onClose, onDate }: {
  id: string; date: string; today: string; min: string; max: string; first: DatePart; label: string; guided: boolean; onClose: () => void; onDate: (date: string) => void;
}) {
  const [draft, setDraft] = useState(() => clampDate(date, min, max));
  const value = parseYmd(draft)!;
  const [part, setPart] = useState<DatePart>(first);
  const [move, setMove] = useState(1);
  const show = (next: DatePart) => {
    if (next === part) return;
    setMove(DATE_PARTS.indexOf(next) > DATE_PARTS.indexOf(part) ? 1 : -1);
    setPart(next);
  };
  const [decade, setDecade] = useState(() => decadeOf(value.y));
  const [yearText, setYearText] = useState("");
  const activeTab = useRef<HTMLButtonElement>(null);
  const end = parseYmd(max)!;
  const begin = parseYmd(min)!;
  useLayoutEffect(() => { activeTab.current?.focus({ preventScroll: true }); }, [part]);

  const change = (y: number, m: number, d: number) => {
    sfx.hover();
    setDraft(clampDate(ymdIso({ y, m, d: Math.min(d, daysIn(y, m)) }), min, max));
  };
  const chooseYear = (year: number) => {
    change(year, value.m, value.d);
    setDecade(decadeOf(year));
    setYearText("");
    if (guided) show("month");
  };
  const moveMonth = (dir: -1 | 1) => {
    const target = value.y * 12 + value.m - 1 + dir;
    const year = Math.floor(target / 12);
    setMove(dir);
    setDecade(decadeOf(year));
    change(year, target % 12 + 1, value.d);
  };
  const typedYear = Number(yearText);
  const validYear = /^\d{1,4}$/.test(yearText) && typedYear >= begin.y && typedYear <= end.y;
  const option = (n: number, text: string | number, selected: boolean, pick: () => void, disabled = false, name?: string) => (
    <button type="button" key={n} className="nu-date-option num" aria-label={name} aria-pressed={selected}
      disabled={disabled} onClick={pick} style={{ ["--item" as string]: Math.min(n - (part === "year" ? decade : 1), 11) }}>{text}</button>
  );
  const leading = (utcDay({ ...value, d: 1 }).getUTCDay() + 6) % 7;

  return <div id={id} className="nu-date-picker" role="region" aria-label={label}>
    <div className="nu-date-partbar" role="group" aria-label="Date part" style={{ ["--part" as string]: DATE_PARTS.indexOf(part) }}>
      {DATE_PARTS.map((p) => <button key={p} ref={p === part ? activeTab : undefined} type="button" aria-pressed={part === p}
        onClick={() => { if (p !== part) { sfx.click(); show(p); } }}><span>{PART_NAMES[p]}</span><b className="num">{p === "day" ? value.d : p === "month" ? MONTHS[value.m - 1] : value.y}</b></button>)}
    </div>
    <div key={part} className="nu-date-page" style={{ "--date-direction": move } as React.CSSProperties}>
      {part === "day" && <>
        <div className="nu-date-decade">
          <button type="button" aria-label="Previous month" disabled={draft.slice(0, 7) === min.slice(0, 7)} onClick={() => moveMonth(-1)}>‹</button>
          <b aria-live="polite">{fmt(draft, MONTH_YEAR)}</b>
          <button type="button" aria-label="Next month" disabled={draft.slice(0, 7) === max.slice(0, 7)} onClick={() => moveMonth(1)}>›</button>
        </div>
        <div className="nu-date-grid days" key={draft.slice(0, 7)} role="group" aria-label={fmt(draft, MONTH_YEAR)}>
        {[...WD.slice(1), WD[0]].map((day) => <span key={day} className="nu-date-weekday" aria-hidden="true">{day}</span>)}
        {Array.from({ length: leading }, (_, i) => <span key={`pad-${i}`} aria-hidden="true" />)}
        {Array.from({ length: daysIn(value.y, value.m) }, (_, i) => {
          const d = i + 1, iso = ymdIso({ ...value, d });
          return option(d, d, d === value.d, () => change(value.y, value.m, d), iso < min || iso > max, fmt(iso, LONG));
        })}
        </div>
      </>}
      {part === "month" && <div className="nu-date-grid months" role="group" aria-label="Months">
        {MONTHS.map((month, i) => option(i + 1, month, i + 1 === value.m, () => { change(value.y, i + 1, value.d); if (guided) show("day"); },
          (value.y === begin.y && i + 1 < begin.m) || (value.y === end.y && i + 1 > end.m), fmt(ymdIso({ y: value.y, m: i + 1, d: 1 }), { month: "long" })))}
      </div>}
      {part === "year" && <>
        <div className="nu-date-decade">
          <button type="button" aria-label="Previous decade" disabled={decade <= decadeOf(begin.y)} onClick={() => { sfx.hover(); setDecade(decade - 10); }}>‹</button>
          <b className="num" aria-live="polite">{Math.max(1, decade)} to {decade + 9}</b>
          <button type="button" aria-label="Next decade" disabled={decade >= decadeOf(end.y)} onClick={() => { sfx.hover(); setDecade(decade + 10); }}>›</button>
        </div>
        <div className="nu-date-grid years" key={decade} role="group" aria-label="Years">
          {Array.from({ length: 10 }, (_, i) => { const year = decade + i; return year ? option(year, year, year === value.y, () => chooseYear(year), year < begin.y || year > end.y) : null; })}
        </div>
        <div className="nu-date-year">
          <input aria-label="Type a year" inputMode="numeric" pattern="[0-9]{1,4}" maxLength={4} placeholder="Type a year" value={yearText}
            onChange={(e) => setYearText(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (validYear) chooseYear(typedYear); } }} />
          <button type="button" disabled={!validYear} onClick={() => chooseYear(typedYear)}>Use year</button>
        </div>
      </>}
    </div>
    <div className="nu-date-footer">
      <span className="num" key={draft} aria-live="polite">{fmt(draft, SHORT)}</span>
      {today >= min && today <= max && today !== draft && <button type="button" onClick={() => { sfx.click(); setDraft(today); setDecade(decadeOf(parseYmd(today)!.y)); }}>Today</button>}
      <button type="button" onClick={() => { sfx.click(); onClose(); }}>Cancel</button>
      <button className="apply" type="button" onClick={() => { sfx.drop(); onDate(draft); }}>Use date</button>
    </div>
  </div>;
}
