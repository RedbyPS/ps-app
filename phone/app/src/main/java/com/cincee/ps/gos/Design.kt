package com.cincee.ps.gos

import android.content.Context
import org.json.JSONObject

/**
 * Which design the page shows, for the few things the shell itself draws around it (29 Dec 2026, "New design" in Settings): the dark behind
 * the page, what stands above its bar, and the room under the island. The page decides and says so at each start and each change
 * (web src/gos/master/designstart.ts, {type:"design", on, next}); the shell keeps the choice, so a cold start is right from its first frame.
 *  - on: what the page shows now. next: what the person chose, which the next start shows (a change can wait for a set or a call).
 *  - A page that never says (an older one): what this build came with, or what was kept.
 *  - A build without the new design (before 1.94) is always the old one, whatever is kept.
 */
object Design {
    private const val KEY = "design"
    /** What the page shows now; until it has said so, what was kept. */
    @Volatile var on: Boolean = BuildConfig.MASTER_PHONE; private set

    data class Word(val on: Boolean, val next: Boolean?)
    fun read(m: JSONObject): Word? { val on = m.opt("on") as? Boolean ?: return null; return Word(on, m.opt("next") as? Boolean) }
    fun rule(build: Boolean, kept: String): Boolean = build && kept != "old"
    /** dp from the bottom bars to the alarm button: above the new design's bar (68 high) and its Add button; over the keyboard there is no bar. */
    fun buttonUp(on: Boolean, keyboard: Boolean): Int = if (on && !keyboard) 68 + 14 else 18

    /** Once, as the process starts, before anything is drawn. */
    fun load(c: Context) { on = rule(BuildConfig.MASTER_PHONE, Prefs.str(c, KEY, "")) }
    /** The page's word (bridge thread). True when something the shell draws has to change now. */
    fun fromPage(c: Context, m: JSONObject): Boolean {
        val w = read(m) ?: return false
        if (w.next != null && w.next != (Prefs.str(c, KEY, "") != "old")) Prefs.setDesign(c, KEY, if (w.next) "new" else "old")
        val now = BuildConfig.MASTER_PHONE && w.on
        if (now == on) return false
        on = now
        return true
    }
    /** The dark behind the page: each design's own floor. master_bg is the new one in a build that has it (src/master200/res). */
    fun floor(c: Context): Int = c.getColor(if (on) R.color.master_bg else R.color.master_bg_old)
}
