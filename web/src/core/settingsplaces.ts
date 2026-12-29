// 2.00: where every setting stands in the new Settings, in ONE list. The Mac's new design, the GrapheneOS app and the iPhone web app all
// draw from it (master/settings/), each in its own layout, so a setting has the same group and the same name everywhere.
// What a setting IS (its name, its line, who sees it, its control) stays in core/settingsindex.ts and views/SettingsGroups.tsx: this file
// only says where it stands, what the row says if that can be shorter, and which rare ones wait under the page's one More.
//  - A setting that is not drawn inside another one stands in PLACES exactly once (tests/settingsplaces.test.ts fails otherwise).
//  - One drawn inside another (its `parent`) goes where its parent goes.
//  - EXTRA: pieces the old index never knew (the island's rows, the meeting alerts, the gym's switches...), so the new search finds them.
//    They are not in the old list on purpose: with the new design off, Settings and its search are 1.94's.
// Adding a setting: its entry and control as always, then its id here. Pure: no React, no DOM.
import { SETTINGS, visibleTo, type Ctx, type GroupId, type SetEntry } from "./settingsindex.ts";

export type PlaceId = "tasks" | "looks" | "alerts" | "time" | "health" | "device" | "people" | "safe";
export interface Section { id: string; label: string; /** One or two words for the line under the group's name. */ tag: string; /** The same section on a phone, which has no keys and no mouse. */ phone?: [string, string]; /** Setting ids, in order. A "~" in front: rare, under the page's More. */ rows: string }
export interface Place { id: PlaceId; label: string; icon: string; sections: Section[] }

export const PLACES: Place[] = [
  { id: "tasks", label: "Tasks", icon: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2", sections: [
    { id: "tick", label: "Ticking", tag: "ticking", rows: "tick-mode completed-show completed-keep task-streaks" },
    { id: "add", label: "Adding", tag: "adding", rows: "nl-dates nl-remind typed-prio voice-capture phone-add-button ~add-button ~new-badge" },
    { id: "later", label: "Later and repeating", tag: "repeating", rows: "scheduled-tasks repeat-p1" },
    { id: "plan", label: "Planning", tag: "planning", rows: "te-warn te-hours te-est te-track te-intel plan-today map-blocks ~resume-context ~smart-views" },
    { id: "receipts", label: "Receipts", tag: "receipts", rows: "receipts" },
  ] },
  { id: "looks", label: "Looks", icon: "M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.6 0-1-.9-1.4-.9-2.4 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5C21 6.6 17 3 12 3zM7.5 10.5h.01M12 7.5h.01M16.5 10.5h.01", sections: [
    { id: "design", label: "Design and colour", tag: "light and dark", rows: "mac-design look accent phone-layout" },
    { id: "size", label: "Size and text", tag: "text size", rows: "layout-text task-size" },
    { id: "behind", label: "Background", tag: "background", rows: "background bg-colour transparency rain phone-videos" },
    { id: "parts", label: "Parts of the list", tag: "colours of parts", rows: "working-on prio-groups outline overdue-tab ~panel-colours ~routine-widget ~crm-appearance ~mouse-trail" },
  ] },
  { id: "alerts", label: "Reminders and alerts", icon: "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0", sections: [
    { id: "quiet", label: "Quiet", tag: "quiet", rows: "dnd popups" },
    { id: "remind", label: "Reminders", tag: "reminders", rows: "reminders chk-on chk-every ~chk-sound ~chk-test ~daily-reminder" },
    { id: "meet", label: "Meetings", tag: "meetings", rows: "meeting-reminders meetings meet-bubble meet-bubble-lead calendar calendars private-ends ~meet-bubble-style" },
    { id: "cards", label: "Cards and pop-ups", tag: "cards", rows: "phone-live phone-checks phone-perms mweb-alerts ai-done welcome-back welcome-back-min ~workout-mac ~card-looks" },
  ] },
  { id: "time", label: "Day and time", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2", sections: [
    { id: "day", label: "Your day", tag: "new day", rows: "auto-reset home-tz ~day-ends ~tz-focus ~tz-names" },
    { id: "left", label: "Time left", tag: "time left", rows: "cd-on cd-mode cd-remind cd-p1 cd-island cd-size cd-color ~cd-font ~cd-weight ~cd-anim ~cd-lively ~cd-tz" },
    { id: "pomo", label: "Work timer", tag: "work timer", rows: "pomo-on pomo-work pomo-short pomo-long pomo-auto pomo-sound ~pomo-rounds ~pomo-clock" },
    { id: "screen", label: "Screen time and breaks", tag: "screen time", rows: "screen-time phone-screen-time phone-usage site-rules afk ~st-hours" },
  ] },
  { id: "health", label: "Sleep and health", icon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z", sections: [
    { id: "sleep", label: "Sleep", tag: "sleep", rows: "sleep.alarms sleep.wake-in sleep-settings" },
    { id: "gym", label: "Gym", tag: "gym", rows: "fitness" },
    { id: "stand", label: "Stand up", tag: "standing up", rows: "stand-on stand-every stand-len stand-hours ~stand-sound ~stand-test" },
    { id: "posture", label: "Sit up straight", tag: "posture", rows: "posture-on posture-every posture-hours ~posture-test" },
  ] },
  { id: "device", label: "Sound, keys and island", icon: "M4 9v6h4l5 4V5L8 9zM17 8.5a5 5 0 0 1 0 7M19.8 5.5a9 9 0 0 1 0 13", sections: [
    { id: "sound", label: "Sound", tag: "volume", rows: "sounds tick-sound mic audio-priority airpods phone-haptics ~edit-sounds" },
    { id: "keys", label: "Keys and mouse", tag: "shortcuts", phone: ["Opening and swiping", "opening"], rows: "trigger-key phone-open tab-stays middle-click invert-swipe ~tab-blocked ~ignored-apps" },
    { id: "island", label: "Island", tag: "island", rows: "island phone-island phone-inapp-island island-progress island-task-only dynamic-orb ~start-animation" },
    { id: "power", label: "Battery", tag: "battery", rows: "lp-on lp-auto-mac lp-auto-phone ~lp-alarms ~lp-feature" },
    { id: "tools", label: "Recording and network", tag: "recording", rows: "screenrec spotlight-money network activity mweb-install ~app-name ~phone-not-here" },
  ] },
  { id: "people", label: "Email, AI and friends", icon: "M4 5h16v11H9l-5 4zM8.5 9h7M8.5 12h4.5", sections: [
    { id: "mail", label: "Email and messages", tag: "email", rows: "client-emails proton-bridge whatsapp telegram-bot reply-from-ps reply-in-panel mail-human ~mail-human-cloud ~gmail-replies" },
    { id: "ai", label: "AI", tag: "AI", rows: "assist-ai task-api auto-approve claude-widget" },
    { id: "friends", label: "Friends", tag: "friends", rows: "add-friend gs-open gs-share gs-money ~squad-features" },
  ] },
  { id: "safe", label: "Account and safety", icon: "M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6zM9.5 12l2 2 3.5-3.5", sections: [
    { id: "update", label: "Updates", tag: "updates", rows: "updates phone-updates mac-app update-every whats-new version ~replay-update ~replay-reveal" },
    { id: "lock", label: "Locks and passwords", tag: "passwords", rows: "security vault-safety phone-lock phone-signin phone-stay mweb-stay phone-ays ~ps-presence" },
    { id: "data", label: "Your data", tag: "backup", rows: "local-data local-backup capacity kept vault rewind ~fuller-history" },
    { id: "devices", label: "Your devices", tag: "devices", rows: "link-iphone mac-phone-signin second phone-macs mweb-project ~project ~invite" },
    { id: "away", label: "When you leave the Mac", tag: "travel", rows: "sentry-battery sentry-lid sentry-restart ~sentry-restart-sleep travel-status travel-timer ~travel-radios ~travel-button" },
    { id: "help", label: "Help", tag: "help", rows: "setup tour-again tips ~tips-show ~examples" },
  ] },
];

/** Shorter or plainer words for a row of the new design. A name only where ours says nothing outside its old page ("How often"); an
 *  empty line where the name says it all. Everything not here keeps the words of core/settingsindex.ts. */
export const SHORT: Record<string, { name?: string; line?: string }> = {
  "tick-mode": { line: "Keep it under Completed, or let it go." }, "completed-show": { line: "The grey list of what you ticked." }, "completed-keep": { name: "Keep ticked tasks for", line: "" },
  "task-streaks": { line: "A small flame counts how often in a row." }, "nl-dates": { line: "Type tomorrow 9am or every weekday." }, "nl-remind": { line: "Tomorrow 9am also reminds you at 8:45." },
  "typed-prio": { name: "Type P1, P2 or P3", line: "Sets the priority of a new task." }, "voice-capture": { line: "A microphone in Add task. It stays on this Mac." }, "phone-add-button": { name: "Show the Add button", line: "" }, "add-button": { name: "Colour of the Add button", line: "And what it does when you click it." },
  "scheduled-tasks": { line: "A task for later waits at the bottom of the list." }, "repeat-p1": { line: "For what comes back every week, month or year." },
  "te-warn": { line: "Says so when today does not fit in your free time." }, "te-hours": { line: "Your free time is this, minus your meetings." }, "te-est": { line: "How long a task will take. It learns from last time." },
  "te-track": { line: "How long a task really took, without breaks." }, "te-intel": { line: "What to do next, from how long things take you." }, "receipts": { line: "Scan them with your phone, see what you spend." },
  "mac-design": { line: "" }, "look": { name: "Light, dark and other looks", line: "" }, "accent": { line: "Blue, green, red or your own." }, "layout-text": { name: "Text size, font and spacing", line: "" }, "task-size": { line: "" },
  "background": { line: "A picture, a pattern or a video behind the list." }, "bg-colour": { line: "One plain colour behind the list." }, "transparency": { name: "See through", line: "How much of your screen shows behind the list." }, "rain": { line: "" },
  "working-on": { line: "How the task you are on stands out." }, "prio-groups": { line: "The box around tasks with the same priority." }, "outline": { name: "Priority 1 outline", line: "" }, "overdue-tab": { name: "Overdue card colours", line: "" },
  "daily-reminder": { line: "It is one of the reminders above now." }, "dnd": { name: "Do Not Disturb", line: "Focus modes, who gets through, and when." }, "popups": { name: "Pop-ups", line: "" }, "reminders": { name: "Reminders that keep coming back", line: "Every 15 minutes, until you answer." },
  "chk-on": { name: "Nudge me when nothing gets ticked", line: "" }, "chk-every": { name: "Nudge after", line: "" }, "chk-sound": { name: "Nudge with a soft chime", line: "" }, "chk-test": { name: "Try a nudge", line: "" },
  "meeting-reminders": { name: "Remind me before a meeting", line: "" }, "meetings": { name: "Meeting cards and notes", line: "Booked calls, private mode, your notes in a call." }, "meet-bubble": { line: "" }, "meet-bubble-lead": { name: "Show the meeting this long before", line: "" }, "meet-bubble-style": { name: "Look of the meeting on the island", line: "" },
  "welcome-back": { line: "What you were on before you left." }, "welcome-back-min": { name: "Welcome back after", line: "" }, "ai-done": { name: "When an AI chat ends", line: "" },
  "auto-reset": { name: "Reset your list each day", line: "Clears what you ticked, at the time you pick." }, "day-ends": { name: "A late night counts for the day before until", line: "For night shifts." }, "st-hours": { name: "Hours on the screen time line", line: "" },
  "cd-on": { name: "Show the time left today", line: "" }, "cd-remind": { name: "Tell me how much is left", line: "" }, "cd-p1": { name: "A timer on Priority 1 tasks", line: "" }, "cd-island": { name: "Time left on the island", line: "" }, "cd-size": { name: "Size of the time left", line: "" }, "cd-color": { name: "Colour of the time left", line: "" },
  "cd-font": { name: "Font of the time left", line: "" }, "cd-weight": { name: "Thickness of the time left", line: "" }, "cd-anim": { name: "How the time left moves", line: "" }, "cd-lively": { name: "Livelier near the end", line: "It wakes up in the last hour." }, "cd-tz": { name: "Time zone of the time left", line: "" },
  "pomo-on": { name: "Pomodoro timer", line: "Work, short break, work again." }, "pomo-work": { name: "Work for", line: "" }, "pomo-short": { line: "" }, "pomo-long": { line: "" }, "pomo-rounds": { line: "" }, "pomo-auto": { line: "" }, "pomo-sound": { line: "" }, "pomo-clock": { name: "Time left on the island while you work", line: "" },
  "screen-time": { line: "" }, "phone-screen-time": { line: "" }, "afk": { name: "Time away from the Mac", line: "A stopwatch while you are gone." },
  "sleep.alarms": { name: "Alarms", line: "" }, "sleep.wake-in": { line: "Sleep now, wake after a nap or a full night." }, "sleep-settings": { name: "The sleep screen", line: "Clock, wake light, sounds and the rest." }, "fitness": { name: "Gym settings", line: "Rest times, sets, week goal and the gym reminder." },
  "stand-on": { name: "Remind me to stand up", line: "" }, "stand-every": { name: "Stand up every", line: "" }, "stand-len": { name: "Stand for", line: "" }, "stand-hours": { name: "Stand up only between", line: "" }, "stand-sound": { line: "" }, "stand-test": { name: "Try a stand-up", line: "" },
  "posture-on": { name: "Remind me to sit up straight", line: "" }, "posture-every": { name: "Sit up every", line: "" }, "posture-hours": { name: "Sit up only between", line: "" }, "posture-test": { name: "Try it", line: "" },
  "sounds": { name: "Sounds of the app", line: "" }, "tick-sound": { line: "" }, "audio-priority": { name: "Which speakers and microphone first", line: "The order is in the volume mixer." }, "airpods": { name: "AirPods button", line: "" }, "phone-haptics": { name: "Vibration", line: "" }, "mic": { line: "" },
  "trigger-key": { name: "Keys that open your list", line: "" }, "phone-open": { line: "" }, "tab-stays": { line: "Tap Tab once, it stays." }, "middle-click": { name: "Press harder for a middle click", line: "" }, "invert-swipe": { name: "Swipe the other way", line: "" },
  "island": { name: "The island", line: "" }, "island-progress": { line: "Asks how it goes, on the island." }, "island-task-only": { line: "" }, "phone-island": { name: "Island over every app", line: "" }, "phone-inapp-island": { line: "" }, "dynamic-orb": { name: "Orb with your AI chats", line: "" },
  "lp-on": { line: "Your list stays, the rest sleeps." }, "lp-auto-mac": { line: "" }, "lp-auto-phone": { line: "" }, "lp-alarms": { line: "" }, "screenrec": { line: "Your calls, or anything on the screen." }, "spotlight-money": { line: "Type 50 lari in Spotlight, see it in your own money." }, "network": { line: "" }, "activity": { line: "" },
  "client-emails": { line: "Mail from your clients, next to your tasks." }, "proton-bridge": { name: "Proton Mail", line: "" }, "whatsapp": { name: "WhatsApp", line: "" }, "telegram-bot": { name: "Telegram", line: "Text a task to your own bot." }, "reply-from-ps": { name: "Your replies", line: "Signature, quick replies, sending accounts." },
  "reply-in-panel": { name: "Reply inside the email", line: "" }, "mail-human": { name: "Put automated emails apart", line: "" }, "assist-ai": { name: "Connect Claude or Codex", line: "" }, "task-api": { name: "Let an AI use your tasks", line: "" }, "auto-approve": { name: "Say yes for me", line: "Your AI goes on without asking you each time." }, "claude-widget": { line: "" },
  "add-friend": { name: "Add a friend", line: "" }, "gs-open": { line: "" }, "gs-share": { name: "What friends can see", line: "Anything off is never sent." }, "gs-money": { line: "" },
  "updates": { name: "Look for a new version", line: "" }, "phone-updates": { name: "Look for a new version", line: "" }, "update-every": { name: "Look by itself every", line: "Minutes." }, "whats-new": { line: "" }, "version": { line: "" }, "security": { name: "Locks and restarts", line: "Auto reboot, Are you sure, signing out." },
  "local-backup": { name: "Save a copy of my data", line: "" }, "local-data": { line: "" }, "kept": { name: "Older versions", line: "" }, "rewind": { name: "Your year in review", line: "" }, "link-iphone": { name: "Connect your iPhone", line: "" }, "second": { name: "Your other Mac", line: "" },
  "sentry-battery": { name: "Sentry mode: stop at low battery", line: "" }, "sentry-lid": { name: "Sentry mode: go on with the lid closed", line: "" }, "sentry-restart": { name: "Sentry mode: restart if nobody unlocks", line: "" }, "sentry-restart-sleep": { name: "The same, during Sleep mode", line: "" },
  "travel-status": { line: "" }, "travel-timer": { name: "Travel mode: restart after", line: "" }, "travel-radios": { name: "Travel mode: Bluetooth off", line: "" }, "travel-button": { name: "Travel mode: show the button", line: "" },
  "setup": { name: "Set up again, step by step", line: "" }, "tour-again": { name: "Show me around", line: "" }, "tips": { name: "Show the tips again", line: "" }, "tips-show": { name: "Tips for new things", line: "" },
  "phone-layout": { name: "How the list is drawn", line: "" }, "phone-videos": { line: "Sealed before they leave this phone." }, "panel-colours": { line: "Your own colours for Meetings, Emails and the rest." }, "routine-widget": { line: "Its colour and effect." }, "mouse-trail": { line: "What follows your mouse over the tasks." }, "crm-appearance": { name: "Look of the Clients screen", line: "" }, "calendars": { name: "Which calendars count", line: "" }, "calendar": { name: "Meetings from this Mac's calendar", line: "" }, "private-ends": { line: "" }, "phone-live": { name: "Notifications at once", line: "Within seconds, over one quiet connection." }, "phone-checks": { name: "Look for news in the background", line: "" }, "phone-perms": { name: "What the phone allows", line: "Notifications, alarms, running while it sleeps." }, "workout-mac": { line: "Once, after a workout on your phone." }, "card-looks": { line: "For each kind of card." }, "tz-focus": { line: "" }, "tz-names": { line: "Double click a clock's name to change it." }, "cd-mode": { name: "When your day ends", line: "" }, "phone-usage": { name: "Let it count your apps", line: "Never Signal or 1Password." }, "edit-sounds": { name: "Sounds in Edit pages", line: "" }, "tab-blocked": { line: "Names the app that hides your keys, and what helps." }, "ignored-apps": { line: "For games that use the same key." }, "app-name": { name: "Name of the app on this Mac", line: "" }, "phone-not-here": { name: "Only on the Mac", line: "Keys, middle click, the mixer and AirPods." }, "mail-human-cloud": { name: "Let Claude or Codex sort emails", line: "Never the ones from your clients." }, "gmail-replies": { line: "" }, "squad-features": { name: "Features from friends", line: "" }, "mac-app": { line: "Your list over any app, with one key." }, "replay-update": { line: "" }, "replay-reveal": { line: "" }, "phone-lock": { line: "Forgets your keys until you open it again." }, "phone-signin": { line: "Your keys stay in this phone, behind your finger." }, "phone-stay": { line: "Opens at once, never locks by itself." }, "mweb-stay": { line: "Opens at once, never locks by itself." }, "phone-ays": { line: "A pause before you open YouTube or Netflix." }, "ps-presence": { line: "So the website leaves the key to this Mac." }, "fuller-history": { line: "Also what you missed, added or deleted. Only you see it." }, "mac-phone-signin": { name: "Sign in on your phone", line: "Scan a code, nothing to type." }, "mweb-project": { line: "Changing it signs you out on this phone." }, "invite": { line: "On the website: Settings, Invite owners." }, "project": { name: "Where your data is kept", line: "Your own Supabase project." }, "phone-macs": { line: "Restart, shut down or lock them from here." }, "mweb-install": { line: "" }, "start-animation": { line: "" }, "lp-feature": { name: "Have a low power mode at all", line: "" }, "smart-views": { line: "" }, "examples": { line: "" }, "vault": { line: "" }, "vault-safety": { line: "" },
};

const MAC = { on: ["mac"] as SetEntry["on"] }, NOT_PHONE = { on: ["mac", "web"] as SetEntry["on"] };
const inside = (parent: string, rest: Partial<SetEntry> = {}) => { const p = SETTINGS.find((e) => e.id === parent)!; return (id: string, name: string, line: string, words: string[], more: Partial<SetEntry> = {}): SetEntry =>
  ({ id, group: p.group, name, line, words, parent, ...(p.on ? { on: p.on } : {}), ...(p.go ? { go: p.go } : {}), ...(p.mailCan ? { mailCan: true as const } : {}), ...rest, ...more }); };
const isl = inside("island"), dnd = inside("dnd"), meet = inside("meetings"), rem = inside("meeting-reminders"), gym = inside("fitness"), afk = inside("afk"), sq = inside("gs-open"), type = inside("layout-text");
/** Settings that live inside another one's control or screen and that the old index does not know. */
export const EXTRA: SetEntry[] = [
  isl("isl-shape", "Where the island is, or off", "Around the notch, a pill below it, or off.", ["off", "hide island", "no island", "pill", "notch", "shape"]),
  isl("isl-look", "Island colours and size", "A look for each shape.", ["colour", "size", "background"]),
  isl("isl-tick", "Tick circle side", "Left or right of the task.", ["left", "right", "circle"]),
  isl("isl-next", "Show the next Priority 1 task", "When nothing is in progress.", ["priority 1", "next", "idle"]),
  isl("isl-fx", "Island text colour and effect", "And the colour of its lightning.", ["text colour", "effect", "lightning"]),
  isl("isl-pos", "Put the island back at the top", "After you dragged it somewhere else.", ["move", "moved", "position", "drag"]),
  isl("isl-hide", "Click hides the island for", "A click on its top line.", ["hide", "minutes", "away", "disappear"]),
  isl("isl-bar", "Grey bar while the island is off", "In the list, always, or never.", ["bar", "grey"]),
  isl("isl-full", "Island over full screen apps", "It moves into the top bar.", ["full screen", "movie", "video"]),
  isl("isl-cards", "Cards come out of the island", "Or show top right, for each kind.", ["cards", "notifications", "top right"]),
  isl("isl-sound", "Island sounds", "The chime of its big moments.", ["sound", "chime"]),
  dnd("dnd-modes", "Focus modes", "Your own modes, with a name and an icon.", ["focus", "mode", "work", "driving"]),
  dnd("dnd-mutes", "What Do Not Disturb mutes", "Emails, chats, meetings, reminders.", ["mute", "silence", "block"]),
  dnd("dnd-people", "Who always gets through", "People Do Not Disturb never mutes.", ["people", "allow", "exceptions", "vip"]),
  dnd("dnd-when", "Do Not Disturb by the clock", "On and off by itself, on the days you pick.", ["schedule", "night", "automatic", "every day"]),
  dnd("dnd-island", "Moon on the island", "Shows while Do Not Disturb is on.", ["moon", "island"], MAC),
  meet("meet-booked", "Card when a call is booked", "With or without its sound.", ["booked", "new meeting", "sound"]),
  meet("meet-private", "Ask to start private mode", "When a meeting starts.", ["private mode", "hide names", "screen sharing", "privacy"]),
  meet("meet-notes", "Show my notes during a call", "And how long after it starts.", ["notes", "checklist", "call"]),
  meet("meet-blur", "Blur my notes until I hover", "In case you share your screen.", ["blur", "screen sharing", "hide"]),
  rem("mr-words", "Words that make it a meeting", "Titles with these words get a reminder.", ["keywords", "title", "lesson"]),
  rem("mr-volume", "Meeting reminder volume", "How loud it rings.", ["volume", "loud", "sound", "quiet"]),
  rem("mr-idle", "Ring when I am away before a meeting", "After how long, and how early.", ["idle", "ring", "away"], MAC),
  rem("mr-phone", "Ring my phone too", "When the Mac rings for a meeting.", ["phone", "ring", "linked"]),
  rem("mr-open", "Open the video call by itself", "Ask first, on or off.", ["zoom", "meet", "teams", "join", "automatic", "link"], NOT_PHONE),
  afk("afk-after", "Away starts after", "Minutes without a key or the mouse.", ["idle", "minutes", "how long"]),
  afk("afk-video", "Not away while a video plays", "", ["video", "movie", "youtube"]),
  afk("afk-meet", "Not away during meetings", "", ["meeting", "call"]),
  afk("afk-apps", "Never away in these apps", "", ["apps", "exceptions"]),
  gym("fit-last", "Start at your last weight", "New sets take your last weight and reps.", ["weight", "last", "sets"]),
  gym("fit-scan", "Scan button in a workout", "Finds the exercise from the machine's label.", ["scan", "camera", "machine"]),
  gym("fit-island", "Island in workouts", "Rest, new exercises and hints.", ["island", "rest"], { on: ["phone"] }),
  gym("fit-sleep", "Sleep goal", "How long you want to sleep, and the question about it.", ["sleep goal", "hours of sleep", "target"]),
  gym("fit-share", "Gym with friends", "What the squad sees of your training.", ["share", "squad", "friends"]),
  gym("fit-setup", "Make a training plan", "A few questions, then a plan.", ["plan", "program", "setup", "training"]),
  sq("gs-name", "Your name and picture for friends", "", ["name", "picture", "photo", "avatar"]),
  sq("gs-notes", "Messages from friends", "A card, the island and its sound.", ["chat", "message", "notification", "sound"]),
  sq("gs-looks", "How the chat looks", "Colour, bubbles, text size and background.", ["chat", "bubbles", "gif", "colour"]),
  type("type-size", "Text size", "Bigger or smaller, everywhere in the app.", ["bigger", "smaller", "large", "zoom", "read"]),
  type("type-font", "Font", "The letters of the whole app.", ["font", "letters", "typeface"]),
  type("type-space", "Spacing", "Tight, normal or with more air.", ["density", "compact", "spacing", "tight", "dense"]),
];

/** Words people say for a setting that its own words do not have. The first ones are the plainest. */
export const EVERYDAY: Record<string, string[]> = {
  "reminders": ["annoying", "nagging", "nag", "keeps coming back", "stop reminders", "remind me", "reminder", "pop up every 15 minutes"],
  "accent": ["red", "blue", "green", "pink", "purple", "colour", "color", "colours"], "bg-colour": ["red background", "black background", "colour"], "look": ["light mode", "dark mode", "too bright", "white", "black", "hard to read", "old design"],
  "sleep-settings": ["bed", "bedtime", "night"], "sleep.alarms": ["alarm", "wake up", "bed", "alarm clock", "morning"], "sleep.wake-in": ["nap"],
  "client-emails": ["email", "mail", "inbox", "gmail", "e mail"], "background": ["picture", "photo", "image", "wallpaper", "video"], "layout-text": ["bigger text", "too small", "small text", "hard to read", "font", "glasses"], "task-size": ["too small", "too big", "bigger tasks"],
  "transparency": ["see through", "glass", "clear"], "rain": ["snow", "weather"], "mac-design": ["old design", "back to the old", "like before"], "mouse-trail": ["cursor", "pointer", "mouse"],
  "sounds": ["mute", "sound", "beep", "beeping", "volume", "noise", "too loud", "loud", "quiet", "silent", "turn off sound"], "sleep.loudness": ["too loud"], "mic": ["microphone"], "audio-priority": ["headphones", "speakers", "bluetooth speaker"], "airpods": ["headphones"],
  "tick-mode": ["done", "ticked tasks", "tasks disappear", "finished tasks", "gone after ticking"], "completed-show": ["done", "finished"], "due-nag": ["deadline", "due"], "gs-money": ["money"], "plan-today": ["plan my day", "plan"],
  "dnd": ["quiet", "silence", "focus", "do not disturb", "leave me alone", "disturb"], "popups": ["notifications", "stop popups", "popup", "pop ups", "alerts"], "meeting-reminders": ["meeting", "zoom", "call"], "meetings": ["meeting", "call"], "calendar": ["calendar"],
  "home-tz": ["time zone", "wrong time", "clock", "travelling", "city"], "auto-reset": ["reset", "new day", "midnight", "start over", "clear tasks"], "day-ends": ["night shift", "late night"], "cd-on": ["timer", "time left", "countdown", "clock"], "pomo-on": ["timer", "work timer", "25 minutes"], "afk": ["away", "timer"],
  "site-rules": ["youtube", "netflix", "websites", "website", "are you sure", "stop watching", "watch too much", "block a website"], "fitness": ["gym", "workout", "training", "exercise"], "posture-on": ["back pain", "back hurts", "sit up", "slouch"], "stand-on": ["back pain", "break", "stand up", "get up", "move"], "travel-status": ["travel", "plane"],
  "trigger-key": ["keyboard", "hotkey", "shortcut", "keys", "tab key", "open the list"], "phone-open": ["shortcut", "widget", "open the app"], "island": ["notch", "island", "black bar at the top"], "phone-inapp-island": ["island"], "lp-on": ["battery", "slow", "hot", "fan", "save power"],
  "screenrec": ["record screen", "screenshot", "record", "video of my screen"], "network": ["internet", "wifi", "vpn"], "invert-swipe": ["swipe", "trackpad", "wrong way"],
  "add-friend": ["friends", "friend", "invite"], "assist-ai": ["chatgpt", "ai", "claude", "codex"], "task-api": ["chatgpt", "ai", "claude"],
  "security": ["lock", "password", "touch id", "stolen", "steal", "thief", "privacy", "lock my computer"], "sign-out": ["log out", "logout", "sign out"], "local-backup": ["backup", "back up", "copy of my data", "download my data"], "travel-timer": ["stolen", "steal", "lost"], "sentry-restart": ["stolen", "steal"], "mail-human": ["spam", "newsletters"], "receipts": ["money", "dollars", "euros", "spending"], "repeat-p1": ["every monday", "every month"], "tick-sound": ["ding"], "sleep.hours": ["24 hour clock"],
  "link-iphone": ["my phone", "phone", "iphone", "connect phone"], "mac-phone-signin": ["my phone", "phone", "connect phone"], "updates": ["new version", "update"], "phone-updates": ["new version", "update"], "local-data": ["delete my data", "erase"], "rewind-delete": ["delete my data"],
  "gs-share": ["privacy", "who can see"], "tips": ["help", "how does it work"], "tour-again": ["help", "how does it work"], "setup": ["help"], "kept": ["undo", "lost my tasks", "tasks gone", "restore", "lost", "bring back", "went missing"],
  "phone-haptics": ["vibrate", "buzz"], "phone-signin": ["fingerprint", "face"], "phone-bg": ["wallpaper"], "phone-perms": ["permissions", "no notifications"], "phone-lock": ["lock"],
};

// ---------- the list, worked out once ----------
export interface Spot { place: PlaceId; section: string; rare: boolean; n: number }
const SPOTS = new Map<string, Spot>();
/** Ids that stand twice (always empty: the test reads it). */
export const TWICE: string[] = [];
{
  let n = 0;
  for (const p of PLACES) for (const s of p.sections) for (const raw of s.rows.split(" ")) {
    const rare = raw.startsWith("~"), id = rare ? raw.slice(1) : raw;
    if (SPOTS.has(id)) TWICE.push(id);
    SPOTS.set(id, { place: p.id, section: s.id, rare, n: n++ });
  }
}
/** Every setting of the new Settings: the index, then the pieces it does not know. */
export const ALL: SetEntry[] = [...SETTINGS, ...EXTRA];
const BY_ID = new Map(ALL.map((e) => [e.id, e]));
/** A setting as the new design says it (its shorter words, when it has some). */
export function entryOf(id: string): SetEntry | undefined {
  const e = BY_ID.get(id), s = SHORT[id];
  return e && s ? { ...e, ...(s.name ? { name: s.name } : {}), ...(s.line !== undefined ? { line: s.line } : {}) } : e;
}
/** The row that draws a setting: itself, or the one it is inside. */
export function rowOf(id: string): string {
  let cur = id;
  for (let i = 0; i < 4 && !SPOTS.has(cur); i++) { const p = BY_ID.get(cur)?.parent; if (!p) break; cur = p; }
  return cur;
}
export const spotOf = (id: string): Spot | undefined => SPOTS.get(rowOf(id));
export const placeById = (id: PlaceId): Place => PLACES.find((p) => p.id === id) ?? PLACES[0];
export const sectionOf = (s: Spot): Section => placeById(s.place).sections.find((x) => x.id === s.section)!;

const labelOf = (s: Section, ctx: Ctx) => (ctx.where === "phone" && s.phone ? s.phone[0] : s.label);
/** One page here, for this person: its sections with their rows, and the rare ones that wait under More. */
export function pageOf(place: PlaceId, ctx: Ctx): { sections: { id: string; label: string; rows: SetEntry[] }[]; rare: { id: string; label: string; rows: SetEntry[] }[] } {
  const p = placeById(place), take = (want: boolean) => p.sections.map((s) => ({ id: s.id, label: labelOf(s, ctx),
    rows: s.rows.split(" ").filter((x) => x.startsWith("~") === want).map((x) => entryOf(want ? x.slice(1) : x)).filter((e): e is SetEntry => !!e && visibleTo(e, ctx)) })).filter((s) => s.rows.length);
  return { sections: take(false), rare: take(true) };
}
/** The groups with something in them here, each with one short line: the names of its sections. */
export function placesFor(ctx: Ctx, room = 30): { place: Place; line: string; sections: { id: string; label: string }[] }[] {
  return PLACES.map((place) => {
    const pg = pageOf(place.id, ctx), ids = new Set([...pg.sections, ...pg.rare].map((s) => s.id)), sections = place.sections.filter((s) => ids.has(s.id)).map((s) => ({ id: s.id, label: labelOf(s, ctx) }));
    // As many of them as fit on one line, in order: never one that is not here, never cut off.
    let line = "";
    for (const x of place.sections.filter((s) => ids.has(s.id))) { const tag = ctx.where === "phone" && x.phone ? x.phone[1] : x.tag, next = line ? `${line}, ${tag}` : tag.charAt(0).toUpperCase() + tag.slice(1); if (next.length > room) break; line = next; }
    return { place, sections, line };
  }).filter((x) => x.sections.length);
}

/** Where the old groups went, so every old door (a card, a tip, the Mac app, a link in the app) still opens the right place. */
export const OLD_DOOR: Record<GroupId, { place: PlaceId; section?: string; /** The one setting that page was about: it opens. */ row?: string }> = {
  about: { place: "safe", section: "update" }, friend: { place: "people", section: "friends", row: "add-friend" }, list: { place: "tasks" }, productivity: { place: "tasks", section: "plan" }, controls: { place: "device", section: "keys" }, looks: { place: "looks" },
  notify: { place: "alerts" }, remind: { place: "alerts", section: "remind", row: "reminders" }, chkremind: { place: "alerts", section: "remind" }, telegram: { place: "people", section: "mail", row: "telegram-bot" }, api: { place: "people", section: "ai", row: "task-api" }, time: { place: "time" },
  countdown: { place: "time", section: "left" }, shortcuts: { place: "device", section: "keys", row: "trigger-key" }, keys: { place: "device", section: "keys" }, island: { place: "device", section: "island", row: "island" }, mac: { place: "device" }, screenrec: { place: "device", section: "tools", row: "screenrec" },
  power: { place: "device", section: "power" }, sync: { place: "safe", section: "devices" }, privacy: { place: "safe", section: "lock" }, fitness: { place: "health", section: "gym" }, pomodoro: { place: "time", section: "pomo" }, standup: { place: "health", section: "stand" },
  posture: { place: "health", section: "posture" }, sleep: { place: "health", section: "sleep" }, sentry: { place: "safe", section: "away" }, travel: { place: "safe", section: "away" }, gsquad: { place: "people", section: "friends" }, phone: { place: "device" },
};

/** Big controls that stay open on their page: they are what the page is for, or a small choice that belongs to the switch above it. The
 *  others wait folded, with what they are set to on the row. */
export const STAYS_OPEN = new Set(["mac-design", "look", "auto-reset", "cd-mode", "cd-remind", "receipts", "sleep.alarms", "sentry-battery", "updates", "phone-updates"]);
/** What a folded row says when its value is one of its pieces. */
export const VALUE_FROM: Record<string, string> = { "layout-text": "type-size", "island": "isl-shape", "sleep-settings": "sleep.font", "fitness": "fit-goal" };
/** Which old group a place belongs to when the old design comes back while Settings is open. */
export const OLD_OF: Record<PlaceId, GroupId> = { tasks: "list", looks: "looks", alerts: "notify", time: "time", health: "standup", device: "mac", people: "notify", safe: "about" };
/** Where in Fitness, Settings a gym setting stands (fitness/FitSettings.tsx: the id of its heading). */
export const GYM_AT: Record<string, string> = { "fit-look": "fs-look", "fit-rest": "fs-rest-between-sets", "fit-sets": "fs-sets", "fit-last": "fs-sets", "fit-goal": "fs-week-goal", "fit-day": "fs-which-day", "gym-reminder": "fs-gym-reminder", "fit-scan": "fs-gym-scan",
  "fit-island": "fs-island-in-workouts", "fit-sleep": "fs-sleep", "fit-sound": "fs-on-the-mac", "fit-share": "fs-g-squad-sharing", "fit-setup": "fs-set-up-your-training" };
