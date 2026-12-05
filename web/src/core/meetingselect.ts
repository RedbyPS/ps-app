import { isRedAccount } from "./account";
import { reminderCalendars } from "./calfeeds";
import { meetingEvents } from "./calpick";
import { hiddenKeys, meetKey } from "./meethide";
import { meetingCancelled, meetingHttps } from "./meetingreminder";
import type { CalEvent } from "./model";
import { onRedProject } from "./project";
import { calendarDocs, settingsData, tabLayout } from "./select";
import type { Snapshot } from "./vault";

/** Source selection follows the usual Meetings panel and any visible panel with a linked calendar. */
export function meetingCalendarEvents(s: Snapshot, includeLocal = true): CalEvent[] {
  return reminderCalendars(calendarDocs(s), tabLayout(s), isRedAccount(s) && onRedProject(), includeLocal).flatMap((d) => d.data.events ?? []);
}

/** Keep notes, AFK and the countdown on the same sources, and keep their existing event key. */
export function calendarMeetings(s: Snapshot, includeHidden = false): CalEvent[] {
  const st = settingsData(s);
  const events = meetingEvents(meetingCalendarEvents(s), st.calChoices);
  const occurrence = (e: CalEvent) => `${e.id}\0${Date.parse(e.start || "") || e.start}`;
  const hidden = includeHidden ? new Set<string>() : hiddenKeys(st.meetHidden);
  const skipped = new Set(events.filter((e) => hidden.has(meetKey(e))).map(occurrence));
  const seen = new Set<string>();
  const out: CalEvent[] = [];
  for (const e of events) {
    const key = occurrence(e);
    if (seen.has(key) || skipped.has(key)) continue;
    seen.add(key);
    if (!meetingCancelled(e)) out.push({ ...e, link: meetingHttps(e.link) });
  }
  return out;
}
