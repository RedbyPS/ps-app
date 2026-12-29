package com.cincee.ps.gos

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject

/**
 * Master 1.88 Lullaby on the phone (contract D4, D4b). The page (web core/lullaby.ts) sends
 * {type:"lull:apply", lull, wakeAt, alarms} when the open sleep's lull changes, when it starts, and each minute while one
 * is open. While a Lullaby sleep is open Master keeps its own alerts quiet on this phone:
 *  - dropped: Master notifications and cards (Notifier.card), meeting reminders (MeetingReminders), the gym reminders and the
 *    gym ring (Gym), the Priority 1 alarm (Gym, key a:priority-batch), the Annoying 15 min reminder's ring, sound and
 *    notifications (Remind), the day countdown notifications (DayEnd) and Soundboard timed plays (Soundboard).
 *  - still ring: Sleep mode's own wake alarms (Sleep.kt: ringAlways, the once alarm, the Night light timer) and the alarms
 *    the person set at a time in Settings (Gym, keys a:<id>). Nothing in Sleep.kt asks this file.
 *  - a gym ring due inside the sleep never rings: it is marked as fired, kept here as skipped, and after waking it leaves
 *    the missed gym notice (Gym.settle).
 * Master only silences itself: Android's own Do Not Disturb, the ringer mode, the volumes and every other system setting are
 * never read for this or changed.
 *
 * Gate 2 ruling (Astra 9, Fable 4): a Night light sleep nobody woke from brings the meeting reminders back at the wake time
 * (LullClock.meetOpen; the page's plan keeps the skipped meetings out until the end) and every other Master alert at the end.
 *
 * The state is kept in prefs with commit(), so a process death or a reboot in the middle of the night keeps it. The sleep
 * ends at its wake time even with no page: an exact alarm at the end (armed again after a reboot or an update by
 * Receivers.Boot, and at app start), and every gate asks the clock too, so nothing stays quiet past the wake time even if
 * that alarm is late. The page's lull null ends it at once.
 */
data class LullState(val mode: String, val from: String, val until: Long, val end: Long, val alarms: Boolean) {
    fun json(): JSONObject = JSONObject().put("mode", mode).put("from", from).put("until", until).put("end", end).put("alarms", alarms)

    companion object {
        fun parse(s: String?): LullState? = runCatching {
            val o = JSONObject(s ?: return null)
            val end = o.optLong("end", 0)
            if (end <= 0) null
            else LullState(o.optString("mode", "quiet"), o.optString("from", "web"), o.optLong("until", 0), end, o.optBoolean("alarms", false))
        }.getOrNull()
    }
}

/** The rules, with no Android in them (LullClockTest). */
object LullClock {
    /** A wake time is at most 24 h away (contract: durations up to 12 h, a wake time the next HH:MM). Anything further
     *  is not a real sleep, and keeping Master quiet for days on a bad value is worse than an alert, so it is ignored. */
    const val MAX_AHEAD = 26 * 3_600_000L
    /** A Night light sleep nobody ended with Wake up stays open this long past its wake time (web core/lullaby.ts lullOpen,
     *  BUFFER_H = 4), then the alerts come back rather than stay quiet forever. A quiet sleep ends at its wake time (D5). */
    const val NIGHT_GRACE = 4 * 3_600_000L
    private val MODES = setOf("quiet", "night")
    private val FROM = setOf("mac", "phone", "web")

    /** The page's lull:apply as this phone keeps it; null = no Lullaby sleep. The wake time is wakeAt, else lull.until; a
     *  quiet sleep ends there, a Night light one NIGHT_GRACE later (the page's null ends either at once: Wake up). */
    fun parse(m: JSONObject, now: Long): LullState? {
        val l = m.optJSONObject("lull") ?: return null
        val until = time(l.optString("until"))
        val wake = if (m.isNull("wakeAt")) 0L else m.optLong("wakeAt", 0L)
        val at = if (wake > 0) wake else until
        if (at <= 0 || at > now + MAX_AHEAD) return null
        val mode = l.optString("mode").takeIf { it in MODES } ?: "quiet"
        return LullState(
            mode = mode,
            from = l.optString("from").takeIf { it in FROM } ?: "web",
            until = until,
            end = if (mode == "night") at + NIGHT_GRACE else at,
            alarms = m.optBoolean("alarms", false),
        )
    }

    /** ISO time ("2026-12-12T04:00:00.000Z" from the page, or with an offset), 0 when it is not one. */
    fun time(s: String?): Long {
        if (s.isNullOrBlank()) return 0
        return runCatching { java.time.Instant.parse(s).toEpochMilli() }.getOrNull()
            ?: runCatching { java.time.OffsetDateTime.parse(s).toInstant().toEpochMilli() }.getOrNull() ?: 0
    }

    /** Is the sleep open now? From the moment the page says so until its end (or the page's null). */
    fun open(s: LullState?, now: Long): Boolean = s != null && now < s.end

    /** Coordinator ruling (Gate 2 Astra 9, Fable 4; web core/lullaby.ts lullMeetUntil): meeting reminders for meetings not on
     *  the skip list come back at the wake time in both modes (the page's plan leaves the skipped ones out until the sleep
     *  ends or the wake time plus 4 h); every other Master alert follows open (Night light: the wake time plus NIGHT_GRACE). */
    fun meetEnd(s: LullState): Long = if (s.mode == "night") s.end - NIGHT_GRACE else s.end
    fun meetOpen(s: LullState?, now: Long): Boolean = s != null && now < meetEnd(s)
    /** Gate 2 round 2 (Astra 6): until when (ms) meeting reminders wait, or 0 (MeetingClock.steps holds the schedule to it). */
    fun meetUntil(s: LullState?, now: Long): Long = if (s != null && meetOpen(s, now)) meetEnd(s) else 0L
    /** The next moment settle must look again: the meetings' end while it is ahead, then the sleep's end. */
    fun nextEdge(s: LullState, now: Long): Long = meetEnd(s).let { if (now < it) it else s.end }

    /** The two things settle does when the answer changes. */
    enum class Turn { NONE, HUSH, RESUME }
    fun turn(open: Boolean, hushed: Boolean): Turn = when {
        open && !hushed -> Turn.HUSH
        !open && hushed -> Turn.RESUME
        else -> Turn.NONE
    }

    /** A ring Gym keeps quiet while the sleep is open: the gym ring and the Priority 1 alarm. An alarm the person set at a
     *  time in Settings ("a:<id>") still rings (contract D4b). */
    fun hushesRing(key: String): Boolean = key == GymClock.GYM || key == GymClock.PRIORITY_BATCH
    fun hushesAlarm(a: AlarmItem): Boolean = a.priorityOne

    /** After waking: does the gym ring kept quiet still deserve its missed notice? Not when that day was acknowledged
     *  meanwhile (on the Mac, say), the gym was switched off, or the plan no longer has that gym time. */
    fun missedAfter(p: GymPlan?, day: String, at: Long, localAcked: Set<String>): Boolean =
        p != null && p.on && day !in p.acked && day !in localAcked && GymClock.planHas(p, day, at)
}

object Lullaby {
    private fun sp(c: Context) = c.getSharedPreferences("lull", Context.MODE_PRIVATE)

    // The last state read, so the gates (called for every card and alarm) parse the prefs text only when it changed.
    @Volatile private var cache: Pair<String?, LullState?> = null to null
    fun state(c: Context): LullState? {
        val text = sp(c).getString("state", null)
        val k = cache
        if (k.first == text) return k.second
        return LullState.parse(text).also { cache = text to it }
    }

    /** The gate every alert asks: is a Lullaby sleep open right now? Prefs only (in memory after the first read), no lock. */
    fun quiet(c: Context, now: Long = System.currentTimeMillis()): Boolean = LullClock.open(state(c), now)
    /** The meeting reminders' own gate (Gate 2 ruling): quiet only until the wake time. */
    fun meetQuiet(c: Context, now: Long = System.currentTimeMillis()): Boolean = LullClock.meetOpen(state(c), now)
    /** Until when the meeting reminders wait (the wake time), or 0: the meeting plan schedules its steps from there. */
    fun meetUntil(c: Context, now: Long = System.currentTimeMillis()): Long = LullClock.meetUntil(state(c), now)

    /** From the page (bridge thread). The same message again changes nothing and writes nothing. */
    @Synchronized fun apply(c: Context, m: JSONObject) {
        val now = System.currentTimeMillis()
        val s = LullClock.parse(m, now)
        val text = s?.json()?.toString()
        if (text != sp(c).getString("state", null)) {
            val e = sp(c).edit()
            if (text == null) e.remove("state") else e.putString("state", text)
            e.commit()
            Plog.i(if (s == null) "lull: no sleep" else "lull: ${s.mode} sleep from ${s.from}, ends in ${(s.end - now) / 60_000} min, alarms ${s.alarms}")
        }
        settle(c, "page")
    }

    /** A reboot, an update or the app starting: keep the sleep (its end alarm armed again, as the system may have
     *  forgotten it), or end it if its time passed meanwhile. Off the main thread. */
    fun restore(c: Context) { forgetArmed(c); settle(c, "system") }

    @Synchronized fun settle(c: Context, from: String) {
        val now = System.currentTimeMillis()
        val s = state(c)
        val open = LullClock.open(s, now)
        // Gate 2 ruling: the meeting reminders' own edge (a Night light sleep: the wake time, before the other alerts).
        val meet = LullClock.meetOpen(s, now)
        val meetTurn = LullClock.turn(meet, sp(c).getBoolean("meetHushed", false))
        if (meetTurn != LullClock.Turn.NONE) sp(c).edit().putBoolean("meetHushed", meet).commit()
        val turn = LullClock.turn(open, sp(c).getBoolean("hushed", false))
        if (turn == LullClock.Turn.NONE && meetTurn == LullClock.Turn.RESUME) {
            Plog.i("lull: meeting reminders back ($from)")
            runCatching { MeetingReminders.restore(c) }.onFailure { Plog.i("lull: meeting reminders failed (${it.javaClass.simpleName})") }
        }
        when (turn) {
            LullClock.Turn.HUSH -> {
                sp(c).edit().putBoolean("hushed", true).commit()
                Plog.i("lull: Master alerts quiet on this phone ($from)")
                others(c, "lull start")
            }
            LullClock.Turn.RESUME -> {
                sp(c).edit().putBoolean("hushed", false).commit()
                Plog.i("lull: Master alerts back ($from)")
                others(c, "lull end")
            }
            LullClock.Turn.NONE -> {}
        }
        if (open) arm(c, LullClock.nextEdge(s!!, now)) else disarm(c)
    }

    /** Each alert owner looks again: at the start a ring that is going stops (the gym ring is kept as skipped) and notices
     *  that are up go where the owner already does that; at the end what is due comes back and the missed gym notice shows. */
    private fun others(c: Context, why: String) {
        runCatching { MeetingReminders.restore(c) }.onFailure { Plog.i("lull: meeting reminders failed (${it.javaClass.simpleName})") }
        Gym.check(c, why)
        Remind.restore(c)
        DayEnd.restore(c)
        LiveLink.phoneChanged(why)   // Master 1.89: the live link only looks now and then while a sleep is open, and holds again after
    }

    // ---------- the end of the sleep ----------
    private fun alarmIntent(c: Context) = PendingIntent.getBroadcast(c, 8101, Intent(c, LullAlarm::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    private fun arm(c: Context, end: Long) {
        if (sp(c).getLong("armed", 0) == end) return   // the page's minute resend: already armed for this end
        val am = c.getSystemService(AlarmManager::class.java)
        val at = (end + 500).coerceAtLeast(System.currentTimeMillis() + 1000)
        if (am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarmIntent(c))
        else am.setWindow(AlarmManager.RTC_WAKEUP, at, 60_000, alarmIntent(c))
        sp(c).edit().putLong("armed", end).apply()
    }
    private fun disarm(c: Context) {
        if (sp(c).getLong("armed", 0) == 0L) return
        c.getSystemService(AlarmManager::class.java).cancel(alarmIntent(c))
        sp(c).edit().remove("armed").apply()
    }
    /** After a reboot or an update the system forgot the alarm: armed again even for the same end. */
    private fun forgetArmed(c: Context) { sp(c).edit().remove("armed").commit() }
}

/** The sleep's wake time (meeting reminders back) and its end (every other Master alert back): Lullaby.settle, on the work
 *  thread (the meeting plan is sealed). */
class LullAlarm : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val app = c.applicationContext
        val done = goAsync()
        Work.post { try { Lullaby.settle(app, "alarm") } finally { done.finish() } }
    }
}
