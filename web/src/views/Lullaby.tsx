// Master 1.88 Lullaby on the website, the iOS web app (/todolist-mobile) and the phone's web layer (gos/GosLayer.tsx): the
// chooser and "You slept for X" as centred cards (the Mac draws both in its island, ps-mac). Flow: sleepmode/lullaby.ts.
// Rules and every word: core/lullaby.ts LULL_WORDS.
// - The card grows out of the button that opened it (or the phone's island) and bounces back into it on Escape or Cancel.
//   Only transform and opacity animate, inside the card's own box, so nothing outside it moves (frame captures in
//   ps-handover-notes/v188/lullweb).
// - Left: Sleep (quiet). A vertical divider. Right: Sleep mode + Night light with a live preview of the person's own sleep
//   screen (views/SleepCustomise.tsx SleepPreview, drawn small). Then the wake time, then the meetings inside it (D1 to D3).
// - Website and iOS web app only: the plain lines that this page cannot mute the Mac or turn on Sentry mode.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { sfx } from "../ui/sfx";
import { useVault } from "../ui/kit";
import { settingsData } from "../core/select";
import { sleepModeOf } from "../core/sleepmode";
import { LULL_WORDS as W, adjustedWake, durText, fill, inWindow, untilOf, type LullCard, type LullMeeting, type LullPick, type WakeCard } from "../core/lullaby";
import { WHERE } from "../sleepmode/engine";
import { closeChooser, closeWoke, lullGo, lullNow, sleepPressed, startLullaby, useLullaby, type LullUi } from "../sleepmode/lullaby";
import { useFitness } from "../fitness/store";
import { SleepPreview } from "./SleepCustomise";
import "./lullaby.css";

type Rect = NonNullable<LullUi["origin"]>;
const hm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const reduced = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
/** Dev server only: the frame captures slow every Lullaby animation down (window.__lullSlow, src/dev/lullaby-fake.ts). */
const slow = (): number => (import.meta.env.DEV ? Number((window as unknown as { __lullSlow?: number }).__lullSlow) || 1 : 1);

/** The transform that puts the card over `from` (its centre on the origin's centre, its size the origin's). */
function fromTransform(card: DOMRect, from: Rect | null): string {
  if (!from) return "translateY(14px) scale(.94)";
  const dx = from.x + from.w / 2 - (card.left + card.width / 2), dy = from.y + from.h / 2 - (card.top + card.height / 2);
  const s = Math.max(0.06, Math.min(1, Math.max(from.w / card.width, from.h / card.height)));
  return `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${s.toFixed(3)})`;
}
/** Grow out of the origin on mount; `leave()` bounces back into it (a small swell first), then calls done. Any running
 *  animation is cancelled before measuring, so the card is measured where it really sits (React runs a layout effect twice
 *  on the dev server; a second run measured the half grown card and grew from almost nowhere). */
function useGrow(from: Rect | null) {
  const el = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  useLayoutEffect(() => {
    const c = el.current;
    if (!c || reduced()) return;
    c.getAnimations().forEach((a) => a.cancel());
    const t = fromTransform(c.getBoundingClientRect(), from);
    const k = slow();
    c.animate([{ transform: t, borderRadius: "999px" }, { transform: "none", borderRadius: "28px" }], { duration: 560 * k, easing: "cubic-bezier(.2, 1.14, .32, 1)" });
    c.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 220 * k, easing: "ease-out" });
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const leave = (done: () => void) => {
    const c = el.current;
    if (leaving.current) return;
    leaving.current = true;
    if (!c || reduced()) { done(); return; }
    c.getAnimations().forEach((a) => a.cancel());
    const t = fromTransform(c.getBoundingClientRect(), from);
    const k = slow();
    const a = c.animate([{ transform: "none", opacity: 1 }, { transform: "scale(1.025)", opacity: 1, offset: 0.2 }, { transform: t, opacity: 0, borderRadius: "999px" }],
      { duration: 400 * k, easing: "cubic-bezier(.45, 0, .7, .25)", fill: "forwards" });
    // The dim behind it fades with it, so the page never jumps back to full brightness in one frame.
    c.parentElement?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400 * k, easing: "ease-in", fill: "forwards" });
    a.onfinish = done;
  };
  return { el, leave };
}

// ---------- the chooser ----------
function Chooser({ card, origin }: { card: LullCard; origin: Rect | null }) {
  const st = settingsData(useVault());
  const look = sleepModeOf(st).look;
  const [pick, setPick] = useState<LullPick>(card.pick);
  const [step, setStep] = useState<"mode" | "when" | "meet">("mode");
  const [answers, setAnswers] = useState<Record<string, "yes" | "no">>({});
  const [until, setUntil] = useState<number | null>(null);   // fixed when "Sleep now" is first pressed (meetings are checked against it)
  const { el, leave } = useGrow(origin);
  const cancel = () => { sfx.click(); leave(closeChooser); };
  const planned = untilOf(pick, Date.now(), card.tz);
  const inside: LullMeeting[] = useMemo(() => (until == null ? [] : card.meetings.filter((m) => inWindow(m, Date.now(), until))), [until, card.meetings]);
  const no = inside.filter((m) => answers[m.key] === "no");
  const adj = adjustedWake(no, Date.now());
  const allAnswered = inside.every((m) => answers[m.key]);

  const go = (u: number) => {
    sfx.drop();
    const skip = inside.filter((m) => answers[m.key] === "yes" && m.start < u).map((m) => m.key);
    void lullGo({ mode: pick.mode, until: u, ai: false, skip, how: pick.how, mins: pick.mins }, pick);
  };
  const sleepNow = () => {
    const u = untilOf(pick, Date.now(), card.tz);
    const ins = card.meetings.filter((m) => inWindow(m, Date.now(), u));
    if (!ins.length) { go(u); return; }
    sfx.click(); setUntil(u); setStep("meet");
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (step === "mode") cancel(); else { sfx.click(); setStep(step === "meet" ? "when" : "mode"); } }
      else if (step === "mode" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); sfx.hover(); setPick((p) => ({ ...p, mode: e.key === "ArrowLeft" ? "quiet" : "night" })); }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  });

  return createPortal(
    <div className="lull-layer" style={slow() > 1 ? { animationDuration: `${260 * slow()}ms` } : undefined} onPointerDown={(e) => { if (e.target === e.currentTarget) cancel(); }}>
      <div ref={el} className={`lull-card lull-${step}`} role="dialog" aria-modal="true" aria-label={W.title}>
        <h2 className="lull-h">{W.title}</h2>
        {step === "mode" && (
          <>
            <div className="lull-cols" role="radiogroup" aria-label={W.title}>
              <button type="button" role="radio" aria-checked={pick.mode === "quiet"} className={`lull-col${pick.mode === "quiet" ? " on" : ""}`}
                onClick={() => { sfx.hover(); setPick({ ...pick, mode: "quiet" }); }}>
                <span className="lull-col-t">{W.sleepTitle}</span>
                <ul className="lull-bul">{W.sleepBullets.map((b) => <li key={b}>{b}</li>)}</ul>
              </button>
              <span className="lull-div" aria-hidden="true" />
              <button type="button" role="radio" aria-checked={pick.mode === "night"} className={`lull-col${pick.mode === "night" ? " on" : ""}`}
                onClick={() => { sfx.hover(); setPick({ ...pick, mode: "night" }); }}>
                <span className="lull-col-t">{W.nightTitle}</span>
                <ul className="lull-bul">{W.nightBullets.map((b) => <li key={b}>{b}</li>)}</ul>
                <span className="lull-prev"><SleepPreview look={look} min={0.05} /></span>
              </button>
            </div>
            {WHERE === "web" && <p className="lull-web">{W.webMute} {W.webSentry}</p>}
            <div className="lull-foot">
              <button type="button" className="lull-b" onClick={cancel}>{W.cancel}</button>
              <button type="button" className="lull-b lull-go" onClick={() => { sfx.click(); setStep("when"); }}>{W.next}</button>
            </div>
          </>
        )}
        {step === "when" && (
          <>
            <span className="lull-sub">{pick.mode === "night" ? W.nightTitle : W.sleepTitle}</span>
            <div className="lull-tabs" role="tablist">
              {(["for", "until"] as const).map((h) => (
                <button key={h} type="button" role="tab" aria-selected={pick.how === h} className={`lull-tab${pick.how === h ? " on" : ""}`}
                  onClick={() => { sfx.hover(); setPick({ ...pick, how: h }); }}>{h === "for" ? W.forTab : W.untilTab}</button>
              ))}
            </div>
            {pick.how === "for" ? (
              <div className="lull-durs" role="radiogroup" aria-label={W.howLong}>
                {card.durations.map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={pick.mins === m} className={`lull-dur${pick.mins === m ? " on" : ""}`}
                    onClick={() => { sfx.hover(); setPick({ ...pick, mins: m }); }}>{durText(m)}</button>
                ))}
              </div>
            ) : (
              <label className="lull-at"><span>{W.wakeAt}</span>
                <input type="time" value={pick.at} onChange={(e) => { if (/^\d\d:\d\d$/.test(e.target.value)) setPick({ ...pick, at: e.target.value }); }} />
              </label>
            )}
            <p className="lull-line num">{fill(W.wakeLine, { time: hm(planned) })}</p>
            <div className="lull-foot">
              <button type="button" className="lull-b" onClick={() => { sfx.click(); setStep("mode"); }}>{W.back}</button>
              <button type="button" className="lull-b lull-go" onClick={sleepNow}>{W.go}</button>
            </div>
          </>
        )}
        {step === "meet" && until != null && (
          <>
            <span className="lull-sub">{inside.length === 1 ? W.meetTitleOne : fill(W.meetTitle, { n: inside.length })}</span>
            <p className="lull-line">{W.meetAsk}</p>
            <ul className="lull-meets">
              {inside.map((m) => (
                <li key={m.key} className={answers[m.key] ?? ""}>
                  <span className="lull-mt num">{hm(m.start)}</span><span className="lull-mn">{m.title}</span>
                  <span className="lull-ma">
                    <button type="button" className={`lull-b lull-s${answers[m.key] === "yes" ? " on" : ""}`} onClick={() => { sfx.hover(); setAnswers({ ...answers, [m.key]: "yes" }); }}>{W.meetYes}</button>
                    <button type="button" className={`lull-b lull-s${answers[m.key] === "no" ? " on" : ""}`} onClick={() => { sfx.hover(); setAnswers({ ...answers, [m.key]: "no" }); }}>{W.meetNo}</button>
                  </span>
                </li>
              ))}
            </ul>
            {adj === "soon" && <p className="lull-line lull-warn">{fill(W.meetSoon, { title: no.slice().sort((a, b) => a.start - b.start)[0]?.title ?? "" })}</p>}
            <div className="lull-foot">
              <button type="button" className="lull-b" onClick={cancel}>{W.cancel}</button>
              {typeof adj === "number"
                ? <button type="button" className="lull-b lull-go num" disabled={!allAnswered} onClick={() => go(adj)}>{fill(W.meetMoved, { time: hm(adj) })}</button>
                : adj === "soon"
                  ? <button type="button" className="lull-b lull-go" onClick={() => { const all: Record<string, "yes"> = {}; for (const m of inside) all[m.key] = "yes"; setAnswers(all); }}>{W.meetYes}</button>
                  : <button type="button" className="lull-b lull-go" disabled={!allAnswered} onClick={() => go(until)}>{W.go}</button>}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ---------- You slept for X ----------
function Woke({ card, origin }: { card: WakeCard; origin: Rect | null }) {
  const { el, leave } = useGrow(origin);
  const close = () => { sfx.click(); leave(closeWoke); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  });
  const top = Math.max(60, ...card.nights.map((n) => n.mins));
  return createPortal(
    <div className="lull-layer lull-wl" style={slow() > 1 ? { animationDuration: `${260 * slow()}ms` } : undefined} onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={el} className="lull-card lull-woke" role="dialog" aria-label={card.words.title}>
        <h2 className="lull-h num">{card.words.title}</h2>
        {card.words.lines.map((l) => <p key={l} className="lull-line num">{l}</p>)}
        <div className="lull-nights" aria-hidden="true">
          {card.nights.map((n, i) => (
            <span key={n.day} className={`lull-night${i === card.nights.length - 1 ? " last" : ""}${n.mins ? "" : " none"}`} style={{ "--h": `${Math.round((n.mins / top) * 100)}%` } as CSSProperties}>
              <i /><small>{new Date(`${n.day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "narrow" })}</small>
            </span>
          ))}
        </div>
        <div className="lull-foot"><button type="button" className="lull-b lull-go" onClick={close}>{card.words.close}</button></div>
      </div>
    </div>,
    document.body,
  );
}

/** The Mac top menu's Sleep row presses this (core/topmenu.ts, hidden in the menu's dock): the chooser, or Wake up. */
export function LullMenuButton() {
  useFitness();   // redraws when the open sleep changes
  const asleep = !!lullNow();
  return (
    <button type="button" className={`lull-menu-btn${asleep ? " asleep" : ""}`} aria-label={asleep ? W.wakeButton : W.button}
      onClick={(e) => { sfx.drop(); sleepPressed(e.currentTarget); }}>{asleep ? W.wakeButton : W.button}</button>
  );
}

/** Mounted once where the page draws its own cards (views/SleepMode.tsx SleepHost, gos/GosLayer.tsx). `post`: the phone's
 *  shell (lull:apply), null on the website and iOS. */
export function LullabyHost({ post }: { post?: ((m: object) => void) | null }) {
  const ui = useLullaby();
  useEffect(() => { startLullaby(post ?? null); }, [post]);
  if (WHERE === "mac") return null;   // the island draws both on a Mac
  return (
    <>
      {ui.card && <Chooser key={ui.card.id} card={ui.card} origin={ui.origin} />}
      {ui.woke && !ui.card && <Woke key={ui.woke.id} card={ui.woke} origin={ui.wokeOrigin} />}
    </>
  );
}
