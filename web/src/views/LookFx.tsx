// Master 1.87 (the developer): the one web drawing of the new effects (core/lookfx.ts) and the one colour picker with saved colours,
// shared by the Routines widget and the Dynamic Island's settings. The Mac island draws the same effects natively
// (ps-mac IslandFx.swift) from the same numbers.
//  - Rain and Snow are the Tab list's own rain (views/Rain.tsx, Canvas 2D) tuned to a small surface (core/lookfx.ts
//    fxTune): at most 28 drops and 30 frames a second, clipped to the surface's own shape by its parent (overflow
//    hidden, its border radius).
//  - Lightning is the Overdue card's bolts (views/overduelook.css): three paths flashing on a CSS animation of opacity
//    only, in the lightning colour, no frame loop at all.
// Nothing is drawn and no frame runs unless `moving` (the surface shows, the page is visible, Low Power Mode has not put
// the backgrounds to sleep) and Reduce motion is off.
import { useState, type CSSProperties } from "react";
import { BOLT_PATHS, FX_FRAME_MS, FX_RAIN, FX_SNOW, SWATCH_MAX, fxTune, swatchId, type FxKind, type LookFxOp, type Swatch } from "../core/lookfx";
import { Rain } from "./Rain";
import { ColorWheel } from "./ColorWheel";
import { sfx } from "../ui/sfx";
import "./lookfx.css";

export function FxLayer({ kind, bolt, moving, ink }: { kind: FxKind; bolt: string; moving: boolean; ink?: string }) {
  if (kind === "none" || !moving) return null;
  const style = { "--fx-bolt": bolt, ...(ink ? { "--k-fg": ink } : {}) } as CSSProperties;
  return (
    <span className={`lfx lfx-${kind}`} style={style} aria-hidden="true" data-fx={kind}>
      {kind === "lightning"
        ? <svg className="lfx-bolts" viewBox="0 0 100 40" preserveAspectRatio="none">{BOLT_PATHS.map((d) => <path key={d} d={d} />)}</svg>
        : <Rain kind={kind === "rain" ? FX_RAIN : FX_SNOW} amount={50} standalone tune={fxTune} frameMs={FX_FRAME_MS} />}
    </span>
  );
}

/** One colour row: Auto (when offered), the presets, the saved colours (each with its own remove button), and Custom,
 *  which opens the colour wheel; a custom colour is saved for every picker with Save colour. */
export function SwatchPicker({ label, value, presets, saved, auto, onPick, onSaved }: {
  label: string; value: string | null; presets: { id: string; label: string }[]; saved: Swatch[];
  /** The Auto choice's words (null value), or none for a row that always has a colour. */
  auto?: string;
  onPick: (c: string | null) => void;
  /** Saves or removes a colour in the shared store (core/lookfx.ts). */
  onSaved: (op: LookFxOp) => void;
}) {
  const [wheel, setWheel] = useState(false);
  const [draft, setDraft] = useState(value ?? "#ff7a9c");
  const lower = value?.toLowerCase() ?? null;
  const known = !!lower && (presets.some((p) => p.id.toLowerCase() === lower) || saved.some((s) => s.c === lower));
  const full = saved.length >= SWATCH_MAX;
  const draftSaved = saved.some((s) => s.c === draft.toLowerCase());
  return (
    <div className="lfx-pick">
      <div className="lfx-row" role="radiogroup" aria-label={label}>
        {auto && <button type="button" role="radio" aria-checked={value === null} className="lfx-auto" onClick={() => { sfx.click(); setWheel(false); onPick(null); }}>{auto}</button>}
        {presets.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={lower === p.id.toLowerCase()} className="lfx-sw" title={p.label} aria-label={p.label}
            style={{ background: p.id }} onClick={() => { sfx.click(); setWheel(false); onPick(p.id); }} />
        ))}
        {saved.map((s) => (
          <span key={s.id} className="lfx-saved">
            <button type="button" role="radio" aria-checked={lower === s.c} className="lfx-sw" title={`Saved colour ${s.c}`} aria-label={`Saved colour ${s.c}`}
              style={{ background: s.c }} onClick={() => { sfx.click(); setWheel(false); onPick(s.c); }} />
            <button type="button" className="lfx-rm" title="Remove this saved colour" aria-label={`Remove saved colour ${s.c}`}
              onClick={() => { sfx.click(); onSaved({ removeSwatch: s.id }); }}>×</button>
          </span>
        ))}
        <button type="button" className={`lfx-custom${value && !known ? " on" : ""}`} aria-expanded={wheel}
          style={value && !known ? { "--lfx-c": value } as CSSProperties : undefined}
          onClick={() => { sfx.click(); setDraft(value ?? draft); setWheel((w) => !w); }}>Custom</button>
      </div>
      {wheel && (
        <div className="lfx-wheel">
          <ColorWheel label={label} value={draft} onChange={(c) => { setDraft(c); onPick(c.toLowerCase()); }} />
          <button type="button" className="lfx-save" disabled={full || draftSaved}
            title={full ? `Holds ${SWATCH_MAX} colours. Remove one to save another.` : undefined}
            onClick={() => { sfx.click(); onSaved({ addSwatch: draft.toLowerCase(), id: swatchId() }); }}>
            {draftSaved ? "Saved" : "Save colour"}
          </button>
        </div>
      )}
    </div>
  );
}
