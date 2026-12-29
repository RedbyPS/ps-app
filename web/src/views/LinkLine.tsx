// Master 1.89 link (the developer, 11 Dec 2026): one quiet line under the day bar of the list, on the Mac's Tab list, the website,
// the iPhone web app and the phone (its top area): when this device last synced and when the other device (the Mac or
// the phone) was last seen syncing. Healthy, it is one muted line and nothing else: no sound, no notification, no card.
// Broken, it says so calmly at once with the action that mends it; after 10 minutes it opens into a card (C2).
// What it shows is decided in core/linkhealth.ts; the engine is core/linkwatch.ts. On the Mac's Tab list the vault is
// on the main page, so the line draws the main page's copy and its button asks the main page.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { vaultStore } from "../core/vault";
import { linkAnnounce, linkWords, type LinkSaid, type LinkWords } from "../core/linkhealth";
import { linkAct, linkMirror, linkStore, type LinkNow } from "../core/linkwatch";
import "./linkline.css";

type W = Window & { webkit?: { messageHandlers?: { ps?: { postMessage(m: string): void } } } };
const inOverlay = () => vaultStore.get().userId === "ps-overlay";
const current = (): LinkNow | null => (inOverlay() ? linkMirror() : linkStore.get());
/** Runs the button where the vault is (the main page), from wherever the line is. */
function act(op: "signin" | "lock") {
  if (inOverlay()) (window as W).webkit?.messageHandlers?.ps?.postMessage(JSON.stringify({ type: "looks", patch: { linkOp: op } }));
  else void linkAct(op);
}

export function LinkLine() {
  const live = useSyncExternalStore(linkStore.subscribe, current, current);
  // "2 min ago" moves on by itself: every 20 s, and every 5 s while something is wrong.
  const [, tick] = useState(0);
  const state = live?.view.state ?? "hidden";
  useEffect(() => {
    if (state === "hidden") return;
    const t = window.setInterval(() => tick((n) => n + 1), state === "ok" ? 20_000 : 5_000);
    return () => window.clearInterval(t);
  }, [state]);
  // The second sentence and the button as last shown: they stay drawn (hidden, out of reach) while the row eases shut,
  // so closing is as smooth as opening instead of the words vanishing first.
  const last = useRef<{ detail: string; action: LinkWords["action"] } | null>(null);
  // What a screen reader hears: only a change of state, never the minutes ticking on (review L9).
  const said = useRef<LinkSaid | null>(null);
  if (!live || state === "hidden") { said.current = null; return null; }
  const v = live.view, w = linkWords(v, Date.now());
  if (!w.line) return null;
  said.current = linkAnnounce(said.current, v, Date.now());
  const broken = state === "broken";
  if (broken) last.current = { detail: live.note || w.detail, action: w.action };
  const more = last.current;
  return (
    <div className={`lnk-wrap lnk-${w.tone}${broken && v.card ? " lnk-card" : ""}`} data-link={state} data-why={v.why || undefined}>
      <span className="lnk-said" role="status" aria-live="polite">{said.current.text}</span>
      <p className="lnk-line">
        <span className="lnk-dot" aria-hidden="true" />
        {/* Keyed by what it says, not by the minutes: only a real change of state fades in. */}
        <span className="lnk-text" key={`${state}:${v.why}`}>{w.line}</span>
      </p>
      <div className="lnk-more" aria-hidden={!broken}>
        <div className="lnk-more-in">
          {more && <>
            <p className="lnk-detail">{more.detail}</p>
            {more.action && <div className="lnk-row">
              <button type="button" className="lnk-go" disabled={live.busy || !broken} tabIndex={broken ? 0 : -1} onClick={() => { if (broken) act(more.action!.id); }}>
                {live.busy && more.action.id === "signin" ? "Signing in" : more.action.label}
              </button>
            </div>}
          </>}
        </div>
      </div>
    </div>
  );
}
