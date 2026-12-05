import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { autoMeetingLink, foregroundMeetingReminder, meetingDismissExpires, type ForegroundMeetingOccurrence } from "../core/meetingreminder";
import { lowPower } from "../core/lowpower";
import { MWEB } from "../gos/bridge";
import { currentMeetingPlan, meetingSignals, writeMeetingDismiss } from "../meetingreminders";
import { onWebMeetingChoice, setWebMeetingAutoOpen, webMeetingAutoOpen } from "../meetingweb";
import { copyText, Icon, useVault } from "../ui/kit";
import { primeSfx, sfxAudio } from "../ui/sfx";
import "./meetingreminder.css";

/** Original chime made with short WebAudio tones. Stopping it also cancels a phrase already queued. */
function play(volume: number, linked: boolean) {
  const playing = new Set<OscillatorNode>();
  function phrase() {
    const { a } = sfxAudio();
    if (!a || a.state !== "running") return;
    const notes = linked ? [523.25, 783.99, 659.25, 1046.5] : [659.25, 880, 1174.66];
    notes.forEach((frequency, i) => {
      const tone = a.createOscillator(), gain = a.createGain();
      const at = a.currentTime + i * 0.115;
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume * 0.15), at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.28);
      tone.connect(gain).connect(a.destination);
      playing.add(tone);
      tone.onended = () => { playing.delete(tone); tone.disconnect(); gain.disconnect(); };
      tone.start(at); tone.stop(at + 0.3);
    });
  }
  phrase();
  const repeat = linked ? window.setInterval(phrase, 2100) : 0;
  return () => {
    window.clearInterval(repeat);
    for (const tone of playing) tone.stop();
  };
}

export function WebMeetingReminder() {
  const s = useVault();
  const [visible, setVisible] = useState(document.visibilityState === "visible");
  const [tick, setTick] = useState(0);
  const [handled, setHandled] = useState<ReadonlySet<string>>(new Set());
  const [existing, setExisting] = useState<ForegroundMeetingOccurrence | null>(null);
  const choice = useSyncExternalStore(onWebMeetingChoice, () => webMeetingAutoOpen(s.userId));
  const announced = useRef(new Set<string>());
  const sounded = useRef(new Set<string>());
  const device = MWEB ? "phone" : "web";
  const now = Date.now();
  const plan = currentMeetingPlan(s, now, device);
  const { fires, dismissals } = meetingSignals(s, now);
  const card = foregroundMeetingReminder(plan, fires, dismissals, handled, now, visible, MWEB, existing);
  const safeAuto = autoMeetingLink(card?.event.link);
  const cardId = card?.event.id;
  const cardStart = card?.event.start;
  const cardLinked = card?.linked;
  const beforeStart = cardStart !== undefined && now < cardStart;

  useLayoutEffect(() => {
    if (!cardId || cardStart === undefined || !plan.account || cardLinked) {
      setExisting(null);
    } else if (beforeStart) {
      // A render may have started just before the boundary and finished after it.
      if (Date.now() < cardStart) setExisting({ account: plan.account, id: cardId, start: cardStart });
      else setTick((n) => n + 1);
    }
  }, [cardId, cardStart, cardLinked, plan.account, beforeStart]);

  useEffect(() => {
    const changed = () => setVisible(document.visibilityState === "visible");
    const off = lowPower.subscribe(() => setTick((n) => n + 1));
    document.addEventListener("visibilitychange", changed);
    window.addEventListener("pageshow", changed);
    document.addEventListener("pointerdown", primeSfx, { capture: true, passive: true, once: true });
    return () => {
      off();
      document.removeEventListener("visibilitychange", changed);
      window.removeEventListener("pageshow", changed);
      document.removeEventListener("pointerdown", primeSfx, true);
    };
  }, []);

  useEffect(() => {
    if (!visible || !plan.enabled) return;
    const now = Date.now();
    const boundaries = [cardStart, card?.until, plan.dndUntil, ...plan.events.map((e) => e.start - plan.activeLeadMinutes * 60_000)]
      .filter((at): at is number => typeof at === "number" && at > now);
    if (!boundaries.length) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(20, Math.min(...boundaries) - now + 20));
    return () => window.clearTimeout(timer);
  }, [s, tick, visible, plan.enabled, plan.dndUntil, plan.activeLeadMinutes, cardStart, card?.until]);

  useEffect(() => {
    if (!cardId || cardStart === undefined || Date.now() >= cardStart || !plan.account || announced.current.has(cardId)) return;
    announced.current.add(cardId);
    if (!card?.linked && choice === "allow" && safeAuto && !plan.privateMode) window.open(safeAuto, "_blank", "noopener,noreferrer");
  }, [cardId, cardStart, card?.linked, choice, plan.account, plan.privateMode, safeAuto]);

  useEffect(() => {
    if (!cardId || cardStart === undefined || Date.now() >= cardStart || plan.privateMode || plan.soundMuted || !plan.sound || plan.volume <= 0) return;
    if (!card?.linked) {
      if (sounded.current.has(cardId)) return;
      sounded.current.add(cardId);
    }
    return play(plan.volume, !!card?.linked);
  }, [cardId, cardStart, card?.linked, plan.privateMode, plan.soundMuted, plan.sound, plan.volume]);

  if (!card || !plan.account) return null;
  const { event } = card;
  const account = plan.account;
  const privateMode = plan.privateMode;
  const dismiss = () => {
    const dismissedAt = Date.now();
    setHandled((old) => new Set([...old, event.id]));
    if (dismissedAt < meetingDismissExpires(event.start)) void writeMeetingDismiss(account, { id: event.id, start: event.start, dismissedAt }, device).catch(() => {});
  };
  return createPortal(
    <aside className={`meeting-web-reminder${card.linked ? " linked" : ""}`} aria-label="Meeting reminder">
      <div className="meeting-web-header">
        {event.link
          ? <button type="button" className="btn quiet icon sm" aria-label="Copy meeting link" onClick={() => void copyText(event.link!)}><Icon name="meetings" size={18} /></button>
          : <Icon name="meetings" size={18} />}
        <div role="status"><b>{event.title}</b><span>{card.linked ? "Meeting alarm from your Mac" : beforeStart ? "Meeting starts soon" : "Meeting started"}</span></div>
        <button type="button" className="btn quiet icon sm" aria-label="Dismiss meeting reminder" onClick={dismiss}><Icon name="x" size={16} /></button>
      </div>
      {event.link && <div className="meeting-web-actions">
        <a href={event.link} target="_blank" rel="noopener noreferrer" className="btn primary sm">Join</a>
        <button type="button" className="btn ghost sm" onClick={() => void copyText(event.link!)}>Copy link</button>
      </div>}
      {beforeStart && !privateMode && safeAuto && choice === "ask" && <div className="meeting-web-choice">
        <small>Open future meeting links automatically in this browser?</small>
        <div className="meeting-web-actions">
          <button type="button" className="btn quiet sm" onClick={() => setWebMeetingAutoOpen(account, "allow")}>Allow</button>
          <button type="button" className="btn quiet sm" onClick={() => setWebMeetingAutoOpen(account, "never")}>Keep manual</button>
        </div>
      </div>}
    </aside>, document.body);
}
