package com.cincee.ps.gos

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The shell follows the page's design (Design.kt): what it reads, what it keeps, and an older page or an older shell. */
class DesignTest {
    private fun src(f: String) = File("src/main/java/com/cincee/ps/gos/$f").readText()

    @Test fun keptOldIsOldAndAnythingElseIsNew() {
        assertFalse(Design.rule(true, "old"))
        for (k in listOf("", "new", "what")) assertTrue(k, Design.rule(true, k))
        for (k in listOf("", "new", "old")) assertFalse("before 1.94 there is only the old one", Design.rule(false, k))
    }
    @Test fun whatThePageSays() {
        assertEquals(Design.Word(true, false), Design.read(JSONObject("""{"type":"design","on":true,"next":false}""")))
        assertEquals("a page without the choice changes nothing that is kept", Design.Word(false, null), Design.read(JSONObject("""{"type":"design","on":false}""")))
        for (bad in listOf("""{"type":"design"}""", """{"type":"design","on":"true"}""", """{"type":"design","on":1,"next":true}""", """{"type":"design","on":null}""")) assertNull(bad, Design.read(JSONObject(bad)))
    }
    @Test fun theButtonStandsAboveTheBarThatIsThere() {
        assertEquals(82, Design.buttonUp(true, false)); assertEquals(18, Design.buttonUp(true, true))
        assertEquals(18, Design.buttonUp(false, false)); assertEquals(18, Design.buttonUp(false, true))
    }
    /** Read on the bridge thread, in order: the page says its design before "ready", so the first hello already knows it. */
    @Test fun itsPlaceInTheShell() {
        assertEquals(On.BRIDGE, BridgeRoutes.of("design")); assertEquals(On.BRIDGE, BridgeRoutes.of("ready")); assertEquals(On.BRIDGE, BridgeRoutes.of("call:get"))
        for (f in listOf("Island.kt", "MainActivity.kt", "WebHost.kt")) assertFalse("$f asks the build where it should ask Design", Regex("""if \(BuildConfig\.MASTER_PHONE\) WebHost|R\.color\.master_bg\b|BuildConfig\.MASTER_PHONE && !insets""").containsMatchIn(src(f)))
        val app = src("GosApp.kt"); assertTrue(app.indexOf("Design.load(this)") in 1 until app.indexOf("LiveService.sync(this)"))
    }
    @Test fun bothFloorsAreInTheBuild() {
        assertTrue(File("src/main/res/values/colors.xml").readText().contains("""<color name="master_bg_old">#120B10</color>"""))
        assertTrue(File("src/master200/res/values/colors.xml").readText().contains("""<color name="master_bg">#140405</color>"""))
    }
}
