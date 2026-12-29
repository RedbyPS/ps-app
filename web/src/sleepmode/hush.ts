// Master 1.88 Lullaby D4: tells core/lullhush.ts until when a Lullaby sleep keeps Master quiet, from the open sleep this page
// already holds (the Fitness record, nothing downloaded for it). Loaded by every page that raises Master alerts or plans them
// for a shell (sleepmode/lullaby.ts, src/meetingreminders.ts, src/remweb.ts). The two deadlines are core/lullaby.ts
// lullAlertsUntil (every Master alert; Night light: the wake time plus 4 h) and lullMeetUntil (meeting reminders: the wake time).
import { setLullHush } from "../core/lullhush";
import { lullAlertsUntil, lullMeetUntil } from "../core/lullaby";
import { fitnessNow } from "../fitness/store";

setLullHush((now) => {
  const o = fitnessNow().prefs.sleepOpen;
  return { alerts: lullAlertsUntil(o, now), meetings: lullMeetUntil(o, now) };
});
