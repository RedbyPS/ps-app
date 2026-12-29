// Every visible word the Master Gym adds or changes, in one place.
export const GX = {
  gym: "Gym", close: "Close the Gym", min: "Minimise", more: "More", finish: "Finish", back: "Back",
  about: (m: number) => `about ${m} min`,
  repeating: (d: string) => `Repeating ${d}`,
  noPlan: "No program yet", noDays: "This program has no days yet",
  noPlanLine: "Answer a few questions for a plan made for you, or just train and add exercises as you go.",
  noEx: "No exercises yet. Add them as you go.",
  start: "Start", cont: "Continue", other: "Another day", free: "Free workout", resume: "Continue last workout",
  resumeFail: "Could not continue this workout. Open History to edit it.",
  setup: "Set up my training", build: "Build my program",
  week: "This week", weekOf: (n: number, g: number) => `${n} of ${g} days`, inRow: (n: number) => `${n} weeks in a row`,
  last: "Last workout", nextGym: "Next gym time", after: "After this", everything: "Everything else",
  light: "Light look", lightLine: "For a bright gym, on this phone",
  sync: "Sync now",
  // Another day
  otherLine: "Tap a day to start it. Your usual order carries on after it.",
  nextInOrder: "Next in order", freeLine: "Add exercises as you go. Your program stays where it is.", nothing: "No exercises yet",
  repeat: (d: string) => `Repeat ${d}`, repeatLine: "Opens on this day every time, until you switch it off.",
  // A workout
  exOf: (i: number, n: number) => `Exercise ${i} of ${n}`, setsOf: (d: number, n: number) => `${d} of ${n} sets`,
  exList: "Today's exercises", addEx: "Add an exercise", scan: "Scan a machine",
  each: "kg each", kg: "kg", reps: "reps",
  set: (n: number, all: number) => `Set ${n} of ${all}`, setDone: (n: number) => `Set ${n}, done`,
  sets3: (n: number) => (n === 1 ? "1 set" : `${n} sets`), lastTime: (t: string) => `Last time ${t}`,
  log: (n: number) => `Log set ${n}`, toSet: (n: number) => `Back to set ${n}`, ok: "OK",
  undoSet: "Not done", note: "Add a note", noteEdit: "Change the note", take: "Remove set",
  use: (kg: string) => `Use ${kg} kg`, hideTip: "Hide this tip",
  rest: (n: number) => `Rest after set ${n}`, restOver: "Rest over", skip: "Skip", bigger: "Bigger timer",
  how: "How many more could you do?", howShort: "How hard?", goal: "Goal", rir: (n: string) => `RIR ${n}`, later: "Not now",
  allSets: (n: number) => (n === 1 ? "The set is done" : `All ${n} sets done`), addSet: "Add a set", drop: "Drop set", noRest: "no rest",
  options: "Options", next: "Next", nextIs: (n: string) => `Next: ${n}`, finishAll: "Finish workout",
  emptyTitle: "No exercises yet", emptyLine: "Add the first one by name or by muscle.", emptyLineScan: "Add the first one by name, by muscle, or by scanning a machine.",
  offline: "No signal. Saved on the phone, syncs later.",
  tip: "How to do it",
  // Options of one exercise
  restFor: "Rest", swap: "Swap for another exercise", earlier: "Do it earlier", later2: "Do it later",
  endEx: "Finish this exercise", endExLine: (d: number, n: number) => `Done with ${d} of ${n} sets. The rest are left out.`,
  remove: "Remove from today", removeLine: "Your program keeps it.",
  // Finish
  finishAsk: "Finish workout?", nothingYet: "Nothing logged yet", throwAway: "Throw this workout away?", discard: "Discard", keepGoing: "Keep going",
  finishLine: (d: number, left: number) => `${d} ${d === 1 ? "set" : "sets"} done.${left > 0 ? ` ${left} not done, they stay out of your log.` : ""}`,
  savePlan: "Finish and save as a plan", planName: "Plan name", undo: "Undo", dropTag: "Drop", extraTag: "Extra", plan: "Plan",
  closeLine: "Your workout stays open and saved.",
  // The number pad
  type: "Tap to type",
  setKg: (t: string) => `Set ${t} kg`, setReps: (t: string) => `Set ${t} reps`, del: "Delete", cancel: "Cancel",
} as const;
/** The Gym's other screens, as they are called on its shortcuts. */
export const GX_SECTIONS = [
  { k: "plan", t: "Programs" }, { k: "history", t: "History" }, { k: "bests", t: "Bests" }, { k: "exercises", t: "Exercises" },
  { k: "sleep", t: "Sleep" }, { k: "squad", t: "Squad" }, { k: "setup", t: "Set up" }, { k: "settings", t: "Settings" },
] as const;
