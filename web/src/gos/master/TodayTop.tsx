// The top of Today in the Master phone design: what day it is, how much of it is left, how much is done, what is next, and
// End day, all without a tap. It draws inside the list (views/TaskMap.tsx Overlay `top`), so it scrolls away with it.
// Everything here reads what the app already has: the day countdown is the real one (views/DayCountdown.tsx), End day taps
// the real End day button (views/TaskMap.tsx EndDay), New tasks and Overdue open the Inbox page where they live.
import { useEffect, useMemo, useState } from "react";
import { settingsData, todos } from "../../core/select";
import { cleanGroups, tabLists } from "../../core/groups";
import { completedList } from "../../core/completed";
import { overdueZone, splitOverdue } from "../../core/overdue";
import { resetMinOf } from "../../core/resetday";
import { landDayNow } from "../../clients/clientsday";
import { DayCountdown, useDayView } from "../../views/DayCountdown";
import { tickView, upcoming, useTickVer } from "../../views/TaskMap";
import { todayISO, useVault } from "../../ui/kit";
import { dndActive } from "../../core/dnd";
import { primeSfx } from "../../ui/sfx";
import { haptic } from "../bridge";
import { lullNow, sleepPressed } from "../../sleepmode/lullaby";
import { isRedAccount } from "../../core/account";
import { MX } from "./words";
import { goToPage } from "../../views/ListPager";
import { PLUS_RIGHT } from "../../core/lists";

/** The page asks the phone layer for a page (GosLayer listens): Inbox for New tasks and Overdue, Meetings for the next call. */
export const goPage = (page: "plan" | "inbox", find?: string) => window.dispatchEvent(new CustomEvent("mx-go", { detail: { page, find } }));
/** End day: the real button, wherever the list draws it (the rules check or the question comes up as it always did). */
export function endDayNow() {
  haptic("press"); primeSfx();
  document.querySelector<HTMLElement>(".gos-home .tm-tr [aria-label^='End your day']")?.click();
}

const clock = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let t = 0;
    const next = () => { t = window.setTimeout(() => { setNow(Date.now()); next(); }, 60_000 - (Date.now() % 60_000) + 40); };
    next();
    return () => window.clearTimeout(t);
  }, []);
  return now;
}

export function TodayTop() {
  const s = useVault();
  const st = settingsData(s);
  const now = useMinute();
  const tv = useTickVer();
  const day = useDayView(now);   // a day ended early counts to the next day's end
  const tz = overdueZone(st.tmHomeTz);
  const { done, all, late } = useMemo(() => {
    const every = todos(s), t = Date.now();
    const lists = tabLists(every, cleanGroups(st.tmGroups), todayISO(), { now: t, tz }, landDayNow(s, t));
    const seen = new Map<string, boolean>();
    for (const l of [lists.ranked, lists.daily, ...lists.groups.values()]) for (const d of l) seen.set(d.id, tickView(d.id, !!d.data.done).done);
    for (const d of completedList(every, "today", t, tz, resetMinOf(st))) seen.set(d.id, tickView(d.id, true).done);
    return { done: [...seen.values()].filter(Boolean).length, all: seen.size, late: splitOverdue(every.filter((d) => d.data.aiInbox !== true), t, tz).overdue.length };
  }, [s, st, tz, tv, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = useMemo(() => upcoming(s)[0] ?? null, [s, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const soon = next && next.start.getTime() - now < 12 * 3_600_000 ? next : null;   // tomorrow's call waits on Meetings
  const fresh = isRedAccount(s) ? (st.suggestions || []).length : 0;   // New tasks is on that account only (views/TaskMap.tsx)
  const dndOn = dndActive(st.dnd, now);
  const title = st.tmHeadline && st.tmHeadline !== "Mission agenda" ? st.tmHeadline : MX.today;   // The developer's own headline still wins
  const date = new Date(now).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const began = soon ? soon.start.getTime() <= now : false;
  return (
    <div className="mx-top">
      <div className="mx-head">
        <div className="mx-head-t"><h1>{title}</h1><p>{date}</p></div>
        <button type="button" className="mx-end" onClick={endDayNow}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 18h19M6.5 18a5.5 5.5 0 0 1 11 0M12 3v5.5M9.4 6.3L12 8.9l2.6-2.6" /></svg>
          {MX.end}
        </button>
      </div>
      <div className="mx-day">
        <div className="mx-day-n">
          <span className="mx-day-left"><DayCountdown /><span className="mx-day-w">{day.st.target !== null && day.st.target - now > 24 * 3_600_000 ? MX.leftNext : MX.left}</span></span>
          <span className="mx-day-done num">{all ? (done === all ? MX.allDone : MX.done(done, all)) : MX.nothing}</span>
        </div>
        <div className="mx-track" role="progressbar" aria-valuemin={0} aria-valuemax={all} aria-valuenow={done} aria-label={MX.done(done, all)}>
          <i style={{ transform: `scaleX(${all ? done / all : 0})` }} />
        </div>
      </div>
      {soon && (
        <div className={`mx-next${began ? " now" : ""}`}>
          <button type="button" className="mx-next-b" onClick={() => goPage("plan")}>
            <span className="mx-next-t num">{clock(soon.start)}</span>
            <span className="mx-next-n"><b>{st.privateMode ? MX.meetings : soon.title}</b><em>{began ? MX.now : MX.inMin(Math.ceil((soon.start.getTime() - now) / 60_000))}</em></span>
          </button>
          {soon.link && <a className="mx-join" href={soon.link} target="_blank" rel="noopener noreferrer" onClick={() => haptic("press")}>{MX.join}</a>}
        </div>
      )}
      {(fresh > 0 || late > 0) && (
        <div className="mx-notes">
          {late > 0 && <button type="button" className="mx-note late" onClick={() => goPage("inbox", ".tm-overdue")}>{MX.late(late)}<Go /></button>}
          {fresh > 0 && <button type="button" className="mx-note" onClick={() => goPage("inbox", "@new")}>{MX.sort(fresh)}<Go /></button>}
        </div>
      )}
      {!!lullNow() && <button type="button" className="mx-dnd" onClick={(e) => { haptic("press"); sleepPressed(e.currentTarget); }}>{MX.asleep}<Go /></button>}
      {dndOn && <button type="button" className="mx-dnd" onClick={() => { haptic("press"); document.querySelector<HTMLElement>(".gos-menu-dnd .dnd-btn")?.click(); }}>{MX.dnd}<Go /></button>}
    </div>
  );
}
const Go = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>;

/** The end of the list: the last thing on it is ending the day. */
export function TodayEnd() {
  return (
    <div className="mx-foot">
      <button type="button" className="mx-end-big" onClick={endDayNow}>{MX.endLine}</button>
      <button type="button" className="mx-new-list" onClick={() => { haptic("press"); goToPage(PLUS_RIGHT); }}>{MX.newList}</button>
    </div>
  );
}
