package com.cincee.ps.gos

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MeetingClockTest {
    private val start = 1_796_400_000_000L
    private val early = start - 10 * MeetingClock.MINUTE
    private val occurrence = "mr:0020f9876db80ff1"
    private val link = "https://meet.google.com/abc-abcd-abc"
    private val event = MeetingClock.Event("account-a", occurrence, start, start + 3600_000, link)
    private val plan = MeetingClock.Plan("account-a", true, true, true, false, false, false, true, 0, 600_000, listOf(event))
    private val fire = MeetingClock.Fire("account-a", occurrence, start, early, early + 120_000, true)

    @Test fun `calendar timers only schedule a checkpoint and optional heads up`() {
        val before = early - 120_000
        val planned = MeetingClock.steps(plan, before, background = true)
        assertEquals(listOf(MeetingClock.Step.CHECKPOINT, MeetingClock.Step.HEADS_UP), planned.map { it.step })
        assertEquals(listOf(early + 45_000, start - 120_000), planned.map { it.at })
        assertEquals(listOf(MeetingClock.Step.HEADS_UP), MeetingClock.steps(plan, before, background = false).map { it.step })
        assertTrue(MeetingClock.steps(plan.copy(linked = false, headsUp = false), before, true).isEmpty())
        assertTrue(MeetingClock.steps(plan.copy(enabled = false), before, true).isEmpty())
    }

    @Test fun `boot catchup allows only useful windows and respects muted occurrence time`() {
        assertEquals(2, MeetingClock.steps(plan, early + 70_000, true).size)
        assertEquals(MeetingClock.Step.HEADS_UP, MeetingClock.steps(plan, early + 75_000, true).single().step)
        assertEquals(MeetingClock.Step.HEADS_UP, MeetingClock.steps(plan, start - 1000, false).single().step)
        assertTrue(MeetingClock.steps(plan, start, true).isEmpty())
        assertTrue(MeetingClock.steps(plan.copy(alertMuted = true), early, true).isEmpty())
        val dnd = plan.copy(alertMuted = true, dndUntil = start - 130_000)
        assertEquals(MeetingClock.Step.HEADS_UP, MeetingClock.steps(dnd, early, true).single().step)
        assertEquals(MeetingClock.Step.HEADS_UP, MeetingClock.steps(plan.copy(privateMode = true), early, true).single().step)
    }

    @Test fun `only an actual matched fire within its exact window can ring`() {
        assertEquals(MeetingClock.Step.RING, MeetingClock.match(plan, fire, early)!!.step)
        assertEquals(MeetingClock.Step.RING, MeetingClock.match(plan, fire.copy(discreet = false), early)!!.step)
        assertNull(MeetingClock.match(plan, fire, early + 120_000))
        assertNull(MeetingClock.match(plan, fire, early - 10_001))
        assertNull(MeetingClock.match(plan, fire.copy(expiresAt = early + 120_001), early))
        assertNull(MeetingClock.match(plan, fire.copy(firedAt = early - 1001, expiresAt = early + 118_999), early))
        assertNull(MeetingClock.match(plan, fire.copy(account = "account-b"), early))
        assertNull(MeetingClock.match(plan, fire.copy(start = start + 60_000), early))
        assertNull(MeetingClock.match(plan.copy(events = emptyList()), fire, early))
        assertNull(MeetingClock.match(plan.copy(privateMode = true), fire, early))
        assertNull(MeetingClock.match(plan.copy(alertMuted = true), fire, early))
        assertNull(MeetingClock.match(plan.copy(linked = false), fire, early))
    }

    @Test fun `reschedule creates a new identity and cancellation deletes current notification membership`() {
        val moved = event.copy(start = start + 60_000)
        assertNotEquals(moved.key, event.key)
        assertNotEquals(event.copy(account = "account-b").key, event.key)
        assertEquals(event, MeetingClock.keeps(plan, MeetingClock.Step.RING, event.key, early))
        assertNull(MeetingClock.keeps(plan.copy(events = listOf(moved)), MeetingClock.Step.RING, event.key, early))
        assertNull(MeetingClock.keeps(plan.copy(headsUp = false), MeetingClock.Step.HEADS_UP, event.key, early))
    }

    @Test fun `Mac retries can start until the exclusive two minute fire deadline`() {
        val deadline = early + 120_000
        val last = fire.copy(firedAt = deadline - 1, expiresAt = deadline - 1 + 120_000)
        assertNotNull(MeetingClock.match(plan, last, last.firedAt))
        assertNotNull(MeetingClock.match(plan, last, last.expiresAt - 1))
        assertNull(MeetingClock.match(plan, last, last.expiresAt))
        for (at in listOf(deadline, deadline + 1)) {
            assertNull(MeetingClock.match(plan, fire.copy(firedAt = at, expiresAt = at + 120_000), at))
        }

        val shortLead = plan.copy(lead = 3 * MeetingClock.MINUTE)
        val headsUpAt = start - 120_000
        val beforeHeadsUp = fire.copy(firedAt = headsUpAt - 1, expiresAt = headsUpAt)
        assertNotNull(MeetingClock.match(shortLead, beforeHeadsUp, beforeHeadsUp.firedAt))
        assertNull(MeetingClock.match(shortLead, beforeHeadsUp, headsUpAt))
        assertNull(MeetingClock.match(shortLead, beforeHeadsUp.copy(firedAt = headsUpAt), headsUpAt))
    }

    @Test fun `dismissal matches account and occurrence, including before a pending fire`() {
        val raw = MeetingClock.Dismissal(plan.account, occurrence, start, early - 1000).json()
        val ack = MeetingClock.parseDismissal(raw, early)!!
        assertTrue(MeetingClock.matchesDismissal(plan, ack))
        assertEquals(event.key, ack.key)
        assertFalse(MeetingClock.matchesDismissal(plan, ack.copy(account = "account-b")))
        assertFalse(MeetingClock.matchesDismissal(plan, ack.copy(start = start + 60_000)))
        assertNull(MeetingClock.parseDismissal(raw, start + 120_000))
        assertNull(MeetingClock.parseDismissal(raw.put("dismissedAt", early + 10_001), early))
    }

    @Test fun `bridge round trips the authorized data and strips private display fields`() {
        val row = event.json().put("title", "Private title")
        val wire = plan.json().put("events", JSONArray(listOf(row, row, JSONObject())))
        assertEquals(plan, MeetingClock.parse(wire))
        assertFalse(MeetingClock.parse(wire)!!.json().toString().contains("Private title"))
        assertNull(MeetingClock.parse(wire.put("privateMode", true))!!.events.single().link)
        assertNull(MeetingClock.parse(wire.put("account", JSONObject.NULL)))
        assertNull(MeetingClock.parseFire(JSONObject().put("version", 1).put("id", occurrence)))
    }

    @Test fun `link actions accept only explicit safe HTTPS and independent sound gates stay muted`() {
        assertEquals(link, MeetingClock.link(link))
        assertEquals("https://video.example.com/room", MeetingClock.link("https://video.example.com/room"))
        for (uri in listOf("intent://meeting", "javascript:alert(1)", "http://meet.google.com/room", "https://person12@meet.google.com/room",
            "https://meet.google.com./room", "https://meet.google.com/room\n", "https://meet.google.com\\@example.org")) assertNull(uri, MeetingClock.link(uri))
        assertTrue(plan.copy(audioEnabled = false).soundsOff(early))
        val dndEnd = plan.copy(soundMuted = true, dndUntil = early + 1000)
        assertTrue(dndEnd.soundsOff(early)); assertFalse(dndEnd.soundsOff(early + 1000))
    }

    @Test fun `unlocked nonowner is distinct from a locked owner vault`() {
        assertEquals(MeetingClock.VaultAccess.LOCKED, MeetingClock.vaultAccess(unlocked = false, owner = false))
        assertEquals(MeetingClock.VaultAccess.LOCKED, MeetingClock.vaultAccess(unlocked = false, owner = true))
        assertEquals(MeetingClock.VaultAccess.NON_OWNER, MeetingClock.vaultAccess(unlocked = true, owner = false))
        assertEquals(MeetingClock.VaultAccess.OWNER, MeetingClock.vaultAccess(unlocked = true, owner = true))
    }

    @Test fun `rendered card can reveal details only in the focused unlocked owner session`() {
        val owner = MeetingClock.DisplayAccess(plan.account, linksUnlocked = true)
        assertTrue(owner.allows(plan.account))
        assertFalse(owner.allows("account-b"))
        assertFalse(owner.copy(linksUnlocked = false).allows(plan.account))
        assertFalse(MeetingClock.DisplayAccess().allows(plan.account))
        assertTrue(MeetingClock.showDetails(focused = true, screenOn = true, keyguardLocked = false, authorized = true))
        assertFalse(MeetingClock.showDetails(focused = false, screenOn = true, keyguardLocked = false, authorized = true))
        assertFalse(MeetingClock.showDetails(focused = true, screenOn = false, keyguardLocked = false, authorized = true))
        assertFalse(MeetingClock.showDetails(focused = true, screenOn = true, keyguardLocked = true, authorized = true))
        assertFalse(MeetingClock.showDetails(focused = true, screenOn = true, keyguardLocked = false, authorized = false))
    }
}
