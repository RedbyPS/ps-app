package com.cincee.ps.gos

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.util.concurrent.TimeUnit

/**
 * Master 1.89 gospush, review fixes 2 (Astra High 7 and Medium 8), end to end: an inbox read that fails over HTTP, through the
 * phone's own wake selection.
 *
 * The page is the REAL one (web: vault, GOS bridge, supabase-js), run by Node with
 * `tests/pulse-inbox-http.test.ts --shell`, against a fictional project that process serves over HTTP on 127.0.0.1, where
 * an inbox read can answer 503. This test is the shell, with the phone's own code: its vault_probe call over HTTP to that
 * server (VaultProbe.read), pulse:done read as WebHost reads it (PulseDone.from), the sign in token kept as Session keeps
 * it, and Pulse's decisions (PulseCore.wake, PulseCore.done on a PulseState, as Background.kt runs them). The clock of the
 * checks is the test's: a periodic check every 15 minutes.
 *
 * Needs Node and the web tree beside this one (../web, or PS_WEB_TREE), with its packages installed (npm ci there:
 * the page is bundled with esbuild); without them it is skipped with a note.
 * FICTIONAL data only. Silent: no audio, no browser, no window; the Node process ends with the test.
 */
class PulseInboxHttpTest {
    private var node: Process? = null
    private lateinit var out: java.io.BufferedWriter
    private lateinit var input: BufferedReader
    private lateinit var base: String
    private lateinit var key: String

    // The shell's memory and clock.
    private var state = PulseState()
    private var token: String? = null
    private var now = 1_797_000_000_000L
    var wakes = 0

    private fun web(): File? = (System.getenv("PS_WEB_TREE")?.let { File(it) } ?: File(File("").absoluteFile, "../../web"))
        .canonicalFile.takeIf { File(it, "tests/pulse-inbox-http.test.ts").isFile }

    private fun nodeBin(): String? = listOfNotNull(System.getenv("PS_NODE"), "/opt/homebrew/bin/node", "/usr/local/bin/node", "node").firstOrNull { n ->
        runCatching { ProcessBuilder(n, "--version").redirectErrorStream(true).start().let { p -> p.inputStream.readBytes(); p.waitFor(20, TimeUnit.SECONDS) && p.exitValue() == 0 } }.getOrDefault(false)
    }

    @Before fun start() {
        val tree = web()
        val bin = nodeBin()
        if (tree == null || bin == null) println("PulseInboxHttpTest skipped: needs Node and the web tree beside ps-gos (or PS_WEB_TREE)")
        assumeTrue(tree != null && bin != null)
        val deps = File(tree, "node_modules/esbuild").isDirectory
        if (!deps) println("PulseInboxHttpTest skipped: the web tree has no packages installed (run npm ci in $tree)")
        assumeTrue(deps)
        val log = File(File("").absoluteFile, "build/pulse-inbox-http-node.log")
        log.parentFile.mkdirs()
        node = ProcessBuilder(bin, "--experimental-strip-types", "tests/pulse-inbox-http.test.ts", "--shell")
            .directory(tree).redirectError(log).start()
        out = node!!.outputStream.bufferedWriter()
        input = BufferedReader(InputStreamReader(node!!.inputStream))
        val ready = JSONObject(input.readLine() ?: error("the page did not start (see $log)"))
        base = ready.getString("base"); key = ready.getString("key")
    }

    @After fun stop() {
        node?.let { p -> runCatching { ask(JSONObject().put("cmd", "bye")) }; if (!p.waitFor(10, TimeUnit.SECONDS)) p.destroyForcibly(); p.waitFor(10, TimeUnit.SECONDS) }
    }

    private fun ask(cmd: JSONObject): JSONObject {
        out.write(cmd.toString()); out.newLine(); out.flush()
        val a = JSONObject(input.readLine() ?: error("the page ended"))
        if (a.has("error")) error("page: ${a.getString("error")}")
        return a
    }
    private fun fail(mode: String?) { ask(JSONObject().put("cmd", "fail").put("fail", mode ?: JSONObject.NULL)) }
    private fun mail(): String = ask(JSONObject().put("cmd", "mail")).getString("id")
    private fun delivered(id: String) = ask(JSONObject().put("cmd", "delivered").put("id", id)).getBoolean("delivered")

    /** One periodic check, as Pulse.runOnce: the probe over HTTP, the wake selection, the page, then what is kept. */
    private fun check(force: Boolean = false): Boolean {
        val before = token?.let { VaultProbe.read(base, key, it) }
        if (!PulseCore.wake(state, before, force, now)) return false
        wakes++
        val a = ask(JSONObject().put("cmd", "pulse"))
        val sessions = a.getJSONArray("sessions")
        for (i in 0 until sessions.length()) token = (sessions.opt(i) as? String)?.takeIf { it.isNotEmpty() && it != "null" }   // Session.save
        val done = PulseDone.from(a.getJSONObject("done"))
        val after = if (done.ok) token?.let { VaultProbe.read(base, key, it) } else null
        state = PulseCore.done(state, done, after, before, force, now)
        return true
    }
    private fun tick(min: Int = 15) { now += min * 60_000L }
    /** A first open saves the page's own records (its device record), so one more look follows (PulseCore.keep). */
    private fun settle() {
        for (i in 1..3) { tick(); if (!check()) break }
        tick(); assertFalse("nothing moved: quiet", check())
    }

    /** High 7 and Medium 8: new mail lands while the inbox read fails twice, then the inbox answers again with nothing else
     *  moving on the server. The phone must still read that mail at a following check, and then be quiet. */
    @Test fun mailThatLandsWhileTheInboxFailsIsReadOnceItAnswers() {
        val first = mail()
        assertTrue("the first check wakes the page", check())
        assertTrue(delivered(first))
        settle()

        fail("list")
        val second = mail()                                       // the inbox's hash moves: the next check wakes the page
        tick(); assertTrue(check())
        assertFalse("the inbox read failed over HTTP", delivered(second))
        tick(); check()                                           // still failing
        assertFalse(delivered(second))
        tick(); check()
        assertFalse(delivered(second))

        fail(null)                                                // the inbox answers again; nothing else moves
        var at = -1
        for (i in 1..6) { tick(); check(); if (delivered(second)) { at = i; break } }
        assertTrue("the mail is read within the retry's backoff (at most an hour), not at the 6 hour look", at in 1..4)
        assertEquals("nothing left to read again", 0, state.retryN)
        // The email the page read becomes a record it saves, which costs one more look (PulseCore.keep); then quiet.
        val readAt = wakes
        settle()
        assertTrue("at most one more look: ${wakes - readAt}", wakes - readAt <= 1)
        for (i in 1..3) { tick(); assertFalse(check()) }

        // And the inbox is watched again by its own hash.
        val third = mail()
        tick(); assertTrue(check()); assertTrue(delivered(third))
    }

    /** Medium 8: an inbox that keeps failing is read again with a bounded backoff, never at every check and never left
     *  for the 6 hour look. */
    @Test fun anInboxThatKeepsFailingIsTriedAgainWithABoundedBackoff() {
        assertTrue(check())
        settle()
        fail("payload")
        mail()
        val times = mutableListOf<Long>()
        val t0 = now
        for (i in 1..20) { tick(); if (check()) times.add(now) }  // five hours of periodic checks
        assertTrue("tried more than once: ${times.size}", times.size >= 4)
        assertTrue("not at every check: ${times.size}", times.size <= 12)
        val gaps = (listOf(t0) + times).zipWithNext { a, b -> (b - a) / 60_000 }
        assertTrue("never more than an hour between tries: $gaps", gaps.all { it <= 60 })
    }
}
