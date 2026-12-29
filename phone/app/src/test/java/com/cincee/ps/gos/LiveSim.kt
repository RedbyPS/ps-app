package com.cincee.ps.gos

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Base64
import java.util.PriorityQueue
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/*
 * Master 1.89 (gospush): a model phone and fake servers for the live link's latency tests (LiveLatencyTest). No real
 * network: everything is on 127.0.0.1, and nothing here is in the APK.
 *
 * What is real: the link's engine (LiveCore, LiveSocket, LiveClock, LivePace: the code the phone runs), its websocket
 * over a real local TCP socket to a fake Realtime server that speaks the Phoenix messages Supabase uses, the vault probe
 * (VaultProbe.ask over real HTTP to a fake vault), a real AES-GCM decrypt of each fetched record, and the notification
 * ledger (NoteLedger, the rule Notifier.card uses to decide whether a card shows).
 *
 * What is a model, with the numbers written here so they can be argued with:
 *  - Time. The clock is the model's own: it stands still while code runs and bytes are on their way, and when nothing
 *    is in flight it jumps to the next thing that is due. So a delay on this clock is exactly the waits the code and
 *    the phone impose (debounce, alarm cadence, Doze windows, the page), the same on every run and on a busy Mac. The
 *    real time the work itself took (the socket, the frames, the probe, the decrypt) is measured beside it with the
 *    real clock and reported separately (SimPhone.realMs).
 *  - The processor. Awake while the screen is on, a wake lock is held, a Doze maintenance window is open, or for a moment
 *    after an alarm, an incoming packet or another app's wake up. Otherwise it sleeps, and then delayed work on the
 *    link's own thread (a Handler on the phone) does not run: its clock only counts awake time.
 *  - Alarms. Exact while idle alarms fire on time, except in deep Doze without the battery exception: then at most 72 an
 *    hour for the whole app (AOSP AlarmManagerService), else delayed.
 *  - Doze. Light: idle 5, 10, then 15 minutes with a 1 minute window between. Deep (not moving): after 64.5 minutes,
 *    idle 1, 2, 4, then 6 hours with a 5 then 10 minute window between (AOSP DeviceIdleController).
 *  - The background check (WorkManager): about every 15 minutes, held back while the phone dozes until the next window
 *    unless Master is excluded from battery optimisation (then Doze lets its jobs run).
 *  - A foreground service may start from the background only with the battery exception, from an exact alarm, at boot
 *    or with Master on screen (Android 12 and later).
 *  - The server: closes a socket it received nothing on for 60 s (Phoenix), closes the channels when the token ends,
 *    and keeps no signal for a link that is away.
 *  - The page (a WebView on the phone, not available here): PAGE_COLD_MS to start headless and open the vault,
 *    NET_MS for each request's way through the VPN, CARD_MS the page's own wait before a mail card (400 ms in
 *    mailcards), PAGE_TAIL_MS before it reports done (3.5 s in bridge.ts). Its Supabase client renews the token only
 *    in the last 90 seconds (auth-js).
 */

/** The model's clock, its scheduler and its processor. One thread (the test's) runs everything that is due, in order. */
class Sim(seed: Long = 1) {
    companion object {
        const val BASE = 10_000_000L                 // elapsed ms at the start (0 means "never" in the code under test)
        const val WALL0 = 1_797_033_600_000L         // the time of day at the start
        const val PACKET_WAKE_MS = 300L              // an incoming packet keeps the phone up this long
        const val ALARM_WAKE_MS = 200L
    }

    val rnd = java.util.Random(seed)
    @Volatile private var jumped = 0L
    fun now(): Long = BASE + jumped
    fun wall(): Long = WALL0 + (now() - BASE)

    private class Item(val at: Long, val seq: Long, val key: Any?, val gen: Int, val run: () -> Unit)
    private val lock = Object()
    private val world = PriorityQueue<Item>(compareBy<Item>({ it.at }, { it.seq }))     // due at an elapsed time, awake or not
    private val handler = PriorityQueue<Item>(compareBy<Item>({ it.at }, { it.seq }))   // due at an awake time (a Handler)
    private var seq = 0L
    @Volatile var gen = 0; private set          // the process: work posted by a dead one is dropped

    // ---------- the processor ----------
    var screenOn = true; private set
    var maintenance = false; private set        // a Doze maintenance window: the phone is up
    var deepIdle = false; private set           // PowerManager.isDeviceIdleMode
    var lightIdle = false; private set
    /** Does an incoming packet wake the phone? (It does on a real phone; false shows what the link would do if not.) */
    var packetsWake = true
    private var lockUntil = 0L
    private var kernelUntil = 0L
    private var asleepTotal = 0L
    private var mark = now()
    var wakeLockMs = 0L; private set            // total time a wake lock kept the phone up while its screen was off

    private fun awakeEnd() = if (screenOn || maintenance) Long.MAX_VALUE else maxOf(lockUntil, kernelUntil)
    /** Bring the books up to now. Called (under the lock) before anything that changes whether the phone is awake. */
    private fun account(): Long {
        val n = now()
        val end = awakeEnd()
        if (end != Long.MAX_VALUE) {
            asleepTotal += (n - maxOf(mark, end)).coerceAtLeast(0)
            if (!screenOn && !maintenance) wakeLockMs += (minOf(n, lockUntil) - maxOf(mark, kernelUntil)).coerceAtLeast(0)
        }
        mark = n
        return n
    }
    fun awake(): Boolean = synchronized(lock) { now() < awakeEnd() }
    fun dozing() = (lightIdle || deepIdle) && !maintenance

    fun setScreen(on: Boolean) = synchronized(lock) { account(); screenOn = on; lock.notifyAll() }
    fun setDoze(light: Boolean, deep: Boolean, maint: Boolean) = synchronized(lock) { account(); lightIdle = light; deepIdle = deep; maintenance = maint; lock.notifyAll() }
    /** A wake lock with a timeout (0: let go). The longest one asked for wins, as two locks would. */
    fun hold(owner: Int, ms: Long) = synchronized(lock) {
        account()
        val n = now()
        if (owner == 0) linkLock = if (ms > 0) n + ms else 0 else pulseLock = if (ms > 0) n + ms else 0
        lockUntil = maxOf(linkLock, pulseLock)
        lock.notifyAll()
    }
    private var linkLock = 0L
    private var pulseLock = 0L
    /** Something woke the phone for a moment (an alarm, a packet, another app). */
    fun kernelWake(ms: Long) = synchronized(lock) { account(); kernelUntil = maxOf(kernelUntil, now() + ms); lock.notifyAll() }

    // ---------- scheduling ----------
    /** Run at an elapsed time, whether the phone is awake or not (the server, the world, an alarm's delivery). */
    fun at(t: Long, run: () -> Unit): Any = synchronized(lock) { Item(t, seq++, null, -1, run).also { world.add(it); lock.notifyAll() } }
    fun after(ms: Long, run: () -> Unit) = at(now() + ms, run)
    fun cancel(item: Any?) = synchronized(lock) { world.remove(item) }
    /** Run after [ms] of AWAKE time, on the phone (a Handler.postDelayed). [key] lets forget() take it back. */
    fun later(ms: Long, key: Any?, g: Int, run: () -> Unit) = synchronized(lock) {
        val up = account() - asleepTotal
        handler.add(Item(up + ms, seq++, key, g, run)); lock.notifyAll()
    }
    fun forget(key: Any) = synchronized(lock) { handler.removeIf { it.key === key } }
    /** The process died: nothing it posted runs any more. */
    fun newProcess(): Int = synchronized(lock) { account(); gen++; handler.clear(); linkLock = 0; pulseLock = 0; lockUntil = 0; gen }

    // ---------- I/O that is on its way (so the clock never jumps over it) ----------
    private val conns = java.util.concurrent.CopyOnWriteArrayList<SimConn>()
    fun track(c: SimConn) { conns.add(c) }
    fun ping() = synchronized(lock) { lock.notifyAll() }
    fun packet() { if (packetsWake) kernelWake(PACKET_WAKE_MS) else ping() }
    private fun quiet(): Boolean { for (c in conns) if (!c.quiet()) return false; return true }

    /** Run everything that is due until the clock reads [until]. */
    fun run(until: Long) {
        while (true) {
            var todo: Item? = null
            synchronized(lock) {
                val start = System.nanoTime()
                while (!quiet()) {
                    lock.wait(1)
                    if (System.nanoTime() - start > 15_000_000_000L) throw AssertionError("sim: I/O did not settle: " + conns.filter { !it.quiet() }.joinToString { it.toString() })
                }
                conns.removeIf { it.over() }
                val n = account()
                val up = n - asleepTotal
                val end = awakeEnd()
                val isAwake = n < end
                var best = until
                var what = 0
                world.peek()?.let { if (it.at < best) { best = it.at; what = 1 } }
                if (isAwake) {
                    handler.peek()?.let { val e = n + (it.at - up).coerceAtLeast(0); if (e < best) { best = e; what = 2 } }
                    if (end < best) { best = end; what = 3 }   // the phone goes back to sleep first
                }
                if (best > n) { jumped += best - n; account() }
                when (what) {
                    1 -> todo = world.poll()
                    2 -> todo = handler.poll()
                    3 -> {}
                    else -> return
                }
            }
            val it = todo ?: continue
            if (it.gen == -1 || it.gen == gen) it.run()
        }
    }
    fun runFor(ms: Long) = run(now() + ms)

    // ---------- the log, as the phone would print it ----------
    val log = ArrayList<String>()
    fun log(s: String) { synchronized(log) { log.add(stamp(now()) + " I PSGOS: " + s) } }
    fun note(s: String) { synchronized(log) { log.add(stamp(now()) + "   (" + s + ")") } }
    fun stamp(t: Long): String {
        val ms = t - BASE + 21 * 3_600_000L   // the model's evening starts at 21:00
        return "%02d:%02d:%02d.%03d".format((ms / 3_600_000) % 24, (ms / 60_000) % 60, (ms / 1000) % 60, ms % 1000)
    }
}

/** One connection's bytes on their way, both directions. The clock waits until both ends have dealt with them. */
class SimConn {
    @Volatile var starting = true           // dialled, and the reader has not asked for its first byte yet
    val c2s = AtomicInteger(0)              // messages the phone wrote that the server has not finished with
    val s2c = AtomicLong(0)                 // bytes the server wrote that the phone has not finished with
    @Volatile var clientDone = false        // the phone's reader ended and reported it
    @Volatile var serverDone = false        // the server's reader ended
    @Volatile var finPending = false        // the server closed it and the phone has not noticed yet
    fun quiet() = (clientDone || !starting) && (serverDone || c2s.get() == 0) && (clientDone || (s2c.get() == 0L && !finPending))
    fun over() = clientDone && serverDone
    override fun toString() = "conn(starting=$starting c2s=${c2s.get()} s2c=${s2c.get()} clientDone=$clientDone serverDone=$serverDone fin=$finPending)"
}

/** The phone's end of a local socket, counting what is on its way. */
class SimSocket(private val real: Socket, private val conn: SimConn, private val sim: Sim) : Socket() {
    private val src = real.getInputStream()
    private val dst = real.getOutputStream()
    private val inp = object : InputStream() {
        private var held = 0L   // bytes handed to the reader that it may still be working on
        override fun read(): Int { val b = ByteArray(1); val n = read(b, 0, 1); return if (n < 0) -1 else b[0].toInt() and 0xff }
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            // The reader is back for more: everything it was handed is dealt with (and posted to the link's thread).
            if (held > 0) { conn.s2c.addAndGet(-held); held = 0 }
            conn.starting = false
            sim.ping()
            val n = try { src.read(b, off, len) } catch (e: IOException) { sim.packet(); throw e }
            if (n > 0) held += n
            sim.packet()   // data, or the server's close: either one is a packet that wakes the phone
            return n
        }
    }
    private val out = object : OutputStream() {
        override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)
        override fun write(b: ByteArray, off: Int, len: Int) {
            conn.c2s.incrementAndGet()
            try { dst.write(b, off, len); dst.flush() } catch (e: IOException) { conn.c2s.decrementAndGet(); sim.ping(); throw e }
        }
    }
    override fun getInputStream(): InputStream = inp
    override fun getOutputStream(): OutputStream = out
    // Closing is not the end of it: the reader thread still has to notice and report (LiveSocket's gone). Only then is
    // this end done (SimPhone marks it), so the clock never moves on between the close and its report.
    override fun close() { runCatching { real.close() }; sim.ping() }
    override fun isClosed() = real.isClosed
}

/**
 * A fake Supabase Realtime on a local port: the websocket upgrade, phx_join (the inbox topic can be refused, as for any
 * account but the developer's), heartbeat, access_token, broadcasts, the 60 s close of a silent socket and the close when a token
 * ends. It counts every byte it sends: that is the link's Realtime egress.
 */
class FakeRealtime(private val sim: Sim, var quietMs: Long = 60_000L) {
    private val server = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
    val port: Int get() = server.localPort
    val bytesOut = AtomicLong(0)
    val accepted = AtomicInteger(0)
    val heartbeats = AtomicInteger(0)
    var refuseInbox = false
    @Volatile var stopped = false
    private val conns = java.util.concurrent.CopyOnWriteArrayList<C>()
    // Which model connection a socket belongs to, by the phone's local port: exact whatever order things happen in.
    private val byPort = java.util.concurrent.ConcurrentHashMap<Int, SimConn>()

    init { Thread({ while (!stopped) { val s = try { server.accept() } catch (e: IOException) { break }; C(s).start() } }, "fake-rt-accept").apply { isDaemon = true }.start() }
    fun bind(localPort: Int, c: SimConn) { byPort[localPort] = c }
    fun close() { stopped = true; runCatching { server.close() }; conns.forEach { runCatching { it.sock.close() } } }
    fun joinedCount() = conns.count { it.alive && it.topics.isNotEmpty() && !it.blackhole }

    /** An empty signal to every link that has joined [topicStart]... Returns how many heard it (0: it is lost). */
    fun broadcast(topicStart: String, event: String, payload: JSONObject = JSONObject()): Int {
        var n = 0
        for (c in conns) if (c.alive && !c.blackhole) for (t in c.topics) if (t.startsWith(topicStart)) {
            if (c.send(JSONObject().put("topic", t).put("event", "broadcast").put("payload", JSONObject().put("type", "broadcast").put("event", event).put("payload", payload)).put("ref", JSONObject.NULL).toString())) n++
        }
        return n
    }
    /** The server closes every socket (a restart on its side, a proxy cutting it). */
    fun killAll(): Int { var n = 0; for (c in conns) if (c.alive) { c.shut(); n++ }; return n }
    /** The path is gone without a word (the old network, a NAT entry that timed out): nothing is answered any more. */
    fun blackholeAll() { for (c in conns) if (c.alive) c.blackhole = true }

    private inner class C(val sock: Socket) {
        @Volatile lateinit var conn: SimConn
        @Volatile var alive = true
        @Volatile var blackhole = false
        val topics = java.util.concurrent.CopyOnWriteArrayList<String>()
        @Volatile var lastHeard = sim.now()
        @Volatile var tokenExp = 0L
        private val out = sock.getOutputStream()
        fun start() { Thread({ run() }, "fake-rt-conn").apply { isDaemon = true }.start() }

        @Synchronized fun raw(b: ByteArray): Boolean {
            if (!alive) return false
            conn.s2c.addAndGet(b.size.toLong())
            return try { out.write(b); out.flush(); bytesOut.addAndGet(b.size.toLong()); true } catch (e: IOException) { conn.s2c.addAndGet(-b.size.toLong()); false }
        }
        fun send(text: String): Boolean {
            val p = text.toByteArray()
            val head = if (p.size < 126) byteArrayOf(0x81.toByte(), p.size.toByte()) else byteArrayOf(0x81.toByte(), 126, (p.size ushr 8).toByte(), (p.size and 0xff).toByte())
            return raw(head + p)
        }
        fun shut() {
            if (!alive) return
            alive = false
            conn.finPending = true
            runCatching { sock.close() }
            sim.ping()
        }

        private fun run() {
            // The phone's side names its connection right after it connects; wait for that (a moment at most).
            var found: SimConn? = null
            for (i in 0 until 5000) { found = byPort.remove(sock.port); if (found != null) break; Thread.sleep(1) }
            conn = found ?: SimConn().also { it.clientDone = true }
            conns.add(this); accepted.incrementAndGet()
            try {
                val inp = DataInputStream(BufferedInputStream(sock.getInputStream()))
                val sb = StringBuilder()
                while (!sb.endsWith("\r\n\r\n")) sb.append(inp.readUnsignedByte().toChar())
                val key = sb.lineSequence().first { it.lowercase().startsWith("sec-websocket-key:") }.substringAfter(':').trim()
                heard()
                raw(("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${WsFrame.accept(key)}\r\n" +
                    "date: Fri, 11 Dec 2026 21:00:00 GMT\r\nserver: Cowboy\r\n\r\n").toByteArray())
                conn.c2s.decrementAndGet(); sim.ping()
                while (true) {
                    val b0 = inp.readUnsignedByte(); val b1 = inp.readUnsignedByte()
                    val op = b0 and 0x0f
                    var len = (b1 and 0x7f).toLong()
                    if (len == 126L) len = inp.readUnsignedShort().toLong() else if (len == 127L) len = inp.readLong()
                    val mask = if (b1 and 0x80 != 0) ByteArray(4).also { inp.readFully(it) } else null
                    val p = ByteArray(len.toInt()).also { inp.readFully(it) }
                    if (mask != null) for (i in p.indices) p[i] = (p[i].toInt() xor mask[i % 4].toInt()).toByte()
                    try {
                        if (op == WsFrame.CLOSE) { alive = false; break }
                        if (op == WsFrame.TEXT && !blackhole) { heard(); onText(String(p)) }
                    } finally { conn.c2s.decrementAndGet(); sim.ping() }
                }
            } catch (e: Exception) { /* the phone closed it, or it was shut */ }
            alive = false
            conns.remove(this)
            runCatching { sock.close() }
            conn.serverDone = true
            sim.ping()
        }

        /** Something came from the phone: the 60 s start again. */
        private fun heard() {
            val t = sim.now()
            lastHeard = t
            sim.at(t + quietMs) { if (alive && !blackhole && lastHeard == t) shut() }
        }

        private fun onText(text: String) {
            val m = JSONObject(text)
            val topic = m.optString("topic"); val ref = m.optString("ref")
            when (m.optString("event")) {
                "heartbeat" -> { heartbeats.incrementAndGet(); send(reply("phoenix", ref, "ok", JSONObject())) }
                "phx_join" -> {
                    val exp = LiveClock.exp(m.getJSONObject("payload").optString("access_token"))
                    if (exp <= sim.wall() || (refuseInbox && topic.startsWith("realtime:inbox:"))) { send(reply(topic, ref, "error", JSONObject().put("reason", "Unauthorized"))); return }
                    topics.add(topic)
                    send(reply(topic, ref, "ok", JSONObject().put("postgres_changes", JSONArray())))
                    send(JSONObject().put("topic", topic).put("event", "presence_state").put("payload", JSONObject()).put("ref", JSONObject.NULL).toString())
                    token(exp)
                }
                "access_token" -> token(LiveClock.exp(m.getJSONObject("payload").optString("access_token")))
            }
        }
        /** "If a new JWT is never received on the Channel, the client will be disconnected when the JWT expires." */
        private fun token(exp: Long) {
            tokenExp = exp
            sim.at(sim.now() + (exp - sim.wall())) {
                if (alive && !blackhole && tokenExp == exp) {
                    for (t in topics) send(JSONObject().put("topic", t).put("event", "system").put("payload", JSONObject().put("status", "error").put("message", "Token has expired")).put("ref", JSONObject.NULL).toString())
                    sim.after(50) { shut() }
                }
            }
        }
        private fun reply(topic: String, ref: String, status: String, response: JSONObject) =
            JSONObject().put("topic", topic).put("event", "phx_reply").put("payload", JSONObject().put("status", status).put("response", response)).put("ref", ref).toString()
    }
}

/**
 * A fake vault over HTTP on a local port: vault_probe (a small answer that changes when a record is added) and the
 * changed records as ciphertext. It only answers a token that has not ended. It counts the bytes it sends.
 */
class FakeVault(private val sim: Sim) {
    private val server = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
    val base: String get() = "http://127.0.0.1:${server.localPort}"
    val bytesOut = AtomicLong(0)
    val probes = AtomicInteger(0)
    /** Records this phone saved itself: they move the records' probe but are nothing for it to fetch. */
    val ownWrites = AtomicInteger(0)
    val fetches = AtomicInteger(0)
    private val records = java.util.concurrent.CopyOnWriteArrayList<Pair<String, String>>()   // id, ciphertext
    @Volatile private var stopped = false
    private val key = SecretKeySpec(ByteArray(32) { (it * 7 + 3).toByte() }, "AES")

    init { Thread({ while (!stopped) { val s = try { server.accept() } catch (e: IOException) { break }; serve(s) } }, "fake-vault").apply { isDaemon = true }.start() }
    fun close() { stopped = true; runCatching { server.close() } }

    /** A new record: a card, sealed as the vault's records are (AES-GCM here). The server only ever holds the ciphertext. */
    fun add(id: String) {
        val iv = ByteArray(12).also { java.security.SecureRandom().nextBytes(it) }
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv)) }
        val ct = c.doFinal(JSONObject().put("id", id).put("rev", "1").put("title", "A client wrote").put("body", "x".repeat(600)).toString().toByteArray())
        records.add(id to Base64.getEncoder().encodeToString(iv + ct))
    }
    /** The phone's side: open one record. Real decryption, so the path does the work the page does. */
    fun open(cipher: String): JSONObject {
        val all = Base64.getDecoder().decode(cipher)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, all, 0, 12)) }
        return JSONObject(String(c.doFinal(all, 12, all.size - 12)))
    }
    /** The changed records after the first [since], as the page's change only sync gets them. Null: refused. */
    fun fetch(token: String, since: Int): List<Pair<String, String>>? {
        val h = (java.net.URL("$base/rest/v1/records?since=$since").openConnection() as java.net.HttpURLConnection).apply {
            connectTimeout = 5000; readTimeout = 5000; setRequestProperty("Authorization", "Bearer $token")
        }
        if (h.responseCode != 200) { h.disconnect(); return null }
        val a = JSONArray(String(h.inputStream.use { it.readBytes() }))
        h.disconnect()
        return (0 until a.length()).map { a.getJSONObject(it).let { o -> o.getString("id") to o.getString("c") } }
    }

    private fun serve(s: Socket) {
        try {
            s.soTimeout = 5000
            val inp = DataInputStream(BufferedInputStream(s.getInputStream()))
            val sb = StringBuilder()
            while (!sb.endsWith("\r\n\r\n")) sb.append(inp.readUnsignedByte().toChar())
            val lines = sb.lines()
            val len = lines.firstOrNull { it.lowercase().startsWith("content-length:") }?.substringAfter(':')?.trim()?.toIntOrNull() ?: 0
            if (len > 0) inp.readFully(ByteArray(len))
            val path = lines.first().split(' ')[1]
            val token = lines.firstOrNull { it.lowercase().startsWith("authorization:") }?.substringAfter("Bearer ")?.trim() ?: ""
            val ok = LiveClock.exp(token) > sim.wall()
            val body = when {
                !ok -> """{"message":"JWT expired"}"""
                // As vault_probe answers: the newest record's time, the records' fingerprint, the inbox's and the keys' hash.
                path.startsWith("/rest/v1/rpc/vault_probe") -> { probes.incrementAndGet(); val n = records.size + ownWrites.get()
                    JSONObject().put("r", "2026-12-11T21:%02d:%02d+00:00".format(n / 60 % 60, n % 60)).put("rfp", "%016x".format(n * 0x9E3779B97F4A7C15uL.toLong()))
                        .put("i", "%016x".format(records.size * 0x2545F4914F6CDD1DL)).put("k", "c3ab8ff13720e8ad").toString() }
                else -> { fetches.incrementAndGet(); val since = path.substringAfter("since=", "0").toIntOrNull() ?: 0
                    JSONArray(records.drop(since).map { JSONObject().put("id", it.first).put("c", it.second) }).toString() }
            }
            val head = "HTTP/1.1 ${if (ok) "200 OK" else "401 Unauthorized"}\r\ncontent-type: application/json; charset=utf-8\r\ncontent-length: ${body.toByteArray().size}\r\n" +
                "date: Fri, 11 Dec 2026 21:00:00 GMT\r\nserver: fake\r\nconnection: close\r\n\r\n"
            val all = (head + body).toByteArray()
            s.getOutputStream().write(all); s.getOutputStream().flush()
            bytesOut.addAndGet(all.size.toLong())
        } catch (e: Exception) { /* a client that went away */ }
        runCatching { s.close() }
    }
}

/** Which link runs on the model phone: the 1.89 engine, or the 1.88 one ported for the baseline. */
interface SimLink {
    val up: Boolean
    fun start(); fun stop(); fun kick(); fun wake(); fun nudge(why: String); fun replace(why: String); fun offline()
}

/**
 * The model phone: the process and its foreground service, the link in it, the page and the background check, the
 * wake alarm with GrapheneOS's rules, and what the phone is doing (screen, charger, Doze, the battery exception).
 * [code] "1.89" runs LiveCore; "1.88" runs Live188, the link as it was.
 */
class SimPhone(val sim: Sim, val rt: FakeRealtime, val vault: FakeVault, val code: String = "1.89") {
    companion object {
        const val UID = "3f1c2b6e-1a2b-4c3d-8e9f-0123456789ab"
        const val PAGE_COLD_MS = 1_500L     // a headless page: the WebView, the bundle, opening the vault with the kept keys
        const val PAGE_WARM_MS = 150L       // the page is still in memory (Master was open in this process)
        const val NET_MS = 120L             // one request and its answer through the VPN
        const val CARD_MS = 400L            // the page waits this long before it posts a mail card
        const val PAGE_TAIL_MS = 3_500L     // and this long before it reports the check done
        const val TOKEN_MS = 3_600_000L     // an access token lives an hour
        const val PAGE_RENEWS_WITHIN_MS = 90_000L
        fun jwt(exp: Long) = "eyJhbGciOiJIUzI1NiJ9." + Base64.getUrlEncoder().withoutPadding().encodeToString("""{"sub":"$UID","exp":${exp / 1000}}""".toByteArray()) + ".sig"
    }

    // What the phone is doing.
    var exempt = false
    var charging = false
    var quiet = false
    var online = true
    var backgroundOn = true         // Background checks
    var liveOn = true               // Instant notifications
    var pageWarm = false
    /** Does the system start the sticky service again a second after the process died? */
    var stickyRestart = true

    // The process.
    @Volatile var alive = false; private set
    var service = false; private set
    var link: SimLink? = null; private set
    private var core: LiveCore? = null
    private var lastRescue = 0L
    val states = ArrayList<String>()   // every live:state the page would be sent

    // The session the page keeps (Session.kt on the phone): the access token and when it ends.
    @Volatile var token: String? = null
    @Volatile var tokenExp = 0L
    var renewals = 0; private set
    fun signIn() { tokenExp = sim.wall() + TOKEN_MS; token = jwt(tokenExp) }

    // Counters for the report.
    var alarmsFired = 0; private set
    var alarmsLate = 0; private set
    var pageWakes = 0; private set
    var opens = 0; private set
    val sent = LinkedHashMap<String, Long>()       // card id -> when the server sent its signal
    val shown = LinkedHashMap<String, Long>()      // card id -> when the notification was posted
    private val sentReal = HashMap<String, Long>()
    /** The real time (ms, this Mac's clock) from the server sending a signal to the notification, for the emails that
     *  were shown from their own signal: the work itself, with none of the model's waits in it. */
    val realMs = ArrayList<Double>()
    private var n = 0

    // ---------- the env the link runs on (one per process: a dead process's work goes nowhere) ----------
    private inner class Env(val g: Int) : LiveEnv {
        private fun mine() = g == sim.gen && alive
        override fun now() = sim.now()
        override fun wall() = sim.wall()
        override fun later(ms: Long, r: Runnable) { if (mine()) sim.later(ms, r, g) { r.run() } }
        override fun forget(r: Runnable) { sim.forget(r) }
        override fun alarm(at: Long) { if (mine()) setAlarm(at) }
        override fun awake(ms: Long) { if (mine()) sim.hold(0, ms) }
        override fun online() = online
        override fun session(): Pair<String, Long>? = token?.let { it to tokenExp }
        override fun phone() = LivePace.Phone(sim.screenOn, charging, sim.deepIdle && !sim.maintenance, exempt, quiet)
        override fun open(l: LiveSocket.Listener): LiveSocket {
            opens++
            val conn = SimConn()
            sim.track(conn)
            val counting = object : LiveSocket.Listener {
                override fun opened(s: LiveSocket) = l.opened(s)
                override fun text(s: LiveSocket, t: String) = l.text(s, t)
                override fun gone(s: LiveSocket, why: String) { l.gone(s, why); conn.clientDone = true; sim.ping() }
            }
            return LiveSocket("127.0.0.1", "/realtime/v1/websocket?apikey=test&vsn=1.0.0", {
                // A local connect that fails on a busy Mac is the test machine's matter, not the scenario's: try again.
                var real: Socket? = null
                var err: IOException? = null
                for (i in 0 until 20) {
                    try { real = Socket(InetAddress.getLoopbackAddress(), rt.port); break } catch (e: IOException) { err = e; if (rt.stopped) break; Thread.sleep(25) }
                }
                val r = real ?: throw err!!
                rt.bind(r.localPort, conn)
                SimSocket(r, conn, sim).also { socks.add(it) }
            }, counting).also { it.start() }
        }
        override fun pulse(force: Boolean, why: String) { if (mine()) envPulse(force, why) }
        override fun log(s: String) = sim.log(s)
        override fun changed() { core?.let { c -> states.add(LiveState.json(c.up, c.upSince, c.lastEventWall, LiveState.mode(backgroundOn, service, c.holding)).toString()) } }
    }
    private val socks = java.util.concurrent.CopyOnWriteArrayList<SimSocket>()

    private fun newLink(): SimLink {
        val env = Env(sim.gen)
        return if (code == "1.89") {
            val c = LiveCore(env); core = c
            object : SimLink {
                override val up get() = c.up
                override fun start() = c.start(); override fun stop() = c.stop(); override fun kick() = c.kick(); override fun wake() = c.wake()
                override fun nudge(why: String) = c.nudge(why); override fun replace(why: String) = c.replace(why); override fun offline() = c.offline()
            }
        } else {
            val c = Live188(env)
            object : SimLink {
                override val up get() = c.up
                override fun start() = c.start(); override fun stop() = c.stop(); override fun kick() = c.kick(); override fun wake() {}
                // 1.88 knew nothing of the screen or Doze; only the network callback did anything.
                override fun nudge(why: String) { if (why == "network") c.netAvailable() }
                override fun replace(why: String) = c.netAvailable()
                override fun offline() = c.netLost()
            }
        }
    }

    // ---------- the process and its service ----------
    /** Master is opened by hand, or the phone boots: the service may start. */
    fun open() { if (!alive) { alive = true }; syncService(true) }
    /** LiveService.sync. [allowed]: the start comes from the screen, boot or an exact alarm. Else only the battery exception lets it. */
    private fun syncService(allowed: Boolean): Boolean {
        val want = liveOn && backgroundOn
        if (!want) { link?.stop(); link = null; core = null; service = false; return false }
        if (service) return true
        if (allowed || exempt) {
            service = true
            link = newLink().also { it.start() }
            return true
        }
        sim.log("live service: not started (ForegroundServiceStartNotAllowedException)")
        if (code == "1.89") rescue()
        return false
    }
    /** LiveLink.rescue: an exact alarm may start the service. */
    private fun rescue() {
        val now = sim.now()
        val at = LiveRescue.at(now, lastRescue)
        if (at <= now + LiveRescue.SOON_MS) lastRescue = now
        sim.log("live service: trying again from an alarm in ${(at - now) / 1000} s")
        setAlarm(at)
    }
    /** GrapheneOS ends the Master process (memory, a WebView update, a crash). The alarm and the background check survive. */
    fun kill() {
        sim.note("the Master process is ended")
        alive = false; service = false; link = null; core = null; lastRescue = 0L; pageWarm = false
        pulseBusy = false; pulseAgain = false
        socks.forEach { it.close() }; socks.clear()
        sim.newProcess()
        if (stickyRestart) sim.after(1_000) {
            if (alive) return@after
            alive = true
            // Service.onStartCommand again, from the background: startForeground is refused without the exception.
            if (exempt) syncService(true)
            else { sim.log("live service: foreground start denied"); if (code == "1.89") rescue() }
        }
    }

    // ---------- the wake alarm (AlarmManager.setExactAndAllowWhileIdle, as GrapheneOS delivers it) ----------
    private var alarmItem: Any? = null
    private val whileIdle = ArrayDeque<Long>()      // when the app's while idle alarms fired, for the 72 an hour
    var maintenanceAt: () -> Long = { Long.MAX_VALUE }   // when the next Doze window opens (the scenario knows)
    private fun setAlarm(at: Long) {
        sim.cancel(alarmItem); alarmItem = null
        if (at == LiveCore.NONE) return
        val t = maxOf(at, sim.now() + 5_000)   // AlarmManager's MIN_FUTURITY
        alarmItem = sim.at(t) { deliver(at) }
    }
    /** True when this while idle alarm may fire now; else when it may. */
    private fun quotaAt(): Long {
        val now = sim.now()
        while (whileIdle.isNotEmpty() && whileIdle.first() < now - 3_600_000L) whileIdle.removeFirst()
        if (!sim.deepIdle || sim.maintenance || exempt || whileIdle.size < 72) return now
        return minOf(whileIdle[whileIdle.size - 72] + 3_600_000L, maintenanceAt())
    }
    private fun deliver(asked: Long) {
        val ok = quotaAt()
        if (ok > sim.now()) { alarmsLate++; alarmItem = sim.at(ok) { deliver(asked) }; return }
        alarmItem = null
        whileIdle.addLast(sim.now()); alarmsFired++
        sim.kernelWake(Sim.ALARM_WAKE_MS)
        // LiveWake.onReceive -> LiveLink.wake: the wake lock, the service (an exact alarm may start it), then the link.
        if (!alive) alive = true
        sim.hold(0, LiveClock.SHORT_MS)
        val ok2 = syncService(true)
        if (!ok2 && liveOn && backgroundOn) pulse(false, "wake")
        link?.wake()
    }
    /** One of Master's own timed alarms (a meeting reminder, the gym, a reminder) due at [at]: how late does it fire? */
    fun timedAlarm(at: Long, late: (Long) -> Unit) {
        sim.at(at) { val ok = quotaAt(); if (ok > sim.now()) sim.at(ok) { whileIdle.addLast(sim.now()); late(sim.now() - at) } else { whileIdle.addLast(sim.now()); late(0) } }
    }

    // ---------- the background check (PulseWorker: WorkManager, every 15 minutes, held back while the phone dozes) ----------
    private var jobWaiting = false
    /** WorkManager runs a periodic job once in each 15 minutes, not on the dot: up to 3 minutes into the period here. */
    private fun nextJob() = 15 * 60_000L + (sim.rnd.nextDouble() * 180_000 - 90_000).toLong()
    fun startJobs() { sim.after(nextJob()) { jobDue() } }
    private fun jobDue() {
        // Doze holds jobs back until its next window, except for an app excluded from battery optimisation.
        if ((sim.dozing() && !exempt) || !online) { jobWaiting = true; return }
        runJob()
    }
    /** A Doze window opened, or Doze ended: what waited runs. */
    fun dozeOpened() { if (jobWaiting && online) { jobWaiting = false; runJob() } }
    private fun runJob() {
        sim.after(nextJob()) { jobDue() }
        if (!backgroundOn) return
        sim.kernelWake(500)
        if (!alive) { alive = true; syncService(false) }   // GosApp.onCreate from the background
        pulse(false, "check")
    }

    // ---------- Pulse.now and the page ----------
    private var pulseBusy = false
    private var pulseAgain = false
    private var pulseAgainForce = false
    private var kept: String? = null       // the "probe" pref: what the copy is up to date with (ProbeMark)
    private var looks = 0                  // the "looks" pref (PulseCore.keep)
    /** Does the page name the probe it synced against in pulse:done? The 1.89 page does; the 1.88 one did not. */
    var pageNamesProbe = code == "1.89"
    /** Called right after the page's sync in a check (so a test can make something land during the page's wait). */
    var onSynced: (() -> Unit)? = null
    private var lastFull = 0L
    private var synced = 0
    private val ledgerStore = arrayOfNulls<String>(1)
    private val ledger = NoteLedger({ ledgerStore[0] }, { ledgerStore[0] = it })

    /** The Env's pulse, forwarded to this phone's own pulse below (a plain name, no labelled receiver call). */
    private fun envPulse(force: Boolean, why: String) = pulse(force, why)

    /** Pulse.now -> PulseNow.start: one at a time, a request meanwhile runs once after. Background checks off: nothing. */
    fun pulse(force: Boolean, why: String) {
        if (!backgroundOn) return
        if (pulseBusy) { pulseAgain = true; pulseAgainForce = pulseAgainForce || force || (code == "1.89" && why.startsWith("live")); return }
        pulseBusy = true
        sim.hold(1, 100_000)
        runOnce(force, why)
    }
    private fun done() {
        if (pulseAgain) { val f = pulseAgainForce; pulseAgain = false; pulseAgainForce = false; runOnce(f, "again"); return }
        pulseBusy = false
        sim.hold(1, 0)
    }
    private fun step(ms: Long, run: () -> Unit) { val g = sim.gen; sim.later(ms, null, g) { run() } }

    /** The fake vault always answers a good token. A local request that fails on a busy Mac is the test machine's
     *  matter, not the scenario's, so it is asked again (the call itself is the app's: VaultProbe.ask). */
    private fun <T> again(f: () -> T?): T? { for (i in 0 until 5) { f()?.let { return it }; Thread.sleep(20) }; return null }
    private fun probe(tok: String): ByteArray? = again { VaultProbe.read(vault.base, "test", tok) }

    /** Pulse.runOnce: the tiny probe, and only on a change (or force, or no token) the page. */
    private fun runOnce(force: Boolean, why: String) {
        val t0 = sim.now()
        step(NET_MS) {
            // Session.token: only a token with two minutes left may probe.
            val tok = token?.takeIf { tokenExp > sim.wall() + 120_000 }
            val before = tok?.let { probe(it) }
            val stale = sim.wall() - lastFull > 6 * 3_600_000L
            if (!PulseCore.wake(before, kept, stale, force)) { done(); return@step }
            // WebHost.pulse: the page wakes, headless when Master is closed.
            pageWakes++
            step(if (pageWarm) PAGE_WARM_MS else PAGE_COLD_MS) {
                // The page's Supabase client: a token in its last 90 seconds (or ended) is renewed, and handed to the shell.
                if (tokenExp - sim.wall() < PAGE_RENEWS_WITHIN_MS && online) {
                    signIn(); renewals++
                    link?.kick()   // Session.save -> LiveLink.kick
                }
                // The change only sync: the page's own vault_probe, then ciphertext from the vault, opened on the phone.
                step(NET_MS) {
                    val seen = token?.let { probe(it) }
                    val got = token?.let { tok2 -> again { runCatching { vault.fetch(tok2, synced) }.getOrNull() } }
                    val cards = got?.map { vault.open(it.second) } ?: emptyList()
                    if (got != null) synced += got.size
                    onSynced?.invoke()
                    step(CARD_MS) {
                        // Notifier.card: the ledger decides, then the notification is posted.
                        for (c in cards) {
                            val id = c.getString("id")
                            if (ledger.decide(id, c.optString("rev"), false, sim.wall()) != NoteLedger.Act.SKIP && id !in shown) {
                                shown[id] = sim.now()
                                if (why == "live") sentReal[id]?.let { realMs.add((System.nanoTime() - it) / 1e6) }
                            }
                        }
                    }
                    step(PAGE_TAIL_MS) {
                        val ok = got != null
                        sim.log("pulse ($why): ${PulseCore.word(before, kept)} -> ${if (ok) "ok" else "failed"} in ${sim.now() - t0} ms")
                        if (ok) {
                            // pulse:done: the 1.89 page names the probe its sync ran against (WebHost reads it with ProbeMark.fromPage).
                            val mark = if (pageNamesProbe && seen != null && got != null) ProbeMark.fromPage(JSONObject(String(seen))) else null
                            val after = token?.takeIf { tokenExp > sim.wall() + 120_000 }?.let { probe(it) }
                            val k = PulseCore.keep(mark, after, before, force, looks)
                            kept = k.mark; looks = k.looks; lastFull = sim.wall()
                        }
                        done()
                    }
                }
            }
        }
    }

    // ---------- what the test does to the phone ----------
    /** A new client email on the server: the record, then the empty signal to whoever listens. */
    fun newMail(): String {
        val id = "m:${++n}"
        vault.add(id)
        sent[id] = sim.now()
        sentReal[id] = System.nanoTime()
        val heard = rt.broadcast("realtime:inbox:", "inbox")
        sim.note("server: new mail $id, signal heard by $heard link${if (heard == 1) "" else "s"}")
        return id
    }
    fun screen(on: Boolean) { sim.note("screen ${if (on) "on" else "off"}"); sim.setScreen(on); if (service) link?.nudge(if (on) "screen on" else "screen off") }
    fun power(why: String) { if (service) link?.nudge("power") }
    /** The phone moved to another network. [other]: a different network (Wi-Fi to mobile data with no VPN); false: the
     *  same one over a new carrier (under a VPN). Either way the old path is dead. */
    fun network(other: Boolean) {
        sim.note("the network changed (${if (other) "another network" else "the same network over a new carrier"})")
        rt.blackholeAll()
        if (service) { if (other) link?.replace("network changed") else link?.nudge("network") }
    }
    fun delays(): List<Long> = sent.mapNotNull { (id, at) -> shown[id]?.let { it - at } }
    fun lost(): Int = sent.keys.count { it !in shown }
}

/** The Doze timetable of a phone whose screen went off at [from] (AOSP DeviceIdleController's defaults). */
object DozePlan {
    /** In a pocket or a bag (it moves): light Doze only. */
    fun light(sim: Sim, phone: SimPhone, from: Long, until: Long, deepAt: Long = Long.MAX_VALUE): List<Long> {
        val windows = ArrayList<Long>()
        var t = from + 4 * 60_000L
        var idle = 5 * 60_000L
        while (t < until && t < deepAt) {
            val start = t
            sim.at(start) { if (!sim.deepIdle) { sim.setDoze(true, false, false); sim.note("light Doze: idle"); phone.power("idle") } }
            t += idle
            if (t >= deepAt) break
            windows.add(t)
            val open = t
            sim.at(open) { if (!sim.deepIdle) { sim.setDoze(true, false, true); sim.note("light Doze: maintenance window"); phone.power("window"); phone.dozeOpened() } }
            t += 60_000L
            idle = minOf(idle * 2, 15 * 60_000L)
        }
        return windows
    }
    /** Lying still on a desk: light Doze first, deep Doze after 64.5 minutes, with windows after 1, 2, 4 and then 6 hours. */
    fun deep(sim: Sim, phone: SimPhone, from: Long, until: Long): List<Long> {
        val deepAt = from + 30 * 60_000L + 4 * 60_000L + 30_000L + 30 * 60_000L
        val windows = ArrayList(light(sim, phone, from, until, deepAt))
        var t = deepAt
        var idle = 60 * 60_000L
        var open = 5 * 60_000L
        while (t < until) {
            val start = t
            sim.at(start) { sim.setDoze(false, true, false); sim.note("deep Doze: idle"); phone.power("idle") }
            t += idle
            if (t >= until) break
            windows.add(t)
            val w = t
            sim.at(w) { sim.setDoze(false, true, true); sim.note("deep Doze: maintenance window"); phone.power("window"); phone.dozeOpened() }
            t += open
            idle = minOf(idle * 2, 6 * 3_600_000L)
            open = minOf(open * 2, 10 * 60_000L)
        }
        phone.maintenanceAt = { windows.firstOrNull { it > sim.now() } ?: Long.MAX_VALUE }
        return windows
    }
    /** Other apps and the system wake a phone that is not in deep Doze now and then, for a moment. */
    fun ambient(sim: Sim, from: Long, until: Long, every: Long = 90_000L, forMs: Long = 1_500L) {
        var t = from
        while (t < until) {
            t += every / 2 + (sim.rnd.nextDouble() * every).toLong()
            val at = t
            sim.at(at) { if (!sim.screenOn && !(sim.deepIdle && !sim.maintenance)) sim.kernelWake(forMs) }
        }
    }
}
