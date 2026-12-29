// Panel colours and panel videos (Master 1.80 "Altitude", the developer 1 Dec 2026): "add secondary colours for the Meetings panel, the
// Emails panel and every other secondary panel in the Tab overlay ... so Meetings can be orange and Emails pink, each with
// its own text colour", and "a panel (for example Meetings) can have its own background video", cropped to the panel's
// shape and trimmed to a few seconds that loop.
//
// Synced settings (every one optional, so a record from before reads exactly as it did):
//  - settings.tmPanelLook       the Mac (and the website's Tab list): { "<panel>": PanelLook }
//  - settings.tmPanelLookPhone  the phones (Master GOS and the iPhone web app): the same shape. Only "Apply the same to my
//                               phone" writes it, so a phone keeps its own until the developer sends the Mac's over.
//  - settings.tmBgClip          the Mac's main background video: { "video:<id>": { s, e, crop } } (trim and crop)
//  - settings.tmBgClipPhone     a phone's main background video trim: { "video:<id>": { s, e } } (its crop stays in
//                               settings.tmBgCrop, core/bgcrop.ts, as since V1.47)
// A PanelLook: bg and text are "#rrggbb" or null (null text: picked for you so it reads), tint is how strong the colour is
// (10 to 100), video is a vault video ("video:<id>", core/bgvault.ts, so it is already on every device: nothing is
// uploaded twice), crop is a core/bgcrop.ts crop (a focus point and a zoom, so it fits any shape), trim the seconds that
// loop. Crop and trim are only numbers in settings: the video file is never cut or re-encoded, zero knowledge stays.
//
// Keep unknown (core/keepunknown.ts): a panel id or a field this build does not know (a newer Master's) is carried untouched
// through every clean and every save; only what the person changed here is written.
// Pure: no React, no DOM. views/PanelLooks.tsx draws the settings, the CSS and the video layers.
import { cleanCrop, type BgCrop } from "./bgcrop.ts";
import { bgDesign, contrast, p1Color } from "./prio.ts";
import { bestInk, mixHex } from "./overduelook.ts";

export interface Trim { s: number; e: number }
export interface PanelLook { bg: string | null; text: string | null; tint: number; video: string | null; crop: BgCrop | null; trim: Trim | null }
export interface BgClipRec { s?: number; e?: number; crop?: BgCrop }
type Obj = Record<string, unknown>;

export const TINT_MIN = 10;
export const TINT_MAX = 100;
export const TINT_DEFAULT = 85;
/** A loop shorter than this flickers; longer than this is not a "few seconds" any more but is still allowed. */
export const LOOP_MIN = 0.5;
export const LOOP_MAX = 3600;
/** At most this many panels and backgrounds keep a look (a few bytes each). */
export const LOOKS_MAX = 64;
/** The text contrast Master asks for (WCAG AA for normal text). Below it Settings warns. */
export const READABLE = 4.5;
/** What a panel sits on when nothing else is known (the dark looks' surface). */
export const PANEL_BASE = "#17121a";

export const PANEL_DEFAULT: PanelLook = { bg: null, text: null, tint: TINT_DEFAULT, video: null, crop: null, trim: null };

/** The panels that can take a look, in the order Settings shows them. `shape`: its usual size on a Mac (CSS px), the crop
 *  frame when the panel is not on screen to measure. `red`: the developer's own panels (only offered on his account). */
export const PANELS: readonly { id: string; label: string; shape: { w: number; h: number }; red?: boolean }[] = [
  { id: "meetings", label: "Meetings", shape: { w: 300, h: 360 } },
  { id: "mail", label: "Emails", shape: { w: 300, h: 360 } },
  { id: "clocks", label: "Time zones", shape: { w: 290, h: 64 } },
  { id: "timelines", label: "Timelines", shape: { w: 260, h: 48 } },
  { id: "series", label: "Series map", shape: { w: 48, h: 48 } },
  { id: "meetnotes", label: "Meeting notes", shape: { w: 300, h: 420 } },
  { id: "leftovers", label: "Notes left over", shape: { w: 300, h: 200 } },
  { id: "squadp1", label: "Squad Priority 1", shape: { w: 300, h: 260 } },
  { id: "dimx", label: "Dimension X", shape: { w: 150, h: 44 } },
  { id: "newtasks", label: "New tasks", shape: { w: 300, h: 240 }, red: true },
  { id: "campaigns", label: "Campaign stats", shape: { w: 150, h: 44 }, red: true },
  { id: "numerology", label: "Numerology", shape: { w: 48, h: 48 }, red: true },
  { id: "sqchat", label: "Squad chat", shape: { w: 300, h: 360 } },
  { id: "sqconvs", label: "Conversations", shape: { w: 300, h: 300 } },
  { id: "sqboard", label: "Squad leaderboard", shape: { w: 300, h: 300 } },
  { id: "sqdone", label: "Squad tasks done", shape: { w: 300, h: 260 } },
  { id: "sqnow", label: "Working now", shape: { w: 300, h: 200 } },
];
const PANEL_ID = /^[a-z][a-z0-9-]{0,31}$/;
const BG_ID = /^video:[a-z0-9-]{1,48}$/;
export const panelLabel = (id: string) => PANELS.find((p) => p.id === id)?.label ?? id;
/** The panels offered to this account. */
export const panelsFor = (red: boolean) => PANELS.filter((p) => red || !p.red);

/** Colours a newer reader would expect: a short list of presets for each part (the colour wheel does the rest). */
export const PANEL_BGS: { id: string; label: string }[] = [
  { id: "#e8590c", label: "Orange" }, { id: "#f5a524", label: "Amber" }, { id: "#db2777", label: "Pink" }, { id: "#e0182d", label: "Red" },
  { id: "#7c3aed", label: "Purple" }, { id: "#2563eb", label: "Blue" }, { id: "#1e2a5a", label: "Navy" }, { id: "#0d9488", label: "Teal" },
  { id: "#15803d", label: "Green" }, { id: "#0d0d10", label: "Black" }, { id: "#3f3f46", label: "Graphite" }, { id: "#f4f4f5", label: "White" },
];
export const PANEL_TEXTS: { id: string; label: string }[] = [
  { id: "#ffffff", label: "White" }, { id: "#111114", label: "Black" }, { id: "#ffd21f", label: "Yellow" }, { id: "#ff8fc8", label: "Pink" },
  { id: "#67e8f9", label: "Cyan" }, { id: "#86efac", label: "Mint" }, { id: "#fdba74", label: "Peach" }, { id: "#c4b5fd", label: "Lilac" },
];

// ---------- cleaning ----------
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
const r2 = (n: number) => Math.round(n * 100) / 100;
const KNOWN = new Set(["bg", "text", "tint", "video", "crop", "trim"]);
const CLIP_KNOWN = new Set(["s", "e", "crop"]);

/** A trim, checked: seconds from 0, the end after the start by at least LOOP_MIN. Anything else: no trim (the whole video). */
export function cleanTrim(v: unknown): Trim | null {
  if (!isObj(v)) return null;
  const s = num(v.s), e = num(v.e);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  const a = r2(Math.max(0, Math.min(LOOP_MAX, s))), b = r2(Math.max(0, Math.min(LOOP_MAX, e)));
  return b - a >= LOOP_MIN ? { s: a, e: b } : null;
}
export const cleanTint = (v: unknown): number => { const n = num(v); return Number.isFinite(n) ? Math.round(Math.max(TINT_MIN, Math.min(TINT_MAX, n))) : TINT_DEFAULT; };
const videoId = (v: unknown): string | null => (typeof v === "string" && BG_ID.test(v) && bgDesign(v) === v ? v : null);

/** The known part of one saved look, checked. Anything not understood falls back to the default for that part. */
export function cleanPanelLook(v: unknown): PanelLook {
  if (!isObj(v)) return { ...PANEL_DEFAULT };
  const video = videoId(v.video);
  return {
    bg: p1Color(v.bg), text: p1Color(v.text), tint: cleanTint(v.tint), video,
    crop: video ? cleanCrop(v.crop) : null, trim: video ? cleanTrim(v.trim) : null,
  };
}
export const isDefaultPanel = (l: PanelLook) => !l.bg && !l.text && !l.video && l.tint === TINT_DEFAULT;
export const samePanel = (a: PanelLook, b: PanelLook) => JSON.stringify(panelSaved(a)) === JSON.stringify(panelSaved(b));
/** What is saved for a look: only the parts that differ from the default. */
export function panelSaved(l: PanelLook): Obj {
  const o: Obj = {};
  if (l.bg) o.bg = l.bg;
  if (l.text) o.text = l.text;
  if (l.tint !== TINT_DEFAULT) o.tint = l.tint;
  if (l.video) { o.video = l.video; if (l.crop) o.crop = l.crop; if (l.trim) o.trim = l.trim; }
  return o;
}
/** A newer build's fields on an entry: kept as they were (only small JSON values). */
function unknownOf(v: Obj, known: ReadonlySet<string>): Obj {
  const o: Obj = {};
  for (const [k, x] of Object.entries(v)) if (!known.has(k) && /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(k) && JSON.stringify(x ?? null).length <= 2000) o[k] = x;
  return o;
}

/** Every saved panel look, checked. Ids this build does not know (a newer Master's panels) and fields it does not know are
 *  kept as they were, so saving here never drops them (core/keepunknown.ts). */
export function cleanPanelLooks(v: unknown): Record<string, Obj> {
  const out: Record<string, Obj> = {};
  if (!isObj(v)) return out;
  for (const id of Object.keys(v).filter((k) => PANEL_ID.test(k)).slice(-LOOKS_MAX)) {
    const raw = v[id];
    if (!isObj(raw)) continue;
    const e = { ...unknownOf(raw, KNOWN), ...panelSaved(cleanPanelLook(raw)) };
    if (Object.keys(e).length) out[id] = e;
  }
  return out;
}
/** The look a panel shows. */
export function panelLookOf(looks: unknown, id: string): PanelLook {
  return isObj(looks) && isObj(looks[id]) ? cleanPanelLook(looks[id]) : { ...PANEL_DEFAULT };
}
/** Saving one look onto some panels (Apply to), or null to put them back as they were. Every other panel stays, and so do
 *  the fields this build does not know on the ones changed. */
export function withPanelLooks(looks: unknown, ids: readonly string[], look: PanelLook | null): Record<string, Obj> {
  const all = cleanPanelLooks(looks);
  for (const id of ids) {
    if (!PANEL_ID.test(id)) continue;
    const keep = isObj(all[id]) ? unknownOf(all[id], KNOWN) : {};
    const e = { ...keep, ...(look ? panelSaved(cleanPanelLook(look)) : {}) };
    if (Object.keys(e).length) all[id] = e; else delete all[id];
  }
  return cleanPanelLooks(all);
}

/** The Mac's (or a phone's) main background trims and crops, checked; unknown fields kept. */
export function cleanBgClips(v: unknown, withCropToo = true): Record<string, Obj> {
  const out: Record<string, Obj> = {};
  if (!isObj(v)) return out;
  for (const k of Object.keys(v).filter((x) => BG_ID.test(x)).slice(-LOOKS_MAX)) {
    const raw = v[k];
    if (!isObj(raw)) continue;
    const e: Obj = unknownOf(raw, CLIP_KNOWN);
    const t = cleanTrim(raw);
    if (t) { e.s = t.s; e.e = t.e; }
    const c = withCropToo ? cleanCrop(raw.crop) : null;
    if (c) e.crop = c;
    if (Object.keys(e).length) out[k] = e;
  }
  return out;
}
export function bgClipOf(clips: unknown, bg: string): { trim: Trim | null; crop: BgCrop | null } {
  const e = isObj(clips) && isObj(clips[bg]) ? clips[bg] as Obj : null;
  return { trim: e ? cleanTrim(e) : null, crop: e ? cleanCrop(e.crop) : null };
}
/** Saving one background's trim and crop (null for either clears it). */
export function withBgClip(clips: unknown, bg: string, trim: Trim | null, crop: BgCrop | null, withCropToo = true): Record<string, Obj> {
  const all = cleanBgClips(clips, withCropToo);
  if (!BG_ID.test(bg)) return all;
  const e: Obj = isObj(all[bg]) ? unknownOf(all[bg], CLIP_KNOWN) : {};
  const t = cleanTrim(trim);
  if (t) { e.s = t.s; e.e = t.e; }
  const c = withCropToo ? cleanCrop(crop) : null;
  if (c) e.crop = c;
  if (Object.keys(e).length) all[bg] = e; else delete all[bg];
  return cleanBgClips(all, withCropToo);
}

/** The panel and background parts of a settings patch, checked (master.ts cleanLooks). null puts one back as it was. */
export function cleanPanelPatch(p: Obj): Obj {
  const o: Obj = {};
  for (const k of ["tmPanelLook", "tmPanelLookPhone"]) if (p[k] === null) o[k] = null; else if (isObj(p[k])) o[k] = cleanPanelLooks(p[k]);
  if (p.tmBgClip === null) o.tmBgClip = null; else if (isObj(p.tmBgClip)) o.tmBgClip = cleanBgClips(p.tmBgClip);
  if (p.tmBgClipPhone === null) o.tmBgClipPhone = null; else if (isObj(p.tmBgClipPhone)) o.tmBgClipPhone = cleanBgClips(p.tmBgClipPhone, false);
  return o;
}

// ---------- colours ----------
/** What the panel's colour looks like on the dark surface it sits on, at its tint. */
export function shownBgOf(l: PanelLook, base = PANEL_BASE): string | null {
  return l.bg ? mixHex(base, l.bg, l.tint / 100) : null;
}
/** The text colour drawn: the chosen one, else black or white, whichever reads better on the panel. */
export function textOf(l: PanelLook, base = PANEL_BASE): string | null {
  if (l.text) return l.text;
  const shown = shownBgOf(l, base);
  return shown ? bestInk(shown) : null;
}
/** Text against the panel, as a ratio (21 best, 1 unreadable). null when nothing is set or a video sits behind the words. */
export function panelContrast(l: PanelLook, base = PANEL_BASE): number | null {
  if (l.video) return null;
  const t = textOf(l, base);
  if (!t) return null;
  return Math.round(contrast(t, shownBgOf(l, base) ?? base) * 10) / 10;
}
/** The plain warning under the controls, or null when it reads well. */
export function contrastWarning(l: PanelLook, base = PANEL_BASE): string | null {
  if (l.video && l.text) return "Words over a video can be hard to read. A stronger colour behind them helps.";
  const c = panelContrast(l, base);
  if (c === null || c >= READABLE) return null;
  return `Hard to read: the text stands out only ${c} to 1 (4.5 or more reads well). Try Automatic text or a stronger colour.`;
}

/** One panel's CSS custom properties and paint (views/PanelLooks.tsx puts them on the panel). With a video the colour is a
 *  layer over the video (the video layer draws it), so the panel itself goes see through. */
export function panelPaint(l: PanelLook, base = PANEL_BASE): { bg: string | null; text: string | null; over: string | null } {
  const text = textOf(l, base);
  const a = Math.round(l.tint) / 100;
  if (l.video) return { bg: "transparent", text, over: l.bg ? `color-mix(in srgb, ${l.bg} ${Math.round(a * 70)}%, transparent)` : `rgba(0, 0, 0, ${Math.round(a * 45) / 100})` };
  return { bg: l.bg ? `color-mix(in srgb, ${l.bg} ${Math.round(a * 100)}%, transparent)` : null, text, over: null };
}

/** The CSS for every panel with a look. `where`: the Mac's Tab list (each panel in its Edit mode slot, copies too) or a
 *  phone's page of panels (gos/PhonePages.tsx). Only colours and a few tokens change: nothing moves or lays out again. */
export function panelCss(looks: unknown, where: "mac" | "phone"): string {
  const all = cleanPanelLooks(looks);
  const rules: string[] = [];
  for (const id of Object.keys(all)) {
    const l = cleanPanelLook(all[id]);
    if (isDefaultPanel(l)) continue;
    const p = panelPaint(l);
    const sel = where === "mac"
      ? `.tm-overlay [data-slot="${id}"] > :not(.pv-vid), .tm-overlay [data-slot^="${id}."] > :not(.pv-vid)`
      : `.pp-body[data-kind="${id}"] .pp-inner > :not(.pv-vid)`;
    const decl: string[] = [];
    if (p.text) decl.push(`--k-fg: ${p.text}`, `color: ${p.text}`);
    if (p.bg) decl.push(`background: ${p.bg} !important`, `border-color: color-mix(in srgb, ${p.text ?? "#ffffff"} 20%, transparent) !important`);
    if (p.over) decl.push(`--pv-over: ${p.over}`);
    decl.push("transition: background-color .35s ease, color .35s ease");
    rules.push(`${sel} { ${decl.join("; ")}; }`);
    // The light look turns the whole list inside out (moresettings.css .tm-light); a chosen colour is the colour itself.
    if (where === "mac") rules.push(`.tm-overlay.tm-light [data-slot="${id}"] > :not(.pv-vid), .tm-overlay.tm-light [data-slot^="${id}."] > :not(.pv-vid) { filter: invert(1) hue-rotate(180deg); }`);
  }
  return rules.join("\n");
}

// ---------- trim ----------
/** The window that loops for a video `dur` seconds long: the trim inside the video, else all of it (null: unknown length). */
export function loopWindow(trim: Trim | null, dur: number): Trim | null {
  if (!Number.isFinite(dur) || dur <= 0) return trim;
  if (!trim) return null;
  const s = Math.min(trim.s, Math.max(0, dur - LOOP_MIN)), e = Math.min(trim.e, dur);
  return e - s >= LOOP_MIN ? { s: r2(s), e: r2(e) } : null;
}
/** Where a playing video should be: inside the window it stays, past the end (or before the start) it goes back to the start. */
export function loopAt(t: number, w: Trim | null): number | null {
  if (!w) return null;
  return t < w.s - 0.05 || t >= w.e ? w.s : null;
}
/** A video coming back after a while (core/bgplayhead.ts resume): the same time folded into the loop. */
export function foldInto(t: number, w: Trim | null): number {
  if (!w || !Number.isFinite(t)) return t;
  const len = w.e - w.s;
  return t >= w.s && t < w.e ? t : r2(w.s + (((t - w.s) % len) + len) % len);
}
/** "3.5 s" or "1 min 4 s", for the trim's labels. */
export function secs(n: number): string {
  if (!Number.isFinite(n)) return "0 s";
  if (n < 60) return `${Math.round(n * 10) / 10} s`;
  const m = Math.floor(n / 60), s = Math.round(n - m * 60);
  return s ? `${m} min ${s} s` : `${m} min`;
}

// ---------- the phone ----------
/** "Apply the same to my phone": the Mac's panel looks, background, its crop and its trim, as one settings patch for the
 *  phones. Videos are vault videos every device already holds, so only these few numbers travel. */
export function phonePatch(st: { tmPanelLook?: unknown; tmPanelLookPhone?: unknown; tmBg?: string | null; tmBgCrop?: unknown; tmBgClip?: unknown; tmBgClipPhone?: unknown }): Obj {
  const out: Obj = {};
  // The phone's own looks become the Mac's; panels only the phone knows (a newer build's) keep theirs.
  const mac = cleanPanelLooks(st.tmPanelLook), phone = cleanPanelLooks(st.tmPanelLookPhone);
  const next: Record<string, Obj> = {};
  for (const id of Object.keys(phone)) if (!PANEL_ID.test(id) || PANELS.some((p) => p.id === id)) continue; else next[id] = phone[id];
  Object.assign(next, mac);
  out.tmPanelLookPhone = cleanPanelLooks(next);
  const bg = typeof st.tmBg === "string" ? bgDesign(st.tmBg) : null;
  if (bg && bg === st.tmBg) {
    out.tmBgPhone = bg;
    if (BG_ID.test(bg)) {
      const clip = bgClipOf(st.tmBgClip, bg);
      const crops = isObj(st.tmBgCrop) ? { ...st.tmBgCrop } : {};
      if (clip.crop) crops[bg] = clip.crop; else delete crops[bg];
      out.tmBgCrop = crops;
      out.tmBgClipPhone = withBgClip(st.tmBgClipPhone, bg, clip.trim, null, false);
    }
  }
  return out;
}
