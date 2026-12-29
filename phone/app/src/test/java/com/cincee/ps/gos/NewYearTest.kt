package com.cincee.ps.gos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.ZoneId
import kotlin.random.Random

/** The New Year lock on Android: the list shared with the page and the Mac, random clocks and zones, and the kept marks. */
class NewYearTest {
    private val rows = File("src/test/newyear-cases.tsv").readLines().filter { it.isNotBlank() && !it.startsWith("#") }.map { it.split("\t") }
    private fun ms(s: String) = Instant.parse(s).toEpochMilli()
    private fun years(s: String) = NewYear.read(if (s == "-") "" else s)

    @Test fun theSharedList() {
        assertTrue("at least 60 lines", rows.size >= 60)
        for (r in rows) if (r[0] == "scene") {
            val d = NewYear.day(ms(r[2]), ZoneId.of(r[3]))
            assertEquals(r[1], r[5], NewYear.scene(d, years(r[4])).name.lowercase()); assertEquals(r[1] + ", open", r[6] == "yes", NewYear.open(2027, d))
        } else assertEquals(r[1], r[7] == "yes", NewYear.isMoment(ms(r[2]), ms(r[3]), ZoneId.of(r[4]), years(r[5]), r[6] == "busy"))
    }
    @Test fun randomClocksAndZones() {
        val zones = ZoneId.getAvailableZoneIds().sorted(); val g = Random(20270101); val from = ms("2026-12-30T00:00:00Z")
        repeat(20000) { i ->
            val z = ZoneId.of(zones.random(g)); val at = from + g.nextLong(if (i % 3 == 0) 800L * 86_400_000 else 12L * 86_400_000)
            val s = java.time.format.DateTimeFormatter.ISO_LOCAL_DATE.format(java.time.ZonedDateTime.ofInstant(Instant.ofEpochMilli(at), z)); val y = s.take(4).toInt(); val md = s.takeLast(5)
            assertEquals("$s $z first", if (y >= 2027 && md <= "01-31") NewYear.Scene.FULL else NewYear.Scene.NONE, NewYear.scene(NewYear.day(at, z), emptyList()))
            assertEquals("$s $z again", if (y >= 2027 && md <= "01-07") NewYear.Scene.SHORT else NewYear.Scene.NONE, NewYear.scene(NewYear.day(at, z), listOf(y)))
        }
    }
    @Test fun theMarks() {
        assertEquals("2027", NewYear.adding(null, 2027)); assertEquals("2027", NewYear.adding("2027", 2027)); assertEquals("2027,2028", NewYear.adding("x,2027", 2028))
        assertEquals("2027", NewYear.dropping("2027,2028", 2028)); assertEquals("", NewYear.dropping(null, 2027))
        assertEquals(12, NewYear.read((2027..2060).joinToString(",")).size)
        assertEquals(NewYear.Scene.NONE, NewYear.scene(NewYear.day(Long.MAX_VALUE, ZoneId.of("UTC")), emptyList()))
    }
}
