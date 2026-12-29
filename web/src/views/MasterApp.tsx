// Master, the Mac app: the To-do page on its own (no other pages), plus the floating Tab window.
// Same code and same encrypted vault as the website; see src/master.ts for the bridge.
import { handDraft } from "../core/drafts";
import { addMsgOf, okTaskId } from "../core/addtask";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { TodoView } from "./Todo";
import { MasterSettingsView } from "./MasterSettings";
import { Overlay, TaskMap, closeAddTask, openMoreSettings, resetKeep, taskMapActions } from "./TaskMap";
import { onOverlayShown, masterLock, masterOverlayShown, masterPost, masterTouchUnlock, setMasterOverlayShown, useMasterOpen, useMasterTab, useMasterTouchLocked } from "../master";
import { pinHeld, pinListHidden, pinListShown, restorePin, startPins } from "../ui/pin";
import { escProbing } from "../ui/escape";
import { endDayGate } from "../rulegate";
import { LockScreen } from "./Lock";
import { MasterTouchUnlock } from "./MasterTouchUnlock";
import { RuleBookHost } from "./RuleBook";
import { Icon, useVault } from "../ui/kit";
import { mcPane } from "../core/middleclick";
import { secondActions } from "./Second";
// Master 1.80: the Second Computer window (the Mac only) in its own file, so the website and the iPhone app do not load it.
const SecondWindow = lazy(() => import("./SecondWindow").then((m) => ({ default: m.SecondWindow })));
import { MacUpdateRow } from "./MacUpdate";
import { putDrop } from "../second/drops";
import { installDropZones } from "../second/dragzone";
import { runSecondOp, sendFile } from "../second/store";
import { WhatsNewHost } from "./WhatsNew";
import { FeatureIntroHost } from "./FeatureIntro";
import { TipsHost } from "./Tips";
import { NewPopupsHost } from "./NewPopups";
import { WalkthroughHost } from "./Walkthrough";
import { startSetupDoor, WelcomeHost } from "./Welcome";
import { UpdateFace } from "./UpdateFace";
import "./master.css";
import { appName, macListHint } from "../core/appname";
import { secondOnSnap } from "../core/secondsnap";

export function MasterLayout({ tools }: { tools: ReactNode }) {
  const [view, setView] = useState<"todo" | "settings">("todo");
  // Fitness left this page on 2 Nov 2026: it is a screen inside the Tab list now (fitness/FitnessButton.tsx).
  // V1.23: this page runs hidden as Master's engine. Reaching it means the sign in is finished (and any new
  // recovery key was shown first, App.tsx Vaulted), so Master can put the small Sign in window away.
  useEffect(() => { masterPost({ type: "signin:done" }); }, []);
  useEffect(() => {   // Second Computer: the main window holds the vault, so its panel runs the ops itself
    secondActions.run = runSecondOp;
    secondActions.drop = async (f) => { void sendFile(f); return null; };
    secondActions.native = masterPost;
  }, []);
  return (
    <>
      <header className="top">
        <div className="wrap">
          <span className="brand">{appName()} <small>{view === "settings" ? "SETTINGS" : "TO-DO"}</small></span>
          <span className="spacer" />
          {tools}
          <MasterTabToggle />
          <button className="btn quiet icon" onClick={masterLock} title={`Lock: Touch ID or your Mac password opens ${appName()} again`} aria-label={`Lock ${appName()}`}><Icon name="lock" /></button>
          <button className="btn quiet icon" onClick={() => setView(view === "settings" ? "todo" : "settings")}
            aria-pressed={view === "settings"} title={view === "settings" ? "Back to your to-do list" : `${appName()} settings`} aria-label={`${appName()} settings`}>
            <Icon name="settings" />
          </button>
        </div>
      </header>
      <main className="page wrap">
        <TabBanner />
        {view === "settings" ? <MasterSettingsView onBack={() => setView("todo")} /> : <TodoView />}
      </main>
      <TaskMap />
      <RuleBookHost owner="docked" />
    </>
  );
}

/** The Second Computer window (views/SecondWindow.tsx): no keys here either; actions go to the main window. */
export function MasterSecondWindow() {
  const s = useVault();
  useEffect(() => {
    secondActions.run = (o) => masterPost({ type: "looks", patch: { secondOp: o } });
    secondActions.drop = (f) => putDrop(f).catch(() => null);
    secondActions.native = masterPost;   // Master's Open panel and drag out (v1.2)
    installDropZones();              // Master asks this page what is under a drag (second/dragzone.ts)
    document.documentElement.style.background = "#141016";
  }, []);
  const tab = location.hash.replace(/^#/, "") || undefined;
  if (s.status !== "unlocked") return <div className="sw-locked">{appName()} is locked. Unlock it to use Second Computer.</div>;
  if (!secondOnSnap(s)) return null;   // Master 1.65: everyone's, once switched on (core/secondswitch.ts); the developer's alone V1.42 to V1.64
  return <Suspense fallback={null}><SecondWindow s={s} initial={tab} /></Suspense>;
}

// The see-through window that floats over every app while Tab is held. It holds no keys:
// the main Master window hands it the list and saves the ticks.
export function MasterOverlay() {
  const s = useVault();
  // The window stays alive (invisible) between shows. When it hides, start fresh next time:
  // no half-open menus, editors or time zone panels left over.
  const [gen, setGen] = useState(0);
  useEffect(() => {
    (window as Window & { __psOverlayHidden?: () => void }).__psOverlayHidden = () => {
      // A screen is pinned (double click on its top bar, ui/pin.ts): leave the list exactly as it
      // is, so the next hold of Tab or / shows the screen at once with its scroll and state.
      if (pinHeld()) {
        pinListHidden();
        resetKeep();
        setMasterOverlayShown(false);
        return;
      }
      (document.activeElement as HTMLElement | null)?.blur?.();
      resetKeep();   // Master put the list away (eg the Mac locked): Keep and Hover mode start off next time
      closeAddTask();   // and the Add task window with it
      openMoreSettings(false);   // and More settings
      setMasterOverlayShown(false);   // backgrounds and thunder stop while the list is hidden
      setGen((g) => g + 1);
    };
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    root.style.background = "transparent";
    document.body.style.background = "transparent";
    taskMapActions.tick = async (id, done) => masterPost({ type: "tick", id, ...(typeof done === "boolean" ? { done } : {}) });   // says which way (V1.34)
    // The Completed section and the right click menu (core/completed.ts): the main window runs them on the newest copy.
    taskMapActions.tickMany = async (ids, done) => masterPost({ type: "looks", patch: { todoOp: { op: "done", ids, done } } });
    taskMapActions.clearDone = async (ids, on) => masterPost({ type: "looks", patch: { todoOp: { op: on ? "clear" : "unclear", ids } } });
    taskMapActions.revive = async (ids) => masterPost({ type: "looks", patch: { todoOp: { op: "revive", ids } } });
    taskMapActions.bury = async (ids, cleared) => masterPost({ type: "looks", patch: { todoOp: { op: "bury", ids, cleared } } });
    taskMapActions.restore = async (id, data) => masterPost({ type: "looks", patch: { todoOp: { op: "restore", id, data } } });
    taskMapActions.work = async (id) => masterPost({ type: "work", id });
    taskMapActions.reorder = async (ids, p1, level) => masterPost({ type: "reorder", ids, p1, ...(level ? { level } : {}) });
    taskMapActions.p1Style = async (id) => masterPost({ type: "p1Style", id });
    taskMapActions.looks = async (patch) => masterPost({ type: "looks", patch });
    taskMapActions.scale = async (v) => masterPost({ type: "tmScale", v });
    taskMapActions.clockScale = async (v) => masterPost({ type: "tmClockScale", v });
    taskMapActions.update = async (id, patch, onlyIf) => masterPost({ type: "update", id, patch, onlyIf });
    // Mini tasks: the main window applies the op to the newest copy (the list rides along for the test copy).
    taskMapActions.sub = async (id, op, next) => masterPost({ type: "update", id, patch: { subOp: op, subtasks: next } });
    taskMapActions.remove = async (id) => masterPost({ type: "remove", id });
    taskMapActions.aware = async (list) => masterPost({ type: "aware", list });
    taskMapActions.dimx = async (list) => masterPost({ type: "dimxList", list });
    // Master 1.68 Dimension X moves (core/dimxmove.ts): this window holds no keys, so the main window runs each move as one op.
    // Before this a task moved to Ideas from here was never deleted (the delete was refused here), so it stayed in both.
    taskMapActions.toIdea = async (id, zone, index) => masterPost({ type: "looks", patch: { dimxOp: { op: "toIdea", id, zone, index } } });
    taskMapActions.toTask = async (id, place) => masterPost({ type: "looks", patch: { dimxOp: { op: "toTask", id, order: place.order, p1: place.p1 === true } } });
    taskMapActions.dimxTidy = async () => masterPost({ type: "looks", patch: { dimxOp: { op: "tidy" } } });
    taskMapActions.rules = async (list) => masterPost({ type: "looks", patch: { rules: list } });   // the rule book: the main window saves it
    taskMapActions.moveTasks = async (m, make) => masterPost({ type: "looks", patch: { taskMove: { ...m, ...(make ? { make } : {}) } } });   // Tab list groups (core/groups.ts)
    taskMapActions.ungroup = async (id) => masterPost({ type: "looks", patch: { ungroup: id } });
    taskMapActions.dnd = async (o) => masterPost({ type: "looks", patch: { dndOp: o } });
    secondActions.run = (o) => masterPost({ type: "looks", patch: { secondOp: o } });   // Second Computer: the main window runs it
    secondActions.drop = (f) => putDrop(f).catch(() => null);                          // a dropped file goes over through IndexedDB
    secondActions.native = masterPost; installDropZones();                                  // v1.2: Master takes drops on the Second panel itself   // Do Not Disturb: the main window applies it (core/dnd.ts)
    taskMapActions.awareDone = async (id, todoId) => masterPost({ type: "awareDone", id, todoId });
    taskMapActions.awareUndone = async (item, index, todoId) => masterPost({ type: "awareUndone", item, index, todoId });
    taskMapActions.awareToList = async (id, order, type, p1) => masterPost({ type: "awareToList", id, order, kind: type, p1: !!p1 });
    taskMapActions.suggest = async (id, action, place, zone) => masterPost({ type: "suggest", id, action, place, zone });
    taskMapActions.inboxMin = async (at) => masterPost({ type: "inboxMin", at });
    taskMapActions.replyHandled = async (id) => masterPost({ type: "replyHandled", id });
    // The email panel's Reply and a lead's Done: the main window has the vault and opens the reply panel (src/replyengine.ts).
    taskMapActions.replyOpen = async (cardId) => masterPost({ type: "looks", patch: { replyOpen: cardId } });
    // V1.59 Reply in the email panel: the box's Send after its Undo; the main window builds it and sends it on its way.
    taskMapActions.replyInline = async (cardId, text, id) => masterPost({ type: "looks", patch: { replyInline: { cardId, text, id } } });
    taskMapActions.leadDone = async (cardId) => masterPost({ type: "looks", patch: { leadDone: cardId } });
    taskMapActions.dismissEmails = async (at) => masterPost({ type: "looks", patch: { dismissEmailPanelAt: at } });
    // Master 1.89 human or automated (core/mailkind.ts): the main window saves the quieter list's "This is a person" and Clear.
    taskMapActions.mailPerson = async (from, person) => masterPost({ type: "looks", patch: { mailPerson: { from, person } } });
    taskMapActions.quietClear = async (at) => masterPost({ type: "looks", patch: { quietClearAt: at } });
    // WhatsApp in the same panel: the main window holds the vault and the session, and runs it (src/master.ts).
    taskMapActions.waSend = async (chatId, text) => masterPost({ type: "looks", patch: { waOp: { op: "send", chatId, text } } });
    taskMapActions.waTemplate = async (chatId, name, language) => masterPost({ type: "looks", patch: { waOp: { op: "template", chatId, name, language } } });
    taskMapActions.waDone = async (chatId) => masterPost({ type: "looks", patch: { waOp: { op: "done", chatId } } });
    taskMapActions.workStyle = async (style) => masterPost({ type: "workStyle", style });
    taskMapActions.reset = async (id, key) => masterPost({ type: "reset", id, ...(key ? { key } : {}) });
    taskMapActions.undoReset = async (id) => masterPost({ type: "resetUndo", id });
    taskMapActions.notifyPref = async (on) => masterPost({ type: "notifyPref", on });
    taskMapActions.stHours = async (v) => masterPost({ type: "stHours", v });
    taskMapActions.backdrop = async (v, save) => masterPost({ type: "backdrop", v, save });
    taskMapActions.keep = async (on, stay) => masterPost(stay ? { type: "keep", on, stay: true } : { type: "keep", on });   // stay: leaving Edit (V1.57)
    taskMapActions.goals = async (list) => masterPost({ type: "goals", list });
    // Series map notes and month titles (the Map pill): the main window saves them.
    taskMapActions.journal = async (key, patch) => masterPost({ type: "looks", patch: { journalOp: { key, ...patch } } });
    taskMapActions.away = async (patch) => masterPost({ type: "awayPatch", ...patch });
    // The Meetings panel's X, Undo and refresh, and the gym card's Acknowledge: the main window saves them.
    taskMapActions.meetHide = async (o) => masterPost({ type: "looks", patch: { meetHideOp: o } });
    taskMapActions.lesson = async (o) => masterPost({ type: "looks", patch: { lessonOp: o } });
    taskMapActions.calRefresh = async () => masterPost({ type: "looks", patch: { calRefresh: true } });
    taskMapActions.calLink = async (url, feed) => masterPost({ type: "looks", patch: { calLink: url, ...(feed ? { calFeed: feed } : {}) } });   // answered through the state's cal
    taskMapActions.gymAck = async (day) => masterPost({ type: "looks", patch: { gymAck: day } });
    // Typing in the floating list: Master keeps it open and sends the keys to it.
    taskMapActions.editing = (on) => masterPost({ type: "edit", on });
    taskMapActions.clearClipboard = async () => masterPost({ type: "clipboard:clear" });
    taskMapActions.headline = async (text) => masterPost({ type: "headline", text });
    // Closeout 2: a new task is handed over as a draft (core/drafts.ts), held here until the main page says it is on its disk.
    taskMapActions.add = async (t) => { const id = okTaskId(t.id) ? t.id : crypto.randomUUID(); void handDraft({ k: "task", m: addMsgOf(t, id) }); return id; };
    taskMapActions.sound = async (patch) => masterPost({ type: "sound", ...patch });
    taskMapActions.homeTz = async (id) => masterPost({ type: "homeTz", id });
    taskMapActions.timelines = async (list) => masterPost({ type: "timelines", list });
    taskMapActions.timelineOrder = async (ids) => masterPost({ type: "timelineOrder", ids });
    taskMapActions.timelineHidden = async (ids) => masterPost({ type: "timelineHidden", ids });
    taskMapActions.meetingNotes = async (patch) => masterPost({ type: "meetingNotes", list: patch.meetingNotes, standing: patch.standingNotes });
    root.classList.add("ps-overlay");
    startPins();
    const unShown = onOverlayShown(() => { if (masterOverlayShown()) pinListShown(); });
    // A real Esc only reaches this page when Master's key monitor missed it: nothing used it, so the list goes.
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !escProbing() && !e.defaultPrevented) masterPost({ type: "close" }); };
    window.addEventListener("keydown", esc);
    masterPost({ type: "overlayReady" });
    const unDoor = startSetupDoor();   // V1.40: Master may offer the setup menu after an update, and its button opens it
    return () => { window.removeEventListener("keydown", esc); unShown(); unDoor(); };
  }, []);
  // The list is (back) up after a restart or an unlock: open the pinned screen again while hidden.
  useEffect(() => { if (s.status === "unlocked") void restorePin(); }, [s.status]);
  const close = () => masterPost({ type: "close" });
  if (s.status !== "unlocked") return <OverlayLocked onClose={close} />;
  return (
    <>
      <Overlay key={gen} onClose={close} hint="Let go of Tab to close. Click a task to work on it, tick it off, or drag it to set its priority." controls={<OverlayControls inline />} />
      <WhatsNewHost />
      <FeatureIntroHost />{/* "Did you know?" intros from the island, one at a time (views/FeatureIntro.tsx, Master 1.60) */}
      <WelcomeHost />{/* the welcome tour, once on every account (views/Welcome.tsx, G Squad) */}
      <UpdateFace />{/* the update card on the list itself (V1.40, the developer: "I want it to be in your face") */}
      <TipsHost />{/* the first use tips (V1.55): gentle, one at a time, once per account (views/Tips.tsx) */}
      <NewPopupsHost />{/* the "new in this version" pop-ups (V1.56): AI task API, Auto approve, open source, after What's new (views/NewPopups.tsx) */}
      <WalkthroughHost />{/* the "what is new" walkthrough (V1.58): the island's grey bar menu, its settings, Pomodoro, Stand-up and more, after What's new (views/Walkthrough.tsx) */}
    </>
  );
}

// Locked or signed out (V1.23: no main window to sign in from). Locked: Touch ID right here.
// Signed out: the sign in window (ps-mac shows the engine page's own sign in, so the passphrase never
// passes through this page or Master itself).
function OverlayLocked({ onClose }: { onClose: () => void }) {
  const locked = useMasterTouchLocked();
  return (
    <div className="tm-overlay" onMouseDown={onClose}>
      <div className="tm-inner">
        <div className="master-locked" onMouseDown={(e) => e.stopPropagation()}>
          <span className="tm-eyebrow">{appName()}</span>
          <h2 className="master-locked-t">{locked ? `${appName()} is locked` : `${appName()} is signed out`}</h2>
          <span className="tm-hint">{locked ? "Touch ID or your Mac password opens your list again." : "Sign in once and your list, cards and island come back."}</span>
          <span className="ps-locked-acts">
            {locked && <button type="button" className="master-ovl-btn primary" onClick={masterTouchUnlock}>Unlock with Touch ID</button>}
            <button type="button" className={locked ? "master-ovl-btn" : "master-ovl-btn primary"} onClick={() => masterPost({ type: "signin:show" })}>
              {locked ? "Use my passphrase" : "Sign in"}
            </button>
          </span>
          {/* Updates reach a signed out Master too (6 Nov 2026: someone with no account yet must still get the version
              that lets them connect their own Supabase). The gear menu is not here, so its update row is. */}
          {!locked && <div className="ps-locked-upd"><MacUpdateRow menuOpen /></div>}
        </div>
      </div>
      <OverlayControls />
    </div>
  );
}

// Top right of the floating window: Tab on/off and Lock.
function OverlayControls({ inline }: { inline?: boolean }) {
  const s = useVault();
  return (
    <div className={inline ? "master-ovl-ctl inline" : "master-ovl-ctl"} onMouseDown={(e) => e.stopPropagation()}>
      <MasterTabToggle dark />
      {s.status === "unlocked" && (
        <button className="master-ovl-btn" onClick={masterLock} title={`Lock: Touch ID or your Mac password opens ${appName()} again`} aria-label={`Lock ${appName()}`}>
          <Icon name="lock" /> Lock
        </button>
      )}
    </div>
  );
}

// The Tab switch: on = hold Tab over any app shows your list; off = Tab is left alone everywhere.
export function MasterTabToggle({ dark }: { dark?: boolean }) {
  const tab = useMasterTab();
  const on = tab?.enabled ?? true;
  return (
    <button className={dark ? `master-ovl-btn ps-tab${on ? " on" : ""}` : `btn quiet sm ps-tab${on ? " on" : ""}`}
      onClick={() => masterPost({ type: "tab:set", enabled: !on })} aria-pressed={on}
      title={on ? "Tab overlay is on: hold Tab over any app. Click to turn it off." : "Tab overlay is off. Click to turn it on."}>
      <span className="ps-tab-key">Tab</span> {on ? "On" : "Off"}
    </button>
  );
}

// Main window: shown when the Tab overlay is on but macOS has not allowed it yet.
function TabBanner() {
  const tab = useMasterTab();
  if (!tab || !tab.enabled || tab.trusted) return null;
  return (
    <div className="banner master-banner">
      <Icon name="lock" />
      <span>Tab over other apps is off. Turn on {appName()}{macListHint()} in {mcPane(tab.pane)} (Privacy &amp; Security).</span>
      <span className="row" style={{ gap: 8 }}>
        <button className="btn sm primary" onClick={() => masterPost({ type: "tab:fix" })}
          title={`Clears ${appName()}'s old permission entry and asks macOS for a fresh one. Then switch ${appName()} on in the list.`}>Fix permission</button>
        <button className="btn sm" onClick={() => masterPost({ type: "tab:permission" })}>Open Settings</button>
      </span>
    </div>
  );
}

// Master when signed out: the normal sign-in (with the "Remember me" box).
export function MasterLocked() {
  const touch = useMasterTouchLocked();
  const [passphrase, setPassphrase] = useState(false);
  return touch && !passphrase ? <MasterTouchUnlock onPassphrase={() => setPassphrase(true)} /> : <LockScreen />;
}

// Website top bar: says when Master is open on the Mac, which is why Tab shows Master's list instead.
export function MasterOpenPill() {
  const open = useMasterOpen();
  if (!open) return null;
  return <span className="pill cv-masteropen" title="Master, the Mac app, is open. Hold Tab anywhere to see your list there.">Master open</span>;
}
