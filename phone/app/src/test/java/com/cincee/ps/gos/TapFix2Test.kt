package com.cincee.ps.gos

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

/**
 * Master 1.89 taps189, review fixes 2 (Astra early review, High 4 and 5, Medium 4, 5 and 7): each reviewer scenario on the real
 * file boundary (FileTapDisk in a temporary folder) or in the source of the native answer paths. Every check here fails
 * on the integration tip a55c62d. Fictional accounts only.
 */
class TapFix2Test {
    @get:Rule val tmp = TemporaryFolder()
    private val A = "aaaaaaaa-0000-4000-8000-000000000001"
    private val B = "bbbbbbbb-0000-4000-8000-000000000002"
    private fun file() = File(tmp.root, "kept-taps.json")
    private fun gym(day: String) = JSONObject().put("type", "gymAck").put("day", day)
    private fun remDone(id: String, day: String) = JSONObject().put("type", "remAct").put("id", id).put("act", "done").put("day", day).put("at", 5L)
    private fun remSnooze(id: String, until: Long) = JSONObject().put("type", "remAct").put("id", id).put("act", "snooze").put("until", until).put("at", 6L)
    private fun dismiss(id: String, rev: String) = JSONObject().put("type", "cardAction").put("id", id).put("action", "dismiss").put("rev", rev)
    private fun src(name: String) = File("src/main/java/com/cincee/ps/gos/$name.kt").readText()
    private fun pids(b: TapBox, owner: String) = b.release(owner).map { it.getString("pid") }

    // ---------- High 4: absent, present and unreadable are three different things ----------
    @Test fun aReadErrorNeverErasesTheAcceptedQueue() {
        val f = file()
        val b = TapBox(FileTapDisk(f))
        val p1 = (b.keep(A, 1L, gym("2026-12-11")) as TapBox.Kept.Yes).tap.pid
        assumeTrue("a file this user cannot read", f.setReadable(false) && runCatching { f.readText() }.isFailure)
        try {
            assertEquals("tap 2 is refused while the queue cannot be read", TapBox.Kept.DiskFailed, b.keep(A, 2L, gym("2026-12-12")))
            assertFalse("nor can an acknowledgement rewrite it", b.ack(p1, A, A))
        } finally { f.setReadable(true) }
        assertEquals("tap 1 is still there (1.89 int wrote tap 2 over it)", listOf(p1), pids(TapBox(FileTapDisk(f)), A))
    }

    @Test fun aFileThatDoesNotReadAndCannotBeSetAsideIsNeverWrittenOver() {
        val f = file()
        f.writeText("""{"v":1,"taps":[{"pid":"half""")
        val stuck = object : TapDisk by FileTapDisk(f) { override fun aside() = false }
        assertEquals(TapBox.Kept.DiskFailed, TapBox(stuck).keep(A, 1L, gym("2026-12-11")))
        assertEquals("the damaged file is exactly as it was", """{"v":1,"taps":[{"pid":"half""", f.readText())
    }

    @Test fun aFolderSyncFailureIsNotADurableWrite() {
        val b = TapBox(FileTapDisk(file()) { throw IOException("fixture: the folder could not be synced") })
        assertEquals(TapBox.Kept.DiskFailed, b.keep(A, 1L, gym("2026-12-11")))
    }

    // ---------- High 5: every effect of one answer in one checked write, before anything goes quiet ----------
    @Test fun anAlarmAnswerForSeveralTasksIsAllKeptOrNoneKept() {
        val b = TapBox(FileTapDisk(file()))
        repeat(TapBox.MAX - 2) { b.keep(B, it.toLong(), JSONObject().put("type", "fixture").put("n", it)) }
        val three = listOf(remDone("a1", "2026-12-11"), remDone("a2", "2026-12-11"), remDone("a3", "2026-12-11"))
        assertEquals("three would pass the limit: none is kept (never a prefix)", TapBox.Kept.Full, b.keepAll(A, 1L, three))
        assertTrue(b.release(A).isEmpty())
        val two = b.keepAll(A, 1L, three.take(2))
        assertEquals(2, (two as TapBox.Kept.Yes).taps.size)
        assertEquals(2, b.release(A).size)
    }

    @Test fun nothingGoesQuietBeforeTheAnswerIsKept() {
        val rem = src("Remind").let { it.substring(it.indexOf("private fun answerNow")) }
        assertTrue("Remind: kept first, else it stays up", rem.indexOf("if (!deliver(c, a, owner))") in 0 until rem.indexOf("putString(\"ans\""))
        assertTrue("the notification goes only after it is kept", rem.indexOf("if (!deliver(c, a, owner))") < rem.indexOf("away(c, id)\n        saveShown"))
        val gym = src("Gym")
        val yes = gym.substring(gym.indexOf("private fun acknowledgeGym"))
        assertTrue("Gym Yes: kept first", yes.indexOf("if (!Taps.keep(") in 0 until yes.indexOf("putStringSet(\"acked\""))
        assertTrue(yes.indexOf("if (!Taps.keep(") < yes.indexOf("endRing(c)"))
        val alarms = gym.substring(gym.indexOf("private fun acknowledgeAlarms"))
        assertTrue("an alarm's tasks: one write, first", alarms.indexOf("if (!Taps.keepAll(c, owner, actions))") in 0 until alarms.indexOf("putStringSet(\"alarmAcked\""))
        assertTrue(alarms.indexOf("if (!Taps.keepAll(c, owner, actions))") < alarms.indexOf("if (stop) endRing(c)"))
        assertFalse("never one write per task", alarms.contains("actions.forEach { a -> Taps.keep("))
        assertTrue("a refused ring answer leaves the ring card up", gym.contains("if (!acknowledgeGym(c, expected.day, \"ring\", owner)) return@work"))
        val day = src("DayEnd").let { it.substring(it.indexOf("fun answer(")) }
        assertTrue("Day end: kept first", day.indexOf("if (!Taps.keep(c, owner, o))") in 0 until day.indexOf("putStringSet(\"answered\""))
    }

    // ---------- Medium 4: independent occurrences stay ----------
    @Test fun aLaterSnoozeNeverRemovesAnEarlierDone() {
        val b = TapBox(FileTapDisk(file()))
        b.keep(A, 1L, remDone("r1", "2026-12-11"))
        b.keep(A, 2L, remSnooze("r1", 1_797_000_000_000L))
        b.keep(A, 3L, remDone("r1", "2026-12-12"))
        assertEquals("Done for the 11th, the snooze and Done for the 12th are three taps", 3, b.release(A).size)
        b.keep(A, 4L, remDone("r1", "2026-12-11"))
        assertEquals("the same Done for the same day again is the same tap", 3, b.release(A).size)
        b.keep(A, 5L, JSONObject().put("type", "dayAct").put("act", "yes").put("key", "2026-12-11T08:00:00Z"))
        b.keep(A, 6L, JSONObject().put("type", "dayAct").put("act", "snooze").put("key", "2026-12-11T08:00:00Z"))
        assertEquals("Yes and a snooze of one end are two taps", 5, b.release(A).size)
    }

    // ---------- Medium 5: a tap answers the revision its notification showed ----------
    @Test fun aDismissIsBoundToTheEmailItShowed() {
        val b = TapBox(FileTapDisk(file()))
        b.keep(A, 1L, dismiss("m:reply-1", "<old@fixture>|"))
        b.keep(A, 2L, dismiss("m:reply-1", "<new@fixture>|"))
        assertEquals("two emails of one thread: two taps", listOf("<old@fixture>|", "<new@fixture>|"), b.release(A).map { it.getString("rev") })
        val r = src("Receivers")
        assertTrue("the revision is in the action's identity", r.contains("TapOwner.uri(owner, \"card:\$action:\$id:\${rev ?: \"\"}\")"))
        assertTrue("and in the kept tap", r.contains("if (rev != null) put(\"rev\", rev)"))
        assertEquals("every card action carries it", 9, Regex("""rev = revOf\(card\)|owner, at, revOf\(card\)""").findAll(src("Notifier")).count())
    }

    // ---------- Medium 7: no ownerless answer goes to the first account ----------
    @Test fun anAnswerFromBefore189NeverBecomesTheFirstAccountsOwn() {
        val legacy = setOf("2026-12-11")   // A's Yes on 1.88: no owner. B is the first to send a plan on 1.89.
        val kept = TapOwner.keepLocal(legacy, B, { it < "2026-12-10" }, { false })
        assertEquals("kept as it was", legacy, kept)
        assertTrue("and it quiets nothing of B's", TapOwner.keysOf(kept, B).isEmpty())
        for (f in listOf("Gym", "DayEnd")) assertFalse("$f: no adoption", Regex("""'\|' !?in (e|it)\) (it|e) else TapOwner\.scoped\(owner|TapOwner\.scoped\(owner, e\) else e""").containsMatchIn(src(f)))
        assertNotEquals(TapOwner.uri(A, "card:dismiss:m:1:<a>|"), TapOwner.uri(A, "card:dismiss:m:1:<b>|"))
    }
}
