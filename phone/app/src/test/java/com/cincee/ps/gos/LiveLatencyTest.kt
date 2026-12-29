package com.cincee.ps.gos

import org.json.JSONObject
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Master 1.89 (gospush): how long a new client email takes from the server's signal to the notification, measured through
 * the link's real code (LiveCore, LiveSocket, VaultProbe, NoteLedger) against a fake Realtime server and a fake vault on
 * local sockets, on a model phone that sleeps, dozes, loses its network and loses its process (LiveSim.kt says what is
 * real and what is a model). The 1.88 link runs on the same model as the baseline (Live188.kt).
 *
 * Every case prints one row; the table, the counters behind the egress and battery figures and two logs in the phone's
 * own format are written to app/build/gospush/. The live cases must be within a few seconds.
 */
class LiveLatencyTest {
    private class World(code: String = "1.89", seed: Long = 7, quietMs: Long = 60_000L) : AutoCloseable {
        val sim = Sim(seed)
        val rt = FakeRealtime(sim, quietMs)
        val vault = FakeVault(sim)
        val phone = SimPhone(sim, rt, vault, code)
        val t0 = sim.now()
        init { phone.signIn() }
        fun at(ms: Long) = t0 + ms
        /** [n] new emails at random moments between [from] and [until] (ms from the start), at least [gap] apart. */
        fun mails(from: Long, until: Long, n: Int, gap: Long = 25_000L) {
            val slot = (until - from) / n
            require(slot >= gap) { "too many mails for the time" }
            for (i in 0 until n) { val t = from + i * slot + (sim.rnd.nextDouble() * (slot - gap)).toLong(); sim.at(at(t)) { phone.newMail() } }
        }
        fun run(untilMs: Long) = sim.run(at(untilMs))
        override fun close() { rt.close(); vault.close() }
    }

    companion object {
        private const val MIN = 60_000L
        private const val HOUR = 3_600_000L
        private val rows = ArrayList<String>()
        private val notes = ArrayList<String>()
        private val logs = LinkedHashMap<String, List<String>>()

        private fun pct(sorted: List<Long>, p: Double): Long = if (sorted.isEmpty()) -1 else sorted[(Math.ceil(p * sorted.size).toInt() - 1).coerceIn(0, sorted.size - 1)]
        private fun dur(ms: Long): String = when {
            ms < 0 -> "none"
            ms < 10_000 -> "%.1f s".format(ms / 1000.0)
            ms < 2 * MIN -> "${ms / 1000} s"
            ms < 2 * HOUR -> "%.1f min".format(ms / 60_000.0)
            else -> "%.1f h".format(ms / 3_600_000.0)
        }
        private val real = ArrayList<Double>()
        private fun row(name: String, code: String, p: SimPhone): Triple<Long, Long, Long> {
            val d = p.delays().sorted()
            val t = Triple(pct(d, 0.5), pct(d, 0.95), d.lastOrNull() ?: -1)
            val line = "| $name | $code | ${p.sent.size} | ${p.lost()} | ${dur(t.first)} | ${dur(t.second)} | ${dur(t.third)} |"
            synchronized(rows) { rows.add(line) }
            if (code == "1.89") synchronized(real) { real.addAll(p.realMs) }
            println("latency $line")
            return t
        }

        @AfterClass @JvmStatic fun report() {
            val dir = File("build/gospush").apply { mkdirs() }
            File(dir, "latency.md").writeText(buildString {
                append("# Signal to notification, measured in LiveLatencyTest\n\n")
                append("Model phone and fake servers on local sockets (LiveSim.kt). Page model: cold start ${SimPhone.PAGE_COLD_MS} ms, ${SimPhone.NET_MS} ms a request, ${SimPhone.CARD_MS} ms before a mail card.\n")
                append("The times are on the model's clock: the waits the code and the phone impose, the same on every run. ")
                val r = real.sorted()
                if (r.isNotEmpty()) append("The real work on top (socket, frames, link logic, two probes, the fetch, the decrypt, the ledger), measured with the real clock over ${r.size} emails shown from their own signal: " +
                    "p50 ${"%.1f".format(r[r.size / 2])} ms, p95 ${"%.1f".format(r[(Math.ceil(0.95 * r.size).toInt() - 1).coerceAtLeast(0)])} ms, longest ${"%.1f".format(r.last())} ms on the Mac that ran the test.")
                append("\n\n")
                append("| Case | Link | Emails | Never shown | p50 | p95 | Longest |\n|---|---|---|---|---|---|---|\n")
                rows.sorted().forEach { append(it).append('\n') }
                append('\n')
                notes.sorted().forEach { append("- ").append(it).append('\n') }
            })
            logs.forEach { (name, lines) -> File(dir, name).writeText(lines.joinToString("\n") + "\n") }
        }
        private fun note(s: String) { synchronized(notes) { notes.add(s) }; println("note $s") }
    }

    // ---------- the live cases: within a few seconds ----------

    @Test fun screenOn() = World().use { w ->
        w.phone.open()
        w.mails(20_000, 40 * MIN, 40)
        w.run(41 * MIN)
        val (p50, p95, _) = row("01 Screen on", "1.89", w.phone)
        assertEquals(0, w.phone.lost())
        assertTrue("p50 $p50", p50 < 4_000); assertTrue("p95 $p95", p95 < 5_000)
        assertEquals("one socket for the whole time", 1, w.rt.accepted.get())
    }

    @Test fun pocketWithTheBatteryException() = World().use { w ->
        w.phone.exempt = true
        w.phone.open(); w.phone.startJobs()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        DozePlan.light(w.sim, w.phone, w.at(10_000), w.at(2 * HOUR))
        DozePlan.ambient(w.sim, w.at(10_000), w.at(2 * HOUR))
        w.mails(MIN, 2 * HOUR - MIN, 40)
        w.run(2 * HOUR)
        val (_, p95, _) = row("02 Screen off in a pocket (light Doze), battery exception", "1.89", w.phone)
        assertEquals(0, w.phone.lost())
        assertTrue("p95 $p95", p95 < 5_000)
    }

    @Test fun deskWithTheBatteryException() = World().use { w ->
        w.phone.exempt = true
        w.phone.open(); w.phone.startJobs()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        val windows = DozePlan.deep(w.sim, w.phone, w.at(10_000), w.at(9 * HOUR))
        DozePlan.ambient(w.sim, w.at(10_000), w.at(9 * HOUR))
        w.mails(MIN, 9 * HOUR - MIN, 54)
        // Master's own timed alarms (a meeting reminder, the gym) in the middle of deep Doze: on time.
        val late = ArrayList<Long>()
        for (h in listOf(2.2, 3.4, 5.1, 6.6)) w.phone.timedAlarm(w.at((h * HOUR).toLong())) { late.add(it) }
        w.run(9 * HOUR)
        val (_, p95, _) = row("03 Screen off on a desk (deep Doze, 9 h), battery exception", "1.89", w.phone)
        synchronized(logs) { logs["sim-1.89-log.txt"] = w.sim.log.toList() }
        assertEquals(0, w.phone.lost())
        assertTrue("p95 $p95", p95 < 5_000)
        assertTrue("deep Doze windows at about 1 h, 3 h and 7 h", windows.count { it > w.at(60 * MIN) } >= 3)
        assertEquals("timed alarms on time", listOf(0L, 0L, 0L, 0L), late)
        // The link never went down: the heartbeat came from the alarm and the token was renewed each hour.
        assertEquals("sockets opened", 1, w.rt.accepted.get())
        assertTrue("token renewals ${w.phone.renewals}", w.phone.renewals >= 8)
        assertTrue("no down line", w.sim.log.none { it.contains("live: down") })
        // Cost, counted over the 9 hours and given for a day.
        val day = 24.0 / 9
        val rtKb = w.rt.bytesOut.get() * day / 1024; val vaultKb = w.vault.bytesOut.get() * day / 1024
        note("03 cost for a day asleep with the exception (9 h counted, scaled to 24): ${(w.rt.heartbeats.get() * day).toInt()} heartbeats, ${(w.phone.alarmsFired * day).toInt()} wake alarms, " +
            "${(w.phone.pageWakes * day).toInt()} page wakes of which ${(w.phone.renewals * day).toInt()} for the token, wake lock held ${"%.1f".format(w.sim.wakeLockMs * day / 60_000.0)} min, " +
            "Realtime sent ${"%.0f".format(rtKb)} KB and the vault ${"%.0f".format(vaultKb)} KB (54 emails in the 9 h; payload bytes, before TLS)")
    }

    @Test fun socketDropAndReconnect() = World().use { w ->
        w.phone.exempt = true
        w.phone.open()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        // Every three minutes the server cuts the socket, and a new email lands within two seconds of the cut.
        for (i in 1..30) { val t = i * 3 * MIN; w.sim.at(w.at(t)) { w.rt.killAll() }; w.sim.at(w.at(t + (w.sim.rnd.nextDouble() * 2_000).toLong())) { w.phone.newMail() } }
        w.run(92 * MIN)
        val (_, p95, max) = row("04 The server cuts the socket, an email lands within 2 s of the cut", "1.89", w.phone)
        synchronized(logs) { logs["sim-1.89-socket-cut-log.txt"] = w.sim.log.toList() }
        assertEquals(0, w.phone.lost())
        assertTrue("p95 $p95", p95 < 6_000); assertTrue("max $max", max < 8_000)
        assertEquals("one new socket per cut", 31, w.rt.accepted.get())
    }

    @Test fun networkChange() {
        for (other in listOf(true, false)) World().use { w ->
            w.phone.exempt = true
            w.phone.open()
            w.sim.at(w.at(10_000)) { w.phone.screen(false) }
            for (i in 1..24) { val t = i * 3 * MIN; w.sim.at(w.at(t)) { w.phone.network(other) }; w.sim.at(w.at(t + (w.sim.rnd.nextDouble() * 2_000).toLong())) { w.phone.newMail() } }
            w.run(75 * MIN)
            val (_, p95, _) = row(if (other) "05 Network change to another network, an email within 2 s" else "06 Network change under a VPN (same network, dead path), an email within 2 s", "1.89", w.phone)
            synchronized(logs) { logs[if (other) "sim-1.89-other-network-log.txt" else "sim-1.89-vpn-network-log.txt"] = w.sim.log.toList() }
            w.phone.sent.forEach { (id, at) -> val d = (w.phone.shown[id] ?: 0) - at; if (d > 20_000) println("slow $id sent ${w.sim.stamp(at)} took $d ms") }
            assertEquals(0, w.phone.lost())
            assertTrue("p95 $p95", p95 < (if (other) 5_000 else 8_000))
        }
    }

    @Test fun processDeathAndServiceRestart() {
        // With the exception the system's own restart of the service is allowed (a second later).
        World().use { w ->
            w.phone.exempt = true
            w.phone.open()
            w.sim.at(w.at(10_000)) { w.phone.screen(false) }
            for (i in 1..20) { val t = i * 4 * MIN; w.sim.at(w.at(t)) { w.phone.kill() }; w.sim.at(w.at(t + (w.sim.rnd.nextDouble() * 2_000).toLong())) { w.phone.newMail() } }
            w.run(82 * MIN)
            val (_, p95, _) = row("07 The Master process is ended, an email within 2 s; battery exception", "1.89", w.phone)
            assertEquals(0, w.phone.lost()); assertTrue("p95 $p95", p95 < 6_000)
        }
        // Without it GrapheneOS refuses that restart; the exact alarm brings the service back six seconds later.
        World().use { w ->
            w.phone.open()
            for (i in 1..20) { val t = i * 4 * MIN; w.sim.at(w.at(t)) { w.phone.kill() }; w.sim.at(w.at(t + (w.sim.rnd.nextDouble() * 2_000).toLong())) { w.phone.newMail() } }
            w.run(82 * MIN)
            val (_, p95, _) = row("08 The Master process is ended, an email within 2 s; no exception (screen on)", "1.89", w.phone)
            assertEquals(0, w.phone.lost()); assertTrue("p95 $p95", p95 < 12_000)
            assertTrue(w.sim.log.any { it.contains("live service: trying again from an alarm in 6 s") })
        }
        // Even if the system never restarts the service, the next heartbeat alarm does.
        World().use { w ->
            w.phone.exempt = true; w.phone.stickyRestart = false
            w.phone.open()
            w.sim.at(w.at(10_000)) { w.phone.screen(false) }
            for (i in 1..20) { val t = i * 4 * MIN; w.sim.at(w.at(t)) { w.phone.kill() }; w.sim.at(w.at(t + (w.sim.rnd.nextDouble() * 2_000).toLong())) { w.phone.newMail() } }
            w.run(82 * MIN)
            val (_, p95, _) = row("09 The same, and the system never restarts the service (the wake alarm does)", "1.89", w.phone)
            assertEquals(0, w.phone.lost()); assertTrue("p95 $p95", p95 < 50_000)
        }
    }

    // ---------- without the battery exception: bounded, not live ----------

    @Test fun deskWithoutTheBatteryException() = World().use { w ->
        w.phone.open(); w.phone.startJobs()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        DozePlan.deep(w.sim, w.phone, w.at(10_000), w.at(9 * HOUR))
        DozePlan.ambient(w.sim, w.at(10_000), w.at(9 * HOUR))
        w.mails(MIN, 9 * HOUR - 12 * MIN, 54)
        val late = ArrayList<Long>()
        for (h in listOf(2.2, 3.4, 5.1, 6.6)) w.phone.timedAlarm(w.at((h * HOUR).toLong())) { late.add(it) }
        w.run(9 * HOUR)
        val (_, p95, max) = row("10 Screen off on a desk (deep Doze, 9 h), no exception", "1.89", w.phone)
        synchronized(logs) { logs["sim-1.89-no-exception-log.txt"] = w.sim.log.toList() }
        assertEquals(0, w.phone.lost())
        assertTrue("p95 $p95", p95 <= LiveClock.LOOK_MS + 10_000); assertTrue("max $max", max <= LiveClock.LOOK_MS + 15_000)
        // The look every 10 minutes leaves the 72 an hour to the timed items: none of them is late, none of the link's is.
        assertEquals("timed alarms on time", listOf(0L, 0L, 0L, 0L), late)
        assertEquals("the link's own alarms on time", 0, w.phone.alarmsLate)
        val day = 24.0 / 9
        note("10 cost for a day asleep without the exception (9 h counted, scaled to 24): ${(w.phone.alarmsFired * day).toInt()} wake alarms, ${(w.phone.opens * day).toInt()} sockets opened, " +
            "${(w.phone.pageWakes * day).toInt()} page wakes, wake lock held ${"%.1f".format(w.sim.wakeLockMs * day / 60_000.0)} min, " +
            "Realtime sent ${"%.0f".format(w.rt.bytesOut.get() * day / 1024)} KB and the vault ${"%.0f".format(w.vault.bytesOut.get() * day / 1024)} KB (54 emails in the 9 h; payload bytes, before TLS)")
    }

    @Test fun pocketWithoutTheBatteryException() = World().use { w ->
        w.phone.open(); w.phone.startJobs()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        DozePlan.light(w.sim, w.phone, w.at(10_000), w.at(2 * HOUR))
        DozePlan.ambient(w.sim, w.at(10_000), w.at(2 * HOUR))
        w.mails(MIN, 2 * HOUR - 12 * MIN, 40)
        w.run(2 * HOUR)
        val (_, p95, _) = row("11 Screen off in a pocket (light Doze), no exception", "1.89", w.phone)
        assertEquals(0, w.phone.lost())
        assertTrue("p95 $p95", p95 <= LiveClock.LOOK_MS + 10_000)
    }

    // ---------- the baseline: the 1.88 link on the same phone ----------

    @Test fun baseline188OnADesk() = World("1.88").use { w ->
        w.phone.open(); w.phone.startJobs()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        DozePlan.deep(w.sim, w.phone, w.at(10_000), w.at(9 * HOUR))
        DozePlan.ambient(w.sim, w.at(10_000), w.at(9 * HOUR))
        w.mails(MIN, 8 * HOUR + 15 * MIN, 54)
        w.run(9 * HOUR)
        val (p50, p95, max) = row("20 Screen off on a desk (deep Doze, 9 h), no exception", "1.88", w.phone)
        synchronized(logs) { logs["sim-1.88-log.txt"] = w.sim.log.toList() }
        // What the developer saw: late, in batches, and hours without anything.
        assertTrue("p50 $p50", p50 > 10 * MIN); assertTrue("p95 $p95", p95 > 2 * HOUR); assertTrue("max $max", max > 3 * HOUR)
        val shown = w.phone.shown.values.sorted()
        val longestSilence = shown.zipWithNext { a, b -> b - a }.maxOrNull() ?: 0
        note("20 the 1.88 link on a desk without the exception: the longest time with no notification at all was ${dur(longestSilence)}, while 54 emails came in evenly")
        assertTrue("a silence of about four hours: $longestSilence", longestSilence > 3 * HOUR + 30 * MIN)
    }

    /** With the exception GrapheneOS lets the 15 minute check run in Doze, so 1.88 was "only" a quarter of an hour late. */
    @Test fun baseline188OnADeskWithTheException() = World("1.88").use { w ->
        w.phone.exempt = true
        w.phone.open(); w.phone.startJobs()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        DozePlan.deep(w.sim, w.phone, w.at(10_000), w.at(9 * HOUR))
        DozePlan.ambient(w.sim, w.at(10_000), w.at(9 * HOUR))
        w.mails(MIN, 8 * HOUR + 15 * MIN, 54)
        w.run(9 * HOUR)
        val (p50, p95, _) = row("24 Screen off on a desk (deep Doze, 9 h), battery exception", "1.88", w.phone)
        assertTrue("minutes, not seconds: p50 $p50", p50 > MIN); assertTrue("p95 $p95", p95 in (5 * MIN)..(20 * MIN))
    }

    @Test fun baseline188InAPocket() = World("1.88").use { w ->
        w.phone.open(); w.phone.startJobs()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        DozePlan.light(w.sim, w.phone, w.at(10_000), w.at(3 * HOUR))
        DozePlan.ambient(w.sim, w.at(10_000), w.at(3 * HOUR))
        w.mails(MIN, 3 * HOUR - 20 * MIN, 40)
        w.run(3 * HOUR)
        val (_, p95, _) = row("21 Screen off in a pocket (light Doze, 3 h)", "1.88", w.phone)
        assertTrue("late and in batches: p95 $p95", p95 > MIN)
    }

    @Test fun baseline188ScreenOn() = World("1.88").use { w ->
        w.phone.open(); w.phone.startJobs()
        w.mails(20_000, 4 * HOUR - 20 * MIN, 24)
        w.run(4 * HOUR)
        val (p50, _, max) = row("22 Screen on for 4 h, Master closed", "1.88", w.phone)
        synchronized(logs) { logs["sim-1.88-screen-on-log.txt"] = w.sim.log.toList() }
        assertTrue("live while the token lasts: p50 $p50", p50 < 5_000)
        // After an hour the token is out, and the link is down until the next 15 minute check renews it.
        val downFor = w.sim.log.filter { it.contains("live: up after") }.map { it.substringAfter("after ").substringBefore(" s").toLong() }
        note("22 the 1.88 link with the screen on: down ${downFor.size} times for ${downFor.joinToString(", ")} s (the token ran out, the next background check renewed it); longest delay ${dur(max)}")
        assertTrue("the token ran out at least once", downFor.isNotEmpty())
    }

    @Test fun baseline188ProcessDeath() = World("1.88").use { w ->
        w.phone.open(); w.phone.startJobs()
        w.sim.at(w.at(2 * MIN)) { w.phone.kill() }
        w.mails(3 * MIN, 60 * MIN, 12, 60_000)
        w.run(80 * MIN)
        val (_, p95, _) = row("23 The Master process is ended once, no exception (screen on)", "1.88", w.phone)
        assertTrue(w.sim.log.any { it.contains("live service: foreground start denied") })
        assertTrue("only the 15 minute check is left: p95 $p95", p95 > 5 * MIN)
        assertEquals("the link never came back", 1, w.rt.accepted.get())
    }

    // ---------- the rest of the behaviour ----------

    /** Contract C4: with Background checks off nothing new runs. No socket, no alarm, no wake lock, no page wake. */
    @Test fun backgroundChecksOffChangesNothing() = World().use { w ->
        w.phone.backgroundOn = false
        w.phone.open(); w.phone.startJobs()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        w.mails(MIN, 50 * MIN, 10)
        w.run(HOUR)
        assertEquals(0, w.rt.accepted.get()); assertEquals(0, w.phone.alarmsFired); assertEquals(0, w.phone.pageWakes)
        assertEquals(0L, w.sim.wakeLockMs); assertEquals(0, w.phone.shown.size)
        assertEquals("off", LiveState.mode(background = false, service = false, holding = false))
    }

    /** Instant notifications off, Background checks on: as 1.88, only the 15 minute check. No socket, no alarm. */
    @Test fun instantNotificationsOffIsThePlainCheck() = World().use { w ->
        w.phone.liveOn = false
        w.phone.open(); w.phone.startJobs()
        w.mails(MIN, 50 * MIN, 10)
        w.run(70 * MIN)
        val (_, _, max) = row("30 Instant notifications off (the 15 minute check only), screen on", "1.89", w.phone)
        assertEquals(0, w.rt.accepted.get()); assertEquals(0, w.phone.alarmsFired)
        assertEquals(0, w.phone.lost()); assertTrue("max $max", max <= 15 * MIN + 10_000)
    }

    /** The token is renewed inside the page's own 90 second window, on the open socket, every hour. */
    @Test fun tokenIsRenewedInTime() = World().use { w ->
        w.phone.open()
        w.run(5 * HOUR + 10 * MIN)
        assertEquals(5, w.phone.renewals)
        assertEquals(5, w.sim.log.count { it.contains("live: token renewed") })
        assertEquals(1, w.rt.accepted.get())
        assertTrue(w.phone.link!!.up)
        assertTrue(w.sim.log.none { it.contains("live: down") })
    }

    /** No token at all (the page could not renew it): the link keeps a timer, asks again, and joins the moment one comes. */
    @Test fun aLinkWithoutATokenKeepsTrying() = World().use { w ->
        w.phone.online = true
        w.phone.tokenExp = w.sim.wall() - 1_000; w.phone.token = SimPhone.jwt(w.phone.tokenExp)
        w.phone.backgroundOn = true
        w.phone.open()
        w.run(30_000)
        // The first ask woke the page, the page renewed the token, the link joined: no hour of silence.
        assertTrue(w.sim.log.any { it.contains("live: asking the page for a new token") })
        assertTrue("up", w.phone.link!!.up)
        assertEquals(1, w.phone.renewals)
    }

    /**
     * The fault found while testing the link: a second email lands in the 3.5 seconds between the page's sync and its
     * "done", with nothing to signal it (Instant notifications off here, only the 15 minute check). 1.88 kept a probe it
     * took after "done", which already held that email, so the next checks saw nothing to do. 1.89 keeps the probe the
     * page synced against, so the very next check fetches it.
     */
    @Test fun aChangeInThePagesWaitIsNotLost() {
        for (code in listOf("1.89", "1.88")) World(code).use { w ->
            w.phone.liveOn = false
            w.phone.open(); w.phone.startJobs()
            var landed = 0L
            w.phone.onSynced = { if (landed == 0L && w.phone.sent.size == 1) { landed = w.sim.now() + 1_500; w.sim.at(landed) { w.phone.newMail() } } }
            w.sim.at(w.at(5 * MIN)) { w.phone.newMail() }
            w.run(60 * MIN)
            row(if (code == "1.89") "33 A second email lands in the page's 3.5 s wait, no signal (the 15 minute check only)" else "25 A second email lands in the page's 3.5 s wait, no signal (the 15 minute check only)", code, w.phone)
            synchronized(logs) { logs["sim-$code-wait-log.txt"] = w.sim.log.toList() }
            assertTrue("it landed in the wait", landed > 0 && w.sim.log.any { it.contains("server: new mail m:2") })
            assertTrue("the first email is shown by its check", "m:1" in w.phone.shown)
            if (code == "1.89") {
                val took = w.phone.shown["m:2"]!! - landed
                assertTrue("shown by the next check: $took", took <= 17 * MIN)
                assertEquals("one more look, then level", 2, w.phone.pageWakes)
            } else {
                assertTrue("1.88: three more checks went by and it is still not shown", "m:2" !in w.phone.shown && w.phone.pageWakes == 1)
            }
        }
    }

    /** A page from before 1.89 on a 1.89 phone names no probe: the shell keeps its old behaviour (and the old fault). */
    @Test fun anOlderPageOnTheNewPhone() = World().use { w ->
        w.phone.liveOn = false; w.phone.pageNamesProbe = false
        w.phone.open(); w.phone.startJobs()
        var landed = 0L
        w.phone.onSynced = { if (landed == 0L && w.phone.sent.size == 1) { landed = w.sim.now() + 1_500; w.sim.at(landed) { w.phone.newMail() } } }
        w.sim.at(w.at(5 * MIN)) { w.phone.newMail() }
        w.run(60 * MIN)
        assertTrue("m:1" in w.phone.shown && "m:2" !in w.phone.shown)
        assertEquals(1, w.phone.pageWakes)
    }

    /** A burst: five emails inside one second are all shown, by at most two page wakes. */
    @Test fun burstOfSignals() = World().use { w ->
        w.phone.open()
        w.run(20_000)
        val wakesBefore = w.phone.pageWakes
        for (i in 0 until 5) w.sim.at(w.at(30_000 + i * 200L)) { w.phone.newMail() }
        w.run(60_000)
        val (_, _, max) = row("31 Five emails inside one second, screen on", "1.89", w.phone)
        assertEquals(0, w.phone.lost()); assertTrue("max $max", max < 12_000)
        assertTrue("page wakes ${w.phone.pageWakes - wakesBefore}", w.phone.pageWakes - wakesBefore <= 2)
    }

    /** A Lullaby sleep is open: Master shows no card, so the link only looks every 30 minutes, and holds again after. */
    @Test fun lullabySleepOnlyLooks() = World().use { w ->
        w.phone.exempt = true
        w.phone.open()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        w.sim.at(w.at(MIN)) { w.phone.quiet = true; w.phone.power("lull start") }
        w.sim.at(w.at(3 * HOUR)) { w.phone.quiet = false; w.phone.power("lull end") }
        w.run(3 * HOUR - 1000)
        val beatsAsleep = w.rt.heartbeats.get()
        assertTrue("alarms in the sleep ${w.phone.alarmsFired}", w.phone.alarmsFired in 5..14)
        assertTrue(w.sim.log.any { it.contains("live: one look every 30 min while the phone sleeps") })
        w.run(3 * HOUR + 10 * MIN)
        assertTrue("holding again", w.phone.link!!.up)
        assertTrue("heartbeats again", w.rt.heartbeats.get() - beatsAsleep >= 10)
    }

    /** If the server closes a 45 s heartbeat after all, the link goes back to 25 s by itself after the second time. */
    @Test fun serverThatWantsFasterHeartbeats() = World(quietMs = 40_000L).use { w ->
        w.phone.exempt = true
        w.phone.open()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        w.run(20 * MIN)
        assertTrue(w.sim.log.any { it.contains("live: the server wants faster heartbeats, now every 25 s while the phone sleeps") })
        val downs = w.sim.log.count { it.contains("live: down") }
        assertEquals("two closes, then it holds", 2, downs)
        assertTrue(w.phone.link!!.up)
    }

    /** If incoming data did not wake the phone at all, a signal would still be read at the next heartbeat. */
    @Test fun ifPacketsDidNotWakeThePhone() = World().use { w ->
        w.phone.exempt = true
        w.sim.packetsWake = false
        w.phone.open()
        w.sim.at(w.at(10_000)) { w.phone.screen(false) }
        w.mails(MIN, 59 * MIN, 30)
        w.run(HOUR)
        val (_, p95, _) = row("32 If incoming data did not wake the phone: read at the next heartbeat", "1.89", w.phone)
        assertEquals(0, w.phone.lost()); assertTrue("p95 $p95", p95 < LiveClock.HEARTBEAT_ASLEEP_MS + 6_000)
    }

    /** The page's live:state, exactly as the 1.89 contract says. */
    @Test fun liveStateForThePage() = World().use { w ->
        w.phone.open()
        w.run(10_000)
        val up = JSONObject(w.phone.states.last())
        assertEquals(setOf("type", "up", "since", "lastEventAt", "mode"), up.keys().asSequence().toSet())
        assertEquals("live:state", up.getString("type")); assertTrue(up.getBoolean("up")); assertEquals("service", up.getString("mode"))
        assertEquals(0L, up.getLong("lastEventAt")); assertTrue(up.getLong("since") >= Sim.WALL0)
        w.sim.at(w.at(20_000)) { w.phone.newMail() }
        w.run(30_000)
        val heard = JSONObject(w.phone.states.last())
        assertTrue("lastEventAt is the signal's time of day", heard.getLong("lastEventAt") in (Sim.WALL0 + 20_000)..(Sim.WALL0 + 21_000))
        // Screen off without the exception: the link only looks, so the mode is "pulse".
        w.sim.at(w.at(40_000)) { w.phone.screen(false) }
        w.run(45_000)
        assertEquals("pulse", JSONObject(w.phone.states.last()).getString("mode"))
        w.sim.at(w.at(50_000)) { w.phone.screen(true) }
        w.run(60_000)
        val back = JSONObject(w.phone.states.last())
        assertEquals("service", back.getString("mode")); assertTrue(back.getBoolean("up"))
        // The server cuts the socket: down at once, up again within seconds, each with its own "since".
        val n = w.phone.states.size
        w.sim.at(w.at(70_000)) { w.rt.killAll() }
        w.run(80_000)
        val after = w.phone.states.drop(n).map { JSONObject(it) }
        assertEquals(listOf(false, true), after.map { it.getBoolean("up") })
        val gap = after[1].getLong("since") - after[0].getLong("since")
        assertTrue("down for $gap ms", gap in 900..3_000)
    }
}
