// 2.00: "Changed by you", and one step back to how a setting came. For each setting whose start value the app itself knows: what it is now,
// how it came, how to save it (the same record and the same road as its own control), and both in words. The start values are not written
// down here a second time: they come from the same functions the app reads its settings with, given nothing.
// WHY says for every other setting why there is no way back, so the page can be honest about it. tests/settingsback.test.ts: every setting
// that can be drawn is in exactly one of the two, and going back and Undo end where they should. Pure: no React, no DOM.
import type { Settings } from "./model.ts";
import type { FitPrefs } from "./fitness.ts";
import { REST_COMPOUND, REST_ISOLATION, setsDefault } from "./fitness.ts";
import { ADD_ANIMS, addAnimOf, addColorOf } from "./addbutton.ts";
import { AI_NOTES, aiNotesMode } from "./aimessage.ts";
import { chatFade } from "./chatdone.ts";
import { chkCleanEvery } from "./settingsbackwords.ts";
import { cleanChk } from "./chkremind.ts";
import { KEEP_LABEL, listPrefs } from "./completed.ts";
import { cleanCrmAppearance } from "./crmdata.ts";
import { ANIMS, cdPatch, cleanCd, COLORS as CD_COLORS, FONTS as CD_FONTS, WEIGHTS as CD_WEIGHTS, type CdPrefs } from "./daycount.ts";
import { DAY_ENDS_DEFAULT } from "./daylog.ts";
import { dndIslandPrefs } from "./dndisland.ts";
import { editSoundsOn } from "./editsounds.ts";
import { cleanSwitches, featureOn, registry, whoFor } from "./features.ts";
import { profile } from "./profile.ts";
import { gymPrefs } from "./gym.ts";
import { intelPrefs } from "./intelrec.ts";
import { hideLabel, islandPrefs, TASK_ONLY_FEATURE, type IslandPrefs } from "./island.ts";
import { DENSITIES, FONTS, lookById, resolveAppearance, WORK_STYLES, workStyle } from "./looks.ts";
import type { LpPrefs } from "./lowpower.ts";
import { cleanPrefs as lpPrefs } from "./lowpower.ts";
import { meetBubblePrefs } from "./meetbubble.ts";
import { meetingTiming } from "./meetingreminder.ts";
import { MONEY_FEATURE, moneyMine, moneyStart, moneySwitch } from "./moneyswitch.ts";
import { nameOf } from "./money-names.ts";
import { newPrefs } from "./newbadge.ts";
import { notePrefs } from "./notelook.ts";
import { onUnlessOff } from "./offswitches.ts";
import { OVERDUE_DEFAULT, overdueLookOf } from "./overduelook.ts";
import { pomoPrefs } from "./pomodoro.ts";
import { posturePrefs } from "./posture.ts";
import { lvLook, P1_DESIGNS, BG_DESIGNS, bgDesign, p1Color, p1Design } from "./prio.ts";
import { productivityOn, type ProductivityFeature } from "./productivity.ts";
import { rainAmount, rainKind, RAIN_KINDS } from "./rain.ts";
import { defaultCurrency } from "./receipts.ts";
import { resetAtOf } from "./resetday.ts";
import { rewindOn } from "./rewind.ts";
import { sentryOf } from "./sentry.ts";
import { TARGET_DEF } from "./sleep.ts";
import { prefsOf, sleepModeOf, type SleepModeView } from "./sleepmode.ts";
import { standPrefs } from "./standup.ts";
import { TICK_SOUNDS, tickSoundOf } from "./ticksound.ts";
import { cleanTe } from "./timeest.ts";
import { TRAIL_DEFAULT, trailPrefs } from "./trail.ts";
import { cleanUpdateEvery } from "./updateevery.ts";
import { welcomePrefs } from "./welcomeback.ts";
import { summaryPrefs } from "./workoutsummary.ts";

/** What is known here: the settings record, the gym's own record, this device's own switches (null: not said yet). */
export interface Now { st: Settings; red: boolean; fit: FitPrefs; lp: Partial<LpPrefs> | null; mac: { screenTime?: boolean; launchScene?: boolean; tabBlocked?: boolean; slashChord?: boolean } | null;
  orb: boolean | null; design: boolean | null; /** The background this device shows (each device may have its own). */ bg?: string; gos: Record<string, unknown> | null; pref: { island: boolean; addButton: boolean } | null }
/** Where a value goes: the same roads the controls use (master/settings/back.ts sends it). */
export type Road = "looks" | "scale" | "sound" | "homeTz" | "stHours" | "backdrop" | "notify" | "meet" | "fit" | "lp" | "mac" | "orb" | "design" | "gos" | "pref" | "work" | "dndIsland" | "rewind" | "productivity" | "bg";
export interface Send { to: Road; v: unknown }
export interface Back {
  now: (n: Now) => unknown;
  /** How it came; undefined: not known here right now (the Mac or the phone has not said). */
  came: (n: Now) => unknown;
  put: (v: never, n: Now) => Send;
  say: (v: never, n: Now) => string;
}
const back = <T>(now: (n: Now) => T, came: (n: Now) => T, put: (v: T, n: Now) => Send, say: (v: T, n: Now) => string = (v) => words(v)): Back => ({ now, came, put, say } as unknown as Back);
const EMPTY = {} as Settings;
/** A value in plain words when nothing better is known. */
export function words(v: unknown): string {
  if (v === true) return "On";
  if (v === false) return "Off";
  if (v === null || v === undefined || v === "") return "Nothing set";
  if (typeof v === "string" || typeof v === "number") return String(v);
  return "Your own";
}
const of = (list: readonly { id: unknown; label: string }[]) => (v: unknown) => list.find((x) => x.id === v)?.label ?? words(v);
const unit = (u: string) => (v: unknown) => `${v} ${u}`;
const looks = (v: Partial<Settings>): Send => ({ to: "looks", v });
const span = (v: { from: string; to: string }) => `${v.from} to ${v.to}`;

/** One field read by a function that knows its default. */
const field = <T>(k: keyof Settings, read: (s: Settings) => T, say?: (v: T) => string) => back<T>((n) => read(n.st), () => read(EMPTY), (v) => looks({ [k]: v } as Partial<Settings>), say);
/** One piece of a small record: the whole record is saved, as its own control does. */
function piece<P extends object, K extends keyof P & string>(k: keyof Settings, clean: (v: unknown, red: boolean) => P, key: K, say?: (v: P[K]) => string) {
  return back<P[K]>((n) => clean(n.st[k as keyof Settings], n.red)[key], (n) => clean(undefined, n.red)[key], (v, n) => looks({ [k]: { ...clean(n.st[k as keyof Settings], n.red), [key]: v } } as Partial<Settings>), say);
}
/** The switches kept as features ("From the squad"): as the build ships them, for this person. */
const feat = (id: string) => {
  const f = () => registry().find((x) => x.id === id), who = (n: Now) => whoFor(profile(), n.red ? "red" : "other");
  return back<boolean>((n) => { const x = f(); return x ? featureOn(x, who(n), { ...cleanSwitches(n.st.squadFeatures) }) : false; }, (n) => { const x = f(); return x ? featureOn(x, who(n), undefined) : false; },
    (v, n) => looks({ squadFeatures: { ...cleanSwitches(n.st.squadFeatures), [id]: v } } as Partial<Settings>));
};
const prod = (id: ProductivityFeature) => back<boolean>((n) => productivityOn(n.st, id), () => productivityOn(EMPTY, id), (on) => ({ to: "productivity", v: { id, on } }));
const cd = <K extends keyof CdPrefs>(k: K, say?: (v: CdPrefs[K]) => string) => back<CdPrefs[K]>((n) => cleanCd(n.st.countdown, n.red)[k], (n) => cleanCd(undefined, n.red)[k], (v, n) => looks({ countdown: cdPatch(cleanCd(n.st.countdown, n.red), { [k]: v }) } as Partial<Settings>), say);
const isl = <T>(pick: (p: IslandPrefs) => T, patch: (v: T) => object, say?: (v: T) => string) => back<T>((n) => pick(islandPrefs(n.st.island)), () => pick(islandPrefs(undefined)), (v) => looks({ island: patch(v) } as unknown as Partial<Settings>), say);
const nap = <T>(pick: (p: SleepModeView) => T, patch: (v: T, p: SleepModeView) => Partial<SleepModeView>, say?: (v: T) => string) =>
  back<T>((n) => pick(sleepModeOf(n.st)), () => pick(sleepModeOf(null)), (v, n) => { const p = sleepModeOf(n.st); return looks({ sleepMode: prefsOf({ ...p, ...patch(v, p) }) } as Partial<Settings>); }, say);
const clock = (k: keyof SleepModeView["look"], say?: (v: unknown) => string) => nap<unknown>((p) => p.look[k], (v, p) => ({ look: { ...p.look, [k]: v } }), say);
const gym = <T>(k: keyof FitPrefs, read: (f: FitPrefs) => T, say?: (v: T) => string) => back<T>((n) => read(n.fit), () => read({}), (v) => ({ to: "fit", v: { [k]: v } }), say);
const low = (k: keyof LpPrefs) => back<unknown>((n) => (n.lp ? lpPrefs(n.lp)[k] : undefined), (n) => (n.lp ? lpPrefs({})[k] : undefined), (v) => ({ to: "lp", v: { [k]: v } }));
/** Kept by the Mac, on unless switched off (each says so in ps-mac). */
const mac = (k: "screenTime" | "launchScene" | "tabBlocked") => back<unknown>((n) => (n.mac ? n.mac[k] !== false : undefined), (n) => (n.mac ? true : undefined), (v) => ({ to: "mac", v: { [k]: v } }));
const gos = (k: string, came: boolean) => back<unknown>((n) => (n.gos ? (came ? n.gos[k] !== false : n.gos[k] === true) : undefined), (n) => (n.gos ? came : undefined), (v) => ({ to: "gos", v: { [k]: v } }));
const meet = (k: string, came: boolean) => back<boolean>((n) => ((n.st.meetAlerts as unknown as Record<string, boolean> | undefined)?.[k] ?? came), () => came, (v) => ({ to: "meet", v: { [k]: v } }));
const tone = (hex: unknown) => (hex ? String(hex) : "The usual colour");
const isColour = (id: unknown) => typeof id === "string" && id.startsWith("color:");
const shown = (n: Now) => bgDesign(n.bg ?? n.st.tmBg);
const bgName = (id: unknown) => BG_DESIGNS.find((d) => d.id === id)?.label ?? (isColour(id) ? "A colour" : "A video of yours");

export const BACK: Record<string, Back> = {
  // Tasks
  "tick-mode": field("tmTickMode", (s) => listPrefs(s).mode, (v) => (v === "vanish" ? "Disappear" : "Move to Completed")), "completed-show": field("tmShowDone", (s) => listPrefs(s).show, (v) => (v ? "Shown" : "Hidden")), "completed-keep": field("tmDoneKeep", (s) => listPrefs(s).keep, (v) => KEEP_LABEL[v]),
  "task-streaks": feat("task-streaks"), "nl-dates": feat("nl-dates"), "scheduled-tasks": feat("scheduled-tasks"), "repeat-p1": feat("repeat-p1"), "voice-capture": feat("voice-capture"), "private-ends": feat("private-ends"), "tz-focus": feat("tz-focus"),
  "audio-priority": feat("audio-priority"), "island-task-only": feat(TASK_ONLY_FEATURE), "lp-feature": feat("low-power"), "sleep.once": feat("alarm-once"),
  "nl-remind": field("tmNlRemind", (s) => s.tmNlRemind !== false), "typed-prio": field("tmTypedPrio", (s) => s.tmTypedPrio !== false),
  "new-badge": back((n) => { const p = newPrefs(n.st); return { on: p.on, min: p.min }; }, () => { const p = newPrefs(null); return { on: p.on, min: p.min }; }, (v) => looks({ newBadges: v.on, newBadgeMin: v.min }), (v) => (v.on ? `For ${v.min} min` : "Off")),
  "add-button": back((n) => ({ c: addColorOf(n.st), a: addAnimOf(n.st) }), () => ({ c: addColorOf(null), a: addAnimOf(null) }), (v) => looks({ tmAddColor: v.c, tmAddAnim: v.a }), (v) => `${v.c}, ${of(ADD_ANIMS)(v.a)}`),
  "te-est": piece("timeEst", cleanTe, "est"), "te-track": piece("timeEst", cleanTe, "track"), "te-warn": piece("timeEst", cleanTe, "warn"),
  "te-hours": back((n) => { const t = cleanTe(n.st.timeEst); return { from: t.from, to: t.to }; }, () => { const t = cleanTe(undefined); return { from: t.from, to: t.to }; }, (v, n) => looks({ timeEst: { ...cleanTe(n.st.timeEst), ...v } }), span),
  "te-intel": back((n) => intelPrefs(n.st.intel).on, () => intelPrefs(undefined).on, (on) => looks({ intel: { on } })),
  "plan-today": prod("plan-today"), "map-blocks": prod("map-blocks"), "resume-context": prod("resume-context"), "smart-views": prod("smart-views"),
  "receipts": back((n) => ({ on: onUnlessOff(n.st.receipts), cur: defaultCurrency(n.st.receiptCur) }), () => ({ on: true, cur: defaultCurrency(undefined) }), (v) => looks({ receipts: v.on, receiptCur: v.cur }), (v) => (v.on ? `On, ${v.cur}` : "Off")),
  // Looks
  "mac-design": back((n) => (n.design === null ? undefined : n.design), (n) => (n.design === null ? undefined : true), (v) => ({ to: "design", v })),
  "look": back((n) => resolveAppearance(n.st).look, () => resolveAppearance({}).look, (v) => looks({ look: v, tmTheme: v === "light" ? "light" : "dark", tmNotebook: "off" }), (v) => lookById(v).label),
  "accent": back((n) => resolveAppearance(n.st).accent, () => null as string | null, (v, n) => { const { [resolveAppearance(n.st).look]: _old, ...rest } = n.st.lookAccent ?? {}; void _old; return looks({ lookAccent: v ? { ...rest, [resolveAppearance(n.st).look]: v } : rest }); }, tone),
  "type-size": back((n) => resolveAppearance(n.st).text, () => 100, (v) => looks({ lookText: v }), unit("%")), "type-font": back((n) => resolveAppearance(n.st).font, () => null as string | null, (v) => looks({ lookFont: v }), (v) => (v ? of(FONTS)(v) : "The look's own")),
  "type-space": back((n) => resolveAppearance(n.st).density as string, (n) => resolveAppearance({ look: resolveAppearance(n.st).look }).density as string, (v) => looks({ lookDensity: v }), of(DENSITIES)),
  "task-size": back((n) => n.st.tmScale ?? 85, () => 85, (v) => ({ to: "scale", v }), unit("%")),
  "background": back((n) => (isColour(shown(n)) ? "none" : shown(n)), () => "none", (v) => ({ to: "bg", v }), bgName), "bg-colour": back((n) => (isColour(shown(n)) ? shown(n) : "none"), () => "none", (v) => ({ to: "bg", v }), (v) => (isColour(v) ? v.slice(6) : "None")),
  "video-bright": back((n) => n.st.tmBgVideoBright ?? 100, () => 100, (v) => looks({ tmBgVideoBright: v }), unit("%")), "transparency": back((n) => n.st.tmBackdrop ?? 50, () => 50, (v) => ({ to: "backdrop", v }), (v) => (v === 50 ? "Usual" : `${v} of 100`)),
  "rain": field("tmRain", (s) => rainKind(s.tmRain) as string, of(RAIN_KINDS)), "rain-amount": field("tmRainAmount", (s) => rainAmount(s.tmRainAmount), unit("%")),
  "working-on": back((n) => workStyle(n.st.tmWorkStyle), () => workStyle(undefined), (v) => ({ to: "work", v }), of(WORK_STYLES)),
  "prio-groups": back((n) => Object.fromEntries(Object.keys(n.st.tmLvLook ?? {}).map((k) => [k, lvLook(n.st.tmLvLook, Number(k))])), () => ({}) as Record<string, unknown>, (v) => looks({ tmLvLook: v } as Partial<Settings>), (v) => (Object.keys(v).length ? "Your own boxes" : "Plain")),
  "outline": back((n) => ({ d: p1Design(n.st.tmP1Style), c: p1Color(n.st.p1Color) }), () => ({ d: p1Design(undefined), c: null as string | null }), (v) => looks({ tmP1Style: v.d, p1Color: v.c }), (v) => `${of(P1_DESIGNS)(v.d)}${v.c ? `, ${v.c}` : ""}`),
  "overdue-tab": back((n) => overdueLookOf(n.st), () => OVERDUE_DEFAULT, (v) => looks({ tmOverdue: v }), (v) => (JSON.stringify(v) === JSON.stringify(OVERDUE_DEFAULT) ? "The usual red" : "Your own")),
  "panel-colours": back((n) => ({ m: n.st.tmPanelLook && Object.keys(n.st.tmPanelLook).length ? n.st.tmPanelLook : null, p: n.st.tmPanelLookPhone && Object.keys(n.st.tmPanelLookPhone).length ? n.st.tmPanelLookPhone : null }), () => ({ m: null, p: null }) as { m: Settings["tmPanelLook"]; p: Settings["tmPanelLookPhone"] }, (v) => looks({ tmPanelLook: v.m, tmPanelLookPhone: v.p }), (v) => (v.m || v.p ? "Your own" : "As they came")),
  "crm-appearance": back((n) => cleanCrmAppearance(n.st.crmAppearance).look as string, () => cleanCrmAppearance(null).look as string, (v) => looks({ crmAppearance: { look: v } } as Partial<Settings>), (v) => (v === "match" ? "Same as the app" : lookById(v).label)),
  "mouse-trail": back((n) => trailPrefs(n.st.tmTrail), () => TRAIL_DEFAULT, (v) => looks({ tmTrail: v }), (v) => `${v.kind.charAt(0).toUpperCase()}${v.kind.slice(1)}${v.burst ? ", bursts" : ""}`), "phone-layout": back((n) => n.st.gosLayout ?? "compact", () => "compact" as NonNullable<Settings["gosLayout"]>, (v) => looks({ gosLayout: v }), (v) => v.charAt(0).toUpperCase() + v.slice(1)),
  // Reminders and alerts
  "popups": back((n) => n.st.tmNotify !== false, () => true, (v) => ({ to: "notify", v })), "dnd-island": back((n) => dndIslandPrefs(n.st.dndIsland).show, () => dndIslandPrefs(undefined).show, (v) => ({ to: "dndIsland", v })),
  "chk-on": piece("chkRemind", cleanChk, "on"), "chk-every": piece("chkRemind", cleanChk, "every", chkCleanEvery), "chk-sound": piece("chkRemind", cleanChk, "sound"),
  "meeting-reminders": meet("soon", true), "meet-booked": meet("booked", true), "meet-private": meet("privacy", true), "meet-notes": meet("notes", true), "meet-blur": meet("notesBlur", true),
  "mr-volume": back((n) => n.st.meetingReminderVolume ?? n.st.tmSound ?? 40, (n) => n.st.tmSound ?? 40, (v) => looks({ meetingReminderVolume: v }), unit("%")), "mr-phone": back((n) => meetingTiming(n.st).linkedPhoneAlarm, () => meetingTiming(EMPTY).linkedPhoneAlarm, (v) => looks({ meetingLinkedPhoneAlarm: v })),
  "mr-idle": back((n) => { const t = meetingTiming(n.st); return { a: t.idleMinutes, b: t.idleLeadMinutes }; }, () => { const t = meetingTiming(EMPTY); return { a: t.idleMinutes, b: t.idleLeadMinutes }; }, (v) => looks({ meetingIdleMinutes: v.a, meetingIdleLeadMinutes: v.b } as Partial<Settings>), (v) => `Away ${v.a} min, rings ${v.b} min before`),
  "meet-bubble": piece("meetBubble", meetBubblePrefs, "on"), "meet-bubble-lead": piece("meetBubble", meetBubblePrefs, "lead", unit("min")), "meet-bubble-style": piece("meetBubble", meetBubblePrefs, "style", (v) => (v === "blob" ? "Small blob" : "Long pill")),
  "ai-done": back((n) => ({ a: aiNotesMode(n.st.aiNotes), f: chatFade(n.st.chatFade) }), () => ({ a: aiNotesMode(undefined), f: chatFade(undefined) }), (v) => looks({ aiNotes: v.a, chatFade: v.f }), (v) => `${of(AI_NOTES)(v.a)}, ${v.f ? `${v.f} s` : "stays"}`),
  "card-looks": back((n) => notePrefs(n.st), () => notePrefs(null), (v) => looks({ noteLook: v } as Partial<Settings>), (v) => (JSON.stringify(v) === JSON.stringify(notePrefs(null)) ? "As they came" : "Your own")),
  "welcome-back": piece("welcomeBack", welcomePrefs, "on"), "welcome-back-min": piece("welcomeBack", welcomePrefs, "minutes", unit("min")), "workout-mac": piece("workoutMac", summaryPrefs, "on"), "phone-live": gos("live", true), "phone-checks": gos("background", false),
  // Day and time
  "auto-reset": back((n) => ({ on: n.st.autoReset === "midnight", at: resetAtOf(n.st) }), () => ({ on: false, at: resetAtOf(null) }), (v) => looks({ autoReset: v.on ? "midnight" : "off", autoResetAt: v.at }), (v) => (v.on ? `At ${v.at}` : "Off")),
  "home-tz": back((n) => n.st.tmHomeTz || null, () => null as string | null, (v) => ({ to: "homeTz", v }), (v) => (v ? v.split("/").pop()!.replace(/_/g, " ") : "The one of this device")), "day-ends": back((n) => n.st.dayEndsHour ?? DAY_ENDS_DEFAULT, () => DAY_ENDS_DEFAULT, (v) => looks({ dayEndsHour: v }), (v) => `${v}:00`), "st-hours": back((n) => n.st.tmStHours ?? 24, () => 24, (v) => ({ to: "stHours", v }), unit("hours")),
  "cd-on": cd("on"), "cd-mode": back((n) => { const p = cleanCd(n.st.countdown, n.red); return { mode: p.mode, at: p.at, days: p.days }; }, (n) => { const p = cleanCd(undefined, n.red); return { mode: p.mode, at: p.at, days: p.days }; }, (v, n) => looks({ countdown: cdPatch(cleanCd(n.st.countdown, n.red), v) } as Partial<Settings>), (v) => (v.mode === "reset" ? "With the new day" : v.mode === "daily" ? `Every day at ${v.at}` : "A time for each day")),
  "cd-tz": cd("tz", (v) => v || "The usual one"), "cd-font": cd("font", of(CD_FONTS)), "cd-color": cd("color", of(CD_COLORS)), "cd-weight": cd("weight", of(CD_WEIGHTS)), "cd-size": cd("size", unit("%")), "cd-anim": cd("anim", of(ANIMS)), "cd-lively": cd("lively"), "cd-island": cd("island"), "cd-p1": cd("p1"),
  "cd-remind": back((n) => { const p = cleanCd(n.st.countdown, n.red); return { on: p.remind, h: p.every }; }, (n) => { const p = cleanCd(undefined, n.red); return { on: p.remind, h: p.every }; }, (v, n) => looks({ countdown: cdPatch(cleanCd(n.st.countdown, n.red), { remind: v.on, every: v.h }) } as Partial<Settings>), (v) => (v.on ? `Every ${v.h} hours` : "Off")),
  "pomo-on": piece("pomodoro", pomoPrefs, "on"), "pomo-work": piece("pomodoro", pomoPrefs, "work", unit("min")), "pomo-short": piece("pomodoro", pomoPrefs, "short", unit("min")), "pomo-long": piece("pomodoro", pomoPrefs, "long", unit("min")), "pomo-rounds": piece("pomodoro", pomoPrefs, "rounds"),
  "pomo-auto": piece("pomodoro", pomoPrefs, "auto"), "pomo-sound": piece("pomodoro", pomoPrefs, "sound"), "pomo-clock": piece("pomodoro", pomoPrefs, "clock"), "screen-time": mac("screenTime"), "phone-screen-time": gos("screenTime", true),
  // Sleep and health
  "sleep.ring-always": nap((p) => p.ringAlways, (v) => ({ ringAlways: v })), "sleep.details": nap((p) => p.details, (v) => ({ details: v }), (v) => (v ? "Titles too" : "Counts only")), "sleep.panel": nap((p) => p.panel, (v) => ({ panel: v }), unit("min before")), "sleep.lock": nap((p) => p.lock, (v) => ({ lock: v })), "sleep.ask": nap((p) => p.ask, (v) => ({ ask: v }), (v) => (v ? "Asks first" : "Logs at once")), "sleep.button": nap((p) => p.show, (v) => ({ show: v }), (v) => (v ? "Shown" : "Hidden")),
  "sleep.size": clock("size", unit("%")), "sleep.font": clock("font"), "sleep.colour": clock("color"), "sleep.text": clock("text"), "sleep.bright": clock("bright", unit("%")), "sleep.bg": clock("bg"), "sleep.weight": clock("weight"), "sleep.spacing": clock("spacing"), "sleep.pos": clock("pos"), "sleep.watch": clock("watch"), "sleep.pointer": clock("pointer", unit("s")), "sleep.face": clock("face"), "sleep.pieces": clock("show"), "sleep.sentry": clock("sentry"),
  "sleep.hours": nap((p) => ({ h12: p.look.h12, secs: p.look.secs }), (v, p) => ({ look: { ...p.look, ...v } }), (v) => `${v.h12 ? "12" : "24"} hour${v.secs ? ", seconds" : ""}`), "sleep.sunrise": nap((p) => p.wake.sunrise, (v, p) => ({ wake: { ...p.wake, sunrise: v } }), unit("min before")),
  "gym-reminder": back((n) => gymPrefs(n.st.gym, n.red), (n) => gymPrefs(undefined, n.red), (v) => looks({ gym: v }), (v) => (v.on ? `At ${v.time}` : "Off")), "fit-look": gym("style", (f) => f.style ?? "volt", (v) => v.charAt(0).toUpperCase() + v.slice(1)), "fit-sets": gym("setsDefault", (f) => setsDefault(f)), "fit-goal": gym("weekGoal", (f) => f.weekGoal ?? 3, unit("days")), "fit-last": gym("startLast", (f) => f.startLast ?? true),
  "fit-rest": back((n) => ({ a: n.fit.restCompound ?? REST_COMPOUND, b: n.fit.restIsolation ?? REST_ISOLATION }), () => ({ a: REST_COMPOUND, b: REST_ISOLATION }), (v) => ({ to: "fit", v: { restCompound: v.a, restIsolation: v.b } }), (v) => `${v.a} s and ${v.b} s`), "fit-scan": gym("scan", (f) => f.scan ?? true), "fit-island": gym("island", (f) => f.island ?? true), "fit-sound": gym("sound", (f) => f.sound ?? true), "fit-sleep": gym("sleepTarget", (f) => f.sleepTarget ?? TARGET_DEF, (v) => `${v / 60} hours`),
  "stand-on": piece("standup", standPrefs, "on"), "stand-every": piece("standup", standPrefs, "every", unit("min")), "stand-len": piece("standup", standPrefs, "len", unit("min")), "stand-sound": piece("standup", standPrefs, "sound"),
  "stand-hours": back((n) => { const p = standPrefs(n.st.standup); return { hours: p.hours, from: p.from, to: p.to }; }, () => { const p = standPrefs(undefined); return { hours: p.hours, from: p.from, to: p.to }; }, (v, n) => looks({ standup: { ...standPrefs(n.st.standup), ...v } }), (v) => (v.hours ? span(v) : "All day")),
  "posture-on": piece("posture", posturePrefs, "on"), "posture-every": piece("posture", posturePrefs, "every", unit("min")), "posture-hours": back((n) => { const p = posturePrefs(n.st.posture); return { from: p.from, to: p.to }; }, () => { const p = posturePrefs(undefined); return { from: p.from, to: p.to }; }, (v, n) => looks({ posture: { ...posturePrefs(n.st.posture), ...v } }), span),
  // Sound, keys and island
  "sounds": back((n) => ({ v: n.st.tmSound ?? 40, m: n.st.tmMuted === true }), () => ({ v: 40, m: false }), (v) => ({ to: "sound", v: { tmSound: v.v, tmMuted: v.m } }), (v) => (v.m ? "Muted" : `${v.v}%`)), "tick-sound": field("tmTickSound", (s) => tickSoundOf(s), of(TICK_SOUNDS)), "edit-sounds": field("editSounds", (s) => editSoundsOn(s)), "phone-haptics": gos("haptics", true),
  "tab-blocked": mac("tabBlocked"), "invert-swipe": field("swipeInvert", (s) => s.swipeInvert === true), "start-animation": mac("launchScene"), "dynamic-orb": back((n) => (n.orb === null ? undefined : n.orb), (n) => (n.orb === null ? undefined : true), (v) => ({ to: "orb", v })),
  "isl-shape": isl((p) => p.mode, (mode) => ({ mode }), (v) => ({ notch: "Around the notch", pill: "Pill below the notch", off: "Off" })[v]), "isl-look": isl((p) => ({ pill: p.pill, notch: p.notch }), (v) => v, (v) => (JSON.stringify(v) === JSON.stringify({ pill: islandPrefs(undefined).pill, notch: islandPrefs(undefined).notch }) ? "As it came" : "Your own")), "isl-tick": isl((p) => p.tickSide, (tickSide) => ({ tickSide }), (v) => (v === "left" ? "Left" : "Right")),
  "isl-next": isl((p) => p.idle, (idle) => ({ idle }), (v) => (v === "next" ? "On" : "Off")), "isl-hide": isl((p) => p.hide, (hide) => ({ hide }), hideLabel), "isl-full": isl((p) => p.fsMove, (fsMove) => ({ fsMove })), "isl-cards": isl((p) => ({ cards: p.cards, top: p.top }), (v) => v, (v) => (!v.cards ? "Top right" : v.top.length ? "Some top right" : "From the island")), "isl-sound": isl((p) => p.sounds, (sounds) => ({ sounds })),
  "island-progress": isl((p) => p.progress, (progress) => ({ progress }), (v) => (v.on === false ? "Off" : `Every ${v.every} min`)), "phone-inapp-island": back((n) => (n.pref ? n.pref.island : undefined), (n) => (n.pref ? true : undefined), (v) => ({ to: "pref", v: { island: v } })), "phone-add-button": back((n) => (n.pref ? n.pref.addButton : undefined), (n) => (n.pref ? true : undefined), (v) => ({ to: "pref", v: { addButton: v } })),
  "lp-on": low("hand"), "lp-auto-mac": low("autoMac"), "lp-auto-phone": low("autoPhone"), "lp-alarms": low("alarms"), "spotlight-money": back((n) => ({ on: moneySwitch(n.st.squadFeatures, n.red ? "red" : "other"), mine: moneyMine(n.st.moneyMine, n.red) }), (n) => ({ on: moneySwitch(undefined, n.red ? "red" : "other"), mine: moneyStart(n.red) }),
    (v, n) => looks({ squadFeatures: { ...cleanSwitches(n.st.squadFeatures), [MONEY_FEATURE]: v.on }, moneyMine: v.mine }), (v) => (v.on ? `On, ${v.mine.map((c) => nameOf(c)).join(", ")}` : "Off")),
  "network": field("netMonitor", (s) => s.netMonitor !== false), "activity": field("activityMonitor", (s) => s.activityMonitor !== false),
  // Email, AI and friends
  "reply-in-panel": field("replyInPanel", (s) => s.replyInPanel !== false), "mail-human": back((n) => n.st.mailKindOff !== true, () => true, (v) => looks({ mailKindOff: !v })), "mail-human-cloud": field("mailKindCloud", (s) => s.mailKindCloud !== false),
  // Account and safety
  "update-every": field("updateEvery", (s) => cleanUpdateEvery(s.updateEvery), (v) => (v ? `${v} min` : "Off")), "ps-presence": field("psPresence", (s) => onUnlessOff(s.psPresence)), "tips-show": field("tipsShow", (s) => onUnlessOff(s.tipsShow)), "fuller-history": field("taskHistory", (s) => onUnlessOff(s.taskHistory)), "rewind": back((n) => rewindOn(n.st.rewind), () => rewindOn(undefined), (v) => ({ to: "rewind", v })),
  "phone-ays": gos("ays", false), "phone-stay": gos("stay", true),
  "sentry-battery": back((n) => { const p = sentryOf(n.st); return { lowStop: p.lowStop, lowPct: p.lowPct }; }, () => { const p = sentryOf(null); return { lowStop: p.lowStop, lowPct: p.lowPct }; }, (v, n) => looks({ sentry: { ...sentryOf(n.st), ...v } }), (v) => (v.lowStop ? `At ${v.lowPct}%` : "Off")),
  "sentry-lid": back((n) => sentryOf(n.st).lid, () => sentryOf(null).lid, (v, n) => looks({ sentry: { ...sentryOf(n.st), lid: v, lidSet: true } })), "sentry-restart": back((n) => sentryOf(n.st).restartH, () => sentryOf(null).restartH, (v, n) => looks({ sentry: { ...sentryOf(n.st), restartH: v } }), (v) => (v ? `After ${v} hours` : "Off")),
  "sentry-restart-sleep": back((n) => sentryOf(n.st).restartSleepH, () => sentryOf(null).restartSleepH, (v, n) => looks({ sentry: { ...sentryOf(n.st), restartSleepH: v } }), (v) => (v ? `After ${v} hours` : "Off")),
};

/** Why a setting has no way back here. own: it is your own list or account, nothing came with it. does: a button or a page, there is nothing
 *  to change. kept: the Mac, the phone or another record keeps it and does not say how it came. parts: its pieces are listed one by one. */
export type Why = "own" | "does" | "kept" | "parts";
const list = (why: Why, ids: string) => Object.fromEntries(ids.split(" ").map((id) => [id, why]));
export const WHY: Record<string, Why> = {
  ...list("parts", "layout-text meetings island sleep-settings fitness"),
  ...list("own", "reminders sleep.alarms dnd calendar calendars tz-names phone-videos client-emails proton-bridge whatsapp telegram-bot reply-from-ps gmail-replies assist-ai task-api claude-widget gs-share squad-features gs-money project mweb-project vault vault-safety local-data second phone-macs invite routine-widget ignored-apps trigger-key"),
  ...list("does", "chk-test daily-reminder stand-test posture-test sleep.wake-in add-friend gs-open updates phone-updates mac-app whats-new version replay-update replay-reveal phone-lock local-backup capacity kept link-iphone mac-phone-signin mweb-install mweb-alerts phone-not-here setup tour-again tips examples phone-perms phone-usage travel-status"),
  ...list("kept", "site-rules mic airpods tab-stays middle-click afk screenrec app-name auto-approve security phone-island phone-open phone-signin mweb-stay travel-timer travel-radios travel-button"),
};

const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>, keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].every((k) => same(x[k], y[k]));
};
export interface Changed { id: string; now: string; came: string; value: unknown; back: Send }
/** This setting, if it is not as it came; null when it is, or when that is not known here. */
export function changeOf(id: string, n: Now): Changed | null {
  const b = BACK[id];
  if (!b) return null;
  const now = b.now(n), came = b.came(n);
  if (came === undefined || now === undefined || same(now, came)) return null;
  return { id, now: b.say(now as never, n), came: b.say(came as never, n), value: now, back: b.put(came as never, n) };
}
/** Undo: the value it had before, by the same road. */
export const undoOf = (c: Changed, n: Now): Send => BACK[c.id].put(c.value as never, n);
