// Every visible word the Master Mac design adds or changes, in one place. The names are the
// phone design's (src/gos/master/words.ts, gos/menu.ts, gos/navitems.ts): the same thing has the same name on both.
export const MW = {
  app: "Master", rail: "Master",
  today: "Today", meetings: "Meetings", inbox: "Inbox", more: "More", settings: "Settings", add: "Add a task",
  gym: "Gym", clients: "Clients", dimx: "Dimension X", rules: "Rules",
  end: "End day", endLine: "End my day", newList: "New list",
  left: "left today", leftNext: "until tomorrow ends",
  done: (d: number, all: number) => `${d} of ${all} done`, allDone: "All done", nothing: "Nothing on the list",
  now: "Now", inMin: (m: number) => (m < 1 ? "Starting now" : m < 60 ? `In ${m} min` : `In ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`),
  join: "Join", after: (t: string, n: string) => `Then ${t}, ${n}`,
  sort: (n: number) => (n === 1 ? "1 new task to sort" : `${n} new tasks to sort`),
  late: (n: number) => (n === 1 ? "1 overdue task" : `${n} overdue tasks`),
  mail: (n: number) => (n === 1 ? "1 client email" : `${n} client emails`),
  dnd: "Do Not Disturb is on", asleep: "Sleep is on. Wake up",
  everything: "Everything", close: "Close", back: "Back to everything",
  day: "Your day", tools: "Tools", mac: "This Mac", clocks: "Time zones", wake: "Wake up",
  on: "On", off: "Off", keep: "Keep on screen", kept: "On your screen", putAway: "Put away",
  emptyInbox: "Nothing waiting.", design: "New design",
} as const;
