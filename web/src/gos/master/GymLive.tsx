// A workout in progress on the phone (Master 2.00). The top half is for the eyes: the exercise, the plan, the sets. The bottom
// half is for the thumb and never moves: the weight and the reps with their minus and plus, and under them the ONE gold
// button, always in the same place, that says the next step (Log set 2, Next: Dumbbell curl, Finish workout). A rest and "How
// many more could you have done?" come in above it, so nothing under the thumb shifts. While a rest runs the clock is the
// gold thing and the button is an outline; when it is over the button is gold again. Everything a tap does is in
// fitness/live.ts; the set list, the pad and the sheets are here.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fmtClock, fmtKg, liveSets, rirLabel, RIR_VALUES, RIR_WORDS, type FitSet } from "../../core/fitness";
import { exAdd, exMove, exSwap, type FitView } from "../../fitness/store";
import { useLive, type Live } from "../../fitness/live";
import { rest, useKeepAwake, useRestLeft, type RestNow } from "../../fitness/rest";
import { exDone, extrasPreview, targetText, type Summary } from "../../fitness/gym-logic";
import { AddPanel, BestBadge, Drain, Pager, RestBig, RestChip, SetsChip } from "../../fitness/Gym";
import { ScanPanel, scanOn } from "../../fitness/Scan";
import { CommentBox, CommentLine } from "../../fitness/SetComment";
import { SquadChip } from "../../fitness/Squad";
import { ExPic } from "../../fitness/ExPic";
import { Info } from "../../fitness/Info";
import { Overlay } from "../../fitness/Overlay";
import { libById } from "../../fitness/lib";
import type { FitSection } from "../../fitness/nav-logic";
import type { FitTheme } from "../../fitness/theme";
import type { FitChrome } from "../../fitness/FitnessApp";
import { useFitSync } from "../../fitness/sync";
import { gymNote } from "../../fitness/fitisland";
import { gymAsking, gymFront, gymTouched } from "../../fitness/gymquiet";
import { useFitPop } from "../../fitness/pop";
import { useGos, haptic } from "../bridge";
import { BigNumber, D, GymMore, Ico, Pad, SheetHead } from "./GymParts";
import { GX } from "./gymwords";

type Sheet = "more" | "list" | "options" | "add" | "swap" | "scan" | "finish" | "rest" | null;
const plain = (s: string) => s.replace(/ · /g, ", ");
/** "55 kg x 10", or what there is of it. */
const line = (s: Pick<FitSet, "kg" | "reps">, each?: boolean) => [s.kg != null ? `${fmtKg(s.kg)} ${each ? GX.each : GX.kg}` : "", s.reps != null ? (s.kg != null ? `x ${s.reps}` : `${s.reps} ${GX.reps}`) : ""].filter(Boolean).join(" ");

export function GymLive({ v, theme, go, chrome, onFinished }: { v: FitView; theme: FitTheme | null; go: (s: FitSection) => void; chrome: FitChrome; onFinished: (id: string, s: Summary, label: string) => void }) {
  useKeepAwake(true);
  const l = useLive(v, onFinished);
  const { cur, set, r, list } = l;
  const online = useGos().online, warn = useFitSync().tone === "warn";
  const [sheet, setSheet] = useState<Sheet>(null);
  const [pad, setPad] = useState<"kg" | "reps" | null>(null);
  const [note, setNote] = useState<string | null>(null);   // the set whose note is open
  // The island keeps out of the workout (fitness/gymquiet.ts): only while it is in front, not small.
  const front = useFitPop() === "open";
  useEffect(() => { gymFront(front); return () => gymFront(false); }, [front]);
  useEffect(() => { gymAsking(!!pad || note != null || !!(l.asking && l.asking.ex.id === cur?.id)); }, [pad, note, l.asking, cur?.id]);
  const scan = scanOn(v.prefs);
  useEffect(() => { setPad(null); setNote((n) => (n === set?.id ? n : null)); }, [cur?.id, set?.id]);
  useEffect(() => { if (sheet === "rest" && (!r || r.over)) setSheet(null); }, [sheet, r]);
  // The set in hand stays in sight when the bottom half grows (a rest, the question).
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current; if (!el || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const keep = () => { raf = 0;
      const row = el.querySelector<HTMLElement>(".fg-page.cur .gx-set.now") ?? el.querySelector<HTMLElement>(".fg-page.cur .gx-set:last-of-type"); if (!row) return;
      const box = el.getBoundingClientRect(), b = row.getBoundingClientRect(), top = box.top + (el.querySelector<HTMLElement>(".fg-page.cur .gx-ex-h")?.offsetHeight ?? 0);   // under the name, which stays
      if (b.bottom > box.bottom - 6) el.scrollBy({ top: b.bottom - box.bottom + 6, behavior: "smooth" }); else if (b.top < top) el.scrollBy({ top: b.top - top, behavior: "smooth" }); };
    const ask = () => { if (!raf) raf = requestAnimationFrame(keep); };
    const ro = new ResizeObserver(ask); ro.observe(el); ask();
    return () => { ro.disconnect(); cancelAnimationFrame(raf); };
  }, [cur?.id, set?.id]);
  const open = (s: Sheet) => { haptic("press"); setSheet(s); };
  const resting = !!r && !r.over;
  const each = !!cur?.perSide, target = l.asking?.ex.rir != null ? Math.max(0, Math.min(4, Math.round(l.asking.ex.rir))) : null;
  const opened = !!set?.done;   // a set already logged, open to change it
  const firstLeft = cur ? liveSets(cur).findIndex((s) => !s.done) : -1;

  // ---------- the one button ----------
  let go1: { t: string; act: () => void; wait?: boolean; icon?: string };
  if (!list.length) go1 = { t: GX.addEx, act: () => open("add") };
  else if (opened) go1 = { t: firstLeft >= 0 ? GX.toSet(firstLeft + 1) : GX.ok, act: () => { haptic("press"); l.pick(null); }, wait: true };
  else if (set) go1 = { t: GX.log(l.at + 1), act: () => l.log(cur!, set), wait: resting, icon: D.tick };
  else if (l.over) go1 = { t: GX.finishAll, act: () => open("finish"), icon: D.tick };
  else if (l.next) { const n = l.next; go1 = { t: GX.nextIs(n.name), act: () => l.goto(list.indexOf(n)) }; }
  else go1 = { t: GX.finishAll, act: () => open("finish"), icon: D.tick };

  return (
    <div className={`gx gx-live${resting ? " resting" : ""}`}>
      <header className="gx-bar">
        <button type="button" className="gy-text" onClick={chrome.onMin}><Ico d={D.down} />{GX.min}</button>
        <button type="button" className="gy-text gx-bar-more" onClick={() => open("more")}>{GX.more}{warn && <i className="gx-warn" aria-hidden="true" />}</button>
        <button type="button" className="gy-btn" onClick={() => open("finish")}>{GX.finish}</button>
      </header>
      {list.length > 0 && (
        <button type="button" className="gx-where" onClick={() => open("list")} aria-label={`${GX.exOf(l.idx + 1, list.length)}, ${GX.setsOf(l.prog.done, l.prog.total)}. ${GX.exList}`}>
          <span className="gx-where-t"><b>{GX.exOf(l.idx + 1, list.length)}<Ico d={D.down} size={17} w={2.6} /></b><span>{GX.setsOf(l.prog.done, l.prog.total)}</span></span>
          <span className="gx-segs" aria-hidden="true">{list.map((e, i) => { const s = liveSets(e), d = s.filter((x) => x.done).length; return <i key={e.id} className={i === l.idx ? "on" : ""} style={{ flexGrow: Math.max(1, s.length) }}><b style={{ transform: `scaleX(${s.length ? d / s.length : 0})` }} /></i>; })}</span>
        </button>
      )}
      {!online && <p className="gx-offline">{GX.offline}</p>}

      <div className="gx-scroll" ref={scroller}>
        {list.length ? (
          <Pager idx={l.idx} ids={list.map((e) => e.id)} onGo={l.goto}>
            {list.map((e, i) => <ExView key={e.id} l={l} i={i} note={i === l.idx ? note : null} setNote={setNote} options={() => open("options")} />)}
          </Pager>
        ) : <div className="gx-empty"><h1 className="gy-big">{GX.emptyTitle}</h1><p className="gy-p">{scan ? GX.emptyLineScan : GX.emptyLine}</p></div>}
      </div>

      <div className={`gx-hand${!go1.wait ? " ready" : ""}`} hidden={note != null} onPointerDownCapture={() => gymTouched()}>
        {l.undo && <div className="gx-undo" role="status"><span>{l.undo.text}</span><button type="button" onClick={l.undoIt}>{GX.undo}</button></div>}
        {r && !pad && <RestRow r={r} onBig={() => open("rest")} />}
        {l.asking && l.asking.ex.id === cur?.id && !pad && !opened && (   /* on its own exercise only; its row says How hard? until then */
          <Reps key={l.asking.set.id} picked={l.asking.set.rir} target={target} onPick={(n) => l.rir(l.asking!.ex.id, l.asking!.set.id, n)} onLater={l.closeAsk} />
        )}
        {cur && set && (pad ? (
          <Pad kind={pad} value={pad === "kg" ? set.kg : set.reps} unit={pad === "reps" ? GX.reps : each ? GX.each : GX.kg} onClose={() => setPad(null)} onSet={(n) => l.change(cur, set, pad === "kg" ? { kg: n } : { reps: n })} />
        ) : (
          <>
            <div className="gx-hand-h">
              <b>{opened ? GX.setDone(l.at + 1) : GX.set(l.at + 1, l.sets.length)}{set.drop ? <em>{GX.dropTag}</em> : set.extra ? <em>{GX.extraTag}</em> : null}</b>
              <LastTime l={l} />
            </div>
            {opened && <Reps picked={set.rir} target={cur.rir != null ? Math.max(0, Math.min(4, Math.round(cur.rir))) : null} onPick={(n) => l.rir(cur.id, set.id, n)} />}
            {l.hint && !opened && (
              <div className="gx-hint" role="note"><span>{l.hint.text}</span><button type="button" className="gy-btn" onClick={l.hint.use}>{GX.use(fmtKg(l.hint.kg))}</button><button type="button" className="gx-ic" onClick={() => l.hide(l.hint!.key)} aria-label={GX.hideTip}><Ico d={D.x} size={20} /></button></div>
            )}
            <div className="gx-nums">
              <BigNumber key={`k${set.id}`} name={each ? GX.each : GX.kg} unit={each ? GX.each : GX.kg} value={set.kg} step={l.step} onChange={(kg) => l.change(cur, set, { kg })} onPad={() => setPad("kg")} />
              <BigNumber key={`r${set.id}`} name={GX.reps} unit={GX.reps} value={set.reps} step={1} whole onChange={(reps) => l.change(cur, set, { reps })} onPad={() => setPad("reps")} />
            </div>
            {opened && (
              <div className="gy-two">
                <button type="button" className="gy-btn" onClick={() => l.unlog(cur, set)}>{GX.undoSet}</button>
                <button type="button" className="gy-btn" onClick={() => { haptic("press"); setNote(set.id); }}>{set.comment ? GX.noteEdit : GX.note}</button>
              </div>
            )}
          </>
        ))}
        {cur && !set && l.sets.length > 0 && <More l={l} />}
        {!pad && <button type="button" className={`gy-go${go1.wait ? " wait" : ""}`} onClick={go1.act}>{go1.icon && <Ico d={go1.icon} size={26} w={3} />}<span>{go1.t}</span></button>}
        {!list.length && scan && <button type="button" className="gy-btn" onClick={() => open("scan")}><Ico d={D.camera} />{GX.scan}</button>}
      </div>

      {/* The Gym's own sheets (.fg: their old names, so every look and Back still know them) */}
      <div className="fg gx-over">
        {sheet === "more" && <GymMore theme={theme} onPick={(k) => go(k)} onLeave={chrome.onClose} onClose={() => setSheet(null)} />}
        {sheet === "rest" && r && <Overlay label={GX.restFor} kind="rest" onClose={() => setSheet(null)}>{(close) => <RestBig r={r} prefs={v.prefs} onClose={close} />}</Overlay>}
        {(sheet === "add" || (sheet === "swap" && cur)) && (
          <Overlay label={sheet === "swap" ? GX.swap : GX.addEx} kind="tall" onClose={() => setSheet(null)}>
            {(close) => <AddPanel workouts={v.workouts} programs={v.programs} prefs={v.prefs} swapFor={sheet === "swap" ? cur!.name : null} close={close} onScan={sheet === "add" && scan ? () => setSheet("scan") : undefined}
              onAdd={(ex) => { if (sheet === "swap" && cur) { if (r?.exId === cur.id) rest.cancel(); l.pin(null); void exSwap(l.id, cur.id, ex); return; } l.added(); void exAdd(l.id, ex); }} />}
          </Overlay>
        )}
        {sheet === "scan" && <Overlay label={GX.scan} kind="tall" onClose={() => setSheet(null)}>{(close) => <ScanPanel workouts={v.workouts} programs={v.programs} prefs={v.prefs} close={close} onAdd={(ex) => { l.added(); void exAdd(l.id, ex); }} />}</Overlay>}
        {sheet === "list" && (
          <Overlay label={GX.exList} onClose={() => setSheet(null)}>
            {(close) => (
              <div className="gx-sheet">
                <SheetHead title={GX.exList} close={close} />
                <div className="gx-full">
                  {list.map((e, i) => { const s = liveSets(e), n = s.filter((x) => x.done).length; return (
                    <button type="button" key={e.id} className="gy-row" aria-current={i === l.idx ? "true" : undefined} onClick={() => { l.goto(i); close(); }}>
                      <span className={`gx-n${i === l.idx ? " now" : ""}`}>{exDone(e) ? <Ico d={D.tick} size={18} w={3.2} /> : i + 1}</span><span className="gy-row-t"><b>{e.name}</b></span><span className="gy-row-v">{GX.setsOf(n, s.length)}</span>
                    </button>); })}
                </div>
                <div className={scan ? "gy-two" : ""}><button type="button" className="gy-btn" onClick={() => open("add")}><Ico d={D.plus} />{GX.addEx}</button>{scan && <button type="button" className="gy-btn" onClick={() => open("scan")}><Ico d={D.camera} />{GX.scan}</button>}</div>
              </div>
            )}
          </Overlay>
        )}
        {sheet === "options" && cur && <Options v={v} l={l} onSwap={() => setSheet("swap")} onClose={() => setSheet(null)} />}
        {sheet === "finish" && <Finish l={l} onClose={() => setSheet(null)} />}
      </div>
    </div>
  );
}

// ---------- the top half: one exercise and its sets ----------
function ExView({ l, i, note, setNote, options }: { l: Live; i: number; note: string | null; setNote: (id: string | null) => void; options: () => void }) {
  const e = l.list[i], here = i === l.idx, sets = liveSets(e), plan = targetText(e), cue = libById(e.exId)?.cue, any = sets.some((s) => s.done);
  const after = here ? l.next : null;
  const said = useSyncExternalStore(gymNote.subscribe, gymNote.get), say = here ? said : null;   // in the plan's place for a few seconds, so nothing moves
  return (
    <article className="gx-ex">
      <div className="gx-ex-h">
        <div><h1 className="gy-h">{e.name}</h1><div className={`gx-plan${say ? " says" : ""}`}>{plan && <p className="gy-p">{GX.plan} {plain(plan)}{e.rir != null && <Info k="rir" />}</p>}{say && <p className="gx-say" role="status" key={say.id}><b>{say.title}</b><span>{say.sub}</span></p>}</div>{e.note && <p className="gx-mine">{e.note}</p>}</div>
        <ExPic exId={e.exId} name={e.name} size={66} className="gx-pic" />
      </div>
      <ol className="gx-sets">
        {sets.map((s, j) => {
          const now = here && l.set?.id === s.id, best = l.bests.get(s.id);
          return (
            <li key={s.id} data-fit-owns-back={note === s.id ? "" : undefined} className={`gx-set${s.done ? " done" : ""}${now ? " now" : ""}`}>
              <button type="button" onClick={() => l.pick(s)} aria-current={now ? "true" : undefined} aria-label={`${GX.set(j + 1, sets.length)}, ${line(s, e.perSide)}${s.done ? ", done" : ""}`}>
                <span className={`gx-n${now ? " now" : ""}`}>{s.done && !now ? <Ico d={D.tick} size={18} w={3.2} /> : j + 1}</span>
                <span className="gx-set-v">{line(s, e.perSide) || "?"}{s.drop && <em>{GX.dropTag}</em>}</span>
                {best && <BestBadge kind={best} party={l.party.has(s.id)} />}
                {s.done && <span className={`gx-set-r${s.rir == null ? " none" : ""}`}>{s.rir != null ? GX.rir(rirLabel(s.rir)) : GX.howShort}</span>}
              </button>
              {note === s.id ? <CommentBox wid={l.id} exId={e.id} setId={s.id} n={j + 1} value={s.comment ?? ""} onClose={() => setNote(null)} /> : s.comment ? <CommentLine text={s.comment} onClick={() => { l.pick(s); setNote(s.id); }} /> : null}
            </li>
          );
        })}
      </ol>
      <div className="gx-ex-b"><button type="button" className="gy-text" onClick={() => l.addSet(e)}><Ico d={D.plus} size={20} />{GX.addSet}</button><button type="button" className="gy-text" onClick={options}>{GX.options}</button></div>
      {cue && !any && <p className="gx-cue"><b>{GX.tip}</b>{cue}</p>}
      {after && <button type="button" className="gx-after" onClick={() => l.goto(l.list.indexOf(after))}><small>{GX.next}</small><b>{after.name}</b><Ico d={D.right} size={18} /></button>}
    </article>
  );
}
function LastTime({ l }: { l: Live }) {
  const s = l.last?.sets.length ? l.last.sets[Math.min(l.at, l.last.sets.length - 1)] : null;
  const t = s ? line(s, l.cur?.perSide) : "";
  return t ? <span>{GX.lastTime(t)}{s!.rir != null ? `, ${GX.rir(rirLabel(s!.rir))}` : ""}</span> : null;
}

// ---------- the bottom half ----------
function RestRow({ r, onBig }: { r: RestNow; onBig: () => void }) {
  const left = useRestLeft(r);
  if (r.over) return <button type="button" className="gx-rest over" onClick={() => { haptic("press"); rest.clear(); }}><b>{GX.restOver}</b></button>;
  const b = (sec: number) => <button type="button" onClick={() => { haptic("press"); rest.add(sec); }} aria-label={`15 seconds ${sec < 0 ? "less" : "more"}`}>{sec < 0 ? "-15" : "+15"}</button>;
  return (
    <div className="gx-rest" role="timer" aria-label={`Rest, ${fmtClock(left)} left`}>
      <button type="button" className="gx-rest-c" onClick={onBig} aria-label={`${fmtClock(left)}. ${GX.bigger}`}><b className="gy-num">{fmtClock(left)}</b><small>{GX.rest(r.set)}</small></button>
      {b(-15)}{b(15)}<button type="button" onClick={() => { haptic("press"); rest.skip(); }}>{GX.skip}</button>
      <Drain r={r} />
    </div>
  );
}
/** "How many more could you have done?": five answers, one tap, never in the way of the next set. */
function Reps({ picked, target, onPick, onLater }: { picked: number | null; target: number | null; onPick: (n: number) => void; onLater?: () => void }) {
  return (
    <section className="gx-rir" aria-label={GX.how}>
      <div className="gx-rir-h"><h2>{GX.how}<Info k="rir" /></h2>{onLater && <button type="button" className="gx-ic" onClick={() => { haptic("press"); onLater(); }} aria-label={GX.later}><Ico d={D.x} size={20} /></button>}</div>
      <div className="gx-rir-b">{RIR_VALUES.map((n) => (
        <button type="button" key={n} className={`${picked === n ? "on" : ""}${target === n ? " goal" : ""}`} aria-pressed={picked === n} aria-label={`${rirLabel(n)}: ${RIR_WORDS[n]}${target === n ? `, ${GX.goal}` : ""}`} onClick={() => onPick(n)}><b className="gy-num">{rirLabel(n)}</b>{target === n && <small>{GX.goal}</small>}</button>))}</div>
    </section>
  );
}
/** Every set of this exercise is done: one more, or a lighter one straight away. */
function More({ l }: { l: Live }) {
  const e = l.cur!, p = extrasPreview(e, l.step);
  return (
    <div className="gx-moreset">
      <div className="gx-hand-h"><b>{GX.allSets(l.sets.length)}<Info k="extra-set" /></b></div>
      <div className="gy-two">
        <button type="button" className="gy-btn" onClick={() => l.extra(e, false)}><b>{GX.addSet}</b><small>{line(p, e.perSide)}</small></button>
        <button type="button" className="gy-btn" onClick={() => l.extra(e, true)}><b>{GX.drop}</b><small>{[p.dropKg != null ? line({ kg: p.dropKg, reps: null }, e.perSide) : "", GX.noRest].filter(Boolean).join(", ")}</small></button>
      </div>
    </div>
  );
}

// ---------- Options: what you change now and then about one exercise ----------
function Options({ v, l, onSwap, onClose }: { v: FitView; l: Live; onSwap: () => void; onClose: () => void }) {
  const e = l.cur!, sets = liveSets(e), done = sets.filter((s) => s.done).length, spare = [...sets].reverse().find((s) => !s.done);
  const row = (t: string, small: string | null, act: () => void, icon?: string, cls = "") => <button type="button" className={`gy-row ${cls}`} onClick={act}>{icon && <Ico d={icon} />}<span className="gy-row-t"><b>{t}</b>{small && <small>{small}</small>}</span></button>;
  return (
    <Overlay label={GX.options} onClose={onClose}>
      {(close) => (
        <div className="gx-sheet">
          <SheetHead title={e.name} close={close} />
          <div className="gx-opt"><h4>{GX.sets3(sets.length)}</h4><SetsChip ex={e} prefs={v.prefs} wid={l.id} inline /></div>
          <div className="gx-opt"><h4>{GX.restFor}</h4><RestChip ex={e} prefs={v.prefs} inline /></div>
          <div className="gx-full">
            {done > 0 && done < sets.length && row(GX.endEx, GX.endExLine(done, sets.length), () => { l.endEx(e); close(); }, D.tick)}
            {done < sets.length && sets.length > 1 && spare && row(GX.take, line(spare, e.perSide) || null, () => { l.removeSet(e, spare); close(); }, D.minus)}
            {!done && row(GX.swap, null, () => onSwap(), D.swap)}
            {l.idx > 0 && row(GX.earlier, null, () => { haptic("press"); l.pin(e.id); void exMove(l.id, e.id, -1); close(); }, D.up)}
            {l.idx < l.list.length - 1 && row(GX.later2, null, () => { haptic("press"); l.pin(e.id); void exMove(l.id, e.id, 1); close(); }, D.low)}
            <SquadChip workouts={v.workouts} ex={e} className="gy-row" />
            {row(GX.remove, GX.removeLine, () => { l.removeEx(e); close(); }, D.x, "danger")}
          </div>
        </div>
      )}
    </Overlay>
  );
}
function Finish({ l, onClose }: { l: Live; onClose: () => void }) {
  const p = l.prog, left = p.total - p.done;
  const [name, setName] = useState(() => `My workout ${new Date(l.w.startedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`);
  return (
    <Overlay label={GX.finishAll} onClose={onClose}>
      {(close) => p.done > 0 ? (
        <div className="gx-sheet">
          <SheetHead title={GX.finishAsk} close={close} />
          <p className="gy-p gx-sheet-p">{GX.finishLine(p.done, left)}</p>
          <button type="button" className="gy-go" onClick={() => { l.finish(); close(); }}><Ico d={D.tick} size={26} w={3} />{GX.finish}</button>
          {!l.w.programId && <div className="gx-save"><input className="fg-search" value={name} maxLength={80} onChange={(e) => setName(e.currentTarget.value)} aria-label={GX.planName} /><button type="button" className="gy-btn" onClick={() => { l.finish(name); close(); }}>{GX.savePlan}</button></div>}
          <button type="button" className="gy-btn" onClick={close}>{GX.keepGoing}</button>
        </div>
      ) : (
        <div className="gx-sheet">
          <SheetHead title={GX.nothingYet} close={close} />
          <p className="gy-p gx-sheet-p">{GX.throwAway}</p>
          <button type="button" className="gy-go danger" onClick={() => { l.discard(); close(); }}>{GX.discard}</button>
          <button type="button" className="gy-btn" onClick={close}>{GX.keepGoing}</button>
        </div>
      )}
    </Overlay>
  );
}
