package com.cincee.ps.gos

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/**
 * Master 1.88 Lullaby, Gate 2 round 2 (Astra 6, worker r2card): a phone whose web layer is closed still rings a non skipped
 * meeting at or after the wake time. The page's plan during the sleep keeps the schedule with quietUntil (web
 * core/meetingreminder.ts phoneSleepPlan); this phone applies the cutoff at delivery (MeetingClock.steps, quietEdge, match)
 * together with its own Lullaby state (Lullaby.meetUntil). Only the plan the page sent before the sleep exists here: no
 * page, no sync, across the wake boundary. FICTIONAL data, pure values: nothing rings, no Android in it.
 */
class MeetingSleepTest {
    private val wake = 1_796_400_000_000L
    private val min = MeetingClock.MINUTE
    private val start = wake + 30 * min   // the meeting the person did not skip, half an hour after the wake time
    private val occurrence = "mr:00000000000000a1"

    /** Exactly what the page posts for the phone while it sleeps (web tests/meeting-sleep-phone.test.ts). */
    private fun sleepPlan(quietUntil: Long = wake, events: JSONArray = JSONArray().put(JSONObject().put("id", occurrence).put("start", start).put("end", start + 30 * min).put("link", JSONObject.NULL))) =
        JSONObject().put("type", "meetingReminderPlan").put("version", 1).put("account", "account-a").put("enabled", true)
            .put("privateMode", false).put("alertMuted", false).put("soundMuted", false).put("dndUntil", 0)
            .put("idleLeadMinutes", 10).put("linkedPhoneAlarm", true).put("phoneHeadsUp", true).put("sound", true).put("volume", 0.4)
            .put("autoOpen", false).put("events", events).put("quietUntil", quietUntil)

    /** The plan as it is sealed on disk and read back after a process death or the Lullaby wake alarm (json round trip). */
    private fun sealed(m: JSONObject) = MeetingClock.parse(JSONObject(MeetingClock.parse(m)!!.json().toString()))!!

    @Test fun `the plan sealed during the sleep keeps the meeting after the wake time and its cutoff`() {
        val p = sealed(sleepPlan())
        assertEquals(wake, p.quietUntil)
        assertEquals(listOf(occurrence), p.events.map { it.id })
        // As it was (Astra 6): the page sent enabled false and no events while asleep, so the sealed plan had nothing.
        val old = sealed(sleepPlan().put("enabled", false).put("events", JSONArray()).put("quietUntil", 0))
        assertTrue(MeetingClock.steps(old, wake + 1, background = true).isEmpty())
    }

    @Test fun `asleep with no page nothing is due before the wake time, the meeting after it is scheduled`() {
        val p = sealed(sleepPlan())
        val night = wake - 3 * 3_600_000L
        val steps = MeetingClock.steps(p, night, background = true, sleepEdge = wake)
        assertTrue(steps.isNotEmpty())
        assertTrue("nothing before the wake time", steps.all { it.at >= wake })
        assertEquals(start - MeetingClock.HEADS_UP_LEAD, steps.single { it.step == MeetingClock.Step.HEADS_UP }.at)
        assertEquals(start - 10 * min + MeetingClock.CHECKPOINT_DELAY, steps.single { it.step == MeetingClock.Step.CHECKPOINT }.at)
        assertTrue("held back while asleep", p.quietEdge(night) == wake)
    }

    @Test fun `across the wake boundary with the web layer absent the heads up is delivered`() {
        val p = sealed(sleepPlan())
        // The Lullaby wake alarm: native Lullaby state says the meetings deadline passed (sleepEdge 0); the plan is the sealed one.
        val at = start - MeetingClock.HEADS_UP_LEAD
        val due = MeetingClock.steps(p, at, background = true, sleepEdge = 0).filter { it.at <= at }
        assertEquals(MeetingClock.Step.HEADS_UP, due.single().step)
        assertFalse(p.alertsOff(at))
        assertEquals(0L, p.quietEdge(at))
        // Woken just at the wake time: the checkpoint and heads up are both still ahead and kept.
        assertEquals(2, MeetingClock.steps(p, wake, background = true, sleepEdge = 0).size)
    }

    @Test fun `a meeting due right at the wake time is held to the wake time, one over before it is dropped`() {
        val soon = start - 29 * min   // starts one minute after the wake time: heads up due a minute before it
        val ended = wake - 5 * min    // inside the sleep (it was skipped, or added later): never rings afterwards
        val rows = JSONArray()
            .put(JSONObject().put("id", "mr:00000000000000b2").put("start", soon).put("end", soon + 30 * min))
            .put(JSONObject().put("id", "mr:00000000000000c3").put("start", ended).put("end", ended + 3 * min))
        val p = sealed(sleepPlan(events = rows))
        val steps = MeetingClock.steps(p, wake - 3_600_000L, background = false, sleepEdge = wake)
        assertEquals(listOf("mr:00000000000000b2"), steps.map { it.event.id })
        assertEquals(wake, steps.single().at)
    }

    @Test fun `a Mac relay ring is refused while asleep and taken after the wake time`() {
        val p = sealed(sleepPlan(quietUntil = start))   // a cutoff after the idle lead (a wake time moved late)
        val early = start - 10 * min
        val fire = MeetingClock.Fire("account-a", occurrence, start, early, early + MeetingClock.FIRE_TTL, true)
        assertNull(MeetingClock.match(p, fire, early))
        val awake = sealed(sleepPlan())
        assertEquals(MeetingClock.Step.RING, MeetingClock.match(awake, fire, early)!!.step)
    }

    @Test fun `the native Lullaby state also holds the schedule when the plan has no cutoff`() {
        val p = sealed(sleepPlan(quietUntil = 0))
        val steps = MeetingClock.steps(p, wake - 3_600_000L, background = true, sleepEdge = start - 5 * min)
        assertTrue(steps.all { it.at >= start - 5 * min })
        assertEquals(listOf(MeetingClock.Step.HEADS_UP), steps.map { it.step })   // the checkpoint's window closed by then
    }

    @Test fun `a cutoff more than a day ahead is not a real sleep and is ignored`() {
        val now = wake - 3_600_000L
        val p = sealed(sleepPlan(quietUntil = now + 3 * 86_400_000L))
        assertEquals(0L, p.quietEdge(now))
        assertEquals(0L, sealed(sleepPlan(quietUntil = -5)).quietUntil)
    }

    @Test fun `Lullaby gives the meeting deadline only while it is open`() {
        val s = LullState("night", "mac", wake, wake + LullClock.NIGHT_GRACE, false)
        assertEquals(wake, LullClock.meetUntil(s, wake - 1))
        assertEquals(0L, LullClock.meetUntil(s, wake))
        assertEquals(0L, LullClock.meetUntil(null, wake - 1))
        assertEquals(wake, LullClock.meetUntil(LullState("quiet", "phone", wake, wake, false), wake - 60_000))
    }
}
