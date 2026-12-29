package com.cincee.ps.gos

import org.json.JSONObject
import java.security.MessageDigest

/*
 * Master 1.89 (gospush): which state of the vault this phone's copy is up to date with, so a background check can tell
 * whether the server has moved since. Plain JVM code, checked by PulseCoreTest and used by the latency test's model.
 *
 * The fault this closes (found while testing the 1.89 live link): Pulse kept the hash of a vault_probe it took itself
 * AFTER the page said "done", and the page says that 3.5 seconds after its sync. A change that landed in those seconds
 * with no signal of its own was already inside the kept hash, so the next check said "nothing changed" and the change
 * waited for the next one or for the 6 hour full look. The same happened when one part of the page's sync failed.
 *
 * Now the page says which probe values its sync brought the copy up to date with (web src/gos/pulsedone.ts,
 * {type:"pulse:done", ok, probe:{r, rfp, i, k}}), and the shell keeps a mark of exactly those. A later probe is the same
 * as the mark only if every part the page named still has the value the page synced. A page from before 1.89 sends no
 * probe: then the shell keeps what it always kept (the hash of its own probe after the page was done).
 *
 * Only hashes and a timestamp are involved (what vault_probe answers to this phone anyway); the mark itself is a digest.
 */

/** What the page reported when its check was done. mark: ProbeMark.fromPage of its probe, null from an older page.
 *  retry (review L5): the page knows a part of its check failed (pulse:done retry: true); an older page never says it. */
data class PulseDone(val ok: Boolean, val mark: String?, val retry: Boolean = false) {
    companion object {
        /** The page's pulse:done message as WebHost reads it (review fixes 2: one reader, also for PulseInboxHttpTest). */
        fun from(m: JSONObject): PulseDone = m.optBoolean("ok").let { ok -> PulseDone(ok, if (ok) ProbeMark.fromPage(m.optJSONObject("probe")) else null, ok && m.optBoolean("retry")) }
    }
}

/** Review fixes 2: what the shell keeps between checks (the "pulse" prefs, Background.kt Pulse): the mark, the looks count,
 *  the last full look (at, wall ms), and (Medium 8) a failed part's own retry: how many in a row, when the next is due.
 *  PulseCore.wake and PulseCore.done are the check's whole decision on it. */
data class PulseState(val mark: String? = null, val looks: Int = 0, val at: Long = 0, val retryN: Int = 0, val retryAt: Long = 0)

object ProbeMark {
    private const val NEW = "p1:"
    private val KEY = Regex("^[a-z][a-z0-9_]{0,15}$")

    private fun sha(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }
    private fun digest(parts: List<Pair<String, String>>) = sha(parts.joinToString("") { "${it.first}=${it.second}\n" }.toByteArray())

    /** The mark the shell kept until 1.88, and still keeps for a page that names no probe: the hash of the whole answer. */
    fun whole(body: ByteArray): String = sha(body)

    /** The page's probe as a mark: the parts it named (short names, text values), in a fixed order, as "p1:k,r,rfp:<digest>".
     *  Null when it named none (an older page, an older database, a sync that brought nothing up to date). */
    fun fromPage(probe: JSONObject?): String? {
        probe ?: return null
        val parts = probe.keys().asSequence().filter { KEY.matches(it) }.sorted().mapNotNull { k ->
            (probe.opt(k) as? String)?.takeIf { it.isNotEmpty() && it.length <= 200 }?.let { k to it }
        }.take(12).toList()
        if (parts.isEmpty()) return null
        return NEW + parts.joinToString(",") { it.first } + ":" + digest(parts)
    }

    /** Review fixes 2 (Medium 8): a mark of the same parts as the page's [kept] mark, with the values the server's answer
     *  [body] has now. Null when [kept] is not a page's mark or a part is missing there. */
    fun narrow(kept: String, body: ByteArray): String? {
        if (!kept.startsWith(NEW)) return null
        val names = kept.removePrefix(NEW).substringBefore(':').split(',').filter { it.isNotEmpty() }
        val o = runCatching { JSONObject(String(body)) }.getOrNull() ?: return null
        val p = JSONObject()
        for (k in names) p.put(k, (o.opt(k) as? String) ?: return null)
        return fromPage(p)
    }

    /** Is the server's answer [body] still what [kept] stands for? A mark from the page: every part it named has the same
     *  value (parts it did not name, like the inbox for most accounts, do not count). A whole answer's hash: the same bytes. */
    fun same(kept: String?, body: ByteArray): Boolean {
        kept ?: return false
        if (!kept.startsWith(NEW)) return kept == whole(body)
        val rest = kept.removePrefix(NEW)
        val names = rest.substringBefore(':').split(',').filter { it.isNotEmpty() }
        if (names.isEmpty()) return false
        val o = runCatching { JSONObject(String(body)) }.getOrNull() ?: return false
        val parts = names.map { k -> k to ((o.opt(k) as? String) ?: return false) }
        return rest.substringAfter(':', "") == digest(parts)
    }
}

/**
 * The background check's decisions (Pulse.runOnce in Background.kt), with no Android in them.
 *
 * One more rule, so the page's mark can never cost a wake of the page at every check: the page's copy is up to date with
 * its own writes only after its next sync. So after a check in which the phone itself saved something (a dismiss, the
 * record a new email becomes), or a change landed during the wait, the probe taken after the page is done differs from
 * the page's mark, and the mark is kept on purpose: the next check wakes the page to look. That look normally ends level.
 * If two looks in a row still do not (a page that saves something on every wake), the shell keeps the whole answer once,
 * as before 1.89, and the count starts again. A check that was asked for outright (a live signal, a due reminder) does
 * not count as a look.
 *
 * Review L5 and review fixes 2 (Medium 8): when the page says a part of its check failed (an inbox read: a headless
 * check unlocks fresh, so the page's mark then leaves that part out), the failed part gets its own retry deadline: the
 * next check wakes the page, then 15, 30 and at most 60 minutes later while it keeps failing (retryDelay). The mark moves
 * only for the parts the page did read, never past the failed one, and the last full look (at) moves only after a check
 * with nothing to read again. While a retry waits, it stands in for the 6 hour full look (which is always later).
 */
object PulseCore {
    const val MAX_LOOKS = 2

    /** Wake the page? [body]: the probe's answer now, null when the shell could not ask (no token). [kept]: the mark. */
    fun wake(body: ByteArray?, kept: String?, stale: Boolean, force: Boolean): Boolean = body == null || stale || force || !ProbeMark.same(kept, body)

    /** The word in the log line for why the page was woken. */
    fun word(body: ByteArray?, kept: String?): String = if (body == null) "token renewed" else if (!ProbeMark.same(kept, body)) "change" else "asked"

    /** What to keep after a check that worked. mark: the new mark (null: none). looks: looks in a row that did not end level. */
    data class Keep(val mark: String?, val looks: Int)

    /**
     * [pageMark] what the page synced against (null from an older page). [after] the shell's own probe once the page was
     * done, [before] the one before it woke the page (either may be null). [forced]: the check was asked for outright.
     * [retry]: the page said a part of its check failed. [kept]: the mark before this check.
     */
    fun keep(pageMark: String?, after: ByteArray?, before: ByteArray?, forced: Boolean, looks: Int, retry: Boolean = false, kept: String? = null): Keep {
        val whole = (after ?: before)?.let { ProbeMark.whole(it) }
        if (retry) {
            // Medium 8: only the parts the page read move (the failed part has its own deadline, PulseState.retryAt).
            if (pageMark == null) return if (looks + 1 >= MAX_LOOKS) Keep(whole, 0) else Keep(kept, looks + 1)
            if (after == null) return Keep(pageMark, looks)
            if (ProbeMark.same(pageMark, after)) return Keep(pageMark, 0)
            if (forced) return Keep(pageMark, looks)
            return if (looks + 1 >= MAX_LOOKS) Keep(ProbeMark.narrow(pageMark, after) ?: pageMark, 0) else Keep(pageMark, looks + 1)
        }
        if (pageMark == null) return Keep(whole, 0)                           // an older page: as before 1.89
        if (after == null) return Keep(pageMark, looks)                       // could not ask again: the page's word stands
        if (ProbeMark.same(pageMark, after)) return Keep(pageMark, 0)         // level: nothing moved since the page's sync
        if (forced) return Keep(pageMark, looks)
        return if (looks + 1 >= MAX_LOOKS) Keep(whole, 0) else Keep(pageMark, looks + 1)
    }

    /** At least one full look every 6 hours. */
    const val FULL_LOOK_MS = 6 * 3600_000L

    /** Medium 8: a failed part's retries, the first at the next check, then 15, 30 and at most 60 minutes apart. */
    const val RETRY_STEP_MS = 15 * 60_000L
    const val RETRY_CAP_MS = 60 * 60_000L
    fun retryDelay(n: Int): Long = if (n <= 1) 0L else minOf(RETRY_STEP_MS shl minOf(n - 2, 3), RETRY_CAP_MS)

    /** Wake the page for this check? [s] what the shell kept, [body] the probe's answer now (null: could not ask). A failed
     *  part's due retry wakes it; while a retry waits, the 6 hour full look waits too (the retry is always sooner). */
    fun wake(s: PulseState, body: ByteArray?, force: Boolean, now: Long): Boolean =
        wake(body, s.mark, if (s.retryN > 0) now >= s.retryAt else now - s.at > FULL_LOOK_MS, force)

    /** The word in the log line for why the page was woken (a due retry: "retry"). */
    fun word(s: PulseState, body: ByteArray?, now: Long): String =
        if (body != null && ProbeMark.same(s.mark, body) && s.retryN > 0 && now >= s.retryAt) "retry" else word(body, s.mark)

    /** What the shell keeps after the page's check [d]. [after]: its own probe once the page was done (asked only after a
     *  check that worked), [before]: the one before it woke the page. A check that failed keeps all as it was, except that
     *  a waiting retry backs off. A part the page could not read: its retry backs off, the last full look does not move. */
    fun done(s: PulseState, d: PulseDone, after: ByteArray?, before: ByteArray?, forced: Boolean, now: Long): PulseState {
        if (!d.ok) return if (s.retryN > 0) s.copy(retryN = s.retryN + 1, retryAt = now + retryDelay(s.retryN + 1)) else s
        val k = keep(d.mark, after, before, forced, s.looks, d.retry, s.mark)
        return if (d.retry) PulseState(k.mark, k.looks, s.at, s.retryN + 1, now + retryDelay(s.retryN + 1))
        else PulseState(k.mark, k.looks, now)
    }
}
