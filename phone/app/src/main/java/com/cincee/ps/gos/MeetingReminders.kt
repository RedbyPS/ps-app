package com.cincee.ps.gos

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject

/** Native receiver for the owner WebView's decrypted plan and Mac fire signal. The alarm itself never syncs data. */
internal object MeetingReminders {
    private const val FILE = "meeting-reminders"
    private const val PENDING = "meeting-dismissals"
    private const val ALERT = "meeting-reminder"
    private const val RING = "meeting-alarm"
    private const val SILENT = "meeting-reminder-silent"
    private const val TAG = "ps-meeting:"
    private const val ACTION = "com.cincee.ps.gos.MEETING_CARD"
    private const val NOTICE_ID = 9421
    private val steps = listOf(MeetingClock.Step.CHECKPOINT, MeetingClock.Step.HEADS_UP)
    private val fingerprint = SameAsLast()
    private var loaded = false
    private var plan: MeetingClock.Plan? = null // bridge/work access is serialized by this object's monitor
    private var queue: List<MeetingClock.Dismissal>? = null
    @Volatile private var revision = 0L
    @Volatile var ownsUpcoming = false; private set

    enum class Action { SHOW, STOP, JOIN, COPY }
    data class Card(val step: MeetingClock.Step, val key: String, val action: Action)
    data class ViewData(val account: String, val revision: Long, val start: Long, val link: String?, val remaining: Long)

    fun channels(c: Context) = listOf(
        channel(c, ALERT, "Meeting in two minutes", R.raw.meeting_soon, AudioAttributes.USAGE_NOTIFICATION_EVENT),
        channel(c, RING, "Meeting alarm from your Mac", R.raw.meeting_alarm, AudioAttributes.USAGE_ALARM),
        NotificationChannel(SILENT, "Quiet meeting reminders", NotificationManager.IMPORTANCE_LOW).apply { setSound(null, null) },
    )

    private fun channel(c: Context, id: String, name: String, sound: Int, usage: Int) =
        NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH).apply {
            val uri = Uri.parse("android.resource://${c.packageName}/${c.resources.getResourceTypeName(sound)}/${c.resources.getResourceEntryName(sound)}")
            setSound(uri, AudioAttributes.Builder().setUsage(usage).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            setBypassDnd(false)
        }

    private fun file(c: Context, name: String) = AtomicFile(Keys.file(c, name))
    private fun read(c: Context, name: String) = runCatching { Keys.open(file(c, name).readFully()).toString(Charsets.UTF_8) }.getOrNull()
    /** Gate 2 (finding 8): the file's text, null only when there is no such file; throws when it is there but cannot be
     *  read or opened now (an unreadable queue is never an empty one). */
    private fun readOrThrow(c: Context, name: String): String? {
        val f = file(c, name)
        val bytes = try { f.readFully() } catch (e: java.io.FileNotFoundException) { if (f.baseFile.exists()) throw e else return null }
        return Keys.open(bytes).toString(Charsets.UTF_8)
    }
    private fun write(c: Context, name: String, text: String) {
        val sealed = Keys.seal(text.toByteArray())
        val target = file(c, name)
        val out = target.startWrite()
        try { out.write(sealed); target.finishWrite(out) } catch (e: Exception) { target.failWrite(out); throw e }
    }

    private fun load(c: Context) {
        if (loaded) return
        val text = read(c, FILE)
        plan = text?.let { runCatching { MeetingClock.parse(JSONObject(it)) }.getOrNull() }
        if (plan != null) fingerprint.wrote(text!!)
        ownsUpcoming = ledger(c).getBoolean("native", false)
        loaded = true
    }

    @Synchronized fun receive(c: Context, m: JSONObject, ownerUnlocked: Boolean): String? {
        if (Nuke.done(c) || !ownerUnlocked) return null
        val updated = MeetingClock.parse(m) ?: return null
        load(c)
        activate(c)
        if (plan != null && plan?.account != updated.account) clear(c)
        val text = updated.json().toString()
        if (fingerprint.same(text)) return updated.account
        write(c, FILE, text)
        val hideActions = updated.privateMode && plan?.privateMode != true
        plan = updated
        revision++
        fingerprint.wrote(text)
        refresh(c, hideActions)
        return updated.account
    }

    @Synchronized fun clear(c: Context, activateNative: Boolean = false) {
        if (!loaded) ownsUpcoming = ledger(c).getBoolean("native", false)
        if (activateNative) activate(c)
        file(c, FILE).delete()
        file(c, PENDING).delete()
        queue = emptyList()
        fingerprint.forget()
        plan = null
        revision++
        loaded = true
        refresh(c)
    }

    private fun activate(c: Context) {
        if (ownsUpcoming) return
        ownsUpcoming = true
        ledger(c).edit().putBoolean("native", true).commit()
        Alarms.restore(c) // the old calendar schedule now supplies only Are You Sure meeting spans
    }

    @Synchronized fun restore(c: Context) {
        if (Nuke.done(c)) return
        load(c)
        val pending = stored(c, System.currentTimeMillis())   // null: unreadable now, left as it is (Gate 2)
        if (pending != null && (queue != pending || (pending.isEmpty() && file(c, PENDING).baseFile.exists()))) saveQueue(c, pending)
        refresh(c)
    }

    /** Applies the plan current at delivery, including cancellations, DND, and local permissions. */
    @Synchronized fun fired(c: Context, m: JSONObject, account: String?) {
        if (account == null || Nuke.done(c)) return
        val fire = MeetingClock.parseFire(m) ?: return
        if (fire.account != account) return
        load(c)
        val now = System.currentTimeMillis()
        val due = MeetingClock.match(plan, fire, now) ?: return
        if (!alertAllowed(c) || dismissed(c, due.event) || seen(c, due) || !claim(c, listOf(due), now)) return
        notify(c, due, now, quiet = soundOff(c, now) || hasRingingAlarm(c), discreet = fire.discreet)
    }

    private fun hasRingingAlarm(c: Context) = Gym.ringing(c) || Remind.ringing(c) || Sleep.ringing(c) ||
        c.getSystemService(NotificationManager::class.java).activeNotifications.any { parseTag(it.tag, Action.SHOW)?.step == MeetingClock.Step.RING }

    // Master 1.88 Lullaby: no meeting reminder while a sleep is open (Lullaby.kt); one that is up goes (refresh), one due meanwhile
    // is used up like under Do Not Disturb, and the later ones come again after waking. Gate 2 ruling: a Night light sleep
    // nobody woke from brings them back at the wake time (Lullaby.meetQuiet), not 4 h later with the other alerts.
    // Gate 2 round 2 (Astra 6): the page keeps the non skipped schedule in the plan through the sleep with its cutoff
    // (quietUntil), so the steps are armed for the wake time with no page; the cutoff is applied here, at delivery.
    // Gate 2 round 3 (Astra 3): the kept Do Not Disturb message is the person's own choice only; the sleep is this gate's
    // own Lullaby.meetQuiet, so with the page closed an allowed meeting comes back at the wake time (MeetingGate).
    private fun alertAllowed(c: Context, now: Long = System.currentTimeMillis()) = MeetingGate.alertAllowed(plan, Dnd.state(c), now) &&
        !Lullaby.meetQuiet(c, now) && c.getSystemService(NotificationManager::class.java).areNotificationsEnabled()

    private fun soundOff(c: Context, now: Long) = MeetingGate.soundOff(plan, Dnd.state(c), now)

    private fun checkIntent(c: Context, step: MeetingClock.Step) = PendingIntent.getBroadcast(c, 9422 + step.ordinal,
        Intent(c, Receivers.Alarm::class.java).putExtra("meetingStep", step.name),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun refresh(c: Context, hideActions: Boolean = false) {
        val nm = c.getSystemService(NotificationManager::class.java)
        val now = System.currentTimeMillis()
        val closed = mutableSetOf<String>()
        for (notice in nm.activeNotifications) {
            val card = parseTag(notice.tag, Action.SHOW) ?: continue
            val ringMuted = notice.notification.channelId == RING && soundOff(c, now)
            if (hideActions || ringMuted || !alertAllowed(c) || MeetingClock.keeps(plan, card.step, card.key, now) == null) {
                nm.cancel(notice.tag, NOTICE_ID)
                closed.add(card.key)
            }
        }
        if (plan == null) GymRingActivity.closeMeetingCards()
        else if (closed.isNotEmpty()) GymRingActivity.closeMeetingCards(closed)
        arm(c, now)
    }

    private fun wanted(c: Context, now: Long): List<MeetingClock.Due> {
        if (!c.getSystemService(NotificationManager::class.java).areNotificationsEnabled()) return emptyList()
        val delivered = entries(c).mapTo(HashSet()) { it.substringAfter('|') }
        val pending = queued(c, now).mapTo(HashSet()) { it.key }
        return MeetingClock.steps(plan, now, Remember.backgroundReady(c), Lullaby.meetUntil(c, now)).filterNot {
            it.key in delivered || "${it.event.key}:dismissed" in delivered || it.event.key in pending ||
                (it.step == MeetingClock.Step.CHECKPOINT && "${it.event.key}:${MeetingClock.Step.RING.name}" in delivered)
        }
    }

    private fun arm(c: Context, now: Long) {
        val am = c.getSystemService(AlarmManager::class.java)
        val due = wanted(c, now).groupBy { it.step }
        for (step in steps) {
            val pi = checkIntent(c, step)
            val next = due[step]?.firstOrNull()
            if (next == null) { am.cancel(pi); continue }
            val at = maxOf(now + 500, next.at)
            if (am.canScheduleExactAlarms()) {
                try { am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi); continue }
                catch (_: SecurityException) { /* Permission was removed while scheduling. */ }
            }
            // An inexact checkpoint cannot reliably deliver a three-minute linked alarm.
            if (step == MeetingClock.Step.CHECKPOINT) am.cancel(pi)
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }

    @Synchronized fun wake(c: Context, name: String) {
        if (Nuke.done(c)) return
        MeetingClock.parseDismissExtra(name)?.let { (step, key) -> dismiss(c, Card(step, key, Action.STOP)); return }
        val step = steps.firstOrNull { it.name == name } ?: return
        load(c)
        val now = System.currentTimeMillis()
        val due = wanted(c, now).filter { it.step == step && it.at <= now }
        if (due.isNotEmpty() && claim(c, due, now) && alertAllowed(c)) {
            when (step) {
                MeetingClock.Step.CHECKPOINT -> if (Net.online(c)) Pulse.now(c, force = true, why = "meeting checkpoint")
                MeetingClock.Step.HEADS_UP -> due.forEachIndexed { index, next ->
                    notify(c, next, now, index != 0 || plan?.privateMode != false || soundOff(c, now))
                }
                MeetingClock.Step.RING -> Unit // a timer can never ring on behalf of the Mac
            }
        }
        arm(c, now)
    }

    private fun ledger(c: Context) = c.getSharedPreferences("meeting-delivery", Context.MODE_PRIVATE)
    private fun entries(c: Context) = ledger(c).getStringSet("done", emptySet()).orEmpty()
    private fun seen(c: Context, due: MeetingClock.Due) = entries(c).any { it.substringAfter('|') == due.key }
    private fun claim(c: Context, due: List<MeetingClock.Due>, now: Long): Boolean {
        return mark(c, due.map { "${it.event.end}|${it.key}" }, now)
    }

    private fun mark(c: Context, values: List<String>, now: Long): Boolean {
        val old = entries(c).filter { (it.substringBefore('|').toLongOrNull() ?: 0) > now - 86_400_000L }
        return ledger(c).edit().putStringSet("done", (old + values).toSet()).commit()
    }

    /** The pending dismissals (cached once read), or null when the queue file is there but cannot be read now (Gate 2,
     *  finding 8): never taken for an empty queue and not cached, so it is read again next time and nothing rewrites or
     *  deletes it meanwhile. */
    private fun stored(c: Context, now: Long): List<MeetingClock.Dismissal>? {
        val rows = queue ?: MeetingClock.storedDismissals({ readOrThrow(c, PENDING) }, now)?.also { queue = it }
            ?: run { Plog.i("meeting: the dismissal queue could not be read now, kept as it is"); return null }
        return rows.filter { now < it.expiresAt }
    }

    /** For checks only (never written back): an unreadable queue counts as nothing pending. */
    private fun queued(c: Context, now: Long): List<MeetingClock.Dismissal> = stored(c, now).orEmpty()

    private fun saveQueue(c: Context, pending: List<MeetingClock.Dismissal>) {
        if (pending.isEmpty()) file(c, PENDING).delete()
        else write(c, PENDING, JSONArray(pending.map { it.json() }).toString())
        queue = pending
    }

    private fun dismissed(c: Context, event: MeetingClock.Event): Boolean =
        entries(c).any { it.substringAfter('|') == "${event.key}:dismissed" } ||
            queued(c, System.currentTimeMillis()).any { it.key == event.key }

    /** No vault action from a swipe, an automatic timeout, opening the browser, or a copy. */
    @Synchronized fun dismiss(c: Context, card: Card) {
        if (Nuke.done(c)) return
        load(c)
        val now = System.currentTimeMillis()
        val event = plan?.events?.firstOrNull { it.key == card.key } ?: return
        val dismissal = MeetingClock.parseDismissal(MeetingClock.Dismissal(event.account, event.id, event.start, now).json(), now) ?: return
        if (dismissed(c, event)) return
        // Gate 2 (finding 8): saved to the queue first; only then silenced and marked. Not saved: the heads-up keeps its
        // Dismiss to try again and the ledger is left alone (MeetingClock.dismissInOrder).
        val done = MeetingClock.dismissInOrder(MeetingClock.syncsDismissal(card.step),
            persist = {
                val next = stored(c, now)?.plus(dismissal)   // never appended over a queue that cannot be read now
                next != null && runCatching { saveQueue(c, next) }
                    .onFailure { Plog.i("meeting: could not queue dismissal (${it.javaClass.simpleName})") }.isSuccess
            },
            silence = { silenceOccurrence(c, card.key) },
            mark = { mark(c, listOf("${dismissal.expiresAt}|${dismissal.key}:dismissed"), now) })
        if (!done) { Plog.i("meeting: dismissal not saved, its Dismiss stays to try again"); return }
        arm(c, now)
        if (WebHost.meetingAccount == event.account) flush(c)
        if (!WebHost.meetingLinksUnlocked && Remember.backgroundReady(c)) Pulse.now(c, force = true, why = "meeting dismissed")
    }

    @Synchronized fun receiveDismissal(c: Context, m: JSONObject, account: String?) {
        if (account == null || Nuke.done(c)) return
        val now = System.currentTimeMillis()
        val dismissal = MeetingClock.parseDismissal(m, now) ?: return
        if (dismissal.account != account) return
        load(c)
        if (!MeetingClock.matchesDismissal(plan, dismissal)) return
        mark(c, listOf("${dismissal.expiresAt}|${dismissal.key}:dismissed"), now)
        silenceOccurrence(c, dismissal.key)
        arm(c, now)
        val pending = queued(c, now)
        if (pending.any { it.key == dismissal.key }) saveQueue(c, pending.filterNot { it.key == dismissal.key })
    }

    @Synchronized fun flush(c: Context) {
        val account = WebHost.meetingAccount ?: return
        if (Nuke.done(c)) return
        load(c)
        if (plan?.account != account) return
        val now = System.currentTimeMillis()
        val pending = stored(c, now)?.filter { it.account == account } ?: return   // unreadable now: left as it is (Gate 2)
        if (queue != pending || (pending.isEmpty() && file(c, PENDING).baseFile.exists())) saveQueue(c, pending)
        for (item in pending) WebHost.post(item.json().put("type", "meetingReminderDismissed"))
    }

    private fun silenceOccurrence(c: Context, key: String) {
        for (step in listOf(MeetingClock.Step.RING, MeetingClock.Step.HEADS_UP)) cancelNotice(c, Card(step, key, Action.STOP))
        GymRingActivity.closeMeetingCards(setOf(key))
    }

    private fun tag(card: Card) = "$TAG${card.step.name}:${card.key}"
    private fun parseTag(value: String?, action: Action): Card? {
        val payload = value?.takeIf { it.startsWith(TAG) }?.removePrefix(TAG) ?: return null
        val step = when (payload.substringBefore(':')) {
            MeetingClock.Step.RING.name -> MeetingClock.Step.RING
            MeetingClock.Step.HEADS_UP.name -> MeetingClock.Step.HEADS_UP
            else -> return null
        }
        val key = payload.substringAfter(':', "")
        return Card(step, key, action).takeIf { key.length == 32 && key.all { it in '0'..'9' || it in 'a'..'f' } }
    }

    fun request(i: Intent): Card? {
        if (i.action != ACTION) return null
        val action = Action.entries.firstOrNull { it.name == i.getStringExtra("meetingAction") } ?: return null
        return parseTag(i.data?.schemeSpecificPart, action)
    }

    private fun intent(c: Context, card: Card) = PendingIntent.getActivity(c, Notifier.nid(tag(card) + card.action.name),
        Intent(c, GymRingActivity::class.java).setAction(ACTION).setData(Uri.fromParts("ps-meeting", tag(card), null))
            .putExtra("meetingAction", card.action.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** The heads-up's Dismiss: a broadcast to the private alarm receiver, so no unlock, no activity, Master never opens. The data
     *  makes it its own PendingIntent per occurrence (the step checks on the same receiver have none). */
    private fun dismissIntent(c: Context, card: Card) = PendingIntent.getBroadcast(c, Notifier.nid(tag(card) + "dismiss"),
        Intent(c, Receivers.Alarm::class.java).setData(Uri.fromParts("ps-meeting-dismiss", tag(card), null))
            .putExtra("meetingStep", MeetingClock.dismissExtra(card.step, card.key)),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun notify(c: Context, due: MeetingClock.Due, now: Long, quiet: Boolean, discreet: Boolean = false) {
        val nm = c.getSystemService(NotificationManager::class.java)
        val ring = due.step == MeetingClock.Step.RING
        val card = Card(due.step, due.event.key, Action.SHOW)
        val channel = if (quiet) SILENT else if (ring) RING else ALERT
        val fullScreen = ring && !quiet && RingScreen.fullScreenOk(c) && RingScreen.channelOk(nm.getNotificationChannel(channel)?.importance) &&
            nm.currentInterruptionFilter in listOf(NotificationManager.INTERRUPTION_FILTER_ALL, NotificationManager.INTERRUPTION_FILTER_ALARMS)
        val title = when {
            ring -> "Meeting alarm"
            due.event.start - now >= 100_000 -> "Meeting in two minutes"
            else -> "Meeting starts soon"
        }
        // Master 1.90: the heads-up's Dismiss is on the lock screen's public copy too (it shows nothing about the meeting).
        val headsUpDismiss = if (ring) null else Notification.Action.Builder(null, "Dismiss", dismissIntent(c, card)).build()
        val pub = Notification.Builder(c, channel).setSmallIcon(R.drawable.ic_stat_master).setContentTitle(title)
            .apply { headsUpDismiss?.let { addAction(it) } }.build()
        val b = Notification.Builder(c, channel).setSmallIcon(R.drawable.ic_stat_master).setColor(MeetingRingCard.COLOR)
            .setCategory(if (ring) Notification.CATEGORY_ALARM else Notification.CATEGORY_EVENT)
            .setContentTitle(title).setShowWhen(false)
            .setContentText(if (ring && !discreet) "Your Mac rang for an upcoming meeting." else "Your meeting starts soon.")
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(pub).setAutoCancel(!ring)
            .setContentIntent(if (ring) intent(c, card) else Notifier.openIntent(c, "plan", Notifier.nid(tag(card))))
            .setTimeoutAfter(if (ring) minOf(MeetingClock.RING_FOR, due.until - now) else due.until - now)
        if (fullScreen) b.setFullScreenIntent(intent(c, card), true)
        if (ring) b.addAction(Notification.Action.Builder(null, "Dismiss alarm", intent(c, card.copy(action = Action.STOP))).build())
        headsUpDismiss?.let { b.addAction(it) }
        if (due.event.link != null && plan?.privateMode == false) {
            for ((action, label) in listOf(Action.JOIN to "Join", Action.COPY to "Copy link")) {
                b.addAction(Notification.Action.Builder(null, label, intent(c, card.copy(action = action))).setAuthenticationRequired(true).build())
            }
        }
        val note = b.build()
        if (ring && !quiet) note.flags = note.flags or Notification.FLAG_INSISTENT
        nm.notify(tag(card), NOTICE_ID, note)
    }

    @Synchronized fun resolve(c: Context, card: Card): ViewData? {
        if (Nuke.done(c)) return null
        load(c)
        val now = System.currentTimeMillis()
        if (!alertAllowed(c, now)) return null
        val nm = c.getSystemService(NotificationManager::class.java)
        val notice = nm.activeNotifications.firstOrNull { it.tag == tag(card) && it.id == NOTICE_ID } ?: return null
        val remaining = notice.postTime + notice.notification.timeoutAfter - now
        if (remaining <= 0) return null
        val event = MeetingClock.keeps(plan, card.step, card.key, now) ?: return null
        val link = event.link?.takeIf { plan?.privateMode == false && WebHost.allowsMeetingDetails(event.account) }
        return ViewData(event.account, revision, event.start, link, remaining)
    }

    fun detailsAllowed(info: ViewData) = info.revision == revision && WebHost.allowsMeetingDetails(info.account)

    fun cancelNotice(c: Context, card: Card) { c.getSystemService(NotificationManager::class.java).cancel(tag(card), NOTICE_ID) }
}

/** The meeting reminders' delivery gate with no Android in it (MeetingDndTest): the plan the page sent (its own Do Not
 *  Disturb flags and the sleep cutoff) and the kept Do Not Disturb message (the person's choice only, Notifier.kt Dnd).
 *  The sleep's meetings deadline is the caller's own Lullaby.meetQuiet. Each holds its own deadline; none is read for another. */
internal object MeetingGate {
    fun alertAllowed(plan: MeetingClock.Plan?, dnd: JSONObject?, now: Long) =
        plan != null && !plan.alertsOff(now) && plan.quietEdge(now) == 0L && !Dnd.rule(dnd, "meetings", now)

    fun soundOff(plan: MeetingClock.Plan?, dnd: JSONObject?, now: Long) = plan?.soundsOff(now) != false || Dnd.rule(dnd, "sounds", now)
}
