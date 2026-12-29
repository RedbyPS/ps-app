// Master 1.87 (the developer): the island's text colour and effects, in its settings' Look section (views/IslandSettings.tsx) and
// Settings, Dynamic Island. Every choice is saved at once, so the real island changes while the settings stay open; a
// colour dragged on the wheel is saved once it rests (not on every step, so the vault is not written dozens of times).
// The small preview shows the same colours and the same effect drawing (views/LookFx.tsx) on every device, including
// the website and phone where there is no Mac island to look at.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { BOLT_COLOURS, FX_KINDS, TEXT_COLOURS, lookFx, type IslandFx, type LookFxOp } from "../core/lookfx";
import { notchTones, pillTones, textTones } from "../core/islandlook";
import { pillShown, type IslandPrefs } from "../core/island";
import { saveSettings } from "../core/actions";
import { settingsData } from "../core/select";
import { MASTER_MAC, cleanLooks, masterInOverlay, masterPost } from "../master";
import { useVault } from "../ui/kit";
import { sfx } from "../ui/sfx";
import { useLpAsleep } from "../lowpower";
import { FxLayer, SwatchPicker } from "./LookFx";
import { noNotch } from "./IslandLook";

/** One change to the shared colours and effects (core/lookfx.ts): the Mac's Tab list asks the main page, which applies
 *  it to the stored record (src/master.ts cleanLooks), so nothing another build saved there is lost. */
export function saveLookFx(op: LookFxOp) {
  if (MASTER_MAC && masterInOverlay()) { masterPost({ type: "looks", patch: { lookFx: op } }); return; }
  void saveSettings(() => { const o = cleanLooks({ lookFx: op }); return Object.keys(o).length ? o : null; });
}

const REST_MS = 350;

export function IslandFxRows({ prefs }: { prefs: IslandPrefs }) {
  const v = useVault();
  const saved = lookFx(settingsData(v).lookFx);
  const asleep = useLpAsleep("backgrounds");
  const [draft, setDraft] = useState<Partial<IslandFx>>({});
  const pending = useRef<Partial<IslandFx>>({});
  const timer = useRef(0);
  const flush = () => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    pending.current = {};
    if (Object.keys(p).length) saveLookFx({ island: p });
  };
  useEffect(() => () => flush(), []);   // eslint-disable-line react-hooks/exhaustive-deps
  // A field shows the draft until the saved value catches up with it.
  useEffect(() => setDraft((d) => {
    const n = { ...d };
    for (const k of Object.keys(n) as (keyof IslandFx)[]) if (n[k] === saved.island[k] && !(k in pending.current)) delete n[k];
    return Object.keys(n).length === Object.keys(d).length ? d : n;
  }), [saved.island.text, saved.island.fx, saved.island.bolt]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur: IslandFx = { ...saved.island, ...draft };
  const pick = (p: Partial<IslandFx>, rest = false) => {
    setDraft((d) => ({ ...d, ...p }));
    pending.current = { ...pending.current, ...p };
    window.clearTimeout(timer.current);
    if (rest) timer.current = window.setTimeout(flush, REST_MS); else flush();
  };
  const on = prefs.mode !== "off";
  // The preview paints with the same sums as the island: the look in use, then the text colour.
  const pill = prefs.mode === "pill" || noNotch();
  const t = pill ? pillTones(pillShown(prefs)) : notchTones(prefs.notch);
  const bg = pill ? (t as ReturnType<typeof pillTones>).bg : (t as ReturnType<typeof notchTones>).fill ?? "#000000";
  const words = textTones(t, cur.text, bg).fg;
  return (<>
    <div className="ifx-head">
      <span className="tm-isl-l">Text colour and effect<em>Inside the island. Effects pause in Low Power Mode and while it is hidden</em></span>
      <span className={`ifx-prev${pill ? " pill" : ""}`} style={{ background: bg, color: words } as CSSProperties} aria-label="Preview of the island">
        <FxLayer kind={cur.fx} bolt={cur.bolt} moving={!asleep && on} ink={words} />
        <b>Your task in progress</b>
      </span>
    </div>
    <div className="ifx-row">
      <span className="ifx-l">Text colour</span>
      <SwatchPicker label="Island text colour" value={cur.text} presets={TEXT_COLOURS} saved={saved.swatches} auto="Auto"
        onPick={(c) => pick({ text: c }, true)} onSaved={saveLookFx} />
    </div>
    <div className="ifx-row">
      <span className="ifx-l">Effect</span>
      <div className="lfx-row" role="radiogroup" aria-label="Island effect">
        {FX_KINDS.map((k) => (
          <button key={k.id} type="button" role="radio" aria-checked={cur.fx === k.id} className="lfx-auto" disabled={!on}
            onClick={() => { if (cur.fx !== k.id) { sfx.click(); pick({ fx: k.id }); } }}>{k.label}</button>
        ))}
      </div>
    </div>
    {cur.fx === "lightning" && (
      <div className="ifx-row">
        <span className="ifx-l">Lightning colour</span>
        <SwatchPicker label="Island lightning colour" value={cur.bolt} presets={BOLT_COLOURS} saved={saved.swatches}
          onPick={(c) => { if (c) pick({ bolt: c }, true); }} onSaved={saveLookFx} />
      </div>
    )}
  </>);
}
