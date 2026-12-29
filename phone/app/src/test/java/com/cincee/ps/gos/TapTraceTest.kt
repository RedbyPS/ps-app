package com.cincee.ps.gos

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Master 1.89 taps189, the source trace of every kept tap path (Receivers, Gym, Remind, DayEnd, WebHost, Notifier). The
 * behaviour on a real disk is TapBoxTest. Fails on the 1.89 base (d3a24cd), which is the 1.88 revert: taps posted
 * straight to an open page, kept with apply() only while locked, removed as soon as posted, and with no account at all.
 */
class TapTraceTest {
    private fun src(name: String) = File("src/main/java/com/cincee/ps/gos/$name.kt").readText()
    private val writers = listOf("Receivers", "Gym", "Remind", "DayEnd")

    @Test fun noTapGoesToThePageWithoutBeingOnDiskFirst() {
        for (f in writers) {
            val s = src(f)
            assertFalse("$f: no tap posted straight to an open page", Regex("""if \(WebHost\.unlocked\)\s*(WebHost\.post|actions\.forEach\(WebHost::post\))""").containsMatchIn(s))
            assertFalse("$f: no tap in the old fire and forget prefs", s.contains("getSharedPreferences(\"pending\""))
        }
        assertTrue("every path keeps through Taps.keep", writers.all { src(it).contains("Taps.keep(") })
        assertTrue("the durable write: synced, renamed over, read back", Regex("""fd\.sync\(\)""").containsMatchIn(src("TapBox")) && src("TapBox").contains("renameTo(file)"))
    }
    @Test fun aReceiverKeepsTheProcessUntilTheTapIsOnDisk() {
        assertTrue("CardAction", Regex("""class CardAction[\s\S]*?goAsync\(\)[\s\S]*?Taps\.work\(\{ pending\.finish\(\) \}\)""").containsMatchIn(src("Receivers")))
        assertTrue("DayAction", Regex("""class DayAction[\s\S]*?goAsync\(\)""").containsMatchIn(src("DayEnd")))
    }
    @Test fun nothingLeavesTheDiskWhenItIsPosted() {
        assertFalse("no flush that removes taps as it posts them", src("Receivers").contains("fun flushPending"))
        assertTrue("removed only on that account's acknowledgement", src("WebHost").contains("\"tap:ack\" -> Taps.ack("))
    }
    @Test fun theOwnerIsCapturedWhenTheNotificationIsMade() {
        for (f in listOf("Receivers", "Gym", "Remind", "DayEnd")) assertTrue("$f: the owner is in the action's identity", src(f).contains("TapOwner.uri(owner"))
        assertTrue("a card's actions carry the account that posted it", Regex("""cardAction\(c, id, "dismiss", owner""").containsMatchIn(src("Notifier")))
        assertTrue("the page's status names the open owner's account", Regex("""ownerAccount = if \(unlocked && m\.optBoolean\("owner"\)""").containsMatchIn(src("WebHost")))
        assertTrue("a ring answers for the owner it was started for", src("Gym").contains("putString(\"ringOwner\", planOwner(c))") && src("Remind").contains("putString(\"ringOwner\", planOwner(c))"))
    }
    @Test fun localAnswersAreTheOwnersOwnAndAnotherAccountsPlanClearsTheOld() {
        assertTrue("gym days acknowledged here are scoped", src("Gym").contains("TapOwner.scoped(owner, day)"))
        assertTrue("day answers are scoped", src("DayEnd").contains("TapOwner.scoped(owner, key)"))
        for (f in listOf("Gym", "Remind", "DayEnd")) assertTrue("$f: a plan from another account", src(f).contains("the plan is another account's now"))
        assertTrue("an earlier account's reminder answer is refused", src("Remind").contains("if (owner != planOwner(c))"))
    }
}
