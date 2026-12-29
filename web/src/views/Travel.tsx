// Travel mode (Master 1.80 "Altitude", the developer 1 Dec 2026; rules in core/travel.ts, the Mac side in ps-mac Travel.swift,
// TravelCore.swift and TravelScene.swift). What this file draws, Master on a Mac only:
// - TravelButton: black, a white plane and "Travel mode", the plane also large and faint behind it. A click turns Travel
//   mode on (the Mac plays the plane and island scenes and their sounds) or, while on, off (the Mac asks for the
//   password or Touch ID first). Right click: a small menu, Settings and Remove.
// - TravelCard: the 1.80 card for a person whose Tab layout was moved before 1.80, with the developer's approved words. They drag
//   the button out of the card to any spot and let go: it lives there (the Tab layout record, like any moved panel).
// - TravelFirstLook: writes down once, per account, whether the button sits in its row or waits for the card.
// - The settings (Settings, Travel mode; views/SettingsGroups.tsx): status, the restart time, the radios, Show the button.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent as RPointerEvent } from "react";
import { createPortal } from "react-dom";
import { MASTER_MAC, masterPost } from "../master";
import { useVault } from "../ui/kit";
import { sfxAudio } from "../ui/sfx";
import { tabLayoutDoc } from "../core/select";
import { cleanLayout, emptyLayout, toPos, type TabLayout } from "../core/tablayout";
import {
  BUTTON_WORDS, CARD_WORDS, MINUTE_CHOICES, NOTES, TRAVEL_OFF, WORDS, cardDue, firstLook, helperMissing, longerNeedsAuth, minutesLabel,
  placeButton, removeButton, showButton, travelOf, travelPlace, type TravelSound, type TravelState,
} from "../core/travel";
import { changeLayoutNow, useEditing, useTabLayout } from "./EditMode";
import { openSettings } from "./SettingsScreen";
import { openSecurity } from "./Security";
import { Choice } from "./TaskMap";
import "./travel.css";

// ---------- the Mac's state (window.__psTravel) ----------
let state: TravelState = TRAVEL_OFF;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
if (typeof window !== "undefined") {
  (window as unknown as { __psTravel?: (m: unknown) => void }).__psTravel = (m: unknown) => { state = travelOf(m); emit(); };
}
let asked = false;
function useTravel(): TravelState {
  useEffect(() => { if (MASTER_MAC && !asked) { asked = true; masterPost({ type: "travel:get" }); } }, []);
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state);
}
const clearNote = () => { if (state.note) { state = { ...state, note: null }; emit(); } };
/** One of Travel mode's sounds, played by the Mac at the Tab list's volume (silent at 0, and in Do Not Disturb there). */
export function travelSfx(name: TravelSound) {
  const v = sfxAudio().v;
  if (MASTER_MAC && v > 0) masterPost({ type: "travel:sfx", name, vol: v });
}
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const now = () => new Date().toISOString();

// ---------- the icons ----------
function Plane({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21.5 15.6v-1.9l-8.3-5.2V3.4c0-.8-.6-1.4-1.2-1.4s-1.2.6-1.2 1.4v5.1l-8.3 5.2v1.9l8.3-2.6v5l-2.2 1.6V21l3.4-1 3.4 1v-1.4l-2.2-1.6v-5z" />
    </svg>
  );
}

// ---------- the button ----------
/** The Travel mode button. place: where core/travel.ts says it lives ("card": it waits in the 1.80 card, so not here). */
export function TravelButton({ docked, layout }: { docked?: boolean; layout: TabLayout }) {
  const t = useTravel();
  const btn = useRef<HTMLButtonElement>(null);
  const [anim, setAnim] = useState<"" | "launch" | "land">("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const wasOn = useRef(t.on);
  // The look follows the Mac: a landing when it went off.
  useEffect(() => {
    if (wasOn.current && !t.on) setAnim("land");
    wasOn.current = t.on;
  }, [t.on]);
  useEffect(() => { if (!anim) return; const id = window.setTimeout(() => setAnim(""), reduced() ? 50 : 900); return () => window.clearTimeout(id); }, [anim]);
  if (!MASTER_MAC || docked || travelPlace(layout) === "card") return null;
  const click = () => {
    clearNote();
    if (t.on) { travelSfx("travel-tick"); masterPost({ type: "travel:off", vol: sfxAudio().v }); return; }
    travelSfx("travel-press");
    setAnim("launch");
    masterPost({ type: "travel:on", vol: sfxAudio().v });
  };
  return (
    <div className="tv-dock">
      <TravelFace refBtn={btn} on={t.on} anim={anim} onClick={click}
        onMenu={(e) => { e.preventDefault(); e.stopPropagation(); travelSfx("travel-tick"); setMenu({ x: e.clientX, y: e.clientY }); }} />
      {t.note && <Note text={NOTES[t.note]} />}
      {t.on && helperMissing(t) && <HelperLine />}
      {menu && <TravelMenu at={menu} onClose={() => setMenu(null)} onRemove={() => { setMenu(null); changeLayoutNow(removeButton(layout, now())); }} />}
    </div>
  );
}

/** The button's face: also the one inside the 1.80 card, which is dragged out of it. */
function TravelFace({ refBtn, on, anim, onClick, onMenu, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, ghost }: {
  refBtn?: React.Ref<HTMLButtonElement>; on: boolean; anim?: string; onClick?: () => void; onMenu?: (e: React.MouseEvent) => void;
  onPointerDown?: (e: RPointerEvent<HTMLButtonElement>) => void;
  onPointerMove?: (e: RPointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (e: RPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: (e: RPointerEvent<HTMLButtonElement>) => void;
  ghost?: boolean;
}) {
  return (
    <button ref={refBtn} type="button" className={`tv-btn${on ? " on" : ""}${anim ? ` ${anim}` : ""}${ghost ? " ghost" : ""}`}
      onClick={onClick} onContextMenu={onMenu} onPointerDown={onPointerDown}
      onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onLostPointerCapture={onPointerCancel}
      onMouseDown={(e) => e.stopPropagation()}
      aria-pressed={on} aria-label={on ? `${BUTTON_WORDS}: ${WORDS.on}` : BUTTON_WORDS} data-tip={on ? WORDS.turnOff : WORDS.settingsLine}>
      <Plane size={64} className="tv-bg" />
      <span className="tv-icon"><Plane size={17} /></span>
      <span className="tv-words">{BUTTON_WORDS}</span>
      {on && <span className="tv-on" aria-hidden="true" />}
    </button>
  );
}

function Note({ text }: { text: string }) {
  useEffect(() => { const id = window.setTimeout(clearNote, 9000); return () => window.clearTimeout(id); }, [text]);
  return (
    <div className="tv-note" role="status">
      <span>{text}</span>
      <button type="button" className="tv-x" onClick={clearNote} aria-label={WORDS.close}>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
  );
}
const goHelper = () => { openSettings(null); window.setTimeout(() => openSecurity(true), 170); };
function HelperLine() {
  return (
    <div className="tv-note" role="status">
      <span>{WORDS.helperMissing}</span>
      <button type="button" className="tv-set" onClick={goHelper}>{WORDS.setUp}</button>
    </div>
  );
}

// ---------- the right click menu (the same look as Master's other small menus) ----------
function TravelMenu({ at, onClose, onRemove }: { at: { x: number; y: number }; onClose: () => void; onRemove: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("wheel", onClose, { passive: true });
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("pointerdown", down, true); window.removeEventListener("blur", onClose); window.removeEventListener("wheel", onClose); };
  }, [onClose]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(at.x, innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(at.y - r.height, innerHeight - r.height - 8))}px`;
  }, [at]);
  return createPortal(
    <div ref={box} className="tv-menu no-drag" role="menu" aria-label={BUTTON_WORDS} style={{ left: at.x, top: at.y }}
      onContextMenu={(e) => e.preventDefault()} onMouseDown={(e) => e.stopPropagation()}>
      <button type="button" role="menuitem" className="tv-menu-item" onClick={() => { travelSfx("travel-tick"); onClose(); openSettings("travel"); }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
        </svg>
        {WORDS.menuSettings}
      </button>
      <button type="button" role="menuitem" className="tv-menu-item" onClick={() => { travelSfx("travel-tick"); onRemove(); }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
        </svg>
        {WORDS.menuRemove}
      </button>
    </div>, document.body);
}

// ---------- once per account: the row, or the card ----------
/** Writes down where the button lives the first time 1.80 sees this account's own layout (never before it is in). */
export function TravelFirstLook({ layout, ready }: { layout: TabLayout; ready: boolean }) {
  const done = useRef(false);
  useEffect(() => {
    if (!MASTER_MAC || !ready || done.current) return;
    done.current = true;
    const next = firstLook(layout, now());
    if (next) changeLayoutNow(next);
  }, [ready, layout]);
  return null;
}

// ---------- the 1.80 card ----------
type Drag = { pointer: number; startX: number; startY: number; dx: number; dy: number; x: number; y: number; w: number; h: number };
export function TravelCard({ layout, ready, shown, page, onDrag }: {
  layout: TabLayout; ready: boolean; shown: boolean; page: string; onDrag: (active: boolean) => void;
}) {
  const editing = useEditing();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [leaving, setLeaving] = useState(false);
  const active = useRef<Drag | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const due = MASTER_MAC && ready && cardDue(layout) && !editing;
  const visible = due && shown;
  useEffect(() => { if (visible && !reduced()) travelSfx("travel-tick"); }, [visible]);
  useEffect(() => {
    const cancel = () => {
      if (!active.current) return;
      active.current = null;
      setDrag(null);
      onDrag(false);
    };
    window.addEventListener("blur", cancel);
    return () => { window.removeEventListener("blur", cancel); cancel(); };
  }, [visible, page, onDrag]);
  if (!due && !leaving) return null;
  const stop = (pointer: number) => {
    if (active.current?.pointer !== pointer) return null;
    const current = active.current;
    active.current = null;
    setDrag(null);
    onDrag(false);
    return current;
  };
  const start = (e: RPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || active.current || !visible) return;
    e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { return; }
    const r = e.currentTarget.getBoundingClientRect();
    active.current = { pointer: e.pointerId, startX: e.clientX, startY: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top,
      x: r.left, y: r.top, w: r.width, h: r.height };
    onDrag(true);
    travelSfx("travel-press");
    setDrag(active.current);
  };
  const move = (e: RPointerEvent<HTMLButtonElement>) => {
    const d = active.current;
    if (!d || d.pointer !== e.pointerId) return;
    setDrag({ ...d, x: e.clientX - d.dx, y: e.clientY - d.dy });
  };
  const drop = (e: RPointerEvent<HTMLButtonElement>) => {
    const d = stop(e.pointerId);
    if (!d || !visible || Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 5) return;
    const box = card.current?.getBoundingClientRect();
    if (box && e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom) return;
    const pos = toPos({ left: e.clientX - d.dx, top: e.clientY - d.dy, width: d.w, height: d.h }, innerWidth, innerHeight);
    travelSfx("travel-place");
    setLeaving(true);
    window.setTimeout(() => setLeaving(false), reduced() ? 60 : 520);
    changeLayoutNow(placeButton(layout, pos, now(), page));
  };
  const close = () => { travelSfx("travel-tick"); setLeaving(true); window.setTimeout(() => setLeaving(false), reduced() ? 60 : 520); changeLayoutNow(removeButton(layout, now())); };
  return createPortal(
    <div className={`tv-card-layer${leaving ? " out" : ""}${visible || leaving ? "" : " hide"}`} onMouseDown={(e) => e.stopPropagation()}>
      <div ref={card} className="tv-card" role="dialog" aria-label={BUTTON_WORDS}>
        <Plane size={140} className="tv-card-bg" />
        <p className="tv-card-words">{CARD_WORDS}</p>
        <div className={`tv-card-slot${drag ? " empty" : ""}`}>
          <TravelFace on={false} onPointerDown={start} onPointerMove={move} onPointerUp={drop} onPointerCancel={(e) => stop(e.pointerId)} />
        </div>
        <button type="button" className="tv-x tv-card-x" onClick={close} aria-label={WORDS.close}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      {drag && (
        <div className="tv-drag" style={{ left: drag.x, top: drag.y, width: drag.w, height: drag.h }} aria-hidden="true">
          <TravelFace on={false} ghost />
        </div>
      )}
    </div>, document.body);
}

// ---------- the settings (Settings, Travel mode) ----------
const clock = (sec: number) => new Date(sec * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const radioWords = (r: string) => (r === "on" ? WORDS.radioOn : r === "off" ? WORDS.radioOff : r === "none" ? WORDS.radioNone : WORDS.radioUnknown);

/** On or off, since when, the radios now, the restart helper. Turn on or Turn off. */
export function TravelStatusSetting() {
  const t = useTravel();
  useEffect(() => {   // the radios, read again while this is open
    if (!MASTER_MAC) return;
    const id = window.setInterval(() => masterPost({ type: "travel:get" }), 5000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="tv-set-block">
      <div className="tv-status">
        <span className={`tv-dot${t.on ? " on" : ""}`} aria-hidden="true" />
        <span>{t.on && t.since ? WORDS.statusOn(clock(t.since)) : WORDS.statusOff}</span>
        <button type="button" className="gs-open" onClick={() => {
          clearNote();
          if (t.on) { travelSfx("travel-tick"); masterPost({ type: "travel:off", vol: sfxAudio().v }); }
          else { travelSfx("travel-press"); masterPost({ type: "travel:on", vol: sfxAudio().v }); }
        }}>{t.on ? WORDS.turnOff : WORDS.turnOn}</button>
      </div>
      {t.on && <p className="tv-line">{WORDS.restartLine(t.minutes)}</p>}
      {(["wifi", "bluetooth"] as const).map((k) => (
        <div key={k} className="tv-radio">
          <span>{k === "wifi" ? WORDS.wifi : WORDS.bluetooth}</span>
          <span className="tv-radio-v">{radioWords(t.radios[k])}</span>
          {t.on && t.radios[k] === "off" && (
            <button type="button" className="gs-open" onClick={() => { travelSfx("travel-tick"); masterPost({ type: "travel:radio", which: k }); }}>{WORDS.backOn}</button>
          )}
        </div>
      ))}
      {helperMissing(t) && <div className="tv-status"><span>{WORDS.helperMissing}</span><button type="button" className="gs-open" onClick={goHelper}>{WORDS.setUp}</button></div>}
      {t.note && <p className="tv-line">{NOTES[t.note]}</p>}
    </div>
  );
}

/** Restart after this long locked (2 hours by default). A longer time while on asks the Mac for the password. */
export function TravelTimerSetting() {
  const t = useTravel();
  return (
    <div className="tv-set-block">
      <div className="tm-ed-seg" role="radiogroup" aria-label="Restart after">
        {MINUTE_CHOICES.map((m) => (
          <Choice key={m} selected={t.minutes === m} onPick={() => { travelSfx("travel-tick"); masterPost({ type: "travel:prefs", minutes: m }); }}>{minutesLabel(m)}</Choice>
        ))}
      </div>
      {t.on && MINUTE_CHOICES.some((m) => longerNeedsAuth(t.on, t.minutes, m)) && <p className="tv-line">{WORDS.authNote}</p>}
    </div>
  );
}

/** Bluetooth is optional. Wi-Fi can be turned back on from the status row for older setups. */
export function TravelRadiosSetting() {
  const t = useTravel();
  return (
    <div className="tv-set-block">
      <div className="tm-ed-seg" role="radiogroup" aria-label="Switch off Bluetooth">
        {[true, false].map((bluetooth) => <Choice key={String(bluetooth)} selected={t.bluetooth === bluetooth} onPick={() => {
          if (t.bluetooth === bluetooth) return;
          travelSfx("travel-tick"); masterPost({ type: "travel:prefs", bluetooth });
        }}>{bluetooth ? "Switch off" : "Keep on"}</Choice>)}
      </div>
      <p className="tv-line">{WORDS.hotspot}</p>
    </div>
  );
}

/** Show the button: on brings it back (where it was, or the bottom left); off removes it. The Tab layout record. */
export function TravelButtonSetting() {
  const s = useVault();
  const doc = tabLayoutDoc(s);
  const saved = doc ? cleanLayout(doc.data) : emptyLayout();
  const layout = useTabLayout(saved);
  const shownNow = travelPlace(layout) !== "removed";
  return (
    <div className="tm-ed-seg" role="radiogroup" aria-label={WORDS.button}>
      <Choice selected={shownNow} onPick={() => { if (shownNow) return; travelSfx("travel-place"); changeLayoutNow(showButton(layout, now())); }}>On</Choice>
      <Choice selected={!shownNow} onPick={() => { if (!shownNow) return; travelSfx("travel-tick"); changeLayoutNow(removeButton(layout, now())); }}>Off</Choice>
    </div>
  );
}
