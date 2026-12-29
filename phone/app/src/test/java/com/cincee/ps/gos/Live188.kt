package com.cincee.ps.gos

/**
 * The live link as it was in Master 1.88 (ps-gos 1cf566c, LiveLink.kt), ported onto LiveEnv so the model phone can run it:
 * the baseline the 1.89 link is measured against. Test only. The logic is the old file's, function by function; the only
 * changes are env.later for the Handler, env.now for the elapsed clock, and a timer for the socket's 75 s read timeout
 * (which, like the Handler, only counted awake time). It sets no alarm and holds no wake lock, because 1.88 did not.
 */
class Live188(private val env: LiveEnv) {
    private companion object { const val HEARTBEAT_MS = 30_000L; const val TOKEN_EARLY_MS = 180_000L; const val READ_TIMEOUT_MS = 75_000L }
    private var running = false
    private var conn: LiveSocket? = null
    private var tries = 0
    private var ref = 1
    private var token: String? = null
    private var tokenExp = 0L
    private var topics: List<String> = emptyList()
    private val refused = mutableSetOf<String>()
    private var downSince = 0L
    private var lastAsk = 0L
    private var lastWake = 0L
    private var wakeSet = false
    @Volatile var up = false; private set

    fun start() { if (!running) { running = true; env.log("live: start"); connect() } }
    fun stop() { if (running) { running = false; env.log("live: stop"); drop("stopped"); env.forget(connectR); env.forget(wakeR); wakeSet = false } }
    fun kick() { if (!running) return; if (conn == null) { tries = 0; env.forget(connectR); connect() } else freshToken() }

    private val connectR = Runnable { connect() }
    private val beatR = object : Runnable { override fun run() { conn?.let { c -> if (!c.send(LiveClock.heartbeat(ref++))) drop("heartbeat failed") else env.later(HEARTBEAT_MS, this) } } }
    private val tokenR = Runnable { freshToken() }
    private val wakeR = Runnable { wakeSet = false; lastWake = env.now(); env.pulse(true, "live") }
    private val readR = Runnable { if (conn != null) drop("SocketTimeoutException") }

    private val listener = object : LiveSocket.Listener {
        override fun opened(s: LiveSocket) = env.later(0) { opened1(s) }
        override fun text(s: LiveSocket, t: String) = env.later(0) { text1(s, t) }
        override fun gone(s: LiveSocket, why: String) = env.later(0) { if (s === conn) drop(why) }
    }

    private fun connect() {
        if (!running || conn != null) return
        if (!env.online()) { up = false; return }   // the network callback brings it back
        val cur = env.session()
        if (cur == null || cur.second <= env.wall() + 60_000) { up = false; askToken(); return }
        val uid = LiveClock.uid(cur.first) ?: return
        token = cur.first; tokenExp = cur.second
        topics = LiveClock.topics(uid).filter { it !in refused }
        conn = env.open(listener)
    }

    private fun opened1(c: LiveSocket) {
        if (c !== conn) return
        val t = token ?: return
        topics.forEach { c.send(LiveClock.join(it, t, ref++)) }
        env.forget(beatR); env.later(HEARTBEAT_MS, beatR)
        env.forget(tokenR); env.later((tokenExp - TOKEN_EARLY_MS - env.wall()).coerceAtLeast(5_000), tokenR)
        env.forget(readR); env.later(READ_TIMEOUT_MS, readR)
    }

    private fun text1(c: LiveSocket, s: String) {
        if (c !== conn) return
        env.forget(readR); env.later(READ_TIMEOUT_MS, readR)
        when (LiveClock.heard(s)) {
            LiveClock.Heard.SIGNAL -> signal()
            LiveClock.Heard.JOINED -> {
                if (!up) {
                    up = true; tries = 0
                    val gap = if (downSince > 0) env.now() - downSince else 0
                    env.log("live: up${if (gap > 0) " after ${gap / 1000} s down" else ""}")
                    if (gap > HEARTBEAT_MS) env.pulse(false, "live back")
                    downSince = 0
                }
            }
            LiveClock.Heard.REFUSED -> runCatching { org.json.JSONObject(s).optString("topic") }.getOrNull()?.let { t ->
                if (t.startsWith("realtime:inbox:") && refused.add(t)) env.log("live: no inbox signal on this account (cards come with pokes and checks)")
            }
            LiveClock.Heard.CLOSED -> drop("closed by the server")
            else -> {}
        }
    }

    private fun signal() {
        env.log("live: signal")
        if (wakeSet) return
        wakeSet = true
        val now = env.now()
        env.later((LiveClock.wakeAt(now, lastWake) - now).coerceAtLeast(0), wakeR)
    }

    private fun drop(why: String) {
        val c = conn
        conn = null
        env.forget(beatR); env.forget(tokenR); env.forget(readR)
        if (c != null) { c.close(); env.log("live: down ($why)") }
        if (up || downSince == 0L) downSince = env.now()
        up = false
        if (running) { env.forget(connectR); env.later(LiveClock.backoff(tries++), connectR) }
    }

    private fun freshToken() {
        val cur = env.session()
        if (cur != null && cur.first != token && cur.second > env.wall() + 60_000) {
            token = cur.first; tokenExp = cur.second
            val c = conn
            if (c == null) { connect(); return }
            topics.forEach { c.send(LiveClock.accessToken(it, cur.first, ref++)) }
            env.forget(tokenR); env.later((tokenExp - TOKEN_EARLY_MS - env.wall()).coerceAtLeast(5_000), tokenR)
            return
        }
        if (tokenExp in 1..(env.wall() + TOKEN_EARLY_MS)) askToken()
        env.forget(tokenR); env.later(60_000, tokenR)
    }
    /** At most every 10 minutes, and not forced: with nothing new in the vault the page is not woken (the 1.88 fault). */
    private fun askToken() {
        val now = env.now()
        if (lastAsk > 0 && now - lastAsk < 600_000) return
        lastAsk = now
        env.pulse(false, "token")
    }

    fun netAvailable() { if (running && conn == null) { tries = 0; env.forget(connectR); connect() } }
    fun netLost() { if (running && !env.online()) drop("network lost") }
}
