// The bottom bar of the Master phone design: Today, Meetings, Add, Inbox, More. The same five in the same place on every
// page, each a full fifth of the bar wide and 64 px tall. More wears the logo: it is the door to everything else
// (MasterSheet.tsx). The red light under the page showing is the light under the M in the logo; it slides, nothing else moves.
// It keeps the class names of the old dock (gos-dock), so every screen that makes the dock step aside still does.
import type { ReactNode } from "react";
import markUrl from "../../assets/master/m-112.webp";
import { haptic } from "../bridge";
import { MX } from "./words";

export type BarSpot = "today" | "meetings" | "inbox" | "more";
const SLOT: Record<BarSpot, number> = { today: 0, meetings: 1, inbox: 3, more: 4 };
const sv = { width: 25, height: 25, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export function MasterBar({ at, sheet, waiting, update, onGo, onAdd, onMore }: {
  at: BarSpot; sheet: boolean; waiting: number; update: boolean;
  onGo: (s: "today" | "meetings" | "inbox") => void; onAdd: () => void; onMore: () => void;
}) {
  const spot: BarSpot = sheet ? "more" : at;
  const tab = (id: BarSpot, label: string, icon: ReactNode, act: () => void, extra?: { aria?: string; badge?: ReactNode; expanded?: boolean }) => (
    <button type="button" className={`gos-dock-btn mx-tab${spot === id ? " on" : ""}`} data-spot={id} onClick={act} aria-current={extra?.expanded === undefined && spot === id ? "page" : undefined}
      aria-expanded={extra?.expanded} aria-label={extra?.aria}>
      <span className="mx-tab-i">{icon}{extra?.badge}</span><span className="mx-tab-l">{label}</span>
    </button>
  );
  return (
    <nav className="gos-dock mx-bar" aria-label="Master" data-edge="bottom">
      <span className="mx-light" aria-hidden="true" style={{ transform: `translate3d(${SLOT[spot] * 100}%, 0, 0)` }}><i /></span>
      {tab("today", MX.today, <svg {...sv}><path d="M10 6.5h9.5M10 12h9.5M10 17.5h9.5" /><path d="M4 6.6l1.2 1.2 2.1-2.4M4 12.1l1.2 1.2 2.1-2.4M4 17.6l1.2 1.2 2.1-2.4" /></svg>, () => onGo("today"))}
      {tab("meetings", MX.meetings, <svg {...sv}><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 10h16M8.5 3v3.4M15.5 3v3.4" /></svg>, () => onGo("meetings"))}
      <button type="button" className="mx-add" onPointerDown={() => haptic("press")} onClick={onAdd} aria-label={MX.addLabel}>
        <span className="mx-add-b"><svg {...sv} width={28} height={28} strokeWidth={2.6}><path d="M12 5v14M5 12h14" /></svg></span>
      </button>
      {tab("inbox", MX.inbox, <svg {...sv}><path d="M4 13.5l2.2-7.2a1.5 1.5 0 0 1 1.4-1h8.8a1.5 1.5 0 0 1 1.4 1L20 13.5V18a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18zM4 13.5h4.5l1.2 2h4.6l1.2-2H20" /></svg>, () => onGo("inbox"),
        { aria: waiting ? `${MX.inbox}, ${waiting}` : undefined, badge: waiting > 0 ? <b className="mx-badge num">{waiting > 99 ? "99+" : waiting}</b> : null })}
      {tab("more", MX.more, <img className="mx-mark" src={markUrl} width={30} height={30} alt="" draggable={false} />, onMore,
        { aria: MX.moreLabel, expanded: sheet, badge: update ? <b className="mx-badge dot" /> : null })}
    </nav>
  );
}
