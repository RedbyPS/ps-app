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

    // Master 1.90: a deliberate Dismiss on the phone's own heads-up reaches the Mac like the linked alarm's.
    private val series = "mr:00000000000000a1"
    private val nextDay = MeetingClock.Event("account-a", "mr:00000000000000a2", start + 86_400_000, start + 86_400_000 + 1_800_000, null)
    private val sameTitle = MeetingClock.Event("account-a", "mr:00000000000000b1", start, start + 1_800_000, link)

    @Test fun `only a deliberate Dismiss on the alarm or the heads-up syncs, with or without linked phones`() {
        assertTrue(MeetingClock.syncsDismissal(MeetingClock.Step.RING))
        assertTrue(MeetingClock.syncsDismissal(MeetingClock.Step.HEADS_UP))
        assertFalse(MeetingClock.syncsDismissal(MeetingClock.Step.CHECKPOINT))
        // The heads-up is still planned with linked phones off; its Dismiss is not gated on that setting (decision D1).
        val unlinked = plan.copy(linked = false)
        val due = MeetingClock.steps(unlinked, start - 3 * MeetingClock.MINUTE, background = true).single()
        assertEquals(MeetingClock.Step.HEADS_UP, due.step)
        assertTrue(MeetingClock.syncsDismissal(due.step))
    }

    @Test fun `heads-up dismissal carries the same occurrence identity as the alarm's`() {
        val headsUp = MeetingClock.steps(plan, early - 120_000, background = true).first { it.step == MeetingClock.Step.HEADS_UP }
        val ring = MeetingClock.match(plan, fire, early)!!
        assertEquals(ring.event, headsUp.event)
        val at = headsUp.at + 5_000
        val ack = MeetingClock.parseDismissal(MeetingClock.Dismissal(headsUp.event.account, headsUp.event.id, headsUp.event.start, at).json(), at)!!
        assertEquals(headsUp.event.key, ack.key)
        assertEquals(ring.event.key, ack.key)
        assertTrue(MeetingClock.matchesDismissal(plan, ack))
        // Exactly the fields the page and the Mac read, nothing new: an older Mac or page handles it.
        assertEquals(setOf("version", "account", "id", "start", "dismissedAt"), ack.json().keys().asSequence().toSet())
    }

    @Test fun `a heads-up dismissal never matches another occurrence of the series or a same title meeting`() {
        val today = MeetingClock.Event("account-a", series, start, start + 1_800_000, null)
        val twoMeetings = plan.copy(events = listOf(today, sameTitle, nextDay))
        val at = start - 60_000
        val ack = MeetingClock.parseDismissal(MeetingClock.Dismissal("account-a", series, start, at).json(), at)!!
        assertTrue(MeetingClock.matchesDismissal(twoMeetings, ack))
        assertEquals(today.key, ack.key)
        assertNotEquals(sameTitle.key, ack.key)
        assertNotEquals(nextDay.key, ack.key)
        // The same series id at the next occurrence's start is a different occurrence.
        assertNotEquals(today.copy(start = nextDay.start).key, ack.key)
        assertFalse(MeetingClock.matchesDismissal(plan.copy(events = listOf(sameTitle, nextDay)), ack))
        assertFalse(MeetingClock.matchesDismissal(twoMeetings.copy(account = "account-b"), ack))
        // Stale after start plus two minutes, and refused if stamped in the future.
        assertNull(MeetingClock.parseDismissal(ack.json(), start + 120_000))
        assertNull(MeetingClock.parseDismissal(ack.json().put("dismissedAt", at + 10_001), at))
    }

    @Test fun `the Dismiss button's receiver extra names only its own step and occurrence`() {
        val extra = MeetingClock.dismissExtra(MeetingClock.Step.HEADS_UP, event.key)
        assertEquals(MeetingClock.Step.HEADS_UP to event.key, MeetingClock.parseDismissExtra(extra))
        assertEquals(MeetingClock.Step.RING to event.key, MeetingClock.parseDismissExtra(MeetingClock.dismissExtra(MeetingClock.Step.RING, event.key)))
        // A scheduled step check is never read as a dismissal, and a dismissal is never read as a step check.
        for (step in MeetingClock.Step.entries) assertNull(MeetingClock.parseDismissExtra(step.name))
        assertFalse(MeetingClock.Step.entries.any { it.name == extra })
        assertNull(MeetingClock.parseDismissExtra(null))
        assertNull(MeetingClock.parseDismissExtra(MeetingClock.dismissExtra(MeetingClock.Step.CHECKPOINT, event.key)))
        assertNull(MeetingClock.parseDismissExtra(MeetingClock.dismissExtra(MeetingClock.Step.HEADS_UP, event.key.dropLast(1))))
        assertNull(MeetingClock.parseDismissExtra(MeetingClock.dismissExtra(MeetingClock.Step.HEADS_UP, event.key.uppercase())))
        assertNull(MeetingClock.parseDismissExtra("dismiss:HEADS_UP:" + "g".repeat(32)))
    }

    @Test fun `heads-up Dismiss is a broadcast with no unlock, and swipes, taps, Join and Copy stay local`() {
        val src = java.io.File(listOf("src/main/java/com/cincee/ps/gos", "app/src/main/java/com/cincee/ps/gos")
            .first { java.io.File(it).exists() }, "MeetingReminders.kt").readText()
        val dismissIntent = src.substringAfter("private fun dismissIntent").substringBefore("private fun notify")
        assertTrue(dismissIntent.contains("PendingIntent.getBroadcast"))
        assertTrue(dismissIntent.contains("Receivers.Alarm::class.java"))
        assertFalse(dismissIntent.contains("getActivity"))
        val notify = src.substringAfter("private fun notify").substringBefore("@Synchronized fun resolve")
        val headsUp = notify.lines().first { it.contains("val headsUpDismiss") }
        assertTrue(headsUp.contains("if (ring) null") && headsUp.contains("\"Dismiss\"") && headsUp.contains("dismissIntent(c, card)"))
        assertFalse(headsUp.contains("setAuthenticationRequired"))
        assertTrue(notify.contains("headsUpDismiss?.let { b.addAction(it) }"))
        assertTrue(notify.contains("headsUpDismiss?.let { addAction(it) }"))   // the lock screen's public copy
        // No delete intent: a swipe, Clear all or a timeout never dismisses on other devices.
        assertFalse(src.contains("setDeleteIntent"))
        val wake = src.substringAfter("@Synchronized fun wake").substringBefore("private fun ledger")
        assertTrue(wake.contains("MeetingClock.parseDismissExtra(name)?.let { (step, key) -> dismiss(c, Card(step, key, Action.STOP)); return }"))
        val dismiss = src.substringAfter("@Synchronized fun dismiss(").substringBefore("@Synchronized fun receiveDismissal")
        assertTrue(dismiss.contains("MeetingClock.dismissInOrder(MeetingClock.syncsDismissal(card.step)"))
        assertTrue(dismiss.contains("MeetingClock.Dismissal(event.account, event.id, event.start, now)"))
        assertFalse(dismiss.contains("plan?.linked"))
    }

    // Gate 2 (finding 8): a failed queue write must never lose a heads-up dismissal.
    @Test fun `Dismiss saves to the queue before it silences or marks, and a failed save leaves both for a retry`() {
        val order = mutableListOf<String>()
        fun run(saves: Boolean, syncs: Boolean = true) = MeetingClock.dismissInOrder(syncs,
            persist = { order.add("persist"); saves }, silence = { order.add("silence") }, mark = { order.add("mark") })
        assertTrue(run(saves = true))
        assertEquals(listOf("persist", "silence", "mark"), order)
        order.clear()
        assertFalse(run(saves = false))
        assertEquals("the write failed: the alert stays up and the ledger is not marked", listOf("persist"), order)
        order.clear()
        assertTrue("the same Dismiss again, now the write works", run(saves = true))
        assertEquals(listOf("persist", "silence", "mark"), order)
        order.clear()
        assertTrue(run(saves = false, syncs = false))
        assertEquals("a step that never syncs writes nothing", listOf("silence", "mark"), order)
    }

    @Test fun `an unreadable dismissal queue is never taken for an empty one`() {
        val at = start - 60_000
        val saved = MeetingClock.Dismissal("account-a", occurrence, start, at)
        val text = JSONArray(listOf(saved.json())).toString()
        assertEquals(listOf(saved), MeetingClock.storedDismissals({ text }, at))
        assertEquals("no file at all is an empty queue", emptyList<MeetingClock.Dismissal>(), MeetingClock.storedDismissals({ null }, at))
        assertNull("a file that cannot be read or opened now", MeetingClock.storedDismissals({ throw java.io.IOException("busy") }, at))
        assertNull("a keystore failure opening it", MeetingClock.storedDismissals({ throw IllegalStateException("keystore") }, at))
        assertNull("a file that does not parse", MeetingClock.storedDismissals({ "{not a list" }, at))
        assertEquals("expired rows drop out only from a readable queue", emptyList<MeetingClock.Dismissal>(),
            MeetingClock.storedDismissals({ text }, start + 120_000))
    }

    @Test fun `the phone saves before silencing and never rewrites or deletes a queue it could not read`() {
        val src = java.io.File(listOf("src/main/java/com/cincee/ps/gos", "app/src/main/java/com/cincee/ps/gos")
            .first { java.io.File(it).exists() }, "MeetingReminders.kt").readText()
        val dismiss = src.substringAfter("@Synchronized fun dismiss(").substringBefore("@Synchronized fun receiveDismissal")
        assertTrue(dismiss.contains("persist = {") && dismiss.indexOf("persist = {") < dismiss.indexOf("silence = { silenceOccurrence(c, card.key) }"))
        assertTrue(dismiss.indexOf("silence = {") < dismiss.indexOf("mark = { mark(c,"))
        assertEquals("silenced and marked only through the ordered path", 1, Regex("silenceOccurrence\\(").findAll(dismiss).count())
        assertEquals(1, Regex("mark\\(c, ").findAll(dismiss).count())
        assertTrue(dismiss.contains("val next = stored(c, now)?.plus(dismissal)") && dismiss.contains("next != null && runCatching { saveQueue(c, next) }"))
        assertTrue(dismiss.contains("if (!done) {") && dismiss.substringAfter("if (!done) {").substringBefore("\n").contains("return }"))
        val restore = src.substringAfter("@Synchronized fun restore(").substringBefore("/** Applies the plan")
        assertTrue(restore.contains("val pending = stored(c, System.currentTimeMillis())") && restore.contains("if (pending != null && ("))
        val flush = src.substringAfter("@Synchronized fun flush(").substringBefore("private fun silenceOccurrence")
        assertTrue(flush.contains("val pending = stored(c, now)?.filter { it.account == account } ?: return"))
        val stored = src.substringAfter("private fun stored(").substringBefore("private fun saveQueue")
        assertTrue(stored.contains("MeetingClock.storedDismissals({ readOrThrow(c, PENDING) }, now)?.also { queue = it }"))
        val readOrThrow = src.substringAfter("private fun readOrThrow(").substringBefore("private fun write(")
        assertTrue(readOrThrow.contains("catch (e: java.io.FileNotFoundException) { if (f.baseFile.exists()) throw e else return null }"))
        assertFalse(readOrThrow.contains("runCatching"))
        // Every queue write goes through stored(), never the checks only view.
        assertFalse(Regex("saveQueue\\(c, queued\\(").containsMatchIn(src))
        assertFalse(src.contains("queued(c, now) + dismissal"))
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
