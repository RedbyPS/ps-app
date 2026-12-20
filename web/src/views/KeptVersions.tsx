// 1.93 Grace: Settings, Sync and account, Kept versions (design section 3, R5, R8; words: core/keptwords.ts, approved v4).
// One web screen for the Mac (in the Tab list, through core/keptbridge.ts), GrapheneOS, the website and iPhone web. Passive:
// it shows plain text projections only, mounts nothing from a record, fetches nothing, and forgets everything when it closes
// or the vault locks.
import { useCallback, useEffect, useRef, useState } from "react";
import { KW, REUSED } from "../core/keptwords";
import { keptApi } from "../core/keptbridge";
import type { KeptAction, KeptRowView } from "../core/vault";
import { uid } from "../core/model";
import { useVault } from "../ui/kit";
import { actionsFor } from "../core/keptactions";

const whyLine = (r: KeptRowView) => r.src === "server" ? KW.whyServer : r.why === "deleted-there" ? KW.whyDeletedThere : r.why === "parked" ? KW.whyParked : r.why === "not-adopted" ? KW.whyNotAdopted : KW.whySuperseded;
const when = (at: number) => at ? new Date(at).toLocaleString() : "";

const stateLine = (r: KeptRowView) => r.current.state === "deleted" ? KW.deletedNow : r.current.state === "missing" ? KW.notOnDevice : r.current.state === "unreadable" ? KW.cannotOpen : null;

function Lines({ lines }: { lines: KeptRowView["preview"] }) {
  return (
    <ul className="small" style={{ margin: "4px 0", paddingLeft: 16 }}>
      {lines.map((l, i) => <li key={i}><span className="muted">{l.label}</span>{l.label ? " " : ""}{l.hidden ? <i className="muted">{KW.hidden}</i> : l.value}</li>)}
    </ul>
  );
}

function Item({ r, onDone }: { r: KeptRowView; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const copyId = useRef(uid());   // one id for this dialog: a second click or a retry never makes two copies
  const a = actionsFor(r);
  const act = useCallback(async (action: KeptAction) => {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      const res = await keptApi.act(r.key, action, r.expect, action === "copy" ? copyId.current : undefined);
      if (res === "done") { setSure(false); onDone(); return; }
      setMsg(res === "stale" ? KW.stale : res === "connect" ? KW.connect : KW.noAccess);
    } catch { setMsg(REUSED.tryAgain); }
    finally { setBusy(false); }
  }, [busy, r, onDone]);
  return (
    <div className="gs-set" style={{ padding: "8px 0", borderTop: "1px solid var(--line, rgba(127,127,127,.2))" }}>
      <div className="gs-set-row" onClick={() => setOpen((o) => !o)} style={{ cursor: "pointer" }}>
        <div className="gs-set-t">
          <b>{r.readable ? (r.title || r.kind || "") : KW.cannotOpen}</b>
          <span>{whyLine(r)}{r.at ? ` · ${when(r.at)}` : ""}</span>
        </div>
      </div>
      {open && (
        <div className="gs-set-body" style={{ display: "grid", gap: 6 }}>
          <div><b className="small">{KW.keptLabel}</b>{r.readable ? <Lines lines={r.preview} /> : <div className="small muted">{KW.cannotOpen}</div>}</div>
          {r.hasFile && <div className="small muted">{KW.noAttachment}</div>}
          <div>
            <b className="small">{r.current.confirmed ? KW.currentLabel : KW.lastKnown}</b>
            {stateLine(r) ? <div className="small muted">{stateLine(r)}</div> : <Lines lines={r.current.preview} />}
          </div>
          {a.readOnly && <div className="small muted">{KW.readOnly}</div>}
          {r.ws && (a.putBack || a.copy || a.deleteAgain) && <div className="small muted">{KW.shared}</div>}
          <div className="row wrap-ok" style={{ gap: 6 }}>
            {a.putBack && <button type="button" className="btn ghost" disabled={busy} onClick={() => void act("putback")}>{KW.putBack}</button>}
            {a.copy && <button type="button" className="btn ghost" disabled={busy} onClick={() => void act("copy")}>{KW.copy}</button>}
            {a.deleteAgain && <button type="button" className="btn ghost" disabled={busy} onClick={() => void act("delete")}>{KW.deleteAgain}</button>}
            {a.keep && <button type="button" className="btn ghost" disabled={busy} onClick={() => void act("keep")}>{KW.keepCurrent}</button>}
            {a.remove && !sure && <button type="button" className="btn ghost" disabled={busy} onClick={() => setSure(true)}>{KW.remove}</button>}
          </div>
          {a.removeLine && <div className="small muted">{a.removeLine}</div>}
          {sure && (
            <div className="banner" role="alertdialog">
              <span>{KW.removeConfirm}</span>
              <button type="button" className="btn ghost" disabled={busy} onClick={() => void act("remove")}>{KW.remove}</button>
              <button type="button" className="btn ghost" autoFocus onClick={() => setSure(false)}>{REUSED.cancel}</button>
            </div>
          )}
          {msg && <div className="small" role="alert">{msg}</div>}
        </div>
      )}
    </div>
  );
}

/** The screen's body (Settings row "Kept versions"). */
export function KeptVersionsBody() {
  const v = useVault();
  const [rows, setRows] = useState<KeptRowView[] | null>(null);
  const [err, setErr] = useState(false);
  const unlocked = v.status === "unlocked";
  const load = useCallback(() => {
    setErr(false);
    keptApi.list().then((r) => setRows(r), () => { setRows([]); setErr(true); });
  }, []);
  useEffect(() => { if (unlocked) load(); else setRows(null); return () => setRows(null); }, [unlocked, v.userId, load]);   // dropped on lock and close
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setRows(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  if (!unlocked) return null;
  return (
    <div style={{ display: "grid", gap: 4 }}>
      {err && <div className="small" role="alert">{REUSED.tryAgain}</div>}
      {rows && !rows.length && !err && <div className="small muted">{REUSED.empty}</div>}
      {rows?.map((r) => <Item key={r.key} r={r} onDone={load} />)}
    </div>
  );
}
