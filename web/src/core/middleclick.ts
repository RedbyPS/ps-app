// Master 1.90: Force Touch middle click runs inside Master itself, under Master's own Accessibility permission
// (ps-mac MiddleClick*.swift; bridge contract ~/Projects/ps-handover-notes/v190/middle-click-inproc/interface.md).
// What Master Settings shows for psSettings.middleClick, pure (tests/middleclick.test.ts):
//  - engine "inProcess" (1.90 and later): the new card, Master's own permission, the existing tab:permission shortcut;
//  - no engine (a helper based Master, 1.89 and older, seen when the website or a web only update talks to it): the
//    helper card as before, which only there is true (its own "PS Middle Click" entry and login item);
//  - no state, or a helper based Master with no helper inside (present false): no card.

export type McStatus = "on" | "off" | "needsPermission" | "conflict" | "starting" | "error";
export type McConflict = "standalone" | "middleApp" | "oldHelper";
export type McLegacyStatus = "off" | "starting" | "needsAccess" | "standalone" | "on";

/** The 1.90 in process state. */
export type MiddleClickV2 = {
  engine: "inProcess";
  v?: number;
  on: boolean;
  status: McStatus;
  conflict?: McConflict | null;
  trusted?: boolean;
  pane?: string;
  present?: boolean;
};
/** A helper based Master (1.89 and older). */
export type MiddleClickLegacy = {
  engine?: undefined;
  on: boolean;
  status: McLegacyStatus;
  present?: boolean;
  approval?: boolean;
  trusted?: boolean;
};
export type MiddleClickState = MiddleClickV2 | MiddleClickLegacy;

export type Tone = "good" | "ink" | "warn";
export type McView =
  | { kind: "hidden" }
  | { kind: "inProcess"; on: boolean; status: McStatus; conflict: McConflict | null; pill: string; tone: Tone; pane: string }
  | { kind: "legacy"; on: boolean; status: McLegacyStatus; pill: string; tone: Tone; approval: boolean };

export const MC_PILL: Record<McStatus, [string, Tone]> = {
  on: ["On", "good"],
  off: ["Off", "ink"],
  needsPermission: ["Needs permission", "warn"],
  conflict: ["Another middle click is running", "ink"],
  starting: ["Starting", "ink"],
  // error: the native retries for a while, then waits for a switch, a permission change, wake or unlock. interface.md
  // sends no retry state, so these words are true in both phases and never claim it is retrying now.
  error: ["Not working", "warn"],
};
export const MC_CONFLICT_PILL: Record<McConflict, [string, Tone]> = {
  standalone: ["PSMiddleClicker app in use", "ink"],
  middleApp: ["Middle app in use", "ink"],
  oldHelper: ["Old helper still running", "warn"],
};
/** The helper card's pills, as they were (6925365c). */
export const MC_LEGACY_PILL: Record<McLegacyStatus, [string, Tone]> = {
  off: ["Off", "ink"],
  starting: ["Starting", "ink"],
  needsAccess: ["Needs permission", "warn"],
  standalone: ["PSMiddleClicker app in use", "ink"],
  on: ["On", "good"],
};

const STATUSES = new Set<string>(Object.keys(MC_PILL));
const CONFLICTS = new Set<string>(Object.keys(MC_CONFLICT_PILL));

/** The Privacy & Security names a Master Mac may send (TabBlockedCore.paneName): macOS 13 to 26, 27.0 to 27.2, and from
 *  27.3 the system's own name for that pane (draft words, pending the developer). The 27.3 two-name draft stays accepted for a
 *  Mac built from the 1.90 follow-up branch. */
export const MAC_PANES = ["Accessibility", "Device Control and Data Access", "System & App Protection Override", "System & App Protection Override or Accessibility"] as const;
/** What macOS calls the Privacy & Security row: the native's word when it is a known one, else the macOS 27 one. */
export function mcPane(pane: unknown): string {
  return typeof pane === "string" && (MAC_PANES as readonly string[]).includes(pane) ? pane : "Device Control and Data Access";
}

/**
 * What the card shows. `loaded`: Master's settings have arrived (before that the card shows, waiting, as before).
 * The engine flag decides first; present is read only for a helper based Master.
 */
export function middleClickView(m: unknown, loaded = true): McView | null {
  if (!m || typeof m !== "object") return loaded ? { kind: "hidden" } : null;
  const s = m as Record<string, unknown>;
  const on = s.on === true;
  if (s.engine === "inProcess") {
    const status = (typeof s.status === "string" && STATUSES.has(s.status) ? s.status : on ? "starting" : "off") as McStatus;
    const conflict = status === "conflict" && typeof s.conflict === "string" && CONFLICTS.has(s.conflict) ? (s.conflict as McConflict) : null;
    const [pill, tone] = conflict ? MC_CONFLICT_PILL[conflict] : MC_PILL[status];
    return { kind: "inProcess", on, status, conflict, pill, tone, pane: mcPane(s.pane) };
  }
  if (s.engine !== undefined) return { kind: "hidden" };   // a newer engine this web does not know: no stale words
  if (s.present === false) return { kind: "hidden" };     // a helper based Master without the helper inside
  const status = (typeof s.status === "string" && s.status in MC_LEGACY_PILL ? s.status : "off") as McLegacyStatus;
  const [pill, tone] = MC_LEGACY_PILL[status];
  return { kind: "legacy", on, status, pill, tone, approval: s.approval === true };
}
