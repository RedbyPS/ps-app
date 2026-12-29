// Everything the Mac's Tab list can open, for the rail and Everything (the More pane): its plain name, one line, and the real
// button it presses. Those buttons still render where they always did, hidden (mac.css), so every screen opens exactly as before
// (the idea of the phone's menu, gos/menu.ts, and of the top right menu, views/TopMenu.tsx). A row whose button is not there (a
// feature switched off, the developer's own on someone else's account) is left out. Pure: no React, no DOM.
export type ItemId = "sleep" | "gym" | "clients" | "dimx" | "rules" | "endday" | "brief" | "timelines" | "goals" | "clocks" | "screentime" | "series" | "numerology"
  | "campaigns" | "gsquad" | "receipts" | "record" | "travel" | "sentry" | "sounds" | "edit" | "whatsnew" | "clipboard"
  | "mixer" | "net" | "activity" | "second" | "screen" | "security" | "lock" | "afk";
export type SwitchId = "dnd" | "lowpower" | "tab";
export interface Item { id: ItemId; label: string; line: string; sec: "rail" | "now" | "day" | "tools" | "mac"; icon: string; sel?: string; pane?: "clocks" | "screentime" }
export const ITEMS: readonly Item[] = [
  { id: "gym", sec: "rail", label: "Gym", line: "Your workout, sets and the rest timer.", sel: ".fit-tab-btn", icon: "M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11" },
  { id: "clients", sec: "rail", label: "Clients", line: "Your clients, their projects and tasks.", sel: ".clw-tab-btn", icon: "M6 7h12a2.5 2.5 0 0 1 2.5 2.5V17a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17V9.5A2.5 2.5 0 0 1 6 7zM9 7V5.6A1.6 1.6 0 0 1 10.6 4h2.8A1.6 1.6 0 0 1 15 5.6V7M3.5 12.5h17M10.5 12.5v1.6h3v-1.6" },
  { id: "dimx", sec: "rail", label: "Dimension X", line: "What you are aware of, outside the list.", sel: ".dx-dock .dx-x", icon: "M6 6l12 12M18 6L6 18" },
  { id: "rules", sec: "rail", label: "Rules", line: "Your rule book: read and edit your rules.", sel: ".rb-btn", icon: "M5 4.5h11.5A2.5 2.5 0 0 1 19 7v12.5H7.5A2.5 2.5 0 0 1 5 17zM5 17a2.5 2.5 0 0 1 2.5-2.5H19M9 8.5h6" },
  // One click from the list, always (the developer uses them every day): Sleep and Sentry mode. The world clocks, Keep overlay, Hover mode and
  // the see through slider are at the foot of the rail (MacShell.tsx, mac.css).
  { id: "sleep", sec: "now", label: "Sleep", line: "Quiet sleep, or sleep with Night light.", sel: ".tm-menu-dock .lull-menu-btn", icon: "M3 18v-6.5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2V18M3 15h18M3 18v2M21 18v2M6.5 9.5V8a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 12.5 8v1.5" },
  { id: "endday", sec: "day", label: "End day", line: "Checks your rules, then clears what you ticked.", sel: ".tm-menu-dock [aria-label^='End your day']", icon: "M2.5 18h19M6.5 18a5.5 5.5 0 0 1 11 0M12 3v5.5M9.4 6.3L12 8.9l2.6-2.6" },
  { id: "brief", sec: "day", label: "Morning brief", line: "Your day in one page: calls, emails and what is due.", sel: ".tm-menu-dock .bf-sun", icon: "M5 4h11a2 2 0 0 1 2 2v13a1.5 1.5 0 0 0 3 0V9h-3M5 4a2 2 0 0 0-2 2v12a2.5 2.5 0 0 0 2.5 2.5H19.5M7 8.5h7M7 12h7M7 15.5h4" },
  { id: "timelines", sec: "day", label: "Timelines", line: "Countdowns to birthdays, trips and deadlines.", sel: ".tm-tl-pill", icon: "M7 3h10M7 21h10M8 3c0 5 8 4 8 9s-8 4-8 9M16 3c0 5-8 4-8 9" },
  { id: "goals", sec: "day", label: "Goals", line: "Your macro, meso and micro goals on one timeline.", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 12.5a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1z" },
  { id: "clocks", sec: "day", label: "Time zones", line: "Your clocks, people and the time converter.", pane: "clocks", sel: ".tm-ckpill", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 12h17M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" },
  { id: "screentime", sec: "day", label: "Screen time", line: "Today on this Mac and your phone, by app.", pane: "screentime", sel: ".tm-st-btn", icon: "M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 20h8M12 16v4" },
  { id: "series", sec: "day", label: "Series map", line: "Your series calendar: streaks, journal and goals.", sel: "[aria-label^='Map:']", icon: "M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6zM9 4v14M15 6v14" },
  { id: "numerology", sec: "day", label: "Numerology", line: "Today's number and your people's numbers.", sel: ".nu-pill", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5h.01" },
  { id: "campaigns", sec: "tools", label: "Campaigns", line: "Cold email stats from Instantly.", sel: ".cs-btn", icon: "M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM4 7.5l8 5.5 8-5.5" },
  { id: "gsquad", sec: "tools", label: "G Squad", line: "Your squad, the board and the chat.", sel: ".gs-btn", icon: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4.5-6.5" },
  { id: "receipts", sec: "tools", label: "Purchases", line: "Add a receipt and see what you spend.", sel: ".rc-btn", icon: "M6 3h12v18l-2.5-1.6L13 21l-2-1.6L9 21l-2.5-1.6L6 21zM9 8h6M9 12h6M9 16h3" },
  { id: "record", sec: "tools", label: "Record screen", line: "Record this screen, with or without your voice.", sel: ".sr-btn", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z" },
  { id: "travel", sec: "tools", label: "Travel mode", line: "Quiet and ready to go, with one click.", sel: ".tv-btn", icon: "M21.5 2.5L10.8 13.2M21.5 2.5l-6.8 19-3.9-8.3-8.3-3.9z" },
  { id: "sentry", sec: "now", label: "Sentry mode", line: "Keeps your AI working while you are away.", sel: ".sn-btn", icon: "M12 3l7.5 3v5.5c0 4.6-3.2 8-7.5 9.5-4.3-1.5-7.5-4.9-7.5-9.5V6zM9 12l2.2 2.2L15.2 10" },
  { id: "sounds", sec: "tools", label: "Sounds", line: "Your soundboard, the player and the queue.", sel: "[data-slot^='soundboard'] button", icon: "M9 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM20 16.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM9 18.5V6l11-2.5v13" },
  { id: "edit", sec: "tools", label: "Edit pages", line: "Your own pages, and panels where you like them.", sel: ".ed-btn", icon: "M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" },
  { id: "whatsnew", sec: "tools", label: "What's new", line: "What changed in this version.", icon: "M12 3l1.8 4.6L18.5 9.5l-4.7 1.9L12 16l-1.8-4.6L5.5 9.5l4.7-1.9zM18.5 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" },
  { id: "clipboard", sec: "tools", label: "Clear clipboard", line: "Empties what you last copied.", sel: ".tm-menu-dock [aria-label='Clear the clipboard']", icon: "M9 4h6v3H9zM9 5.5H6.5A1.5 1.5 0 0 0 5 7v12.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V7a1.5 1.5 0 0 0-1.5-1.5H15M9.5 11.5l5 5M14.5 11.5l-5 5" },
  { id: "afk", sec: "mac", label: "AFK timer", line: "How long you have been away.", sel: ".tm-menu-dock .afk-badge", icon: "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2.5 2M9.5 2.5h5" },
  { id: "mixer", sec: "mac", label: "Volume mixer", line: "Each app's volume, and which speakers come first.", sel: ".tm-menu-dock .mix-btn", icon: "M6 4v7M6 15v5M12 4v3M12 11v9M18 4v9M18 17v3M3.5 13h5M9.5 9h5M15.5 15h5" },
  { id: "net", sec: "mac", label: "Network", line: "Speed, what is using it, and the speed test.", sel: ".tm-menu-dock .nm-btn", icon: "M2.5 9a14 14 0 0 1 19 0M5.8 12.6a9 9 0 0 1 12.4 0M9 16.2a4.4 4.4 0 0 1 6 0M12 19.8h.01" },
  { id: "activity", sec: "mac", label: "Activity monitor", line: "What is using the processor and memory.", sel: ".tm-menu-dock .am-btn", icon: "M3 12h4l2.5-7 5 14L17 12h4" },
  { id: "second", sec: "mac", label: "Second Computer", line: "Messages, files and jobs on your other Mac.", sel: ".tm-menu-dock .sc-btn[aria-haspopup]", icon: "M4 5h10a1 1 0 0 1 1 1v7H3V6a1 1 0 0 1 1-1zM2 16.5h13M17 9h3.5A1.5 1.5 0 0 1 22 10.5v7a1.5 1.5 0 0 1-1.5 1.5H17z" },
  { id: "screen", sec: "mac", label: "Remote screen", line: "See and use your other Mac's screen.", sel: ".tm-menu-dock .sc-btn[aria-pressed]", icon: "M3 5h18v11H3zM8 20h8M9.5 8.5l5.5 2-2.4 1-.9 2.5z" },
  { id: "security", sec: "mac", label: "Security", line: "Auto reboot, Are you sure, and the locks.", sel: ".tm-menu-dock .sec-btn", icon: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" },
  { id: "lock", sec: "mac", label: "Lock", line: "Touch ID or your Mac password opens it again.", sel: ".tm-menu-dock .master-ovl-btn:not(.ps-tab)", icon: "M7 11h10v8H7zM9.5 11V8.5a2.5 2.5 0 0 1 5 0V11M12 14.5v1.5" },
];
export const SWITCHES: readonly { id: SwitchId; label: string; sel: string; more?: string; icon: string }[] = [
  { id: "dnd", label: "Do Not Disturb", sel: ".tm-menu-dock .dnd-btn", more: ".tm-menu-dock .dnd-cog", icon: "M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" },
  { id: "lowpower", label: "Low power", sel: ".tm-menu-dock .lp-btn", icon: "M5 19c0-8 5-13 14-14 0 9-5 14-12 13M5 19c2-4 5-7 9-9" },
  { id: "tab", label: "Tab opens it", sel: ".tm-menu-dock .ps-tab", icon: "M3.5 6.5h17v11h-17zM8 12h7M12.5 9.5L15 12l-2.5 2.5" },
];
