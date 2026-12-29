package com.cincee.ps.gos

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/**
 * Master 1.88 Lullaby, Gate 2 round 3 (Astra 3, worker r3dnd): a closed GrapheneOS page must not suppress an allowed meeting
 * after the wake time because of the kept Do Not Disturb message. The person's Do Not Disturb stays on (no end) with
 * meetings, phone notifications and sounds let through, and a Night light sleep is open. This phone keeps two things from
 * the page before it closes: the meeting plan (sealed) and the Do Not Disturb message (prefs). Both are exactly what the page
 * sends (web tests/lull-dnd-native.test.ts PHONE_DND, core/meetingreminder.ts phoneSleepPlan). Then no page, no sync, across
 * the wake boundary: only this phone's own Lullaby state and the clock. FICTIONAL data, pure values: nothing rings.
 */
class MeetingDndTest {
    private val wake = 1_796_400_000_000L
    private val min = MeetingClock.MINUTE
    private val hour = 60 * min
    private val start = wake + 30 * min   // the meeting the person did not skip, half an hour after the wake time
    private val occurrence = "mr:00000000000000a1"

    /** The page's Do Not Disturb message for this case, as it is kept in prefs (the same text as the web test). */
    private val phoneDnd = """{"on":true,"until":0,"mute":{"chats":true,"mail":true,"leads":true,"meetings":false,"gsquad":true,"island":true,"sounds":false,"vault":true,"system":true,"followup":true,"phone":false}}"""
    /** As it was on the release tip: the sleep was written into the kept message (meetings and sounds muted, no end). */
    private val mixedDnd = """{"on":true,"until":0,"mute":{"chats":true,"mail":true,"leads":true,"meetings":true,"gsquad":true,"island":true,"sounds":true,"vault":true,"system":true,"followup":true,"phone":true}}"""

    /** The plan the page posts for the phone while it sleeps, with the person's Do Not Disturb letting meetings through. */
    private fun sleepPlan() = JSONObject().put("type", "meetingReminderPlan").put("version", 1).put("account", "account-a").put("enabled", true)
        .put("privateMode", false).put("alertMuted", false).put("soundMuted", false).put("dndUntil", 0)
        .put("idleLeadMinutes", 10).put("linkedPhoneAlarm", true).put("phoneHeadsUp", true).put("sound", true).put("volume", 0.4)
        .put("autoOpen", false).put("quietUntil", wake)
        .put("events", JSONArray().put(JSONObject().put("id", occurrence).put("start", start).put("end", start + 30 * min).put("link", JSONObject.NULL)))

    /** MeetingReminders.alertAllowed with no Android in it: the plan and kept message (MeetingGate), then this phone's own
     *  Lullaby gate (Lullaby.meetQuiet is LullClock.meetOpen of the kept state). The source check below keeps them the same. */
    private fun allowed(p: MeetingClock.Plan?, dnd: JSONObject?, s: LullState?, now: Long) = MeetingGate.alertAllowed(p, dnd, now) && !LullClock.meetOpen(s, now)

    /** The plan as sealed on disk and read back after a process death or the Lullaby wake alarm. */
    private fun sealed(m: JSONObject) = MeetingClock.parse(JSONObject(MeetingClock.parse(m)!!.json().toString()))!!
    /** The kept message as Dnd.state reads it back from prefs. */
    private fun kept(text: String) = JSONObject(JSONObject(text).toString())
    /** This phone's Lullaby state from the page's lull:apply for a Night light sleep, as Lullaby.state reads it back. */
    private fun lull(now: Long) = LullState.parse(LullClock.parse(JSONObject().put("type", "lull:apply")
        .put("lull", JSONObject().put("mode", "night").put("from", "phone").put("until", java.time.Instant.ofEpochMilli(wake).toString()))
        .put("wakeAt", wake).put("alarms", false), now)!!.json().toString())

    @Test fun `Astra 3 as it was, the kept message with the sleep in it suppresses the allowed meeting after the wake time`() {
        val p = sealed(sleepPlan())
        val s = lull(wake - 3 * hour)
        val headsUp = start - MeetingClock.HEADS_UP_LEAD
        assertFalse("past the wake time the plan and Lullaby both let it through", LullClock.meetOpen(s, headsUp) || p.quietEdge(headsUp) != 0L)
        assertFalse("but the mixed message held it, with no end", allowed(p, kept(mixedDnd), s, headsUp))
        assertFalse(allowed(p, kept(mixedDnd), s, wake + 30 * 24 * hour))
    }

    @Test fun `with the page closed across the wake time the allowed meeting is delivered, with sound`() {
        val p = sealed(sleepPlan())
        val dnd = kept(phoneDnd)
        val s = lull(wake - 3 * hour)
        // Asleep: held by the plan's cutoff and by this phone's own Lullaby gate, not by the Do Not Disturb message.
        val night = wake - 2 * hour
        assertFalse(allowed(p, dnd, s, night))
        assertFalse(Dnd.rule(dnd, "meetings", night))
        assertTrue(LullClock.meetOpen(s, night))
        // The schedule armed while asleep: nothing before the wake time, the heads up after it.
        val steps = MeetingClock.steps(p, night, background = true, sleepEdge = LullClock.meetUntil(s, night))
        assertTrue(steps.all { it.at >= wake })
        val headsUp = start - MeetingClock.HEADS_UP_LEAD
        assertEquals(headsUp, steps.single { it.step == MeetingClock.Step.HEADS_UP }.at)
        // The heads up alarm fires after the wake time, with no page: due, allowed and not silent.
        val due = MeetingClock.steps(p, headsUp, background = true, sleepEdge = LullClock.meetUntil(s, headsUp)).filter { it.at <= headsUp }
        assertEquals(MeetingClock.Step.HEADS_UP, due.single().step)
        assertTrue(allowed(p, dnd, s, headsUp))
        assertFalse(MeetingGate.soundOff(p, dnd, headsUp))
        // Right at the wake time already.
        assertTrue(allowed(p, dnd, s, wake))
    }

    @Test fun `the other Master alerts keep the Night light hold in their own gate, the Do Not Disturb message stays the person's`() {
        val dnd = kept(phoneDnd)
        val s = lull(wake - 3 * hour)
        val later = wake + hour
        assertTrue("Notifier.card's Lullaby gate: still quiet 4 h after a Night light wake time", LullClock.open(s, later))
        assertFalse(LullClock.open(s, wake + LullClock.NIGHT_GRACE))
        assertFalse(Dnd.rule(dnd, "phone", later))
        assertTrue("what the person did not let through stays muted", Dnd.rule(dnd, "mail", later))
        assertTrue(Dnd.rule(dnd, "mail", wake + 30 * 24 * hour))
    }

    @Test fun `the person's own Do Not Disturb that mutes meetings still holds them after the wake time`() {
        val p = sealed(sleepPlan().put("alertMuted", true))
        val own = kept(phoneDnd.replace("\"meetings\":false", "\"meetings\":true"))
        val s = lull(wake - 3 * hour)
        val headsUp = start - MeetingClock.HEADS_UP_LEAD
        assertFalse(allowed(p, own, s, headsUp))
        assertFalse(allowed(sealed(sleepPlan()), own, s, headsUp))
        // One that ends before the meeting lets it through after its end.
        val ends = kept(phoneDnd.replace("\"until\":0", "\"until\":${wake + 10 * min}").replace("\"meetings\":false", "\"meetings\":true"))
        assertTrue(allowed(sealed(sleepPlan()), ends, s, headsUp))
    }

    @Test fun `no Do Not Disturb, no message, no plan`() {
        val p = sealed(sleepPlan())
        val s = lull(wake - 3 * hour)
        val headsUp = start - MeetingClock.HEADS_UP_LEAD
        assertTrue(allowed(p, null, s, headsUp))
        assertTrue(allowed(p, JSONObject(), null, headsUp))
        assertFalse(Dnd.rule(JSONObject("""{"on":false,"until":0,"mute":{"meetings":true}}"""), "meetings", headsUp))
        assertFalse(allowed(null, kept(phoneDnd), s, headsUp))
        assertTrue(MeetingGate.soundOff(null, null, headsUp))
    }

    @Test fun `the delivery gate is wired as tested, and the sleep stays out of the kept message's rule`() {
        val f = java.io.File("src/main/java/com/cincee/ps/gos/MeetingReminders.kt").readText()
        assertTrue(f.contains("MeetingGate.alertAllowed(plan, Dnd.state(c), now) &&\n        !Lullaby.meetQuiet(c, now) && c.getSystemService(NotificationManager::class.java).areNotificationsEnabled()"))
        assertTrue(f.contains("private fun soundOff(c: Context, now: Long) = MeetingGate.soundOff(plan, Dnd.state(c), now)"))
        val n = java.io.File("src/main/java/com/cincee/ps/gos/Notifier.kt").readText()
        val rule = n.substring(n.indexOf("fun rule(st: JSONObject?"), n.indexOf("\n    }", n.indexOf("fun rule(st: JSONObject?")))
        assertFalse(rule.contains("Lull"))
        assertTrue(n.contains("fun mutes(c: Context, kind: String, now: Long = System.currentTimeMillis()): Boolean = rule(state(c), kind, now)"))
    }
}
