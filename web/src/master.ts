import { routineCalendarDocs, routineSyncHealthy, saveRoutine, setRoutineMirrorSync, startMapBlock } from "./routinewatch";
// Master, the Mac app. It runs this same code (built with `--mode ps`) inside a small native shell
// (~/Projects/ps/mac) and shows only the To-do page. The shell also has a see-through window
// that floats over every app while Tab is held; it shows the same task map, fed from here.
//
// Bridge, all in memory inside the app (nothing is stored or sent anywhere):
//   page  -> shell: window.webkit.messageHandlers.ps.postMessage(json)
//   shell -> page:  window.__ps.apply(msg)  (main window)  /  window.__psOverlay.load(state)  (overlay)
import { canBeP1 } from "./core/repeatp1";
import { cleanCurrency } from "./core/receiptparse";
import { addDraftReminder, addTimeReminder, cleanTimeRemind } from "./core/nlremind";
import { cleanCols, cleanSpeed } from "./core/activitymon";
import { RCPT_KIND, cleanReceipt } from "./core/receipts";
import { removeReceipt } from "./receipts";
import { useSyncExternalStore } from "react";
import { localKeyMessage } from "./core/localholders";
import { localMirrorOut, localOp, localSubscribe, setLocalMirror } from "./localfirst";
import { startCarryLook } from "./carry187";
import { CARRY_FILE, acceptCarry, carriedNow, carryFor, carryOpenedOp, carryShown, dropCarry, okSid } from "./core/carry";
import { mailSwitchChanged, serverTime, __mirrorLoad, heldAccount, lock, nudge, onLiveRenewed, put, reconnect, refreshGmail, remove, saveLocalCalendar, sb, setMirrorWriter, setPkgLog, setMasterKeepOpen, setMasterRememberHook, unlockRemembered, unlockToken, vaultStore, sync } from "./core/vault";
import { calendarSnap, campaignStats, latestBrief, openReplies, settings, settingsData } from "./core/select";
import { DIMX_COLORS, DIMX_FX, DIMX_SIZES, type ClientRec, type DimxItem, type DimxStyle, type Doc, type Goal, type Reply, type Settings, type TimelineItem, type Todo } from "./core/model";
import { addTodo, saveResumeContext, approveSuggestion, awareDone, awareToList, awareUndone, suggestionToAware, suggestionToDimx, saveScreenTime, saveScreenLine, deleteTodo, dismissSuggestion, saveSettings, setReplyHandled, setTodoOrder, setWorkingOn, subtaskOp, toggleTodo, setTodoDone, setTodosDone, clearTodos, reviveTodos, buryTodos, restoreTodo, updateTodo, addMatchAddr, setMailRule, saveDraft, moveTasks, ungroupTasks, moveTaskToIdea, moveIdeaToTask, tidyMoves, setDnd, setJournal, saveTabLayout, saveRemind, savePhoneLayout } from "./core/actions";
import { bridgeEndDay, cleanEod, cleanGateKey, eodGate, eodStore, setEodLog, undoEndDay } from "./endday";
import { followMacDesign } from "./master/mac/on";
import { startMacTurn } from "./master/mac/turn";
import { startMacFollow } from "./master/mac/follow";
import { cleanDimxOp } from "./core/dimxmove";
import { cleanMailRuleOp } from "./core/mailrules";
import { cleanGroups, cleanSecOrder, type TaskMove } from "./core/groups";
import { LIST_NAME_MAX, cleanPagesLooks, tidyName } from "./core/lists";
import { gmailThreadLink, replierName } from "./core/mail";
import { meetPrefs, privateAskMessage, startMeetAlerts } from "./meetwatch";
import { meetingReminderMessage, refreshMeetingReminders, startMeetingReminders } from "./meetingreminders";
import { cleanMeetingTiming, meetingTitleKeywordPatch } from "./core/meetingreminder";
import { notify } from "./core/notify";
import { primeSfx } from "./ui/sfx";
import { validTz } from "./core/tz";
import { cleanRepeat } from "./core/repeat";
import { cleanSubOp } from "./core/subtasks";
import { isProtectedApp } from "./core/protected";
import { cleanTimeline, clipTimeline, LINE_HOURS, type Timeline } from "./core/stline";
import { cleanTimelines } from "./core/timelines";
import { widgetOpPatch } from "./core/timelinewidgets";
import { liveTimelineIds, startTlWatch, tlwResend } from "./tlwatch";
import { todayISO } from "./ui/kit";
import { applyScreen } from "./core/screenfit";
import { relayoutNow } from "./ui/relayout";
import { bgDesign, lvLookPatch, p1Color, p1Design } from "./core/prio";
import { bgBright } from "./core/bgbright";
import { cleanPicks, cleanName as cleanDevName } from "./core/devicebg";
import { setDeviceNameHint } from "./devicebeat";
import { cleanCrops } from "./core/bgcrop";
import { rainAmount, rainKind } from "./core/rain";
import { nbDesign } from "./core/notebook";
import { CAMPAIGNS_ON } from "./core/features";
import { privatePatch } from "./core/privateends";
import { isCrmLook } from "./core/crmdata";
import { chooseDesign, cleanDesignOp } from "./core/designs";
import { cleanSwitches } from "./core/features";   // V1.58 "From the squad" switches (cleanLooks)
import { startFeatureSync } from "./featuresync";
import { liveForMirror, liveStore, refreshCampaignsLive, setLiveAsker, setLiveMirror } from "./core/campaignsLive";
import { cleanTgPrefs } from "./core/tgbot";
import { cleanSentry } from "./core/sentry";
import { startTgBot, tgShellMessage } from "./tgbot";
import { protonShellMessage } from "./core/protonmail";
import { aiDoneMessage } from "./aidone";
import { bindOrbitShell, orbitShellMessage } from "./orbit";
import { apiMessage, apiOverlayMessage } from "./taskapi";
import { runWidgetOp, setWidgetRelay, startWidgetConn, widgetMessage } from "./widgetconn";
import { cleanPairOp } from "./core/pairengine";
import { mainPair, pairForMirror, runPairOp, setPairMirror } from "./core/pairmac";

/** Outline and background settings from the Tab list window: only known looks, numbers 0 to 100. */
export function cleanLooks(p: Record<string, unknown>): Partial<Settings> {
  const o: Partial<Settings> = {};
  const pct = (v: unknown) => Math.max(0, Math.min(100, Math.round(Number(v))));
  if (typeof p.tmP1Style === "string") o.tmP1Style = p1Design(p.tmP1Style);
  if (p.p1Color === null) o.p1Color = null;                                         // the Priority 1 colour picker: back to the look's own colours
  else if (p1Color(p.p1Color)) o.p1Color = p1Color(p.p1Color);
  if (typeof p.tmAddAdvanced === "boolean") o.tmAddAdvanced = p.tmAddAdvanced;
  if (p.tmLvLook && typeof p.tmLvLook === "object") o.tmLvLook = lvLookPatch(p.tmLvLook, 0, {});   // Master 1.73: the Priority 2, 3... group looks, cleaned
  if (typeof p.tmBg === "string") o.tmBg = bgDesign(p.tmBg);
  if (Number.isFinite(Number(p.tmBgIntensity)) && p.tmBgIntensity !== null) o.tmBgIntensity = pct(p.tmBgIntensity);
  if (Number.isFinite(Number(p.tmBgFrequency)) && p.tmBgFrequency !== null) o.tmBgFrequency = pct(p.tmBgFrequency);
  if (typeof p.tmBgSound === "boolean") o.tmBgSound = p.tmBgSound;
  if (Number.isFinite(Number(p.tmBgVolume)) && p.tmBgVolume !== null) o.tmBgVolume = pct(p.tmBgVolume);
  if (Number.isFinite(Number(p.tmBgVideoBright)) && p.tmBgVideoBright !== null && p.tmBgVideoBright !== "") o.tmBgVideoBright = bgBright(p.tmBgVideoBright);   // core/bgbright.ts
  if (p.tmBgPhone === null) o.tmBgPhone = null;                                       // the phone back to Same as my Mac (core/bgcrop.ts, V1.47)
  else if (typeof p.tmBgPhone === "string" && bgDesign(p.tmBgPhone) === p.tmBgPhone) o.tmBgPhone = p.tmBgPhone;
  if (p.tmBgDev && typeof p.tmBgDev === "object") o.tmBgDev = cleanPicks(p.tmBgDev);   // a background for each device (core/devicebg.ts, Master 1.65)
  { const d = cleanDesignOp(p.designOp); if (d) o.designs = chooseDesign(settingsData(vaultStore.get()).designs, d.k, d.v, serverTime(Date.now())); }   // New or Old for another device (core/designs.ts)
  if (p.tmBgCrop && typeof p.tmBgCrop === "object") o.tmBgCrop = cleanCrops(p.tmBgCrop);   // how each background fits the phone
  if (typeof p.tmRain === "string") o.tmRain = rainKind(p.tmRain);                       // rain over the list (core/rain.ts, V1.40)
  if (p.tmRainAmount !== undefined && p.tmRainAmount !== null && Number.isFinite(Number(p.tmRainAmount))) o.tmRainAmount = rainAmount(p.tmRainAmount);
  if (p.tmTrail && typeof p.tmTrail === "object") o.tmTrail = trailPrefs(p.tmTrail);   // the Mouse trail (core/trail.ts, V1.43)
  if (typeof p.tmWorkStyle === "string") o.tmWorkStyle = workStyle(p.tmWorkStyle);   // the Working on looks (core/looks.ts WORK_STYLES)
  if (p.theme === "light" || p.theme === "dark" || p.theme === "system") o.theme = p.theme;
  if (p.tmTheme === "light" || p.tmTheme === "dark") o.tmTheme = p.tmTheme;
  if (typeof p.tmNotebook === "string") o.tmNotebook = nbDesign(p.tmNotebook);           // the Notebook looks (core/notebook.ts)
  const crmLook = (p.crmAppearance as { look?: unknown } | null)?.look;
  if (isCrmLook(crmLook)) o.crmAppearance = { look: crmLook };
  Object.assign(o, cleanAppearance(p));                                                  // the Master look, accent, density, text, font (core/looks.ts)
  if (typeof p.tmDailyFirst === "boolean") o.tmDailyFirst = p.tmDailyFirst;
  if (Array.isArray(p.tmSecOrder)) o.tmSecOrder = cleanSecOrder(p.tmSecOrder);
  // Master 1.68: when it came on, stamped here with this page's clock (core/privateends.ts: it ends with the meeting).
  if (typeof p.privateMode === "boolean") Object.assign(o, privatePatch(p.privateMode, Date.now()));
  // Master 1.90 Timeline widgets (core/timelinewidgets.ts): one change from the Tab list (place, move, remove, Undo, reminders, desktop),
  // checked and worked out here on this window's own current record, so an older copy in the Tab list never writes over it.
  if (p.timelineWidgetOp && typeof p.timelineWidgetOp === "object") {
    const st = settings(vaultStore.get())?.data;
    const w = st ? widgetOpPatch(p.timelineWidgetOp, st, liveTimelineIds(st, Date.now()), Date.now()) : null;
    if (w) Object.assign(o, w);
  }
  if (p.island && typeof p.island === "object") o.island = patchIslandPrefs(settings(vaultStore.get())?.data.island, p.island);
  { const c = clockChange(p.islandClock); if (c) o.islandClock = clockWrite(settings(vaultStore.get())?.data.islandClock, c); }
  { const op = cleanLookFxOp(p.lookFx); if (op) o.lookFx = applyLookFx(settings(vaultStore.get())?.data.lookFx, op); }   // Master 1.87 saved colours, the island's text colour and effect (core/lookfx.ts)   // Master 1.80 the island's timer (core/islandclock.ts)
  // Pomodoro (core/pomodoro.ts, V1.58): its Settings section; switched off, a timer that is running stops too.
  if (p.pomodoro && typeof p.pomodoro === "object") { o.pomodoro = pomoPrefs(p.pomodoro); if (!o.pomodoro.on) o.pomoRun = null; }
  if (p.pomoIntro === true) o.pomoIntro = true;                                    // the first Pomodoro card was answered
  if (p.standAsk === true) o.standAsk = true;                                      // the first stand-up's question was seen (core/standup.ts, V1.59)
  if (p.standup && typeof p.standup === "object") o.standup = standPrefs(p.standup);   // Stand-up reminders (core/standup.ts, V1.58)
  if (p.calChoices && typeof p.calChoices === "object") o.calChoices = cleanChoices(p.calChoices);   // which calendars are Show only or Off (core/calpick.ts, 15 Nov 2026)
  if (p.meetBubble && typeof p.meetBubble === "object") o.meetBubble = meetBubblePrefs(p.meetBubble);   // the next meeting bubble (core/meetbubble.ts, V1.58)
  Object.assign(o, cleanMeetingTiming(p));
  if (Array.isArray(p.tmGroups)) o.tmGroups = cleanGroups(p.tmGroups);
  Object.assign(o, cleanPagesLooks(p));                                              // V1.55: the developer's lists, their names, the swipe direction (core/lists.ts)
  if (Array.isArray(p.tmSubOpen)) o.tmSubOpen = p.tmSubOpen.filter((x): x is string => typeof x === "string" && x.length <= 64).slice(-200);
  if (typeof p.netMonitor === "boolean") o.netMonitor = p.netMonitor;
  if (typeof p.activityMonitor === "boolean") o.activityMonitor = p.activityMonitor;   // Master 1.65 Activity monitor (core/activity.ts)
  if (p.activitySpeed !== undefined) o.activitySpeed = cleanSpeed(p.activitySpeed);
  if (Array.isArray(p.activityCols)) o.activityCols = cleanCols(p.activityCols);
  // Mac settings in the Tab list (V1.23, the main window is gone): the midnight reset. (The "Shall I end my day
  // now?" prompt and its settings were removed on 2 Nov 2026, the developer: "Remove it completely".)
  if (p.autoReset === "midnight" || p.autoReset === "off") o.autoReset = p.autoReset;
  if (okResetAt(p.autoResetAt)) o.autoResetAt = p.autoResetAt;                       // the time it runs, your day starts then (core/resetday.ts)
  if (typeof p.briefSeen === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(p.briefSeen)) o.briefSeen = p.briefSeen;
  { const v = cleanSeen(p.whatsNewSeen); if (v) o.whatsNewSeen = v; }               // What's new handled up to this version (core/whatsnew.ts, V1.36)
  { const v = cleanWelcomeDone(p.welcomeDone); if (v) o.welcomeDone = v; }        // the welcome tour was finished or put off (core/welcome.ts, G Squad)
  if (p.tipsSeen && typeof p.tipsSeen === "object") o.tipsSeen = mergeTipsSeen(settingsData(vaultStore.get()).tipsSeen, p.tipsSeen);   // the first use tips seen, merged with this vault's newest (core/tips.ts, V1.55)
  if (p.popupsSeen && typeof p.popupsSeen === "object") o.popupsSeen = mergePopupsSeen(settingsData(vaultStore.get()).popupsSeen, p.popupsSeen);   // the "new in this version" pop-ups seen, merged with this vault's newest (core/newpopups.ts, V1.56)
  if (p.walkSeen && typeof p.walkSeen === "object") o.walkSeen = mergeWalkSeen(settingsData(vaultStore.get()).walkSeen, p.walkSeen);   // the "what is new" walkthrough steps seen, merged with this vault's newest (core/walkthrough.ts, V1.58)
  if (Array.isArray(p.tmNumPeople)) o.tmNumPeople = cleanPeople(p.tmNumPeople);   // Numerology (views/Numerology.tsx)
  if (p.gym && typeof p.gym === "object") o.gym = gymPrefs(p.gym);                  // the gym reminder (core/gym.ts, Fitness settings)
  if (p.sleepMode && typeof p.sleepMode === "object") o.sleepMode = sleepLookPatch(p.sleepMode, settingsData(vaultStore.get()));   // Sleep mode (core/sleepmode.ts, V1.40)
  if (p.sentry && typeof p.sentry === "object") o.sentry = cleanSentry(p.sentry);                  // Sentry mode (core/sentry.ts, V1.48)
  Object.assign(o, newLooks(p));                                                     // the NEW badge: on, minutes, one clicked away (core/newbadge.ts, V1.33)
  Object.assign(o, cleanTickSoundLooks(p));                                          // the tick sound (core/ticksound.ts, V1.34)
  Object.assign(o, cleanAddLooks(p));                                                // the Add task button: colour and click animation (core/addbutton.ts, V1.34)
  Object.assign(o, cleanOverdueLook(p));                                             // the Overdue card: colours and effect (core/overduelook.ts, V1.44)
  Object.assign(o, cleanPanelPatch(p));                                              // panel colours and videos, the background's trim and crop (core/panellook.ts, Master 1.80)
  if (typeof p.tmTypedPrio === "boolean") o.tmTypedPrio = p.tmTypedPrio;
  if (p.tgBot && typeof p.tgBot === "object") o.tgBot = cleanTgPrefs(p.tgBot);          // Add Telegram Bot: start word and linked chat (core/tgbot.ts, V1.47)             // typed P1, P2, P3 in a new task (core/typedprio.ts, V1.40)
  Object.assign(o, cleanNoteLook(p));                                                // notification cards: colour and sound per kind (core/notelook.ts, V1.36)
  Object.assign(o, cleanListLooks(p));                                               // To do list behaviour: Completed or Disappear, shown, how long (core/completed.ts, V1.34)
  if (p.tmAudio && typeof p.tmAudio === "object") o.tmAudio = cleanAudio(p.tmAudio);   // Headphones mode's old lists (core/audiomode.ts, V1.40 to 1.64): still cleaned when an older Master saves them; 1.65 uses Audio priority on the Mac
  if (p.updateEvery !== undefined && p.updateEvery !== null) o.updateEvery = cleanUpdateEvery(p.updateEvery);   // Check for updates every: 5, 10, 15, 30 or 0 = Off (core/updateevery.ts)
  // Open source off switches (missing = on): G Squad auto join, the "Master app is open" presence, the first use tips.
  if (typeof p.squadAutoJoin === "boolean") o.squadAutoJoin = p.squadAutoJoin;
  if (typeof p.psPresence === "boolean") o.psPresence = p.psPresence;
  if (typeof p.tipsShow === "boolean") o.tipsShow = p.tipsShow;
  // 24 Dec 2026: these were never on this list, so on the Mac a click on them in Settings was dropped (tests/settings-saves.test.ts).
  if (typeof p.taskHistory === "boolean") o.taskHistory = p.taskHistory;
  if (typeof p.tmNlRemind === "boolean") o.tmNlRemind = p.tmNlRemind;
  if (typeof p.dayEndsHour === "number" && Number.isInteger(p.dayEndsHour) && p.dayEndsHour >= 0 && p.dayEndsHour < 24) o.dayEndsHour = p.dayEndsHour;
  if (typeof p.chatFade === "number") o.chatFade = chatFade(p.chatFade);
  if (typeof p.aiNotes === "string") o.aiNotes = aiNotesMode(p.aiNotes);
  if (p.intel && typeof p.intel === "object") o.intel = intelPrefs(p.intel);
  if (p.posture && typeof p.posture === "object") o.posture = posturePrefs(p.posture);
  if (p.welcomeBack && typeof p.welcomeBack === "object") o.welcomeBack = welcomePrefs(p.welcomeBack);
  if (p.workoutMac && typeof p.workoutMac === "object") o.workoutMac = summaryPrefs(p.workoutMac);
  if (typeof p.receipts === "boolean") o.receipts = p.receipts;   // Settings, Receipts and Purchases (Master 1.65)
  if (typeof p.receiptCur === "string") o.receiptCur = cleanCurrency(p.receiptCur);   // the currency a new receipt starts with
  if (typeof p.replyInPanel === "boolean") o.replyInPanel = p.replyInPanel;   // Settings, Reply in the email panel (V1.59)
  if (typeof p.mailKindOff === "boolean") o.mailKindOff = p.mailKindOff;   // Settings, Sort automated emails (Master 1.89, core/mailkind.ts)
  if (typeof p.mailKindCloud === "boolean") o.mailKindCloud = p.mailKindCloud;   // Settings, Let Claude or Codex check emails (Master 1.89)
  if (p.chkRemind && typeof p.chkRemind === "object") o.chkRemind = cleanChk(p.chkRemind);   // Settings, Checklist Reminder (Master 1.65, core/chkremind.ts)
  if (p.countdown && typeof p.countdown === "object") o.countdown = cdPatch(CD_DEFAULTS, cleanCd(p.countdown));   // Settings, Countdown text (Master 1.70, core/daycount.ts): only what differs from the defaults
  if (p.timeEst && typeof p.timeEst === "object") o.timeEst = cleanTe(p.timeEst);   // Settings, Your list, time estimates (Master 1.65, core/timeest.ts)
  if (p.estWarnDay === null || (typeof p.estWarnDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.estWarnDay))) o.estWarnDay = p.estWarnDay as string | null;   // the overload line, once a day
  if (typeof p.swipeInvert === "boolean") o.swipeInvert = p.swipeInvert;   // Settings, Controls, Invert swipe (V1.57)
  if (p.squadFeatures && typeof p.squadFeatures === "object") o.squadFeatures = cleanSwitches(p.squadFeatures);   // Settings, From the squad (V1.58, core/features.ts)
  // V1.56 Saved looks: only the device kinds this change names, merged into the vault's newest (core/looksprofiles.ts).
  if (p.looksSaved && typeof p.looksSaved === "object") o.looksSaved = mergeLooksKinds(settingsData(vaultStore.get()).looksSaved, cleanLooksStore(p.looksSaved, cleanLookData));
  { const m = cleanMoneyMine(p.moneyMine); if (m) o.moneyMine = m; }   // the converter's currencies (core/moneyswitch.ts)
  if (typeof p.editSounds === "boolean") o.editSounds = p.editSounds;   // V1.56 Edit mode sounds (core/editsounds.ts)
  { const d = p.dndIslandOp === "on" || p.dndIslandOp === "off" ? dndIslandPatch(p.dndIslandOp, settingsData(vaultStore.get())) : null; if (d) o.dndIsland = d.dndIsland; }   // Master 1.80 the moon on the island switch (core/dndisland.ts)
  return o;
}
import { cleanChk } from "./core/chkremind";
import { summaryPrefs } from "./core/workoutsummary";
import { welcomePrefs } from "./core/welcomeback";
import { posturePrefs } from "./core/posture";
import { intelPrefs } from "./core/intelrec";
import { aiNotesMode } from "./core/aimessage";
import { chatFade } from "./core/chatdone";
import { fitOpInUnlock, lullSidNow, lullStatusMessage, startLullaby } from "./sleepmode/lullaby";
import { islandMessage, islandNow, islandProgressTest, islandStandTest, startIsland } from "./island";
import { intelMessage, startIntel } from "./intel";
import { lowPower } from "./core/lowpower.ts";
import { bindLowPowerShell, lowPowerPatch, lowPowerShellMessage, lpForShell, setLowPowerMirror, startLowPowerMirror } from "./lowpower";
import { runPomoOp, startPomodoro } from "./pomodoro";
import { cleanOp, pomoPrefs } from "./core/pomodoro";
import { standPrefs } from "./core/standup";
import { CD_DEFAULTS, cdPatch, cleanCd } from "./core/daycount";
import { startDayCount } from "./daycount";
import { meetBubblePrefs } from "./core/meetbubble";
import { cleanChoices, sameChoices, tidyChoices } from "./core/calpick";
import { cleanAppearance, workStyle } from "./core/looks";
import { trailPrefs } from "./core/trail";
import { cleanLooksStore, mergeLooksKinds } from "./core/looksprofiles";
import { cleanLookData } from "./core/maclook";
import { cleanMoneyMine } from "./core/moneyswitch";
import { okResetAt } from "./core/resetday";
import { startDnd } from "./dnd";
import { cleanAudio } from "./core/audiomode";
import { startMasterStatus } from "./masterstatus";
import { linkAct, linkMirrorOut, linkStore, setLinkMirror } from "./core/linkwatch";   // Master 1.89 link
import { capMirrorOut, capNativeState, capOp, capStore, deviceCapMessage, setCapMirror } from "./capacity";   // capacity warnings (next release)
import { linkCardMessage, startLinkCard } from "./linkcard";
import { cleanDndOp } from "./core/dnd";
import { dndIslandPatch } from "./core/dndisland";
import { patchIslandPrefs } from "./core/island";
import { applyLookFx, cleanLookFxOp } from "./core/lookfx";
import { cleanRules } from "./core/rules";
import { mailOnSnap } from "./core/mailsnap";
import { clearQuietMail, dismissEmailPanel, irepFeed, mailCardMessage, startMailCards } from "./mailcards";
import { markPerson } from "./mailkind";   // Master 1.89 human or automated (core/mailkind.ts)
import { cleanPersonOp } from "./core/mailkind";
import { cleanScopes } from "./core/taskapi";
import { cleanReplyCardId, leadRowsBoth, setLeadMirror } from "./core/overlaymail";
import { leadCards } from "./core/leadcards";
import { requestWaReply } from "./core/wareplyopen";
import { requestMailOpen } from "./core/mailopen";
import { cleanReplyPatch, openReplyFor, openReplySetup, replyMessage, runMailReplyOp, sendInlineOrSay, startReplyEngine } from "./replyengine";
import { cleanInlineSend } from "./core/inlinereply";
import { cleanWaOp, runWaOp } from "./core/waops";
import { notesCardMessage, startNotesCard } from "./notescard";
import { rebootWarnMessage, startRebootWarn } from "./rebootwarn";
import { ackGymDay, gymCardMessage, gymWake, startGymWatch } from "./gymwatch";
import { deleteRewind, rewindActive, rewindAys, setRewindOn, setRewindRelay } from "./rewind";
import { cleanWaPatch } from "./core/whatsapp";
import { saveWaPrefs, setWaPrefsRelay } from "./core/waactions";
import { okFeedId } from "./core/calfeeds";
import { calLinkNow, calRefreshIfStale, calRefreshNow, localCalAnswered, localCalNudge, localCalReplyOwner, pauseLocalCal, setLocalCalReader, startCalRefresh } from "./calrefresh";
import { CAL_OFF_SNAP, localSnap, localStatusPatch } from "./core/localcal";
import { calStatus, cleanCalStatus } from "./core/calstatus";
import { applyMeetHide, cleanMeetHideOp } from "./core/meethide";
import { cleanLessonOp } from "./core/lessons";
import { lessonIslandShown, lessonSaid, setLessonIsland } from "./lessons";
import { gymPrefs } from "./core/gym";
import { newLooks } from "./newbadge";
import { radarDraft } from "./core/radarLive";
import { tidyRadarState, type RadarState } from "./core/radar";
import { bgAllowed, startBgVault } from "./core/bgvault";
import { cleanSecondOp, runSecondOp, secondLocal, secondMessage, secondStore, setSecondMirror, startSecond, stopSecond } from "./second/store";
import { secondOnSnap } from "./core/secondsnap";
import { cleanPeople } from "./core/numerology";
import { cleanListLooks, cleanTodoOp, type TodoOp } from "./core/completed";
import { cleanTickSoundLooks } from "./core/ticksound";
import { cleanAddLooks } from "./core/addbutton";
import { cleanOverdueLook } from "./core/overduelook";
import { cleanPanelPatch } from "./core/panellook";
import { cleanNoteLook } from "./core/notelook";
import { startNoteLook } from "./notelook";
import { startScreenPrefs } from "./screenprefs";
import { startMoneyPrefs } from "./moneyprefs";
import { writeMacWake } from "./sleepmode/wake-relay";
import { clearSpentOnce, writeMacOnce } from "./sleepmode/once";
import { screenRelayMessage, startScreenRelay } from "./second/screenrelay";
import { startSentryPrefs } from "./sentryprefs";
import { cleanSeen } from "./core/whatsnew";
import { cleanWelcomeDone } from "./core/welcome";
import { mergeTipsSeen } from "./core/tips";
import { mergePopupsSeen } from "./core/newpopups";
import { mergeWalkSeen } from "./core/walkthrough";
import { cleanUpdateEvery } from "./core/updateevery";
import { presenceOn } from "./core/offswitches";
import { startExamples } from "./examples";
import { deleteExamples, undoExamples, renameDevice } from "./core/actions";
import { runClientsOp, setClientsRelay } from "./core/clientsact";
import { applyCrmFileReply, cancelCrmFileRequests, clearCrmFileTransfers, runCrmFileRequest, setCrmFileRelay } from "./core/crmfilebridge";
import { applyKeptReply, cancelKeptRequests, relayDraft, runKeptRequest, setKeptRelay } from "./core/keptbridge";
import { setDraftRelay } from "./core/drafts";
import { cleanLevelTag, runAddMsg } from "./core/addtask";
import { cleanClientsOp, cleanDeadline } from "./core/clientsop";
import { recentPrivate } from "./core/privatenotes";
import { cleanTzOp } from "./core/tzpeople";
import { cleanTzZonesOp } from "./core/tzzones";
import { cleanLayoutOp } from "./core/tablayout";
import { cleanPhoneLayoutOp } from "./core/phonelayout";
import { cleanRemindOp, mergeRemind } from "./core/remind";
import { remShellMessage, remWake, startRemWatch } from "./remwatch";
import { postureShellMessage, startPostureWatch } from "./posturewatch";
import { startChkWatch } from "./chkwatch";
import { cleanTimeOp, runTimeOp } from "./core/timesave";
import { cleanEst, cleanTe } from "./core/timeest";
import { cleanCheckEvery } from "./core/islandprogress";
import { clockChange, clockWrite } from "./core/islandclock";
import { sleepAccount, sleepLookPatch } from "./core/sleepmode";
import { lullOriginSid } from "./core/lullaby";
import { saveProductivityPreference } from "./productivityprefs";
import { taskViewRequest } from "./taskviewwrites";
import { PLAN_ACK, type PlanReply } from "./core/planbridge";
import { taskViewWritable } from "./core/smartviews";
import { dirCardMessage, runSquadOp, squadStore, squadView, startSquad } from "./squad/engine";
import { boardWake, runBoardOp, startSquadBoard } from "./squad/board";
import { setGymScreen } from "./squad/presence";
import { cleanSquadOp } from "./squad/view";
import { setSquadMirror } from "./squad/mirror";
import { chatCardMessage, chatStore, chatView, runChatOp, startChat } from "./squad/chatengine";
import { cleanChatOp } from "./squad/chatview";
import { dropWaiting, holdWhileMoving } from "./pageway";
import { setChatMirror } from "./squad/chatmirror";
import { gymStore, gymView, runGymOp, startGymSquad } from "./squad/gym";
import { cleanSbOp, runSbOp, sbShareStore, sbShareView, setSbMirror } from "./squad/sbshare";
import { cleanGymOp, setGymMirror } from "./squad/gymview";

export const MASTER_MAC = import.meta.env.MODE === "ps";
const SECOND_KINDS = new Set<string>(["sdev", "spair", "sjob", "sjobst", "smsg", "sfile", "sack", "sstat", "scmd", "sidx", "sget"]);
// Fitness (programs, workouts, its settings): a screen inside the Tab list since 2 Nov 2026 (the pop-out window is
// gone), so the list gets a copy and its writes come back here (vault.ts setMirrorWriter). Nothing else is written from there.
const FIT_KINDS = new Set<string>(["fprog", "fwork", "fit", "fsleep", "fact"]);
// The Tab list also writes receipts (Master 1.65, Purchases: Add by typing, a fixed receipt, a deleted one); they go the same way and are cleaned again here.
const TAB_KINDS = new Set<string>([...FIT_KINDS, RCPT_KIND]);
const okId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9-]{8,64}$/.test(v);
/** One Fitness write from the Tab list, checked: only Fitness kinds, only Fitness records removed. */
async function runFitOp(o: unknown) {
  const w = (o && typeof o === "object" ? o : {}) as { op?: unknown; kind?: unknown; id?: unknown; data?: unknown; sid?: unknown };
  if (!okId(w.id)) return;
  // Gate 2 round 3 (Astra 2): only a write made in this unlock (the session the Tab list's mirror named when it was made).
  if (!fitOpInUnlock(w.sid)) { masterPost({ type: "log", text: "fitness: a save from the Tab list was from another unlock, not saved" }); return; }
  const have = vaultStore.get().docs.get(w.id);
  if (w.op === "put" && typeof w.kind === "string" && TAB_KINDS.has(w.kind) && w.data && typeof w.data === "object" && (!have || have.kind === w.kind)) {
    const data = w.kind === RCPT_KIND ? cleanReceipt(w.data) : w.data;
    if (data) await put(w.kind as Doc["kind"], data, { id: w.id, ws: null });
  } else if (w.op === "remove" && have && TAB_KINDS.has(have.kind)) { if (have.kind === RCPT_KIND) await removeReceipt(w.id); else await remove(w.id); }   // a receipt takes its sealed photo with it
}
/** People on the Time zones screen (core/tzpeople.ts), added, renamed, moved or taken off in the Tab list: checked
 *  again here, and only ever a tzperson record is written or removed. */
async function runTzOp(v: unknown) {
  const o = cleanTzOp(v);
  if (!o) return;
  const have = vaultStore.get().docs.get(o.id);
  if (have && have.kind !== "tzperson") return;
  if (o.op === "put") await put("tzperson", o.data, { id: o.id, ws: null });
  else if (have) await remove(o.id);
}
/** Your list of clocks (core/tzzones.ts), changed in the Tab list: checked again here, only ever a tzzones record. */
async function runTzZonesOp(v: unknown) {
  const o = cleanTzZonesOp(v);
  if (!o) return;
  const have = vaultStore.get().docs.get(o.id);
  if (have && have.kind !== "tzzones") return;
  if (o.op === "put") await put("tzzones", o.data, { id: o.id, ws: null });
  else if (have) await remove(o.id);
}
/** The Tab list's Edit mode (core/tablayout.ts): its one small layout record, checked again here. A save from the
 *  list becomes a save of the newest copy (only when a place changed); only ever a tablayout record is removed. */
async function runLayoutOp(v: unknown) {
  const o = cleanLayoutOp(v);
  if (!o) return;
  const have = vaultStore.get().docs.get(o.id);
  if (have && have.kind !== "tablayout") return;
  if (o.op === "put") await saveTabLayout(o.data, o.id);
  else if (have) await remove(o.id);
}
/** V1.56 the phone layout editor in the Tab list's Edit overview (core/phonelayout.ts): one phone kind's record,
 *  checked again here, saved only when it changed. The Tab list never removes one. */
async function runPhoneLayoutOp(v: unknown) {
  const o = cleanPhoneLayoutOp(v, vaultStore.get().red);
  if (!o) return;
  const have = vaultStore.get().docs.get(o.id);
  if (have && have.kind !== "phonelayout") return;
  await savePhoneLayout(o.data, o.id);
}
/** The Annoying 15 min reminders (core/remind.ts) edited in Settings in the Tab list: checked again here, merged into
 *  the newest copy (an answer from the phone that came meanwhile is kept), only ever the remind record. */
async function runRemindOp(v: unknown) {
  const o = cleanRemindOp(v);
  if (!o) return;
  const have = vaultStore.get().docs.get(o.id);
  if (have && have.kind !== "remind") return;
  await saveRemind((cur) => (cur ? mergeRemind(cur, o.data) : o.data), o.id);
}
/** One list change from the Tab list (core/completed.ts cleanTodoOp has checked it): run it on the newest copy. */
export function runTodoOp(o: TodoOp): Promise<void> {
  if (o.op === "done") return setTodosDone(o.ids, o.done);
  if (o.op === "clear" || o.op === "unclear") return clearTodos(o.ids, o.op === "clear");
  if (o.op === "revive") return reviveTodos(o.ids);
  if (o.op === "bury") return buryTodos(o.ids, o.cleared);
  return restoreTodo(o.id, o.data);
}
/** The rest timer's "Rest over" card, asked for by Fitness in the Tab list (only this page may show cards). */
function fitCard(o: unknown) {
  const c = (o && typeof o === "object" ? o : {}) as { hide?: unknown; title?: unknown; sub?: unknown };
  if (c.hide === true) { masterPost({ type: "cardHide", id: "f-rest" }); return; }
  if (typeof c.title === "string") masterPost({ type: "cardShow", card: { id: "f-rest", title: c.title.slice(0, 120), sub: typeof c.sub === "string" ? c.sub.slice(0, 160) : "" } });
}
let overlayPage = false;
let mirrorSleepAccount: string | null = null;
export const masterSleepAccountNow = () => mirrorSleepAccount;
let mirrorLullSid: string | null = null;
/** Master 1.89 keep189 (core/carry.ts): the main page's unlock named in the Tab list's mirror state (core/vault.ts unlockToken). */
let mirrorCarrySid: string | null = null;
export const masterLullSidNow = () => mirrorLullSid;
/** Master 1.91 round 1 review (10): the main page's unlock as the Tab list's mirror names it (null while locked), for the widget key request. */
export const masterUnlockSidNow = () => mirrorCarrySid;
/** This page is the Tab list (it holds no keys; the main page does the saving). */
export const masterInOverlay = () => overlayPage;
bindLowPowerShell((m) => masterPost(m), masterInOverlay);   // Master 1.65 Low power mode (src/lowpower.ts): its way to the Mac shell
bindOrbitShell((m) => masterPost(m));   // Master 1.88 the Dynamic Orb's switch (src/orbit.ts): its way to the Mac shell

type W = Window & {
  webkit?: { messageHandlers?: { ps?: { postMessage(m: string): void } } };
  __ps?: { apply(m: ShellMsg): void };
  __psUpdateReady?: boolean;
};
type ShellMsg = { type: "tick"; id: string; done?: boolean } | { type: "work"; id: string | null }
  | { type: "meetingKeywordsSaved" | "routineSaved" | "productivitySaved"; id: string; ok: boolean }
  | { type: "resumeContextWrite"; id: string; account: string; task: string; value: unknown; before: unknown }
  | { type: "resumeContextSaved"; id: string; ok: boolean }
  | { type: "reorder"; ids: string[]; p1?: unknown; level?: unknown } | { type: "p1Style"; id: string } | { type: "looks"; patch: unknown } | { type: "tmScale"; v: number } | { type: "tmClockScale"; v: number }
  | { type: "update"; id: string; patch: Record<string, unknown>; onlyIf?: Record<string, unknown> } | { type: "remove"; id: string }
  | { type: "aware"; list: { id: string; text: string; createdAt: string }[] }
  | { type: "homeTz"; id: string | null }
  | { type: "mic"; current: string; devices: { uid: string; name: string }[] }
  | { type: "meetingNotes"; list?: { key: string; title: string; start: string; items: { id: string; text: string; done: boolean }[]; doneStanding?: string[] }[];
      standing?: { title: string; items: { id: string; text: string }[] }[] }
  | { type: "timelineOrder"; ids: string[] } | { type: "timelineHidden"; ids: string[] }
  | { type: "timelines"; list: TimelineItem[] } | { type: "headline"; text: string } | { type: "sound"; tmSound?: number; tmMuted?: boolean }
  | { type: "add"; id?: string; title: string; due: string | null; kind: "once" | "daily"; order?: number; repeat?: unknown; p1?: unknown; clientId?: unknown; notes?: unknown; unranked?: unknown; prioGroup?: unknown; dailyRank?: unknown; sqOn?: unknown; sqAnon?: unknown; group?: unknown; remind?: unknown; reminder?: unknown; est?: unknown; checkEvery?: unknown } | { type: "sync" } | { type: "tap"; on: boolean }
  | { type: "psSettings"; data: MasterSettings }
  | { type: "tlw:get" }   // Master 1.90: the Mac asks for both timeline widget lists again (src/tlwatch.ts)
  | PlanReply
  | { type: "tab"; enabled: boolean; trusted: boolean; on: boolean; pane?: string }
  | { type: "waReply"; id: string } | { type: "mailOpen"; via: string }
  | { type: "remember"; username: string; auth: string; kek: string }
  | { type: "rememberStatus"; exists: boolean; locked?: boolean } | { type: "touchid"; ok: boolean }
  | { type: "lock" } | { type: "suggest"; id: string; action: "add" | "dismiss" | "aware" | "dimx"; place?: { type?: string; order?: number; p1?: boolean }; zone?: unknown } | { type: "workStyle"; style: string }
  | { type: "reset"; id?: string; key?: string | null } | { type: "resetUndo"; id?: string } | { type: "notifyPref"; on: boolean } | { type: "replyHandled"; id: string }
  | { type: "screentime"; day: string; apps: { id: string; name: string; secs: number }[] }
  | { type: "appIcons"; icons: Record<string, string> }
  | { type: "presence"; lastOn?: string; back?: string }
  | ({ type: "timeline" } & Timeline)
  | { type: "stHours"; v: number }
  | { type: "backdrop"; v: number }
  | { type: "goals"; list: unknown }
  | { type: "awayPatch"; awayLog?: unknown; awayReasons?: unknown }
  | { type: "meetPrefs"; prefs: Record<string, unknown> }
  | { type: "afkDone"; list: unknown }
  | { type: "inboxMin"; at: string }
  | { type: "dimxList"; list: unknown }
  | { type: "pull" } | { type: "endDay:fresh" } | { type: "wake" } | { type: "squadOpen" }
  | { type: "awareDone"; id: string; todoId: string } | { type: "awareUndone"; item: unknown; index: number; todoId: string }
  | { type: "awareToList"; id: string; order: number; kind?: string; p1?: boolean }
  | { type: "localCal"; session?: unknown; status?: unknown; at?: unknown; from?: unknown; to?: unknown; events?: unknown };   // this Mac's Calendar (ps-mac LocalCalendar.swift)

export function masterPost(msg: object) {
  try { (window as W).webkit?.messageHandlers?.ps?.postMessage(JSON.stringify(msg)); } catch { /* not inside Master */ }
}

/** True once the shell has installed a newer build on disk (the refresh button then reloads). */
export function masterUpdateReady() { return !!(window as W).__psUpdateReady; }

/** Goals from the Tab list window, checked field by field. */
function cleanGoals(list: unknown[]): Goal[] {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  return list.filter((g): g is Record<string, unknown> => !!g && typeof g === "object").map((g) => ({
    id: String(g.id || crypto.randomUUID()).slice(0, 64), title: String(g.title || "").slice(0, 120),
    level: (g.level === "meso" || g.level === "micro" ? g.level : "macro") as Goal["level"],
    start: day.test(String(g.start)) ? String(g.start) : todayISO(), end: day.test(String(g.end)) ? String(g.end) : todayISO(),
    color: /^#[0-9A-Fa-f]{6}$/.test(String(g.color)) ? String(g.color) : "#EC4E86",
    note: typeof g.note === "string" ? g.note.slice(0, 1000) : null, done: g.done === true,
    createdAt: typeof g.createdAt === "string" ? g.createdAt : new Date().toISOString(),
  })).slice(0, 500);
}

/** A card's text style: only the known values, anything else is dropped. */
function cleanStyle(v: unknown): DimxStyle | undefined {
  if (!v || typeof v !== "object") return undefined;
  const s = v as Record<string, unknown>, o: DimxStyle = {};
  const pick = <T extends string>(list: readonly T[], x: unknown) => (list as readonly unknown[]).includes(x) ? x as T : undefined;
  const fx = pick(DIMX_FX, s.fx), color = pick(DIMX_COLORS, s.color), size = pick(DIMX_SIZES, s.size), hl = pick(DIMX_COLORS, s.highlight);
  if (fx && fx !== "none") o.fx = fx;
  if (color && color !== "white") o.color = color;
  if (size && size !== "m") o.size = size;
  if (hl) o.highlight = hl;
  for (const k of ["bold", "italic", "underline", "strike", "caps"] as const) if (s[k] === true) o[k] = true;
  return Object.keys(o).length ? o : undefined;
}

/** Dimension X's cards from the Tab list window, checked field by field. */
function cleanDimx(list: unknown[]): DimxItem[] {
  const zones = new Set(["act", "soon", "x"]);
  const seen = new Set<string>();
  return list.filter((d): d is Record<string, unknown> => !!d && typeof d === "object")
    .filter((d) => typeof d.text === "string" && !!d.text.trim() && zones.has(String(d.zone)))
    .map((d) => {
      const item: DimxItem = { id: String(d.id || crypto.randomUUID()).slice(0, 64), text: (d.text as string).trim().slice(0, 500), zone: d.zone as DimxItem["zone"],
        createdAt: typeof d.createdAt === "string" && Number.isFinite(Date.parse(d.createdAt)) ? d.createdAt : new Date().toISOString() };
      const style = cleanStyle(d.style);
      if (style) item.style = style;
      return item;
    })
    .filter((d) => !seen.has(d.id) && !!seen.add(d.id))
    .slice(0, 400);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


/** Only the fields the floating list can edit, with the right types. */
/** A series map note or month title from the Tab list window (views/SeriesMap.tsx): a day, week or
 *  month key and short text only, checked before it touches the vault. */
export function cleanJournalOp(o: unknown): { key: string; patch: { title?: string | null; note?: string | null } } | null {
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  const key = typeof r.key === "string" && /^(d:\d{4}-\d{2}-\d{2}|w:\d{4}-\d{2}-\d{2}|m:\d{4}-\d{2})$/.test(r.key) ? r.key : null;
  if (!key) return null;
  const text = (v: unknown, max: number) => (v === null ? null : typeof v === "string" ? v.trim().slice(0, max) || null : undefined);
  const patch: { title?: string | null; note?: string | null } = {};
  const title = text(r.title, 120), note = text(r.note, 8000);
  if (title !== undefined) patch.title = title;
  if (note !== undefined) patch.note = note;
  return Object.keys(patch).length ? { key, patch } : null;
}

function cleanTaskMove(t: Record<string, unknown>): TaskMove | null {
  const ids = Array.isArray(t.ids) ? t.ids.filter((x): x is string => typeof x === "string" && x.length <= 64).slice(0, 200) : [];
  const to = typeof t.to === "string" ? t.to : "";
  const index = Number(t.index);
  if (!ids.length || !(to === "new" || cleanSecOrder([to]).length) || !Number.isFinite(index)) return null;
  return { ids, to, index: Math.max(0, Math.round(index)), ...(t.inbox === true ? { inbox: true } : {}), ...("level" in t ? { level: cleanLevelTag(t.level) } : {}) };
}
function cleanPatch(p: Record<string, unknown>) {
  const o: Partial<Todo> = {};
  if (typeof p?.title === "string" && p.title.trim()) o.title = p.title.trim().slice(0, 500);
  if (p?.notes === null || typeof p?.notes === "string") o.notes = (p.notes as string | null) || null;
  if (p?.type === "once" || p?.type === "daily") o.type = p.type;
  if (p?.due === null || (typeof p?.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.due))) o.due = (p.due as string | null) || null;
  const deadline = cleanDeadline(p?.deadline);
  if (deadline !== undefined) o.deadline = deadline;
  if (p?.clientId === null || typeof p?.clientId === "string") o.clientId = (p.clientId as string | null) || null;
  if (typeof p?.order === "number" && Number.isFinite(p.order)) o.order = p.order;
  if (typeof p?.p1 === "boolean") o.p1 = p.p1;
  if (typeof p?.unranked === "boolean") o.unranked = p.unranked;
  if (p && "prioGroup" in p) o.prioGroup = cleanLevelTag(p.prioGroup);   // Master 1.73: the priority level it shares (core/prio.ts)
  if (p?.dailyRank === true || p?.dailyRank === null) o.dailyRank = p.dailyRank;   // Master 1.92: a repeating task's own priority number (core/repeatp1.ts)
  // The AI Inbox (core/aiinbox.ts): moved out of it (Dimension X), into a task group or back to the sections.
  if (typeof p?.aiInbox === "boolean") o.aiInbox = p.aiInbox;
  if (p?.group === null || (typeof p?.group === "string" && /^[a-z0-9]{4,24}$/.test(p.group))) o.group = (p.group as string | null) || null;
  if ("repeat" in (p || {})) o.repeat = cleanRepeat(p.repeat, o.due || todayISO());
  // Time estimates (Master 1.65, core/timeest.ts): minutes or none, and whether it was learned from past times.
  if ("est" in (p || {})) o.est = cleanEst(p.est);
  if (p?.estBy === null || p?.estBy === "past" || p?.estBy === "off") o.estBy = p.estBy as "past" | "off" | null;   // off: No time set picked (Master 1.77)
  // Master 1.77 the task's own island check-in interval (core/islandprogress.ts): minutes, 0 for none on it, null for the Settings one.
  if ("checkEvery" in (p || {})) o.checkEvery = cleanCheckEvery(p.checkEvery);
  // Master 1.90 Send to (core/sendto.ts): from the Tab list, a client task's do date, the Send to marker (both a day or null) and a
  // Priority 1 clock (null, or the time Undo puts back). Nothing else about them is taken from the Tab list.
  for (const k of ["doOn", "sentTo"] as const) if (p?.[k] === null || (typeof p?.[k] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p[k] as string))) o[k] = (p[k] as string | null) || null;
  if (p?.p1Since === null || (typeof p?.p1Since === "string" && p.p1Since.length <= 40 && Number.isFinite(Date.parse(p.p1Since)))) o.p1Since = (p.p1Since as string | null) || null;
  return o;
}

// Is the list actually on screen? Master keeps its floating window alive (invisible) between shows,
// so backgrounds and thunder ask this before anything moves or sounds. The website's list only
// exists while it is open, so there it is always true.
let overlayShown = !MASTER_MAC;
const shownListeners = new Set<() => void>();
export function setMasterOverlayShown(v: boolean) { if (v !== overlayShown) { overlayShown = v; shownListeners.forEach((l) => l()); } }
export function masterOverlayShown() { return overlayShown; }
export function onOverlayShown(l: () => void) { shownListeners.add(l); return () => void shownListeners.delete(l); }
export function useOverlayShown() {
  return useSyncExternalStore((l) => { shownListeners.add(l); return () => { shownListeners.delete(l); }; }, () => overlayShown);
}

// ---------- The developer's own background videos (Master only; the files never leave his Mac) ----------
/** `file`: the phone plays an older copy under this id while the newest one downloads (core/bgvault.ts, V1.47). */
export type BgVideo = { id: string; name: string; file?: string };
let bgVideos: BgVideo[] = [];
const bgListeners = new Set<() => void>();
export function useBgVideos() {
  return useSyncExternalStore((l) => { bgListeners.add(l); return () => { bgListeners.delete(l); }; }, () => bgVideos);
}
/** Master GOS: the videos on the phone (they come from the vault there, see src/gos/bgvault.ts). */
export function setBgVideos(list: BgVideo[]) { bgVideos = list; bgListeners.forEach((l) => l()); }

/** Second Computer window only (views/SecondWindow.tsx): like the overlay it holds no keys; Master feeds it the main
 *  page's state and its actions go back as `secondOp` through the same "looks" path. */
// Once per page. App calls this while it renders, and App redraws on every vault change: the Second
// Computer window used to say "ready, settings please" again on every redraw, Master answered with the whole
// state and the settings, which redrew it again, about 40 times a second with the developer's vault, until Master's main
// thread choked (1 Nov 2026, the M4 froze).
let secondWinStarted = false;
export function startMasterSecondWindow() {
  if (!MASTER_MAC || secondWinStarted) return;
  secondWinStarted = true;
  (window as Window & { __psSecondWin?: unknown }).__psSecondWin = {
    load(st: { unlocked: boolean; docs: Doc[]; lastSync: string | null; red?: boolean; primary?: boolean; second?: unknown }) {
      __mirrorLoad(st.unlocked, st.docs || [], st.lastSync, st.red === true, null, st.primary === true);
      setSecondMirror(st.second);
    },
    tab(t: string) { window.dispatchEvent(new CustomEvent("ps-second-tab", { detail: String(t) })); },
  };
  // This Mac's Master settings (the reboot timer card on the Machine pane reads settings.reboot).
  (window as W).__ps = {
    apply(m) { if ((m as { type?: string }).type === "macDesign") { followMacDesign((m as { on?: unknown }).on); return; } if (m.type === "psSettings") { psSettings = m.data; settingsListeners.forEach((l) => l()); } },
  };
  masterPost({ type: "psSettings:get" });
  masterPost({ type: "second:winReady" });
}

/** Overlay window only: receive the list from the main window. */
export function startMasterOverlay() {
  if (!MASTER_MAC) return;
  overlayPage = true;
  startLowPowerMirror();   // Master 1.65 Low power mode: the main page decides, the Tab list shows it (src/lowpower.ts)
  startLineShare();
  // Master 1.74: Clients saves go to the main page as ops (core/clientsop.ts), run there on the newest copy.
  setClientsRelay((op) => masterPost({ type: "looks", patch: { clientsOp: op } }));
  setCrmFileRelay(masterPost);
  // 24 Dec 2026: these were saved straight from this page, which holds no keys, so nothing lasted (tests/settings-saves.test.ts).
  setRewindRelay((what) => masterPost({ type: "looks", patch: what === "delete" ? { rewindDelete: true } : { rewindOn: what } }));
  setWaPrefsRelay((p) => masterPost({ type: "looks", patch: { waPrefs: p } }));
  setWidgetRelay((op) => masterPost({ type: "looks", patch: { widgetOp: op } }));
  setKeptRelay(masterPost);   // 1.93 Grace (core/keptbridge.ts)
  setDraftRelay(relayDraft, () => mirrorSleepAccount);   // closeout 2 (core/drafts.ts): typed drafts are acknowledged by the main page's write
  // Fitness writes go to the main page (runFitOp checks them again there).
  setMirrorWriter((w) => {
    // People on the Time zones screen (core/tzpeople.ts): their own op, run by runTzOp on the main page.
    const tz = w.op === "put" ? w.kind === "tzperson" : vaultStore.get().docs.get(w.id)?.kind === "tzperson";
    if (tz) { masterPost({ type: "looks", patch: { tzOp: w } }); return true; }
    // Your list of clocks (core/tzzones.ts): run by runTzZonesOp on the main page.
    const zones = w.op === "put" ? w.kind === "tzzones" : vaultStore.get().docs.get(w.id)?.kind === "tzzones";
    if (zones) { masterPost({ type: "looks", patch: { tzZonesOp: w } }); return true; }
    // Edit mode's places (core/tablayout.ts): their own op, run by runLayoutOp on the main page.
    const lay = w.op === "put" ? w.kind === "tablayout" : vaultStore.get().docs.get(w.id)?.kind === "tablayout";
    if (lay) { masterPost({ type: "looks", patch: { layoutOp: w } }); return true; }
    // V1.56 the phone layout editor (core/phonelayout.ts): run by runPhoneLayoutOp on the main page.
    if (w.op === "put" && w.kind === "phonelayout") { masterPost({ type: "looks", patch: { phoneLayoutOp: w } }); return true; }
    // The Annoying 15 min reminders (core/remind.ts): run by runRemindOp on the main page.
    if (w.op === "put" && w.kind === "remind") { masterPost({ type: "looks", patch: { remindOp: w } }); return true; }
    if (w.op === "put" && !TAB_KINDS.has(w.kind)) return false;
    if (w.op === "remove" && !TAB_KINDS.has(vaultStore.get().docs.get(w.id)?.kind ?? "")) return false;
    masterPost({ type: "looks", patch: { fitOp: { ...w, sid: mirrorLullSid } } });   // Gate 2 r3 (Astra 2): the unlock it was made in
    return true;
  });
  (window as Window & { __psBg?: unknown }).__psBg = (list: unknown) => {
    if (!Array.isArray(list)) return;
    bgVideos = list.filter((v): v is BgVideo => !!v && typeof v.id === "string" && /^[a-z0-9-]{1,48}$/.test(v.id) && typeof v.name === "string")
      .map((v) => ({ id: v.id, name: v.name.slice(0, 60) }));
    bgListeners.forEach((l) => l());
  };
  masterPost({ type: "bg:get" });
  masterPost({ type: "proton:get" });   // Master 1.65 Proton Mail through Bridge: the unread rows and the link's status (core/protonmail.ts)
  // Cincee Campaigns live: the panel's refresh asks the main page, which has the keys.
  if (CAMPAIGNS_ON) setLiveAsker(() => masterPost({ type: "looks", patch: { campLive: true } }));   // off (core/features.ts): nothing asks
  // Screen fit (V1.40): Master describes the screen the list opens on and the zoom it set (core/screenfit.ts).
  (window as Window & { __psScreen?: (v: unknown) => unknown }).__psScreen = (v: unknown) => applyScreen(v) !== null;
  setEodLog((text) => masterPost({ type: "log", text }));   // Master: how long End day took on the list's page (times only)
  startMacFollow();   // New or Old said on another device (master/mac/follow.ts)
  startMacTurn();   // 2.00: this page plays the change between the two Mac designs (master/mac/turn.ts)
  (window as Window & { __psOverlay?: unknown }).__psOverlay = {
    // Called with new data, and every time the floating list is shown (opening; an older Master app
    // leaves it out, which counts as showing). Only a show wakes the sounds and plays the pop-in,
    // so new data arriving while the list is up never makes it blink.
    load(st: { unlocked: boolean; docs: Doc[]; lastSync: string | null; routineSync?: unknown; red?: boolean; primary?: boolean; second?: unknown; clive?: unknown; cal?: unknown; squad?: unknown; sqchat?: unknown; gym?: unknown; sbsq?: unknown; local?: { since: string } | null; lf?: unknown; leads?: unknown; pair?: unknown; sleepAccount?: unknown; lullSid?: unknown; carrySid?: unknown }, opening?: boolean) {
      // In the middle of a move to another page new data waits for its end (src/pageway.ts). A lock and a show never wait.
      if (opening !== false || !st.unlocked) dropWaiting();
      if (opening === false && st.unlocked && holdWhileMoving(() => (window as unknown as { __psOverlay: { load(x: unknown, o?: boolean): void } }).__psOverlay.load(st, false))) return;
      if (!st.unlocked) { cancelCrmFileRequests(); cancelKeptRequests(); dropCarry(); }   // carry187: a locked list lets the offered 1.87 file go (core/carry.ts)
      mirrorCarrySid = st.unlocked && okSid(st.carrySid) ? st.carrySid : null;   // Master 1.89 keep189 (Astra r5 7): the main page's unlock
      carryFor(mirrorCarrySid);   // an offer of another unlock is let go
      mirrorSleepAccount = st.unlocked ? sleepAccount(st.sleepAccount) : null;
      mirrorLullSid = st.unlocked ? lullOriginSid(st.lullSid) : null;   // Master 1.88 (Astra 5): the unlock these docs are from, named on the Lullaby cards built from them
      setRoutineMirrorSync(st.unlocked && st.routineSync === true);
      __mirrorLoad(st.unlocked, st.docs || [], st.lastSync, st.red === true, st.local ?? null, st.primary === true);
      setLocalMirror(st.unlocked ? st.lf : null);   // local first: the last export or import, the copy kept after a move
      setLinkMirror(st.unlocked ? (st as { link?: unknown }).link : null);   // Master 1.89 link: the main page's sync line (core/linkwatch.ts)
      setCapMirror(st.unlocked ? (st as { cap?: unknown }).cap : null);   // capacity warnings: the main page's panel and line (src/capacity.ts)
      setSquadMirror(st.unlocked ? st.squad : null);   // G Squad: the plain view the main page made (src/squad/engine.ts)
      setChatMirror(st.unlocked ? st.sqchat : null);   // G Squad chat: plain lines, unread count, history votes (src/squad/chatengine.ts)
      setGymMirror(st.unlocked ? st.gym : null);       // G Squad Fitness: boards, compare, posts, already opened (src/squad/gym.ts)
      setSbMirror(st.unlocked ? st.sbsq : null);        // the Soundboard's shared sounds (src/squad/sbshare.ts)
      calStatus.set(cleanCalStatus(st.cal));   // the Meetings panel's "Updated X ago" and spin (src/core/calstatus.ts)
      setSecondMirror(st.second);   // Second Computer: this Mac, who it trusts, transfers in flight (src/second/store.ts)
      setLiveMirror(st.clive);      // Cincee Campaigns live numbers, read by the main page (core/campaignsLive.ts)
      setLeadMirror(st.unlocked ? st.leads : null);   // open lead replies for the email panel (core/overlaymail.ts)
      setPairMirror(st.unlocked ? st.pair : null);    // V1.57: Link your phone, the main window's pairing (core/pairmac.ts)
      setLowPowerMirror((st as { lp?: unknown }).lp);
      eodStore.set(cleanEod((st as { eod?: unknown }).eod)); eodGate.set(st.unlocked ? cleanGateKey((st as { eodGate?: unknown }).eodGate) : null);   // Master 1.80 End day (src/endday.ts)   // Master 1.65 Low power mode: on or off, why, what is asleep (src/lowpower.ts)
      if (opening === false) return;
      primeSfx();
      setMasterOverlayShown(true);
      // Master 1.88 carry187 (core/carry.ts): a 1.87 backup Master found opens the existing import screen, with that file chosen.
      // Master 1.89 keep189 (Astra r5 7): only an offer of the unlock this list shows, and the Mac counts it as offered only once
      // the screen opened and the main page, still in that unlock, says so (carryOpenedOp, localfirst.ts).
      { const c = carryShown(mirrorCarrySid); if (c) void import("./views/SettingsScreen").then((v) => {
        if (carriedNow() !== c || c.sid !== mirrorCarrySid) return;
        v.openSettings("sync", { jump: "local-backup" });
        masterPost({ type: "looks", patch: { localOp: carryOpenedOp(c) } });
      }); }
      relayoutNow();   // shown again: everything that measures itself measures now, and again when the new size lands (ui/relayout.ts)
      // The page never sleeps between shows, so just replay the little pop-in.
      document.querySelector(".tm-inner")?.animate(
        [{ opacity: 0, transform: "scale(.985)" }, { opacity: 1, transform: "none" }],
        { duration: 120, easing: "cubic-bezier(.2,.9,.3,1)" });
    },
  };
  // The overlay also needs the Tab switch and "remembered" for its top right buttons.
  (window as W).__ps = {
    apply(m) {
      if ((m as { type?: string }).type === "macDesign") { followMacDesign((m as { on?: unknown }).on); return; }   // 2.00: another page of the app switched between the Mac designs (master/mac/on.ts)
      if (protonShellMessage(m as { type?: string })) return;   // Master 1.65 Proton Mail through Bridge: the unread rows, a reply's answer (core/protonmail.ts)
      if (applyCrmFileReply(m as { type?: string })) return;
      if (applyKeptReply(m as { type?: string })) return;   // 1.93 Grace: the main page's answer to the Kept versions screen
      if (m.type === "resumeContextSaved") { window.dispatchEvent(new CustomEvent("master-resume-context-saved", { detail: m })); return; }
      if (m.type === "routineSaved") { window.dispatchEvent(new CustomEvent("master-routine-saved", { detail: m })); return; }
      if (m.type === "productivitySaved") { window.dispatchEvent(new CustomEvent("master-productivity-saved", { detail: m })); return; }
      if (m.type === "meetingKeywordsSaved") { window.dispatchEvent(new CustomEvent("master-meeting-keywords-saved", { detail: m })); return; }
      if (apiOverlayMessage(m as { type?: string })) return;   // Settings, AI task API: the key, shown when asked (src/taskapi.ts)
      if (orbitShellMessage(m as { type?: string })) return;   // Master 1.88 the Dynamic Orb: on or off and a count of chats, for its switch in Settings (src/orbit.ts)
      if ((m as { type?: string }).type === CARRY_FILE) return acceptCarry(m, vaultStore.get().status === "unlocked", mirrorCarrySid);   // Master 1.88 carry187 (core/carry.ts); 1.89 keep189: only for the unlock that asked
      if (m.type === PLAN_ACK) { window.dispatchEvent(new CustomEvent(PLAN_ACK, { detail: m })); return; }
      if (m.type === "tab") { tabState = { enabled: m.enabled, trusted: m.trusted, pane: typeof m.pane === "string" ? m.pane : undefined }; settingsListeners.forEach((l) => l()); }
      else if (m.type === "mailOpen") requestMailOpen((m as { via?: unknown }).via);   // Master 1.61: the island's envelope or reply arrow: the email panel opens its newest email (core/mailopen.ts)
      else if (m.type === "waReply") requestWaReply((m as { id?: unknown }).id);   // a WhatsApp card's Reply: the reply box opens on that chat (core/wareplyopen.ts)
      else if (m.type === "rememberStatus") { remembered = m.exists; touchLocked = m.locked === true; settingsListeners.forEach((l) => l()); }
      else if (m.type === "mic") setMic(m);
      else if (m.type === "psSettings") { psSettings = m.data; settingsListeners.forEach((l) => l()); }   // Mac settings in the Tab list (V1.23)
      else if (m.type === "appIcons") gotIcons(m.icons);
      else if (m.type === "timeline") { timeline = m; iconListeners.forEach((l) => l()); shareTimeline(m); }
      else if (m.type === "presence") { presence = { lastOn: m.lastOn || null, back: m.back || null }; iconListeners.forEach((l) => l()); }
      else if (m.type === "squadOpen") void import("./squad/chatopen").then((c) => c.openSquadChat({}));   // a G Squad message card's Open (core/squadnotify.ts): the chat comes up
    },
  };
}

// App icons for the screen time pop-up, straight from Master (kept in memory only, never in the vault).
let appIcons: Record<string, string> = {};
const iconAsked = new Set<string>();
const iconListeners = new Set<() => void>();
function gotIcons(icons: unknown) {
  if (!icons || typeof icons !== "object") return;
  const next = { ...appIcons };
  for (const [id, url] of Object.entries(icons as Record<string, unknown>)) {
    if (!isProtectedApp(id) && typeof url === "string" && url.startsWith("data:image/png;base64,")) next[id] = url;
  }
  appIcons = next;
  iconListeners.forEach((l) => l());
}
// When the developer last left the Mac and came back (eg after a nap), from Master. Asked for each time the
// screen time pop-up opens.
let presence: { lastOn: string | null; back: string | null } = { lastOn: null, back: null };
/** Which app was in front and when, plus the times away (Master, this Mac only, never in the vault). */
export type { Timeline } from "./core/stline";
let timeline: Timeline | null = null;
export function askTimeline(hours: number) { if (MASTER_MAC) masterPost({ type: "timeline:get", hours }); }
// The Mac's line for the phone and the website (V1.31): only the Tab list may ask Master for it, and only
// the main page holds the keys, so the Tab list asks every 10 minutes and hands the line over (the
// "looks" path, like Fitness); the main page saves only the hours that changed (core/stline.ts).
let lineShared = 0;
function shareTimeline(tl: Timeline) {
  if (!overlayPage || Date.now() - lineShared < 9 * 60_000) return;
  lineShared = Date.now();
  masterPost({ type: "looks", patch: { stLine: clipTimeline(tl, LINE_HOURS) } });   // the new Screen time asks for 48 hours: only the last 24 are ever handed over
}
function startLineShare() {
  const ask = () => { if (Date.now() - lineShared >= 9 * 60_000) masterPost({ type: "timeline:get", hours: LINE_HOURS }); };
  window.setTimeout(() => { if (!lowPower.asleep("screentime")) ask(); }, 20_000);
  lowPower.every("screentime", 10 * 60_000, ask);   // Master 1.65: asleep in Low power mode, one catch up on wake
}
export function useTimeline() {
  return useSyncExternalStore((l) => { iconListeners.add(l); return () => { iconListeners.delete(l); }; }, () => timeline);
}
export function askPresence() { if (MASTER_MAC) masterPost({ type: "presence:get" }); }
export function usePresence() {
  return useSyncExternalStore((l) => { iconListeners.add(l); return () => { iconListeners.delete(l); }; }, () => presence);
}
export function useAppIcons(ids: string[]) {
  const want = ids.filter((id) => !isProtectedApp(id) && !appIcons[id] && !iconAsked.has(id));
  if (MASTER_MAC && want.length) { want.forEach((id) => iconAsked.add(id)); masterPost({ type: "screentime:icons", ids: want }); }
  return useSyncExternalStore((l) => { iconListeners.add(l); return () => { iconListeners.delete(l); }; }, () => appIcons);
}

/** Screen time from Master: one day's totals per app on this Mac. Only names, bundle ids and seconds are kept. */
function saveScreenTimeMsg(m: { day: unknown; apps: unknown }) {
  const v = vaultStore.get();
  if (v.status !== "unlocked" || v.role !== "owner" || typeof m.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(m.day) || !Array.isArray(m.apps)) return;
  const apps = m.apps
    .filter((a) => a && typeof a.id === "string" && a.id && !isProtectedApp(a.id) && Number.isFinite(a.secs) && a.secs > 0)
    .slice(0, 300)
    .map((a) => ({ id: String(a.id).slice(0, 200), name: String(a.name || a.id).slice(0, 100), secs: Math.min(86400, Math.round(a.secs)) }));
  if (apps.length) void saveScreenTime(m.day, apps, "mac");
}
/** Ask Master for its latest totals now (the To-do card asks when it shows). */
export function askScreenTime() { if (MASTER_MAC) masterPost({ type: "screentime:send" }); }

let bridged = false;
/** Main window only: mirror the to-do list to the overlay and take its ticks back. */
const bgShell = new Set<(m: Record<string, unknown>) => void>();
export function startMasterBridge() {
  if (!MASTER_MAC || bridged) return;
  bridged = true;
  vaultStore.subscribe(() => { if (vaultStore.get().status !== "unlocked") clearCrmFileTransfers(); });
  masterPost({ type: "proton:get" });   // Master 1.65: the main window needs the status too (Settings)
  startLullaby(masterPost);   // Master 1.88 Lullaby: lull:apply from the page that holds the vault, the wake time, the wake card
  startWidgetConn();   // Master 1.91 Claude widget connector: which ways in may be open (src/widgetconn.ts), off until switched on
  startCarryLook(masterPost);   // Master 1.88 carry187: once per signed in unlock, Master looks for a 1.87 backup in Downloads (src/carry187.ts)
  (window as W).__ps = {
    apply(m) {
      if ((m as { type?: string }).type === "macDesign") { followMacDesign((m as { on?: unknown }).on); return; }
      if (deviceCapMessage(m as { type?: string })) return;   // capacity warnings: the app volume's space (ps-mac capacity:device, read only)
      if (meetingReminderMessage(m as unknown as Record<string, unknown>)) return;
      if (lullStatusMessage(m as unknown as Record<string, unknown>)) return;   // Master 1.88 Lullaby: the Mac's mute, restart and Sentry state (log only)
      if ((m as { type?: string }).type === "sleep:writeWake") { void writeMacWake(m as unknown as Parameters<typeof writeMacWake>[0]); return; }
      if ((m as { type?: string }).type === "sleep:writeOnce") { void writeMacOnce(m as unknown as Parameters<typeof writeMacOnce>[0]); return; }
      if (lowPowerShellMessage(m as { type?: string })) return;   // Master 1.65: macOS Low Power Mode went on or off (src/lowpower.ts)
      if (localKeyMessage(m as { type?: string })) return;   // local first: the Keychain's answer for the local vault key (src/core/localholders.ts)
      if (protonShellMessage(m as { type?: string })) return;   // Master 1.65 Proton Mail through Bridge (core/protonmail.ts)
      if (tgShellMessage(m as { type?: string })) return;   // Add Telegram Bot: Telegram's answers through Master, the Tab list's buttons (src/tgbot.ts)
      const bgType = (m as { type?: string }).type;   // The developer's vault videos (src/core/bgvault.ts)
      if (bgType === "bg:have" || bgType === "bg:piece") { bgShell.forEach((f) => f(m as unknown as Record<string, unknown>)); return; }
      if (replyMessage(m as { type?: string })) return;   // Reply from Master: the card's Reply, a send done (src/replyengine.ts)
      if (mailCardMessage(m as { type?: string })) return;   // client email cards (src/mailcards.ts)
      if (aiDoneMessage(m as { type?: string })) return;   // an AI chat on this Mac finished: its card (src/aidone.ts, V1.53)
      if (orbitShellMessage(m as { type?: string })) return;   // Master 1.88 the Dynamic Orb: on or off and a count of chats, for its switch in Settings (src/orbit.ts)
      if (runCrmFileRequest(m as unknown as Record<string, unknown>, masterPost)) return;
      if (runKeptRequest(m as unknown as Record<string, unknown>, masterPost, heldAccount)) return;   // closeout 2: drafts name the account they were typed in   // 1.93 Grace: the Tab list's Kept versions screen
      if (apiMessage(m as { type?: string })) return;   // the Task API: a checked request from Master on the Mac (src/taskapi.ts)
      if (widgetMessage(m as { type?: string })) return;   // Master 1.91 Claude widget connector: a call from the relay or this Mac (src/widgetconn.ts)
      if (notesCardMessage(m as { type?: string })) return;  // meeting notes card (src/notescard.ts)
      if (rebootWarnMessage(m as { type?: string })) return;   // the other Mac's auto reboot is close (src/rebootwarn.ts)
      if (linkCardMessage(m as { type?: string })) return;   // Master 1.89 link: Sign in again on the "not syncing" card (src/linkcard.ts)
      if (privateAskMessage(m as { type?: string })) return;   // "Start private mode?" (src/meetwatch.ts)
      if (gymCardMessage(m as { type?: string })) return;   // the gym reminder card (src/gymwatch.ts)
      if (remShellMessage(m as { type?: string })) return;   // an Annoying 15 min reminder card answered (src/remwatch.ts)
      if (postureShellMessage(m as { type?: string })) return;   // the Posture reminder card: idle time, answered (src/posturewatch.ts)
      if (dirCardMessage(m as { type?: string })) return;  // G Squad: "X asked to join" card, Approve and Decline (src/squad/direngine.ts)
      if (chatCardMessage(m as { type?: string; id?: string; action?: string; text?: string })) return;  // G Squad chat: the history vote card's Yes and No (src/squad/chatengine.ts)
      if (islandMessage(m as { type?: string })) return;   // a tick on the Dynamic Island (src/island.ts)
      if (intelMessage(m as { type?: string })) return;   // Master 1.91 a next task suggestion answered on the Mac (src/intel.ts)
      if (m.type === "tlw:get") { tlwResend(); return; }   // Master 1.90: the Mac woke, changed time zone or clock: both timeline widget lists again (src/tlwatch.ts)
      if (screenRelayMessage(m as { type?: string }, masterPost)) return;
      if (secondOn && secondMessage(m as unknown as { type?: string })) return;   // Second Computer (src/second/store.ts), only while switched on, see sayOwner
      if ((m as { type: string }).type === "lessonStreakShown") { lessonIslandShown((m as { id?: unknown }).id); return; }
      if (m.type === "sync") rewindActive();   // Tab held: active on this Mac now (Rewind, src/rewind.ts)
      if (m.type === "resumeContextWrite") {
        const { id, account, task, value, before } = m;
        if (typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) && typeof account === "string" && typeof task === "string") {
          const reply = (ok: boolean) => masterPost({ type: "resumeContextSaved", id, ok });
          void saveResumeContext(account, task, value, before).then(() => reply(true), () => reply(false));
        }
        return;
      }
      if (m.type === "mic") setMic(m);
      // A tick from the Tab list says which way since V1.34 (a repeat is harmless); the Dynamic Island still toggles.
      else if (m.type === "tick") void (typeof m.done === "boolean" ? setTodoDone(m.id, m.done, { tap: true }) : toggleTodo(m.id, true));   // Master 1.91 tap: a click in the Tab list
      else if (m.type === "work") void setWorkingOn(m.id);
      else if (m.type === "reorder" && Array.isArray(m.ids)) {
        const p1 = m.p1 && typeof m.p1 === "object" && typeof (m.p1 as { id?: unknown }).id === "string" ? { id: (m.p1 as { id: string }).id, on: (m.p1 as { on?: unknown }).on === true } : undefined;
        // Master 1.73: the moved task's priority level (core/prio.ts levelAfterMove), worked out in the Tab list.
        const lv = m.level && typeof m.level === "object" && typeof (m.level as { id?: unknown }).id === "string" ? m.level as { id: string; prioGroup?: unknown } : null;
        void setTodoOrder(m.ids.filter((x) => typeof x === "string"), p1, lv ? { id: lv.id, prioGroup: cleanLevelTag(lv.prioGroup) } : undefined);
      }
      else if (m.type === "p1Style" && typeof m.id === "string") void saveSettings({ tmP1Style: p1Design(m.id) });
      else if (m.type === "looks" && m.patch && typeof m.patch === "object") {
        const patch = m.patch as Record<string, unknown>;
        if ("planTodayReload" in patch) {
          const s = vaultStore.get();
          if (taskViewWritable(s, settingsData(s), patch.planTodayReload, "plan-today")) {
            last = ""; send();
          }
          return;
        }
        const taskView = taskViewRequest(patch, ack => {
          // Publish the current account's state before the receipt, including after a rejected edit.
          try { send(); } finally { masterPost(ack); }
        });
        if (taskView) { void taskView.catch(() => {}); return; }
        if (patch.lowPower) lowPowerPatch(patch.lowPower);   // Master 1.65: the Tab list's Low power button or its Settings (src/lowpower.ts)
        // Follow-up Radar (Tab list): the developer's handled / snoozed marks, and a draft request (Rule Zero: a draft only).
        if (patch.radar && typeof patch.radar === "object") void saveSettings({ radar: tidyRadarState(patch.radar as RadarState) });
        if (patch.radarDraft && typeof patch.radarDraft === "object") {
          const d = patch.radarDraft as Record<string, unknown>;
          void saveDraft(radarDraft({ clientId: typeof d.clientId === "string" ? d.clientId : null, email: typeof d.to === "string" ? d.to.slice(0, 200) : null,
            subject: typeof d.subject === "string" ? d.subject.slice(0, 200) : null }));
        }
        // Tab list sections and task groups (core/groups.ts): tasks moved, or a group taken apart.
        if (patch.taskMove && typeof patch.taskMove === "object") {
          const t = patch.taskMove as Record<string, unknown>;
          const m = cleanTaskMove(t);
          const g = t.make && typeof t.make === "object" ? t.make as { group?: unknown; order?: unknown; page?: unknown; pageName?: unknown; pageOrder?: unknown } : null;
          const group = g ? cleanGroups([g.group])[0] : undefined;
          const id = (v: unknown) => (typeof v === "string" && /^[a-z0-9]{4,24}$/.test(v) ? v : undefined);
          // V1.55: the list it was made on, or a new list made with it (core/lists.ts).
          const page = id(g?.page), pageName = tidyName(g?.pageName, LIST_NAME_MAX) || undefined;
          const pageOrder = cleanPagesLooks({ tmPageOrder: g?.pageOrder }).tmPageOrder;
          if (m) void moveTasks(m, group ? { group, order: cleanSecOrder(g!.order), page, pageName, pageOrder } : undefined);
        }
        if (typeof patch.ungroup === "string") void ungroupTasks(patch.ungroup);
        // Master 1.68 Dimension X: a task to an idea, an idea to a task, or a half done move finished (core/dimxmove.ts).
        { const o = cleanDimxOp(patch.dimxOp); if (o) void (o.op === "toIdea" ? moveTaskToIdea(o.id, o.zone, o.index) : o.op === "toTask" ? moveIdeaToTask(o.id, { order: o.order, p1: o.p1 }) : tidyMoves()); }
        // The Completed section and the right click menu (core/completed.ts): Resurrect, Clear, their Undo, a deleted task put back.
        { const o = cleanTodoOp(patch.todoOp); if (o) void runTodoOp(o); }
        // Mac settings > Gmail replies: Always notify me, Mute, take off a list, or link a sender to a client.
        if (patch.replySetup === true) openReplySetup();   // Settings, Reply from Master: the panel with no email in it
        // The Tab list's email panel (core/overlaymail.ts, 10 Nov 2026): Reply opens the panel with that email loaded
        // (never sends), and a lead reply's Done dismisses it on every device, as the card's Dismiss does.
        { const id = cleanReplyCardId(patch.replyOpen); if (id) openReplyFor(id); }
        // V1.59 Reply in the email panel (core/inlinereply.ts): the Tab list's reply box, after its Undo ran out. Built
        // and sent on its way here; the Tab list sees how it went through the vault ("Replied" or "Not sent").
        { const r = cleanInlineSend(patch.replyInline); if (r) void sendInlineOrSay(r.cardId, r.text, r.id, "mac").catch(() => masterPost({ type: "log", text: "reply: a reply from the email panel was not sent" })); }
        { const id = cleanReplyCardId(patch.leadDone); if (id && id.startsWith("n:")) mailCardMessage({ type: "cardAction", id, action: "dismiss" }); }
        if (typeof patch.dismissEmailPanelAt === "number" && Math.abs(Date.now() - patch.dismissEmailPanelAt) < 60_000) {
          void dismissEmailPanel(patch.dismissEmailPanelAt).catch(() => {});
        }
        // Master 1.89 human or automated (core/mailkind.ts): the quieter list's "This is a person" (and its Undo) and its Clear.
        { const o = cleanPersonOp(patch.mailPerson); if (o) void markPerson(o.from, o.person).catch(() => {}); }
        if (typeof patch.quietClearAt === "number" && Math.abs(Date.now() - patch.quietClearAt) < 60_000) void clearQuietMail(patch.quietClearAt).catch(() => {});
        { const o = cleanWaOp(patch.waOp); if (o) void runWaOp(o).catch(() => masterPost({ type: "log", text: "whatsapp: a reply from the panel was not sent" })); }   // WhatsApp (core/waops.ts): Send after its Undo, a template, Done
        { const o = cleanReplyPatch(patch.mailReplyOp); if (o) void runMailReplyOp(o).catch(() => masterPost({ type: "log", text: "reply: a signature or response change failed to save" })); }   // Reply from Master (src/replyengine.ts)
        { const o = cleanMailRuleOp(patch.mailRuleOp); if (o) void (o.clientId ? addMatchAddr(o.clientId, o.entry) : setMailRule(o.entry, o.list)).catch(() => masterPost({ type: "log", text: "mail rules: a change from Settings failed to save" })); }
        if (typeof patch.rewindOn === "boolean") void setRewindOn(patch.rewindOn).catch(() => masterPost({ type: "log", text: "rewind: the switch from the Tab list was not saved" }));   // Settings, Rewind on or off from the Tab list (src/rewind.ts)
        if (patch.rewindDelete === true) void deleteRewind().catch(() => masterPost({ type: "log", text: "rewind: Delete from the Tab list failed" }));
        { const o = cleanWaPatch(patch.waPrefs); if (o) void saveWaPrefs(o).catch(() => masterPost({ type: "log", text: "whatsapp: a setting from the Tab list was not saved" })); }
        if (patch.widgetOp) runWidgetOp(patch.widgetOp);   // Settings, Claude widget (src/widgetconn.ts)
        // Do Not Disturb (core/dnd.ts): the moon top right of the Tab list.
        { const o = cleanDndOp(patch.dndOp); if (o) void setDnd(o); }
        if (patch.examplesOp === "delete") void deleteExamples(); else if (patch.examplesOp === "undo") void undoExamples();   // example tasks (core/examples.ts)
        // Second Computer (src/second/store.ts): the panel's buttons in the Tab list.
        { const o = cleanSecondOp(patch.secondOp); if (o) runSecondOp(o); }
        // Local first (src/localops.ts): Turn on sync, the reminder's Not now, Export and Import from the Tab list.
        if (patch.localOp && typeof patch.localOp === "object") void localOp(patch.localOp as Record<string, unknown>);
        if (patch.linkOp === "signin" || patch.linkOp === "lock") void linkAct(patch.linkOp);   // Master 1.89 link: the Tab list's Sign in again (views/LinkLine.tsx)
        if (patch.capOp) capOp(patch.capOp);   // capacity warnings: the Tab list's Capacity panel and line buttons (src/capacity.ts)
        // The series map (views/SeriesMap.tsx, the Map pill): a note or a month title.
        { const o = cleanJournalOp(patch.journalOp); if (o) void setJournal(o.key, o.patch); }
        // The rule book (views/RuleBook.tsx): the developer's whole list, in his order.
        if (Array.isArray(patch.rules)) void saveSettings({ rules: cleanRules(patch.rules) });
        // The Meetings panel: a meeting taken off it or put back (applied to the newest copy), and its refresh button.
        { const o = cleanMeetHideOp(patch.meetHideOp); if (o) void saveSettings({ meetHidden: applyMeetHide(settingsData(vaultStore.get()).meetHidden, o) }); }
        { const o = cleanLessonOp(patch.lessonOp); if (o) void lessonSaid(o).catch(() => masterPost({ type: "log", text: "lessons: a change from the Meetings panel was not saved" })); }   // "This lesson did not happen" (core/lessons.ts)
        if (patch.productivityOp && typeof patch.productivityOp === "object") {
          const request = patch.productivityOp as { account?: unknown; id?: unknown; choice?: unknown };
          if (typeof request.id === "string" && /^[0-9a-f-]{36}$/.test(request.id) && typeof request.account === "string") {
            const id = request.id;
            const reply = (ok: boolean) => masterPost({ type: "productivitySaved", id, ok });
            void saveProductivityPreference(request.account, request.choice).then(() => reply(true), () => reply(false));
          }
        }
        if (patch.mapStart && typeof patch.mapStart === "object") {
          const request = patch.mapStart as { account?: unknown; id?: unknown };
          if (typeof request.account === "string" && typeof request.id === "string") {
            void startMapBlock(request.account, request.id).catch(() => {});
          }
        }
        if (patch.routineOp && typeof patch.routineOp === "object") {
          const request = patch.routineOp as { account?: unknown; id?: unknown; value?: unknown };
          if (typeof request.id === "string" && /^[0-9a-f-]{36}$/.test(request.id) && typeof request.account === "string") {
            const id = request.id;
            const reply = (ok: boolean) => masterPost({ type: "routineSaved", id, ok });
            void saveRoutine(request.account, request.value).then(() => reply(true), () => reply(false));
          }
        }
        if (patch.meetingKeywordsOp) {
          const s = vaultStore.get();
          const account = s.status === "unlocked" && s.role === "owner" ? s.userId : null;
          const keywords = meetingTitleKeywordPatch(patch.meetingKeywordsOp, account);
          if (account && keywords) {
            const reply = (ok: boolean) => masterPost({ type: "meetingKeywordsSaved", id: keywords.id, ok });
            void saveSettings(keywords.patch, account).then(() => reply(true), () => reply(false));
          }
        }
        if (patch.calRefresh === true) void calRefreshNow(true);   // pressed: straight to Google
        // The Calendar switch (core/localcal.ts): on saves the choice, then reads and may ask macOS once; off never reads
        // again, stops Master watching the Calendar app, and keeps no old meeting on screen.
        if (typeof patch.calendarOn === "boolean") {
          const current = vaultStore.get(), account = current.userId, on = patch.calendarOn;
          if (current.status === "unlocked" && current.role === "owner" && !current.red && account && account !== "dev") {
            const resume = on ? undefined : pauseLocalCal(account);
            void saveSettings({ macCalendar: on }, account).then(() => {
              if (vaultStore.get().userId !== account) return;
              if (on) return calRefreshNow(true, true);
              return saveLocalCalendar(CAL_OFF_SNAP(new Date().toISOString()), account);
            }).finally(resume).catch(() => {});
          }
        }
        if (typeof patch.calLink === "string" && patch.calLink.length <= 600) void calLinkNow(patch.calLink, okFeedId(patch.calFeed) ? patch.calFeed : undefined);   // the answer goes back in the state's cal (a panel's own calendar: it arrives as its copy)
        // Cincee Campaigns in the Tab list: read the live numbers now (they go back with the overlay's state).
        if (CAMPAIGNS_ON && patch.campLive === true) void refreshCampaignsLive(true);
        // The gym reminder acknowledged from the Tab list (Fitness).
        if (typeof patch.gymAck === "string") ackGymDay(patch.gymAck);
        // Master 1.74 Clients in the Tab list (core/clientsop.ts): a client, project, stage, checklist step, notes, task or template.
        { const o = cleanClientsOp(patch.clientsOp); if (o) void runClientsOp(o).catch(() => masterPost({ type: "log", text: "clients: a save from the Tab list failed" })); }
        // Fitness in the Tab list: a program, workout or Fitness setting saved, and the rest timer's card.
        if (patch.fitOp) void runFitOp(patch.fitOp).catch(() => masterPost({ type: "log", text: "fitness: a save from the Tab list failed" }));
        if (patch.fitCard) fitCard(patch.fitCard);
        // Pomodoro in the Tab list (V1.58, src/pomodoro.ts): Start, Pause, Resume, Skip, Stop, on the newest run and the time now.
        { const op = cleanOp(patch.pomoOp); if (op) void runPomoOp(op).catch(() => masterPost({ type: "log", text: "pomodoro: a button from the Tab list failed to save" })); }
        // Time spent (Master 1.65, core/timesave.ts): Start and Stop on a task, from its menu or Edit in the Tab list.
        { const o = cleanTimeOp(patch.timeOp); if (o) void runTimeOp(o); }
        if (patch.standTest === true) islandStandTest();   // Settings, Stand-up reminders, Try it now (src/island.ts)
        // Master 1.77 Settings, Dynamic Island, Progress check-ins, Show me: one sample buzz on this Mac (src/island.ts, never saved).
        if (patch.progressTest && typeof patch.progressTest === "object") { const t = patch.progressTest as { look?: unknown }; islandProgressTest(typeof t.look === "string" ? t.look : "ring", null); }
        // The Time zones screen in the Tab list: a person added, renamed, moved or taken off.
        if (patch.tzZonesOp) void runTzZonesOp(patch.tzZonesOp).catch(() => masterPost({ type: "log", text: "time zones: a list change from the Tab list failed" }));
        // Edit mode in the Tab list: panels moved, removed or brought back (one small record).
        if (patch.layoutOp) void runLayoutOp(patch.layoutOp).catch(() => masterPost({ type: "log", text: "edit mode: a save from the Tab list failed" }));
        // V1.56 Edit mode's phone layout editor: one phone kind's layout (one small record).
        if (patch.phoneLayoutOp) void runPhoneLayoutOp(patch.phoneLayoutOp).catch(() => masterPost({ type: "log", text: "phone layout: a save from the Tab list failed" }));
        // Settings > Annoying 15 min reminder in the Tab list: the list changed (one small record).
        if (patch.remindOp) void runRemindOp(patch.remindOp).catch(() => masterPost({ type: "log", text: "reminders: a save from the Tab list failed" }));
        // Backgrounds per device (core/devicebg.ts, Master 1.65): a device renamed in Settings, Looks in the Tab list.
        if (patch.bgDevRename && typeof patch.bgDevRename === "object") { const r = patch.bgDevRename as { dev?: unknown; name?: unknown }; if (typeof r.dev === "string") void renameDevice(r.dev, cleanDevName(r.name)).catch(() => {}); }
        if (patch.tzOp) void runTzOp(patch.tzOp).catch(() => masterPost({ type: "log", text: "time zones: a save from the Tab list failed" }));
        // The screen time line from the Tab list (shareTimeline): checked again, then saved by the hour.
        if (patch.stLine) { const tl = cleanTimeline(patch.stLine); if (tl && vaultStore.get().status === "unlocked" && vaultStore.get().role === "owner") void saveScreenLine("mac", tl); }
        // G Squad (V1.40, src/squad/engine.ts): the button, the pop-up and the task menu in the Tab list.
        { const o = cleanSquadOp(patch.squadOp); if (o) void runSquadOp(o); }
        // G Squad Leaderboard: what you made in a month, your time zone (src/squad/board.ts checks it again).
        if (patch.boardOp) void runBoardOp(patch.boardOp).catch(() => masterPost({ type: "log", text: "gsquad: a money answer from the Tab list failed to save" }));
        // G Squad chat (V1.40, src/squad/chatengine.ts): send, edit, delete, vote, open, sound.
        { const c = cleanChatOp(patch.sqChatOp); if (c) void runChatOp(c); }
        // G Squad members list (Master 1.64, src/squad/presence.ts): the Tab list's Fitness screen opened or closed ("At the gym").
        if (typeof patch.sqGym === "boolean") setGymScreen(patch.sqGym);
        // G Squad Fitness (V1.40, src/squad/gym.ts): the Squad screen in Fitness, compare, reactions, challenges.
        { const o = cleanGymOp(patch.gymOp); if (o) void runGymOp(o); }
        // The Soundboard's G Squad sharing (V1.47, src/squad/sbshare.ts): list, share, save, take off.
        { const o = cleanSbOp(patch.sbOp); if (o) void runSbOp(o); }
        // V1.57 Link your phone in the Tab list (core/pairmac.ts): this window has the keys, so it runs the pairing.
        { const o = cleanPairOp(patch.pairOp); if (o) runPairOp(o); }
        // Fitness's Sync button in the Tab list (V1.29): send what is waiting and pull now.
        if (patch.fitSync === true) void sync();
        // Client emails or WhatsApp just switched on in the Tab list: the first look for mail does not wait for the next sync.
        const mailNow = (["client-emails", "whatsapp"] as const).some((id) => cleanSwitches(patch.squadFeatures)[id] === true && cleanSwitches(settingsData(vaultStore.get()).squadFeatures)[id] === false);
        void saveSettings(() => { const looks = cleanLooks(patch); return Object.keys(looks).length ? looks : null; }).then(() => { if (mailNow) mailSwitchChanged(); });
      }
      else if (m.type === "tmScale" && Number.isFinite(m.v)) void saveSettings({ tmScale: Math.max(50, Math.min(130, Math.round(m.v))) });
      else if (m.type === "tmClockScale" && Number.isFinite(m.v)) void saveSettings({ tmClockScale: Math.max(60, Math.min(160, Math.round(m.v))) });
      else if (m.type === "update" && typeof m.id === "string" && m.patch && typeof m.patch === "object" && "subOp" in m.patch) {
        // a mini task change (add, tick, rename, remove, restore, order), applied to the newest copy
        const op = cleanSubOp((m.patch as { subOp?: unknown }).subOp);
        if (op) void subtaskOp(m.id, op).catch(() => {});   // a parent not here: nothing written (the Tab list's draft path is acknowledged, core/drafts.ts)
      }
      else if (m.type === "update" && typeof m.id === "string") void updateTodo(m.id, cleanPatch(m.patch), m.onlyIf && cleanPatch(m.onlyIf));
      else if (m.type === "remove" && typeof m.id === "string") void deleteTodo(m.id);
      else if (m.type === "meetingNotes") {
        const cutoff = Date.now() - 2 * 86400_000;
        const patch: { meetingNotes?: unknown; standingNotes?: unknown } = {};
        if (Array.isArray(m.list)) patch.meetingNotes = m.list
          .filter((n) => n && typeof n.key === "string" && typeof n.start === "string" && Date.parse(n.start) > cutoff && Array.isArray(n.items))
          .slice(0, 100)
          .map((n) => ({ key: n.key.slice(0, 300), title: String(n.title || "").slice(0, 200), start: n.start,
            items: n.items.filter((i) => i && typeof i.text === "string").slice(0, 50).map((i) => ({ id: String(i.id), text: i.text.slice(0, 300), done: !!i.done })),
            doneStanding: Array.isArray(n.doneStanding) ? n.doneStanding.filter((x) => typeof x === "string").slice(0, 50) : [] }))
          .filter((n) => n.items.length > 0 || n.doneStanding.length > 0);
        if (Array.isArray(m.standing)) patch.standingNotes = m.standing
          .filter((n) => n && typeof n.title === "string" && Array.isArray(n.items))
          .slice(0, 100)
          .map((n) => ({ title: n.title.trim().toLowerCase().slice(0, 200), items: n.items.filter((i) => i && typeof i.text === "string").slice(0, 50).map((i) => ({ id: String(i.id), text: i.text.slice(0, 300) })) }))
          .filter((n) => n.items.length > 0);
        if (patch.meetingNotes || patch.standingNotes) void saveSettings(patch as Partial<Settings>);
      }
      else if (m.type === "timelineHidden" && Array.isArray(m.ids)) void saveSettings({ timelineHidden: m.ids.filter((x) => typeof x === "string").slice(0, 50) });
      else if (m.type === "timelineOrder" && Array.isArray(m.ids)) void saveSettings({ timelineOrder: m.ids.filter((x) => typeof x === "string").slice(0, 100) });
      else if (m.type === "timelines" && Array.isArray(m.list)) {
        // V1.43: the kind, the time and the yearly repeat come through too (core/timelines.ts checks every field).
        void saveSettings({ timelines: cleanTimelines(m.list) });
      }
      else if (m.type === "homeTz") void saveSettings({ tmHomeTz: typeof m.id === "string" && validTz(m.id) ? m.id : null });
      else if (m.type === "headline" && typeof m.text === "string" && m.text.trim()) void saveSettings({ tmHeadline: m.text.trim().slice(0, 120) });
      else if (m.type === "sound") {
        const p: { tmSound?: number; tmMuted?: boolean } = {};
        if (Number.isFinite(m.tmSound)) p.tmSound = Math.max(0, Math.min(100, Math.round(m.tmSound as number)));
        if (typeof m.tmMuted === "boolean") p.tmMuted = m.tmMuted;
        void saveSettings(p);
      }
      // A post from an older Tab list (this build's list hands a new task over as an acknowledged draft, core/drafts.ts).
      else if (m.type === "add" && typeof m.title === "string" && m.title.trim()) void runAddMsg(m as unknown as Record<string, unknown>).catch(() => {});
      else if (m.type === "aware" && Array.isArray(m.list)) {
        void saveSettings({ aware: m.list.filter((a) => a && typeof a.id === "string" && typeof a.text === "string")
          .slice(0, 50).map((a) => ({ id: a.id, text: a.text.slice(0, 300), createdAt: String(a.createdAt || new Date().toISOString()) })) });
      }
      else if (m.type === "suggest" && typeof m.id === "string") {
        const pl = m.place && Number.isFinite(m.place.order) ? { type: m.place.type === "daily" ? "daily" as const : "once" as const, order: m.place.order as number, p1: m.place.p1 === true } : undefined;
        if (m.action === "dimx") { if (m.zone === "act" || m.zone === "soon" || m.zone === "x") void suggestionToDimx(m.id, m.zone); }
        else void (m.action === "add" ? approveSuggestion(m.id, pl) : m.action === "aware" ? suggestionToAware(m.id) : m.action === "dismiss" ? dismissSuggestion(m.id) : undefined);
      }
      else if (m.type === "inboxMin" && typeof m.at === "string") {
        // New tasks pop-up minimized: a real date, never later than now.
        const at = Date.parse(m.at);
        if (Number.isFinite(at)) void saveSettings({ tmInboxMinAt: new Date(Math.min(at, Date.now() + 60_000)).toISOString() });
      }
      else if (m.type === "dimxList" && Array.isArray(m.list)) void saveSettings({ dimx: cleanDimx(m.list) });
      // Urgent: ticked (its finished task gets the id the list picked, so Undo can find it), Undo, dragged onto the list.
      else if (m.type === "awareDone" && typeof m.id === "string" && UUID.test(String(m.todoId))) void awareDone(m.id, m.todoId);
      else if (m.type === "awareUndone" && UUID.test(String(m.todoId)) && m.item && typeof m.item === "object") {
        const it = m.item as Record<string, unknown>;
        if (typeof it.id === "string" && typeof it.text === "string" && it.text.trim())
          void awareUndone({ id: it.id.slice(0, 64), text: it.text.slice(0, 300), createdAt: typeof it.createdAt === "string" ? it.createdAt : new Date().toISOString() },
            Math.max(0, Math.min(50, Math.round(Number(m.index) || 0))), m.todoId);
      }
      else if (m.type === "awareToList" && typeof m.id === "string" && Number.isFinite(m.order)) void awareToList(m.id, m.order, m.kind === "daily" ? "daily" : "once", m.p1 === true);
      else if (m.type === "afkDone" && Array.isArray(m.list)) {
        // AFK timer (Sources/Afk.swift): each break joins the screen time timeline as a named break, "AFK".
        // s: last input before it, e: the "Back in the game" click, r: the first input after it started (the developer back at the Mac).
        const add = (m.list as { s?: unknown; e?: unknown; r?: unknown }[]).filter((x) => x && Number.isFinite(x.s) && Number.isFinite(x.e) && (x.e as number) >= (x.s as number))
          .slice(0, 50).map((x) => ({ s: Math.round(x.s as number), e: Math.round(x.e as number), reason: "AFK",
            ...(Number.isFinite(x.r) && (x.r as number) >= (x.s as number) ? { back: Math.round(x.r as number) } : {}) }));
        const log = settingsData(vaultStore.get()).awayLog || [];
        if (add.length) void saveSettings({ awayLog: [...log, ...add.filter((a) => !log.some((l) => l.s === a.s && l.e === a.e))].slice(-500) });
      }
      else if (m.type === "awayPatch") {
        const p: Partial<Settings> = {};
        if (Array.isArray(m.awayReasons)) p.awayReasons = m.awayReasons.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim().slice(0, 40)).slice(0, 30);
        if (Array.isArray(m.awayLog)) p.awayLog = (m.awayLog as { s?: unknown; e?: unknown; reason?: unknown; back?: unknown }[])
          .filter((x) => x && Number.isFinite(x.s) && Number.isFinite(x.e) && typeof x.reason === "string")
          .map((x) => ({ s: Math.round(x.s as number), e: Math.round(x.e as number), reason: (x.reason as string).trim().slice(0, 40),
            ...(Number.isFinite(x.back) ? { back: Math.round(x.back as number) } : {}) })).slice(-500);
        void saveSettings(p);
      }
      else if (m.type === "goals" && Array.isArray(m.list)) void saveSettings({ goals: cleanGoals(m.list) });
      else if (m.type === "meetPrefs" && m.prefs && typeof m.prefs === "object") {
        const patch: Partial<ReturnType<typeof meetPrefs>> = {};
        for (const key of ["booked", "msg", "soon", "privacy", "sBooked", "sMsg", "sSoon", "notes", "notesBlur"] as const) {
          const value = m.prefs[key];
          if (typeof value === "boolean") patch[key] = value;
        }
        const after = m.prefs.notesAfter;
        if (typeof after === "number" && [1, 2, 3, 5, 10, 15].includes(after)) patch.notesAfter = after;
        if (Array.isArray(m.prefs.notesSnooze)) {
          patch.notesSnooze = [...new Set(m.prefs.notesSnooze.filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 5 && x <= 60))].sort((a, b) => a - b).slice(0, 12);
        }
        if (Object.keys(patch).length) void saveSettings((st) => ({ meetAlerts: { ...meetPrefs(st ?? settingsData(vaultStore.get())), ...patch } }));
      }
      else if (m.type === "backdrop" && Number.isFinite(m.v)) void saveSettings({ tmBackdrop: Math.max(0, Math.min(100, Math.round(m.v))) });
      else if (m.type === "stHours" && Number.isFinite(m.v)) void saveSettings({ tmStHours: Math.max(1, Math.min(24, Math.round(m.v))) });
      else if (m.type === "workStyle") void saveSettings({ tmWorkStyle: workStyle(m.style) });
      // Master 1.80 (src/endday.ts): End day from the Tab list is the one day close (the Reset, then the countdown's answer). Its
      // result goes back to the Tab list in the mirror state (eod), so a failure is said there instead of being swallowed.
      else if (m.type === "reset") void bridgeEndDay(typeof m.id === "string" ? m.id.slice(0, 64) : undefined, (text) => masterPost({ type: "log", text }), cleanGateKey((m as { key?: unknown }).key));
      else if (m.type === "resetUndo") void undoEndDay(typeof m.id === "string" ? m.id.slice(0, 64) : undefined).catch(() => masterPost({ type: "log", text: "end day undo failed" }));
      else if (m.type === "notifyPref") void saveSettings({ tmNotify: m.on !== false });
      else if (m.type === "screentime") saveScreenTimeMsg(m);
      else if (m.type === "sync") { void sync(); void refreshGmail(); calRefreshIfStale(); }   // Tab held: the latest, Gmail included, the calendar when over a minute old (never asks macOS: only the Calendar switch does)
      else if (m.type === "localCal") {
        const account = localCalReplyOwner(m.session);
        if (!account) return;
        // This Mac's Calendar (ps-mac LocalCalendar.swift), any account but the developer's: into that person's own vault
        // (written only when an event changed) and the Meetings panel's status line.
        const cal = localSnap(m);
        if (cal) {
          void saveLocalCalendar(cal, account);
          // A choice for a calendar gone a long time is dropped, and one still here is marked seen.
          const cur = settingsData(vaultStore.get()).calChoices;
          if (!sameChoices(cur, tidyChoices(cur, cal.cals ?? []))) void saveSettings((st) => {
            if (localCalReplyOwner(m.session) !== account) return null;
            return { calChoices: tidyChoices(st?.calChoices, cal.cals ?? []) };
          }, account).catch(() => {});
        }
        localCalAnswered(m.session, localStatusPatch(m, Date.now()));
      }
      else if (m.type === "endDay:fresh") void sync();   // Master: the rule page opened to end the day (views/RuleBook.tsx): the latest list, once
      else if (m.type === "pull") { nudge(); localCalNudge(); refreshMeetingReminders(); }   // renew the native calendar plan alongside the existing 20 s nudge
      else if (m.type === "wake") { reconnect(); gymWake(); remWake(); boardWake(); calRefreshIfStale(); refreshMeetingReminders(true); }
      else if (m.type === "replyHandled" && typeof m.id === "string") void setReplyHandled(m.id, true);
      else if (m.type === "tap") { tapOn = !!m.on; retrack(); }
      else if (m.type === "psSettings") { const hadRem = !!psSettings; psSettings = m.data; { const hn = cleanDevName((m.data as { hostName?: unknown })?.hostName); if (hn) setDeviceNameHint(hn); } settingsListeners.forEach((l) => l()); remWake(!hadRem); rewindAys((m.data as { ays?: { today?: unknown } })?.ays?.today); }   // Rewind: today's Are you sure count (src/rewind.ts)
      else if (m.type === "tab") { tabState = { enabled: m.enabled, trusted: m.trusted, pane: typeof m.pane === "string" ? m.pane : undefined }; tapOn = !!m.on; retrack(); settingsListeners.forEach((l) => l()); }
      else if (m.type === "rememberStatus") { remembered = m.exists; touchLocked = m.locked === true; setMasterKeepOpen(m.exists); settingsListeners.forEach((l) => l()); }
      else if (m.type === "touchid") { touchMissed = Date.now(); settingsListeners.forEach((l) => l()); }
      else if (m.type === "lock") lock();
      else if (m.type === "remember") {
        // Keys from the macOS Keychain, in memory only. Wrong ones (passphrase changed on the
        // website) make Master forget them so the normal sign-in shows.
        void unlockRemembered(m.username, m.auth, m.kek).then(() => masterPost({ type: "log", text: "remembered sign in: ok" })).catch((e: unknown) => {
          const msg = e instanceof Error ? e.message : "";
          masterPost({ type: "log", text: `remembered sign in failed: ${msg.slice(0, 120)}` });
          // 1.93 Grace: a key the quota refusal kept from being checked on the server keeps the Keychain item.
          if (/wrong username or passphrase|no vault keys/i.test(msg) && !(e as { keepRemembered?: unknown } | null)?.keepRemembered) masterPost({ type: "remember:forget" });
        });
      }
    },
  };
  let t: number | undefined;
  let last = "";
  const send = () => {
    const s = vaultStore.get();
    // What the Tab overlay shows: tasks, settings (working on), clients and the latest calendar
    // snapshot (for the "Next 24 hours" meetings panel).
    const cal = s.status === "unlocked" ? calendarSnap(s) : null;
    // Plus the last week of screen time for the Tab list's screen time button.
    const week = new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10);
    // And client emails not dealt with yet (headers and Gmail's snippet only) for "Client emails".
    const docs = s.status === "unlocked" ? [...s.docs.values()].filter((d) => d.kind === "todo" || d.kind === "settings" || d.kind === "client"
      || (d.kind === "reply" && !(d.data as Reply).handled)
      || (d.kind === "screentime" && String((d.data as { day?: string }).day || "") >= week)
      || d.kind === "msender"   // Mac settings > Gmail replies, "Who emails me" (sender, account, time, subject; never a body)
      || d.kind === "tzperson"  // the Time zones screen's people (a name and a zone each)
      || d.kind === "tzzones"   // the Time zones screen's list of clocks (zone ids and names)
      || d.kind === "rcpt"      // Purchases (Master 1.65): the receipts, with the id of a photo but never the photo (a separate sealed file the Tab list cannot open)
      || d.kind === "tablayout" // Edit mode: where the Tab list's panels sit and which are removed
      || d.kind === "phonelayout" || d.kind === "phonedev" || d.kind === "bgdev"   // V1.56 the phone layout editor: each phone's layout, and which phones you have
      || d.kind === "remind"    // Settings > Annoying 15 min reminder: the reminders and their answers (a few KB)
      || d.kind === "ttime"     // Time spent (Master 1.65, core/timeest.ts): the clocks and each month's finished times, for Edit's past times and the overload line (a few KB)
      || d.kind === "project" || d.kind === "pprivate" || d.kind === "ptpl" || (d.kind === "doc" && s.role === "owner")   // Master 1.74 Clients in the Tab list: projects, their checklist and notes, templates (core/clientsop.ts)
      || d.kind === "journal"   // Master 1.74: the Map pill's month titles and notes (views/SeriesMap.tsx). Left out before, so a title typed there was saved but looked deleted the next time the map opened
      || (d.kind === "stline" && Number((d.data as { hour?: number }).hour) > Date.now() - 25 * 3600_000)) : [];
    if (cal) docs.push(cal);
    for (const extra of routineCalendarDocs(s)) if (extra.id !== cal?.id) docs.push(extra);
    // V1.59 Reply in the email panel (core/inlinereply.ts): how each reply went ("Replied", "Not sent"), never its words.
    if (s.status === "unlocked") for (const d of s.docs.values()) if (d.kind === "rout") { const { job: _j, ...rest } = d.data as { job?: unknown }; docs.push({ ...d, data: rest }); }
    // And the newest morning brief, for the Tab list's brief window (the sun button).
    const brief = s.status === "unlocked" ? latestBrief(s) : null;
    if (brief) docs.push(brief);
    // And the newest campaign statistics (the Tab list's Campaign stats panel).
    const cst = CAMPAIGNS_ON && s.status === "unlocked" ? campaignStats(s) : null;
    if (cst) docs.push(cst);
    // The developer's private release notes, newest few versions (the What's new panel and the update card's "For you").
    if (s.status === "unlocked" && s.red) docs.push(...recentPrivate(s.docs.values()));
    // Second Computer records (small: notes, file and job records, statuses; never file contents).
    if (s.status === "unlocked") for (const d of s.docs.values()) if (SECOND_KINDS.has(d.kind) || FIT_KINDS.has(d.kind)) docs.push(d);
    // (The Follow-up Radar's FUP button left the Tab list on 30 Oct 2026, the developer: "easier just using Claude".)
    const unlocked = s.status === "unlocked";
    // And the Cincee Campaigns live numbers (in memory only, asked for by the panel), while unlocked as the developer.
    const clive = CAMPAIGNS_ON && unlocked && s.red ? liveForMirror() : null;
    // And the G Squad view (names, working, shared tasks, already opened here; never a key) for the button and pop-up.
    const squad = unlocked ? squadView() : null;
    // And the G Squad chat's plain view (lines only while the chat is open, so the state stays small otherwise).
    const sqchat = unlocked ? chatView() : null;
    const gym = unlocked ? gymView() : null;   // G Squad Fitness: the cards others share, opened here (never a key)
    const sbsq = unlocked ? sbShareView() : null;   // the Soundboard's shared sounds (names and sizes, never a key)
    // Local first (V1.44): the Tab list's one line warning, its reminder card and the last export or import result.
    const local = unlocked ? s.local : null, lf = unlocked && !s.red ? localMirrorOut() : null;
    // And the open lead replies (a few rows, no feed) for the email panel's Reply (core/overlaymail.ts), the developer only.
    const leads = unlocked && mailOnSnap(s) ? leadRowsBoth(irepFeed(s), settingsData(s)) : null;   // Master 1.89: and the quieter list's rows (core/mailkind.ts)
    // And Link your phone's pairing (core/pairmac.ts): its phase, the six digit code and the QR's public offer part.
    const pair = unlocked ? pairForMirror() : null;
    // Master 1.89 link: plus the quiet sync line's state for the Tab list (core/linkwatch.ts).
    const withLink = <T extends object>(st: T) => Object.assign(st, { link: unlocked ? linkMirrorOut() : null, cap: unlocked ? capMirrorOut() : null });   // and the capacity view (src/capacity.ts)
    const withCarry = <T extends object>(st: T) => Object.assign(st, { carrySid: unlocked ? unlockToken() : null });   // Master 1.89 keep189 (core/carry.ts)
    const json = JSON.stringify(withCarry(withLink({ type: "state", eod: eodStore.get(), eodGate: unlocked ? eodGate.get() : null, lp: lpForShell(), unlocked, sleepAccount: unlocked ? sleepAccount(s.userId) : null, lullSid: unlocked ? lullSidNow() : null, red: unlocked && s.red, primary: unlocked && s.primary, lastSync: s.lastSync, routineSync: unlocked && routineSyncHealthy(s), docs, second: secondLocal(), clive, cal: calStatus.get(), squad, sqchat, gym, sbsq, local, lf, leads, pair })));
    if (json !== last) { last = json; masterPost({ type: "state", unlocked, payload: json }); }
    capNativeState(unlocked);   // capacity warnings (review r1, 5): native holds this state now, so its device ask can be answered
  };
  // At most 120 ms after the first change (not after the last one), so a busy vault (sync, screen
  // time) can never keep pushing the overlay's copy back.
  const later = () => { if (t === undefined) t = window.setTimeout(() => { t = undefined; send(); }, 120); };
  vaultStore.subscribe(later);
  eodStore.subscribe(later); eodGate.subscribe(later);   // Master 1.80: End day's result and a rule check it waits for (src/endday.ts)
  linkStore.subscribe(later);   // Master 1.89 link
  capStore.subscribe(later);    // capacity warnings (src/capacity.ts)
  let announcedAccount: string | null | undefined;
  const announceSleepAccount = () => {
    const s = vaultStore.get(), account = s.status === "unlocked" ? sleepAccount(s.userId) : null;
    if (account === announcedAccount) return;
    announcedAccount = account;
    masterPost({ type: "sleep:account", account }); // native owns the binding, sent synchronously ahead of mirror state
    if (account) masterPost({ type: "sleep:writerReady" });
  };
  vaultStore.subscribe(() => { clearSpentOnce(); announceSleepAccount(); });
  announceSleepAccount();
  window.setInterval(() => clearSpentOnce(), 30_000);
  masterPost({ type: "sleep:writerReady" });
  secondStore.subscribe(later);
  liveStore.subscribe(later);
  lowPower.subscribe(later);    // Master 1.65 Low power mode: the Tab list's button and Settings show the main page's answer
  calStatus.subscribe(later);   // the calendar read's status for the Meetings panel (a few dozen bytes more)
  squadStore.subscribe(later);  // G Squad: working count, members, shared tasks (src/squad/engine.ts)
  chatStore.subscribe(later);   // G Squad chat: unread count, votes, and the lines while open (src/squad/chatengine.ts)
  gymStore.subscribe(later);    // G Squad Fitness (src/squad/gym.ts)
  sbShareStore.subscribe(later);   // the Soundboard's shared sounds (src/squad/sbshare.ts)
  localSubscribe(later);        // local first: the last export or import note (src/localfirst.ts)
  mainPair().subscribe(later);  // Link your phone's pairing, run here for the Tab list (core/pairmac.ts)
  send();
  // One line in Master's log per inbox package handled: where from and how long it waited, never what it says.
  setPkgLog((source, at) => {
    const waited = at ? Math.max(0, Math.round((Date.now() - Date.parse(at)) / 1000)) : -1;
    masterPost({ type: "log", text: `inbox: ${source.replace(/[^a-z0-9-]/gi, "").slice(0, 20)} package handled, waited ${waited}s` });
  });
  // Who unlocked, for the shell's own developer-only parts (ps-mac Sources/Owner.swift): said after every
  // unlock and whenever it changes; nothing while locked (Sign out of this Mac clears it there).
  let ownerSaid: boolean | null = null, secondOn = false;
  const sayOwner = () => {
    const s = vaultStore.get();
    if (s.status !== "unlocked") { ownerSaid = null; return; }
    const red = bgAllowed(s);
    if (red !== ownerSaid) { ownerSaid = red; masterPost({ type: "owner", red }); }
    // Second Computer (Master 1.65: everyone's, behind its switch, core/secondswitch.ts; the developer's alone V1.42 to V1.64): it
    // starts once the account is unlocked and the switch is on, after the feature answers, so Master has started its own half
    // first (Second.setOn); switched off, both halves stop.
    const second = secondOnSnap(s);
    if (second && !secondOn) { secondOn = true; startSecond(masterPost); }
    else if (!second && secondOn) { secondOn = false; stopSecond(); }
  };
  vaultStore.subscribe(sayOwner);
  sayOwner();
  // The developer's own background videos come from his vault onto this Mac (src/core/bgvault.ts).
  startBgVault({ post: masterPost, listen: (f) => { bgShell.add(f); } });
  // Master 1.74: an AI message's Mark done follows this Mac's AI task API switches as they are now (none known yet: no button).
  startMailCards(masterPost, undefined, () => { const a = psSettings?.taskApi; return a?.on ? cleanScopes(a.scopes) : { done: false, inbox: false, lists: false }; });   // client email cards that stay until dismissed (src/mailcards.ts)
  startReplyEngine(masterPost, () => masterSettingsNow()?.mailSend ?? null);   // Reply from Master: the compose window's email, signatures and responses (src/replyengine.ts)
  startNotesCard(masterPost);   // meeting notes pop-up, top left (src/notescard.ts)
  startMeetingReminders("mac", masterPost);
  startMeetAlerts(masterPost);   // meeting alert cards (src/meetwatch.ts)
  setLessonIsland(masterPost);   // the island after a lesson: days in a row (src/lessons.ts)
  startGymWatch(masterPost);   // the gym reminder card (src/gymwatch.ts, core/gym.ts)
  // The Annoying 15 min reminders (src/remwatch.ts, core/remind.ts): the plan for the Mac's cards.
  startRemWatch(masterPost);
  startPostureWatch(masterPost);   // the Posture reminder (src/posturewatch.ts, core/posture.ts, Master 1.65)
  startChkWatch(masterPost);   // the Checklist reminder's clock: DO YOUR CHECKLIST on the Mac's card (src/chkwatch.ts, core/chkremind.ts, Master 1.65)
  setLocalCalReader((ask, session) => masterPost({ type: "localCal", op: "read", ask, session }), () => masterPost({ type: "localCal", op: "off" }));
  startCalRefresh();   // asks for the calendar every 2 minutes and on wake; the server reads Google every minute (src/calrefresh.ts)
  startIsland(masterPost, "mac");   // the Dynamic Island under the notch (src/island.ts)
  startIntel(masterPost);   // Master 1.91 Master Intelligence: next task suggestions out of the island (src/intel.ts)
  startTlWatch(masterPost);   // Master 1.90 Timeline widgets: the island reminders and the desktop cards to the Mac (src/tlwatch.ts)
  setEodLog((text) => masterPost({ type: "log", text }));   // Master: how long each step of End day took (times only)
  startDayCount(masterPost, "mac");   // Master 1.70 the day countdown: End day now? and the reminders out of the island (src/daycount.ts, ps-mac DayCountdown.swift)
  startPomodoro(() => islandNow());   // Pomodoro (src/pomodoro.ts): each phase saved as it ends, the island told at once
  // Second Computer (src/second/store.ts): started and stopped by sayOwner above, by its switch.
  startRebootWarn(masterPost);   // a card 10 min before the other Mac's auto reboot, with Postpone (src/rebootwarn.ts)
  startNoteLook(masterPost);   // notification card colours and the Other alerts sound to the Mac (src/notelook.ts, core/notelook.ts)
  startScreenRelay(masterPost);
  startMoneyPrefs(masterPost);   // the converter's currencies to the Mac (src/moneyprefs.ts)
  startScreenPrefs(masterPost);   // the remote screen's Picture and Delay numbers to the Mac (src/screenprefs.ts, core/screenswitch.ts)
  startSentryPrefs(masterPost);   // Sentry mode's restart if not unlocked to the Mac, for the restart helper pop up (src/sentryprefs.ts, V1.49)
  startDnd(masterPost, "mac");   // Do Not Disturb: what the native side mutes (src/dnd.ts, core/dnd.ts)
  startExamples(true);   // a brand new account starts with example tasks (src/examples.ts, core/examples.ts)
  startMasterStatus(masterPost);   // the "Master is active" pop-up: synced, next meeting (src/masterstatus.ts, ps-mac Popup.swift)
  startLinkCard(masterPost);   // Master 1.89 link: one card after the link has been broken for 10 minutes (src/linkcard.ts)
  startSquad(masterPost);   // G Squad (V1.40): working heartbeat, shared tasks, the pop-up's data, all with the hub (src/squad/engine.ts)
  startSquadBoard();   // G Squad Leaderboard and Screen time; last month's amount is added in the Leaderboard, nothing pops up (src/squad/board.ts)
  startChat(masterPost);   // G Squad chat (V1.40): tick every 2 min, pulls while open, the history vote card (src/squad/chatengine.ts)
  startGymSquad();   // G Squad Fitness (V1.40): your Fitness and Sleep cards, the boards, compare (src/squad/gym.ts)
  startFeatureSync(masterPost);   // V1.58: who is signed in and the From the squad switches for feature(), and the answers to the Mac (src/featuresync.ts)
  startTgBot();   // Add Telegram Bot (V1.47): reads this person's own bot while Master runs, only with a key in this Mac's Keychain (src/tgbot.ts)
  // Sign in once per Mac: the derived keys (never the passphrase) go to the macOS Keychain.
  setMasterRememberHook((username, auth, kek) => {
    if (keepSignedIn) masterPost({ type: "remember:save", username, auth, kek });
    else masterPost({ type: "remember:forget" });
  });
  masterPost({ type: "ready" });
}

// ---------- client emails: cards that stay until the developer dismisses them (src/mailcards.ts) ----------
export { firstSentences } from "./core/mail";   // moved to core (also used by the mail cards)

// ---------- "Master is open" (owner only) ----------
// While Master runs, is unlocked and its Tab watcher is on, it shows itself on a PRIVATE Realtime
// channel only the vault owner can join (migration 015). The website sees that and leaves Tab
// alone, so the two task overlays never show at once. No task data travels on this channel.
let chan: ReturnType<typeof sb.channel> | null = null;
let tapOn = false;
let masterOpen = false;
const openListeners = new Set<() => void>();
function setMasterOpen(v: boolean) { if (v !== masterOpen) { masterOpen = v; openListeners.forEach((l) => l()); } }

/** Website: true while Master is open on a Mac and handles Tab itself. */
export function masterIsOpen() { return masterOpen; }
export function useMasterOpen() {
  return useSyncExternalStore((l) => { openListeners.add(l); return () => { openListeners.delete(l); }; }, () => masterOpen);
}

function retrack() {
  if (!MASTER_MAC || !chan) return;
  if (tapOn) void chan.track({ app: "ps" }); else void chan.untrack();
}
// The developer keeps the shared "ps-presence" topic; every other owner has a private one of their own (migration 025),
// so nobody ever sees whether someone else's Master is open.
function presenceTopic(s: { red: boolean; userId: string | null }) {
  return s.red ? "ps-presence" : `ps-presence:${s.userId}`;
}
let chanTopic = "";
function joinPresence(topic: string) {
  chanTopic = topic;
  chan = sb.channel(topic, { config: { private: true, presence: { key: crypto.randomUUID() } } });
  const c = chan;
  c.on("presence", { event: "sync" }, () => {
    if (MASTER_MAC) return;
    const st = c.presenceState<{ app?: string }>();
    setMasterOpen(Object.values(st).some((list) => list.some((p) => p.app === "ps")));
  }).subscribe((status) => { if (status === "SUBSCRIBED") retrack(); });
}
/** Master 1.89 link: the link replaced the socket (core/vault.ts onLiveRenewed). Join afresh on the new one; what the
 *  website believes (masterOpen) stays as it was until the new channel's first sync, so it never takes Tab for a moment. */
function rejoinPresence() {
  if (!chan) return;
  const topic = chanTopic;
  void sb.removeChannel(chan);
  chan = null;
  joinPresence(topic);
}
function leavePresence() {
  if (chan) void sb.removeChannel(chan);
  chan = null;
  setMasterOpen(false);
}

let presenceStarted = false;
/** Main window (website or Master): join while the owner's vault is unlocked, leave on lock. */
export function startMasterPresence() {
  if (presenceStarted) return;
  presenceStarted = true;
  const check = () => {
    const s = vaultStore.get();
    const want = s.status === "unlocked" && s.role === "owner" && s.userId !== "dev" && s.userId !== "ps-overlay" && !s.local   // local first: no server to tell
      && presenceOn(settingsData(s).psPresence);   // Settings, Privacy and sharing: "Tell the website Master app is open" (missing = on)
    const topic = want ? presenceTopic(s) : "";
    if (chan && (!want || topic !== chanTopic)) leavePresence();
    if (want && !chan) joinPresence(topic);
  };
  vaultStore.subscribe(check);
  onLiveRenewed(rejoinPresence);   // Master 1.89 link
  check();
}

// ---------- Master settings (this Mac only, kept by the shell, never in the vault) ----------
/** Auto reboot for this Mac (ps-mac Sources/AutoReboot.swift; `status` is the root helper's own report). */
export interface RebootSettings {
  helper: "on" | "approve" | "off" | "missing" | "test"; mode: "off" | "watch" | "active";
  /** The timer length in minutes, 10 to 4320 (18 hours, 1080, unless the developer changes it; V1.28). */
  minutes: number; defaultMinutes: number;
  fileVault: "on" | "off" | "unknown"; passwordImmediately: boolean | null; model: string; error?: string;
  /** V1.28: the helper running now is from an older Master (Active and Postpone wait for this Mac's next restart). */
  helperOld?: boolean;
  /** V1.45 (ps-mac RebootHelperCore.swift): why a helper that ran here before is not running now. "update": macOS
   *  switched it off after an update; "settings": someone switched Master off in System Settings. */
  offBy?: "update" | "settings";
  /** V1.54 (ps-mac HelperCheckCore.swift): this Mac checks the helper fresh before Sentry mode (reboot:check), and the
   *  id of the last check it finished. */
  checks?: number; checked?: string;
  /** Master 1.80 (ps-mac AutoReboot.swift): Travel mode is on, so the helper runs Travel mode's Active timer (TravelCore.effective). */
  travel?: boolean;
  status?: {
    mode: "off" | "watch" | "active"; effectiveMode?: "off" | "watch" | "active"; activeAllowed?: boolean; bootTried?: boolean; safeMode?: boolean; watchOnlyBecause?: string | null;
    minutes: number; testOnce: boolean; session: "unlocked" | "locked" | "noUser";
    seenUnlock: boolean; counting: boolean; periodMinutes: number; deadline?: number; left?: number; wake?: number;
    bootedAt: number; configError: boolean; history: { at: number; kind: string; text: string }[]; log: string[];
    /** V1.28 (proto 2): seconds postponed so far, when the lock now running began (epoch s), whether the helper has its own
     *  record of a sign in this boot, and its last three lock periods, newest first. */
    proto?: number; postponed?: number; lockedAt?: number; signedIn?: boolean; periods?: import("./core/second").LockPeriod[];
  };
}
export interface MasterSettings {
  reboot?: RebootSettings; error?: string;
  triggerKey?: "tab" | "rightOption"; screenTime?: boolean;
  /** Master 1.67 Settings, the start animation (ps-mac Hatch.swift, UserDefaults hatch.launch): on unless switched off on this Mac. */
  launchScene?: boolean;
  snowstormWeather?: { release: string; choice: "offer" | "keep" | "off" };
  /** Security, "Remind me to set up the restart helper" (ps-mac HelperAlert.swift, UserDefaults helperAlert.remind): on unless switched off. */
  helperRemind?: boolean;
  /** Master 1.70 Keyboard and Tab, "Tell me when Tab is blocked" (ps-mac TabBlocked.swift, UserDefaults tabBlocked.on): on unless switched off. */
  tabBlocked?: boolean;
  /** This Mac's own computer name (Master 1.65, for the device list in Settings, Looks). */
  hostName?: string;
  /** V1.47 Tab overlay shortcuts (core/openkeys.ts, ps-mac OpenKeysCore.swift): the list in use (custom false: the old
   *  settings as a list, never changed), what each key code types on this Mac's layout, and which combos (their place
   *  among the combos) another app already holds. */
  /** overProtected (V1.58, the Mac's BuildRules; Master 1.71 per BUILD): false in the developer's own build, where Master never opens
   *  over 1Password or Signal, true in the G Squad build for every account. Missing (an older Mac) means true. */
  shortcuts?: { custom: boolean; list: import("./core/openkeys").OpenShortcut[]; labels?: Record<string, string>; layout?: string; taken?: number[]; overProtected?: boolean };
  /** Hold / and press . (on by default), and what those two keys type on this Mac's keyboard layout. */
  slashChord?: boolean; slashKeys?: { slash: string; dot: string; layout: string }; ignoredApps?: { id: string; name: string }[]; runningApps?: { id: string; name: string }[];
  /** Tab keeps the list open (core/tabstays.ts): on now, and whether someone chose it on this Mac. */
  tabStays?: boolean; tabStaysChosen?: boolean;
  /** 2.00 website rules (ps-mac SiteRules.swift). Missing: this Mac app has none, and "Are you sure" is as it was. `sites` are the same list as there. */
  siteRules?: { on: boolean; how: "after" | "ask"; minutes: number; choices: number[]; sites: string[] };
  /** Mac settings > App name (V1.36, ps-mac AppRename.swift): the name now, a rename running, why the last one stopped. */
  appName?: { name: string; busy: boolean; max: number; canRename: boolean; error?: string };
  islandMoved?: boolean;   // the Dynamic Island was dragged off the top centre on this Mac (Island.swift, G Squad)
  /** V1.58: the island is away (its right click menu: Disappear for this meeting, or for a time) until this wall clock
   *  time (ms), or null. Island.swift; the island settings show it and bring it back ({type:"island:show"}). */
  islandAway?: { kind: "minutes" | "meeting"; until: number } | null;
  /** Reply from Master (ps-mac MailSend.swift): which Gmail accounts can send, whether an Instantly key is kept, how many
   *  sends are waiting. Never a token or the key itself. */
  mailSend?: MailSendStatus;
  /** Add Telegram Bot (V1.47, ps-mac TelegramBot.swift, src/tgbot.ts): a bot key kept in this Mac's Keychain (never the key
   *  itself), and what the main page's reader says. */
  tgBot?: { saved: boolean } & Partial<Omit<import("./tgbot").TgView, "saved">>;
  /** Settings, AI task API (ps-mac TaskApi.swift): on or off, listening or why not, the switches, the key's last 4
   *  characters (never the key), and the last request (when, which endpoint, its status). */
  taskApi?: { on: boolean; running: boolean; port: number; error?: string | null; scopes?: Record<string, boolean>; keyTail?: string | null;
    last?: { at: number; what: string; status: number } | null; count?: number };
  /** Master 1.91 Settings, Claude widget (ps-mac WidgetConn.swift): the relay address, whether a relay key is kept (never the key),
   *  each way in's state and this Mac's socket path. */
  widgetConn?: { relayUrl: string | null; relayKeySaved: boolean; relay: string; local: string; localError: string | null; socket: string | null };
}
export interface MailSendStatus {
  gmail: { account: string; connected: boolean; problem?: string }[];
  instantly: { saved: boolean; problem?: string };
  /** 1.65: Proton Mail Bridge linked on this Mac, and a problem code (core/protonmail.ts PROTON_PROBLEMS). */
  proton?: { linked: boolean; problem?: string | null };
  waiting: number;
}
let psSettings: MasterSettings | null = null;
const settingsListeners = new Set<() => void>();
export function useMasterSettings() {
  return useSyncExternalStore((l) => { settingsListeners.add(l); return () => { settingsListeners.delete(l); }; }, () => psSettings);
}
/** V1.52: the Mac's settings now (null until they came), and a listener for changes outside React (Sleep mode's plan). */
export const masterSettingsNow = (): MasterSettings | null => psSettings;
export function onMasterSettings(l: () => void): () => void { settingsListeners.add(l); return () => { settingsListeners.delete(l); }; }

// Tab over other apps (shell state) and "remembered on this Mac".
let tabState: { enabled: boolean; trusted: boolean; pane?: string } | null = null;
let remembered = false;
export function useMasterTab() {
  return useSyncExternalStore((l) => { settingsListeners.add(l); return () => { settingsListeners.delete(l); }; }, () => tabState);
}
export function useMasterRemembered() {
  return useSyncExternalStore((l) => { settingsListeners.add(l); return () => { settingsListeners.delete(l); }; }, () => remembered);
}

// "Remember me" (sign-in screen, ticked by default). Lock (27 Oct 2026): keys leave memory and Master
// opens again with Touch ID or the Mac password (ps-mac TouchLock.swift); "Sign out of this Mac"
// forgets this Mac (both Keychain items deleted, the passphrase next time).
let keepSignedIn = true;
let touchLocked = false;
let touchMissed = 0;
export function rememberChoice() { return keepSignedIn; }
export function setRememberChoice(v: boolean) { keepSignedIn = v; }
/** Locked with Touch ID: the locked screen offers "Unlock with Touch ID". */
export function useMasterTouchLocked() {
  return useSyncExternalStore((l) => { settingsListeners.add(l); return () => { settingsListeners.delete(l); }; }, () => touchLocked);
}
/** When Touch ID was last cancelled or failed (0: never), for a quiet hint. */
export function useMasterTouchMissed() {
  return useSyncExternalStore((l) => { settingsListeners.add(l); return () => { settingsListeners.delete(l); }; }, () => touchMissed);
}
/** Master Lock: wipe keys from memory; Touch ID (or the Mac password) opens Master again. */
export function masterLock() {
  if (vaultStore.get().local) { lock(); return; }   // local first: no Keychain sign in to lock; Open on the sign in brings it back
  masterPost({ type: "lock:mac" });
  lock();
}
/** Asks the Mac for Touch ID (or its password); the keys come back as a "remember" message. */
export function masterTouchUnlock() { masterPost({ type: "touchid:unlock" }); }
/** Sign out of this Mac: wipe keys from memory and forget this Mac, back to the passphrase. */
export function masterSignOut() {
  masterPost({ type: "signout" });
  lock();
}

// ---------- the Mac's default microphone (Master only) ----------
export type MicState = { current: string; devices: { uid: string; name: string }[] };
let mic: MicState | null = null;
const micListeners = new Set<() => void>();
function setMic(m: MicState) {
  mic = { current: String(m.current || ""), devices: Array.isArray(m.devices) ? m.devices.filter((d) => d && typeof d.uid === "string").map((d) => ({ uid: d.uid, name: String(d.name || d.uid) })) : [] };
  micListeners.forEach((l) => l());
}
/** null outside Master (a website cannot change the Mac's microphone). */
export function useMasterMic() {
  return useSyncExternalStore((l) => { micListeners.add(l); return () => { micListeners.delete(l); }; }, () => mic);
}
export function askMic() { if (MASTER_MAC) masterPost({ type: "mic:get" }); }
export function chooseMic(uid: string) { if (MASTER_MAC) masterPost({ type: "mic:set", uid }); }
