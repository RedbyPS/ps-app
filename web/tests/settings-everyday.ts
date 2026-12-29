// What people type to find a setting. Written down on 24 Dec 2026 BEFORE the new search was made or tuned (the commit shows it),
// from everyday words, not from our names. `want`: any of these is a right answer. `typo`: a slip of the finger.
// The two lists are never changed to make a test pass; a word that fails stays here and in the report.
export interface Word { q: string; want: string[]; typo?: true; on?: "phone" }

/** Things people really look for in Settings: the way to each is counted before and after (settings-report.md). */
export const FIFTEEN: { say: string; id: string; phone?: string; q: string }[] = [
  { say: "Make the app light", id: "look", q: "light" },
  { say: "Change the picture behind the list", id: "background", q: "wallpaper" },
  { say: "Turn the sounds off", id: "sounds", q: "sound" },
  { say: "Stop the reminders that keep coming back", id: "reminders", q: "annoying" },
  { say: "Do Not Disturb", id: "dnd", q: "quiet" },
  { say: "Set an alarm for the morning", id: "sleep.alarms", q: "alarm" },
  { say: "Make the text bigger", id: "layout-text", q: "bigger text" },
  { say: "Change my time zone", id: "home-tz", q: "time zone" },
  { say: "When the day starts again", id: "auto-reset", q: "reset" },
  { say: "Change the key that opens the list", id: "trigger-key", phone: "phone-open", q: "shortcut" },
  { say: "Move or hide the island", id: "island", phone: "phone-inapp-island", q: "island" },
  { say: "Get my client emails", id: "client-emails", q: "email" },
  { say: "Look for a new version", id: "updates", phone: "phone-updates", q: "update" },
  { say: "Save a copy of my data", id: "local-backup", q: "backup" },
  { say: "Keep ticked tasks on the list", id: "tick-mode", q: "ticked tasks" },
];

export const WORDS: Word[] = [
  // The developer's own four, from the brief
  { q: "annoying", want: ["reminders"] },
  { q: "red", want: ["accent", "prio-groups", "bg-colour", "own-colour"] },
  { q: "bed", want: ["sleep-settings", "sleep.alarms"] },
  { q: "email", want: ["client-emails", "reply-in-panel", "proton-bridge", "mail-human", "gmail-replies"] },
  // looks
  { q: "dark", want: ["look"] }, { q: "light mode", want: ["look"] }, { q: "theme", want: ["look"] }, { q: "colour", want: ["accent", "bg-colour", "own-colour"] },
  { q: "wallpaper", want: ["background"] }, { q: "picture", want: ["background"] }, { q: "bigger text", want: ["layout-text"] }, { q: "font", want: ["layout-text"] },
  { q: "see through", want: ["transparency"] }, { q: "snow", want: ["rain"] }, { q: "old design", want: ["mac-design", "look"] }, { q: "too small", want: ["layout-text", "task-size"] },
  { q: "cursor", want: ["mouse-trail", "sleep.pointer"] }, { q: "hard to read", want: ["layout-text", "look", "transparency"] },
  // sound
  { q: "mute", want: ["sounds"] }, { q: "volume", want: ["sounds", "audio-priority"] }, { q: "noise", want: ["sounds", "tick-sound"] }, { q: "too loud", want: ["sounds", "sleep.loudness"] },
  { q: "microphone", want: ["mic", "voice-capture"] }, { q: "headphones", want: ["audio-priority", "airpods"] }, { q: "speakers", want: ["audio-priority"] },
  // tasks
  { q: "done", want: ["tick-mode", "completed-show", "completed-keep"] }, { q: "tasks disappear", want: ["tick-mode", "completed-show", "scheduled-tasks"] }, { q: "repeat", want: ["repeat-p1", "task-streaks", "nl-dates"] },
  { q: "talk", want: ["voice-capture"] }, { q: "habit", want: ["task-streaks"] }, { q: "deadline", want: ["due-nag", "nl-dates", "scheduled-tasks", "due-p1"] }, { q: "money", want: ["gs-money", "receipts"] },
  { q: "priority", want: ["typed-prio", "prio-groups", "repeat-p1"] }, { q: "plan my day", want: ["plan-today"] },
  // alerts
  { q: "do not disturb", want: ["dnd"] }, { q: "quiet", want: ["dnd", "sounds"] }, { q: "stop popups", want: ["popups"] }, { q: "notifications", want: ["popups"] }, { q: "nagging", want: ["reminders", "due-nag"] },
  { q: "meeting", want: ["meetings", "meeting-reminders", "meet-bubble"] }, { q: "zoom", want: ["meetings", "meeting-reminders"] }, { q: "calendar", want: ["calendar", "calendars"] }, { q: "focus", want: ["dnd"] },
  // time
  { q: "time zone", want: ["home-tz"] }, { q: "clock", want: ["home-tz", "tz-names", "sleep.face", "sleep.size"] }, { q: "midnight", want: ["auto-reset"] }, { q: "new day", want: ["auto-reset"] }, { q: "night shift", want: ["day-ends"] },
  { q: "timer", want: ["cd-on", "pomo-on", "pomo-work", "afk"] }, { q: "time left", want: ["cd-on", "pomo-clock"] }, { q: "screen time", want: ["screen-time"] }, { q: "away", want: ["afk", "welcome-back"] }, { q: "travel", want: ["travel-status"] },
  // health
  { q: "alarm", want: ["sleep.alarms"] }, { q: "wake up", want: ["sleep.alarms", "sleep.wake-in"] }, { q: "gym", want: ["fitness", "gym-reminder"] }, { q: "workout", want: ["fitness", "workout-mac"] },
  { q: "back pain", want: ["posture-on", "stand-on"] }, { q: "sit up", want: ["posture-on"] }, { q: "break", want: ["stand-on", "pomo-short", "pomo-on"] }, { q: "nap", want: ["sleep.wake-in"] },
  // the machine
  { q: "keyboard", want: ["trigger-key", "tab-stays"] }, { q: "hotkey", want: ["trigger-key"] }, { q: "notch", want: ["island"] }, { q: "battery", want: ["lp-on", "sentry-battery"] }, { q: "slow", want: ["lp-on"] },
  { q: "record screen", want: ["screenrec"] }, { q: "internet", want: ["network"] }, { q: "swipe", want: ["invert-swipe"] }, { q: "trackpad", want: ["middle-click", "invert-swipe"] },
  // people and AI
  { q: "friends", want: ["add-friend", "gs-share", "gs-open"] }, { q: "chatgpt", want: ["task-api", "assist-ai"] }, { q: "claude", want: ["task-api", "claude-widget", "assist-ai"] }, { q: "whatsapp", want: ["whatsapp"] }, { q: "telegram", want: ["telegram-bot"] },
  // account and safety
  { q: "password", want: ["security", "passphrase", "sign-out"] }, { q: "log out", want: ["sign-out"] }, { q: "backup", want: ["local-backup"] }, { q: "stolen", want: ["travel-timer", "sentry-restart", "auto-reboot", "travel-status"] },
  { q: "my phone", want: ["link-iphone", "mac-phone-signin"] }, { q: "new version", want: ["updates", "update-every"] }, { q: "privacy", want: ["gs-share", "security", "ps-presence"] }, { q: "delete my data", want: ["rewind-delete", "local-data", "local-backup"] },
  { q: "help", want: ["tips", "tour-again", "tips-show", "setup"] }, { q: "undo", want: ["kept", "local-backup"] },
  // slips of the finger
  { q: "notifcations", want: ["popups"], typo: true }, { q: "remidner", want: ["reminders", "daily-reminder"], typo: true }, { q: "backgroud", want: ["background"], typo: true }, { q: "tranparency", want: ["transparency"], typo: true },
  { q: "alram", want: ["sleep.alarms"], typo: true }, { q: "shorcut", want: ["trigger-key"], typo: true }, { q: "pomodro", want: ["pomo-on"], typo: true }, { q: "calender", want: ["calendar", "calendars"], typo: true },
  { q: "teh time zone", want: ["home-tz"], typo: true }, { q: "disturbe", want: ["dnd"], typo: true },
  // on the phone
  { q: "vibrate", want: ["phone-haptics"], on: "phone" }, { q: "widget", want: ["phone-open"], on: "phone" }, { q: "fingerprint", want: ["phone-signin"], on: "phone" }, { q: "wallpaper", want: ["phone-bg", "background"], on: "phone" },
  { q: "permissions", want: ["phone-perms"], on: "phone" }, { q: "update", want: ["phone-updates"], on: "phone" }, { q: "lock", want: ["phone-lock"], on: "phone" }, { q: "buzz", want: ["phone-haptics"], on: "phone" },
];
