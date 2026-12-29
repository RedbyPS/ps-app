// Master 1.90 Nebula: "Show me" for the recording orb intro (core/recorbintro.ts). The intro card grows into this guide, still hanging from
// the island: a small demo of the orb drawn from a fixture clock, the steps, and where the switch lives. Esc, Back or Close ends it.
//
// The demo is pictures only. This file never talks to the Mac (no message to it, no screen recording call): it cannot start a recording, ask
// for access, open a permission or change a setting. Private mode closes it at once. Reduced motion: no count in, no tap rings, no
// spring; the demo steps through the same frames plainly.
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { attachedLayout, type IslandAnchor } from "../core/whatsnew";
import { GUIDE_W } from "../core/featureintro";
import { DEMO_LOOP_MS, REC_ORB_INTRO as W, demoFrame, recOrbMayShow, type DemoFrame } from "../core/recorbintro";
import { vaultStore } from "../core/vault";
import { settingsData } from "../core/select";
import "./recorbguide.css";

const reduced = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
const privateNow = () => settingsData(vaultStore.get()).privateMode === true;

export function RecOrbGuide({ onClose, anchor, mark }: { onClose: () => void; anchor: IslandAnchor | null; mark: ReactNode }) {
  const [calm] = useState(reduced);
  const [f, setF] = useState<DemoFrame>(() => demoFrame(0, calm));
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } };
    const back = (e: Event) => { e.preventDefault(); onClose(); };
    window.addEventListener("keydown", key, true); window.addEventListener("gos-back", back);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("gos-back", back); };
  }, [onClose]);
  // private mode: nothing about recording shows, so the guide goes at once
  useEffect(() => {
    if (!recOrbMayShow({ privateMode: privateNow() })) { onClose(); return; }
    const off = vaultStore.subscribe(() => { if (!recOrbMayShow({ privateMode: privateNow() })) onClose(); });
    return () => { off(); };
  }, [onClose]);
  // the fixture clock: a frame every quarter second, paused while the page is hidden
  useEffect(() => {
    const t0 = performance.now();
    const id = window.setInterval(() => { if (document.visibilityState !== "hidden") setF(demoFrame((performance.now() - t0) % DEMO_LOOP_MS, calm)); }, 250);
    return () => window.clearInterval(id);
  }, [calm]);
  const at = anchor ? attachedLayout(anchor, window.innerWidth, GUIDE_W) : null;
  const hung = at ? ({ "--fi-left": `${at.left}px`, "--fi-top": `${at.top}px`, "--fi-ox": `${at.originX}px`, "--fi-from": at.from } as CSSProperties) : undefined;
  return (
    <div className={`fi-layer${at ? " isl" : " plain"}`} style={hung} onMouseDown={(e) => e.stopPropagation()}>
      <section className="fi-card" role="dialog" aria-modal="true" aria-label={W.headline} style={{ "--fi-w": `${Math.min(GUIDE_W, window.innerWidth - 16)}px` } as CSSProperties}>
        <div className="fi-row"><span className="fi-mark" aria-hidden="true">{mark}</span><b className="fi-head">{W.headline}</b></div>
        <Demo f={f} calm={calm} />
        <ol className="fi-steps">{W.steps.map((t, i) => <li key={i}>{t}</li>)}</ol>
        <p className="fi-ask">You can open this again any time: {W.settings}.</p>
        <div className="fi-btns"><button type="button" className="fi-btn" onClick={onClose}>{W.close}</button></div>
      </section>
    </div>
  );
}

/** The island in small: the meeting row with its buttons, then the orb counting in, recording, its panel, paused. Pictures only. */
function Demo({ f, calm }: { f: DemoFrame; calm: boolean }) {
  const paused = f.scene === "paused";
  return (
    <div className={`rog-demo${calm ? " calm" : ""}`} role="img" aria-label={W.demoAria}>
      {f.scene === "meeting" ? (
        <div className="rog-meet" aria-hidden="true">
          <div className="rog-line"><span className="rog-cam" /><span className="rog-title"><b>{W.meeting}</b><i>{W.meetingWhen}</i></span><span className="rog-chip plain">{W.copyLink}</span><span className="rog-chip join">{W.join}</span></div>
          <div className="rog-recs"><span className={`rog-chip rec${f.tap === "record" ? " hit" : ""}`}>{W.recordAudio}</span><span className="rog-chip rec">{W.recordVideo}</span></div>
        </div>
      ) : (
        <div className="rog-island" aria-hidden="true">
          <span className="rog-task">{W.meeting}</span>
          <span className={`rog-text${f.scene === "count" ? " soft" : paused ? " dim" : ""}`}>{f.scene === "count" ? W.countIn : f.time}</span>
          <span className={`rog-orb ${f.scene}${f.tap === "orb" ? " hit" : ""}`}>
            {f.scene === "count" && <b key={f.digit}>{f.digit}</b>}
            {paused && <><i /><i /></>}
          </span>
        </div>
      )}
      {f.panelOpen && (
        <div className="rog-panel" aria-hidden="true">
          <div className="rog-head"><span className={`rog-dot${paused ? " hollow" : ""}`} />{paused ? W.paused : W.recording}<em>{W.meeting}</em></div>
          <div className={`rog-time${paused ? " dim" : ""}`}>{f.time}</div>
          <div className="rog-btns"><span className={f.tap === "panel" ? "hit" : ""}>{paused ? W.resume : W.pause}</span><span className="stop">{W.stop}</span></div>
        </div>
      )}
      <span className="rog-label" aria-hidden="true">{W.demoLabel}</span>
    </div>
  );
}
