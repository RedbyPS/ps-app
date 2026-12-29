package com.cincee.ps.gos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Android's start screen goes when the scene's first frame is up, exactly once, and never stays. */
class SnowStartTest {
    private val waits = mutableListOf<Pair<Long, () -> Unit>>()
    private var gone = 0
    private val s = SnowStart { ms, f -> waits += ms to f }

    @Test fun itWaitsForTheFirstFrame() {
        s.leaving { gone++ }
        assertEquals(0, gone)
        s.done(); assertEquals(1, gone)
        waits.forEach { it.second() }; s.done(); assertEquals("once only", 1, gone)
    }
    @Test fun aFasterPageMeansNoWaitAtAll() { s.done(); s.leaving { gone++ }; assertEquals(1, gone) }
    @Test fun aPageThatNeverAnswersLosesItAfterSixSeconds() {
        assertEquals("counted from the start, not from when Android would take it away", listOf(6000L), waits.map { it.first })
        s.leaving { gone++ }
        waits.single().second(); assertEquals(1, gone)
    }
    @Test fun thePageHearsThatItIsGoneAndOnlyAfterwards() {
        val said = mutableListOf<String>()
        val s = SnowStart({ said += "told" }) { _, _ -> }
        s.done(); assertEquals("no start screen: the page is not left waiting", listOf("told"), said)
        said.clear(); s.leaving { said += "removed" }
        assertEquals(listOf("removed", "told"), said)
        said.clear()
        val b = SnowStart({ said += "told" }) { _, _ -> }
        b.leaving { said += "removed" }; assertTrue(said.isEmpty()); b.done()
        assertEquals(listOf("removed", "told"), said)
    }
    @Test fun itIsWiredForAColdStartOnlyAndOnTheMainThread() {
        val a = File("src/main/java/com/cincee/ps/gos/MainActivity.kt").readText()
        assertTrue(Regex("""if \(!WebHost\.hasPage\(\)\) \{\s+val s = SnowStart""").containsMatchIn(a))
        assertTrue("before the page is made", a.indexOf("val s = SnowStart") < a.indexOf("        mountWeb()\n"))
        assertEquals(On.MAIN, BridgeRoutes.of("snow"))
    }
}
