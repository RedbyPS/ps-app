// The four productivity features (Plan Today, Map time blocks, Resume with Context, Pinned smart views).
// Master 1.87 (the developer, 9 Dec 2026): out of sight by default. Each has its own On and Off in Settings with a few plain sentences
// (what it does, how to use it, one example). Nothing ever offers them by itself: no What's New preview, no timed
// rotation, no demo that opens on its own (Settings keeps a "Show me" demo that only opens on a click).
// Only an explicit On turns a feature on; untouched means Off. A choice made in 1.85 or 1.86 is kept as it is.
// Plan Today and Pinned smart views put buttons in the Tab list. From 1.87 those buttons are pieces added with Edit,
// then Add panel (core/tablayout.ts plantoday and smartviews). A feature switched On before 1.87 keeps its button where
// it was (legacyPlaced): its choice carries no productivitySet stamp, which every 1.87 choice writes.
export const PRODUCTIVITY = {
  "plan-today": {
    name: "Plan Today",
    search: ["capacity", "time budget", "overload", "what fits"],
    summary: "See what fits in the rest of your day.",
    what: "Plan Today compares the time estimates on your tasks with the work time you have left today.",
    how: "Turn it on, then add its button to your Tab list: Edit, then Add panel, then Plan Today. Open it to see what fits, start the next task, or move a task to tomorrow or another date.",
    example: "For example, with 3 hours left and 5 hours of tasks, it shows which tasks fit so you can move the rest to tomorrow.",
    off: "Closes the planner and removes its button. Your tasks and any scheduling decisions you already made stay in your list.",
  },
  "map-blocks": {
    name: "Map time blocks",
    search: ["conflict", "calendar event", "available slot", "block time"],
    summary: "Reserve time for a task or add an event in Map.",
    what: "Map time blocks lets you put task time and events on the calendar in Map.",
    how: "Turn it on, then open Map and choose Block task time or Add event. Master checks your schedule for overlaps and can suggest a free slot. For an event, Also add to Google Calendar opens a Google form with its title and time, and you finish saving it there.",
    example: "For example, block 10:00 to 11:30 tomorrow for writing a proposal, and Master tells you if it overlaps something already on your schedule.",
    off: "Hides task blocks and Master events and stops overlap suggestions and Google creation from Map. Your routines are still available. Previously saved blocks return if you turn this back on, and anything saved in Google stays there.",
  },
  "resume-context": {
    name: "Resume with Context",
    search: ["next action", "source link", "welcome back"],
    summary: "Pick up a task with the next step you wrote down.",
    what: "Resume with Context keeps a short next step on a task, with an optional link to where you left off.",
    how: "Turn it on, then open a task's editor and fill in Next action and, if you like, Source link. On a Mac, Welcome Back can show that context for the task you were working on. A link only opens when you click it.",
    example: "For example, before lunch write \"Answer the pricing question\" with a link to the email, and it is waiting for you when you come back.",
    off: "Removes the task editor fields and clears their context and links from Welcome Back. Your saved context stays in your vault.",
  },
  "smart-views": {
    name: "Pinned smart views",
    search: ["saved filters", "priority view", "task views"],
    summary: "Keep useful task filters within reach.",
    what: "Pinned smart views saves task filters, such as Priority 1, short tasks, due dates or a client, so you can apply them in one click.",
    how: "Turn it on, then add its button to your Tab list: Edit, then Add panel, then Smart views. Open it, pick the filters you want and pin the view. Each pinned view gets its own button.",
    example: "For example, pin a view of Priority 1 tasks due in the next 7 days to see only what is urgent this week.",
    off: "Removes the view controls and clears the active filter. Your tasks and saved views stay in your vault.",
  },
} as const;

export type ProductivityFeature = keyof typeof PRODUCTIVITY;
export type ProductivityChoices = Partial<Record<ProductivityFeature, boolean>>;
/** Master 1.87: the version that recorded each choice. Missing means the choice came from 1.85 or 1.86 (or none was made). */
export type ProductivityStamps = Partial<Record<ProductivityFeature, string>>;
export const PRODUCTIVITY_IDS = Object.keys(PRODUCTIVITY) as ProductivityFeature[];
/** The stamp every choice from this build writes beside it (settings.productivitySet). Master 1.88 (review finding 11): the stamp
 *  also says which value it was written with ("1.88:on", "1.88:off"), so a later change by a 1.86 device (which never writes
 *  a stamp) is seen as the older build's choice. A 1.87 stamp ("1.87") says no value and keeps its 1.87 meaning. */
export const PRODUCTIVITY_STAMP = "1.88";
export const stampFor = (on: boolean) => `${PRODUCTIVITY_STAMP}:${on ? "on" : "off"}`;
/** The value a stamp was written with, or null (a 1.87 stamp, or none). */
export function stampValue(stamp: unknown): boolean | null {
  const m = typeof stamp === "string" ? /^\d+\.\d+:(on|off)$/.exec(stamp) : null;
  return m ? m[1] === "on" : null;
}
/** The features whose buttons sit in the Tab list, and the Edit mode piece each one is added as (core/tablayout.ts). */
export const PRODUCTIVITY_PIECES = { "plan-today": "plantoday", "smart-views": "smartviews" } as const;
export type ProductivityPiece = (typeof PRODUCTIVITY_PIECES)[keyof typeof PRODUCTIVITY_PIECES];
export const pieceFeature = (kind: string): ProductivityFeature | null =>
  (Object.entries(PRODUCTIVITY_PIECES).find(([, k]) => k === kind)?.[0] as ProductivityFeature | undefined) ?? null;

type Prefs = { productivity?: ProductivityChoices; productivitySet?: ProductivityStamps } | null | undefined;

export function productivityOn(settings: Prefs, id: ProductivityFeature): boolean {
  return settings?.productivity?.[id] === true;
}

/** Switched On in 1.85 or 1.86 (no 1.87 stamp): its Tab list button stays where it was, with no Edit mode step. Master 1.88: also
 *  On by a 1.86 device after a 1.88 choice (the stamp says another value), as that device shows the button too. */
export function legacyPlaced(settings: Prefs, id: ProductivityFeature): boolean {
  if (!productivityOn(settings, id)) return false;
  const stamp = settings?.productivitySet?.[id];
  if (typeof stamp !== "string") return true;
  const was = stampValue(stamp);
  return was !== null && was !== true;
}

/** Is this feature's button drawn in the Tab list? On, and either kept from before 1.87 or added with Edit (a copy of
 *  its piece in the Tab layout, `copies`: the layout's extra ids). */
/** The Edit mode pieces (core/tablayout.ts) whose feature is On in these settings: what the Add panel gallery and the
 *  page cards may list (setPiecesOn). */
export function productivityPieces(settings: Prefs): string[] {
  return (Object.keys(PRODUCTIVITY_PIECES) as (keyof typeof PRODUCTIVITY_PIECES)[]).filter((id) => productivityOn(settings, id)).map((id) => PRODUCTIVITY_PIECES[id]);
}
export function pieceShown(settings: Prefs, id: keyof typeof PRODUCTIVITY_PIECES, copies: readonly string[] | undefined): boolean {
  if (!productivityOn(settings, id)) return false;
  const kind = PRODUCTIVITY_PIECES[id];
  return legacyPlaced(settings, id) || (copies ?? []).some((c) => c.split(".")[0] === kind);
}

/** The settings patch for one choice: the choice and this build's stamp, every other feature left as it was. */
export function choicePatch(current: Prefs, choice: { id: ProductivityFeature; on: boolean }) {
  return {
    productivity: { ...current?.productivity, [choice.id]: choice.on },
    productivitySet: { ...current?.productivitySet, [choice.id]: stampFor(choice.on) },
  };
}

/** Master 1.88 (review finding 5): where there is no Edit mode (the website), Settings offers to add the button itself: the
 *  feature is On, it has a Tab list button, and that button is not in the list yet (neither kept from before 1.87 nor added).
 *  Only a click adds it, as Edit, then Add panel does on a Mac (the same synced Tab layout copy). */
export function placeable(settings: Prefs, id: ProductivityFeature, copies: readonly string[] | undefined): id is keyof typeof PRODUCTIVITY_PIECES {
  return Object.hasOwn(PRODUCTIVITY_PIECES, id) && productivityOn(settings, id) && !pieceShown(settings, id as keyof typeof PRODUCTIVITY_PIECES, copies);
}
/** The words of that one button. */
export const PLACE_WORDS = { add: "Add its button" } as const;

export function productivityChoice(value: unknown): { id: ProductivityFeature; on: boolean } | null {
  if (!value || typeof value !== "object") return null;
  const { id, on } = value as Record<string, unknown>;
  if (typeof id !== "string" || !Object.hasOwn(PRODUCTIVITY, id) || typeof on !== "boolean") return null;
  return { id: id as ProductivityFeature, on };
}
