// Master > Settings > AirPods card (the developer, 23 Oct 2026). Kept by the Master app on this Mac
// (Sources/MediaGuard.swift): one switch, off by default. Click only.
import { masterPost, useMasterSettings, type MasterSettings } from "../master";

export function MediaGuardSettings() {
  const st = useMasterSettings() as (MasterSettings & { mediaGuard?: { on: boolean } }) | null;
  const g = st?.mediaGuard;
  const set = (on: boolean) => { if (g && g.on !== on) masterPost({ type: "mediaGuard", on }); };
  return (
    <section className="panel stack" aria-labelledby="mg-h">
      <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <h2 className="h2" id="mg-h">AirPods card</h2>
        {g && <span className={`pill ${g.on ? "good" : "ink"}`}>{g.on ? "On" : "Off"}</span>}
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        When a browser tab takes your AirPods play and pause button and never answers (you hear the error sound), Master gives
        the button back to Spotify by itself and shows a short card saying so. Off by default: "Give AirPods button back to
        Spotify" is always at the bottom of the volume mixer. Master only reads the Mac's media log while this is on.
      </p>
      <div className="tabs" role="radiogroup" aria-label="AirPods button card on or off" style={{ justifySelf: "start" }}>
        <button className="tab" role="radio" aria-checked={!!g?.on} aria-selected={!!g?.on} disabled={!g} onClick={() => set(true)}>On</button>
        <button className="tab" role="radio" aria-checked={!!g && !g.on} aria-selected={!!g && !g.on} disabled={!g} onClick={() => set(false)}>Off</button>
      </div>
    </section>
  );
}
