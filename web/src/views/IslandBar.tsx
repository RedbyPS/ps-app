// Master 1.80 the island's grey bar in Settings (core/islandbar.ts, ps-mac IslandGhostBar.swift). Two rows, Master only:
//  - while the island is off: "The island is off" with Turn on, the easy way back after Turn off and hide the bar. It asks
//    the Mac ({type:"island:turnOn"}), which plays the bar's animation and sound and turns it on in the mode it last had;
//  - Position: when the grey bar shows while the island is off (In the Tab list, Always faint, Hidden). Sent through the
//    Mac ({type:"island:bar"}), which hands it to the main window like the bar's own menu, so every page saves it the same
//    way (src/island.ts islandMessage).
import { useEffect, useState } from "react";
import { MASTER_MAC, masterPost } from "../master";
import { sfx } from "../ui/sfx";
import { useVault } from "../ui/kit";
import { settingsData } from "../core/select";
import { BAR_LABELS, BAR_SHOWS, islandBarPrefs, type BarShow } from "../core/islandbar";
import "./islandbar.css";

/** While the island is off: says so, with Turn on. Nothing otherwise. */
export function IslandOffRow({ off }: { off: boolean }) {
  const [asked, setAsked] = useState(false);
  useEffect(() => { if (!off) setAsked(false); }, [off]);
  // No answer (an older Mac app, a locked vault): the button works again after a few seconds.
  useEffect(() => { if (!asked) return; const t = window.setTimeout(() => setAsked(false), 4000); return () => window.clearTimeout(t); }, [asked]);
  if (!MASTER_MAC || !off) return null;
  return (
    <div className="isl-away ibar-off" role="status">
      <span className="tm-isl-l">The island is off<em>Its grey bar stays where it was, so you can turn it back on there too</em></span>
      <button type="button" className="isl-away-btn" disabled={asked}
        onClick={() => { sfx.click(); setAsked(true); masterPost({ type: "island:turnOn" }); }}>Turn on</button>
    </div>
  );
}

/** When the grey bar shows while the island is off or hidden. Shows the choice at once and waits for the vault. */
export function IslandBarRow() {
  const saved = islandBarPrefs(settingsData(useVault()).islandBar).show;
  const [want, setWant] = useState<BarShow | null>(null);
  useEffect(() => { if (want === saved) setWant(null); }, [want, saved]);
  if (!MASTER_MAC) return null;
  const v = want ?? saved;
  return (
    <div className="ih-row ibar-row" role="radiogroup" aria-label="When the grey bar shows while the island is off">
      <span className="ih-l">Grey bar while the island is off<em>Right click it to turn the island on or off</em></span>
      <div className="ih-chips">
        {BAR_SHOWS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={c === v} className={`ih-chip${c === v ? " sel" : ""}`}
            onClick={() => { if (c === v) return; sfx.click(); setWant(c); masterPost({ type: "island:bar", show: c }); }}>{BAR_LABELS[c]}</button>
        ))}
      </div>
    </div>
  );
}
