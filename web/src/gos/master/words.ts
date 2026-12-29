// Every visible word the Master phone design adds or changes, in one place.
export const MX = {
  today: "Today", meetings: "Meetings", add: "Add", inbox: "Inbox", more: "More",
  addLabel: "Add a task", moreLabel: "More: everything else in Master",
  end: "End day", endLine: "End my day", newList: "New list",
  left: "left today", leftNext: "until tomorrow ends",
  done: (d: number, all: number) => `${d} of ${all} done`,
  allDone: "All done", nothing: "Nothing on the list",
  now: "Now", inMin: (m: number) => (m < 1 ? "Starting now" : m < 60 ? `In ${m} min` : `In ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`),
  join: "Join",
  sort: (n: number) => (n === 1 ? "1 new task to sort" : `${n} new tasks to sort`),
  late: (n: number) => (n === 1 ? "1 overdue task" : `${n} overdue tasks`),
  dnd: "Do Not Disturb is on", asleep: "Sleep is on. Wake up",
  sheet: "Everything", close: "Close", settings: "Settings",
  shortcuts: "Shortcuts", day: "Your day", tools: "Tools",
  on: "On", off: "Off",
  designLater: "It changes the next time you open Master.", designLost: "Not saved.",   // under "New design" in Settings
} as const;
/** A few of the menu's own names and lines, said for Master (the menu's words themselves are gos/menu.ts and navitems.ts). */
export const RELABEL: Partial<Record<string, { label?: string; line?: string }>> = {
  rules: { label: "Rules", line: "Your rule book: read and edit your rules." },
  whatsnew: { line: "What changed in this version." },
  endday: { label: "End day", line: "Checks your rules, then clears what you ticked." },
  edit: { label: "Edit pages", line: "Your own pages of panels, and which shortcuts sit here." },
};
