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

/**
 * Master 1.89 taps189: the kept notification taps on a REAL disk boundary (a file in a temporary folder written by
 * FileTapDisk: synced, renamed over, read back), never a string stand in. "Process death" is a new TapBox reading the
 * same folder, which is all a new process has. Fictional accounts only.
 */
class TapBoxTest {
    @get:Rule val tmp = TemporaryFolder()
    private val A = "aaaaaaaa-0000-4000-8000-000000000001"
    private val B = "bbbbbbbb-0000-4000-8000-000000000002"
    private fun file() = File(tmp.root, "kept-taps.json")
    private fun box(f: File = file()) = TapBox(FileTapDisk(f))
    private fun gym(day: String) = JSONObject().put("type", "gymAck").put("day", day)
    private fun done(id: String) = JSONObject().put("type", "cardAction").put("id", id).put("action", MarkDone.ACTION)
    private fun rem(id: String) = JSONObject().put("type", "remAct").put("id", id).put("act", "done").put("at", 5L)
    private fun yes(k: TapBox.Kept): TapBox.Tap { assertTrue("kept: $k", k is TapBox.Kept.Yes); return (k as TapBox.Kept.Yes).tap }

    @Test fun aTapIsOnTheDiskBeforeItIsKept() {
        val f = file()
        val t = yes(box(f).keep(A, 1_000L, done("c:msg-1")))
        assertTrue("the file holds it the moment keep answers", f.readText().contains(t.pid))
        assertFalse("no half written file is left beside it", File(tmp.root, "kept-taps.json.new").exists())
        val again = box(f).release(A)   // a new process
        assertEquals(listOf(t.pid), again.map { it.getString("pid") })
        assertEquals(A, again[0].getString("account"))
        assertEquals("the time it was tapped travels with it (a change made then)", 1_000L, again[0].getLong("tapAt"))
    }

    @Test fun aWriteTheDiskRefusesIsNotKeptAndNothingIsSent() {
        val ro = tmp.newFolder("ro")
        assumeTrue("a folder this user cannot write to", ro.setWritable(false) && !File(ro, "probe").let { runCatching { it.createNewFile() }.getOrDefault(false) })
        try {
            val b = TapBox(FileTapDisk(File(ro, "kept-taps.json")))
            assertEquals(TapBox.Kept.DiskFailed, b.keep(A, 1L, gym("2026-12-11")))
            assertTrue("never offered to the page as if it were kept", b.release(A).isEmpty())
        } finally { ro.setWritable(true) }
    }

    @Test fun processDeathBeforeTheAcknowledgementSendsTheSameTapAgain() {
        val f = file()
        val sent = box(f).also { it.keep(A, 1L, done("c:msg-1")) }.release(A)   // posted to the page
        // The process dies here: the WebView killed before the outbox write, or after it but before the answer came back.
        val resent = box(f).release(A)
        assertEquals("the same tap, the same id", sent.map { it.toString() }, resent.map { it.toString() })
    }

    @Test fun processDeathAfterTheAcknowledgementNeverSendsItAgain() {
        val f = file()
        val b = box(f)
        val p1 = yes(b.keep(A, 1L, done("c:msg-1"))).pid
        val p2 = yes(b.keep(A, 2L, gym("2026-12-11"))).pid
        assertTrue(b.ack(p1, A, A))
        val left = box(f).release(A)   // a new process, right after the acknowledgement was written
        assertEquals(listOf(p2), left.map { it.getString("pid") })
        assertFalse("an unknown id changes nothing", box(f).ack("nope", A, A))
    }

    @Test fun processDeathMidWriteKeepsTheLastWholeFile() {
        val f = file()
        val p1 = yes(box(f).keep(A, 1L, gym("2026-12-11"))).pid
        // The process died after writing the next file beside it but before the rename: a torn, half file.
        File(tmp.root, "kept-taps.json.new").writeText("""{"v":1,"taps":[{"pid":"half""")
        val b = box(f)
        assertEquals(listOf(p1), b.release(A).map { it.getString("pid") })
        val p2 = yes(b.keep(A, 2L, done("c:msg-2"))).pid
        assertEquals(listOf(p1, p2), box(f).release(A).map { it.getString("pid") })
    }

    @Test fun aTapOfAccountANeverReachesBAndOnlyAsOpenVaultTakesItAway() {
        val f = file()
        val b = box(f)
        val p = yes(b.keep(A, 1L, gym("2026-12-11"))).pid   // A's gym plan rang; Yes; then B signs in on this phone
        assertTrue("B's open vault gets nothing of A's", b.release(B).isEmpty())
        assertFalse("B's page cannot acknowledge A's tap", b.ack(p, B, B))
        assertFalse("an acknowledgement naming A from B's open vault removes nothing", b.ack(p, A, B))
        assertTrue("locked: nothing goes anywhere", b.release(null).isEmpty())
        assertEquals("still kept for A", listOf(p), box(f).release(A).map { it.getString("pid") })
        assertTrue(b.ack(p, A, A))
        assertTrue(box(f).release(A).isEmpty())
    }

    @Test fun aTapFromAnOlderNotificationWithNoAccountIsKeptAndNeverSent() {
        val b = box()
        val p = yes(b.keep(null, 1L, done("c:msg-1"))).pid
        assertTrue(b.release(A).isEmpty())
        assertTrue(b.release(B).isEmpty())
        assertFalse(b.ack(p, null, null))
        assertEquals(1, b.size())
    }

    @Test fun neverEvictedWhileUnacknowledgedPastTheLimitANewTapIsRefused() {
        val b = box()
        val first = yes(b.keep(B, 0L, gym("2026-12-01"))).pid   // another account's, waiting for it to open again
        repeat(TapBox.MAX - 1) { yes(b.keep(A, it.toLong(), rem("r$it"))) }
        assertEquals(TapBox.MAX, b.size())
        assertEquals("past the limit the new one is refused", TapBox.Kept.Full, b.keep(A, 9L, rem("one-more")))
        assertEquals(TapBox.MAX, b.size())
        assertTrue("the oldest, of another account, is still there", b.list().any { it.pid == first })
        // The same reminder answered again replaces its own older answer (the same owner only): still accepted at the limit.
        yes(b.keep(A, 10L, rem("r7")))   // the same answer to the same occurrence (TapKey)
        assertEquals(TapBox.MAX, b.size())
        assertEquals(1, b.list().count { it.msg.optString("id") == "r7" })
    }

    @Test fun aNewerAnswerReplacesOnlyTheSameOwnersOlderOne() {
        val b = box()
        val pa = yes(b.keep(A, 1L, done("c:msg-1"))).pid
        val pb = yes(b.keep(B, 2L, done("c:msg-1"))).pid
        val pa2 = yes(b.keep(A, 3L, done("c:msg-1"))).pid
        assertEquals(listOf(pb, pa2), b.list().map { it.pid })
        assertFalse(b.list().any { it.pid == pa })
    }

    @Test fun aDamagedFileIsSetAsideNeverWrittenOver() {
        val f = file()
        f.writeText("not taps")
        val b = box(f)
        assertTrue(b.list().isEmpty())
        val aside = tmp.root.listFiles()!!.filter { it.name.startsWith("kept-taps.json.bad-") }
        assertEquals("kept for a person to look at", listOf("not taps"), aside.map { it.readText() })
        yes(b.keep(A, 1L, gym("2026-12-11")))
        assertEquals(1, box(f).size())
    }

    @Test fun theOwnerIsInTheActionsIdentityAndTheLocalAnswersAreItsOwn() {
        assertNotEquals("two owners' notifications never share one action", TapOwner.uri(A, "gym:gym:2026-12-11"), TapOwner.uri(B, "gym:gym:2026-12-11"))
        assertFalse("the account id itself is not in the system's table", TapOwner.uri(A, "x").contains(A))
        assertEquals(A, TapOwner.of(A)); assertEquals(null, TapOwner.of("a|b")); assertEquals(null, TapOwner.of(""))
        val set = setOf(TapOwner.scoped(A, "2026-12-11"), TapOwner.scoped(B, "2026-12-12"), "2026-12-10")
        assertEquals(setOf("2026-12-11"), TapOwner.keysOf(set, A))
        assertEquals("B's day never quiets A, and an entry with no owner counts for no one", setOf("2026-12-12"), TapOwner.keysOf(set, B))
    }
}
