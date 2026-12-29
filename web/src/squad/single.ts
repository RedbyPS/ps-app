// The single G Squad and the view rules before someone joins.
import type { SquadView } from "./view.ts";
import { THE_SQUAD as NAME, type AutoStage } from "../core/squadauto.ts";

/** The one squad's name everywhere in Master. */
export const THE_SQUAD = NAME;

/** What the G Squad screen shows before you are in, one at a time:
 *  - "off":    waiting for an explicit Join
 *  - "joining": getting the squad key
 *  - "asked":   waiting for the admin to let you in (with the check code)
 *  - "removed": the admin took you out, or said no
 *  - "full":    200 people (V1.55, was 30)
 *  - "error":   the hub could not be reached (with the reason and Try again) */
export function notInStage(v: Pick<SquadView, "in" | "auto">): AutoStage | null {
  if (v.in) return null;
  return v.auto?.stage ?? "off";
}

// ---------- Squad settings (V1.47: simpler, one page per thing) ----------
export const SETTINGS_PAGES = [
  { id: "share", title: "What you share", line: "Choose what the squad can see" },
  { id: "name", title: "Your name and picture", line: "How the squad sees you" },
  { id: "notify", title: "Notifications", line: "Message cards, sound, Do Not Disturb" },
  { id: "looks", title: "Appearance", line: "Light or dark, colour, bubbles, text size, background" },
  { id: "ai", title: "Link my AI", line: "Let your AI talk to your friends' AIs" },
] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number]["id"];
export const isSettingsPage = (v: unknown): v is SettingsPage => SETTINGS_PAGES.some((p) => p.id === v);
