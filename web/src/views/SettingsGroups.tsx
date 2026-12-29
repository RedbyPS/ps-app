// The control of every row in Settings (V1.43, views/SettingsScreen.tsx), keyed by the setting's id in
// core/settingsindex.ts (which says its name, its one line, its group, its More and who sees it). Small controls sit on
// the right of their row; a bigger one opens below it (`open` keeps it open, else the row's arrow or a search jump
// opens it). A row with no control here and a `go` in the index is an Open button (onGo below).
// Adding a setting: an entry in core/settingsindex.ts and its control here, under the same id.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { MASTER_MAC, masterPost, useMasterMic, useMasterSettings, type MasterSettings } from "../master";
import { askOrbit, setOrbit, useOrbit } from "../orbit";
import { orbitShown } from "../core/orbit";
import { GOS, MWEB } from "../gos/bridge";
import { useVault } from "../ui/kit";
import { LocalBackupSetting, LocalDataSetting } from "./LocalFirst";
import { KeptVersionsBody } from "./KeptVersions";
import { CapacityBody } from "./Capacity";
import { localView } from "../localfirst";
const hasLocalBackup = () => { const v = localView(); return !!v.mirror?.backup || v.head?.state === "moved"; };
import { editSfx, sfx } from "../ui/sfx";
import { editSoundsOn } from "../core/editsounds";
import { isRedAccount } from "../core/account";
import { settingsData, tabLayoutDoc } from "../core/select";
import { setMacDesign } from "../master/mac/on";
import { useMacDesign } from "../master/mac/store";
import { CRM_LOOKS, cleanCrmAppearance, isCrmLook } from "../core/crmdata";
import { lookById } from "../core/looks";
import { appName } from "../core/appname";
import { TASK_ONLY_FEATURE, islandPrefs } from "../core/island";
import { ChatFadeRow } from "./IslandCards";
import { tabStaysShown } from "../core/tabstays";
import { DAY_ENDS_DEFAULT } from "../core/daylog";
import { cleanUpdateEvery, UPDATE_EVERY_CHOICES, UPDATE_EVERY_OFF } from "../core/updateevery";
import { onUnlessOff } from "../core/offswitches";
import { rewindOn } from "../core/rewind";
import { setRewindOn } from "../rewind";
import { RewindBody } from "./RewindSettings";
import { CURRENCIES } from "../core/receiptparse";
import { defaultCurrency } from "../core/receipts";
import { hasExamples } from "../core/examples";
import type { Settings } from "../core/model";
import type { Go, SetEntry, Where } from "../core/settingsindex";
import { OpenButton, openSettings, RowContext, SetRow, SettingsScreen, useSettingsWanted, type Controls, type RowProps, type SettingsOwner } from "./SettingsScreen";
import {
  AfkControls, Choice, LookBackground, LookBgColour, LookOutline, LookOwnColour, LookPrioGroups, LookRain, MicPicker, NetworkSetting, networkNote, NotifyControls,
  SoundControls, StHoursControls, taskMapActions, TzSelect, type GenProps,
} from "./TaskMap";
import { AccentPart, LookPicker, TypePart, WorkPart } from "../looks/AppearanceSettings";
import { ListTransparency } from "./ListTransparency";
import { MouseTrailSettings } from "./MouseTrail";
import { OverdueLookSettings } from "./OverdueLook";
import { RoutineWidgetSettings } from "./Routines";
import { PanelLookRow } from "./PanelLooks";
import { AddButtonControls, ListBehaviourControls } from "./Completed";
import { TypedPrioSwitch } from "./TypedPrio";
import { NewBadgeControls } from "./NewBadge";
import { NotifyPage } from "./NoteLook";
import { AiDoneSettings, type AiDoneState } from "./AiDone";
import { AiNotesChoice } from "./AiMessage";
import { AutoApproveSettings } from "./AutoApprove";
import { MeetPrefsPanel } from "./MeetPrefs";
import { MeetingReminderSettings } from "./MeetingReminderSettings";
import { CalSwitch } from "./CalSwitch";
import { CalPicker } from "./CalPicker";
import { RemindSettings, RemTestCard } from "./RemindSettings";
import { TelegramBotSettings } from "./TelegramBot";
import { ProtonBridgeSettings } from "./ProtonBridgeSettings";
import { TaskApiSettings } from "./TaskApi";
import { WidgetConnSettings } from "./WidgetConn";
import { MailPeople } from "./MailPeople";
import { ClientEmailsSettings } from "./ClientEmailsSettings";
import { WhatsAppSettings } from "./WhatsAppSettings";
import { ScreenRecSettings } from "./ScreenRec";
import { cleanSwitches, feature, featureAvailable } from "../core/features";
import { accountOf } from "../featuresync";
import { MONEY_FEATURE, MONEY_MOST, moneyMine, moneyPlaced, moneySwitch } from "../core/moneyswitch";
import { nameOf, NAMED_CODES } from "../core/money-names";
import { ACTIVITY_FEATURE } from "../core/activitymon";
import { ActivitySetting, activityNote } from "./ActivityMonitor";
import { CHK_FEATURE, CHK_EVERY_CHOICES, chkCardItem, cleanChk, everyLabel } from "../core/chkremind";
import { chkTest } from "../chkwatch";
import { cleanTe, TE_FEATURE } from "../core/timeest";
import { intelPrefs } from "../core/intelrec";
import { TimeHours } from "./TimeEstimate";
import { SR_FEATURE } from "../core/screenrec";
import { mailOnSnap } from "../core/mailsnap";
import { mailCan } from "../core/mailswitch";
import { AutoResetSetting } from "./AutoReset";
import { AppNameSetting, IgnoredAppsSetting } from "./MasterSettings";
import { IslandSettingsPage } from "./IslandSettings";
import { OpenShortcuts } from "./OpenShortcuts";
import { MiddleClickSettings } from "./MiddleClickSettings";
import { middleClickView } from "../core/middleclick";
import { AfkSettings } from "./AfkSettings";
import { SiteRulesBody } from "./AysSettings";
import { useAfkOn } from "./AfkBadge";
import { MediaGuardSettings } from "./MediaGuardSettings";
import { MasterProjectSetting } from "./MasterCreate";
import { SecondSwitch } from "./SecondSwitch";
import { openSleepSettings } from "./SleepSettings";
import { SentryBatterySetting, SentryLidSetting, SentryRestartSetting, SentryRestartSleepSetting } from "./Sentry";
import { TravelButtonSetting, TravelRadiosSetting, TravelStatusSetting, TravelTimerSetting } from "./Travel";
import { SharingList, openGSquad } from "./GSquad";
import { FromTheSquad } from "./FromTheSquad";
import { AddFriendPanel } from "./AddFriend";
import { PomoSetting } from "./Pomodoro";
import { CdSetting } from "./CountdownSettings";
import { AssistAiRow } from "./AssistSettings";
import { PostureSetting } from "./PostureSettings";
import { MeetBubbleSetting, StandSetting, WelcomeBackSetting, WorkoutMacSetting } from "./IslandTimersSettings";
import { ProgressBody, ProgressSwitch } from "./IslandProgressSettings";
import { PROGRESS_FEATURE } from "../core/islandprogress";
import { LinkIphoneRow } from "./LinkIphone";
import { MacUpdateRow } from "./MacUpdate";
import { useWhatsNewReady, WhatsNewButton, WhatsNewEntry } from "./WhatsNew";
import { ExamplesEntry, WelcomeEntry } from "./Welcome";
import { TipsAgainEntry } from "./Tips";
import { TourAgainEntry } from "./TourAgain";
import { openSecurity } from "./Security";
import { askFitness } from "../fitness/fitask";
import { MINECRAFT_ENABLED } from "../core/mcmode";
import { MinecraftEntry } from "./Minecraft";
import { MAC_NOTE } from "../core/webtodo";
import { PHONE_CONTROLS } from "../gos/PhoneRows";
import { PHONE_SWITCH } from "../gos/master/on";
import { DesignDevices, useDesignKinds } from "./DesignDevices";
import { LowPowerMain, LowPowerPref, LowPowerStatus } from "./LowPowerButton";
import type { ProductivityFeature } from "../core/productivity";
import { chooseProductivity, productivityAccount } from "../productivityprefs";
import { PLACE_WORDS, PRODUCTIVITY_PIECES, placeable, productivityOn } from "../core/productivity";
import { addPanel, cleanLayout, emptyLayout, MAIN_PAGE } from "../core/tablayout";
import { saveTabLayout } from "../core/actions";
import { ProductivityExplainer } from "./ProductivityChoices";
import { Settings200 } from "../master/settings/Settings200";   // last on purpose: imported earlier it would change the order of the old style files

// ---------- what the Tab list hands in (the volume, the task size slider, the time zone) ----------
const GenContext = createContext<{ gen: GenProps; st: Settings } | null>(null);
const useGen = () => useContext(GenContext)!;
const save = (patch: Partial<Settings>) => void taskMapActions.looks(patch);

/** Where this page runs (core/settingsindex.ts Where). */
export const settingsWhere = (): Where => (MASTER_MAC ? "mac" : GOS || MWEB ? "phone" : "web");

/** Settings, for the Tab list (owner "tab"), the website's To-do page ("docked") and the phone. */
export function SettingsHost({ st, gen, owner }: { st: Settings; gen: GenProps; owner: SettingsOwner }) {
  const red = isRedAccount(useVault());
  const v = useVault();
  // Reply from Master is for people whose Master shows client email cards (Gmail replies or Who emails me records).
  const mail = mailOnSnap(v);   // the Client emails switch (core/mailswitch.ts); it was "has email records" before 1.60
  const mailC = mailCan(v);
  const sr = feature(SR_FEATURE);   // Master 1.60: the Screen recording group shows only where the feature is on in this build
  const pf = feature("posture-reminder");   // Master 1.65: the Posture Reminder group shows only where the feature is on
  const ck = feature(CHK_FEATURE);   // Master 1.65: the Checklist Reminder group shows only where the feature is on
  const te = feature(TE_FEATURE);   // Master 1.65: the time estimate rows show only where the feature is on
  const wr = !!useMasterSettings()?.siteRules;   // 2.00: the Mac app says whether it has the website rules
  const ctx = useMemo(() => ({ red, where: settingsWhere(), mail, mailCan: mailC, sr, pf, ck, te, wr, shell: GOS ? "gos" as const : MWEB ? "mweb" as const : undefined }), [red, mail, mailC, sr, pf, ck, te, wr]);
  return (
    <GenContext.Provider value={{ gen, st }}>
      <SettingsScreen owner={owner} ctx={ctx} controls={CONTROLS} phone={GOS || MWEB} Fresh={Settings200} onGo={(go, e, close) => goTo(go, e, close, owner)} />
    </GenContext.Provider>
  );
}

/** A setting that lives on a screen of its own: Settings steps aside, then that screen opens. */
function goTo(go: Go, e: SetEntry, close: () => void, owner: SettingsOwner) {
  const later = (f: () => void) => window.setTimeout(f, 170);
  if (go === "macApp") { window.open(MAC_NOTE.link, "_blank", "noopener,noreferrer"); return; }   // a new tab; Settings stays
  close();
  if (go === "fitness") later(() => askFitness("settings", { docked: owner === "docked", phone: GOS || MWEB }));
  else if (go === "security") later(() => openSecurity(true));
  else if (go === "sleepSettings") later(() => openSleepSettings(e.id.startsWith("sleep.") ? e.id.slice(6) : null));   // V1.47: full screen, on that setting
  else if (go === "gsquad") later(() => openGSquad(true));
  else if (go === "phone") later(() => openSettings("phone", { owner }));   // V1.47: This phone is a group of Settings now
  else if (go === "dnd") later(() => {
    const cogs = [...document.querySelectorAll<HTMLElement>(owner === "docked" ? ".tm-overlay.tm-docked .dnd-cog" : ".dnd-cog")];
    (cogs.find((c) => c.offsetParent !== null) ?? cogs[0])?.click();
  });
  else if (go === "vault") openVault(e.anchor);
}
/** The website's own Settings page (vault, passphrase, sign-in log): there, scrolled to the heading and lit up. */
function openVault(anchor?: string) {
  if (location.hash !== "#/settings") location.hash = "#/settings";
  let tries = 0;
  const find = () => {
    const h = anchor ? document.getElementById(anchor) : null;
    if (!h) { if (++tries < 30) window.setTimeout(find, 100); return; }
    const box = h.closest<HTMLElement>(".panel") ?? h;
    box.scrollIntoView({ block: "center", behavior: "smooth" });
    box.classList.add("gs-landed");
    window.setTimeout(() => box.classList.remove("gs-landed"), 2400);
  };
  window.setTimeout(find, 60);
}

// ---------- small pieces ----------
function OnOff({ on, ready = true, set, label }: { on: boolean; ready?: boolean; set: (v: boolean) => void; label: string }) {
  return (
    <div className={`tm-ed-seg${ready ? "" : " gs-notyet"}`} role="radiogroup" aria-label={label}>
      <Choice selected={ready && on} onPick={() => { if (ready) { sfx.hover(); set(true); } }}>On</Choice>
      <Choice selected={ready && !on} onPick={() => { if (ready) { sfx.hover(); set(false); } }}>Off</Choice>
    </div>
  );
}
const MONEY_PLACES = ["First, the large one", "Second", "Third", "Fourth"];
const moneyLabel = (c: string) => { const n = nameOf(c); return `${n.charAt(0).toUpperCase()}${n.slice(1)}`; };
/** A synced On/Off that is on unless switched off (core/offswitches.ts), saved in the vault's settings for every device. */
function SyncedOnOff({ e, field }: { e: RowProps["e"]; field: "squadAutoJoin" | "psPresence" | "tipsShow" | "taskHistory" }) {
  const v = useVault();
  return <SetRow e={e} right={<OnOff label={e.name} on={onUnlessOff(settingsData(v)[field])} ready={v.status === "unlocked"} set={(on) => save({ [field]: on })} />} />;
}
function TeOnOff({ e, k }: { e: RowProps["e"]; k: "est" | "track" | "warn" }) {
  const v = useVault(), p = cleanTe(settingsData(v).timeEst);
  return <SetRow e={e} right={<OnOff label={e.name} on={p[k]} ready={v.status === "unlocked"} set={(on) => save({ timeEst: { ...p, [k]: on } })} />} />;
}
type Master = (MasterSettings & { afk?: { on: boolean }; mediaGuard?: { on: boolean }; middleClick?: { on: boolean }; fu?: { on: boolean }; aiDone?: AiDoneState }) | null;
const useMaster = () => useMasterSettings() as Master;
const row = (right: (p: RowProps) => ReactNode) => (p: RowProps) => <SetRow e={p.e} right={right(p)} />;
const block = (body: (p: RowProps) => ReactNode, open = true) => (p: RowProps) => <SetRow e={p.e} body={body(p)} open={open} />;

function Looks({ p, part }: { p: RowProps; part: "look" | "accent" | "type" | "work" | "lt" | "outline" | "lvl" | "bg" | "bgc" | "own" | "rain" | "trail" }) {
  const { st } = useGen();
  const body = part === "look" ? <LookPicker st={st} set={save} preview={p.preview} />
    : part === "accent" ? <AccentPart st={st} set={save} />
    : part === "type" ? <TypePart st={st} set={save} />
    : part === "work" ? <WorkPart st={st} set={save} preview={p.preview} />
    : part === "lt" ? <ListTransparency saved={st.tmBackdrop} save={(v, keep) => taskMapActions.backdrop(v, keep)} />
    : part === "outline" ? <LookOutline st={st} preview={p.preview} />
    : part === "lvl" ? <LookPrioGroups st={st} preview={p.preview} />
    : part === "bg" ? <LookBackground st={st} preview={p.preview} />
    : part === "bgc" ? <LookBgColour st={st} preview={p.preview} />
    : part === "own" ? <LookOwnColour st={st} preview={p.preview} />
    : part === "trail" ? <MouseTrailSettings st={st} set={save} />
    : <LookRain st={st} preview={p.preview} />;
  return <SetRow e={p.e} body={<div className="gs-looks ms-win">{body}</div>} open plain className="gs-look-row" />;
}
const looks = (part: Parameters<typeof Looks>[0]["part"]) => (p: RowProps) => <Looks p={p} part={part} />;

// ---------- every row ----------
/** Master 1.87: each feature's own On and Off (Off until switched On), with its explainer below. */
function ProductivitySetting({ e, id }: RowProps & { id: ProductivityFeature }) {
  const s = useVault(), account = productivityAccount(s);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!account) return null;
  const set = (on: boolean) => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    chooseProductivity(account, { id, on }).catch(() => setFailed(true)).finally(() => setSaving(false));
  };
  // Master 1.88 (review finding 5): the website has no Edit mode, so for a feature with a Tab list button Settings adds it on a click
  // (the same synced Tab layout copy Edit, then Add panel makes on a Mac). Never by itself; gone once the button is in the list.
  const layoutDoc = tabLayoutDoc(s);
  const layout = layoutDoc ? cleanLayout(layoutDoc.data) : emptyLayout();
  const place = !MASTER_MAC && !GOS && s.lastSync && placeable(settingsData(s), id, layout.extra) ? () => {
    const r = addPanel(layout, PRODUCTIVITY_PIECES[id as keyof typeof PRODUCTIVITY_PIECES], MAIN_PAGE, new Date().toISOString());
    if (r.id) void saveTabLayout(r.layout).catch(() => setFailed(true));
  } : null;
  return <SetRow e={e} open right={<OnOff label={e.name} on={productivityOn(settingsData(s), id)} set={set} />}
    body={<ProductivityExplainer key={account} id={id} failed={failed}
      action={place && <button type="button" className="tm-ed-chip productivity-place" onClick={place}>{PLACE_WORDS.add}</button>} />} />;
}

export const CONTROLS: Controls = {
  "plan-today": (props) => <ProductivitySetting {...props} id="plan-today" />,
  "map-blocks": (props) => <ProductivitySetting {...props} id="map-blocks" />,
  "resume-context": (props) => <ProductivitySetting {...props} id="resume-context" />,
  "smart-views": (props) => <ProductivitySetting {...props} id="smart-views" />,
  "assist-ai": AssistAiRow,
  // The phone's own rows (V1.47): GrapheneOS app and iPhone web app, gos/PhoneRows.tsx.
  ...PHONE_CONTROLS,
  // Your list
  "tick-mode": row(() => <ListBehaviourControls part="mode" />),
  "completed-show": row(() => <ListBehaviourControls part="show" />),
  "completed-keep": row(() => <ListBehaviourControls part="keep" />),
  "task-size": function TaskSize({ e }) { return <SetRow e={e} right={<div className="tm-pop-row col gs-size">{useGen().gen.size}</div>} />; },
  "sounds": function Sounds({ e }) { const { gen } = useGen(); return <SetRow e={e} right={<SoundControls volume={gen.volume} muted={gen.muted} soundOff={gen.soundOff} onMute={gen.onMute} />} />; },
  "tick-sound": row(() => <ListBehaviourControls part="sound" />),
  "edit-sounds": row(() => <EditSoundsSwitch />),
  "add-button": block(() => <AddButtonControls />),
  "typed-prio": row(() => <TypedPrioSwitch save={save} />),
  // Master 1.65 dates in plain words (views/NlDates.tsx, core/nldates.ts). The same switch as in From the squad (squadFeatures).
  "nl-dates": function NlDates({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature("nl-dates")} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, "nl-dates": on } })} />} />;
  },
  // Master 1.75 scheduled tasks (core/scheduled.ts, views/Scheduled.tsx). The same switch as in From the squad (squadFeatures).
  "scheduled-tasks": function ScheduledTasks({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature("scheduled-tasks")} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, "scheduled-tasks": on } })} />} />;
  },
  // Master 1.83 repeating tasks in Priority 1 (core/repeatp1.ts). The same switch as in From the squad (squadFeatures).
  "repeat-p1": function RepeatP1({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature("repeat-p1")} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, "repeat-p1": on } })} />} />;
  },
  // Master 1.65 voice capture (views/VoiceCapture.tsx, core/voicecapture.ts). The same switch as in From the squad (squadFeatures).
  "voice-capture": function VoiceCaptureRow({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature("voice-capture")} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, "voice-capture": on } })} />} />;
  },
  // Master 1.68 streaks and private mode ending with the meeting: the same switches as in From the squad (squadFeatures).
  "task-streaks": function TaskStreaksRow({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature("task-streaks")} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, "task-streaks": on } })} />} />;
  },
  "private-ends": function PrivateEndsRow({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature("private-ends")} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, "private-ends": on } })} />} />;
  },
  "nl-remind": function NlRemind({ e }) {
    const v = useVault();
    return <SetRow e={e} right={<OnOff label={e.name} on={settingsData(v).tmNlRemind !== false} ready={v.status === "unlocked"} set={(on) => save({ tmNlRemind: on })} />} />;
  },
  "new-badge": row(() => <NewBadgeControls />),

  // Countdown text (Master 1.70, views/CountdownSettings.tsx): the day countdown, its looks, the island and the Priority 1 timers
  "cd-on": (p) => <CdSetting {...p} k="on" />,
  "cd-mode": (p) => <CdSetting {...p} k="mode" />,
  "cd-tz": (p) => <CdSetting {...p} k="tz" />,
  "cd-font": (p) => <CdSetting {...p} k="font" />,
  "cd-color": (p) => <CdSetting {...p} k="color" />,
  "cd-weight": (p) => <CdSetting {...p} k="weight" />,
  "cd-size": (p) => <CdSetting {...p} k="size" />,
  "cd-anim": (p) => <CdSetting {...p} k="anim" />,
  "cd-lively": (p) => <CdSetting {...p} k="lively" />,
  "cd-island": (p) => <CdSetting {...p} k="island" />,
  "cd-remind": (p) => <CdSetting {...p} k="remind" />,
  "cd-p1": (p) => <CdSetting {...p} k="p1" />,
  // Pomodoro (V1.58, views/Pomodoro.tsx)
  "pomo-on": row(() => <PomoSetting k="on" />),
  "pomo-work": row(() => <PomoSetting k="work" />),
  "pomo-short": row(() => <PomoSetting k="short" />),
  "pomo-long": row(() => <PomoSetting k="long" />),
  "pomo-rounds": row(() => <PomoSetting k="rounds" />),
  "pomo-auto": row(() => <PomoSetting k="auto" />),
  "pomo-sound": row(() => <PomoSetting k="sound" />),
  "pomo-clock": row(() => <PomoSetting k="clock" />),
  // Stand-up reminders and the next meeting bubble (V1.58, views/IslandTimersSettings.tsx)
  // Posture Reminder (Master 1.65, views/PostureSettings.tsx)
  // Master 1.65 Low power mode (views/LowPowerButton.tsx). Per device; the feature switch is the same as in From the squad.
  "lp-on": function LpOn({ e }) { return <SetRow e={e} right={<LowPowerMain OnOff={OnOff} />} body={<LowPowerStatus />} open />; },
  "lp-auto-mac": row(() => <LowPowerPref k="autoMac" label="Turn on with the Mac's Low Power Mode" OnOff={OnOff} />),
  "lp-auto-phone": row(() => <LowPowerPref k="autoPhone" label="Turn on with Battery Saver" OnOff={OnOff} />),
  "lp-alarms": row(() => <LowPowerPref k="alarms" label="Keep reminders ringing" OnOff={OnOff} />),
  "lp-feature": function LpFeature({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature("low-power")} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, "low-power": on } })} />} />;
  },
  "posture-on": row(() => <PostureSetting k="on" />),
  "posture-every": row(() => <PostureSetting k="every" />),
  "posture-hours": row(() => <PostureSetting k="hours" />),
  "posture-test": row(() => <PostureSetting k="test" />),
  "stand-on": row(() => <StandSetting k="on" />),
  "stand-every": row(() => <StandSetting k="every" />),
  "stand-len": row(() => <StandSetting k="len" />),
  "stand-sound": row(() => <StandSetting k="sound" />),
  "stand-hours": row(() => <StandSetting k="hours" />),
  "stand-test": row(() => <StandSetting k="test" />),
  "meet-bubble": row(() => <MeetBubbleSetting k="on" />),
  "meet-bubble-lead": row(() => <MeetBubbleSetting k="lead" />),
  "meet-bubble-style": row(() => <MeetBubbleSetting k="style" />),
  "welcome-back": row(() => <WelcomeBackSetting k="on" />),
  "welcome-back-min": row(() => <WelcomeBackSetting k="minutes" />),
  "workout-mac": row(() => <WorkoutMacSetting />),

  // Appearance
  "mac-design": PHONE_SWITCH ? PHONE_CONTROLS["mac-design"] : function MacDesignRow({ e }) {   // 2.00: the same switch as at the bottom left of the list (master/mac/MacSwitch.tsx)
    const on = useMacDesign(), kinds = useDesignKinds(), sw = (v: boolean, put: (v: boolean) => void, label: string) => <OnOff label={label} on={v} set={put} />;
    return kinds.length > 1 ? <SetRow e={{ ...e, line: "" }} body={<DesignDevices kinds={kinds} on={on} set={setMacDesign} sw={sw} />} open plain /> : <SetRow e={{ ...e, line: "" }} right={sw(on, setMacDesign, e.name)} />;
  },
  "look": looks("look"),
  "crm-appearance": function CrmAppearanceRow({ e }) {
    const v = useVault();
    const appearance = cleanCrmAppearance(settingsData(v).crmAppearance);
    return <SetRow e={e} right={
      <select className="tm-pop-sel gs-sel" aria-label={e.name} value={appearance.look} disabled={v.status !== "unlocked" || v.role !== "owner"}
        onChange={(event) => {
          const look = event.target.value;
          if (isCrmLook(look)) save({ crmAppearance: { look } });
        }}>
        {CRM_LOOKS.map((look) => <option key={look} value={look}>{look === "match" ? "Match Master" : lookById(look).label}</option>)}
      </select>
    } />;
  },
  "accent": looks("accent"),
  "routine-widget": block(() => <RoutineWidgetSettings />, false),
  "layout-text": looks("type"),
  "working-on": looks("work"),
  "mouse-trail": looks("trail"),
  "transparency": looks("lt"),
  "overdue-tab": (p) => <SetRow e={p.e} body={<div className="gs-looks ms-win"><OverdueLookSettings preview={p.preview} /></div>} open plain className="gs-look-row" />,
  "panel-colours": (p) => <SetRow e={p.e} body={<PanelLookRow preview={p.preview} />} open plain className="gs-look-row" />,   // Master 1.80 (views/PanelLooks.tsx)
  "outline": looks("outline"),
  "prio-groups": looks("lvl"),
  "background": looks("bg"),
  "bg-colour": looks("bgc"),
  "rain": looks("rain"),
  "own-colour": looks("own"),

  // Notifications and Do Not Disturb
  "popups": function Popups({ e }) { const { gen } = useGen(); return <SetRow e={e} right={<NotifyControls notifyOn={gen.notifyOn} notifyLog={gen.notifyLog} />} />; },
  "ai-done": function AiDone({ e }) {   // V1.53, views/AiDone.tsx; V1.55 the cards' own time (views/IslandCards.tsx)
    const fade = settingsData(useVault()).chatFade;
    return <SetRow e={e} body={<><AiNotesChoice /><ChatFadeRow value={fade} save={(chatFade) => save({ chatFade })} /><AiDoneSettings state={useMaster()?.aiDone} /></>} open />;
  },
  "card-looks": block(() => <NotifyPage />, false),
  "meetings": block(() => <div className="gs-meet"><MeetPrefsPanel /></div>, false),
  "meeting-reminders": block(() => <MeetingReminderSettings />, false),
  "calendar": row(() => <CalSwitch />),
  "calendars": block(() => <CalPicker />),
  // V1.46: the daily reminder lives in Annoying 15 min reminder now (reminder one); this row takes you there.
  "daily-reminder": function Daily({ e }) {
    return <SetRow e={e} right={<button type="button" className="gs-open" onClick={() => { sfx.click(); openSettings("remind", { jump: "reminders" }); }}>Open
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></button>} />;
  },
  // Annoying 15 min reminder (core/remind.ts): the whole list, always open. The website's Test card sits here too.
  "reminders": function Reminders({ e }) { return <SetRow e={e} body={<><RemindSettings /><RemTestCard /></>} open plain />; },
  // Checklist Reminder (Master 1.65, core/chkremind.ts, views/ChecklistReminder.tsx): on or off, how often, the chime, and a look at the pop-up.
  // Time estimates (Master 1.65, core/timeest.ts, views/TimeEstimate.tsx): estimates, time spent, the overload line, working hours.
  "te-est": function TeEst({ e }) { return <TeOnOff e={e} k="est" />; },
  "te-track": function TeTrack({ e }) { return <TeOnOff e={e} k="track" />; },
  "te-warn": function TeWarn({ e }) { return <TeOnOff e={e} k="warn" />; },
  // Master 1.91 Master Intelligence (core/intelrec.ts): on by default, a saved Off stays off; it needs Time spent on (the clocks it
  // records) and shows Off, greyed, while Time spent is off. Choosing here never changes Time spent.
  "te-intel": function TeIntel({ e }) {
    const v = useVault(), st = settingsData(v), on = intelPrefs(st.intel).on, track = cleanTe(st.timeEst).track;
    return <SetRow e={e} right={<OnOff label={e.name} on={on && track} ready={v.status === "unlocked" && track} set={(next) => save({ intel: { on: next } })} />} />;
  },
  "te-hours": row(() => <TimeHours />),
  "chk-on": function ChkOn({ e }) {
    const v = useVault(), c = cleanChk(settingsData(v).chkRemind);
    return <SetRow e={e} right={<OnOff label={e.name} on={c.on} ready={v.status === "unlocked"} set={(on) => save({ chkRemind: { ...c, on } })} />} />;
  },
  "chk-every": function ChkEvery({ e }) {
    const v = useVault(), c = cleanChk(settingsData(v).chkRemind), ready = v.status === "unlocked";
    const choices = CHK_EVERY_CHOICES.includes(c.every as never) ? [...CHK_EVERY_CHOICES] : [...CHK_EVERY_CHOICES, c.every].sort((a, b) => a - b);
    return <SetRow e={e} right={
      <select className="tm-pop-sel gs-sel" value={c.every} disabled={!ready} aria-label={e.name} onChange={(ev) => { save({ chkRemind: { ...c, every: Number(ev.target.value) } }); ev.target.blur(); }}>
        {choices.map((m) => <option key={m} value={m}>{everyLabel(m)}</option>)}
      </select>} />;
  },
  "chk-sound": function ChkSound({ e }) {
    const v = useVault(), c = cleanChk(settingsData(v).chkRemind);
    return <SetRow e={e} right={<OnOff label={e.name} on={c.sound} ready={v.status === "unlocked"} set={(sound) => save({ chkRemind: { ...c, sound } })} />} />;
  },
  "chk-test": function ChkTest({ e }) {
    const c = cleanChk(settingsData(useVault()).chkRemind);
    return <SetRow e={e} right={<button type="button" className="btn quiet sm" onClick={() => { sfx.click(); if (MASTER_MAC) masterPost({ type: "rem:test", item: chkCardItem(c) }); else chkTest(); }}>Show it now</button>} />;
  },
  // Sentry mode (V1.48, views/Sentry.tsx): three simple settings.
  "sentry-battery": row(() => <SentryBatterySetting />),
  "sentry-restart": block(() => <SentryRestartSetting />),
  "sentry-restart-sleep": block(() => <SentryRestartSleepSetting />),
  "sentry-lid": block(() => <SentryLidSetting />),
  // Master 1.80 Travel mode (views/Travel.tsx).
  "travel-status": block(() => <TravelStatusSetting />),
  "travel-timer": block(() => <TravelTimerSetting />),
  "travel-radios": row(() => <TravelRadiosSetting />),
  "travel-button": row(() => <TravelButtonSetting />),
  "auto-approve": function AutoApprove({ e }) { return <SetRow e={e} body={<AutoApproveSettings state={(useMaster() as { autoApprove?: unknown } | null)?.autoApprove} />} open />; },
  // Add Telegram Bot (V1.47, views/TelegramBot.tsx): the four steps, the rules and Remove, always open.
  "telegram-bot": function TelegramBot({ e }) { return <SetRow e={e} body={<TelegramBotSettings />} open plain />; },
  // AI task API (views/TaskApi.tsx): on or off, the key, the switches, Copy for AI, always open.
  "task-api": function TaskApi({ e }) { return <SetRow e={e} body={<TaskApiSettings />} open plain />; },
  // Master 1.91 Claude widget (views/WidgetConn.tsx): off until switched on, read only unless allowed, always open.
  "claude-widget": function ClaudeWidget({ e }) { return <SetRow e={e} body={<WidgetConnSettings />} open plain />; },
  // Reply from Master: no settings page of its own (the developer, 8 Nov 2026); this opens the reply panel with no email in it.
  // V1.59 Reply in the email panel (core/inlinereply.ts): on unless switched off, on every device.
  "reply-in-panel": function ReplyInPanel({ e }) {
    const v = useVault();
    return <SetRow e={e} right={<OnOff label={e.name} on={settingsData(v).replyInPanel !== false} ready={v.status === "unlocked"} set={(on) => save({ replyInPanel: on })} />} />;
  },
  // Master 1.89 human or automated (core/mailkind.ts): both on unless switched off, saved with the other settings.
  "mail-human": function MailHuman({ e }) {
    const v = useVault();
    return <SetRow e={e} right={<OnOff label={e.name} on={settingsData(v).mailKindOff !== true} ready={v.status === "unlocked"} set={(on) => save({ mailKindOff: !on })} />} />;
  },
  "mail-human-cloud": function MailHumanCloud({ e }) {
    const v = useVault();
    return <SetRow e={e} right={<OnOff label={e.name} on={settingsData(v).mailKindCloud !== false} ready={v.status === "unlocked"} set={(on) => save({ mailKindCloud: on })} />} />;
  },
  "reply-from-ps": row(() => <button className="btn quiet sm" onClick={() => masterPost({ type: "looks", patch: { replySetup: true } })}
    data-tip="Open the reply panel" data-tip-line="Quick replies, your signature, Send now or at a random time, and the accounts that can send.">Open</button>),
  "client-emails": block(() => <ClientEmailsSettings compact />),
  "proton-bridge": block(() => <ProtonBridgeSettings />),   // Master 1.65 Proton Mail through Bridge (views/ProtonBridgeSettings.tsx)
  "whatsapp": block(() => <WhatsAppSettings />),
  "screenrec": block(() => <ScreenRecSettings />),   // Master 1.60 (views/ScreenRec.tsx)
  "gmail-replies": block(() => <MailPeople overlay={MASTER_MAC} />, false),

  // Time and reset
  "home-tz": function HomeTz({ e }) { return <SetRow e={e} right={<TzSelect homeTz={useGen().gen.homeTz} />} />; },
  "tz-names": row(() => undefined),
  // V1.65: click a zone to open it tall (views/TimeZones.tsx FocusCard). The same switch as in From the squad (squadFeatures).
  "tz-focus": function TzFocus({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature("tz-focus")} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, "tz-focus": on } })} />} />;
  },
  "auto-reset": function Reset({ e }) { return <SetRow e={e} body={<AutoResetSetting className="gs-reset" st={settingsData(useVault())} save={save} onCountdown={() => openSettings("countdown", { jump: "cd-mode" })} />} open />; },
  "day-ends": function DayEnds({ e }) {
    const v = settingsData(useVault()).dayEndsHour ?? DAY_ENDS_DEFAULT;
    return <SetRow e={e} right={
      <select className="tm-pop-sel gs-sel" value={v} aria-label={e.name} onChange={(ev) => { save({ dayEndsHour: Number(ev.target.value) }); ev.target.blur(); }}>
        <option value={0}>Midnight (no night shifts)</option>
        {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" })}</option>)}
      </select>} />;
  },
  "st-hours": function StHours({ e }) { return <SetRow e={e} right={<StHoursControls stHours={useGen().gen.stHours} />} />; },
  "screen-time": function ScreenTime({ e }) {
    const st = useMasterSettings();
    return <SetRow e={e} right={<OnOff label={e.name} on={!!st?.screenTime} ready={!!st} set={(on) => masterPost({ type: "psSettings:screenTime", on })} />} />;
  },

  // Tab overlay shortcuts (V1.47): the whole list, always open (the / then . chord is one of its shortcuts)
  "trigger-key": function Trigger({ e }) { return <SetRow e={e} body={<OpenShortcuts />} open />; },

  // Keyboard and Tab
  "tab-stays": function TabStays({ e }) {
    const st = useMasterSettings();
    const on = tabStaysShown(st, isRedAccount(useVault()));
    return <SetRow e={e} right={<OnOff label={e.name} on={on} ready={!!st} set={(v) => masterPost({ type: "psSettings:tabStays", on: v })} />} />;
  },
  // Master 1.70: the Tab blocked card (ps-mac TabBlocked.swift), on unless switched off
  "tab-blocked": function TabBlocked({ e }) {
    const st = useMasterSettings();
    return <SetRow e={e} right={<OnOff label={e.name} on={st?.tabBlocked !== false} ready={!!st} set={(on) => masterPost({ type: "psSettings:tabBlocked", on })} />} />;
  },
  "middle-click": function Middle({ e }) {
    const st = useMaster(), m = st?.middleClick;
    if (middleClickView(m, !!st)?.kind === "hidden") return null;   // Master 1.90: same rule as the card (core/middleclick.ts)
    return <SetRow e={e} className="gs-has-switch" right={<OnOff label={e.name} on={!!m?.on} ready={!!m} set={(on) => masterPost({ type: "middleClick", op: "set", on })} />} body={<MiddleClickSettings />} />;
  },
  "ignored-apps": block(() => <IgnoredAppsSetting />, false),

  // Mac
  // Dynamic Island (V1.58): its own tab with the same settings as the island settings window (views/IslandSettings.tsx).
  "island": function Island({ e }) {
    const prefs = islandPrefs(settingsData(useVault()).island);
    return <SetRow e={e} plain open body={<IslandSettingsPage prefs={prefs} save={(p) => save({ island: p } as Partial<Settings>)} />} />;
  },
  // Master 1.74 only the task on the closed island (core/island.ts TASK_ONLY_FEATURE): the same switch as in From the squad (squadFeatures).
  "island-task-only": function IslandTaskOnlyRow({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature(TASK_ONLY_FEATURE)} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, [TASK_ONLY_FEATURE]: on } })} />} />;
  },
  // Master 1.77 progress check-ins and task timers (core/islandprogress.ts, views/IslandProgressSettings.tsx): on by default.
  "island-progress": function IslandProgressRow({ e }) {
    return feature(PROGRESS_FEATURE) ? <SetRow e={e} className="gs-has-switch" right={<ProgressSwitch label={e.name} />} body={<ProgressBody />} /> : null;
  },
  // Master 1.67 Hatch: the start animation, this Mac only (ps-mac Hatch.swift); on unless switched off.
  "start-animation": function StartAnimation({ e }) {
    const st = useMasterSettings();
    return <SetRow e={e} right={<OnOff label={e.name} on={st?.launchScene !== false} ready={!!st} set={(on) => masterPost({ type: "psSettings:launchScene", on })} />} />;
  },
  // Master 1.88 the Dynamic Orb (ps-mac OrbitFeed.swift): on unless switched off, kept by this Mac, never in the vault's settings
  "dynamic-orb": function DynamicOrb({ e }) {
    const st = useOrbit();
    useEffect(() => { askOrbit(); }, []);
    return <SetRow e={e} right={<OnOff label={e.name} on={orbitShown(st)} ready={!!st} set={(v) => setOrbit(v)} />} />;
  },
  // 2.00 website rules, kept by this Mac (ps-mac SiteRules.swift): each change goes straight to it, and what it sends back is what is shown.
  "site-rules": function SiteRules({ e }) {
    const r = useMaster()?.siteRules;
    return <SetRow e={e} className="gs-has-switch" right={<OnOff label={e.name} on={!!r?.on} ready={!!r} set={(on) => masterPost({ type: "siteRules", on })} />} body={<SiteRulesBody />} />;
  },
  "afk": function Afk({ e }) {
    const on = useAfkOn();
    return <SetRow e={e} className="gs-has-switch" right={on === undefined ? undefined : <AfkControls afkOn={on} />} body={<AfkSettings />} />;
  },
  "airpods": function AirPods({ e }) {
    const g = useMaster()?.mediaGuard;
    return <SetRow e={e} className="gs-has-switch" right={<OnOff label={e.name} on={!!g?.on} ready={!!g} set={(on) => masterPost({ type: "mediaGuard", on })} />} body={<MediaGuardSettings />} />;
  },
  // Master 1.65 Audio priority: the same switch as in From the squad (squadFeatures). The order itself is in the volume mixer.
  "audio-priority": function AudioPrio({ e }) {
    const v = useVault();
    const mine = cleanSwitches(settingsData(v).squadFeatures);
    return <SetRow e={e} right={<OnOff label={e.name} on={feature("audio-priority")} ready={v.status === "unlocked"} set={(on) => save({ squadFeatures: { ...mine, "audio-priority": on } })} />} />;
  },
  "mic": function Mic({ e }) { return useMasterMic() ? <SetRow e={e} body={<div className="gs-mic"><MicPicker /></div>} open /> : null; },
  // Master 1.65 Activity monitor (views/ActivityMonitor.tsx): on or off, and how often it reads the Mac while open.
  "activity": function Activity({ e }) { const { st } = useGen(); const on = st.activityMonitor !== false;
    return feature(ACTIVITY_FEATURE) ? <SetRow e={e} right={<ActivitySetting on={on} speed={st.activitySpeed} set={save} />} body={<p className="gs-set-note">{activityNote(on)}</p>} open /> : null; },
  "network": function Net({ e }) { const { st } = useGen(); return <SetRow e={e} right={<NetworkSetting st={st} />} body={<p className="gs-set-note">{networkNote(st)}</p>} open />; },
  // The converter at the Mac's search bar (core/moneyswitch.ts): on or off, and which currencies in which order. The first one is the large one.
  "spotlight-money": function Converter({ e }) {
    const v = useVault(), st = settingsData(v), account = accountOf(v) ?? "other", ready = v.status === "unlocked", on = moneySwitch(st.squadFeatures, account), mine = moneyMine(st.moneyMine, account === "red");
    if (!featureAvailable(MONEY_FEATURE)) return null;
    return <SetRow e={e} open right={<OnOff label={e.name} on={on} ready={ready} set={(x) => save({ squadFeatures: { ...cleanSwitches(st.squadFeatures), [MONEY_FEATURE]: x } })} />}
      body={on ? <div className="gs-money-order">{MONEY_PLACES.slice(0, Math.min(MONEY_MOST, mine.length + 1)).map((label, i) => (
        <label key={label} className="gs-set-c"><span className="gs-set-note">{label}</span>
          <select className="tm-pop-sel gs-sel" value={mine[i] ?? ""} disabled={!ready} aria-label={`${label} currency`} onChange={(ev) => { save({ moneyMine: moneyPlaced(mine, i, ev.target.value) }); ev.target.blur(); }}>
            {(i >= mine.length || mine.length > 1) && <option value="">None</option>}
            {NAMED_CODES.map((c) => <option key={c} value={c}>{moneyLabel(c)}</option>)}
          </select></label>))}</div> : undefined} />;
  },
  "app-name": block(() => <AppNameSetting />, false),

  // Privacy and sharing (open source build): the "Master app is open" presence channel (src/master.ts startMasterPresence)
  "ps-presence": function MasterPresence({ e }) { return <SyncedOnOff e={e} field="psPresence" />; },
  // Receipts and Purchases (Master 1.65): the switch, and the currency a new receipt starts with (views/Purchases.tsx)
  "receipts": function ReceiptsRow({ e }) {
    const v = useVault();
    const st = settingsData(v);
    const on = onUnlessOff(st.receipts);
    return <SetRow e={e} right={<OnOff label={e.name} on={on} ready={v.status === "unlocked"} set={(x) => save({ receipts: x })} />} body={on ? (
      <div className="gs-rewind stack" style={{ gap: 8 }}>
        <p className="gs-set-note">On. Scan a receipt on your phone, then open Purchases in the Tab list. Nothing leaves your devices.</p>
        <label className="gs-set-note" style={{ display: "flex", gap: 8, alignItems: "center" }}>New receipts start in
          <select value={defaultCurrency(st.receiptCur)} onChange={(ev) => save({ receiptCur: ev.target.value })}>{CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </label>
      </div>) : <p className="gs-set-note">Off. The Purchases button is hidden. Your saved receipts stay where they are.</p>} open />;
  },
  "fuller-history": function TaskHistory({ e }) { return <SyncedOnOff e={e} field="taskHistory" />; },
  // Rewind (Master 1.64): public, on unless switched off; the line says what it keeps, Delete my Rewind data under it (views/RewindSettings.tsx)
  "rewind": function Rewind({ e }) {
    const v = useVault();
    const on = rewindOn(settingsData(v).rewind);
    return <SetRow e={e} right={<OnOff label={e.name} on={on} ready={v.status === "unlocked" && v.role === "owner"} set={(x) => void setRewindOn(x)} />} body={<RewindBody on={on} />} open />;
  },

  // Sync and account
  "local-data": function LocalData({ e }) { const s = useVault(); return s.local || hasLocalBackup() ? <SetRow e={e} body={<LocalDataSetting s={s} />} open /> : null; },
  "kept": function Kept({ e }) { const s = useVault(); return s.status === "unlocked" && !s.local ? <SetRow e={e} body={<KeptVersionsBody />} /> : null; },   // 1.93 Grace
  "capacity": function Capacity({ e }) { const s = useVault(); return s.status === "unlocked" ? <SetRow e={e} body={<CapacityBody />} /> : null; },   // capacity warnings (next release)
  "local-backup": function LocalBackup({ e }) { const s = useVault(); return s.status === "unlocked" ? <SetRow e={e} body={<LocalBackupSetting s={s} />} open={!!s.local} /> : null; },
  "project": block(() => <MasterProjectSetting />, false),
  "link-iphone": function LinkIphone({ e }) { return <LinkIphoneRow e={e} />; },
  "mac-phone-signin": function PhoneSignIn({ e }) { return <LinkIphoneRow e={e} red />; },
  "second": block(() => <SecondSwitch />, false),   // Master 1.65: its On/Off, then its settings while on
  "invite": row(() => undefined),

  // Sleep mode (V1.47): one line and a button, like Security; its settings open full screen (views/SleepSettings.tsx)
  "sleep-settings": function SleepEntryRow({ e }) { return <SetRow e={e} right={<OpenButton e={e} label="Open Sleep settings" />} />; },

  // G Squad
  "gs-share": block(() => <SharingList />),
  "squad-features": block(() => <FromTheSquad />),   // V1.58 (views/FromTheSquad.tsx)
  // V1.44: the QR code comes up as soon as the section opens (a fresh code each time; closing calls it off).
  "add-friend": function AddFriend({ e }) { return <SetRow e={e} body={<AddFriendPanel />} open plain className="af-row-set" />; },

  // About and updates
  "updates": function Updates({ e }) { const open = !!useSettingsWanted(); return <SetRow e={e} className="gs-upd-row" body={<MacUpdateRow menuOpen={open} />} open />; },
  // V1.54: one synced choice, 5 (default), 10, 15 or 30 minutes; the Mac, the website and the phone (while open) follow it at once.
  // The phone's grey line says what Android allows with the app closed.
  "update-every": function UpdateEvery({ e }) {
    const v = useVault();
    const now = cleanUpdateEvery(settingsData(v).updateEvery), ready = v.status === "unlocked";
    const line = GOS ? `${e.line} With the app closed, Android allows about every 15 minutes at most.` : e.line;
    return <SetRow e={{ ...e, line }} className="gs-upd-every" right={
      <div className={`tm-ed-seg${ready ? "" : " gs-notyet"}`} role="radiogroup" aria-label={e.name}>
        {UPDATE_EVERY_CHOICES.map((m) => <Choice key={m} selected={ready && now === m} onPick={() => { if (ready) { sfx.hover(); save({ updateEvery: m }); } }}>{m}</Choice>)}
        {/* Off: no automatic looks on any device; Check now still looks. */}
        <Choice selected={ready && now === UPDATE_EVERY_OFF} onPick={() => { if (ready) { sfx.hover(); save({ updateEvery: UPDATE_EVERY_OFF }); } }}>Off</Choice>
      </div>} />;
  },
  "whats-new": function WhatsNewRow({ e }) { return useWhatsNewReady() ? <SetRow e={e} right={<WhatsNewEntry />} /> : null; },   // no notes in this build: no row
  // Replay the start animation without restarting.
  "replay-update": function ReplayUpdate({ e }) {
    return <SetRow e={e} right={<button type="button" className="btn quiet sm" onClick={() => { sfx.click(); masterPost({ type: "psSettings:replayHatch" }); }}>Replay</button>} />;
  },
  // Master Cake: the logo reveal again (ps-mac Cake.swift replayReveal). Esc skips it.
  "replay-reveal": function ReplayReveal({ e }) {
    return <SetRow e={e} right={<button type="button" className="btn quiet sm" onClick={() => { sfx.click(); masterPost({ type: "psSettings:replayReveal" }); }}>Replay</button>} />;
  },
  "setup": function Setup({ e }) {
    return (<>
      {/* Minecraft mode is switched off (core/mcmode.ts): switched on, its card sits here, above the setup menu. */}
      {MINECRAFT_ENABLED && <MinecraftEntry onOpen={() => openSettings(null)} />}
      <SetRow e={e} right={<WelcomeEntry />} />
    </>);
  },
  "tips": row(() => <TipsAgainEntry />),
  "tour-again": row(() => <TourAgainEntry />),
  "tips-show": function TipsShow({ e }) { return <SyncedOnOff e={e} field="tipsShow" />; },
  // V1.57 Settings, Controls: Invert swipe (off unless switched on; core/lists.ts swipeSign).
  "invert-swipe": function InvertSwipe({ e }) {
    const v = useVault();
    return <SetRow e={e} right={<OnOff label={e.name} on={settingsData(v).swipeInvert === true} ready={v.status === "unlocked"} set={(on) => save({ swipeInvert: on })} />} />;
  },
  "examples": function Examples({ e }) {
    const s = useVault();
    const set = settingsData(s);
    if (s.status !== "unlocked" || !hasExamples(set.examples, s.docs.values(), set.aware, set.timelines)) return null;
    return <SetRow e={e} body={<ExamplesEntry />} open />;
  },
  "version": function Version({ e }) {
    const { calm } = useContext(RowContext);   // the new Settings has What's new in the row above and beside the version on its first page
    return <SetRow e={e} right={<><span className="gs-ver-v">{appName()} {__MASTER_VERSION__.name || "dev"}{__MASTER_VERSION__.keyword ? <em>{__MASTER_VERSION__.keyword}</em> : null}</span>{!calm && <WhatsNewButton />}</>} />;
  },
};

/** V1.56 Edit mode sounds (core/editsounds.ts): On plays a soft sample as it turns on. */
function EditSoundsSwitch() {
  const on = editSoundsOn(settingsData(useVault()));
  return (
    <div className="tm-ed-seg" role="radiogroup" aria-label="Edit mode sounds">
      <button type="button" role="radio" aria-checked={on} className={`dwell${on ? " on" : ""}`} onClick={() => { if (!on) { save({ editSounds: true }); editSfx("edit-save", true); } }}>On</button>
      <button type="button" role="radio" aria-checked={!on} className={`dwell${!on ? " on" : ""}`} onClick={() => { if (on) { sfx.hover(); save({ editSounds: false }); } }}>Off</button>
    </div>
  );
}
