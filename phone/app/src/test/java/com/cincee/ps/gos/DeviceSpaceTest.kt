package com.cincee.ps.gos

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Capacity warnings, the phone's device space answer (DeviceSpace.kt): the cache window, the reply shape, the guard. */
class DeviceSpaceTest {
    private var mono = 1_000L
    private var wall = 1_766_000_000_000L
    private var vol: Pair<Long, Long>? = 40L to 128L
    private fun cache() = DeviceSpace.Cache(read = { vol }, mono = { mono }, wall = { wall })

    // ---------- cache window ----------
    @Test fun readsOnceInThirtyMinutes() {
        val c = cache()
        val a = c.get()!!
        assertEquals(SpaceReading(40, 128, wall), a)
        vol = 10L to 128L
        mono += DeviceSpace.WINDOW_MS - 1; wall += 1_000
        assertSame(a, c.get())                       // same reading, same asOf
        assertEquals(1, c.reads)
        mono += 1; wall += 1_000                     // 30 min exactly: a new read
        assertEquals(SpaceReading(10, 128, wall), c.get())
        assertEquals(2, c.reads)
    }

    @Test fun windowIsThirtyMinutes() { assertEquals(30L * 60 * 1000, DeviceSpace.WINDOW_MS) }

    @Test fun clockGoingBackReadsAgain() {
        val c = cache(); c.get()
        mono -= 5_000
        c.get()
        assertEquals(2, c.reads)
    }

    @Test fun failedReadCountsForItsWindow() {
        vol = null
        val c = cache()
        assertNull(c.get())
        mono += 60_000
        vol = 40L to 128L
        assertNull(c.get())                          // never asked again inside the window
        assertEquals(1, c.reads)
        mono += DeviceSpace.WINDOW_MS
        assertEquals(40L, c.get()!!.available)
    }

    @Test fun throwingReadIsUnavailable() {
        val c = DeviceSpace.Cache(read = { throw IllegalStateException("no volume") }, mono = { mono }, wall = { wall })
        assertNull(c.get())
    }

    @Test fun nonsenseReadingsAreUnavailable() {
        for (bad in listOf(0L to 0L, -1L to 100L, 200L to 100L, 5L to -1L)) {
            vol = bad
            mono += DeviceSpace.WINDOW_MS
            val c = cache()
            assertNull("$bad", c.get())
        }
        assertTrue(DeviceSpace.valid(0, 1)); assertTrue(DeviceSpace.valid(1, 1))
        assertFalse(DeviceSpace.valid(2, 1))
    }

    // ---------- reply shape ----------
    @Test fun replyIsExactlyTypeAvailableTotalAsOf() {
        val o = DeviceSpace.reply(SpaceReading(3_000_000_000L, 256_000_000_000L, 1_766_000_000_123L))
        assertEquals(setOf("type", "available", "total", "asOf"), o.keys().asSequence().toSet())
        assertEquals("capacity:device", o.getString("type"))
        assertEquals(3_000_000_000L, o.getLong("available"))      // bytes, above 2^31
        assertEquals(256_000_000_000L, o.getLong("total"))
        assertEquals(1_766_000_000_123L, o.getLong("asOf"))
        // Survives the text trip to the page.
        val back = JSONObject(o.toString())
        assertEquals(256_000_000_000L, back.getLong("total"))
    }

    @Test fun replyEchoesOnlyAValidReq() {
        val r = SpaceReading(1, 2, 3)
        assertEquals("abcd-1", DeviceSpace.reply(r, "abcd-1").getString("req"))
        for (bad in listOf("", "abc", "has space", "x".repeat(41), "<script>", "../a/b")) assertFalse(bad, DeviceSpace.reply(r, bad).has("req"))
        assertFalse(DeviceSpace.reply(r, null).has("req"))
    }

    @Test fun refusalCarriesNoNumbers() {
        val o = DeviceSpace.refusal("locked", "abcd")
        assertEquals(setOf("type", "error", "req"), o.keys().asSequence().toSet())
        assertEquals("locked", o.getString("error"))
    }

    // ---------- guard ----------
    private val sent = ArrayList<JSONObject>()
    private val queued = ArrayList<() -> Unit>()
    private fun ask(c: DeviceSpace.Cache, unlocked: () -> Boolean, req: String? = null) =
        DeviceSpace.answer(c, req, unlocked, { queued.add(it) }, { sent.add(it) })
    private fun runWork() { val q = queued.toList(); queued.clear(); q.forEach { it() } }

    @Test fun lockedGetsNoNumbersAndNoRead() {
        val c = cache()
        ask(c, { false }, "abcd")
        assertEquals(0, queued.size)                 // nothing handed to the work thread
        assertEquals(0, c.reads)                     // the volume is not read for a locked page
        assertEquals("locked", sent.single().getString("error"))
        assertFalse(sent.single().has("available"))
    }

    @Test fun unlockedReadsOnTheWorkThreadAndAnswers() {
        val c = cache()
        ask(c, { true }, "abcd")
        assertEquals(0, sent.size)                   // nothing read or sent on the asking thread
        assertEquals(0, c.reads)
        runWork()
        assertEquals(1, c.reads)
        val o = sent.single()
        assertEquals(40L, o.getLong("available")); assertEquals(128L, o.getLong("total")); assertEquals("abcd", o.getString("req"))
    }

    @Test fun lockBetweenAskAndAnswerGetsNoNumbers() {
        var open = true
        val c = cache()
        ask(c, { open })
        open = false
        runWork()
        assertEquals("locked", sent.single().getString("error"))
        assertFalse(sent.single().has("available"))
    }

    @Test fun failedReadAnswersUnavailable() {
        vol = null
        ask(cache(), { true })
        runWork()
        assertEquals("unavailable", sent.single().getString("error"))
    }

    @Test fun manyAsksOneRead() {
        val c = cache()
        repeat(20) { ask(c, { true }); mono += 60_000 }   // 20 asks over 20 minutes
        runWork()
        assertEquals(1, c.reads)
        assertEquals(20, sent.size)
    }

    // ---------- routing and scope ----------
    @Test fun runsOffTheMainThread() { assertEquals(On.BRIDGE, BridgeRoutes.of(DeviceSpace.TYPE)) }

    @Test fun webHostReadsOnlyTheFilesFolderAndGuardsByUnlocked() {
        val src = listOf("src/main/java/com/cincee/ps/gos/WebHost.kt", "app/src/main/java/com/cincee/ps/gos/WebHost.kt")
            .map(::File).first { it.exists() }.readText()
        val route = src.lines().single { it.trimStart().startsWith("DeviceSpace.TYPE ->") }
        assertTrue(route, route.contains("{ unlocked }") && route.contains("Work.post"))
        assertEquals(1, Regex("StatFs\\(").findAll(src).count())
        assertTrue(src.contains("android.os.StatFs(c.filesDir.path)"))
        val mine = listOf("src/main/java/com/cincee/ps/gos/DeviceSpace.kt", "app/src/main/java/com/cincee/ps/gos/DeviceSpace.kt")
            .map(::File).first { it.exists() }.readText()
        for (banned in listOf("listFiles", "walk(", "StatFs", "SharedPreferences", "openFileOutput", "http", "Socket")) {
            val code = mine.lines().filterNot { it.trimStart().startsWith("*") || it.trimStart().startsWith("/*") || it.trimStart().startsWith("//") }.joinToString("\n")
            assertFalse(banned, code.contains(banned))
        }
    }
}
