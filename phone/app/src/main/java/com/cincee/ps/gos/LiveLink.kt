package com.cincee.ps.gos

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Handler
import android.os.HandlerThread
import android.os.PowerManager
import android.os.SystemClock
import java.net.InetSocketAddress
import java.net.Socket
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * The live link (V1.59): one quiet Supabase Realtime connection kept by Master itself while the island's service runs
 * (LiveService in Island.kt), so a new client email, lead reply, AI message or finished chat shows within seconds
 * instead of at the next background check. Why and the rules: LiveClock.kt.
 *
 * It only listens. It joins the owner's two private topics with the page's current access token (Session, never the
 * refresh token), hears empty signals, and on one wakes the page once for its usual change only sync (Pulse.now).
 *
 * Master 1.89 (gospush, the developer: notifications late and in batches, sometimes none for 4 hours): the link's logic moved to
 * LiveCore.kt (no Android in it, so the tests run it against a fake server and a sleeping phone). This file is the
 * phone under it: the link's own thread, the exact wake alarm that keeps the heartbeat going while the phone sleeps
 * (LiveWake below), a short wake lock, the network, and the phone's state (screen, charger, Doze, the battery
 * exception, a Lullaby sleep). Nothing here runs unless Instant notifications and Background checks are on, as before.
 */
object LiveLink : LiveEnv {
    private val ht = HandlerThread("master-live").apply { start() }
    private val h = Handler(ht.looper)
    @Volatile private var appOrNull: Context? = null
    private val core = LiveCore(this)
    @Volatile private var started = false

    /** Is the link up (joined)? Read by Settings and the log. */
    val up get() = core.up
    /** When the last signal came (elapsed ms), so the notification can log how long it took. */
    val lastSignalAt get() = core.lastSignalAt

    fun start(c: Context) { appOrNull = c.applicationContext; h.post { if (!started) { started = true; listenNet(); core.start() } } }
    fun stop() { h.post { if (started) { started = false; unlistenNet(); core.stop() } } }
    /** A new access token from the page (Session.save): use it now. */
    fun kick() { h.post { if (started) core.kick() } }
    /** The screen, Doze, the charger, the battery exception or a Lullaby sleep changed: check the socket and the pace now. */
    fun phoneChanged(why: String) { h.post { if (started) core.nudge(why) } }

    /**
     * The wake alarm went off (LiveWake, main thread). The service first: GrapheneOS lets an exact alarm start a
     * foreground service from the background, which is how the link comes back after the Master process died, with or
     * without the battery exception. Then whatever the link has due (a heartbeat, a look, a reconnect).
     */
    fun wake(c: Context, done: () -> Unit) {
        val a = c.applicationContext
        appOrNull = a
        awake(LiveClock.SHORT_MS)
        val ok = LiveService.sync(a)
        // No service even now: one plain check, so a long sleep is never a long silence (the page wakes only on a change).
        if (!ok && Prefs.live(a) && Prefs.background(a)) Pulse.now(a, force = false, why = "wake")
        h.post { try { if (started) core.wake() } finally { done() } }
    }

    /** The service could not start from the background. An exact alarm may start it: set the wake alarm a few seconds
     *  ahead. If that fails as well, not again for 15 minutes (LiveRescue). Only with the link switched on. */
    @Volatile private var lastRescue = 0L
    fun rescue(c: Context) {
        val a = c.applicationContext
        appOrNull = a
        if (Nuke.done(a) || !(Prefs.live(a) && Prefs.background(a))) return
        if (!a.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()) return
        val now = SystemClock.elapsedRealtime()
        val at = LiveRescue.at(now, lastRescue)
        if (at <= now + LiveRescue.SOON_MS) lastRescue = now
        Plog.i("live service: trying again from an alarm in ${(at - now) / 1000} s")
        alarm(at)
    }

    // ---------- the page's live:state (the 1.89 contract; the link stream reads it) ----------
    private var lastSent = ""
    private var lastPushAt = 0L
    private var pushSet = false
    private val pushR = Runnable { pushSet = false; push(false) }
    /** The page asked (bridge "live:get"), or a switch changed: answer now. */
    fun sendState(c: Context) { appOrNull = c.applicationContext; h.post { push(true) } }
    /** From the link: pushed on every change, at most once a second, and only while a page is there to hear it. */
    override fun changed() { if (!pushSet) { pushSet = true; h.postDelayed(pushR, (lastPushAt + 1_000 - SystemClock.uptimeMillis()).coerceAtLeast(0)) } }
    private fun push(force: Boolean) {
        val c = appOrNull ?: return
        val s = LiveState.json(core.up, core.upSince, core.lastEventWall, LiveState.mode(Prefs.background(c), LiveService.running && started, core.holding)).toString()
        if (!force && s == lastSent) return
        lastSent = s; lastPushAt = SystemClock.uptimeMillis()
        WebHost.postLive(s)
    }

    // ---------- what the link needs from the phone (LiveEnv) ----------
    override fun now() = SystemClock.elapsedRealtime()
    override fun wall() = System.currentTimeMillis()
    override fun later(ms: Long, r: Runnable) { h.postDelayed(r, ms) }
    override fun forget(r: Runnable) { h.removeCallbacks(r) }
    override fun online() = appOrNull?.let { Net.online(it) } ?: false
    override fun session(): Pair<String, Long>? = appOrNull?.let { Session.current(it) }
    override fun pulse(force: Boolean, why: String) { appOrNull?.let { Pulse.now(it, force, why) } }
    override fun log(s: String) = Plog.i(s)

    override fun phone(): LivePace.Phone {
        val c = appOrNull ?: return LivePace.Phone(screenOn = true, charging = false, idle = false, exempt = false, quiet = false)
        val pm = c.getSystemService(PowerManager::class.java)
        return LivePace.Phone(
            screenOn = pm.isInteractive,
            charging = c.getSystemService(BatteryManager::class.java).isCharging,
            idle = pm.isDeviceIdleMode,
            exempt = pm.isIgnoringBatteryOptimizations(c.packageName),
            quiet = Lullaby.quiet(c),
        )
    }

    private fun wakeIntent(c: Context) = PendingIntent.getBroadcast(c, 9101, Intent(c, LiveWake::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    /** One exact alarm on the elapsed clock that wakes the phone, also in Doze. Master always may (USE_EXACT_ALARM); if a
     *  build ever may not, the inexact kind is the fallback (later, and it cannot restart the service). */
    override fun alarm(at: Long) {
        val c = appOrNull ?: return
        val am = c.getSystemService(AlarmManager::class.java)
        runCatching {
            if (at == LiveCore.NONE) am.cancel(wakeIntent(c))
            else if (am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, wakeIntent(c))
            else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, wakeIntent(c))
        }.onFailure { Plog.i("live: alarm not set (${it.javaClass.simpleName})") }
    }

    @Volatile private var lock: PowerManager.WakeLock? = null
    /** A partial wake lock that lets go by itself after [ms]; a new call moves the end. Seconds at a time, never held. */
    override fun awake(ms: Long) {
        val c = appOrNull ?: return
        runCatching {
            val l = lock ?: synchronized(this) { lock ?: c.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "master:live").apply { setReferenceCounted(false) }.also { lock = it } }
            if (ms > 0) l.acquire(ms) else if (l.isHeld) l.release()
        }
    }

    override fun open(l: LiveSocket.Listener): LiveSocket {
        val host = java.net.URL(BuildConfig.SUPABASE_URL).host
        return LiveSocket(host, "/realtime/v1/websocket?apikey=${BuildConfig.SUPABASE_KEY}&vsn=1.0.0", { dial(host) }, l).also { it.start() }
    }
    /** The system TLS with the host name checked. Through whatever network the phone uses (its VPN): nothing is bound. */
    private fun dial(host: String): Socket {
        val plain = Socket()
        try {
            plain.connect(InetSocketAddress(host, 443), 15_000)
            val s = (SSLSocketFactory.getDefault() as SSLSocketFactory).createSocket(plain, host, 443, true) as SSLSocket
            s.sslParameters = s.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }
            s.soTimeout = 15_000
            s.startHandshake()
            if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, s.session)) throw java.io.IOException("host name")
            s.soTimeout = LiveClock.READ_TIMEOUT_MS
            return s
        } catch (e: Exception) {
            runCatching { plain.close() }
            throw e
        }
    }

    // ---------- the network (callbacks come on the link's thread) ----------
    private var net: ConnectivityManager.NetworkCallback? = null
    private var transports = ""
    private fun listenNet() {
        val c = appOrNull ?: return
        val cm = c.getSystemService(ConnectivityManager::class.java)
        transports = ""
        var last: Network? = null
        val cb = object : ConnectivityManager.NetworkCallback() {
            // Another network became the phone's own: a socket opened on the old one is dead. The same one again: check it.
            override fun onAvailable(n: Network) {
                val other = last != null && last != n
                last = n
                if (started) { if (other) core.replace("network changed") else core.nudge("network") }
            }
            override fun onLost(n: Network) { if (started) { if (Net.online(c)) core.nudge("network") else core.offline() } }
            // Under a VPN the default network stays the same when Wi-Fi gives way to mobile data: only what it runs over
            // changes. A socket may or may not survive that, so it is checked (one heartbeat), not thrown away.
            override fun onCapabilitiesChanged(n: Network, caps: NetworkCapabilities) {
                val t = LiveRescue.TRANSPORTS.filter { caps.hasTransport(it) }.joinToString(",")
                if (t == transports) return
                val first = transports.isEmpty()
                transports = t
                if (!first && started) core.nudge("network")
            }
        }
        runCatching { cm.registerDefaultNetworkCallback(cb, h); net = cb }
    }
    private fun unlistenNet() {
        val c = appOrNull ?: return
        net?.let { cb -> runCatching { c.getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(cb) } }
        net = null
    }
}

/** When to try the service again from an alarm, and which transports count as a network change. Pure (LiveClockTest). */
object LiveRescue {
    const val SOON_MS = 6_000L
    /** Now: in a few seconds. Tried within the last 15 minutes already: 15 minutes after that try, so a phone that
     *  refuses even the alarm is asked four times an hour, not in a loop. */
    fun at(now: Long, last: Long): Long = if (last == 0L || now - last >= LiveClock.GUARD_MS) now + SOON_MS else last + LiveClock.GUARD_MS
    /** NetworkCapabilities.TRANSPORT_CELLULAR, WIFI, BLUETOOTH, ETHERNET, VPN. */
    val TRANSPORTS = listOf(0, 1, 2, 3, 4)
}

/** The live link's wake alarm (LiveLink.alarm): the heartbeat, the look and the way back while the phone sleeps. */
class LiveWake : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val app = c.applicationContext
        if (Nuke.done(app)) return
        val done = goAsync()
        LiveLink.wake(app) { done.finish() }
    }
}
