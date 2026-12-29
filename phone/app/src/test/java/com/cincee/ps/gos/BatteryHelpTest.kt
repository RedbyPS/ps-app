package com.cincee.ps.gos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Master 1.89 (gospush) the one time question about battery optimisation (BatteryHelp.kt): when it shows, and its words. */
class BatteryHelpTest {
    private fun show(live: Boolean = true, background: Boolean = true, exempt: Boolean = false, asked: Boolean = false, unlocked: Boolean = true, islandOwed: Boolean = false) =
        BatteryHelp.show(live, background, exempt, asked, unlocked, islandOwed)

    @Test fun showsOnceAndOnlyWhenItHelps() {
        assertTrue(show())
        assertFalse("never a second time", show(asked = true))
        assertFalse("already excluded", show(exempt = true))
        assertFalse("never over the sign in", show(unlocked = false))
        assertFalse("the island's first card goes first", show(islandOwed = true))
        // Contract C4: with Background checks off (or Instant notifications off) the link does not run, so nothing is asked.
        assertFalse(show(background = false))
        assertFalse(show(live = false))
    }

    @Test fun plainWords() {
        assertEquals("Notifications on time", BatteryHelp.TITLE)
        assertEquals("Continue", BatteryHelp.OPEN)
        assertEquals("Not now", BatteryHelp.LATER)
        val all = listOf(BatteryHelp.TITLE, BatteryHelp.OPEN, BatteryHelp.LATER, BatteryHelp.MESSAGE).joinToString(" ")
        assertFalse("no long dashes", all.any { it.code == 0x2014 || it.code == 0x2013 })
        assertFalse("GrapheneOS, never Android", all.contains("Android"))
        // It names GrapheneOS's own button, so the person knows what to tap on the next screen.
        assertTrue(BatteryHelp.MESSAGE.contains("Tap Continue, then Allow."))
        assertTrue(BatteryHelp.MESSAGE.contains("Settings, Apps, Master, App battery usage"))
    }
}
