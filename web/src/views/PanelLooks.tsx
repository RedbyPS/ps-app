// Panel colours and panel videos (Master 1.80, rules and maths in core/panellook.ts). Kept out of TaskMap.tsx, which only
// mounts <PanelLooksLayer /> and passes the background's trim and crop on:
//  - PanelLooksLayer: the CSS for every panel with a look, and the video layer inside each panel that has a video. The
//    video plays only while the list shows (hidden, it lets go of the file and the decoder) and loops its trim.
//  - PanelLookSettings: Settings, Appearance, Panel colours: Apply to, the colour, how strong, the text colour, a
//    contrast warning, a video with Crop and trim, Preview, Reset, and Apply the same to my phone.
//  - BgClipControls: Settings, Appearance, Background: Crop and trim for the main background video (the same editor).
//  - VideoClipEditor: the editor. The top is the panel (or screen) at its real shape, playing the loop exactly as it will
//    show (drag to move, scroll or pinch to zoom); under it the whole video with the part that shows marked, and the trim.
//    Nothing is cut or re-encoded: the crop and the trim are a few numbers in the settings.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Settings } from "../core/model";
import {
  LOOP_MIN, PANELS, PANEL_BGS, PANEL_TEXTS, TINT_MAX, TINT_MIN, bgClipOf, cleanPanelLook, cleanPanelLooks, contrastWarning,
  foldInto, isDefaultPanel, loopAt, loopWindow, panelCss, panelLabel, panelLookOf, panelPaint, panelsFor, phonePatch, secs, withBgClip, withPanelLooks,
  type PanelLook, type Trim,
} from "../core/panellook";
import { ZOOM_MAX, ZOOM_MIN, cropCss, cropFor, cropWindow, defaultCrop, dragFocus, tapFocus, withCrop, type BgCrop, type Size } from "../core/bgcrop";
import { bgDesign, isVideoBg } from "../core/prio";
import { settingsData } from "../core/select";
import { isRedAccount } from "../core/account";
import { useVaultVideos } from "../core/bgvault";
import { useVault } from "../ui/kit";
import { sfx } from "../ui/sfx";
import { MASTER_MAC, masterPost, useBgVideos, useOverlayShown } from "../master";
import { GOS } from "../gos/bridge";
import { ColorWheel } from "./ColorWheel";
import { GosAddVideoTile } from "./BgBright";
import { PHONE_BG, shownBg } from "./BgFit";
import { taskMapActions } from "./TaskMap";
import type { Preview } from "./SettingsScreen";
import "./overduelook.css";
import "./panellooks.css";

type Obj = Record<string, unknown>;
const KEY = PHONE_BG ? "tmPanelLookPhone" : "tmPanelLook";
/** The words shown wherever a video can be added (the developer: "On upload, Master says the format it needs"). */
export const VIDEO_FORMAT = "Use an mp4, mov or m4v (H.264 or HEVC), up to 60 MB. A loop of 5 to 20 seconds works best; 1920 x 1080 is plenty for the screen, 1280 x 720 for a panel.";

// ---------- the looks being tried (shown at once, saved once you stop) ----------
let tried: Record<string, Obj> | undefined;
let waitT = 0;
const subs = new Set<() => void>();
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const setTried = (v: Record<string, Obj> | undefined) => { if (v !== tried) { tried = v; subs.forEach((f) => f()); } };
let lastSaved = "{}";
function commit(next: Record<string, Obj>) {
  if (JSON.stringify(next) === lastSaved) { setTried(undefined); return; }   // nothing changed: nothing is saved or synced
  void taskMapActions.looks({ [KEY]: next } as Partial<Settings>);
  window.setTimeout(() => { if (tried === next && !waitT) setTried(undefined); }, 6000);   // offline: the saved looks come back
}
/** Show `next` on every panel now; save it now, or `wait` ms after the last change (the colour wheel, the slider). */
function tryPanels(next: Record<string, Obj>, wait = 0) {
  setTried(next);
  window.clearTimeout(waitT); waitT = 0;
  if (!wait) { commit(next); return; }
  waitT = window.setTimeout(() => { waitT = 0; commit(next); }, wait);
}
function usePanelLooks(saved: unknown): Record<string, Obj> {
  const clean = useMemo(() => cleanPanelLooks(saved), [JSON.stringify(saved ?? null)]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = useSyncExternalStore(sub, () => tried, () => tried);
  useEffect(() => {
    lastSaved = JSON.stringify(clean);
    if (t && !waitT && JSON.stringify(t) === lastSaved) setTried(undefined);   // the save came back
  }, [t, clean]);
  return t ?? clean;
}

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- the trim loop on any <video> ----------
/** Keeps a video inside its trim: back to the start at the end. Uses the frame callback where there is one (exact), else
 *  timeupdate (a quarter second late at worst). Returns the stop. */
function loopVideo(el: HTMLVideoElement, getTrim: () => Trim | null): () => void {
  let stop = false, handle = 0;
  const check = () => {
    const w = loopWindow(getTrim(), el.duration);
    const to = loopAt(el.currentTime, w);
    if (to !== null && !el.seeking) el.currentTime = to;
  };
  type Rvfc = HTMLVideoElement & { requestVideoFrameCallback?: (f: () => void) => number; cancelVideoFrameCallback?: (n: number) => void };
  const v = el as Rvfc;
  if (typeof v.requestVideoFrameCallback === "function") {
    const frame = () => { if (stop) return; check(); handle = v.requestVideoFrameCallback!(frame); };
    handle = v.requestVideoFrameCallback(frame);
  }
  el.addEventListener("timeupdate", check);
  return () => { stop = true; el.removeEventListener("timeupdate", check); if (handle && v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(handle); };
}
/** The main background (TaskMap.tsx BgVideoLayer): keeps it in its trim while it plays. */
export function useTrimLoop(video: { current: HTMLVideoElement | null }, trim: Trim | null, on: boolean) {
  const t = useRef(trim);
  t.current = trim;
  useEffect(() => {
    const el = video.current;
    if (!el || !on || !trim) return;
    const w = loopWindow(trim, el.duration);
    if (w && (el.currentTime < w.s || el.currentTime >= w.e)) el.currentTime = foldInto(el.currentTime, w);
    return loopVideo(el, () => t.current);
  }, [video, on, trim?.s, trim?.e]); // eslint-disable-line react-hooks/exhaustive-deps
}
/** The background's trim and crop on this device (the Mac's own, or the phone's trim; the phone's crop stays tmBgCrop). */
export function bgClipHere(st: Settings, bg: string): { trim: Trim | null; crop: BgCrop | null } {
  if (!isVideoBg(bg)) return { trim: null, crop: null };
  if (PHONE_BG) return { trim: bgClipOf(st.tmBgClipPhone, bg).trim, crop: null };
  return bgClipOf(st.tmBgClip, bg);
}

// ---------- on the list ----------
type Spec = { id: string; file: string; crop: BgCrop; trim: Trim | null };
const panelSel = (id: string) => PHONE_BG
  ? `.pp-body[data-kind="${id}"] .pp-inner > :not(.pv-vid)`
  : `.tm-overlay [data-slot="${id}"] > :not(.pv-vid), .tm-overlay [data-slot^="${id}."] > :not(.pv-vid)`;

/** One video layer inside one panel element. */
function attach(el: HTMLElement, s: Spec, play: boolean): { spec: string; stop: () => void } {
  const box = document.createElement("div");
  box.className = "pv-vid pv-in";
  box.setAttribute("aria-hidden", "true");
  const v = document.createElement("video");
  v.muted = true; v.loop = true; v.playsInline = true; v.preload = "auto";
  v.setAttribute("muted", ""); v.setAttribute("playsinline", "");
  Object.assign(v.style, cropCss(s.crop));
  const tint = document.createElement("i");
  box.append(v, tint);
  if (getComputedStyle(el).position === "static") el.classList.add("pv-static");
  el.classList.add("pv-host");
  el.appendChild(box);
  const still = !play || reducedMotion();
  const begin = () => {
    const w = loopWindow(s.trim, v.duration);
    v.currentTime = w ? w.s : 0;
    if (!still) void v.play().catch(() => {});
    box.classList.add("on");
  };
  v.addEventListener("loadedmetadata", begin, { once: true });
  const stopLoop = loopVideo(v, () => s.trim);
  if (play || still) { v.src = `/client/bg/${s.file}.mp4`; v.load(); }
  return {
    spec: JSON.stringify([s, play]),
    stop: () => {
      stopLoop(); v.pause(); v.removeAttribute("src"); v.load(); box.remove();
      el.classList.remove("pv-host", "pv-static");
    },
  };
}

/** The panels' colours and videos on the list. Mounted once in the Tab list (TaskMap.tsx). */
export function PanelLooksLayer({ st }: { st: Settings }) {
  const looks = usePanelLooks(st[KEY]);
  const css = useMemo(() => panelCss(looks, PHONE_BG ? "phone" : "mac"), [looks]);
  const shown = useOverlayShown();
  const here = useBgVideos();
  // Panel videos are the owner's own, like the background videos: never played on another account, however a look with
  // a video came to be saved there (the picker below is only for him; a restored backup is another way in).
  const red = isRedAccount(useVault());
  const specs = useMemo(() => {
    const out: Spec[] = [];
    for (const id of Object.keys(looks)) {
      const l = cleanPanelLook(looks[id]);
      const f = red && l.video ? here.find((v) => `video:${v.id}` === l.video) : null;
      if (f) out.push({ id, file: f.file ?? f.id, crop: l.crop ?? defaultCrop(), trim: l.trim });
    }
    return out;
  }, [looks, here, red]);
  const key = JSON.stringify(specs);
  useEffect(() => {
    if (!specs.length) return;
    const live = new Map<HTMLElement, { spec: string; stop: () => void }>();
    let raf = 0;
    const sync = () => {
      raf = 0;
      const want = new Set<HTMLElement>();
      for (const s of specs) {
        document.querySelectorAll<HTMLElement>(panelSel(s.id)).forEach((el) => {
          if (el.classList.contains("pv-vid") || el.tagName === "STYLE") return;
          want.add(el);
          const spec = JSON.stringify([s, shown]);
          const have = live.get(el);
          if (have && have.spec === spec && el.contains(el.querySelector(":scope > .pv-vid"))) return;
          have?.stop();
          live.set(el, attach(el, s, shown));
        });
      }
      for (const [el, c] of live) if (!want.has(el) || !el.isConnected) { c.stop(); live.delete(el); }
    };
    sync();
    // A panel drawn again (a page swipe, Edit mode, a copy added) gets its layer back on the next frame.
    const root = document.querySelector(PHONE_BG ? "body" : ".tm-overlay") ?? document.body;
    const mo = new MutationObserver((list) => {
      if (raf) return;
      if (list.every((m) => [...m.addedNodes, ...m.removedNodes].every((n) => n instanceof HTMLElement && n.classList.contains("pv-vid")))) return;
      raf = requestAnimationFrame(sync);
    });
    mo.observe(root, { childList: true, subtree: true });
    return () => { mo.disconnect(); cancelAnimationFrame(raf); for (const c of live.values()) c.stop(); live.clear(); };
  }, [key, shown]); // eslint-disable-line react-hooks/exhaustive-deps
  return css ? <style data-app="panel-looks">{css}</style> : null;
}

// ---------- Settings, Appearance, Panel colours ----------
function Swatches({ label, list, value, auto, onPick, onWheel, wheelOpen }: {
  label: string; list: { id: string; label: string }[]; value: string | null; auto: string;
  onPick: (c: string | null) => void; onWheel: () => void; wheelOpen: boolean;
}) {
  const own = !!value && !list.some((c) => c.id === value);
  return (
    <div className="od-sw" role="radiogroup" aria-label={label}>
      <button type="button" role="radio" aria-checked={!value} className={`od-dot od-auto${!value ? " sel" : ""}`} title={auto} aria-label={auto}
        onClick={() => { if (value) onPick(null); }}>{auto}</button>
      {list.map((c) => (
        <button key={c.id} type="button" role="radio" aria-checked={value === c.id} aria-label={c.label} title={c.label}
          className={`od-dot${value === c.id ? " sel" : ""}`} style={{ ["--sw" as string]: c.id }} onClick={() => { if (value !== c.id) onPick(c.id); }} />
      ))}
      <button type="button" aria-pressed={wheelOpen} className={`od-dot od-wheel${own ? " sel" : ""}${wheelOpen ? " open" : ""}`}
        title="Your own colour" aria-label={`${label}: your own colour`} style={own ? { ["--sw" as string]: value! } : undefined}
        onClick={() => { sfx.click(); onWheel(); }} />
    </div>
  );
}

/** A small live panel showing the look being tried, with its video if it has one. */
function Sample({ look, label, file }: { look: PanelLook; label: string; file: string | null }) {
  const p = panelPaint(look);
  const v = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = v.current;
    if (!el || !file) return;
    const stop = loopVideo(el, () => look.trim);
    const go = () => { const w = loopWindow(look.trim, el.duration); el.currentTime = w ? w.s : 0; if (!reducedMotion()) void el.play().catch(() => {}); };
    el.addEventListener("loadedmetadata", go, { once: true });
    return () => { stop(); el.removeEventListener("loadedmetadata", go); };
  }, [file, look.trim?.s, look.trim?.e]); // eslint-disable-line react-hooks/exhaustive-deps
  const style: CSSProperties = { ...(p.bg ? { background: p.bg } : {}), ...(p.text ? { color: p.text, ["--k-fg" as string]: p.text } : {}), ...(p.over ? { ["--pv-over" as string]: p.over } : {}) };
  return (
    <div className="pl-sample" aria-hidden="true" style={style}>
      {file && (
        <div className="pv-vid on">
          <video ref={v} src={`/client/bg/${file}.mp4`} muted loop playsInline preload="auto" style={cropCss(look.crop ?? defaultCrop())} />
          <i />
        </div>
      )}
      <b className="pl-sample-h">{label}</b>
      <span className="pl-sample-r"><em>10:30</em> Call with Jo</span>
      <span className="pl-sample-r"><em>14:00</em> Design review</span>
    </div>
  );
}

/** The size of a panel on screen now, else its usual size (the crop frame). */
function panelShape(id: string): Size {
  const el = document.querySelector<HTMLElement>(panelSel(id).split(",")[0]);
  const r = el?.getBoundingClientRect();
  if (r && r.width > 20 && r.height > 20) return { w: r.width, h: r.height };
  return PANELS.find((p) => p.id === id)?.shape ?? { w: 300, h: 300 };
}

export function PanelLookSettings({ preview }: { preview: Preview }) {
  const s = useVault();
  const st = settingsData(s) as Settings;
  const red = isRedAccount(s);
  const looks = usePanelLooks(st[KEY]);
  const panels = panelsFor(red);
  const [sel, setSel] = useState<string[]>(["meetings"]);
  const [wheel, setWheel] = useState<"bg" | "text" | null>(null);
  const [editing, setEditing] = useState(false);
  const [sent, setSent] = useState(false);
  const here = useBgVideos();
  const vault = useVaultVideos();
  const first = sel[0] ?? "meetings";
  const look = panelLookOf(looks, first);
  const set = (patch: Partial<PanelLook>, wait = 0) => {
    if (!sel.length) return;
    if (!wait) sfx.hover();
    setSent(false);
    tryPanels(withPanelLooks(looks, sel, { ...look, ...patch }), wait);
  };
  const toggle = (id: string) => {
    sfx.click(); setWheel(null);
    setSel((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  };
  const file = look.video ? here.find((v) => `video:${v.id}` === look.video) ?? null : null;
  const warn = contrastWarning(look);
  const anySet = sel.some((id) => !isDefaultPanel(panelLookOf(looks, id)));
  const mixed = sel.length > 1 && sel.some((id) => JSON.stringify(panelLookOf(looks, id)) !== JSON.stringify(look));
  return (
    <div className="pl-set">
      <div className="pl-top">
        <Sample look={look} label={sel.length ? panelLabel(first) : "Pick a panel"} file={file ? file.file ?? file.id : null} />
        <div className="pl-apply">
          <h4 className="od-h">Apply to</h4>
          <div className="pl-chips" role="group" aria-label="Apply to these panels">
            {panels.map((p) => {
              const l = panelLookOf(looks, p.id), on = sel.includes(p.id);
              return (
                <button key={p.id} type="button" role="checkbox" aria-checked={on} className={`pl-chip${on ? " on" : ""}`} onClick={() => toggle(p.id)}
                  title={isDefaultPanel(l) ? "As now" : "Has its own look"}>
                  <i className="pl-chip-dot" style={l.bg ? { background: l.bg } : undefined} data-video={l.video ? "" : undefined} />{p.label}
                </button>
              );
            })}
          </div>
          <p className="od-note">{!sel.length ? "Pick one or more panels. What you choose below goes on each of them." : mixed ? `Showing ${panelLabel(first)}'s look. A change here goes on all ${sel.length}.` : `A change here goes on ${sel.length === 1 ? panelLabel(first) : `all ${sel.length}`}.`}</p>
        </div>
      </div>
      <div className={`od-controls${sel.length ? "" : " pl-off"}`}>
        <div className="od-part">
          <h4 className="od-h">Colour</h4>
          <Swatches label="Panel colour" list={PANEL_BGS} value={look.bg} auto="As now" onPick={(c) => set({ bg: c })}
            wheelOpen={wheel === "bg"} onWheel={() => setWheel((w) => (w === "bg" ? null : "bg"))} />
          {wheel === "bg" && <ColorWheel label="Panel colour" value={look.bg ?? "#e8590c"} onChange={(hex) => set({ bg: hex }, 450)} />}
        </div>
        <TintSlider value={look.tint} onDone={(n) => set({ tint: n })} disabled={!look.bg && !look.video} />
        <div className="od-part">
          <h4 className="od-h">Text colour</h4>
          <Swatches label="Panel text colour" list={PANEL_TEXTS} value={look.text} auto="Automatic" onPick={(c) => set({ text: c })}
            wheelOpen={wheel === "text"} onWheel={() => setWheel((w) => (w === "text" ? null : "text"))} />
          {wheel === "text" && <ColorWheel label="Panel text colour" value={look.text ?? "#ffffff"} onChange={(hex) => set({ text: hex }, 450)} />}
        </div>
        {warn && (
          <p className="pl-warn" role="status">
            <span>{warn}</span>
            {look.text && <button type="button" className="btn quiet sm" onClick={() => set({ text: null })}>Automatic text</button>}
          </p>
        )}
        {(red && (MASTER_MAC || GOS || here.length > 0)) && (
          <div className="od-part">
            <h4 className="od-h">Video</h4>
            <div className="pl-vids" role="radiogroup" aria-label="Panel video">
              <button type="button" role="radio" aria-checked={!look.video} className={`pl-vid${!look.video ? " on" : ""}`}
                onClick={() => { if (look.video) set({ video: null, crop: null, trim: null }); }}><span className="pl-vid-none">None</span><b>None</b></button>
              {here.map((v) => {
                const id = `video:${v.id}`, on = look.video === id;
                return (
                  <button key={v.id} type="button" role="radio" aria-checked={on} className={`pl-vid${on ? " on" : ""}`} title={v.name}
                    onClick={() => { if (!on) { sfx.plop(); set({ video: id, crop: null, trim: null }); } }}>
                    <video src={`/client/bg/${v.file ?? v.id}.mp4`} muted loop playsInline autoPlay={!reducedMotion()} preload="metadata" aria-hidden="true" />
                    <b>{v.name}</b>
                  </button>
                );
              })}
              {MASTER_MAC && (
                <button type="button" className="pl-vid pl-add" onClick={() => { sfx.click(); masterPost({ type: "bg:choose" }); }} title={VIDEO_FORMAT}>
                  <span className="pl-vid-none" aria-hidden="true">+</span><b>Add video</b>
                </button>
              )}
            </div>
            {GOS && <GosAddVideoTile />}
            <p className="od-note">{VIDEO_FORMAT} A video you add goes to your vault once and plays on all your devices.{vault.busy ? ` ${vault.busy}.` : ""}</p>
            {look.video && file && (
              <div className="od-btns">
                <button type="button" className="btn sm" onClick={() => { sfx.click(); setEditing(true); }}>Crop and trim</button>
                <span className="od-note pl-clip">{look.trim ? `Loops ${secs(look.trim.s)} to ${secs(look.trim.e)}` : "Plays the whole video"}{look.crop ? ", your own crop" : ""}</span>
              </div>
            )}
          </div>
        )}
        <div className="od-btns">
          <button type="button" className="btn quiet sm" onClick={() => preview("Your panels", () => {}, () => {}, "none")}
            title="Shows the list with your panels for 5 seconds">Preview</button>
          <button type="button" className="btn quiet sm" disabled={!anySet} onClick={() => { setWheel(null); sfx.click(); tryPanels(withPanelLooks(looks, sel, null)); }}>
            Reset {sel.length === 1 ? panelLabel(first) : "these"}</button>
          {!PHONE_BG && (
            <button type="button" className="btn quiet sm" onClick={() => { sfx.plop(); setSent(true); void taskMapActions.looks(phonePatch({ ...st, tmPanelLook: looks }) as Partial<Settings>); }}
              title="Your phone gets these panel colours and videos, and this Mac's background with its crop and trim">Apply the same to my phone</button>
          )}
        </div>
        {sent && <p className="od-note pl-sent" role="status">Sent. Your phone shows it after its next sync. Videos are already on it, so nothing big moves.</p>}
      </div>
      {editing && file && (
        <VideoClipEditor file={file.file ?? file.id} title={`${panelLabel(first)} video`} shape={panelShape(first)} crop={look.crop ?? defaultCrop()} trim={look.trim}
          tint={panelPaint(look).over} onClose={() => setEditing(false)}
          onSave={(crop, trim) => { sfx.drop(); setEditing(false); set({ crop: sameAsDefault(crop) ? null : crop, trim }); }} />
      )}
    </div>
  );
}
const sameAsDefault = (c: BgCrop) => { const d = defaultCrop(); return c.mode === d.mode && c.x === d.x && c.y === d.y && c.zoom === d.zoom; };

function TintSlider({ value, onDone, disabled }: { value: number; onDone: (n: number) => void; disabled: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => { setV(value); }, [value]);
  const done = () => { if (v !== value) onDone(v); };
  return (
    <div className="od-part">
      <h4 className="od-h">How strong</h4>
      <div className="tm-pop-row ms-slider"><span className="tm-pop-note tm-look-l">Tint</span>
        <input type="range" min={TINT_MIN} max={TINT_MAX} step={5} value={v} className="tm-pop-range" aria-label="How strong the panel colour is" disabled={disabled}
          onChange={(e) => setV(Number(e.target.value))} onPointerUp={done} onKeyUp={done} />
        <b className="num tm-pop-v">{v}%</b></div>
    </div>
  );
}

// ---------- Settings, Appearance, Background: Crop and trim ----------
/** The main background video's crop and trim on this device (the Mac, or the phone's trim with its own crop). */
export function BgClipControls({ st }: { st: Settings }) {
  const bg = bgDesign(shownBg(st));
  const here = useBgVideos();
  const red = isRedAccount(useVault());
  const [open, setOpen] = useState(false);
  const file = here.find((v) => `video:${v.id}` === bg);
  if (!red || !isVideoBg(bg) || !file) return null;
  const clip = PHONE_BG ? { trim: bgClipOf(st.tmBgClipPhone, bg).trim, crop: cropFor(st.tmBgCrop, bg) } : bgClipOf(st.tmBgClip, bg);
  const save = (crop: BgCrop | null, trim: Trim | null) => {
    const patch: Partial<Settings> = PHONE_BG
      ? { tmBgClipPhone: withBgClip(st.tmBgClipPhone, bg, trim, null, false), ...(crop ? { tmBgCrop: withCrop(st.tmBgCrop, bg, crop) } : {}) }
      : { tmBgClip: withBgClip(st.tmBgClip, bg, trim, crop) };
    void taskMapActions.looks(patch);
  };
  const screen: Size = { w: Math.max(1, window.screen?.width || window.innerWidth), h: Math.max(1, window.screen?.height || window.innerHeight) };
  return (
    <section className="ms-sec ms-storm pl-bgclip" data-set="bg-clip">
      <h3 className="ms-h">Crop and trim</h3>
      <p className="ms-changes">Which part of the video fills {PHONE_BG ? "this phone" : "this Mac's screen"}, and which few seconds loop. The video itself is never changed.</p>
      <div className="ms-fit-btns">
        <button type="button" className="btn sm" onClick={() => { sfx.click(); setOpen(true); }}>Edit video</button>
        {(clip.trim || (!PHONE_BG && clip.crop)) && <button type="button" className="btn quiet sm" onClick={() => { sfx.click(); save(null, null); }}>Whole video</button>}
      </div>
      <p className="ms-note">{clip.trim ? `Loops ${secs(clip.trim.s)} to ${secs(clip.trim.e)}.` : "Plays the whole video."} {VIDEO_FORMAT}</p>
      {open && <VideoClipEditor file={file.file ?? file.id} title="Background video" shape={PHONE_BG ? { w: window.innerWidth, h: window.innerHeight } : screen}
        crop={clip.crop ?? defaultCrop()} trim={clip.trim} tint={null} onClose={() => setOpen(false)}
        onSave={(crop, trim) => { sfx.drop(); setOpen(false); save(sameAsDefault(crop) ? null : crop, trim); }} />}
    </section>
  );
}

// ---------- the editor ----------
const FRAME_W = 560, FRAME_H = 300;
export function VideoClipEditor({ file, title, shape, crop, trim, tint, onClose, onSave }: {
  file: string; title: string; shape: Size; crop: BgCrop; trim: Trim | null; tint: string | null;
  onClose: () => void; onSave: (c: BgCrop, t: Trim | null) => void;
}) {
  const [c, setC] = useState<BgCrop>(crop);
  const [t, setT] = useState<Trim | null>(trim);
  const [media, setMedia] = useState<Size | null>(null);
  const [dur, setDur] = useState(0);
  const [now, setNow] = useState(0);
  const v = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLCanvasElement>(null);
  const tRef = useRef(t);
  tRef.current = t;
  // Esc and the phone's back gesture close it (the developer: every pop-up closes on Esc).
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    const b = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); onClose(); };
    addEventListener("keydown", k, true); addEventListener("gos-back", b, true);
    return () => { removeEventListener("keydown", k, true); removeEventListener("gos-back", b, true); };
  }, [onClose]);
  useEffect(() => {
    const el = v.current;
    if (!el) return;
    const got = () => {
      if (el.videoWidth > 0) setMedia({ w: el.videoWidth, h: el.videoHeight });
      if (Number.isFinite(el.duration)) setDur(el.duration);
      const w = loopWindow(tRef.current, el.duration);
      if (w) el.currentTime = w.s;
      void el.play().catch(() => {});
    };
    el.addEventListener("loadedmetadata", got);
    if (el.getAttribute("src") !== `/client/bg/${file}.mp4`) { el.src = `/client/bg/${file}.mp4`; el.load(); }   // set here, so a second mount gets it back
    const tick = () => setNow(el.currentTime);
    el.addEventListener("timeupdate", tick);
    const stop = loopVideo(el, () => tRef.current);
    return () => { stop(); el.removeEventListener("loadedmetadata", got); el.removeEventListener("timeupdate", tick); el.pause(); el.removeAttribute("src"); el.load(); };
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps
  // The whole video, copied small into the strip a few times a second while the editor is open.
  useEffect(() => {
    const el = v.current, cv = strip.current;
    if (!el || !cv || !media) return;
    cv.width = 200; cv.height = Math.max(1, Math.round((200 * media.h) / media.w));
    const g = cv.getContext("2d");
    const draw = () => { if (g && el.readyState >= 2) try { g.drawImage(el, 0, 0, cv.width, cv.height); } catch { /* next time */ } };
    draw();
    const i = window.setInterval(draw, 120);
    return () => window.clearInterval(i);
  }, [media]);
  // The frame: the panel's (or the screen's) real shape, as big as fits.
  const k = Math.min(FRAME_W / shape.w, FRAME_H / shape.h, 2.2);
  const fw = Math.max(40, Math.round(shape.w * k)), fh = Math.max(30, Math.round(shape.h * k));
  const frame: Size = { w: fw, h: fh };
  // Drag the picture with the pointer; scroll or two fingers zoom.
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const down = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) { const [a, b] = [...pts.current.values()]; pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: c.zoom }; }
  };
  const move = (e: React.PointerEvent) => {
    const was = pts.current.get(e.pointerId);
    if (!was || !media) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2 && pinch.current) {
      const [a, b] = [...pts.current.values()];
      const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, pinch.current.z * ((Math.hypot(a.x - b.x, a.y - b.y) || 1) / pinch.current.d)));
      setC((o) => ({ ...o, zoom: Math.round(z * 100) / 100 }));
      return;
    }
    setC((o) => ({ ...o, ...dragFocus(media, frame, o, e.clientX - was.x, e.clientY - was.y) }));
  };
  const up = (e: React.PointerEvent) => { pts.current.delete(e.pointerId); if (pts.current.size < 2) pinch.current = null; };
  const wheelZoom = (e: React.WheelEvent) => { const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, c.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06))); setC({ ...c, zoom: Math.round(z * 100) / 100 }); };
  const onStrip = (e: React.PointerEvent) => {
    if (!media || (e.type === "pointermove" && e.buttons === 0)) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setC((o) => ({ ...o, ...tapFocus(media, frame, o, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height) }));
  };
  const win = media ? cropWindow(media, frame, c) : null;
  const cl = (n: number) => Math.max(0, Math.min(1, n));
  const mark = win ? { left: cl(win.left), top: cl(win.top), right: cl(win.left + win.w), bottom: cl(win.top + win.h) } : null;
  // Trim: two handles on a line as long as the video.
  const track = useRef<HTMLDivElement>(null);
  const w = t ?? { s: 0, e: dur || 0 };
  const at = (x: number) => { const r = track.current?.getBoundingClientRect(); return r && dur ? Math.max(0, Math.min(dur, ((x - r.left) / r.width) * dur)) : 0; };
  const dragEnd = useRef<"s" | "e" | null>(null);
  const grab = (which: "s" | "e") => (e: React.PointerEvent) => { e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); dragEnd.current = which; sfx.hover(); };
  const slide = (e: React.PointerEvent) => {
    const which = dragEnd.current;
    if (!which || !dur) return;
    const x = Math.round(at(e.clientX) * 10) / 10;
    const cur = t ?? { s: 0, e: dur };
    const next = which === "s" ? { s: Math.min(x, cur.e - LOOP_MIN), e: cur.e } : { s: cur.s, e: Math.max(x, cur.s + LOOP_MIN) };
    setT(next.s <= 0.05 && next.e >= dur - 0.05 ? null : { s: Math.max(0, next.s), e: Math.min(dur, next.e) });
    const el = v.current;
    if (el) el.currentTime = which === "s" ? Math.max(0, next.s) : Math.max(0, next.e - 0.4);
  };
  const letGo = () => { if (dragEnd.current) { dragEnd.current = null; sfx.drop(); } };
  const pct = (n: number) => `${dur ? (n / dur) * 100 : 0}%`;
  return createPortal(
    <div className="bgx-scrim vx-scrim" role="dialog" aria-modal="true" aria-label={`${title}: crop and trim`} onMouseDown={(e) => e.stopPropagation()}>
      <div className="bgx vx">
        <div className="bgx-top">
          <button type="button" className="btn quiet sm" onClick={() => { sfx.click(); onClose(); }}>Cancel</button>
          <b className="bgx-title">{title}</b>
          <button type="button" className="btn sm" onClick={() => onSave(c, t)}>Save</button>
        </div>
        <p className="vx-hint">The frame is the {title.startsWith("Background") ? "screen" : "panel"} at its real shape. Drag to move, scroll or pinch to zoom.</p>
        <div ref={box} className="vx-frame" style={{ width: fw, height: fh }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheelZoom}>
          <video ref={v} className="vx-video" style={cropCss(c)} muted loop playsInline autoPlay preload="auto" />
          {tint && <i className="vx-tint" style={{ background: tint }} />}
        </div>
        <div className="vx-row">
          <div className="bgx-whole vx-whole" onPointerDown={onStrip} onPointerMove={onStrip} title="Click the part you want in the middle">
            <canvas ref={strip} className="bgx-strip" />
            {mark && <i className="bgx-mark" style={{ left: `${mark.left * 100}%`, top: `${mark.top * 100}%`, width: `${(mark.right - mark.left) * 100}%`, height: `${(mark.bottom - mark.top) * 100}%` }} />}
          </div>
          <div className="vx-side">
            <div className="tm-ed-seg ms-seg" role="radiogroup" aria-label="How the video fits">
              {(["fill", "fit"] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={c.mode === m} className={`dwell${c.mode === m ? " on" : ""}`}
                  onClick={() => { if (c.mode !== m) { sfx.click(); setC({ ...c, mode: m }); } }}>{m === "fill" ? "Fill" : "Fit"}</button>
              ))}
            </div>
            <label className="bgx-zoom"><span>Zoom</span>
              <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step={0.05} value={c.zoom} className="tm-pop-range" aria-label="Zoom"
                onChange={(e) => setC({ ...c, zoom: Number(e.target.value) })} />
              <b className="num">{c.zoom.toFixed(1)}x</b></label>
            <button type="button" className="btn quiet sm" onClick={() => { sfx.click(); setC(defaultCrop()); }}>Centre</button>
          </div>
        </div>
        <div className="vx-trim">
          <div className="vx-trim-h"><b>Trim</b><span>{dur ? (t ? `Loops ${secs(t.s)} to ${secs(t.e)} (${secs(t.e - t.s)})` : `The whole video, ${secs(dur)}`) : "Loading the video"}</span>
            {t && <button type="button" className="btn quiet sm" onClick={() => { sfx.click(); setT(null); }}>Whole video</button>}</div>
          <div ref={track} className="vx-track" onPointerMove={slide} onPointerUp={letGo} onPointerCancel={letGo}>
            <i className="vx-range" style={{ left: pct(w.s), width: `calc(${pct(w.e)} - ${pct(w.s)})` }} />
            <i className="vx-head" style={{ left: pct(now) }} />
            <button type="button" className="vx-knob" style={{ left: pct(w.s) }} onPointerDown={grab("s")} aria-label={`Loop starts at ${secs(w.s)}`}
              onKeyDown={(e) => { if (!dur) return; const d = e.key === "ArrowRight" ? 0.1 : e.key === "ArrowLeft" ? -0.1 : 0; if (d) { e.preventDefault(); setT({ s: Math.max(0, Math.min(w.e - LOOP_MIN, w.s + d)), e: w.e }); } }} />
            <button type="button" className="vx-knob" style={{ left: pct(w.e) }} onPointerDown={grab("e")} aria-label={`Loop ends at ${secs(w.e)}`}
              onKeyDown={(e) => { if (!dur) return; const d = e.key === "ArrowRight" ? 0.1 : e.key === "ArrowLeft" ? -0.1 : 0; if (d) { e.preventDefault(); setT({ s: w.s, e: Math.min(dur, Math.max(w.s + LOOP_MIN, w.e + d)) }); } }} />
          </div>
          <p className="ms-note">Drag the two handles to pick a few seconds; they loop smoothly. Short and steady loops look best behind words.</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The search words and line for the row are in core/settingsindex.ts ("panel-colours"). */
export function PanelLookRow({ preview, children }: { preview: Preview; children?: ReactNode }) {
  return <div className="gs-looks ms-win pl-row"><PanelLookSettings preview={preview} />{children}</div>;
}
