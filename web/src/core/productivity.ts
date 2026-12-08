export const PRODUCTIVITY = {
  "plan-today": {
    name: "Plan Today",
    search: ["capacity", "time budget", "overload"],
    summary: "See what fits before the end of your day.",
    how: "Open Plan Today from your list. It compares task estimates with the time you have available. You decide what to start or move to another day.",
    off: "Closes the planner and removes its button. Your tasks and any scheduling decisions you already made stay in your list.",
  },
  "map-blocks": {
    name: "Map time blocks",
    search: ["conflict", "calendar event", "available slot"],
    summary: "Reserve time for a task or add an event in Map.",
    how: "In Map, choose Block task time or Add event. PS checks your schedule for overlaps and can suggest a free slot. For an event, choose Also add to Google Calendar to open a form with its title and time. Finish saving in Google Calendar.",
    off: "Hides task blocks and PS events and stops overlap suggestions and Google creation from Map. Your routines are still available. Previously saved blocks return if you turn this back on, and anything saved in Google stays there.",
  },
  "resume-context": {
    name: "Resume with Context",
    search: ["next action", "source link", "welcome back"],
    summary: "Pick up a task with the next step you wrote down.",
    how: "In a task editor, save a short next step and an optional source link. On Mac, Welcome Back can show that context for a task you were working on. Open the link yourself when you need it.",
    off: "Removes the task editor fields and clears their context and links from Welcome Back. Your saved context stays in your vault.",
  },
  "smart-views": {
    name: "Pinned smart views",
    search: ["saved filters", "priority view", "task views"],
    summary: "Keep useful task filters within reach.",
    how: "Build a view from existing task details, such as priority, deadline or estimate. Pin it to your list to apply those filters with one tap.",
    off: "Removes the view controls and clears the active filter. Your tasks and saved views stay in your vault.",
  },
} as const;

export type ProductivityFeature = keyof typeof PRODUCTIVITY;
export type ProductivityChoices = Partial<Record<ProductivityFeature, boolean>>;
export const PRODUCTIVITY_IDS = Object.keys(PRODUCTIVITY) as ProductivityFeature[];
export const PRODUCTIVITY_TOUR_GAP_MS = 10 * 60_000;

export function pendingProductivity(settings: { productivity?: ProductivityChoices } | undefined): ProductivityFeature[] {
  return PRODUCTIVITY_IDS.filter((id) => typeof settings?.productivity?.[id] !== "boolean");
}

export function nextProductivity(pending: readonly ProductivityFeature[], previous: ProductivityFeature | null) {
  const last = previous ? PRODUCTIVITY_IDS.indexOf(previous) : -1;
  const ring = [...PRODUCTIVITY_IDS.slice(last + 1), ...PRODUCTIVITY_IDS.slice(0, last + 1)];
  return ring.find((id) => pending.includes(id)) ?? null;
}

export function productivityOn(settings: { productivity?: ProductivityChoices } | null | undefined, id: ProductivityFeature): boolean {
  return settings?.productivity?.[id] === true;
}

export function productivityChoice(value: unknown): { id: ProductivityFeature; on: boolean } | null {
  if (!value || typeof value !== "object") return null;
  const { id, on } = value as Record<string, unknown>;
  if (typeof id !== "string" || !Object.hasOwn(PRODUCTIVITY, id) || typeof on !== "boolean") return null;
  return { id: id as ProductivityFeature, on };
}
