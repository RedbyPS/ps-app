// The top of Today in the Master Mac design: what day it is, how much of it is left, how much is done, the next call with Join,
// what is late, and End day, all without a click. It draws inside the list (views/TaskMap.tsx), so it scrolls away with it.
// Everything here reads what the app already has: the countdown is the real one (views/DayCountdown.tsx, its right click menu
// too), End day presses the real End day button, the headline is the real one (a click changes it).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { openReplies, settingsData, todos } from "../../core/select";
import { cleanGroups, tabLists } from "../../core/groups";
import { completedList } from "../../core/completed";
import { overdueZone, splitOverdue } from "../../core/overdue";
import { resetMinOf } from "../../core/resetday";
import { landDayNow } from "../../clients/clientsday";
import { DayCountdown, useDayView } from "../../views/DayCountdown";
import { tickView, upcoming, useTickVer } from "../../views/TaskMap";
import { todayISO, useVault } from "../../ui/kit";
import { dndActive } from "../../core/dnd";
import { mailOnSnap } from "../../core/mailsnap";
import { isRedAccount } from "../../core/account";
import { lullNow, sleepPressed } from "../../sleepmode/lullaby";
import { sfx } from "../../ui/sfx";
import { goToPage } from "../../views/ListPager";
import { PLUS_RIGHT } from "../../core/lists";
import { MW } from "./words";
import { setPane } from "./store";

/** The real End day button, inside the hidden menu (views/TopMenu.tsx): the rules check or the question comes up as always. */
export function endDayNow() { document.querySelector<HTMLElement>(".tm-overlay:not(.tm-docked) .tm-menu-dock [aria-label^='End your day']")?.click(); }

const clock = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let t = 0;
    const next = () => { t = window.setTimeout(() => { setNow(Date.now()); next(); }, 60_000 - (Date.now() % 60_000) + 40); };
    next();
    return () => window.clearTimeout(t);
  }, []);
  return now;
}
/** What waits on Inbox: new tasks to sort, overdue tasks and client emails. */
export function useWaiting(now: number) {
  const s = useVault();
  return useMemo(() => {
    const st = settingsData(s);
    const late = splitOverdue(todos(s).filter((d) => d.data.aiInbox !== true), now, overdueZone(st.tmHomeTz)).overdue.length;
    return { late, fresh: isRedAccount(s) ? (st.suggestions || []).length : 0, mail: mailOnSnap(s) ? openReplies(s).length : 0 };
  }, [s, now]);
}

export function MacTop({ headline }: { headline: ReactNode }) {
  const s = useVault();
  const st = settingsData(s);
  const now = useMinute();
  const tv = useTickVer();
  const day = useDayView(now);   // a day ended early counts to the next day's end
  const tz = overdueZone(st.tmHomeTz);
  const wait = useWaiting(now);
  const { done, all } = useMemo(() => {
    const every = todos(s), t = Date.now();
    const lists = tabLists(every, cleanGroups(st.tmGroups), todayISO(), { now: t, tz }, landDayNow(s, t));
    const seen = new Map<string, boolean>();
    for (const l of [lists.ranked, lists.daily, ...lists.groups.values()]) for (const d of l) seen.set(d.id, tickView(d.id, !!d.data.done).done);
    for (const d of completedList(every, "today", t, tz, resetMinOf(st))) seen.set(d.id, tickView(d.id, true).done);
    return { done: [...seen.values()].filter(Boolean).length, all: seen.size };
  }, [s, st, tz, tv, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const calls = useMemo(() => upcoming(s).filter((m) => m.start.getTime() - now < 12 * 3_600_000), [s, now]);   // tomorrow's calls wait in Meetings
  const next = calls[0], then = calls[1];
  const began = next ? next.start.getTime() <= now : false;
  const date = new Date(now).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const words = day.st.target !== null && day.st.target - now > 24 * 3_600_000 ? MW.leftNext : MW.left;
  return (
    <div className="mm-top" onMouseDown={(e) => e.stopPropagation()}>
      <div className="mm-head">
        <div className="mm-head-t">{headline}<p>{date}</p></div>
        <button type="button" className="mm-btn mm-end" onClick={endDayNow}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 18h19M6.5 18a5.5 5.5 0 0 1 11 0M12 3v5.5M9.4 6.3L12 8.9l2.6-2.6" /></svg>
          {MW.end}
        </button>
      </div>
      <div className="mm-day">
        <span className="mm-day-left"><DayCountdown /><span className="mm-day-w">{words}</span></span>
        <span className="mm-day-done num">{all ? (done === all ? MW.allDone : MW.done(done, all)) : MW.nothing}</span>
        <div className="mm-track" role="progressbar" aria-valuemin={0} aria-valuemax={all} aria-valuenow={done} aria-label={MW.done(done, all)}>
          <i style={{ transform: `scaleX(${all ? done / all : 0})` }} />
        </div>
      </div>
      {next && (
        <div className={`mm-next${began ? " now" : ""}`}>
          <button type="button" className="mm-next-b" onClick={() => { sfx.click(); setPane("meetings"); }}>
            <span className="mm-next-t num">{clock(next.start)}</span>
            <span className="mm-next-n"><b>{st.privateMode ? MW.meetings : next.title}</b>
              <em><span>{began ? MW.now : MW.inMin(Math.ceil((next.start.getTime() - now) / 60_000))}</span>{then && !st.privateMode ? MW.after(clock(then.start), then.title) : null}</em></span>
          </button>
          {next.link && <a className="mm-btn mm-join" href={next.link} target="_blank" rel="noopener noreferrer">{MW.join}</a>}
        </div>
      )}
      {(wait.late > 0 || wait.fresh > 0 || wait.mail > 0) && (
        <div className="mm-notes">
          {wait.late > 0 && <Note late onClick={() => setPane("inbox")}>{MW.late(wait.late)}</Note>}
          {wait.fresh > 0 && <Note onClick={() => { setPane("inbox"); window.setTimeout(() => document.querySelector<HTMLElement>(".tm-overlay:not(.tm-docked) .nt-bubble")?.click(), 60); }}>{MW.sort(wait.fresh)}</Note>}
          {wait.mail > 0 && <Note onClick={() => setPane("inbox")}>{MW.mail(wait.mail)}</Note>}
        </div>
      )}
      {!!lullNow() && <Note onClick={(e) => sleepPressed(e.currentTarget)}>{MW.asleep}</Note>}
      {dndActive(st.dnd, now) && <Note onClick={() => document.querySelector<HTMLElement>(".tm-overlay:not(.tm-docked) .tm-menu-dock .dnd-btn")?.click()}>{MW.dnd}</Note>}
    </div>
  );
}
function Note({ late, onClick, children }: { late?: boolean; onClick: (e: React.MouseEvent<HTMLElement>) => void; children: ReactNode }) {
  return (
    <button type="button" className={`mm-note${late ? " late" : ""}`} onClick={(e) => { sfx.click(); onClick(e); }}>{children}
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
    </button>
  );
}

/** The end of the list: the last thing on it is ending the day. */
export function MacFoot() {
  return (
    <div className="mm-foot" onMouseDown={(e) => e.stopPropagation()}>
      <button type="button" className="mm-btn mm-end-big" onClick={endDayNow}>{MW.endLine}</button>
      <button type="button" className="mm-quiet" onClick={() => { sfx.click(); goToPage(PLUS_RIGHT); }}>{MW.newList}</button>
    </div>
  );
}
