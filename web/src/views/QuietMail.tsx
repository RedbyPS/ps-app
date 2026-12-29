// Master 1.89 human or automated (core/mailkind.ts): the quieter list at the foot of the email panel, on the Mac's Tab list,
// the website and the phone. Emails a machine sent (auto replies, out of office, newsletters, notifications) sit here,
// folded away until the person opens it: no pop up, no sound, not counted on the island, not in the follow up radar.
// Its switch ("Automated" and how many) sits in the panel's footer, beside Dismiss all: always in view, no extra height.
// Opened, the rows unfold at the end of the panel's own list and the list follows them into view.
// "This is a person" moves a row back up with one click and remembers the sender (with a short Undo); Done and Clear
// take rows away. Nothing here changes anything in Gmail or Instantly.
// Motion: the list opens and closes with the shared Collapse (a grid row from 0fr to 1fr, nothing measured), and a row
// that moves between the two lists folds out of one and into the other instead of jumping (useMailMotion below).
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import "./quietmail.css";
import { Chevron, Collapse } from "./Accordion";
import { KIND_WORDS } from "../core/mailkind";
import { firstSentences } from "../core/mail";
import type { MailRow } from "../core/overlaymail";
import { sfx } from "../ui/sfx";

/** How long a row takes to leave a list or to arrive in one (quietmail.css mk-out and mk-in are the same). */
export const MOVE_MS = 300;
const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Rows on their way. A row that left `rows` stays for the length of its way out when `stays` says the move is worth
 * showing (it went to the other list), marked in `out`; a row new to the list is marked in `fresh` so it eases in. The
 * first render marks nothing. With Reduce Motion nothing stays and nothing is marked.
 */
export function useMailMotion<T extends { cardId: string }>(rows: readonly T[], stays: (r: T) => boolean, listEl: RefObject<HTMLElement | null>):
  { rows: T[]; out: ReadonlySet<string>; fresh: ReadonlySet<string> } {
  const prev = useRef<readonly T[] | null>(null);
  const test = useRef(stays);
  test.current = stays;
  const [ghosts, setGhosts] = useState<{ row: T; after: string | null; until: number }[]>([]);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const key = rows.map((r) => r.cardId).join("|");
  useLayoutEffect(() => {
    const was = prev.current;
    prev.current = rows;
    if (!was || calm()) return;
    const now = new Set(rows.map((r) => r.cardId)), before = new Set(was.map((r) => r.cardId));
    const left = was.map((row, i) => ({ row, after: i ? was[i - 1].cardId : null, until: Date.now() + MOVE_MS })).filter((g) => !now.has(g.row.cardId) && test.current(g.row));
    const came = rows.filter((r) => !before.has(r.cardId)).map((r) => r.cardId);
    if (left.length || ghosts.some((g) => now.has(g.row.cardId))) setGhosts((g) => [...g.filter((x) => !now.has(x.row.cardId)), ...left]);
    if (came.length) setFresh((f) => new Set([...f, ...came]));
  }, [key]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ghosts.length) return;
    const t = window.setTimeout(() => setGhosts((g) => g.filter((x) => x.until > Date.now())), Math.max(20, Math.min(...ghosts.map((g) => g.until)) - Date.now() + 20));
    return () => clearTimeout(t);
  }, [ghosts]);
  useEffect(() => {
    if (!fresh.size) return;
    const t = window.setTimeout(() => setFresh(new Set()), MOVE_MS + 120);
    return () => clearTimeout(t);
  }, [fresh]);
  // A row folds from, or to, its own size. What it needs for that (its height, its top padding with its hairline, the
  // hairline's colour) is read from the row as a plain row and put on it before the first painted frame, and its move is
  // started on the page's clock at that same moment: a row leaving one list and the row arriving in the other move as
  // one (quietmail.css mk-out and mk-in). A leaving row was a plain row a moment ago, so what was read then is used; an
  // arriving row is read with its move taken off for those few lines.
  const sizes = useRef(new Map<string, { h: number; pt: number; line: string }>());
  useLayoutEffect(() => {
    const root = listEl.current;
    if (!root) return;
    const start = document.timeline.currentTime;
    const read = (el: HTMLElement) => {
      const cs = getComputedStyle(el), line = parseFloat(cs.borderTopWidth) || 0;
      // The height to a fraction of a pixel (a row is rarely a whole number tall, and a rounded one would nudge the panel).
      return { h: el.getBoundingClientRect().height, pt: (parseFloat(cs.paddingTop) || 0) + line, line: line > 0 ? cs.borderTopColor : "transparent" };
    };
    root.querySelectorAll<HTMLElement>("li[data-card]").forEach((el) => {
      const id = el.dataset.card || "";
      const move = el.classList.contains("mk-out") ? "mk-out" : el.classList.contains("mk-in") ? "mk-in" : null;
      if (!move) {
        if (el.style.getPropertyValue("--mk-h")) for (const k of ["--mk-h", "--mk-pt", "--mk-line"]) el.style.removeProperty(k);
        sizes.current.set(id, read(el));
        return;
      }
      if (el.style.getPropertyValue("--mk-h")) return;
      let m = move === "mk-out" ? sizes.current.get(id) : undefined;
      if (!m) { el.classList.remove(move); m = read(el); el.classList.add(move); }
      el.style.setProperty("--mk-h", `${m.h}px`); el.style.setProperty("--mk-pt", `${m.pt}px`); el.style.setProperty("--mk-line", m.line);
      if (start !== null) for (const a of el.getAnimations()) a.startTime = start;
    });
  });
  const out = new Set(ghosts.map((g) => g.row.cardId));
  if (!ghosts.length) return { rows: [...rows], out, fresh };
  const merged = [...rows];
  for (const g of ghosts) {
    if (merged.some((r) => r.cardId === g.row.cardId)) { out.delete(g.row.cardId); continue; }
    const i = g.after === null ? -1 : merged.findIndex((r) => r.cardId === g.after);
    merged.splice(g.after === null ? 0 : i < 0 ? merged.length : i + 1, 0, g.row);
  }
  return { rows: merged, out, fresh };
}

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
/** Open or folded stays as the person left it while the page lives (the panel is drawn afresh each time the Tab list
 *  shows). One small store, because the switch sits in the panel's footer and the rows at the end of its list. */
let openNow = false;
const openSubs = new Set<() => void>();
const quietOpen = {
  get: () => openNow,
  set(v: boolean) { if (v !== openNow) { openNow = v; openSubs.forEach((f) => f()); } },
  subscribe(f: () => void) { openSubs.add(f); return () => { openSubs.delete(f); }; },
};
const UNDO_MS = 8000;
const LIST_ID = "mk-quiet-list";

/** The switch: "Automated", how many, and a chevron. In the panel's footer it is always in view and costs no height. */
export function QuietToggle({ total }: { total: number }) {
  const open = useSyncExternalStore(quietOpen.subscribe, quietOpen.get);
  if (!total && !open) return null;
  return (
    <button type="button" className={`mk-quiet-t${open ? " mk-open" : ""}`} aria-expanded={open} aria-controls={LIST_ID} title={KIND_WORDS.sectionTip}
      onClick={() => { sfx.click(); quietOpen.set(!open); }}>
      <Chevron open={open} size={14} />
      <span>{KIND_WORDS.section}</span><em className="num"> · {total}</em>
    </button>
  );
}

/** While the list opens, the panel's own scroller follows it, so the first quiet row comes into view as it unfolds.
 *  Where the panel does not scroll by itself (the phone), the page is asked to bring it into view once it is open. */
function follow(el: HTMLElement) {
  const scroller = el.closest<HTMLElement>(".tm-mail-list");
  const end = performance.now() + 420;
  const step = () => {
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) {
      const want = Math.min(scroller.scrollHeight - scroller.clientHeight, el.offsetTop - scroller.offsetTop);
      const left = want - scroller.scrollTop;
      scroller.scrollTop += Math.abs(left) < 1 || performance.now() >= end ? left : left * 0.24;
    }
    if (performance.now() < end) requestAnimationFrame(step);
    else if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 1) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  requestAnimationFrame(step);
}

export function QuietMail({ rows, total, onPerson, onDone, onClear, inList }: {
  rows: MailRow[]; total: number;
  /** Drawn as the last item of the panel's own list (its switch is then in the panel's footer): both lists scroll as one,
   *  and neither can squeeze the other away. Without it (nothing else in the panel) it is a section with its own switch. */
  inList?: boolean;
  /** "This is a person" (true) or its Undo (false) for that sender. */
  onPerson: (from: string, person: boolean) => void;
  onDone: (row: MailRow) => void;
  onClear: () => void;
}) {
  const open = useSyncExternalStore(quietOpen.subscribe, quietOpen.get);
  const listEl = useRef<HTMLUListElement>(null);
  const boxEl = useRef<HTMLElement | null>(null);
  const m = useMailMotion(rows, () => true, listEl);
  const [moved, setMoved] = useState<{ who: string; from: string } | null>(null);
  useEffect(() => {
    if (!moved) return;
    const t = window.setTimeout(() => setMoved(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [moved]);
  const was = useRef(open);
  useEffect(() => {
    const opened = open && !was.current;
    was.current = open;
    if (!opened || !boxEl.current) return;
    if (calm()) boxEl.current.scrollIntoView({ block: "nearest" }); else follow(boxEl.current);
  }, [open]);
  // Nothing left in it (and no Undo waiting): it folds itself away, and its switch goes with it.
  useEffect(() => { if (open && !rows.length && !m.rows.length && !moved) quietOpen.set(false); }, [open, rows.length, m.rows.length, moved]);
  if (!m.rows.length && !moved && !open) return null;
  const body = (
    <>
      {!inList && (
        <div className="mk-quiet-h">
          <QuietToggle total={total} />
        </div>
      )}
      {moved && (
        <span className="mk-quiet-m" role="status">{KIND_WORDS.moved(moved.who)}
          <button type="button" className="tm-mail-undo" onClick={() => { sfx.click(); onPerson(moved.from, false); setMoved(null); }}>{KIND_WORDS.undo}</button>
        </span>
      )}
      <Collapse open={open} id={LIST_ID}>
        <div className="mk-quiet-cap">
          <span>{KIND_WORDS.section}</span>
          {rows.length > 0 && <button type="button" className="mk-quiet-c" title={KIND_WORDS.clearTip} onClick={() => { sfx.click(); onClear(); }}>{KIND_WORDS.clear}</button>}
        </div>
        <ul className="mk-quiet-list" ref={listEl}>
          {m.rows.map((r) => {
            const leaving = m.out.has(r.cardId);
            return (
              <li key={r.cardId} data-card={r.cardId} className={`${leaving ? "mk-out" : ""}${m.fresh.has(r.cardId) ? " mk-in" : ""}`} aria-hidden={leaving || undefined}
                title={r.by ? KIND_WORDS.by(r.by) : undefined}>
                <span className="tm-mail-who">{r.who}{r.company && <em> · {r.company}</em>}{r.via === "instantly" && <em className="tm-mail-via"> · Instantly</em>}</span>
                <span className="tm-mail-t num" title={new Date(r.at).toLocaleString()}>{ago(r.at)}</span>
                <span className="tm-mail-s">{r.subject || "(no subject)"}</span>
                {r.preview && <span className="tm-mail-p">{firstSentences(r.preview, 2)}</span>}
                <span className="tm-mail-a">
                  {r.from && <button type="button" className="tm-mail-done mk-person" title={KIND_WORDS.personTip} disabled={leaving}
                    onClick={() => { sfx.click(); setMoved({ who: r.who, from: r.from! }); onPerson(r.from!, true); }}>{KIND_WORDS.person}</button>}
                  <a className="tm-mail-done" href={r.url} target="_blank" rel="noopener noreferrer">Open</a>
                  <button type="button" className="tm-mail-done" disabled={leaving} onClick={() => { sfx.click(); onDone(r); }}>Done</button>
                </span>
              </li>
            );
          })}
        </ul>
      </Collapse>
    </>
  );
  return inList
    ? <li ref={(e) => { boxEl.current = e; }} className={`mk-quiet mk-quiet-li${open ? " mk-open" : ""}${moved ? " said" : ""}`} aria-label={KIND_WORDS.section}>{body}</li>
    : <section ref={(e) => { boxEl.current = e; }} className={`mk-quiet${open ? " mk-open" : ""}`} aria-label={KIND_WORDS.section}>{body}</section>;
}
