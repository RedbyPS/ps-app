// The Gym's first page on the phone (Master 2.00): today's session, and Start under the thumb. It takes the place of the old
// home and the old start card, which said the same thing twice. Below the session: the week, the last workout, sleep and runs,
// then every other screen of the Gym as shortcuts. Nothing here is in a menu.
import { useMemo, useState } from "react";
import { canContinueWorkout, exKey, fmtKg, lastTime, liveSets, targetLine, weekStats, type FitDay, type FitProgram, type NextDay } from "../../core/fitness";
import { dayKey, gymPrefs, gymTimes } from "../../core/gym";
import { settingsData } from "../../core/select";
import { isRedAccount } from "../../core/account";
import { homeTz } from "../../core/tz";
import { todayISO, useVault } from "../../ui/kit";
import { haptic } from "../bridge";
import { continueWorkout, savePrefs, startDay, type FitView } from "../../fitness/store";
import { exDone, liveList, progress, weekDots } from "../../fitness/gym-logic";
import { fmtDay, fmtDayShort, plural } from "../../fitness/hist-logic";
import { agoWord, dayAfter, dayMinutes, lastFinished, soonWord, type FitArg, type FitSection } from "../../fitness/nav-logic";
import { SleepToday } from "../../fitness/Sleep";
import { ActivityRow } from "../../fitness/Activity";
import { SetupCard } from "../../fitness/Setup";
import { endSetup, useSetupDraft } from "../../fitness/setup-store";
import { ExPic } from "../../fitness/ExPic";
import { Info } from "../../fitness/Info";
import { Overlay } from "../../fitness/Overlay";
import type { FitTheme } from "../../fitness/theme";
import { D, Ico, SheetHead, Shortcuts, SyncAndLight } from "./GymParts";
import { GX } from "./gymwords";

/** "Pull", or "Day 3" when the day has no name of its own. The developer's own names, as he wrote them. */
const dayTitle = (d: { name: string; title?: string | null }) => d.title || d.name;

export function GymHome({ v, theme, go, onClose }: { v: FitView; theme: FitTheme | null; go: (s: FitSection, arg?: FitArg) => void; onClose: () => void }) {
  const today = todayISO();
  const [busy, setBusy] = useState(false), [pick, setPick] = useState(false), [failed, setFailed] = useState(false);
  const p = v.program, next = v.next, day = p && next ? p.data.days[next.dayIndex] ?? null : null;
  const draft = useSetupDraft(v);
  const start = (o: Parameters<typeof startDay>[0] = {}) => {
    if (busy) return;
    setBusy(true); haptic("press");
    startDay(o).then(() => { setBusy(false); go("gym"); }, () => { setBusy(false); haptic("reject"); });
  };
  const newest = v.workouts[0], again = !v.open && newest && canContinueWorkout(newest.id, v.workouts, Date.now()) ? newest : null;
  const resume = () => {
    if (!again || busy) return;
    setBusy(true); haptic("press");
    continueWorkout(again.id).then((ok) => { setBusy(false); if (ok) go("gym"); else setFailed(true); }, () => { setBusy(false); setFailed(true); });
  };

  let title: string, sub: string, dock, list = null;
  if (v.open) {
    const w = v.open.data, pr = progress(w), d = v.programs.find((x) => x.id === w.programId)?.data.days.find((x) => x.id === w.dayId);
    title = dayTitle({ name: w.dayName, title: d?.title }); sub = `${w.dayId ? `Week ${w.week}${d?.title ? `, ${w.dayName}` : ""}, ` : ""}${GX.setsOf(pr.done, pr.total)} done`;
    list = <ol className="gx-day">{liveList(w).map((e) => { const s = liveSets(e), n = s.filter((x) => x.done).length; return <ExRow key={e.id} exId={e.exId} name={e.name} line={GX.setsOf(n, s.length)} done={exDone(e)} />; })}</ol>;
    dock = <button type="button" className="gy-go" onClick={() => { haptic("press"); go("gym"); }}>{GX.cont} {w.dayName}</button>;
  } else if (p && next && day) {
    title = dayTitle(day); sub = `Week ${next.week}${day.title ? `, ${day.name}` : ""}${day.exercises.length ? `, ${GX.about(dayMinutes(day, v.prefs))}` : ""}`;
    list = <DayList v={v} day={day} />;
    dock = (
      <>
        <button type="button" className="gy-go" onClick={() => start()} disabled={busy}>{GX.start} {day.name}</button>
        <div className="gy-two">
          <button type="button" className="gy-btn" onClick={() => { haptic("press"); setPick(true); }}>{GX.other}</button>
          <button type="button" className="gy-btn" onClick={() => start({ free: true })} disabled={busy}>{GX.free}</button>
        </div>
      </>
    );
  } else {
    title = p ? GX.noDays : GX.noPlan; sub = GX.noPlanLine;
    dock = (
      <>
        <button type="button" className="gy-go" onClick={() => { haptic("press"); go(p || draft ? "plan" : "setup"); }}>{p || draft ? GX.build : GX.setup}</button>
        <div className={p || draft ? "" : "gy-two"}>
          <button type="button" className="gy-btn" onClick={() => start({ free: true })} disabled={busy}>{GX.free}</button>
          {!p && !draft && <button type="button" className="gy-btn" onClick={() => { haptic("press"); go("plan"); }}>{GX.build}</button>}
        </div>
      </>
    );
  }
  return (
    <div className="gx gx-home">
      <div className="gx-scroll">
        <header className="gx-top">
          <div className="gx-top-t">
            <h1 className="gy-big">{title}{!p && <Info k="program" />}</h1>
            <p className="gy-p">{sub}</p>
            {!v.open && next?.locked && day && <p className="gy-p gy-gold">{GX.repeating(day.name)}<Info k="repeat-day" /></p>}
          </div>
          <button type="button" className="gx-ic" onClick={onClose} aria-label={GX.close}><Ico d={D.x} /></button>
        </header>
        {draft && !v.open && <div className="gx-draft"><SetupCard d={draft} onOpen={() => go("setup")} onDiscard={() => { void endSetup(); }} /></div>}
        {list}
        {again && <button type="button" className="gy-row gx-again" disabled={busy} onClick={resume}><span className="gy-row-t"><b>{GX.resume}</b>{failed && <small role="status">{GX.resumeFail}</small>}</span><Ico d={D.right} size={18} /></button>}
        <Week v={v} today={today} p={p} next={next} day={day} go={go} />
        <h2 className="gy-h2 gx-sec">{GX.everything}</h2>
        <Shortcuts onPick={(k) => go(k)} />
        <SyncAndLight theme={theme} />
      </div>
      <div className="gx-dock">{dock}</div>
      {pick && p && next && (
        <div className="fg gx-over"><Overlay label={GX.other} onClose={() => setPick(false)}>
          {(close) => (
            <div className="gx-sheet">
              <SheetHead title={GX.other} close={close} />
              <p className="gy-p gx-sheet-p">{GX.otherLine}</p>
              <div className="gx-full">
                {p.data.days.map((d) => (
                  <button key={d.id} type="button" className="gy-row" onClick={() => { close(); start({ dayId: d.id }); }}>
                    <span className="gy-row-t"><b>{d.name}{d.title ? `, ${d.title}` : ""}</b><small>{d.exercises.map((e) => e.name).join(", ") || GX.nothing}</small></span>
                    {d.id === next.dayId && <span className="gy-row-v gy-gold">{GX.nextInOrder}</span>}
                  </button>
                ))}
                <button type="button" className="gy-row" onClick={() => { close(); start({ free: true }); }}><span className="gy-row-t"><b>{GX.free}</b><small>{GX.freeLine}</small></span></button>
                {day && <Repeat pid={p.id} next={next} name={day.name} />}
              </div>
            </div>
          )}
        </Overlay></div>
      )}
    </div>
  );
}
function Repeat({ pid, next, name }: { pid: string; next: NextDay; name: string }) {
  const [now, setNow] = useState<boolean | null>(null);
  const on = now ?? next.locked;
  return (
    <button type="button" className="gy-row" role="switch" aria-checked={on} onClick={() => { haptic("press"); setNow(!on); void savePrefs({ lock: on ? null : { programId: pid, dayId: next.dayId } }); }}>
      <span className="gy-row-t"><b>{GX.repeat(name)}</b><small>{GX.repeatLine}</small></span><i className={`gx-switch${on ? " on" : ""}`} aria-hidden="true" />
    </button>
  );
}
function ExRow({ exId, name, line, side, done }: { exId: string | null; name: string; line: string; side?: string; done?: boolean }) {
  return (
    <li className={`gy-row${done ? " done" : ""}`}><ExPic exId={exId} name={name} size={54} className="gx-pic" />
      <span className="gy-row-t"><b>{name}</b>{line && <small>{line}</small>}</span>{side && <span className="gy-row-v gx-kg">{side}</span>}{done && <span className="gy-gold"><Ico d={D.tick} w={3} /></span>}</li>
  );
}
/** Today's exercises: what the plan says, or what was done last time where it says nothing. */
function DayList({ v, day }: { v: FitView; day: FitDay }) {
  if (!day.exercises.length) return <p className="gy-p gx-none">{GX.noEx}</p>;
  return (
    <ol className="gx-day">
      {day.exercises.map((e) => {
        const last = lastTime(exKey(e), v.workouts), top = last?.sets.reduce((a, b) => ((b.kg ?? 0) > (a.kg ?? 0) ? b : a));
        const line = targetLine(e.sets) || (last ? plural(last.sets.length, "set") : "");
        return <ExRow key={e.id} exId={e.exId} name={e.name} line={line} side={top?.kg ? `${fmtKg(top.kg)} ${e.perSide ? GX.each : GX.kg}` : ""} />;
      })}
    </ol>
  );
}
function Week({ v, today, p, next, day, go }: { v: FitView; today: string; p: { data: FitProgram } | null; next: NextDay | null; day: FitDay | null; go: (s: FitSection, arg?: FitArg) => void }) {
  const st = weekStats(v.workouts, today, v.prefs.weekGoal ?? 3), last = useMemo(() => lastFinished(v.workouts), [v.workouts]);
  const vault = useVault(), gym = gymPrefs(settingsData(vault).gym, isRedAccount(vault));
  const tz = homeTz(), now = Date.now(), key = dayKey(now, tz), trained = v.workouts.some((w) => w.data.date === today && (w.data.endedAt || w.id === v.open?.id));
  const slot = gymTimes(gym, now, tz, 8).find((g) => g.at > now && !(trained && g.day === key)) ?? null;
  const after = v.open && next && day && next.dayId !== v.open.data.dayId ? { name: day.name, title: day.title } : dayAfter(p, next);
  const sets = last ? last.data.exercises.reduce((c, e) => c + (e.removed ? 0 : e.sets.filter((s) => s.done && !s.warm && !s.gone).length), 0) : 0;
  return (
    <section className="gx-week">
      <h2 className="gy-h2 gx-sec">{GX.week}</h2>
      <button type="button" className="gy-row" onClick={() => { haptic("press"); go("history"); }}>
        <span className="gy-row-t"><b>{GX.weekOf(st.count, st.goal)}</b>{st.streakWeeks > 1 && <small>{GX.inRow(st.streakWeeks)}</small>}</span>
        <span className="gx-dots" aria-hidden="true">{weekDots(st.count, st.goal).map((on, i) => <i key={i} className={on ? "on" : ""} />)}</span>
      </button>
      {last && (
        <button type="button" className="gy-row" onClick={() => { haptic("press"); go("history", { k: "w", id: last.id }); }}>
          <span className="gy-row-t"><b>{GX.last}</b><small>{last.data.dayName}{sets ? `, ${plural(sets, "set")}` : ""}</small></span><span className="gy-row-v">{agoWord(last.data.date, today, fmtDayShort)}</span>
        </button>
      )}
      {after && <button type="button" className="gy-row" onClick={() => { haptic("press"); go("plan"); }}><span className="gy-row-t"><b>{GX.after}</b></span><span className="gy-row-v">{after.name}{after.title ? `, ${after.title}` : ""}</span></button>}
      {slot && <button type="button" className="gy-row" onClick={() => { haptic("press"); go("settings"); }}><span className="gy-row-t"><b>{GX.nextGym}</b></span><span className="gy-row-v">{soonWord(slot.day, key, (d) => fmtDay(d).split(" ")[0])} {gym.time}</span></button>}
      <SleepToday v={v} onOpen={() => go("sleep")} compact />
      <ActivityRow v={v} />
    </section>
  );
}
