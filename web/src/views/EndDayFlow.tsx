// Ending the day, one flow (Master, the developer 23 Dec 2026: "make this process much smoother"): the question, "Ending your day…" while it
// saves, then the new day or a plain failure with Try again. It answers every press at once and never says the day ended
// before the save has (src/endday.ts EndRun). Drawn by the sunset button's pop-up and by the card a right click on the
// countdown opens (views/TaskMap.tsx); the rule page (views/RuleBook.tsx) shares the line.
import { useEffect, useRef, useState } from "react";
import { EOD_WORDS, type EndRun } from "../endday";
import { sfx } from "../ui/sfx";
import { MASTER } from "../gos/master/on";   // the Master phone design has Undo on the left

/** "Ending your day…" with a small turning ring. Reduced motion: the ring stands still. */
export function EndingLine() {
  return <span className="eod-ending" role="status"><i className="eod-ring" aria-hidden="true" />{EOD_WORDS.ending}</span>;
}

/** The question and what follows it. `start` runs the day close; `close` puts the box away. */
export function EndDayBox({ day, start, close }: { day: string; start: () => EndRun | void; close: () => void }) {
  const [at, setAt] = useState<"ask" | "ending" | "failed">("ask");
  const [msg, setMsg] = useState("");
  const run = useRef<EndRun | null>(null);
  const shut = useRef(close);
  shut.current = close;
  const go = () => {
    if (run.current) return;
    sfx.click();
    const r = start();
    if (!r) { shut.current(); return; }   // the rule page took over
    r.hold();
    run.current = r;
    setAt("ending");
    void r.done.then((x) => {
      if (run.current !== r) return;
      run.current = null;
      if (x.ok) shut.current(); else { setMsg(x.msg ?? EOD_WORDS.failed); setAt("failed"); }
    });
  };
  // Put away while it saves (a click outside, the list closed): the list's own card says the rest.
  useEffect(() => () => { const r = run.current; run.current = null; r?.letGo(); }, []);
  if (at === "ending") return <div className="eod-box" aria-live="polite"><EndingLine /></div>;
  if (at === "failed") return (
    <div className="eod-box">
      <b className="tm-endday-h" role="alert">{msg}</b>
      <div className="tm-pop-row">
        <button type="button" className="tm-ed-save" onClick={go} autoFocus>{EOD_WORDS.retry}</button>
        <button type="button" className="tm-ed-chip" onClick={() => shut.current()}>Close</button>
      </div>
    </div>
  );
  return (
    <div className="eod-box">
      <b className="tm-endday-h">Are you sure you want to end your day?</b>
      <span className="tm-pop-note">Everything you ticked is saved to {day}. Every day tasks untick, finished one-offs clear. Undo, bottom {MASTER ? "left" : "right"}, puts it all back.</span>
      <div className="tm-pop-row">
        <button type="button" className="tm-ed-save" onClick={go} autoFocus>Yes, end my day</button>
        <button type="button" className="tm-ed-chip" onClick={() => shut.current()}>Cancel</button>
      </div>
    </div>
  );
}
