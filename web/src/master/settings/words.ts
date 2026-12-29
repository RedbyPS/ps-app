// Every visible word the new Settings add, in one place. The names of the groups, their sections and the
// shorter rows are in core/settingsplaces.ts.
export const SW = {
  title: "Settings", search: "Search settings", close: "Close Settings", back: "Back to all settings", clear: "Clear the search",
  more: (n: number) => `More (${n})`, less: "Less",
  changed: "Changed by you", changedNone: "Everything is as it came.", changedLine: (n: number) => (n === 1 ? "1 setting is not as it came." : `${n} settings are not as they came.`),
  now: (v: string) => `Now: ${v}.`, came: (v: string) => `It came as: ${v}.`, putBack: "Put back", undo: "Undo", isBack: (v: string) => `Back to: ${v}.`,
  noWay: "No way back from here", noWayOwn: "Your accounts, alarms, reminders and lists are your own. Nothing came with them.", noWayKept: (list: string) => `This device keeps these itself and does not say how they came: ${list}.`,
  notSaved: "Not saved.", again: "Try again", near: "Nothing says exactly that. These come closest.", none: (q: string) => `Nothing found for "${q}"`, tryThese: "Try an everyday word:", orLook: "Or look here:",
  rest: (n: number) => `${n} more`, there: "Show on its page", modes: "Modes", updates: "Updates", waits: "A new version is here", on: "On", off: "Off", mark: "Changed by you",
} as const;
/** What an empty search offers to try. */
export const TRY: string[] = ["sound", "colour", "alarm", "time zone", "backup", "shortcut"];
