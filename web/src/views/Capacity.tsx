// Capacity warnings (next release; design master-capacity v2 section 2.7). Three pieces, all drawn from src/capacity.ts and
// worded only from core/capacitywords.ts (drafts until the developer approves the exact words):
// - CapacityBody: Settings, Sync and account, Capacity (Mac, website, phone). Opening it asks for a reading when one is due.
// - CapacityLine: the persistent line under the list headline (Mac Tab list, phone list, website) for a block (while it
//   lasts), a warning (until dismissed) or the repeat signal (once per episode). Grace's saving words win elsewhere.
// - CapacityLockNote: the lock and sign in screens, the block's first line only (no account details, no readings).
import { useEffect } from "react";
import { capAct, useBlockLine, useCapacity } from "../capacity";
import { PLANS, PLAN_LABEL, lockNote, rowLines, rowName, scopeName, type Plan } from "../core/capacity";
import { CW, fill } from "../core/capacitywords";
import "./capacity.css";

const USAGE_URL = "https://supabase.com/dashboard/org/_/usage";
const BILLING_URL = "https://supabase.com/dashboard/org/_/billing";
/** The next date the entered reset day falls on (the person's own date, so shown as theirs). */
function nextReset(day: number, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), day);
  if (d.getTime() <= now.getTime()) d.setMonth(d.getMonth() + 1);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "long" });
}

export function CapacityBody() {
  const v = useCapacity();
  useEffect(() => { capAct({ op: "panel" }); }, []);
  const now = Date.now();
  const cloud = v.rows.filter((r) => r.project !== "device");
  const device = v.rows.filter((r) => r.project === "device");
  return (
    <div className="cap-body">
      {v.open && <div className="cap-set">
        <label className="cap-field"><span>{CW.plan}</span>
          <select value={v.plan ?? ""} onChange={(e) => capAct({ op: "plan", plan: e.target.value || null })}>
            <option value="">{CW.planNone}</option>
            {PLANS.map((p: Plan) => <option key={p} value={p}>{PLAN_LABEL[p]}</option>)}
          </select>
        </label>
        <p className="gs-set-note">{CW.planNote}</p>
        <label className="cap-field"><span>{CW.resetDay}</span>
          <select value={v.resetDay ?? ""} onChange={(e) => capAct({ op: "reset", day: e.target.value ? Number(e.target.value) : null })}>
            <option value="">{CW.planNone}</option>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <p className="gs-set-note">{v.resetDay ? fill(CW.resetsEntered, { date: nextReset(v.resetDay) }) : CW.resetDayNote}</p>
      </div>}
      {v.open && <ul className="cap-rows">
        {cloud.map(({ reading: r, project }) => {
          const l = rowLines(r, now);
          return (
            <li key={`${project}:${r.kind}`} className={`cap-row cap-${r.state}`} data-kind={r.kind} data-bound={r.bound}>
              <div className="cap-name"><b>{project === "cincee" ? CW.cincee : rowName(r)}</b><span>{scopeName(r)}</span></div>
              <p className="cap-value">{l.value}</p>
              {l.notes.map((n) => <p key={n} className="cap-note">{n}</p>)}
            </li>
          );
        })}
      </ul>}
      {v.partial && <p className="gs-set-note">{CW.partial}</p>}
      <ul className="cap-rows">
        {device.map(({ reading: r }) => {
          const l = rowLines(r, now);
          return (
            <li key={r.kind} className={`cap-row cap-${r.state}`} data-kind={r.kind}>
              <div className="cap-name"><b>{rowName(r)}</b><span>{scopeName(r)}</span></div>
              <p className="cap-value">{l.value}</p>
              {l.notes.map((n) => <p key={n} className="cap-note">{n}</p>)}
            </li>
          );
        })}
      </ul>
      <div className="cap-actions">
        <button type="button" className="cap-btn" disabled={v.busy} onClick={() => capAct({ op: "measure" })}>{CW.measureNow}</button>
        {v.open && <a className="cap-btn ghost" href={USAGE_URL} target="_blank" rel="noopener noreferrer">{CW.openUsage}</a>}
        {v.open && <a className="cap-btn ghost" href={BILLING_URL} target="_blank" rel="noopener noreferrer">{CW.openBilling}</a>}
      </div>
    </div>
  );
}

export function CapacityLine() {
  const v = useCapacity();
  const line = v.line;
  if (!line) return null;
  const [first, ...rest] = line.lines;
  return (
    <div className={`cap-line cap-line-${line.kind}`} data-cap={line.kind} role="status" aria-live="polite">
      <p className="cap-line-main">
        <span className="cap-dot" aria-hidden="true" />
        <span className="cap-line-text" key={line.key}>{first}</span>
        {line.dismissable && <button type="button" className="cap-x" aria-label="Dismiss" onClick={() => capAct({ op: "dismiss", key: line.key })}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>}
      </p>
      {rest.map((t) => <p key={t} className="cap-line-more">{t}</p>)}
      {line.kind === "block" && <div className="cap-line-row">
        <a className="cap-btn ghost sm" href={BILLING_URL} target="_blank" rel="noopener noreferrer">{CW.openBilling}</a>
        <a className="cap-btn ghost sm" href={USAGE_URL} target="_blank" rel="noopener noreferrer">{CW.openUsage}</a>
      </div>}
    </div>
  );
}

/** The lock and sign in screens: the stored block line only while no refusal is shown (core/capacity.ts lockNote). */
export function CapacityLockNote({ err }: { err?: string }) {
  const line = lockNote(useBlockLine(), err);
  return line ? <p className="cap-lock" role="note">{line}</p> : null;
}
