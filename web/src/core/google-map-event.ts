import { mapEventFields, type GoogleMapEvent } from "../../supabase/functions/calendar-map-fields.ts";
import { productivityOn } from "./productivity.ts";
export type { GoogleMapEvent } from "../../supabase/functions/calendar-map-fields.ts";

export type GoogleMapEventResult =
  | { kind: "needs-confirmation"; url: string }
  | { kind: "unavailable"; message: string };

export function requestGoogleMapEvent(input: GoogleMapEvent, expectedAccount: string, currentAccount: string | null): GoogleMapEventResult {
  const changed = { kind: "unavailable", message: "Reopen Map in your unlocked account." } as const;
  if (!expectedAccount || currentAccount !== expectedAccount) return changed;
  const event = mapEventFields(input);
  if (!event) return { kind: "unavailable", message: "Check the event title, time zone and dates." };
  const compact = (instant: string) => instant.replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const url = new URL("https://calendar.google.com/calendar/render");
  url.search = new URLSearchParams({ action: "TEMPLATE", text: event.title, dates: compact(event.start) + "/" + compact(event.end), ctz: event.timeZone }).toString();
  return { kind: "needs-confirmation", url: url.toString() };
}

/** Call on a user's Add to Google Calendar action. A template needs a separate Save in Google. */
export async function addGoogleMapEvent(event: GoogleMapEvent, expectedAccount: string): Promise<GoogleMapEventResult> {
  const [{ vaultStore }, { masterInOverlay, masterSleepAccountNow }, { settingsData }] =
    await Promise.all([import("./vault"), import("../master"), import("./select")]);
  const s = vaultStore.get();
  const active = s.status === "unlocked" && s.role === "owner" && productivityOn(settingsData(s), "map-blocks");
  return requestGoogleMapEvent(event, expectedAccount, active ? (masterInOverlay() ? masterSleepAccountNow() : s.userId) : null);
}
