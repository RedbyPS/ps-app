import { useEffect, useMemo, useRef, useState } from "react";
import { askMeetingTime, askStatus, installBridge, useAssist } from "../assist";
import { finishMeetingFollowup } from "../core/actions";
import { followupTemplate, nextCallPlan, relatedTask, type CallPlan } from "../core/meetingfollowup";
import type { Doc, Meeting } from "../core/model";
import { allTodos, calendarSnap, meetings } from "../core/select";
import { plusDays } from "../core/repeat";
import { homeTz } from "../core/tz";
import { vaultStore } from "../core/vault";
import { MASTER_MAC } from "../master";
import { fmtDateTime, Modal, toast, useVault } from "../ui/kit";
import "./meeting-followups.css";

const day = 86_400_000;
const stamp = (ts: number) => fmtDateTime(new Date(ts).toISOString());

export function MeetingFollowups() {
  const s = useVault();
  const [show, setShow] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [snoozed, setSnoozed] = useState<string | null>(null);
  const zone = homeTz();
  const calendar = useMemo(() => calendarSnap(s)?.data, [s]);
  const list = useMemo(() => meetings(s).filter((m) => m.data.source === "fireflies" && Date.parse(m.data.date) <= now &&
    now - Date.parse(m.data.date) < 45 * day).slice(0, 30), [s, now]);
  const tasks = useMemo(() => allTodos(s).map((d) => d.data), [s]);
  const plans = useMemo(() => {
    if (!calendar) return [];
    return list.flatMap((m) => {
      const plan = nextCallPlan(m.data, calendar, zone, now);
      return plan ? [{ m, plan }] : [];
    });
  }, [list, calendar, zone, now]);
  const alert = plans.find(({ m, plan }) => {
    if (plan.alreadyBooked?.start) {
      const until = Date.parse(plan.alreadyBooked.start) - now;
      return until > 0 && until <= day && m.data.actionItems.some((item) => !m.data.addedToTodo?.includes(item) &&
        !relatedTask(item, m.data.clientId, tasks, Date.parse(m.data.date)));
    }
    return plan.usual != null && plan.usual - now <= day;
  });
  const signal = alert ? alert.m.id + ":" + (alert.plan.alreadyBooked?.start || alert.plan.usual) : null;
  const account = s.status === "unlocked" && s.role === "owner" ? s.userId : null;
  useEffect(() => {
    if (!account || !list.length) return;
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [account, list.length]);
  useEffect(() => { setShow(false); setSnoozed(null); }, [account]);
  if (!account || !list.length) return null;
  return <>
    <button type="button" className="btn ghost sm" onClick={() => { setNow(Date.now()); setShow(true); }}>Meeting follow-ups</button>
    {signal && signal !== snoozed && !show && alert && <aside className="mf-notice" aria-label="Fireflies follow-up">
      <strong>{alert.m.data.title}</strong>
      <span>{alert.plan.alreadyBooked ? "Review action items before your next call." : "Your usual call time is coming up. There is no matching calendar event."}</span>
      <div className="row"><button className="btn primary sm" onClick={() => setShow(true)}>Review</button>
        <button className="btn quiet sm" onClick={() => setSnoozed(signal)}>Dismiss</button></div>
    </aside>}
    {show && <Modal title="Meeting follow-ups" onClose={() => { setShow(false); setSnoozed(signal); }} wide>
      <FollowupReview key={account} account={account} list={list} plans={plans} initial={alert?.m.id} />
    </Modal>}
  </>;
}

function localSlotLabel(start: number, zone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    .format(start).replace(/[^A-Za-z0-9 +:/,.-]/g, " ");
}

function FollowupReview({ account, list, plans, initial }: {
  account: string; list: Doc<Meeting>[]; plans: { m: Doc<Meeting>; plan: CallPlan }[]; initial?: string;
}) {
  const [id, setId] = useState(initial ?? list[0].id);
  const meeting = list.find((m) => m.id === id) ?? list[0];
  const plan = plans.find((p) => p.m.id === meeting.id)?.plan;
  return <div className="stack">
    <label className="field">Recorded call
      <select className="select" value={meeting.id} onChange={(e) => setId(e.currentTarget.value)}>
        {list.map((m) => <option key={m.id} value={m.id}>{m.data.title} ({fmtDateTime(m.data.date)})</option>)}
      </select>
    </label>
    <ReviewCall key={meeting.id} meeting={meeting} plan={plan} account={account} />
  </div>;
}

function ReviewCall({ meeting, plan, account }: { meeting: Doc<Meeting>; plan?: CallPlan; account: string }) {
  const s = useVault();
  const { status } = useAssist();
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [title, setTitle] = useState(plan?.title ?? meeting.data.title);
  const [guests, setGuests] = useState((plan?.guests ?? []).join(", "));
  const [thinking, setThinking] = useState(false);
  const cancel = useRef<(() => void) | null>(null);
  const slots = plan?.slots;
  const slot = selected !== null ? slots?.[selected] : null;
  const zone = homeTz();
  const slotIdentity = slots?.map((x) => x.start + "/" + x.end).join(",");
  const next = plan?.alreadyBooked;
  useEffect(() => {
    if (!MASTER_MAC) return;
    const disconnect = installBridge();
    askStatus();
    return disconnect;
  }, []);
  useEffect(() => {
    setSelected(null);
    setThinking(false);
    return () => cancel.current?.();
  }, [slotIdentity, zone]);
  const ask = () => {
    if (!slots?.length || vaultStore.get().userId !== account || thinking) return;
    setThinking(true);
    setError("");
    cancel.current = askMeetingTime(slots.map((x) => localSlotLabel(x.start, zone)), (pick) => {
      if (vaultStore.get().userId !== account) return;
      setThinking(false);
      if (pick === null) { setError("Your AI could not choose a time. You can still select one below."); return; }
      setSelected(pick);
    });
  };
  const canAsk = MASTER_MAC && status && status.pick !== "apple" && (status.providers[status.pick]?.ready ||
    (status.backup && status.providers[status.pick === "claude" ? "chatgpt" : "claude"]?.ready));
  const items = meeting.data.actionItems.filter((item) => !meeting.data.addedToTodo?.includes(item));
  const known = allTodos(s).map((d) => d.data);
  const isoDay = (at: Date) => at.toLocaleDateString("sv-SE", { timeZone: zone });
  const today = isoDay(new Date());
  const beforeCall = next?.start ? plusDays(isoDay(new Date(next.start)), -1) : null;
  const due = beforeCall && beforeCall < today ? today : beforeCall;
  return <div className="stack">
    {items.length > 0 && <section className="stack tight" aria-label="Fireflies action items">
      <h3 className="h3">Action items from Fireflies</h3>
      {items.map((item) => <FollowupItem key={item} value={item} meeting={meeting} account={account}
        match={relatedTask(item, meeting.data.clientId, known, Date.parse(meeting.data.date))}
        due={due} />)}
    </section>}
    <section className="stack tight" aria-label="Next call">
      <h3 className="h3">Next call</h3>
      {next?.start ? <p className="muted">Already on your calendar for {stamp(Date.parse(next.start))}.</p>
        : !slots?.length ? <p className="muted">Refresh your calendar to check for available times.</p>
        : <>
          {canAsk && <div className="stack tight">
            <p className="muted small">Your AI receives the available time options. Call notes and guests stay in Master.</p>
            <button type="button" className="btn ghost" disabled={thinking} onClick={ask}>{thinking ? "Finding a time…" : "Ask AI to choose a time"}</button>
            {error && <p role="status">{error}</p>}
          </div>}
          <label className="field">Time in {zone}
            <select className="select" value={selected ?? ""} onChange={(e) => setSelected(e.currentTarget.value ? Number(e.currentTarget.value) : null)}>
              <option value="">Choose a time</option>
              {slots.map((candidate, index) => <option value={index} key={candidate.start}>{localSlotLabel(candidate.start, zone)}</option>)}
            </select>
          </label>
          {slot && <div className="stack tight">
            <label className="field">Title<input className="input" value={title} maxLength={160} onChange={(e) => setTitle(e.currentTarget.value)} /></label>
            <label className="field">Guest email addresses<input className="input" value={guests} onChange={(e) => setGuests(e.currentTarget.value)} /></label>
            <p className="muted small">Review the title, times and guests. Google Calendar opens an editable draft. Save it there when it is ready.</p>
            {title.trim() && <a className="btn primary" href={followupTemplate(title.trim(), guests.split(",").map((email) => email.trim()), slot, zone)}
              target="_blank" rel="noopener noreferrer" onClick={(e) => {
                const active = vaultStore.get();
                if (active.status !== "unlocked" || active.userId !== account) e.preventDefault();
              }}>Review in Google Calendar</a>}
          </div>}
        </>}
    </section>
  </div>;
}

function FollowupItem({ value, meeting, account, match, due }: {
  value: string; meeting: Doc<Meeting>; account: string; match?: { title: string; done: boolean }; due: string | null;
}) {
  const [title, setTitle] = useState(value);
  const [p1, setP1] = useState(false);
  const [busy, setBusy] = useState(false);
  const finish = async (add: boolean) => {
    if (busy || (add && !title.trim()) || vaultStore.get().userId !== account) return;
    setBusy(true);
    try {
      await finishMeetingFollowup(account, meeting.id, value, add ? { title: title.trim().slice(0, 500), p1, due } : undefined);
      toast(add ? (due ? `Task added for ${due}` : "Added to your list") : "Marked as already on your list");
    } catch { toast("Could not save the action item. Try again."); }
    finally { setBusy(false); }
  };
  return <div className="mf-item stack tight">
    <label className="field">Task title<input className="input" value={title} maxLength={500} onChange={(e) => setTitle(e.currentTarget.value)} /></label>
    {match && <p className="muted small">Is this the same task as “{match.title}”? It is {match.done ? "completed" : "already on your list"}.</p>}
    <div className="row wrap-ok">
      <label className="row"><input type="checkbox" checked={p1} onChange={(e) => setP1(e.currentTarget.checked)} /> Priority 1</label>
      {due && <span className="muted small">Due {due}</span>}
      <button type="button" className="btn ghost sm" disabled={busy || !title.trim()} onClick={() => void finish(true)}>{match ? "Add as a separate task" : "Add to my list"}</button>
      {match && <button type="button" className="btn quiet sm" disabled={busy} onClick={() => void finish(false)}>Same task</button>}
    </div>
  </div>;
}
