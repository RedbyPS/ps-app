package com.cincee.ps.gos

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.VibratorManager
import android.view.Gravity
import android.view.WindowManager
import android.view.animation.OvershootInterpolator
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * The gym reminder on the phone (the developer, 2 Nov 2026). The page hands over a plan (GymClock.kt); from it the
 * shell arms ONE exact alarm at a time, for the next step:
 *  - 2 h, 1 h, 30 min and 10 min before: a notification (one per day, its words move on), with Yes (it said
 *    Acknowledge until V1.57; the developer: the button says "Yes, I'm going").
 *  - 16 min before: it RINGS. A foreground service plays the alarm sound on the alarm volume and buzzes,
 *    and a full screen card (Acknowledge, Later) comes up, over the lock screen too. The developer, 2 Nov 2026:
 *    each ring stops by itself after 10 minutes and leaves a missed-gym notification; Later is quiet for
 *    5 minutes, then it rings again (again for at most 10); Acknowledge (here, on a notification, on the
 *    Mac) ends it at any time, ringing or snoozed. GymClock.ringNow decides, from the ring kept in prefs.
 *  - It is an alarm, so it rings through Master Do Not Disturb: nothing in this file asks Dnd (the Mac's cards
 *    stay quiet under DND, web src/core/gym.ts gymQuiet).
 * Acknowledge is saved in the vault by the page ({type:"gymAck", day}), so the Mac's card goes too. While
 * it rings, the shell asks vault_probe every 20 s (a few hundred bytes): when the vault moved (the Mac's
 * Acknowledge, say), one background check lets the page sync, and its new plan stops the ring.
 * Only times are kept here, never a title: nothing about the developer's day is on the lock screen beyond "Gym".
 *
 * V1.57: nag mode (a notification every 15 minutes from 10:00 until "Yes, I'm going"), a ring time of its own
 * (22:55) and a gym across midnight all come in the plan (GymClock). And the alarms (Settings, Annoying 15 min
 * reminder, Alarms) ring with this same ring: the same service, screen, 10 minutes, Later and missed notice, with
 * the alarm's own title, words, stop button and colours. One ring at a time: a new one takes over and the one it
 * replaces leaves a missed notice. An alarm's Acknowledge goes to the page as the reminder's {type:"remAct"} done
 * for that day, so the Mac's card goes too; the Mac's Acknowledge takes it out of the plan, which ends it here.
 *
 * Master 1.89 taps189: every plan names the account whose vault made it ("owner"). Each notification, Later wait and ring
 * keeps the owner it was made for (in its action's identity and extras, and "ringOwner" for the ring), the days and
 * alarms acknowledged here are kept per owner, and an answer is kept on disk for that owner only (Taps.kt). A plan
 * from another account takes the old account's notifications and ring away; an answer that still comes from one of
 * them (an alarm's, which needs that account's plan) is refused quietly. A Yes for the gym is kept for its own account.
 */
object Gym {
    const val NOTE = "gym"
    const val RING = "gym_ring"
    internal const val NOTE_ID = 31
    internal const val RING_ID = 32
    internal const val MISSED_ID = 33
    internal const val SNOOZED_ID = 34
    private const val GOLD = "#F5C542"
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "master-gym-alarm") }

    private fun work(done: (() -> Unit)? = null, f: () -> Unit) {
        worker.execute {
            try {
                runCatching(f).onFailure { Plog.i("gym: action failed (${it.javaClass.simpleName})") }
            } finally {
                done?.invoke()
            }
        }
    }

    private fun sp(c: Context) = c.getSharedPreferences("gym", Context.MODE_PRIVATE)
    fun plan(c: Context): GymPlan? = GymClock.parse(sp(c).getString("plan", null))
    private fun fired(c: Context): Set<String> = sp(c).getStringSet("fired", emptySet())!!.toSet()
    /** Master 1.89 taps189: the account whose vault sent the plan (null: none known yet). */
    internal fun planOwner(c: Context): String? = TapOwner.of(sp(c).getString("owner", null))
    private fun ringOwner(c: Context): String? = TapOwner.of(sp(c).getString("ringOwner", null))
    /** Days acknowledged on this phone, the plan's own owner's only ("<owner>|<day>" on disk; taps189). */
    internal fun local(c: Context): Set<String> = own(c, "acked")
    /** Alarms acknowledged on this phone ("<id>:<day>"), until the page's plan says so too; the plan's own owner's only. */
    internal fun alarmLocal(c: Context): Set<String> = own(c, "alarmAcked")
    private fun own(c: Context, k: String): Set<String> {
        val all = sp(c).getStringSet(k, emptySet())!!.toSet()
        val o = planOwner(c)
        return if (o == null) all.filterNot { '|' in it }.toSet() else TapOwner.keysOf(all, o)
    }
    fun ring(c: Context): GymRing? = sp(c).getString("ringDay", null)?.let {
        GymRing(it, sp(c).getLong("ringAt", 0), sp(c).getLong("ringStart", 0), sp(c).getLong("snoozeAt", 0), sp(c).getString("ringKey", null) ?: GymClock.GYM)
    }
    fun ringDay(c: Context): String? = ring(c)?.day
    fun ringAt(c: Context): Long = ring(c)?.at ?: 0
    private fun now(c: Context, r: GymRing? = ring(c)) = GymClock.ringNow(r, plan(c), System.currentTimeMillis(), local(c), alarmLocal(c))
    fun ringing(c: Context) = now(c) == RingNow.RINGING
    /** The alarm that rings (or waits after Later) now, if it is one: its title, words, button and colours. */
    fun ringAlarms(c: Context, r: GymRing? = ring(c)): List<AlarmItem> = GymClock.alarmMembers(plan(c), r, alarmLocal(c))
    fun ringAlarm(c: Context): AlarmItem? = ringAlarms(c).firstOrNull()
    private fun refreshAlarmScreens() = main.post {
        GymRingActivity.refreshAll()
        WebHost.activity?.showActiveAlarm()
    }
    private fun saveRing(c: Context, r: GymRing) {
        sp(c).edit().putString("ringDay", r.day).putLong("ringAt", r.at).putLong("ringStart", r.start).putLong("snoozeAt", r.snoozeAt).putString("ringKey", r.key).apply()
    }

    // ---------- from the page ----------
    fun setPlan(c: Context, j: JSONObject) = work {
        val p = runCatching { GymClock.from(j) }.getOrNull() ?: return@work
        // Master 1.89 taps189: whose plan. Another account's plan takes the old one's notifications and ring away, and starts its
        // own steps afresh. fix2 (Astra M7): what this phone kept before 1.89 (no owner) is never given to an account.
        val was = planOwner(c)
        val owner = TapOwner.of(if (j.isNull("account")) null else j.optString("account")) ?: was
        val switched = was != null && owner != was
        if (switched) leaveOwner(c)
        val acked = sp(c).getStringSet("acked", emptySet())!!.toSet()
        val alarmAcked = sp(c).getStringSet("alarmAcked", emptySet())!!.toSet()
        // Days the vault knows are acknowledged no longer need this phone's own copy (this owner's; another owner's stay
        // until their day is past).
        val oldest = GymClock.minusDay(today())
        val keep = TapOwner.keepLocal(acked, owner, { it < oldest }, { it in p.acked })
        val keepAlarms = TapOwner.keepLocal(alarmAcked, owner, { it.takeLast(10) < oldest })
        val forgotten = if (switched) emptySet() else GymClock.forgetMoved(plan(c), p, fired(c))
        sp(c).edit().putStringSet("fired", forgotten).putString("plan", GymClock.toJson(p).toString()).putStringSet("acked", keep).putStringSet("alarmAcked", keepAlarms)
            .putString("owner", owner).apply()
        // 1.60: a reminder or missed notice up for a gym time the saved settings no longer have (moved from morning to
        // night, a day switched off) goes away; the ring and the next alarm are re-worked by check() below.
        sp(c).getString("noteDay", null)?.let { d -> if (d in p.acked || !p.on || !GymClock.planHas(p, d, sp(c).getLong("noteAt", 0))) cancelNote(c) }
        settle(c, "plan")   // acknowledged on the Mac: the ring (or Later's wait) ends here
    }

    /** The alarm, a reboot, an update, a new plan or the ring service: settle the ring, fire what is due now
     *  (never late), arm the next. */
    fun check(c: Context, from: String, done: (() -> Unit)? = null) = work(done) { settle(c, from) }

    private fun settle(c: Context, from: String) {
        val p = plan(c)
        val now = System.currentTimeMillis()
        val saved = ring(c)
        val r = GymClock.adoptPriorityRing(p, saved)
        var f = fired(c)
        if (r != null && r != saved) saveRing(c, r)
        if (r?.priorityBatch == true) f = f + "${r.key}:${r.at}:${r.day}"
        // Master 1.88 Lullaby (Lullaby.kt, contract D4 and D4b): while a sleep is open the gym ring, the gym reminders and the
        // Priority 1 alarm stay quiet; alarms set at a time in Settings still ring. A gym ring kept quiet is remembered and
        // leaves the missed gym notice after waking (below).
        val hush = Lullaby.quiet(c, now)
        val state = now(c, r)
        when {
            state == RingNow.DONE -> { Plog.i("gym: ring over (acknowledged or switched off)"); endRing(c) }
            // Going (or waiting after Later) as the sleep began, Later's 5 minutes up inside it, or its 10 minutes over while
            // Master was not running: it stops and never rings again; a gym ring's missed notice waits until after waking.
            hush && r != null && LullClock.hushesRing(r.key) && state in setOf(RingNow.RINGING, RingNow.SNOOZED, RingNow.AGAIN, RingNow.MISSED) -> {
                Plog.i("gym: ring stopped, a Lullaby sleep is open"); endRing(c); hushed(c, r)
            }
            state == RingNow.MISSED -> { Plog.i("gym: rang 10 minutes unanswered, missed"); val a = ringAlarm(c); val ro = ringOwner(c); endRing(c); missed(c, r!!, a, owner = ro ?: planOwner(c)) }
            state == RingNow.AGAIN -> { Plog.i("gym: Later is up, ringing again"); startRing(c, GymClock.again(r!!, now)) }
            else -> {}
        }
        for (s in GymClock.dueNow(p, now, f, local(c))) {
            f = f + s.id
            if (hush) { if (s.ring) hushed(c, GymRing(s.day, s.at, now)); Plog.i("gym: ${if (s.ring) "ring" else "reminder"} kept quiet, a Lullaby sleep is open ($from)"); continue }
            if (s.ring) startRing(c, GymRing(s.day, s.at, now)) else note(c, s, p!!)
            Plog.i("gym: ${if (s.ring) "ring" else if (s.nag) "nag reminder" else "reminder ${s.mins} min"} ($from)")
        }
        val alarms = GymClock.alarmsDue(p, now, f, alarmLocal(c))
        val alarm = alarms.firstOrNull()
        if (alarm != null) {
            f = f + alarm.occurrenceKey
            if (hush && LullClock.hushesAlarm(alarm)) Plog.i("gym: Priority 1 alarm kept quiet, a Lullaby sleep is open ($from)")
            else { startRing(c, GymClock.alarmRing(alarm, now)); Plog.i("gym: alarm ring ($from)") }
        }
        if (!hush) afterSleep(c, p)
        sp(c).edit().putStringSet("fired", GymClock.prune(f, today())).apply()
        arm(c)
        refreshAlarmScreens()
    }
    fun restore(c: Context, done: (() -> Unit)? = null) = work(done) {
        settle(c, "system")
        // Rebooted mid ring: it goes on for what is left of its 10 minutes (Later's wait is armed by check).
        if (ringing(c)) runCatching { c.startForegroundService(Intent(c, GymRingService::class.java)) }
    }

    private fun today() = java.time.LocalDate.now().toString()

    // ---------- the alarm ----------
    private fun alarmIntent(c: Context) = PendingIntent.getBroadcast(c, 3101, Intent(c, GymAlarm::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    private fun arm(c: Context) {
        val am = c.getSystemService(AlarmManager::class.java)
        am.cancel(alarmIntent(c))
        val p = plan(c)
        val n = GymClock.next(p, System.currentTimeMillis(), fired(c), local(c))
        val a = GymClock.nextAlarm(p, System.currentTimeMillis(), fired(c), alarmLocal(c))
        // The ring needs the alarm too: Later's ring again, or its 10 minutes being up.
        val r = ring(c)
        val w = GymClock.ringWake(r)
        val (due, ringing) = listOfNotNull(n?.let { it.due to it.ring }, a?.let { it.at to true }, w?.let { it to (r!!.snoozeAt > 0) }).minByOrNull { it.first } ?: return
        val at = due.coerceAtLeast(System.currentTimeMillis() + 1000)
        // A ring is a real alarm clock (the system keeps it exact through Doze and shows the alarm icon);
        // the rest use the same exact alarms as the 10 minute call alerts.
        if (ringing && am.canScheduleExactAlarms()) am.setAlarmClock(AlarmManager.AlarmClockInfo(at, Notifier.openIntent(c, "fitness", 3102)), alarmIntent(c))
        else if (am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarmIntent(c))
        else am.setWindow(AlarmManager.RTC_WAKEUP, at, 60_000, alarmIntent(c))
    }

    // ---------- the four reminders ----------
    private fun nm(c: Context) = c.getSystemService(NotificationManager::class.java)
    private fun can(c: Context) = c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    const val YES = "Yes, I'm going"
    /** taps189: the owner of the plan or ring it answers is in its identity and extras (captured now, when it is made). */
    private fun ackIntent(c: Context, day: String, key: String = GymClock.GYM, owner: String?) = PendingIntent.getBroadcast(c, Notifier.nid("gymack$key$day"),
        Intent(c, GymAction::class.java).setData(android.net.Uri.parse(TapOwner.uri(owner, "gym:$key:$day"))).putExtra("day", day).putExtra("key", key).putExtra("owner", owner),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    /** taps189: a plan from another account. What this phone shows for the old one goes, quietly (no missed notice). */
    private fun leaveOwner(c: Context) {
        Plog.i("gym: the plan is another account's now, the earlier one's notifications go")
        val old = plan(c)
        if (ring(c) != null) endRing(c)
        cancelNote(c)
        nm(c).cancel(SNOOZED_ID)
        old?.alarms?.forEach { nm(c).cancel(missedId("a:${it.id}")) }
        nm(c).cancel(missedId(GymClock.PRIORITY_BATCH))
        sp(c).edit().remove("lullDay").remove("lullAt").remove("ringOwner").apply()
    }
    private fun note(c: Context, s: GymStep, p: GymPlan) {
        if (!can(c)) return
        val item = p.items.firstOrNull { it.day == s.day }
        val ringAt = item?.ring?.takeIf { it > 0 } ?: (s.at - p.ring * 60_000L)
        val n = Notification.Builder(c, NOTE)
            .setSmallIcon(R.drawable.ic_stat_master).setColor(Color.parseColor(GOLD))
            .setContentTitle(if (s.nag) "Going to the gym today?" else GymClock.title(s.at, System.currentTimeMillis()))
            .setContentText(if (s.nag) "Gym at ${hm(s.at)}. Your phone rings at ${hm(ringAt)} unless you say Yes." else "At ${hm(s.at)}. Your phone rings at ${hm(ringAt)}.")
            .setWhen(s.at).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(false)
            .setTimeoutAfter(((item?.end?.takeIf { it > 0 } ?: (s.at + 90 * 60_000L)) - System.currentTimeMillis()).coerceAtLeast(60_000L))
            .setContentIntent(Notifier.openIntent(c, "fitness", 3103))
            .addAction(Notification.Action.Builder(null, YES, ackIntent(c, s.day, owner = planOwner(c))).build())
            .setGroup("gym")
            .build()
        sp(c).edit().putString("noteDay", s.day).putLong("noteAt", s.at).putString("noteOwner", planOwner(c)).apply()
        nm(c).notify(NOTE_ID, n)
    }
    private fun cancelNote(c: Context) { nm(c).cancel(NOTE_ID); nm(c).cancel(MISSED_ID); sp(c).edit().remove("noteDay").remove("noteAt").remove("noteOwner").apply() }
    private fun missedId(key: String) = if (key == GymClock.GYM) MISSED_ID else Notifier.nid("alarm-missed-$key")
    private fun hm(at: Long) = java.time.Instant.ofEpochMilli(at).atZone(java.time.ZoneId.systemDefault()).toLocalTime().toString().take(5)

    /** It rang 10 minutes and nobody answered (or another ring took over): one notification that stays, with its Yes. */
    private fun missed(c: Context, r: GymRing, a: AlarmItem?, slept: Boolean = false, owner: String? = ringOwner(c) ?: planOwner(c)) {
        if (!can(c)) return
        val alarm = r.key != GymClock.GYM
        val n = Notification.Builder(c, NOTE)
            .setSmallIcon(R.drawable.ic_stat_master).setColor(colour(a?.accent, GOLD))
            .setContentTitle(if (alarm) "Missed alarm" else "Missed gym alarm")
            .setContentText(when {
                alarm -> "${a?.title ?: "Alarm"} at ${hm(r.at)}. It rang for 10 minutes."
                slept -> "Gym at ${hm(r.at)}. It stayed quiet while you slept."   // Master 1.88 Lullaby: it never rang
                else -> "Gym at ${hm(r.at)}. It rang for 10 minutes."
            })
            .setCategory(Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(Notifier.openIntent(c, if (alarm) "list" else "fitness", 3105))
            // Master 1.73: an alarm that wants its word typed (the Priority 1 alarm) is never stopped by one tap here.
            .apply { if (!r.priorityBatch && (a == null || a.word.isEmpty())) addAction(Notification.Action.Builder(null, if (alarm) a?.yes ?: "Acknowledge" else YES, ackIntent(c, r.day, r.key, owner)).build()) }
            .setGroup("gym")
            .build()
        if (!alarm) sp(c).edit().putString("noteDay", r.day).putLong("noteAt", r.at).putString("noteOwner", owner).apply()
        nm(c).notify(missedId(r.key), n)
    }
    /** Master 1.88 Lullaby: a gym ring the sleep kept quiet, remembered (the newest; one gym ring a day) for afterSleep. */
    private fun hushed(c: Context, r: GymRing) {
        if (r.key != GymClock.GYM) return   // the Priority 1 alarm leaves no notice; its tasks are still in the list
        sp(c).edit().putString("lullDay", r.day).putLong("lullAt", r.at).apply()
    }
    /** After waking: the usual missed gym notice for the ring the sleep kept quiet, unless that day was acknowledged
     *  meanwhile (on the Mac, say), the gym was switched off, or its time moved. */
    private fun afterSleep(c: Context, p: GymPlan?) {
        val day = sp(c).getString("lullDay", null) ?: return
        val at = sp(c).getLong("lullAt", 0)
        sp(c).edit().remove("lullDay").remove("lullAt").apply()
        if (LullClock.missedAfter(p, day, at, local(c))) { Plog.i("gym: missed notice for the ring kept quiet in the sleep"); missed(c, GymRing(day, at, at), null, slept = true, owner = planOwner(c)) }
    }
    private fun colour(hex: String?, def: String) = runCatching { Color.parseColor(hex ?: def) }.getOrDefault(Color.parseColor(def))

    // ---------- the ring ----------
    private fun startRing(c: Context, r: GymRing) {
        // One ring at a time: another one still ringing or waiting after Later gives way and leaves a missed notice.
        val old = ring(c)
        if (old != null && (old.key != r.key || old.day != r.day) && now(c, old) in setOf(RingNow.RINGING, RingNow.SNOOZED, RingNow.AGAIN)) {
            Plog.i("gym: a new ring takes over, the one before is missed")
            missed(c, old, GymClock.alarmOf(plan(c), old))
        }
        saveRing(c, r)
        sp(c).edit().putString("ringOwner", planOwner(c)).apply()   // taps189: the ring answers for the plan's owner now
        nm(c).cancel(SNOOZED_ID)
        runCatching { c.startForegroundService(Intent(c, GymRingService::class.java)) }.onFailure {
            // The exact alarm lets Master start the service; if the system refuses anyway, the card and one long buzz still come.
            Plog.i("gym: no ring service (${it.javaClass.simpleName}), notification only")
            if (can(c)) nm(c).notify(RING_ID, ringNotice(c))
            Buzz.once(c)
        }
        RingScreen.bring(c, GymRingActivity::class.java, RING, "gym")   // 1.72: the card at once, over other apps and the lock screen
    }
    /** Quiet now: no sound, no ring card. The ring itself is kept (Later). */
    private fun silence(c: Context) {
        c.stopService(Intent(c, GymRingService::class.java))
        nm(c).cancel(RING_ID)
        main.post { GymRingActivity.closeAll() }
    }
    /** The ring is over: acknowledged, switched off, or missed. */
    private fun endRing(c: Context) {
        sp(c).edit().remove("ringDay").remove("ringAt").remove("ringStart").remove("snoozeAt").remove("ringKey").remove("ringOwner").apply()
        silence(c)
        nm(c).cancel(SNOOZED_ID)
    }

    /** Later (the ring card or its notification): quiet for 5 minutes, then it rings again. */
    fun later(c: Context, from: String, done: (() -> Unit)? = null) = work(done) {
        val r = ring(c) ?: return@work
        if (!ringing(c) || r.priorityBatch || ringAlarm(c)?.one == true) return@work
        val a = ringAlarm(c)
        val s = GymClock.later(r, System.currentTimeMillis())
        saveRing(c, s)
        silence(c)
        // On the ring's channel: no sound and no buzz of its own, so the wait itself is quiet.
        if (can(c)) nm(c).notify(SNOOZED_ID, Notification.Builder(c, RING)
            .setSmallIcon(R.drawable.ic_stat_master).setColor(colour(a?.accent, GOLD))
            .setContentTitle(if (a != null) "${a.title} again in 5 minutes" else "Gym alarm in 5 minutes")
            .setContentText(if (a != null) "Rings again at ${hm(s.snoozeAt)}." else "Gym at ${hm(r.at)}. Rings again at ${hm(s.snoozeAt)}.")
            .setCategory(Notification.CATEGORY_REMINDER).setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true).setOngoing(true)
            .setContentIntent(Notifier.openIntent(c, if (a != null) "list" else "fitness", 3106))
            .addAction(Notification.Action.Builder(null, a?.yes ?: YES, ackIntent(c, r.day, r.key, ringOwner(c))).build())
            .setGroup("gym").build())
        arm(c)
        refreshAlarmScreens()
        Plog.i("gym: Later, rings again in 5 minutes ($from)")
    }

    /** The full screen card while it rings (over the lock screen; "Gym" and the time only). */
    fun ringNotice(c: Context): Notification {
        val time = hm(ringAt(c))
        val full = PendingIntent.getActivity(c, 3104, Intent(c, GymRingActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val day = ringDay(c) ?: today()
        val r = ring(c)
        val alarms = ringAlarms(c, r)
        val a = alarms.firstOrNull()
        return Notification.Builder(c, RING)
            .setSmallIcon(R.drawable.ic_stat_master).setColor(colour(a?.accent, GOLD))
            .setContentTitle(if (a != null) "${a.title} at $time" else "Gym at $time")
            .setContentText(when {
                r?.priorityBatch == true && alarms.size > 1 -> "${alarms.size} unfinished tasks"
                a != null && a.text.isNotEmpty() -> a.text
                else -> "Rings up to 10 minutes. Later: again in 5."
            })
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(true).setOnlyAlertOnce(true)
            .setFullScreenIntent(full, true)
            .setContentIntent(full)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            // Master 1.73: an alarm that wants a word typed (the Priority 1 alarm's "yes") has no stop button here: a tap opens its card.
            .apply { if (r?.priorityBatch != true && (a == null || a.word.isEmpty())) addAction(Notification.Action.Builder(null, a?.yes ?: YES, ackIntent(c, day, r?.key ?: GymClock.GYM, ringOwner(c))).build()) }
            .apply { if (r?.priorityBatch != true && a?.one != true) addAction(Notification.Action.Builder(null, a?.later ?: "Later", laterIntent(c)).build()) }   // Master 1.73: the P1 alarm has one button
            .build()
    }
    private fun laterIntent(c: Context) = PendingIntent.getBroadcast(c, 3107, Intent(c, GymAction::class.java).putExtra("op", "later"),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** Acknowledge (or "Yes, I'm going") on this phone, for the gym or an alarm by its key. `owner`: the account the
     *  notification was made for (taps189). */
    fun ack(c: Context, day: String, key: String, from: String, owner: String?, done: (() -> Unit)? = null) = work(done) {
        when {
            key == GymClock.PRIORITY_BATCH -> return@work   // Requires the typed confirmation on its alarm screen.
            key.startsWith("a:") -> {
                // taps189: an alarm is answered from its own account's plan only; one from an earlier account's notification is refused.
                if (owner != planOwner(c)) { Plog.i("gym: an answer from an earlier account's notification was refused"); return@work }
                val active = ring(c)
                val id = key.removePrefix("a:")
                val item = plan(c)?.alarms?.firstOrNull { it.id == id && it.day == day }
                if (item?.word?.isNotEmpty() == true) return@work
                acknowledgeAlarms(c, listOf(id), day, from, active?.let { it.key == key && it.day == day } == true, owner)
            }
            key == GymClock.GYM -> acknowledgeGym(c, day, from, owner)
        }
    }

    fun acknowledgeRing(c: Context, expected: GymRing, typed: String?, done: () -> Unit) = work {
        if (ring(c) != expected || !ringing(c)) {
            refreshAlarmScreens()
            return@work
        }
        val owner = ringOwner(c)   // taps189: the account the ring was started for
        // fix2 (Astra High 5): an answer that could not be kept leaves the ring and its card up, to be answered again.
        if (expected.key == GymClock.GYM) { if (!acknowledgeGym(c, expected.day, "ring", owner)) return@work }
        else {
            if (owner != planOwner(c)) { refreshAlarmScreens(); return@work }
            val alarms = ringAlarms(c, expected)
            if (alarms.isEmpty() || !alarms.all { GymClock.confirms(it, typed) }) {
                refreshAlarmScreens()
                return@work
            }
            if (!acknowledgeAlarms(c, alarms.map { it.id }, expected.day, "ring", stop = true, owner = owner)) return@work
        }
        main.post { done() }
    }
    /** An alarm's Acknowledge: the reminder's "done" for that day for every task it answers, kept on disk in ONE checked
     *  write (fix2, Astra High 5), and only then quiet here (the vault then has it and the Mac's card goes). Not kept: the
     *  ring, its card and its notices stay, to be answered again. True when it was kept. */
    private fun acknowledgeAlarms(c: Context, ids: List<String>, day: String, from: String, stop: Boolean, owner: String?): Boolean {
        if (!Regex("""^\d{4}-\d{2}-\d{2}$""").matches(day) || ids.any { !Regex("""^[a-z0-9]{1,16}$""").matches(it) }) return false
        val at = System.currentTimeMillis()
        val actions = ids.map { id ->
            JSONObject().put("type", "remAct").put("id", id).put("act", "done").put("day", day).put("at", at).put("by", "phone")
        }
        // taps189: on disk first (Taps.kt), only to the account the alarm rang for; all of its tasks or none.
        if (!Taps.keepAll(c, owner, actions)) { Plog.i("gym: an alarm answer was not kept, it stays up ($from)"); refreshAlarmScreens(); return false }
        sp(c).edit().putStringSet("alarmAcked", sp(c).getStringSet("alarmAcked", emptySet())!! + ids.map { TapOwner.scoped(owner, "$it:$day") }).apply()
        val active = ring(c)
        if (stop) endRing(c)
        ids.forEach { nm(c).cancel(missedId("a:$it")) }
        if (stop && active?.priorityBatch == true) nm(c).cancel(missedId(active.key))
        arm(c)
        Plog.i("gym: ${ids.size} alarm tasks acknowledged ($from)")
        if (owner != WebHost.ownerAccount) Reminds.saveSoon(c)
        refreshAlarmScreens()
        return true
    }
    /** Yes on this phone (the ring card or a notification): quiet here at once, then saved in the vault. */
    private fun acknowledgeGym(c: Context, day: String, from: String, owner: String?): Boolean {
        if (!Regex("""^\d{4}-\d{2}-\d{2}$""").matches(day)) return false
        // taps189: on disk first, for the account the notification or ring was made for (Taps.kt). fix2 (Astra High 5): not
        // kept, nothing here changes: the ring, its card and the notification stay, to be answered again.
        if (!Taps.keep(c, owner, JSONObject().put("type", "gymAck").put("day", day))) { Plog.i("gym: a Yes was not kept, it stays up ($from)"); refreshAlarmScreens(); return false }
        sp(c).edit().putStringSet("acked", sp(c).getStringSet("acked", emptySet())!! + TapOwner.scoped(owner, day)).apply()
        // Only what belongs to that same account goes quiet: another account's ring or notice is left as it is.
        ring(c)?.takeIf { it.key == GymClock.GYM && it.day == day && ringOwner(c) == owner }?.let { endRing(c) }
        if (sp(c).getString("noteOwner", null).let { it == null || it == owner }) cancelNote(c)
        arm(c)
        Plog.i("gym: acknowledged ($from)")
        if (owner != WebHost.ownerAccount) Reminds.saveSoon(c)   // a background check soon carries it to the vault, so the Mac card goes too
        refreshAlarmScreens()
        return true
    }

    /** While it rings and the screen is off: one background check when the vault moved (see the header). */
    fun syncSoon(c: Context) {
        if (!Prefs.background(c)) return
        WorkManager.getInstance(c).enqueueUniqueWork("ps-gym-sync", ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<PulseWorker>().setInputData(workDataOf("force" to true)).build())
    }

    /** No ring service: one long buzz at least (alarm vibration ignores silent mode). */
    object Buzz {
        private val PATTERN = longArrayOf(0, 900, 300, 900, 300, 900, 300, 1400)
        fun once(c: Context) = runCatching {
            c.getSystemService(VibratorManager::class.java).defaultVibrator
                .vibrate(VibrationEffect.createWaveform(PATTERN, -1), VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
        }
        fun loop(c: Context) = runCatching {
            c.getSystemService(VibratorManager::class.java).defaultVibrator
                .vibrate(VibrationEffect.createWaveform(longArrayOf(0, 900, 600), 1), VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
        }
        fun stop(c: Context) = runCatching { c.getSystemService(VibratorManager::class.java).defaultVibrator.cancel() }
    }
}

/** Plays the ring until Acknowledge, Later or its 10 minutes are up. Started by the gym alarm (an exact alarm may start a foreground service). */
class GymRingService : Service() {
    private val h = Handler(Looper.getMainLooper())
    private var player: MediaPlayer? = null
    private val bg = Executors.newSingleThreadExecutor()
    private var lastProbe: String? = null
    private val poll = object : Runnable {
        override fun run() {
            val c = this@GymRingService
            if (!Gym.ringing(c)) { Gym.check(c, "ring"); return }
            bg.execute {
                val p = Pulse.probe(c)
                if (p != null && lastProbe != null && p != lastProbe) h.post { Gym.syncSoon(c) }
                if (p != null) lastProbe = p
            }
            h.postDelayed(this, 20_000)
        }
    }

    /** Its 10 minutes are up: check ends it and leaves the missed notification (the exact alarm does too). */
    private val end = Runnable { Gym.check(this, "ring") }

    override fun onBind(i: Intent?): IBinder? = null
    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        val r = Gym.ring(this)
        if (r == null || !Gym.ringing(this)) { stopSelf(); return START_NOT_STICKY }
        startForeground(Gym.RING_ID, Gym.ringNotice(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        if (player == null) play()
        h.removeCallbacks(poll); h.postDelayed(poll, 20_000)
        h.removeCallbacks(end); h.postDelayed(end, (r.start + GymClock.RING_FOR - System.currentTimeMillis()).coerceAtLeast(0) + 500)
        return START_STICKY
    }
    private fun play() {
        val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        val uri = RingtoneManager.getActualDefaultRingtoneUri(this, RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        player = runCatching {
            MediaPlayer().apply { setAudioAttributes(attrs); setDataSource(this@GymRingService, uri); isLooping = true; prepare(); start() }
        }.getOrNull() ?: runCatching { MediaPlayer.create(this, R.raw.rest_over, attrs, 0)?.apply { isLooping = true; start() } }.getOrNull()
        if (player == null) Plog.i("gym: no ring sound, buzz only")
        Gym.Buzz.loop(this)
    }
    override fun onDestroy() {
        h.removeCallbacks(poll); h.removeCallbacks(end)
        runCatching { player?.stop(); player?.release() }
        player = null
        Gym.Buzz.stop(this)
        bg.shutdownNow()
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }
}

/** The gym alarm: whatever step is due now. */
class GymAlarm : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val pending = goAsync()
        Gym.check(c.applicationContext, "alarm") { pending.finish() }
    }
}
/** Acknowledge on a gym notification or on the ring's notification; Later on the ring's notification. */
class GymAction : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (i.getStringExtra("op") == "later") {
            val pending = goAsync()
            Gym.later(c.applicationContext, "notification") { pending.finish() }
        } else {
            val day = i.getStringExtra("day") ?: return
            val pending = goAsync()
            Gym.ack(c.applicationContext, day, i.getStringExtra("key") ?: GymClock.GYM, "notification", TapOwner.of(i.getStringExtra("owner"))) { pending.finish() }
        }
    }
}

/** The full screen card while it rings: over the lock screen, the screen turned on, a big Yes (or the alarm's own button) and Later. */
class GymRingActivity : ComponentActivity() {
    companion object {
        private val open = HashSet<GymRingActivity>()
        fun closeAll() { open.toList().filter { it.meeting == null }.forEach { it.finish() } }
        fun refreshAll() { open.toList().forEach { it.refresh() } }
        fun refreshMeetingPrivacy() { open.toList().forEach { it.meeting?.refreshPrivacy() } }
        fun closeMeetingCards(keys: Set<String>? = null) {
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                open.toList().filter { it.meeting?.let { card -> keys == null || card.key in keys } == true }.forEach { it.finish() }
            }
        }
    }
    private var displayed: GymRing? = null
    private var displayedAlarms = emptyList<AlarmItem>()
    private var meeting: MeetingRingCard? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        setShowWhenLocked(true); setTurnScreenOn(true)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        open.add(this)
        // Back leaves the alarm running and returns to the app's Open alarm button.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { finish() }
        })
        route(intent)
    }

    private fun refresh() {
        if (isFinishing || isDestroyed || meeting != null) return
        val ring = Gym.ring(this)
        if (ring == null || !Gym.ringing(this)) { finish(); return }
        val alarms = Gym.ringAlarms(this, ring)
        if (displayed == ring && displayedAlarms == alarms) return
        val animate = displayed != ring
        displayed = ring
        displayedAlarms = alarms
        render(ring, alarms, animate)
    }

    private fun render(ring: GymRing, alarms: List<AlarmItem>, animate: Boolean) {
        val d = resources.displayMetrics.density
        fun dp(v: Int) = (v * d).toInt()
        val at = ring.at
        val time = java.time.Instant.ofEpochMilli(at).atZone(java.time.ZoneId.systemDefault()).toLocalTime().toString().take(5)
        // The gym's gold look, or the alarm's own (V1.57): its title in the orb, its words, its stop button, its colours.
        val a = alarms.firstOrNull()
        val batch = ring.priorityBatch && alarms.size > 1
        fun col(hex: String?, def: String) = runCatching { Color.parseColor(hex ?: def) }.getOrDefault(Color.parseColor(def))
        val bg = col(a?.bg, "#0B0C0E")
        val accent = col(a?.accent, "#F5C542")
        // V1.58: an alarm's words, smaller words and the words on its accent come from its background and accent
        // (RemInk), so a light alarm (Paper, white, cream) reads like a dark one.
        val look = a?.let { RemInk.alarm(it.bg, it.accent, it.ink) }
        val ink = if (look != null) col(look.ink, "#F4F6F2") else Color.parseColor("#F4F6F2")
        val soft = if (look != null) col(look.sub, "#F4F6F2") else Color.parseColor("#FFE7A3")
        val onAcc = if (look != null) col(look.on, "#0B0C0E") else Color.parseColor("#0B0C0E")
        val hintInk = if (look != null) col(look.hint, "#F4F6F2") else (ink and 0x00FFFFFF) or (0x9E shl 24)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
            setBackgroundColor(bg); setPadding(dp(28), dp(40), dp(28), dp(40))
        }
        val orbText = a?.title?.uppercase() ?: "GYM"
        val orb = TextView(this).apply {
            text = orbText; textSize = if (orbText.length <= 4) 22f else if (orbText.length <= 9) 16f else 12f
            typeface = Typeface.DEFAULT_BOLD; gravity = Gravity.CENTER; letterSpacing = .2f; maxLines = 3
            setTextColor(onAcc); setPadding(dp(10), dp(10), dp(10), dp(10))
            background = GradientDrawable().apply {
                if (a != null) { setColor(accent) } else { colors = intArrayOf(Color.parseColor("#FFE08A"), Color.parseColor("#F5C542"), Color.parseColor("#C9971C")) }
                shape = GradientDrawable.OVAL
            }
            layoutParams = LinearLayout.LayoutParams(dp(132), dp(132))
        }
        val big = TextView(this).apply {
            text = time; textSize = 64f; typeface = Typeface.create(Typeface.DEFAULT, 900, false); gravity = Gravity.CENTER
            setTextColor(ink); setPadding(0, dp(28), 0, 0)
        }
        val sub = TextView(this).apply {
            text = if (batch) "${alarms.size} unfinished tasks" else a?.text ?: GymClock.title(at, System.currentTimeMillis())
            textSize = 20f; gravity = Gravity.CENTER
            setTextColor(soft); setPadding(0, dp(4), 0, dp(if (batch) 12 else 40))
        }
        val taskList = if (batch) LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, 0, 0, dp(18))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
            for (alarm in alarms) addView(TextView(this@GymRingActivity).apply {
                text = "•  ${alarm.text}"; textSize = 18f; setTextColor(ink)
                setPadding(dp(10), dp(6), dp(10), dp(6))
            })
        } else null
        // Master 1.73: the Priority 1 alarm wants its word ("yes") typed before its button stops it, the Annoying reminder's own box and
        // words (RemRing.kt): "Type yes", and "Only yes clears this" after a wrong try. Other alarms and the gym: one tap, as before.
        val word = a?.word.orEmpty()
        val field = android.widget.EditText(this).apply {
            hint = "Type $word"; textSize = 20f; gravity = Gravity.CENTER; setTextColor(ink); setHintTextColor(hintInk)
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = android.view.inputmethod.EditorInfo.IME_ACTION_DONE; setSingleLine()
            background = GradientDrawable().apply { setColor(Color.TRANSPARENT); setStroke(dp(2), accent); cornerRadius = 18 * d }
            setPadding(dp(14), dp(14), dp(14), dp(14))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
        }
        val wrong = TextView(this).apply { textSize = 15f; gravity = Gravity.CENTER; setTextColor(hintInk); setPadding(0, 0, 0, dp(10)); visibility = android.view.View.GONE }
        fun stop(v: android.view.View) {
            val typed = field.text?.toString()
            if (!alarms.all { GymClock.confirms(it, typed) }) { wrong.text = "Only $word clears this"; wrong.visibility = android.view.View.VISIBLE; return }
            v.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM)
            Gym.acknowledgeRing(applicationContext, ring, typed) { finish() }
        }
        val ack = Button(this).apply {
            text = a?.yes ?: Gym.YES; isAllCaps = false; textSize = 22f; typeface = Typeface.DEFAULT_BOLD; setTextColor(onAcc)
            stateListAnimator = null
            background = GradientDrawable().apply { setColor(accent); cornerRadius = 99 * d }
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(76))
            setOnClickListener { stop(it) }
        }
        field.setOnEditorActionListener { _, id, _ -> if (id == android.view.inputmethod.EditorInfo.IME_ACTION_DONE) { stop(ack); true } else false }
        val later = Button(this).apply {
            text = a?.later ?: "Later"; isAllCaps = false; textSize = 19f; typeface = Typeface.DEFAULT_BOLD; setTextColor(soft)
            stateListAnimator = null
            background = GradientDrawable().apply { setColor(Color.TRANSPARENT); setStroke(dp(2), accent); cornerRadius = 99 * d }
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(60)).apply { topMargin = dp(14) }
            setOnClickListener {
                performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM)
                Gym.later(applicationContext, "ring")
                finish()
            }
        }
        val hint = TextView(this).apply {
            text = if (a != null && a.one && word.isNotEmpty()) "Type $word, then ${a.yes}. It stops here and on your Mac."   // Master 1.73: the Priority 1 alarm
                else if (a != null && a.one) "${a.yes} stops it here and on your Mac."
                else if (a != null) "${a.yes} stops it here and on your Mac. ${a.later} rings again in 5 minutes."
                else "${Gym.YES} stops it here and on your Mac. Later rings again in 5 minutes."
            textSize = 14f; gravity = Gravity.CENTER
            setTextColor(hintInk); setPadding(0, dp(14), 0, 0)
        }
        listOfNotNull(orb, big, sub, taskList, field.takeIf { word.isNotEmpty() }, wrong.takeIf { word.isNotEmpty() },
            ack, later.takeIf { word.isEmpty() && a?.one != true }, hint).forEach(root::addView)
        setContentView(ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(bg)
            addView(root)
        })
        if (animate) {
            orb.scaleX = .6f; orb.scaleY = .6f; orb.alpha = 0f
            orb.animate().scaleX(1f).scaleY(1f).alpha(1f).setDuration(520).setInterpolator(OvershootInterpolator(1.6f)).start()
        }
        breathe(orb)
    }
    private fun breathe(v: android.view.View) {
        v.animate().scaleX(1.06f).scaleY(1.06f).setStartDelay(600).setDuration(700).withEndAction {
            v.animate().scaleX(1f).scaleY(1f).setStartDelay(0).setDuration(700).withEndAction { if (!isFinishing && v.isAttachedToWindow) breathe(v) }.start()
        }.start()
    }
    override fun onResume() { super.onResume(); refresh(); meeting?.refreshPrivacy() }
    override fun onPause() { meeting?.redact(); super.onPause() }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); route(intent) }
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) meeting?.focused() else meeting?.redact()
    }
    private fun route(i: Intent) {
        val wasMeeting = meeting != null
        meeting?.dispose()
        meeting = MeetingReminders.request(i)?.let { MeetingRingCard(this, it) }
        if (wasMeeting) displayed = null
        if (meeting == null) refresh() else meeting?.open()
    }
    override fun onDestroy() { meeting?.dispose(); open.remove(this); super.onDestroy() }
}

