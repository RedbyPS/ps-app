package com.cincee.ps.gos

import android.content.Context
import android.media.AudioManager
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * The New Year lock (24 Dec 2026), the same rule as the page's src/core/newyear.ts and the Mac's NewYearCore.swift: all three run the
 * same list of cases (src/test/newyear-cases.tsv). Pure: no clock of its own, nothing saved. The start-up scene itself is the page's.
 *  - Only the phone's own clock and time zone count, read as a plain calendar date there.
 *  - The first start of a year up to 31 January gets the whole scene, once per phone and year. After it, until 7 January, the short one.
 *  - What was seen is a list of years, so a clock put forward and back never brings it twice in full and never locks a year out.
 */
object NewYear {
    enum class Scene { NONE, FULL, SHORT }
    const val FROM = 2027
    private const val FULL_UNTIL = 31
    private const val SHORT_UNTIL = 7
    const val MOMENT_MS = 90_000L

    fun day(ms: Long, zone: ZoneId): LocalDate? = runCatching { Instant.ofEpochMilli(ms).atZone(zone).toLocalDate() }.getOrNull()
    /** Is that year here yet on this phone? For anything that waits for 1 January. */
    fun open(year: Int, day: LocalDate?): Boolean = day != null && day.year >= year
    fun first(year: Int, seen: List<Int>): Boolean = year !in seen
    fun scene(day: LocalDate?, seen: List<Int>): Scene = when {
        day == null || !open(FROM, day) || day.monthValue != 1 -> Scene.NONE
        first(day.year, seen) -> if (day.dayOfMonth <= FULL_UNTIL) Scene.FULL else Scene.NONE
        else -> if (day.dayOfMonth <= SHORT_UNTIL) Scene.SHORT else Scene.NONE
    }

    /** The kept years ("2027,2028"). Anything that is not a year is left out, so a damaged mark can never lock anything. */
    fun read(raw: String?): List<Int> = (raw ?: "").take(400).split(",").filter { x -> x.length == 4 && x.all { it in '0'..'9' } }
        .map { it.toInt() }.filter { it >= FROM }.distinct().takeLast(12)
    fun adding(raw: String?, year: Int): String = (read(raw).filter { it != year } + year).takeLast(12).joinToString(",")
    fun dropping(raw: String?, year: Int): String = read(raw).filter { it != year }.joinToString(",")

    /** The moment itself, for an app that is open at midnight: true once, in the first minute and a half of 1 January. */
    fun isMoment(was: Long, now: Long, zone: ZoneId, said: List<Int>, busy: Boolean): Boolean {
        if (busy || now <= was) return false
        val a = day(was, zone) ?: return false
        val b = day(now, zone) ?: return false
        val before = day(now - MOMENT_MS, zone) ?: return false
        return b.year >= FROM && b.monthValue == 1 && b.dayOfMonth == 1 && a.year < b.year && before.year < b.year && first(b.year, said)
    }
}

/** Is a call or an alarm on right now? The first start of a year is then no time for a scene. Asks only how the phone's sound is being
 *  used (no permission, nothing about who or which app), and this app's own alarms. */
object NewYearBusy {
    fun now(c: Context): Boolean = call(runCatching { c.getSystemService(AudioManager::class.java).mode }.getOrDefault(AudioManager.MODE_NORMAL)) ||
        runCatching { Gym.ringing(c) || Remind.ringing(c) }.getOrDefault(false)
    fun call(mode: Int): Boolean = mode != AudioManager.MODE_NORMAL && mode != AudioManager.MODE_INVALID && mode != AudioManager.MODE_CURRENT
}
