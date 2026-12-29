package com.cincee.ps.gos

/*
 * Master 1.80 (gos-perf, the developer: "It logs in a bit slow as well"). With Stay signed in on, opening Master needs one Keystore read
 * (the sealed copy of the derived keys, StrongBox on the Pixel: slow, and one at a time behind Keys.gate). Before this,
 * that read started only after the page had loaded all its code, said "ready", got "hello" and asked "remember:unlock",
 * so its wait came on top of the page's start. Now the screen starts the same read on the bridge thread the moment it
 * opens a page that is not signed in yet, while the WebView is still loading, and hands the answer over when the page asks.
 *
 * Nothing about what is read or who may read it changes: the same file, the same key, the same rule (Stay signed in on,
 * not locked by hand, a sign in kept). The rule is checked again when the page asks, the answer is handed out once and
 * only within [StayAhead.TTL_MS], and a Lock, Forget or the rule book's nuke drops it. It lives only in this process's
 * memory, where the page holds the same keys a moment later anyway. Plain JVM code below, so StartAheadTest runs it.
 */

/** One value handed from an early reader to a later asker: at most once, only while fresh, never after [drop]. */
class Handoff<T : Any>(private val ttlMs: Long, private val now: () -> Long) {
    private var value: T? = null
    private var at = 0L
    private var gen = 0L
    /** A token for a read that starts now; [put] with an older token (a drop happened meanwhile) keeps nothing. */
    @Synchronized fun begin(): Long = gen
    @Synchronized fun put(token: Long, v: T?) { if (token == gen && v != null) { value = v; at = now() } }
    /** The value if there is a fresh one and [allowed] still says yes; always empties the handoff. */
    @Synchronized fun take(allowed: Boolean): T? {
        val v = value
        val fresh = v != null && now() - at in 0..ttlMs
        value = null
        return if (fresh && allowed) v else null
    }
    @Synchronized fun drop() { value = null; gen++ }
    @Synchronized fun holds(): Boolean = value != null
}

object StayAhead {
    const val TTL_MS = 30_000L
    private val box = Handoff<org.json.JSONObject>(TTL_MS) { android.os.SystemClock.elapsedRealtime() }

    /** The screen opened a page that is not signed in: read the keys now on the bridge thread (WebHost.bg). */
    fun start(c: android.content.Context) {
        val app = c.applicationContext
        val token = box.begin()
        WebHost.bg {
            val t0 = android.os.SystemClock.elapsedRealtime()
            val k = Remember.stayKeys(app)
            box.put(token, k)
            if (k != null) Plog.i("start: stay keys read ahead in ${android.os.SystemClock.elapsedRealtime() - t0} ms")
        }
    }
    /** The page asked (bridge thread): the early answer when the rule still holds, else null (then read as before). */
    fun take(c: android.content.Context): org.json.JSONObject? =
        box.take(Prefs.stay(c) && !Prefs.handLocked(c) && Remember.exists(c))
    /** Lock, Forget, the nuke: nothing kept. */
    fun drop() = box.drop()
}

/** Start timings for the log (never data): how long after the process started each step came. */
object StartClock {
    private val t0 = android.os.Process.getStartUptimeMillis()
    private val said = HashSet<String>()
    fun mark(step: String) {
        synchronized(this) { if (!said.add(step)) return }
        Plog.i("start: $step at ${android.os.SystemClock.uptimeMillis() - t0} ms after the process started")
    }
}
