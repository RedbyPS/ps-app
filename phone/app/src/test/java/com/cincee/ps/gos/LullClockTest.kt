package com.cincee.ps.gos

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Master 1.88 Lullaby on the phone (Lullaby.kt): FICTIONAL times, a sleep from 23:00 to 07:00 Dubai (19:00 to 03:00 UTC). */
class LullClockTest {
    private val bed = java.time.Instant.parse("2026-12-11T19:00:00Z").toEpochMilli()
    private val wake = java.time.Instant.parse("2026-12-12T03:00:00Z").toEpochMilli()
    private val h = 3_600_000L
    private fun lull(mode: String = "quiet", until: String = "2026-12-12T03:00:00.000Z", from: String = "phone") =
        JSONObject().put("v", 1).put("mode", mode).put("until", until).put("ai", false).put("skip", JSONArray().put("k1")).put("from", from)
    private fun apply(l: JSONObject?, wakeAt: Long? = wake, alarms: Boolean = true) = JSONObject().put("type", "lull:apply")
        .put("lull", l ?: JSONObject.NULL).put("wakeAt", wakeAt ?: JSONObject.NULL).put("alarms", alarms)

    // ---------- the message ----------
    @Test fun aSleepIsOpenFromTheMessageUntilItsWakeTime() {
        val s = LullClock.parse(apply(lull()), bed)!!
        assertEquals(wake, s.end); assertEquals(wake, s.until); assertEquals("quiet", s.mode); assertEquals("phone", s.from); assertTrue(s.alarms)
        assertTrue(LullClock.open(s, bed)); assertTrue(LullClock.open(s, wake - 1))
        assertFalse(LullClock.open(s, wake)); assertFalse(LullClock.open(s, wake + h))
    }

    @Test fun aNightLightSleepNobodyEndedStaysOpenFourHoursPastItsWakeTime() {
        // As the web's lullOpen: Night light waits for Wake up (the page's null) up to 4 h past the wake time.
        val s = LullClock.parse(apply(lull(mode = "night")), bed)!!
        assertEquals(wake + 4 * h, s.end)
        assertTrue(LullClock.open(s, wake + 4 * h - 1)); assertFalse(LullClock.open(s, wake + 4 * h))
        assertEquals(4 * h, LullClock.NIGHT_GRACE)
        // Wake up pressed: the page sends lull null, which is no sleep at once.
        assertNull(LullClock.parse(apply(null, null), wake + 60_000))
    }

    @Test fun nightLightNobodyWokeFromMeetingRemindersBackAtTheWakeTimeOtherAlertsFourHoursLater() {
        // Coordinator ruling (Gate 2 Astra 9, Fable 4), the page's numbers (core/lullaby.ts lullMeetUntil, lullAlertsUntil).
        val s = LullClock.parse(apply(lull(mode = "night")), bed)!!
        assertTrue(LullClock.meetOpen(s, wake - 1)); assertFalse(LullClock.meetOpen(s, wake))   // before: quiet until wake + 4 h
        assertTrue(LullClock.open(s, wake)); assertTrue(LullClock.open(s, wake + 4 * h - 1)); assertFalse(LullClock.open(s, wake + 4 * h))
        // A wake time moved earlier for a meeting answered No: the reminders come back at that time.
        val moved = LullClock.parse(apply(lull(mode = "night"), wake - h), bed)!!
        assertFalse(LullClock.meetOpen(moved, wake - h)); assertTrue(LullClock.open(moved, wake))
        // settle wakes at the wake time first, then at the end.
        assertEquals(wake, LullClock.nextEdge(s, bed)); assertEquals(wake + 4 * h, LullClock.nextEdge(s, wake))
    }

    @Test fun aQuietSleepEndsAtItsWakeTimeForEverything() {
        val s = LullClock.parse(apply(lull()), bed)!!
        assertTrue(LullClock.meetOpen(s, wake - 1)); assertFalse(LullClock.meetOpen(s, wake)); assertFalse(LullClock.open(s, wake))
        assertEquals(wake, LullClock.nextEdge(s, bed)); assertEquals(wake, LullClock.nextEdge(s, wake))
        assertFalse(LullClock.meetOpen(null, bed))
    }

    @Test fun settleBringsTheMeetingRemindersBackAtTheirOwnEdge() {
        val s = src("Lullaby.kt")
        assertTrue(s.contains("if (turn == LullClock.Turn.NONE && meetTurn == LullClock.Turn.RESUME) {"))
        assertTrue(s.contains("if (open) arm(c, LullClock.nextEdge(s!!, now)) else disarm(c)"))
    }

    @Test fun lullNullIsNoSleep() {
        assertNull(LullClock.parse(apply(null), bed))
        assertNull(LullClock.parse(JSONObject().put("type", "lull:apply"), bed))
        assertFalse(LullClock.open(null, bed))
    }

    @Test fun wakeAtWinsAndUntilIsTheFallback() {
        // The page moved the wake time (a meeting answered No): wakeAt is the end.
        assertEquals(wake - h, LullClock.parse(apply(lull(), wake - h), bed)!!.end)
        // No wakeAt (null or absent): the lull's own until.
        assertEquals(wake, LullClock.parse(apply(lull(), null), bed)!!.end)
        assertEquals(wake, LullClock.parse(JSONObject().put("lull", lull()), bed)!!.end)
        // An until with an offset reads the same moment.
        assertEquals(wake, LullClock.parse(apply(lull(until = "2026-12-12T07:00:00+04:00"), null), bed)!!.end)
    }

    @Test fun aSleepWithNoEndOrOneDaysAwayKeepsNothingQuiet() {
        // A bad value must never keep Master quiet for days: no end, or an end more than 26 h away, is no sleep.
        assertNull(LullClock.parse(apply(lull(until = "tomorrow"), null), bed))
        assertNull(LullClock.parse(apply(lull(until = ""), 0), bed))
        assertNull(LullClock.parse(apply(lull(), bed + 27 * h), bed))
        assertEquals(bed + 25 * h, LullClock.parse(apply(lull(), bed + 25 * h), bed)!!.end)
        // The 26 h check is on the wake time; Night light's 4 h after it is added on top.
        assertEquals(bed + 29 * h, LullClock.parse(apply(lull(mode = "night"), bed + 25 * h), bed)!!.end)
    }

    @Test fun unknownModesAndPlacesFallBackAndUnknownFieldsAreHarmless() {
        val l = lull(mode = "space", from = "watch").put("future", JSONObject().put("x", 1)).put("v", 2)
        val s = LullClock.parse(apply(l), bed)!!
        assertEquals("quiet", s.mode); assertEquals("web", s.from); assertEquals(wake, s.end)
        assertEquals("night", LullClock.parse(apply(lull(mode = "night", from = "mac")), bed)!!.mode)
    }

    @Test fun theSameMessageGivesTheSameKeptTextSoTheMinuteResendWritesNothing() {
        // Lullaby.apply writes only when the kept text changes; the page sends the same message every minute.
        val a = LullClock.parse(apply(lull()), bed)!!.json().toString()
        val b = LullClock.parse(apply(lull()), bed + 60_000)!!.json().toString()
        assertEquals(a, b)
        // Only what the phone needs is kept: no meeting keys, no AI answer.
        val kept = JSONObject(a)
        assertFalse(kept.has("skip")); assertFalse(kept.has("ai"))
        assertEquals(LullClock.parse(apply(lull()), bed), LullState.parse(a))
    }

    @Test fun keptStateSurvivesARestartAndBadTextIsNoSleep() {
        val s = LullClock.parse(apply(lull(mode = "night")), bed)!!
        assertEquals(s, LullState.parse(s.json().toString()))
        assertNull(LullState.parse(null)); assertNull(LullState.parse("{")); assertNull(LullState.parse("{\"end\":0}"))
    }

    // ---------- hush and resume ----------
    @Test fun settleHushesOnceAndResumesOnce() {
        assertEquals(LullClock.Turn.HUSH, LullClock.turn(open = true, hushed = false))
        assertEquals(LullClock.Turn.NONE, LullClock.turn(open = true, hushed = true))      // the minute resend, a restart mid sleep
        assertEquals(LullClock.Turn.RESUME, LullClock.turn(open = false, hushed = true))   // wake time, Wake up, or a reboot after it
        assertEquals(LullClock.Turn.NONE, LullClock.turn(open = false, hushed = false))
    }

    @Test fun aRebootPastTheWakeTimeResumes() {
        // Kept state from before the reboot, read back after it: past its end it is no longer open, and hushed was true.
        val kept = LullClock.parse(apply(lull()), bed)!!.json().toString()
        val after = LullState.parse(kept)
        assertTrue(LullClock.open(after, wake - 5 * 60_000))
        assertEquals(LullClock.Turn.RESUME, LullClock.turn(LullClock.open(after, wake + 5 * 60_000), hushed = true))
    }

    // ---------- the gym ring (D4, D4b) ----------
    private val day = "2026-12-12"
    private val gym = java.time.Instant.parse("2026-12-12T02:30:00Z").toEpochMilli()   // 06:30 Dubai, inside the sleep
    private fun plan(acked: List<String> = emptyList(), on: Boolean = true, at: Long = gym) = GymClock.from(JSONObject()
        .put("on", on).put("time", "06:30").put("items", JSONArray().put(JSONObject().put("day", day).put("at", at)))
        .put("acked", JSONArray(acked)).put("before", JSONArray(listOf(120, 60, 30, 10))).put("ring", 16).put("grace", 120_000)
        .put("alarms", JSONArray()
            .put(JSONObject().put("id", "wake1").put("day", day).put("at", gym).put("title", "Alarm"))
            .put(JSONObject().put("id", "p0123456789a").put("day", day).put("at", gym).put("one", true).put("word", "yes"))))

    @Test fun theGymRingAndPriorityOneAreQuietButSettingsAlarmsRing() {
        assertTrue(LullClock.hushesRing(GymClock.GYM))
        assertTrue(LullClock.hushesRing(GymClock.PRIORITY_BATCH))
        assertFalse(LullClock.hushesRing("a:wake1"))
        val p = plan()
        assertFalse(LullClock.hushesAlarm(p.alarms.single { it.id == "wake1" }))
        assertTrue(LullClock.hushesAlarm(p.alarms.single { it.id == "p0123456789a" }))
    }

    @Test fun theGymRingInsideTheSleepIsDueAndUsedUpSoItNeverRingsLate() {
        // Gym.settle marks every step due in the sleep as fired (and skips it); the ring is not due again after waking.
        val p = plan()
        val ringAt = gym - 16 * 60_000
        val due = GymClock.dueNow(p, ringAt + 1000, emptySet())
        assertEquals(listOf(true), due.map { it.ring })
        val fired = due.map { it.id }.toSet()
        assertTrue(GymClock.dueNow(p, ringAt + 2000, fired).isEmpty())
        assertTrue(GymClock.dueNow(p, wake, fired).none { it.ring })
    }

    @Test fun theMissedNoticeAfterWakingOnlyWhenStillWanted() {
        assertTrue(LullClock.missedAfter(plan(), day, gym, emptySet()))
        assertFalse(LullClock.missedAfter(plan(acked = listOf(day)), day, gym, emptySet()))   // Yes on the Mac in the night
        assertFalse(LullClock.missedAfter(plan(), day, gym, setOf(day)))                       // Yes on this phone
        assertFalse(LullClock.missedAfter(plan(on = false), day, gym, emptySet()))             // the gym switched off
        assertFalse(LullClock.missedAfter(plan(at = gym + h), day, gym, emptySet()))           // the gym time moved
        assertFalse(LullClock.missedAfter(null, day, gym, emptySet()))
    }

    // ---------- the wiring (source checks) ----------
    private fun src(n: String) = File("src/main/java/com/cincee/ps/gos/$n").readText()

    @Test fun thePageMessageReachesLullabyOnTheBridgeThread() {
        assertTrue(src("WebHost.kt").contains("\"lull:apply\" -> Lullaby.apply(c, m)"))
        // Not on the main thread: settling reads the sealed meeting plan (Keystore).
        assertFalse(BridgeRoutes.MAIN.contains("lull:apply"))
        assertEquals(On.BRIDGE, BridgeRoutes.of("lull:apply"))
        assertTrue(File("src/main/AndroidManifest.xml").readText().contains("android:name=\".LullAlarm\""))
        assertTrue(src("Receivers.kt").contains("Lullaby.restore(app)"))
        assertTrue(src("GosApp.kt").contains("Lullaby.restore(app)"))
    }

    @Test fun everyMasterAlertAsksTheGateAndTheWakeAlarmsDoNot() {
        assertTrue(src("Notifier.kt").contains("if (Lullaby.quiet(c)) return"))
        assertTrue(src("MeetingReminders.kt").contains("!Lullaby.meetQuiet(c, now)"))   // Gate 2 ruling: until the wake time
        assertFalse(src("MeetingReminders.kt").contains("!Lullaby.quiet(c, now)"))
        assertTrue(src("Gym.kt").contains("val hush = Lullaby.quiet(c, now)"))
        assertTrue(src("Remind.kt").contains("val hush = Lullaby.quiet(c, now)"))
        assertTrue(src("DayEnd.kt").contains("Lullaby.quiet(c, now)"))
        assertTrue(src("Soundboard.kt").contains("Lullaby.quiet(c, now)"))
        // Sleep mode's own alarms (ringAlways, the once alarm, the Night light timer) never ask it.
        assertFalse(src("Sleep.kt").contains("Lullaby")); assertFalse(src("SleepClock.kt").contains("Lullaby"))
    }

    @Test fun masterOnlySilencesItselfNeverASystemSetting() {
        val s = src("Lullaby.kt")
        for (bad in listOf("setInterruptionFilter", "setRingerMode", "AudioManager", "setStreamVolume", "adjustStreamVolume",
                "setNotificationPolicy", "Settings.System", "Settings.Global", "ACCESS_NOTIFICATION_POLICY")) assertFalse(bad, s.contains(bad))
        assertFalse(File("src/main/AndroidManifest.xml").readText().contains("ACCESS_NOTIFICATION_POLICY"))
    }

    @Test fun noLongDashesInTheNewCode() {
        val all = src("Lullaby.kt") + File("src/test/java/com/cincee/ps/gos/LullClockTest.kt").readText()
        assertFalse(Regex("[\\u2013\\u2014]").containsMatchIn(all))
    }
}
