// The old bird turns into the new M, and under it "Vogel is now Master" (core/nameturn.ts has the rule). One short, silent picture over the
// notes: CSS transform and opacity only, once, and the notes under it are there from the first moment. A press anywhere ends it at once.
// Reduce Motion: both pictures still, with an arrow between them. A picture that does not load: the words alone.
import { useEffect, useState } from "react";
import { NAME_WORDS } from "../core/nameturn";
import bird from "../assets/vogel-was.webp";
import mark from "../assets/master-icon.png";
import "./nameturn.css";

export function NameTurn() {
  const [over, setOver] = useState(false), [bad, setBad] = useState(false);
  useEffect(() => {
    if (over) return;
    const end = () => setOver(true);
    window.addEventListener("pointerdown", end, true);   // only looks: the press still does what it was for
    return () => window.removeEventListener("pointerdown", end, true);
  }, [over]);
  return (
    <div className={`nm${over ? " over" : ""}`}>
      {!bad && (
        <div className="nm-pic" aria-hidden="true">
          <i className="nm-ring" />
          <img className="nm-was" src={bird} width={72} height={72} alt="" draggable={false} onError={() => setBad(true)} />
          <svg className="nm-to" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          <img className="nm-is" src={mark} width={72} height={72} alt="" draggable={false} onError={() => setBad(true)} />
        </div>
      )}
      <p className="nm-say">{NAME_WORDS}</p>
    </div>
  );
}
