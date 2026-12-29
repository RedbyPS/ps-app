package com.cincee.ps.gos

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.service.quicksettings.TileService
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import org.json.JSONObject
import java.util.concurrent.TimeUnit

object Receivers {
    fun alarm(c: Context, id: String): PendingIntent = PendingIntent.getBroadcast(c, Notifier.nid("alarm$id"),
        Intent(c, Alarm::class.java).putExtra("id", id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** Master 1.89 taps189: a card's action carries the account whose vault posted the card (its owner, captured when the
     *  notification is made) in its identity and its extras, so the tap is kept for that account only (Taps.kt). A G Squad
     *  card also carries its time, so a Dismiss replayed after a restart still knows what it saw. */
    /** fix2 (Astra M5): and the card's revision (the email it showed), in the identity and the tap, so a tap answers that
     *  revision only: a newer email in the same thread is never dismissed or put off by it. */
    fun cardAction(c: Context, id: String, action: String, owner: String?, cardAt: String? = null, rev: String? = null): PendingIntent = PendingIntent.getBroadcast(c, Notifier.nid("$action$id"),
        Intent(c, CardAction::class.java).setData(android.net.Uri.parse(TapOwner.uri(owner, "card:$action:$id:${rev ?: ""}")))
            .putExtra("id", id).putExtra("action", action).putExtra("owner", owner).putExtra("cardAt", cardAt).putExtra("rev", rev),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    // Master 1.89 taps189: flushPending is gone. Taps wait in Taps.kt (one file, a checked durable write, each with its owner)
    // and go to the page only for their own account. What a build before this one left in the "pending" prefs ("dismiss",
    // "remind", "gym", "rem", "day", "done") names no account: it stays there and is never sent to whoever opens next
    // (the 1.88 Gate 2 decision).

    /** 10 minutes before a call. The schedule is sealed (Keystore), so it is read on the work thread, never the main one. */
    class Alarm : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val step = i.getStringExtra("meetingStep")
            val id = i.getStringExtra("id")
            if (step == null && id == null) return
            val app = c.applicationContext
            val done = goAsync()
            Work.post {
                try { if (step != null) MeetingReminders.wake(app, step) else id?.let { Alarms.fire(app, it) } }
                finally { done.finish() }
            }
        }
    }

    /** A reminded email card is due (Reminds.next). */
    class RemindAlarm : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) { Reminds.fire(c) }
    }

    class CardAction : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val id = i.getStringExtra("id") ?: return
            val action = i.getStringExtra("action") ?: return
            val owner = TapOwner.of(i.getStringExtra("owner"))
            val cardAt = i.getStringExtra("cardAt")?.takeIf { it.length in 1..40 }
            val rev = i.getStringExtra("rev")?.takeIf { it.length in 1..400 }
            val app = c.applicationContext
            val pending = goAsync()
            // Master 1.89 taps189: on disk first, off the main thread, whether the vault is open or not; the notification goes
            // only once the tap is kept (not kept: it stays up, to be answered again).
            Taps.work({ pending.finish() }) {
                val card = { a: String -> JSONObject().put("type", "cardAction").put("id", id).put("action", a).apply { if (cardAt != null) put("cardAt", cardAt); if (rev != null) put("rev", rev) } }
                when (action) {
                    // Dismissed here = dismissed everywhere (the vault keeps it), once the page can save it.
                    "dismiss" -> if (Taps.keep(app, owner, card("dismiss"))) Notifier.cancelCard(app, id)
                    // Master 1.74 Mark done on an AI message (MarkDone.kt): the page ticks the task and dismisses the message everywhere.
                    MarkDone.ACTION -> if (Taps.keep(app, owner, card(MarkDone.ACTION))) Notifier.cancelCard(app, id)
                    // Remind me in 15 mins: saved in the vault (so the Mac hides it too) and back here on time. It travels as the
                    // time it ends, so a tap sent again later still ends then.
                    "remind" -> {
                        val until = System.currentTimeMillis() + Reminds.NOTIFICATION_MINS * 60_000
                        if (Taps.keep(app, owner, card("remindUntil:$until"))) {
                            Notifier.cancelCard(app, id)
                            if (owner != WebHost.ownerAccount) Reminds.saveSoon(app)
                            Reminds.wakeBy(app, until)
                        }
                    }
                }
            }
        }
    }

    /** The system installer's answer for an update. */
    class Installed : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            when (i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    @Suppress("DEPRECATION") val confirm = i.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                    confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    runCatching { (WebHost.activity ?: c).startActivity(confirm) }
                    Updater.set("ready", JSONObject())
                }
                PackageInstaller.STATUS_SUCCESS -> Updater.set("none", JSONObject())
                else -> Updater.set("error", JSONObject().put("error", "GrapheneOS did not install it: ${i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "cancelled"}. Nothing changed."))
            }
        }
    }

    class Boot : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            // The sealed call schedule (Keystore) and the old update file (disk): on the work thread.
            val app = c.applicationContext
            val updated = i.action == Intent.ACTION_MY_PACKAGE_REPLACED
            val done = goAsync()
            Work.post {
                try { Lullaby.restore(app); MeetingReminders.restore(app); Alarms.restore(app); if (updated) Updater.cleanup(app) }
                finally { Gym.restore(app) { done.finish() } }
            }
            Pulse.schedule(c); Quiet.sync(c); WatchService.sync(c); LiveService.sync(c); Reminds.restore(c); Fitness.restore(c); Sleep.restore(c); Remind.restore(c); Soundboard.restore(c); DayEnd.restore(c)
            if (updated) {
                Notifier.updated(c, BuildConfig.VERSION_NAME)
                // Master 1.72 (the developer: a new icon must show everywhere at once): the notifications still showing, the Quick
                // Settings tile and the home screen widget are all drawn again by this build (RepostCore.kt).
                Notifier.repostAfterUpdate(app)
                runCatching { TileService.requestListeningState(c, ComponentName(c, PsTileService::class.java)) }
                if (Prefs.widget(c)) PsWidget.render(c)
                // Back on screen by itself where GrapheneOS allows it (it does with Display over other apps).
                runCatching { c.startActivity(Intent(c, MainActivity::class.java).putExtra("open", "settings").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            }
        }
    }
}

/**
 * "Remind me in N mins" on a client email card. The page keeps the time in the vault and tells the
 * shell when the next reminded card is due; WorkManager wakes the background check then (no exact
 * alarm), and the page brings the card back as a notification. A remind tapped on a notification
 * while the page sleeps also asks for one check right away, so it is saved and the Mac hides the card.
 */
object Reminds {
    const val NOTIFICATION_MINS = 15
    private const val WAKE = "ps-remind"
    private const val NOW = "ps-remind-now"
    private fun sp(c: Context) = c.getSharedPreferences("remind", Context.MODE_PRIVATE)
    // No network rule: a reminded card is already in the phone's encrypted copy, so it comes back
    // even offline (or with Master's Network permission off); the sync in the check just waits for later.
    private fun work(delay: Long) = OneTimeWorkRequestBuilder<PulseWorker>()
        .setInitialDelay(delay.coerceAtLeast(0), TimeUnit.MILLISECONDS).setInputData(workDataOf("force" to true)).build()

    /** From the page: the next reminded card is due at `at` (ms), 0 = none waiting. The check is
     *  started on time by the same kind of alarm as the 10 minute call alerts (WorkManager alone can
     *  wait a long while when the phone dozes); the delayed WorkManager job stays as a fallback. */
    fun next(c: Context, at: Long) {
        sp(c).edit().putLong("next", at).apply()
        val wm = WorkManager.getInstance(c)
        val am = c.getSystemService(android.app.AlarmManager::class.java)
        val pi = android.app.PendingIntent.getBroadcast(c, 4242, android.content.Intent(c, Receivers.RemindAlarm::class.java),
            android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT)
        if (at <= 0L) { wm.cancelUniqueWork(WAKE); am.cancel(pi); return }
        wm.enqueueUniqueWork(WAKE, ExistingWorkPolicy.REPLACE, work(at - System.currentTimeMillis() + 5_000))
        val t = at.coerceAtLeast(System.currentTimeMillis() + 1000)
        if (am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, t, pi)
        else am.setWindow(android.app.AlarmManager.RTC_WAKEUP, t, 60_000, pi)
    }
    /** After a reboot or an update: arm the next reminded card again. */
    fun restore(c: Context) { val n = sp(c).getLong("next", 0); if (n > 0) next(c, n) }
    /** The alarm: one background check now (the page then shows the card again). */
    fun fire(c: Context) { if (Prefs.background(c)) Pulse.now(c, force = true, why = "remind") else WorkManager.getInstance(c).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, work(0)) }
    /** A remind tapped here: make sure a check runs by then, even before the page has saved it. */
    fun wakeBy(c: Context, at: Long) {
        val n = sp(c).getLong("next", 0)
        if (n in 1..at && n > System.currentTimeMillis()) return
        next(c, at)
    }
    // V1.59: at once rather than a WorkManager job, which may wait while the phone dozes (the job stays as the fallback).
    fun saveSoon(c: Context) { if (Prefs.background(c)) { Pulse.now(c, force = true, why = "remind tapped"); WorkManager.getInstance(c).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, work(60_000)) } }
    /** A reminded card is due now (the periodic check looks even when nothing changed in the vault). */
    fun due(c: Context): Boolean = sp(c).getLong("next", 0) in 1..System.currentTimeMillis()
}
