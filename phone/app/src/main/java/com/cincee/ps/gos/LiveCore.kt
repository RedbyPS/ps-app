package com.cincee.ps.gos

import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.Socket
import java.net.URL
import java.security.SecureRandom
import java.util.Base64

/*
 * Master 1.89 (gospush): the live link's engine, with no Android in it, so the unit tests run the very code the phone runs
 * against a local fake Realtime server and a model of a sleeping phone (LiveLatencyTest). LiveLink.kt is the phone.
 *
 * Why it was rebuilt (the developer, 11 Dec 2026: notifications late and in batches, sometimes none for 4 hours;
 * v189/gospush/RESEARCH.md has the causes and the sources):
 *  - Every timer of the 1.59 link was a Handler's, and a Handler's clock stops while the phone sleeps. The heartbeat
 *    was not sent, Supabase closed the socket after a minute, and the reconnect waited on the same stopped clock. Here
 *    each thing the link must do is a deadline in real elapsed time, and one exact wake alarm (LiveEnv.alarm) wakes the
 *    phone for the next one that matters. A short wake lock (LiveEnv.awake) holds it until the server has answered.
 *  - The token ran out after an hour and nothing renewed it: the ask did not wake the page, and a link without a token
 *    set no timer at all. Here the page is woken inside its own renewal window, and every state has a next step.
 *  - A dead socket was found only by a failed write. Here every heartbeat must be answered within 8 seconds, a socket
 *    that sent nothing for longer than the server allows is replaced at once, and a network change, leaving Doze and
 *    the screen coming on all check it.
 *  - After a gap or a restart the link looks once for what it missed (a signal is not kept for a link that was away).
 * It still only listens: empty signals in, one wake of the page out. Logs say what happened, never a token or an id.
 */

/** What the link needs from the phone it runs on. */
interface LiveEnv {
    /** Milliseconds that keep counting while the phone sleeps (elapsed realtime). */
    fun now(): Long
    /** The time of day in ms (token expiry, and the times the page reads). */
    fun wall(): Long
    /** Run [r] on the link's own thread after [ms] of AWAKE time. It does not run while the phone sleeps. */
    fun later(ms: Long, r: Runnable)
    fun forget(r: Runnable)
    /** One exact alarm that wakes the phone at [at] (elapsed ms) and calls LiveCore.wake. It replaces the one before;
     *  LiveCore.NONE takes it away. */
    fun alarm(at: Long)
    /** Keep the processor awake for at most [ms] more; 0 lets it sleep. */
    fun awake(ms: Long)
    fun online(): Boolean
    /** The page's access token and when it ends (time of day, ms), or null. Never the refresh token. */
    fun session(): Pair<String, Long>?
    fun phone(): LivePace.Phone
    /** A new socket to the Realtime server, already started. Its callbacks come from its own thread. */
    fun open(l: LiveSocket.Listener): LiveSocket
    /** Wake the page for its change only sync (Pulse.now). force: even when the vault's probe did not move. */
    fun pulse(force: Boolean, why: String)
    fun log(s: String)
    /** up, since, the last signal or the mode changed (the page's live:state). */
    fun changed()
}

/**
 * One websocket (RFC 6455) over a socket that [dial] hands over connected: the system TLS with the host name checked on
 * the phone, a plain local socket in the tests. Its own small client, so no library goes into the APK. One reader thread;
 * writes are short and synchronized.
 */
class LiveSocket(private val host: String, private val path: String, private val dial: () -> Socket, private val listener: Listener) {
    interface Listener {
        fun opened(s: LiveSocket)
        fun text(s: LiveSocket, t: String)
        /** The socket is finished. why: a class name or a plain reason, never a message (it could carry the address with the key). */
        fun gone(s: LiveSocket, why: String)
    }

    @Volatile private var sock: Socket? = null
    @Volatile private var out: OutputStream? = null
    @Volatile private var closed = false
    private val rnd = SecureRandom()
    fun start() = Thread({ run() }, "master-live-read").apply { isDaemon = true }.start()

    private fun run() {
        var why = "closed"
        try {
            val s = dial()
            sock = s
            if (closed) throw java.io.IOException("closed")
            val o = s.outputStream
            val key = Base64.getEncoder().encodeToString(ByteArray(16).also(rnd::nextBytes))
            o.write(("GET $path HTTP/1.1\r\nHost: $host\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                "Sec-WebSocket-Key: $key\r\nSec-WebSocket-Version: 13\r\nUser-Agent: Master app\r\n\r\n").toByteArray())
            o.flush()
            val inp = DataInputStream(BufferedInputStream(s.inputStream))
            val head = readHead(inp)
            if (!head.startsWith("HTTP/1.1 101")) throw java.io.IOException("no upgrade (${head.substringBefore('\r').take(40)})")
            val accept = head.lineSequence().firstOrNull { it.lowercase().startsWith("sec-websocket-accept:") }?.substringAfter(':')?.trim()
            if (accept != WsFrame.accept(key)) throw java.io.IOException("bad accept")
            out = o
            listener.opened(this)
            val msg = java.io.ByteArrayOutputStream()
            while (true) {
                val b0 = inp.readUnsignedByte(); val b1 = inp.readUnsignedByte()
                val fin = b0 and 0x80 != 0; val op = b0 and 0x0f
                var len = (b1 and 0x7f).toLong()
                if (len == 126L) len = inp.readUnsignedShort().toLong() else if (len == 127L) len = inp.readLong()
                if (len < 0 || len > (1 shl 20)) throw java.io.IOException("frame too big")
                val mask = if (b1 and 0x80 != 0) ByteArray(4).also { inp.readFully(it) } else null
                val p = ByteArray(len.toInt()).also { inp.readFully(it) }
                if (mask != null) for (i in p.indices) p[i] = (p[i].toInt() xor mask[i % 4].toInt()).toByte()
                when (op) {
                    WsFrame.TEXT, WsFrame.CONT -> {
                        msg.write(p)
                        if (msg.size() > (1 shl 20)) throw java.io.IOException("message too big")
                        if (fin) { val t = msg.toString("UTF-8"); msg.reset(); listener.text(this, t) }
                    }
                    WsFrame.PING -> frame(WsFrame.PONG, p)
                    WsFrame.CLOSE -> { why = "closed by the server"; break }
                    else -> {}
                }
            }
        } catch (e: Exception) {
            why = if (e is java.io.EOFException) "closed by the server" else e.javaClass.simpleName
        }
        runCatching { sock?.close() }
        listener.gone(this, why)
    }

    private fun readHead(inp: DataInputStream): String {
        val sb = StringBuilder()
        while (sb.length < 8192) {
            sb.append(inp.readUnsignedByte().toChar())
            if (sb.endsWith("\r\n\r\n")) return sb.toString()
        }
        throw java.io.IOException("head too long")
    }

    @Synchronized private fun frame(op: Int, p: ByteArray): Boolean {
        val o = out ?: return false
        return runCatching { o.write(WsFrame.encode(op, p, ByteArray(4).also(rnd::nextBytes))); o.flush() }.isSuccess
    }
    fun send(text: String): Boolean = frame(WsFrame.TEXT, text.toByteArray())
    fun close() { closed = true; runCatching { frame(WsFrame.CLOSE, byteArrayOf(0x03, 0xE8.toByte())) }; out = null; runCatching { sock?.close() } }
}

/** The link itself. Every function runs on the link's own thread (LiveEnv.later); the @Volatile fields are read from others. */
class LiveCore(private val env: LiveEnv) {
    companion object { const val NONE = Long.MAX_VALUE }

    private var running = false
    private var sock: LiveSocket? = null
    private var joined = false              // a topic answered ok on this socket
    private var tries = 0
    private var ref = 1
    private var token: String? = null
    private var tokenExp = 0L
    private var topics: List<String> = emptyList()
    private val refused = mutableSetOf<String>()
    private var downSince = 0L
    private var fresh = true                // no join yet since start: the first one looks for what was missed
    private var missed = false              // a joined socket was lost: a signal may have gone by unheard
    private var lastWake = 0L
    private var pace = LivePace.Pace(true, LiveClock.HEARTBEAT_MS, false, 0)
    private var paceWords = ""
    private var asleepBeat = LiveClock.HEARTBEAT_ASLEEP_MS
    private var slowBeat = false            // the last heartbeat came after the slow (asleep) interval and is not answered yet
    private var slowFails = 0
    private var tokenAsks = 0
    private var askAgainAt = 0L
    private var alarmAt = NONE

    // What is due when, in elapsed ms (NONE: nothing). tick() does whatever is due, arm() sets the timer and the alarm.
    private var beatAt = NONE               // the next heartbeat
    private var replyBy = NONE              // the heartbeat's answer must be here by then
    private var openBy = NONE               // a new socket must have joined by then
    private var retryAt = NONE              // the next connect attempt
    private var lookAt = NONE               // the next look (a pace without hold)
    private var tokenAt = NONE              // the next token step
    private var pageAt = NONE               // the page wake after a signal (debounced)
    private var sentAt = 0L                 // the last frame sent: the server counts its minute from what it receives
    private var quick = false               // the next heartbeat is a check after a change (nudge): its answer is owed sooner

    /** Is the link up (joined)? */
    @Volatile var up = false; private set
    /** When [up] last changed (time of day, ms). */
    @Volatile var upSince = env.wall(); private set
    /** When the last signal came: elapsed ms (the notification's timing line) and time of day (the page). 0: none yet. */
    @Volatile var lastSignalAt = 0L; private set
    @Volatile var lastEventWall = 0L; private set
    /** Does the link hold the socket right now (the page's mode "service")? */
    @Volatile var holding = false; private set

    private val tickR = Runnable { tick() }

    fun start() {
        if (running) return
        running = true; fresh = true; missed = false; tries = 0; downSince = 0L
        env.log("live: start")
        retryAt = env.now()
        tick()
    }

    fun stop() {
        if (!running) return
        running = false
        env.log("live: stop")
        sock?.let { it.close() }
        sock = null; joined = false
        beatAt = NONE; replyBy = NONE; openBy = NONE; retryAt = NONE; lookAt = NONE; tokenAt = NONE; pageAt = NONE
        env.forget(tickR); env.alarm(NONE); alarmAt = NONE; env.awake(0)
        holding = false; paceWords = ""
        setUp(false)
    }

    /** A new access token from the page (Session.save): join with it, or renew it on the open socket. */
    fun kick() {
        if (!running) return
        tokenAsks = 0; askAgainAt = 0L
        if (sock == null) { tries = 0; retryAt = env.now() } else tokenAt = env.now()
        tick()
    }

    /** The wake alarm went off (LiveWake): do whatever is due. */
    fun wake() { if (running) tick() }

    /** Something changed that may have broken the socket or brought the phone back: the screen came on, Doze ended, the
     *  network changed, the charger, the battery exception. Check the socket now instead of at the next heartbeat. */
    fun nudge(why: String) {
        if (!running) return
        val now = env.now()
        if (sock == null) { tries = 0; retryAt = now }
        else if (joined && replyBy == NONE && now - sentAt > 2_000) { beatAt = now; quick = true }
        tick()
    }

    /** The phone moved to another network (not the same one over a new carrier): a socket opened on the old one is dead
     *  for certain. Connect again now instead of asking it first. */
    fun replace(why: String) {
        if (!running) return
        if (sock != null) drop(why, 0) else { tries = 0; retryAt = env.now() }
        tick()
    }

    /** The network is gone: no use keeping a dead socket; the network coming back (nudge) connects again. */
    fun offline() { if (running && sock != null && !env.online()) { drop("network lost"); arm() } }

    // ---------- the socket's events (on the link's thread) ----------
    private val listener = object : LiveSocket.Listener {
        override fun opened(s: LiveSocket) = env.later(0) { onOpened(s) }
        override fun text(s: LiveSocket, t: String) = env.later(0) { onText(s, t) }
        override fun gone(s: LiveSocket, why: String) = env.later(0) { if (s === sock) { drop(why); arm() } }
    }

    private fun onOpened(s: LiveSocket) {
        if (s !== sock) return
        val t = token ?: return
        topics.forEach { s.send(LiveClock.join(it, t, ref++)) }
        val now = env.now()
        sentAt = now
        beatAt = now + pace.beatMs
        tokenAt = tokenStepAt(now)
        arm()
    }

    private fun onText(s: LiveSocket, text: String) {
        if (s !== sock) return
        when (LiveClock.heard(text)) {
            LiveClock.Heard.SIGNAL -> signal()
            LiveClock.Heard.JOINED -> onJoined()
            LiveClock.Heard.BEAT -> { replyBy = NONE; if (slowBeat) { slowBeat = false; slowFails = 0 } }
            LiveClock.Heard.REFUSED -> runCatching { org.json.JSONObject(text).optString("topic") }.getOrNull()?.let { t ->
                // inbox:<id> is the developer's own server signal: anyone else is refused once, then not asked again this run.
                if (t.startsWith("realtime:inbox:") && refused.add(t)) env.log("live: no inbox signal on this account (cards come with pokes and checks)")
            }
            LiveClock.Heard.CLOSED -> drop("closed by the server")
            LiveClock.Heard.NOTHING -> {}
        }
        arm()
    }

    private fun onJoined() {
        if (joined) return
        joined = true; openBy = NONE; tries = 0
        val now = env.now()
        val gap = if (downSince > 0) now - downSince else 0
        env.log("live: up${if (gap > 0) " after ${gap / 1000} s down" else ""}")
        // A signal is not kept for a link that was away. After any gap, however short, and on the first join after a
        // start (the process may have been dead for hours), one tiny probe; the page wakes only if the vault moved.
        if (fresh) env.pulse(false, "live start") else if (missed) env.pulse(false, "live back")
        fresh = false; missed = false; downSince = 0L
        setUp(true)
    }

    private fun signal() {
        val now = env.now()
        lastSignalAt = now; lastEventWall = env.wall()
        env.log("live: signal")
        if (pageAt == NONE) pageAt = LiveClock.wakeAt(now, lastWake)
        env.changed()
    }

    // ---------- connecting ----------
    private fun connect() {
        if (!running || sock != null) return
        // No network: the network coming back connects at once (nudge). The timer here is only the net under that.
        if (!env.online()) { setUp(false); tries = 0; retryAt = env.now() + LiveClock.GUARD_MS; return }
        val cur = env.session()
        // No usable token: ask the page, and try again when the next ask is allowed (the new token itself comes with kick).
        if (cur == null || cur.second <= env.wall() + 60_000) { setUp(false); askToken(); retryAt = maxOf(env.now() + 5_000, askAgainAt); return }
        val uid = LiveClock.uid(cur.first) ?: run { retryLater(); return }
        token = cur.first; tokenExp = cur.second
        topics = LiveClock.topics(uid).filter { it !in refused }
        joined = false
        openBy = env.now() + LiveClock.OPEN_WAIT_MS
        sock = env.open(listener)
    }

    /** Always leaves a next try: a link that could not connect must never sit there with no timer (1.88 did). */
    private fun retryLater() { retryAt = env.now() + LiveClock.backoff(tries++) }

    /** again: connect again after this many ms (default: the backoff). since: when the gap really began. */
    private fun drop(why: String, again: Long = -1, since: Long = env.now()) {
        val s = sock
        sock = null
        val now = env.now()
        if (s != null) { s.close(); env.log("live: down ($why)") }
        // The server closed a joined socket during the slow (asleep) heartbeat, and not because the token ended: twice
        // in a row and the slow cadence is not for this server. Back to the documented 25 s, also asleep. (Silence is
        // not counted: a dead path after a network change is silent too, and says nothing about the cadence.)
        val bySlow = pace.byAlarm && (slowBeat || now - sentAt > LiveClock.HEARTBEAT_MS + 5_000)
        if (s != null && joined && bySlow && asleepBeat > LiveClock.HEARTBEAT_MS && env.wall() < tokenExp - 5_000 &&
            (why.startsWith("closed") || why.startsWith("heartbeat failed")) && ++slowFails >= 2) {
            asleepBeat = LiveClock.HEARTBEAT_MS
            env.log("live: the server wants faster heartbeats, now every ${asleepBeat / 1000} s while the phone sleeps")
        }
        slowBeat = false
        beatAt = NONE; replyBy = NONE; openBy = NONE; tokenAt = NONE
        if (joined || downSince == 0L) downSince = since
        if (joined) missed = true
        joined = false
        setUp(false)
        if (running) { if (again >= 0) retryAt = now + again else retryLater() }
    }

    // ---------- the heartbeat ----------
    private fun beat() {
        val s = sock ?: return
        if (!joined) return
        val now = env.now()
        if (!s.send(LiveClock.heartbeat(ref++))) { drop("heartbeat failed", 0); return }
        slowBeat = now - sentAt > LiveClock.HEARTBEAT_MS + 5_000
        sentAt = now
        replyBy = now + (if (quick) LiveClock.REPLY_WAIT_CHECK_MS else LiveClock.REPLY_WAIT_MS)
        quick = false
        beatAt = now + pace.beatMs
    }

    // ---------- the token ----------
    private fun tokenStepAt(now: Long) = now + (tokenExp - LiveClock.TOKEN_EARLY_MS - env.wall()).coerceAtLeast(5_000)

    /** The token ends soon: a newer one from the page if it has one, else wake the page so it renews it. */
    private fun tokenStep() {
        val s = sock
        val now = env.now()
        if (s == null) { tokenAt = NONE; return }
        val cur = env.session()
        if (cur != null && cur.first != token && cur.second > env.wall() + 60_000) {
            token = cur.first; tokenExp = cur.second; tokenAsks = 0; askAgainAt = 0L
            topics.forEach { s.send(LiveClock.accessToken(it, cur.first, ref++)) }
            sentAt = now
            tokenAt = tokenStepAt(now)
            env.log("live: token renewed")
            return
        }
        if (!LiveClock.tokenDue(tokenExp, env.wall())) { tokenAt = tokenStepAt(now); return }
        askToken()
        tokenAt = maxOf(now + 30_000, askAgainAt)   // the page hands the token over when it has it (kick); this is the net under that
    }

    /** The page renews the token on a forced wake inside its last 90 seconds, and sends it (bridge "session", then kick).
     *  Asked again after 1, 2, 5 and then every 10 minutes while there is still none. */
    private fun askToken() {
        val now = env.now()
        if (now < askAgainAt) return
        askAgainAt = now + LiveClock.tokenRetry(tokenAsks++)
        env.log("live: asking the page for a new token")
        env.pulse(true, "token")
    }

    // ---------- the one place that does what is due ----------
    private fun tick() {
        if (!running) return
        val now = env.now()
        val p = LivePace.of(env.phone(), asleepBeat)
        if (p != pace || paceWords.isEmpty()) {
            val was = pace
            pace = p
            if (p.words() != paceWords) { paceWords = p.words(); env.log("live: $paceWords") }
            if (joined && beatAt != NONE && was.beatMs != p.beatMs) beatAt = minOf(beatAt, sentAt + p.beatMs)
            if (!p.hold && lookAt != NONE) lookAt = minOf(lookAt, now + p.lookMs)
            if (holding != p.hold) { holding = p.hold; env.changed() }
        }
        if (pace.hold) lookAt = NONE else if (lookAt == NONE) lookAt = now + pace.lookMs
        // A socket that sent nothing for longer than the server allows is closed on the server's side, whatever this
        // side thinks. Replace it now instead of waiting 8 seconds for an answer that cannot come.
        if (sock != null && joined && now - sentAt > LiveClock.SERVER_QUIET_MS) drop("silent for ${(now - sentAt) / 1000} s", 0, sentAt + LiveClock.SERVER_QUIET_MS)
        if (replyBy <= now) drop("no answer to the heartbeat", 0)
        if (openBy <= now && sock != null) drop("could not join")
        if (pageAt <= now) { pageAt = NONE; lastWake = now; env.pulse(true, "live") }
        if (lookAt <= now) {
            lookAt = now + pace.lookMs
            if (sock == null) { tries = 0; retryAt = now } else if (joined && replyBy == NONE) beatAt = now
        }
        if (sock == null && retryAt <= now) { retryAt = NONE; connect() }
        if (beatAt <= now && joined) beat()
        if (tokenAt <= now) tokenStep()
        arm()
    }

    /** The awake timer for the next deadline of any kind, and for the ones that must not wait for the phone to wake by
     *  itself: the wake lock when it is seconds away, the exact alarm when it is further. */
    private fun arm() {
        if (!running) return
        val now = env.now()
        val next = minOf(minOf(beatAt, replyBy, openBy, retryAt), minOf(lookAt, tokenAt, pageAt))
        env.forget(tickR)
        if (next != NONE) env.later((next - now).coerceAtLeast(0), tickR)
        val phone = env.phone()
        // Must happen on time even asleep: an answer that is owed, a join in progress, a page wake, a look; and with
        // hold also the heartbeat, the reconnect and the token.
        var hard = minOf(minOf(replyBy, openBy), minOf(pageAt, lookAt))
        if (pace.hold) hard = minOf(hard, minOf(beatAt, retryAt, tokenAt))
        val guard = now + LiveClock.GUARD_MS
        if (phone.screenOn) {
            env.awake(0)
            // The processor is awake, the timer above is enough. The alarm stays as the guard that brings the service
            // back if the process dies; it is moved on only now and then, not on every heartbeat.
            if (alarmAt == NONE || alarmAt - now < LiveClock.GUARD_MS / 2 || alarmAt > guard + 1_000) setAlarm(guard)
            return
        }
        // A join in progress needs the processor until it is through; so does anything due within seconds.
        val soon = minOf(if (sock != null && !joined) openBy else NONE, if (hard - now <= LiveClock.SHORT_MS) hard else NONE)
        if (soon != NONE) env.awake((soon - now).coerceAtLeast(0) + 2_000) else env.awake(0)
        var far = NONE
        for (d in longArrayOf(replyBy, openBy, pageAt, lookAt) + (if (pace.hold) longArrayOf(beatAt, retryAt, tokenAt) else longArrayOf()))
            if (d != NONE && d - now > LiveClock.SHORT_MS && d < far) far = d
        if (far <= guard) { if (alarmAt == NONE || kotlin.math.abs(alarmAt - far) > 500) setAlarm(far) }
        else if (alarmAt == NONE || alarmAt - now < LiveClock.GUARD_MS / 2 || alarmAt > guard + 1_000) setAlarm(guard)
    }
    private fun setAlarm(at: Long) { alarmAt = at; env.alarm(at) }

    private fun setUp(v: Boolean) {
        if (up == v) return
        up = v; upSince = env.wall()
        env.changed()
    }
}

/** vault_probe, the same tiny call the page makes: the answer, or null when it could not ask. Plain JVM, so the
 *  latency test uses it against its local fake server. Off the main thread. */
object VaultProbe {
    /** The answer's hash (what the gym ring's poll compares). */
    fun ask(base: String, key: String, token: String): String? = read(base, key, token)?.let { ProbeMark.whole(it) }

    /** The answer itself: a small JSON object of hashes and a timestamp (ProbeMark reads it part by part). */
    fun read(base: String, key: String, token: String): ByteArray? = runCatching {
        val h = (URL("$base/rest/v1/rpc/vault_probe").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"; connectTimeout = 10_000; readTimeout = 10_000; doOutput = true
            setRequestProperty("apikey", key)
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Content-Type", "application/json")
        }
        h.outputStream.use { it.write("{}".toByteArray()) }
        if (h.responseCode != 200) { h.disconnect(); return null }
        val body = h.inputStream.use { it.readBytes() }
        h.disconnect()
        body
    }.getOrNull()
}
