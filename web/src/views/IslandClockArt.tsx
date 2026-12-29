// Master 1.80 island timers: the 20 designs drawn small for Settings (views/IslandClockSettings.tsx). Pure drawing: the same designs
// ps-mac IslandTimerDock.swift ClockFace draws on the island. No vault, no state.
import * as C from "../core/islandclock";
import "./islandclock.css";

/** One design at one moment: t 0 is the start (a full timer, a stopwatch at 0), 1 the end of its sample. */
export function ClockArt({ k, t }: { k: string; t: number }) {
  const timer = C.TIMERS.some((x) => x.k === k);
  const left = 1 - t, secs = timer ? left * 45 * 60 : t * 3600;
  const C9 = 2 * Math.PI * 9;
  const ring = (f: number, flip = false) => (
    <svg viewBox="0 0 24 24" className="ic-svg" style={flip ? { transform: "scaleX(-1)" } : undefined}>
      <circle cx="12" cy="12" r="9" className="ic-faint" fill="none" strokeWidth="2.6" />
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeDasharray={C9} strokeDashoffset={C9 * (1 - f)} transform="rotate(-90 12 12)" />
    </svg>
  );
  const word = (s: string) => <span className="ic-word num">{s}</span>;
  switch (k) {
    case "ring": return ring(left);
    case "cw": return ring(left, true);
    case "sand": return (
      <svg viewBox="0 0 20 20" className="ic-svg">
        <path d="M5 3h10M5 17h10M6 3c0 4 4 5 4 7s-4 3-4 7M14 3c0 4-4 5-4 7s4 3 4 7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M7 5h6c-.6 2-3 3.2-3 4.2C10 8.2 7.6 7 7 5z" fill="currentColor" style={{ transformOrigin: "10px 9px", transform: `scaleY(${left})` }} />
        <path d="M7 15.6h6c-.5-1.4-2-2.4-3-3.2-1 .8-2.5 1.8-3 3.2z" fill="currentColor" style={{ transformOrigin: "10px 15.6px", transform: `scaleY(${1 - left})` }} />
      </svg>);
    case "text": return word(`${Math.max(0, Math.ceil(secs / 60))}m`);
    case "line": return <span className="ic-line"><i style={{ width: `${left * 100}%` }} /></span>;
    case "bar": return <span className="ic-line ic-bar"><i style={{ width: `${left * 100}%` }} /></span>;
    case "pie": {
      const a = 2 * Math.PI * left, x = 12 + 9 * Math.sin(a), y = 12 - 9 * Math.cos(a);
      return (
        <svg viewBox="0 0 24 24" className="ic-svg">
          <circle cx="12" cy="12" r="10" fill="none" className="ic-faint" strokeWidth="1" />
          {left > 0.999 ? <circle cx="12" cy="12" r="9" fill="currentColor" /> : left > 0.001 && <path d={`M12 12 L12 3 A9 9 0 ${left > 0.5 ? 1 : 0} 1 ${x} ${y} Z`} fill="currentColor" />}
        </svg>);
    }
    case "dot": return (
      <svg viewBox="0 0 24 24" className="ic-svg"><circle cx="12" cy="12" r="10" fill="none" className="ic-faint" strokeWidth="1" /><circle cx="12" cy="12" r={Math.max(1, 9 * Math.sqrt(left))} fill="currentColor" /></svg>);
    case "battery": {
      const bars = Math.ceil(left * 5);
      return (
        <svg viewBox="0 0 28 16" className="ic-svg ic-wide">
          <rect x="1" y="2" width="23" height="12" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <rect x="25" y="6" width="2" height="4" rx="1" fill="currentColor" />
          {[0, 1, 2, 3, 4].map((i) => <rect key={i} x={3 + i * 4.2} y="4" width="3.4" height="8" rx="1" fill="currentColor" opacity={i < bars ? 1 : 0.15} />)}
        </svg>);
    }
    case "candle": {
      const h = 3 + 14 * left;
      return (
        <svg viewBox="0 0 24 24" className="ic-svg">
          <rect x="9" y={22 - h} width="6" height={h} rx="1.5" fill="currentColor" />
          {left > 0 && <ellipse cx="12" cy={22 - h - 3} rx="2" ry="3" className="ic-flame" />}
        </svg>);
    }
    case "digits": return word(C.digits(secs * 1000));
    case "words": return word(C.spentShort(secs * 1000));
    case "sweep": return (
      <svg viewBox="0 0 24 24" className="ic-svg">
        <circle cx="12" cy="13" r="9" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <rect x="10" y="1" width="4" height="1.6" rx=".8" fill="currentColor" />
        <line x1="12" y1="13" x2="12" y2="9" stroke="currentColor" strokeWidth="1.5" opacity=".6" transform={`rotate(${(secs / 3600) * 360} 12 13)`} />
        <line x1="12" y1="13" x2="12" y2="5.5" stroke="currentColor" strokeWidth="1.1" transform={`rotate(${(secs / 60) * 360} 12 13)`} />
        <circle cx="12" cy="13" r="1.3" fill="currentColor" />
      </svg>);
    case "orbit": return (
      <svg viewBox="0 0 24 24" className="ic-svg">
        <circle cx="12" cy="12" r="9" fill="none" className="ic-faint" strokeWidth="1" />
        <circle cx="12" cy="3.6" r="2.4" fill="currentColor" transform={`rotate(${(secs / 60) * 360} 12 12)`} />
        <text x="12" y="15.2" textAnchor="middle" fontSize="8.5" fontWeight="800" fill="currentColor">{Math.floor(secs / 60)}</text>
      </svg>);
    case "fill": return ring((secs % 3600) / 3600);
    case "pulse": {
      const beat = Math.floor(secs) % 2 === 0;
      return <span className="ic-pulse"><i className={beat ? "on" : ""} />{word(C.spentShort(secs * 1000))}</span>;
    }
    case "ticks": {
      const lit = Math.floor((secs % 3600) / 300) + 1;
      return (
        <svg viewBox="0 0 24 24" className="ic-svg">
          {Array.from({ length: 12 }, (_, i) => <line key={i} x1="12" y1="2.5" x2="12" y2="6.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity={i < lit ? 1 : 0.18} transform={`rotate(${i * 30} 12 12)`} />)}
        </svg>);
    }
    case "stack": {
      const n = Math.floor((secs % 3600) / 600) + 1;
      return (
        <svg viewBox="0 0 24 24" className="ic-svg">
          {Array.from({ length: 6 }, (_, i) => <rect key={i} x="6" y={20 - i * 3.4} width="12" height="2.6" rx="1" fill="currentColor" opacity={i < n ? 1 : 0.14} />)}
        </svg>);
    }
    case "flip": {
      const mm = String(Math.floor(secs / 60) % 100).padStart(2, "0");
      return <span className="ic-flip">{mm.split("").map((d, i) => <b key={i + d} className="num">{d}</b>)}</span>;
    }
    case "comet": return (
      <svg viewBox="0 0 24 24" className="ic-svg">
        <defs><linearGradient id="ic-comet" x1="0" x2="1"><stop offset="0" stopColor="currentColor" stopOpacity="0" /><stop offset="1" stopColor="currentColor" /></linearGradient></defs>
        <circle cx="12" cy="12" r="9" fill="none" className="ic-faint" strokeWidth="1" />
        <path d="M12 3 A9 9 0 0 1 20.6 9.2" fill="none" stroke="url(#ic-comet)" strokeWidth="3" strokeLinecap="round" transform={`rotate(${(secs / 10) * 360} 12 12)`} />
      </svg>);
    default: return ring(left);
  }
}

