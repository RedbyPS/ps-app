// Master > Settings > Force Touch middle click (the developer, 31 Oct 2026): a firm trackpad press on a link in a browser opens it
// in a new background tab. On by default for everyone (the developer, 16 Nov 2026); an explicit off stays off.
// Master 1.90 (the developer, 14 Dec 2026): it runs inside Master itself (ps-mac MiddleClick*.swift) under Master's own Accessibility
// permission, so there is one Master setting and no separate middle click app or permission. The permission button is
// Master's existing shortcut (tab:permission): it only opens the page, never prompts. A helper based Master (1.89 and older)
// still gets the helper card (src/core/middleclick.ts decides; contract in the v190 interface.md). Master never changes a
// system setting: it says what to switch and opens the right page.
import { masterPost, useMasterSettings, type MasterSettings } from "../master";
import { appName, macListHint } from "../core/appname";
import { middleClickView, type McView } from "../core/middleclick";

export function MiddleClickSettings() {
  const st = useMasterSettings() as (MasterSettings & { middleClick?: unknown }) | null;
  const view = middleClickView(st?.middleClick, !!st);
  if (view?.kind === "hidden") return null;
  const m = view;
  const set = (on: boolean) => { if (m && m.on !== on) masterPost({ type: "middleClick", op: "set", on }); };
  return (
    <section className="panel stack" aria-labelledby="mc-h">
      <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <h2 className="h2" id="mc-h">Force Touch middle click</h2>
        {m && <span className={`pill ${m.tone}`}>{m.pill}</span>}
      </div>
      {m?.kind === "inProcess" && <InProcessAbout pane={m.pane} />}
      {m?.kind === "legacy" && <LegacyAbout />}
      <div className="tabs" role="radiogroup" aria-label="Force Touch middle click on or off" style={{ justifySelf: "start" }}>
        <button className="tab" role="radio" aria-checked={!!m?.on} aria-selected={!!m?.on} disabled={!m} onClick={() => set(true)}>On</button>
        <button className="tab" role="radio" aria-checked={!!m && !m.on} aria-selected={!!m && !m.on} disabled={!m} onClick={() => set(false)}>Off</button>
      </div>
      {m?.kind === "inProcess" && <InProcessState m={m} />}
      {m?.kind === "legacy" && <LegacyState m={m} />}
    </section>
  );
}

type InProc = Extract<McView, { kind: "inProcess" }>;
type Legacy = Extract<McView, { kind: "legacy" }>;

function InProcessAbout({ pane }: { pane: string }) {
  const ps = appName();
  return (
    <p className="muted small" style={{ margin: 0 }}>
      Press a link on the trackpad, then keep pressing until you feel a second, deeper click: the link opens in a new
      background tab, and a firm press on a browser tab closes it. This works in regular browser windows in Safari, Chrome,
      Brave, Arc, Firefox and Edge; everywhere else the trackpad is left alone. It runs inside {ps} and uses {ps}'s own
      {" "}{pane} permission, the same one Tab over other apps uses. It never connects to the internet and steps aside
      while 1Password or Signal is in front.
    </p>
  );
}

function InProcessState({ m }: { m: InProc }) {
  const ps = appName();
  return (
    <>
      {m.on && m.status === "needsPermission" && (
        <div className="stack tight">
          <p className="small" style={{ margin: 0 }}>
            One step left: switch on {ps}{macListHint()} in System Settings › Privacy &amp; Security › {m.pane}. This is
            {" "}{ps}'s own entry, not a separate one for middle click. Middle click starts by itself once it is on.
          </p>
          <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => masterPost({ type: "tab:permission" })}>
            Open Privacy &amp; Security
          </button>
        </div>
      )}
      {m.status === "conflict" && m.conflict === "standalone" && (
        <p className="xs muted" style={{ margin: 0 }}>
          The PSMiddleClicker app is running, so it does the firm press and {ps} waits. Quit that app to use this one.
        </p>
      )}
      {m.status === "conflict" && m.conflict === "middleApp" && (
        <p className="xs muted" style={{ margin: 0 }}>
          The Middle app is running, so {ps} waits to avoid two middle clicks. Quit Middle to use this one.
        </p>
      )}
      {m.status === "conflict" && m.conflict === "oldHelper" && (
        <p className="xs muted" style={{ margin: 0 }}>
          An older middle click helper from {ps} is still running, so {ps} waits until it has stopped, to avoid two middle clicks.
        </p>
      )}
      {m.status === "conflict" && !m.conflict && (
        <p className="xs muted" style={{ margin: 0 }}>
          Another middle click app is running, so {ps} waits to avoid two middle clicks.
        </p>
      )}
      {m.on && m.status === "error" && (
        <p className="xs muted" style={{ margin: 0 }}>
          The trackpad watch could not start. To try again, switch it off and on. {ps} also tries again when the Mac wakes or
          unlocks.
        </p>
      )}
      <p className="xs muted" style={{ margin: 0 }}>
        Older middle click entries in System Settings › Privacy &amp; Security › {m.pane} are not needed for this and can stay off.
      </p>
      {m.on && (
        <p className="xs muted" style={{ margin: 0 }}>Keep “Force Click and haptic feedback” on in System Settings › Trackpad.</p>
      )}
    </>
  );
}

// A helper based Master (1.89 and older): the helper card as it was (6925365c). On that Master these words are true.
function LegacyAbout() {
  return (
    <p className="muted small" style={{ margin: 0 }}>
      Press a link on the trackpad, then keep pressing until you feel the second, deeper click: the link opens in a new
      background tab, and a firm press on a browser tab closes it. Works in Safari, Chrome, Brave, Arc, Firefox and Edge;
      everywhere else the trackpad is left alone. It runs as its own small helper, PS Middle Click, so it keeps working while
      {" "}{appName()} restarts or updates. It never connects to the internet and steps aside while 1Password or Signal is in front.
    </p>
  );
}

function LegacyState({ m }: { m: Legacy }) {
  return (
    <>
      {m.on && m.status === "needsAccess" && (
        <div className="stack tight">
          <p className="small" style={{ margin: 0 }}>
            One step left: switch on <b>PS Middle Click</b> in System Settings › Privacy &amp; Security › Device Control and
            Data Access (called Accessibility on older macOS). It needs this to see trackpad clicks.
          </p>
          <button className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => masterPost({ type: "middleClick", op: "accessibility" })}>
            Open Privacy &amp; Security
          </button>
        </div>
      )}
      {m.status === "standalone" && (
        <p className="xs muted" style={{ margin: 0 }}>
          The PSMiddleClicker app is running, so it does the firm press and {appName()}'s helper waits. Quit that app to use this one.
        </p>
      )}
      {m.on && m.approval && (
        <p className="xs muted" style={{ margin: 0 }}>
          To start it with your Mac, allow PS Middle Click in System Settings › General › Login Items. Until then {appName()} starts it
          each time {appName()} opens.
        </p>
      )}
      {m.on && (
        <p className="xs muted" style={{ margin: 0 }}>Keep “Force Click and haptic feedback” on in System Settings › Trackpad.</p>
      )}
    </>
  );
}
