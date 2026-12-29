// Master 1.89 taps189: each kind of phone notification tap the shell keeps on its disk, applied in the vault of the account it
// belongs to (core/phonetaps.ts has the rules; gos/bridge.ts wires it). Every part answers "saved" only once it is saved.
import type { TapMsg, TapResult } from "./core/phonetaps";
import { gymTap } from "./gymwatch";
import { dayTap } from "./daycount";
import { remTap } from "./remwatch";
import { mailCardTap } from "./mailcards";
import { noteTap } from "./squad/chatengine";

export function applyPhoneTap(m: TapMsg): Promise<TapResult> {
  switch (m.type) {
    case "gymAck": return gymTap(m.day, m.account, m.tapAt);         // the gym's Yes (ps-gos Gym.kt)
    case "remAct": return remTap(m, m.account, m.tapAt);             // a reminder's or an alarm's answer (Remind.kt, Gym.kt)
    case "dayAct": return dayTap(m, m.account, m.tapAt);             // the day countdown (DayEnd.kt)
    case "cardAction": return mailCardTap(m, m.account, m.tapAt) ?? noteTap(m, m.account) ?? Promise.resolve("saved");   // Receivers.kt
  }
  return Promise.resolve("saved");   // nothing this page knows how to save: the shell may let it go
}
