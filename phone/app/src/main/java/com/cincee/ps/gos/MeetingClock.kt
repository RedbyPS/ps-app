package com.cincee.ps.gos

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.security.MessageDigest

/** The versioned meeting bridge. Calendar times never stand in for a Mac fire signal. */
internal object MeetingClock {
    const val VERSION = 1
    const val MINUTE = 60_000L
    const val HEADS_UP_LEAD = 2 * MINUTE
    const val FIRE_TTL = 2 * MINUTE
    private const val IDLE_FIRE_WINDOW = 2 * MINUTE
    const val SKEW = 10_000L
    const val CHECKPOINT_DELAY = 45_000L
    const val CHECKPOINT_SLACK = 30_000L
    const val RING_FOR = 45_000L
    private const val HORIZON = 2 * 86_400_000L
    private const val LAST_DATE = 253402300799999L
    /** A sleep cutoff further ahead than this is not a real sleep (LullClock.MAX_AHEAD) and is ignored. */
    private const val QUIET_MAX = LullClock.MAX_AHEAD

    data class Event(val account: String, val id: String, val start: Long, val end: Long, val link: String?) {
        val key: String = eventKey(account, id, start)
        fun json() = JSONObject().put("id", id).put("start", start).put("end", end).put("link", link)
    }

    data class Plan(val account: String, val enabled: Boolean, val linked: Boolean, val headsUp: Boolean, val privateMode: Boolean,
                    val alertMuted: Boolean, val soundMuted: Boolean, val audioEnabled: Boolean, val dndUntil: Long,
                    val lead: Long, val events: List<Event>, val quietUntil: Long = 0L) {
        fun json() = JSONObject().put("version", VERSION).put("account", account).put("enabled", enabled)
            .put("linkedPhoneAlarm", linked).put("phoneHeadsUp", headsUp).put("privateMode", privateMode)
            .put("alertMuted", alertMuted).put("soundMuted", soundMuted).put("sound", audioEnabled).put("volume", if (audioEnabled) 1 else 0)
            .put("dndUntil", dndUntil).put("idleLeadMinutes", lead / MINUTE)
            .put("events", JSONArray(events.map { it.json() })).put("quietUntil", quietUntil)
        fun alertsOff(now: Long) = alertMuted && (dndUntil == 0L || now < dndUntil)
        /** Master 1.88 Lullaby, Gate 2 round 2 (Astra 6): the page keeps the non skipped schedule in the plan through a sleep and
         *  names its cutoff (the wake time); nothing is delivered before it. 0 when it is past (or not a real sleep). */
        fun quietEdge(now: Long) = quietUntil.takeIf { it > now && it <= now + QUIET_MAX } ?: 0L
        fun soundsOff(now: Long) = !audioEnabled || (soundMuted && (dndUntil == 0L || now < dndUntil))
    }

    data class Fire(val account: String, val id: String, val start: Long, val firedAt: Long, val expiresAt: Long, val discreet: Boolean)
    data class Dismissal(val account: String, val id: String, val start: Long, val dismissedAt: Long) {
        val expiresAt get() = start + HEADS_UP_LEAD
        val key get() = eventKey(account, id, start)
        fun json() = JSONObject().put("version", VERSION).put("account", account).put("id", id)
            .put("start", start).put("dismissedAt", dismissedAt)
    }
    enum class Step { CHECKPOINT, RING, HEADS_UP }
    enum class VaultAccess { LOCKED, OWNER, NON_OWNER }
    data class DisplayAccess(val account: String? = null, val linksUnlocked: Boolean = false) {
        fun allows(account: String) = linksUnlocked && this.account == account
    }

    fun vaultAccess(unlocked: Boolean, owner: Boolean) = when {
        !unlocked -> VaultAccess.LOCKED
        owner -> VaultAccess.OWNER
        else -> VaultAccess.NON_OWNER
    }

    fun showDetails(focused: Boolean, screenOn: Boolean, keyguardLocked: Boolean, authorized: Boolean) =
        focused && screenOn && !keyguardLocked && authorized

    data class Due(val event: Event, val step: Step, val at: Long, val until: Long) {
        val key get() = "${event.key}:${step.name}"
    }

    fun parse(m: JSONObject): Plan? {
        if (m.optInt("version") != VERSION) return null
        val account = opaque(m, "account") ?: return null
        val flags = listOf("enabled", "privateMode", "alertMuted", "soundMuted")
        if (flags.any { m.opt(it) !is Boolean }) return null
        val rows = m.optJSONArray("events") ?: return null
        val privateMode = m.optBoolean("privateMode")
        val events = (0 until minOf(rows.length(), 80)).mapNotNull { index ->
            val row = rows.optJSONObject(index) ?: return@mapNotNull null
            val id = opaque(row, "id") ?: return@mapNotNull null
            val start = row.optLong("start")
            val end = row.optLong("end")
            if (start !in 1..LAST_DATE || end !in start..LAST_DATE) return@mapNotNull null
            Event(account, id, start, end, if (privateMode) null else link(row.opt("link") as? String))
        }.distinctBy { it.key }.sortedBy { it.start }.take(40)
        return Plan(account, m.optBoolean("enabled"), m.opt("linkedPhoneAlarm") == true, m.opt("phoneHeadsUp") == true,
            privateMode, m.optBoolean("alertMuted"), m.optBoolean("soundMuted"), m.opt("sound") == true && m.optDouble("volume", 0.0) > 0,
            m.optLong("dndUntil").coerceAtLeast(0), m.optLong("idleLeadMinutes", 10).coerceIn(3, 60) * MINUTE, events,
            m.optLong("quietUntil", 0L).coerceIn(0L, LAST_DATE))
    }

    fun parseFire(m: JSONObject): Fire? {
        if (m.optInt("version") != VERSION) return null
        val discreet = m.opt("discreet") as? Boolean ?: return null
        return Fire(opaque(m, "account") ?: return null, opaque(m, "id") ?: return null,
            m.optLong("start"), m.optLong("firedAt"), m.optLong("expiresAt"), discreet)
    }

    fun parseDismissal(m: JSONObject, now: Long): Dismissal? {
        if (m.optInt("version") != VERSION) return null
        val start = m.optLong("start")
        val dismissed = m.optLong("dismissedAt")
        if (start !in 1..LAST_DATE || now >= start + HEADS_UP_LEAD || dismissed > now + SKEW ||
            dismissed !in (start - 60 * MINUTE - SKEW) until (start + HEADS_UP_LEAD)) return null
        return Dismissal(opaque(m, "account") ?: return null, opaque(m, "id") ?: return null, start, dismissed)
    }

    fun matchesDismissal(plan: Plan?, dismissal: Dismissal) = plan?.account == dismissal.account &&
        plan.events.any { it.id == dismissal.id && it.start == dismissal.start }

    /** Master 1.90: a deliberate Dismiss (the button, never a swipe, Clear all, a timeout, a tap, Join or Copy link) on the Mac's
     *  linked alarm or on this phone's two minute heads-up is a dismissal of that occurrence on every device. It is not tied
     *  to "Ring on linked phones", the same as the iPhone and browser card's X (coordinator decision D1). */
    fun syncsDismissal(step: Step) = step == Step.RING || step == Step.HEADS_UP

    /** Master 1.90 Gate 2 (finding 8): a deliberate Dismiss, in this order. One that syncs is written to the sealed queue first
     *  (persist); only once it is there are the alerts silenced and the occurrence marked dismissed in the ledger. If it
     *  cannot be written nothing else happens: the heads-up stays up with its Dismiss button to try again, and the ledger
     *  never says dismissed for a dismissal the Mac would not get. True: done. */
    fun dismissInOrder(syncs: Boolean, persist: () -> Boolean, silence: () -> Unit, mark: () -> Unit): Boolean {
        if (syncs && !persist()) return false
        silence()
        mark()
        return true
    }

    /** Master 1.90 Gate 2 (finding 8): the stored dismissal queue. read gives the file's text, null when there is no file (an
     *  empty queue), and throws when a file is there but cannot be read or opened now. Such a file, or one that does not
     *  parse, is unreadable: null here, never taken for an empty queue, so nothing rewrites or deletes it. */
    fun storedDismissals(read: () -> String?, now: Long): List<Dismissal>? {
        val text = runCatching { read() }.getOrElse { return null } ?: return emptyList()
        val rows = runCatching { JSONArray(text) }.getOrElse { return null }
        return (0 until rows.length()).mapNotNull { rows.optJSONObject(it)?.let { row -> parseDismissal(row, now) } }
    }

    /** The heads-up's Dismiss button goes to the existing private alarm receiver (Receivers.Alarm, `meetingStep`), so it
     *  needs no unlock and opens nothing. A plain step name stays a scheduled check; only this prefix is a dismissal. */
    private const val DISMISS_PREFIX = "dismiss:"
    fun dismissExtra(step: Step, key: String) = "$DISMISS_PREFIX${step.name}:$key"
    fun parseDismissExtra(value: String?): Pair<Step, String>? {
        val payload = value?.takeIf { it.startsWith(DISMISS_PREFIX) }?.removePrefix(DISMISS_PREFIX) ?: return null
        val step = listOf(Step.RING, Step.HEADS_UP).firstOrNull { it.name == payload.substringBefore(':') } ?: return null
        val key = payload.substringAfter(':', "")
        return (step to key).takeIf { key.length == 32 && key.all { it in '0'..'9' || it in 'a'..'f' } }
    }

    fun match(plan: Plan?, fire: Fire, now: Long): Due? {
        if (plan == null || !plan.enabled || !plan.linked || plan.alertsOff(now) || plan.quietEdge(now) > 0 || plan.privateMode || fire.account != plan.account) return null
        val event = plan.events.firstOrNull { it.id == fire.id && it.start == fire.start } ?: return null
        val target = event.start - plan.lead
        val headsUpAt = event.start - HEADS_UP_LEAD
        val fireDeadline = minOf(target + IDLE_FIRE_WINDOW, headsUpAt)
        if (fire.firedAt !in (target - 1000) until fireDeadline || fire.firedAt > now + SKEW) return null
        if (fire.expiresAt != minOf(fire.firedAt + FIRE_TTL, headsUpAt)) return null
        if (now >= fire.expiresAt || fire.expiresAt <= fire.firedAt) return null
        return Due(event, Step.RING, fire.firedAt, fire.expiresAt)
    }

    /** `sleepEdge`: this phone's own Lullaby meetings deadline (Lullaby.meetUntil), 0 when none. A step due before the sleep
     *  cutoff (the plan's or this phone's, whichever is later) waits for it, and goes when its window closed meanwhile. */
    fun steps(plan: Plan?, now: Long, background: Boolean, sleepEdge: Long = 0L): List<Due> {
        if (plan == null || !plan.enabled) return emptyList()
        val steps = mutableListOf<Due>()
        for (e in plan.events) {
            if (e.start <= now || e.start > now + HORIZON) continue
            if (plan.headsUp) steps.add(Due(e, Step.HEADS_UP, e.start - HEADS_UP_LEAD, e.start))
            if (plan.linked && background && !plan.privateMode && plan.audioEnabled) {
                val target = e.start - plan.lead + CHECKPOINT_DELAY
                steps.add(Due(e, Step.CHECKPOINT, target, minOf(target + CHECKPOINT_SLACK, e.start - HEADS_UP_LEAD)))
            }
        }
        val edge = maxOf(plan.quietEdge(now), sleepEdge)
        return steps.map { if (it.at < edge) it.copy(at = edge) else it }
            .filter { now < it.until && it.at < it.until && !plan.alertsOff(maxOf(now, it.at)) }.sortedBy { it.at }
    }

    fun keeps(plan: Plan?, step: Step, key: String, now: Long): Event? {
        if (plan == null || !plan.enabled || plan.alertsOff(now)) return null
        if (step == Step.RING && (!plan.linked || plan.privateMode)) return null
        if (step == Step.HEADS_UP && !plan.headsUp) return null
        return plan.events.firstOrNull { it.end > now && it.key == key }
    }

    private fun opaque(m: JSONObject, key: String) = (m.opt(key) as? String)?.takeIf { it.length in 1..200 && it.none(Char::isISOControl) }
    private fun eventKey(account: String, id: String, start: Long) = digest(JSONArray(listOf(account, id, start)).toString())
    private fun digest(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray())
        .take(16).joinToString("") { "%02x".format(it) }

    fun link(value: String?): String? {
        if (value == null || value.length !in 1..2048 || value.any { it.isWhitespace() || it.isISOControl() || it == '\\' }) return null
        val u = runCatching { URI(value) }.getOrNull() ?: return null
        val host = u.host ?: return null
        return value.takeIf { u.scheme.equals("https", true) && u.rawUserInfo == null && !host.endsWith('.') }
    }
}
