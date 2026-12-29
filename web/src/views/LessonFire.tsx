// The fire beside a lesson in Meetings (2.00, core/lessons.ts): how many days in a row there was one in this subject, shown from 3 on.
// A press opens the last lessons it counted, each with "Did not happen" and its Undo. Small and warm, nothing else moves or asks.
import { useEffect, useMemo, useState } from "react";
import { useVault } from "../ui/kit";
import { sfx } from "../ui/sfx";
import { goingNow, lessonOpts, lessonSources, lessonsOf } from "../lessons";
import * as L from "../core/lessons";
import "./lessonfire.css";

export function Flame({ size = 20 }: { size?: number }) {
  return (
    <svg className="ls-flame" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path className="a" d="M13.1 1.6c.7 3.3-.8 5.2-2.7 7.2-.5-.8-.7-1.5-.7-2.6C7 8.7 4.7 11.8 4.7 15.3c0 4.3 3.2 7.3 7.3 7.3s7.3-3 7.3-7.3c0-5.5-4.7-8.2-6.2-13.7z" />
      <path className="b" d="M12.3 11c.3 2-.9 3-2 4.2-.8.9-1.4 1.8-1.4 3.1 0 2 1.4 3.3 3.2 3.3s3.2-1.3 3.2-3.3c0-2.7-1.9-4.3-3-7.3z" />
    </svg>
  );
}

const HELD = 5000;
/** The rows of the list, with their numbers. `mark`: say that a lesson did not happen (or did). */
export function useLessonFires(list: readonly { key: string; subject: string | null; start: Date }[], mark: (o: L.LessonOp) => Promise<unknown>) {
  const s = useVault();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(t); }, []);
  // What was pressed here shows at once; the saved record says the same a moment later.
  const [said, setSaid] = useState<(L.LessonOp & { at: number })[]>([]);
  useEffect(() => { if (!said.length) return; const t = window.setTimeout(() => setSaid((v) => v.filter((x) => Date.now() - x.at < HELD)), HELD + 50); return () => clearTimeout(t); }, [said]);
  const open = s.status === "unlocked";
  const o = open ? lessonOpts(s, now) : null, tz = o?.tz ?? "UTC";
  const { rec, all } = useMemo(() => {
    if (!open) return { rec: L.emptyLessons(), all: new Map<string, L.Streak>() };
    const at = Date.now(), opts = lessonOpts(s, at), src = lessonSources(s);
    const r = said.reduce((x, m) => L.markLesson(x, m.key, m.on, m.at), L.countIn(lessonsOf(s), src, opts));
    return { rec: r, all: L.streaks(r, at, opts.tz, goingNow(src, opts)) };
  }, [s, open, now, said]);
  const wears = L.wearsFire(list.map((m) => ({ key: m.key, subject: m.subject, start: m.start.getTime() })), now, tz);
  return {
    days: (m: { key: string; subject: string | null }) => (m.subject && wears.has(m.key) ? L.shownDays(all.get(m.subject)) : 0),
    row: (subject: string) => all.get(subject)?.days ?? 0,
    last: (subject: string) => L.lastLessons(rec, subject), today: L.dayIn(now, tz),
    say: (key: string, on: boolean) => { setSaid((v) => [...v.filter((x) => x.key !== key), { key, on, at: Date.now() }]); void mark({ key, on }); },
  };
}
export type Fires = ReturnType<typeof useLessonFires>;

export function LessonFire({ days, subject, open, priv, onClick }: { days: number; subject: string; open: boolean; priv: boolean; onClick: () => void }) {
  const text = L.LESSON_WORDS.row(days, priv ? null : subject);
  return (
    <button type="button" className={`ls-fire${open ? " on" : ""}`} aria-expanded={open} aria-label={text} title={text} onClick={() => { sfx.click(); onClick(); }}>
      <Flame /><b className="num">{days}</b>
    </button>
  );
}

export function LessonDays({ fires, subject, priv }: { fires: Fires; subject: string; priv: boolean }) {
  const n = fires.row(subject), hm = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = (x: L.PastLesson) => (x.day === fires.today ? "Today" : x.day === L.shiftDay(fires.today, -1) ? "Yesterday" : new Date(`${x.day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" }));
  return (
    <div className="ls-days" onClick={(e) => e.stopPropagation()}>
      {n >= L.LS.from && <b role="status">{L.LESSON_WORDS.row(n, priv ? null : subject)}</b>}
      {fires.last(subject).map((x) => (
        <div key={x.key} className={`ls-day${x.no ? " no" : ""}`}>
          <span>{day(x)}, <em className="num">{hm(x.start)}</em></span>
          {x.no && <i>{L.LESSON_WORDS.off}</i>}
          <button type="button" aria-label={x.no ? L.LESSON_WORDS.undo : `${L.LESSON_WORDS.noFull}: ${day(x)}, ${hm(x.start)}`} onClick={() => { sfx.click(); fires.say(x.key, !x.no); }}>{x.no ? L.LESSON_WORDS.undo : L.LESSON_WORDS.no}</button>
        </div>
      ))}
    </div>
  );
}
