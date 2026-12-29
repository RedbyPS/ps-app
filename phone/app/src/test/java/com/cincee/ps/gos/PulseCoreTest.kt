package com.cincee.ps.gos

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Master 1.89 (gospush): the background check keeps the vault probe the page synced against, not one taken after the page was
 * done (ProbeMark.kt has the fault). The cases here run Pulse.runOnce's own three decisions (PulseCore.wake, the page,
 * PulseCore.keep) against a small vault, with a page that names its probe (1.89) and one that does not (1.88).
 * LiveLatencyTest.aChangeInThePagesWaitIsNotLost runs the same through the model phone and the fake servers.
 */
class PulseCoreTest {
    /** A vault as vault_probe sees it. records: what others saved; own: what this phone saved itself. */
    private class Vault {
        var records = 0; var own = 0; var inbox = 0
        fun body(): ByteArray = JSONObject().put("r", "2026-12-11T21:00:%02d+00:00".format(records + own)).put("rfp", "fp-${records}-$own")
            .put("i", "in-$inbox").put("k", "keys-1").toString().toByteArray()
    }

    /** The phone's shell and its page. [namesProbe]: a 1.89 page. [reads]: which probe parts this account's page syncs. */
    private class Phone(val vault: Vault, val namesProbe: Boolean, val reads: List<String> = listOf("r", "rfp", "i", "k")) {
        var kept: String? = null; var looks = 0
        var has = 0            // how many of the vault's records the phone's copy holds (what it can show)
        var pageWakes = 0
        /** One check, as Pulse.runOnce does it. [inTheWait] happens on the server during the page's 3.5 seconds. */
        fun check(force: Boolean = false, inTheWait: () -> Unit = {}): Boolean {
            val before = vault.body()
            if (!PulseCore.wake(before, kept, stale = false, force = force)) return false
            pageWakes++
            // The page: its own vault_probe, then the changed records. That is what it is up to date with.
            val seen = JSONObject(String(vault.body()))
            has = vault.records
            inTheWait()
            val probe = JSONObject().also { o -> reads.forEach { o.put(it, seen.getString(it)) } }
            val done = PulseDone(true, if (namesProbe) ProbeMark.fromPage(probe) else null)
            val k = PulseCore.keep(done.mark, vault.body(), before, force, looks)
            kept = k.mark; looks = k.looks
            return true
        }
    }

    // ---------- the fault, and its fix ----------

    @Test fun aChangeThatLandsInThePagesWaitIsSeenByTheNextCheck() {
        val vault = Vault().apply { records = 1 }
        val phone = Phone(vault, namesProbe = true)
        assertTrue(phone.check(inTheWait = { vault.records = 2 }))   // a second record lands after the page's sync
        assertEquals("the page synced the first only", 1, phone.has)
        assertTrue("the next check sees that the vault moved", phone.check())
        assertEquals("and the page fetches the second", 2, phone.has)
        assertFalse("then the vault and the copy are level: no more wakes", phone.check())
        assertFalse(phone.check())
        assertEquals(2, phone.pageWakes)
    }

    /** The same with a page from before 1.89 (no probe in pulse:done): the shell keeps what it always kept, and the
     *  change in the wait is taken for known. This is the 1.88 fault, kept only for such a page. */
    @Test fun anOlderPageKeepsTheOldBehaviour() {
        val vault = Vault().apply { records = 1 }
        val phone = Phone(vault, namesProbe = false)
        assertTrue(phone.check(inTheWait = { vault.records = 2 }))
        assertFalse("the kept hash already holds the second record", phone.check())
        assertEquals(1, phone.has)
        assertEquals("the hash of the whole answer, as before", ProbeMark.whole(vault.body()), phone.kept)
        // The next real change brings both.
        vault.records = 3
        assertTrue(phone.check()); assertEquals(3, phone.has)
    }

    /** A new inbox package in the wait (the inbox's own hash moves) is caught the same way on an account that reads it. */
    @Test fun aNewInboxPackageInTheWait() {
        val vault = Vault()
        val phone = Phone(vault, namesProbe = true)
        assertTrue(phone.check(inTheWait = { vault.inbox = 1 }))
        assertTrue(phone.check())
        assertFalse(phone.check())
    }

    /** Most accounts never read the sealed inbox, so their page names no inbox part and its hash does not wake them. */
    @Test fun aPartThePageDoesNotReadDoesNotWakeIt() {
        val vault = Vault()
        val phone = Phone(vault, namesProbe = true, reads = listOf("r", "rfp", "k"))
        assertTrue(phone.check())
        vault.inbox = 5
        assertFalse(phone.check())
        vault.records = 1
        assertTrue(phone.check())
    }

    // ---------- the page's mark never costs a wake at every check ----------

    /** The phone saved something itself during the wait (a dismiss, the record a new email becomes). Its copy is level
     *  with that only after its next sync, so there is one more look, and then quiet. */
    @Test fun thePhonesOwnSaveCostsOneMoreLookThenQuiet() {
        val vault = Vault().apply { records = 1 }
        val phone = Phone(vault, namesProbe = true)
        assertTrue(phone.check(force = true, inTheWait = { vault.own = 1 }))   // a live signal's check
        assertTrue("one look", phone.check())
        assertFalse(phone.check()); assertFalse(phone.check())
        assertEquals(2, phone.pageWakes)
    }

    /** A page that saves something on every wake: two looks in a row do not end level, then the shell keeps the whole
     *  answer once (as before 1.89) and the phone is quiet. Never a wake at every check. */
    @Test fun aPageThatSavesOnEveryWakeIsNotWokenForEver() {
        val vault = Vault().apply { records = 1 }
        val phone = Phone(vault, namesProbe = true)
        var n = 0
        val saves = { vault.own = ++n }
        assertTrue(phone.check(inTheWait = saves))    // look 1 does not end level
        assertTrue(phone.check(inTheWait = saves))    // look 2 does not either: the whole answer is kept
        assertFalse(phone.check(inTheWait = saves))
        assertFalse(phone.check(inTheWait = saves))
        assertEquals(PulseCore.MAX_LOOKS, phone.pageWakes)
        // A real change still wakes it.
        vault.records = 2
        assertTrue(phone.check()); assertEquals(2, phone.has)
    }

    // ---------- review L5 and review fixes 2 (Medium 8): a part that failed is read again ----------

    /** An account whose page reads the sealed inbox, and whose inbox read can fail. A headless check unlocks fresh, so a
     *  failed read leaves no inbox value: the page names only the other parts. [saysRetry]: the page says so in
     *  pulse:done (retry: true, web src/gos/pulsedone.ts); a page from before the fix does not. The shell runs
     *  Pulse's own decisions (PulseCore.wake, PulseCore.done on a PulseState) on the test's clock, a check every 15 min. */
    private class InboxPhone(val vault: Vault, val saysRetry: Boolean) {
        var state = PulseState()
        var now = 1_797_000_000_000L
        var hasInbox = 0       // the newest inbox package the phone's copy has read
        var pageWakes = 0
        var fails = 0          // how many of the next inbox reads fail
        fun check(force: Boolean = false, minutes: Int = 15): Boolean {
            now += minutes * 60_000L
            val before = vault.body()
            if (!PulseCore.wake(state, before, force, now)) return false
            pageWakes++
            val seen = JSONObject(String(vault.body()))
            val failed = fails > 0
            if (failed) fails-- else hasInbox = vault.inbox
            val probe = JSONObject().put("r", seen.getString("r")).put("rfp", seen.getString("rfp")).put("k", seen.getString("k"))
            if (!failed) probe.put("i", seen.getString("i"))
            val done = PulseDone(true, ProbeMark.fromPage(probe), retry = saysRetry && failed)
            state = PulseCore.done(state, done, vault.body(), before, force, now)
            return true
        }
    }

    /** L5: one failed inbox read, and the inbox was no longer watched until something else moved. */
    @Test fun aFailedInboxReadIsReadAgainAtTheNextCheck() {
        val vault = Vault().apply { inbox = 1 }
        val phone = InboxPhone(vault, saysRetry = true).apply { fails = 1 }
        assertTrue(phone.check(force = true))                       // a live signal for the package; the read fails
        assertEquals(0, phone.hasInbox)
        assertTrue("the next check wakes the page to read it again", phone.check())
        assertEquals(1, phone.hasInbox)
        assertFalse("then level: quiet", phone.check())
        // And the inbox is watched again: a new package wakes the page by its own hash.
        vault.inbox = 2
        assertTrue(phone.check()); assertEquals(2, phone.hasInbox)
        assertFalse(phone.check())
        assertEquals(3, phone.pageWakes)
    }

    /** Medium 8, the reviewer's case: two failed reads, then the inbox answers again and nothing else moves. Until this fix
     *  the second retry kept the whole answer (and moved the last full look), so nothing woke the page for 6 hours. */
    @Test fun twoFailedReadsThenTheInboxAnswersAndNothingElseMoves() {
        val vault = Vault().apply { inbox = 1 }
        val phone = InboxPhone(vault, saysRetry = true).apply { fails = 2 }
        assertTrue(phone.check(force = true))
        assertTrue(phone.check())                                   // the retry, still failing
        assertEquals(0, phone.hasInbox)
        var checks = 0
        while (phone.hasInbox == 0 && checks < 24) { phone.check(); checks++ }
        assertEquals("read at the retry 15 minutes on, not at the 6 hour look", 1, phone.hasInbox)
        assertTrue("within an hour: $checks checks", checks <= 4)
        assertFalse(phone.check()); assertFalse(phone.check())
        assertEquals(0, phone.state.retryN)
    }

    /** Medium 8: an inbox that fails at every look is tried again 0, 15, 30, then every 60 minutes: never at every check,
     *  never left for the 6 hour look, and a real change still wakes the page at once. */
    @Test fun anInboxThatKeepsFailingIsTriedAgainWithABoundedBackoff() {
        val vault = Vault().apply { inbox = 1 }
        val phone = InboxPhone(vault, saysRetry = true).apply { fails = 1000 }
        assertTrue(phone.check(force = true))
        val woke = mutableListOf<Long>()
        val t0 = phone.now
        repeat(32) { if (phone.check()) woke.add(phone.now) }      // eight hours of periodic checks
        val gaps = (listOf(t0) + woke).zipWithNext { a, b -> (b - a) / 60_000 }
        assertEquals(listOf(15L, 15L, 30L, 60L, 60L, 60L, 60L, 60L, 60L, 60L), gaps)
        assertTrue("the last full look did not move", phone.state.at < t0)
        // A real change still wakes the page at once; the failure ends and the retry stops.
        phone.fails = 0; vault.records = 1
        assertTrue(phone.check()); assertEquals(1, phone.hasInbox)
        assertEquals(0, phone.state.retryN)
        assertFalse(phone.check())
    }

    /** A page from before the fix says nothing: the shell keeps today's behaviour (the inbox waits for something else). */
    @Test fun aPageThatSaysNoRetryKeepsTodaysBehaviour() {
        val vault = Vault().apply { inbox = 1 }
        val phone = InboxPhone(vault, saysRetry = false).apply { fails = 1 }
        assertTrue(phone.check(force = true))
        assertFalse(phone.check())
        vault.inbox = 2
        assertFalse("the mark leaves the inbox out", phone.check())
        assertEquals(0, phone.hasInbox)
        vault.records = 1
        assertTrue(phone.check()); assertEquals(2, phone.hasInbox)
    }

    @Test fun retryRules() {
        val v = Vault().apply { records = 1 }
        val a = v.body()
        val pageA = ProbeMark.fromPage(JSONObject(String(a)).apply { remove("i") })!!     // the inbox was not read
        val old = ProbeMark.whole(a)
        val t = 1_797_000_000_000L
        val failed = PulseDone(true, pageA, retry = true)
        // The mark is the parts the page read; the retry is due at once; the last full look stays.
        assertEquals(PulseState(pageA, 0, 5, 1, t), PulseCore.done(PulseState(old, 0, 5), failed, a, a, false, t))
        // Again: 15, 30, then 60 minutes, and no more.
        assertEquals(15 * 60_000L, PulseCore.done(PulseState(pageA, 0, 5, 1, t), failed, a, a, false, t).retryAt - t)
        assertEquals(listOf(0L, 15L, 30L, 60L, 60L, 60L), (1..6).map { PulseCore.retryDelay(it) / 60_000 })
        // A good check ends the retry and moves the last full look.
        assertEquals(PulseState(pageA, 0, t), PulseCore.done(PulseState(pageA, 0, 5, 3, t), PulseDone(true, pageA), a, a, false, t))
        // A check that failed as a whole: a waiting retry backs off, nothing else moves; with none waiting, nothing at all.
        assertEquals(PulseState(pageA, 1, 5, 3, t + 30 * 60_000L), PulseCore.done(PulseState(pageA, 1, 5, 2, 0), PulseDone(false, null), null, a, false, t))
        assertEquals(PulseState(pageA, 1, 5), PulseCore.done(PulseState(pageA, 1, 5), PulseDone(false, null), null, a, false, t))
        // Wake: a due retry, not one that waits; while one waits, the 6 hour look waits too.
        assertTrue(PulseCore.wake(PulseState(pageA, 0, t, 1, t), a, false, t))
        assertFalse(PulseCore.wake(PulseState(pageA, 0, t, 2, t + 1), a, false, t))
        assertFalse(PulseCore.wake(PulseState(pageA, 0, 0, 2, t + 1), a, false, t))
        assertTrue(PulseCore.wake(PulseState(pageA, 0, 0), a, false, t))
        assertEquals("retry", PulseCore.word(PulseState(pageA, 0, t, 1, t), a, t))
        // The looks rule with a failed part: the second look in a row that does not end level keeps the same parts with the
        // server's values now (never the whole answer, which would take the unread inbox for known).
        v.records = 2
        val b = v.body()
        val k = PulseCore.keep(pageA, b, a, forced = false, looks = 1, retry = true, kept = old)
        assertEquals(ProbeMark.fromPage(JSONObject(String(b)).apply { remove("i") }), k.mark)
        assertEquals(0, k.looks)
        assertTrue(k.mark!!.startsWith("p1:k,r,rfp:"))
        // No page mark at all: the old mark stays for a look, then the whole answer once (the retry still comes back).
        assertEquals(PulseCore.Keep(old, 1), PulseCore.keep(null, b, a, forced = false, looks = 0, retry = true, kept = old))
        assertEquals(PulseCore.Keep(ProbeMark.whole(b), 0), PulseCore.keep(null, b, a, forced = false, looks = 1, retry = true, kept = old))
        // narrow: only a page's mark, only with every part present.
        assertEquals(null, ProbeMark.narrow(old, b))
        assertEquals(null, ProbeMark.narrow(pageA, "{}".toByteArray()))
    }

    // ---------- the rules one by one ----------

    @Test fun keepRules() {
        val v = Vault().apply { records = 1 }
        val a = v.body()
        val pageA = ProbeMark.fromPage(JSONObject(String(a)))!!
        v.records = 2
        val b = v.body()
        // An older page: the shell's own probe after the page, else the one before, as a whole hash.
        assertEquals(PulseCore.Keep(ProbeMark.whole(b), 0), PulseCore.keep(null, b, a, forced = false, looks = 1))
        assertEquals(PulseCore.Keep(ProbeMark.whole(a), 0), PulseCore.keep(null, null, a, forced = false, looks = 0))
        assertEquals(PulseCore.Keep(null, 0), PulseCore.keep(null, null, null, forced = false, looks = 0))
        // Level: the page's mark, and the count starts again.
        assertEquals(PulseCore.Keep(pageA, 0), PulseCore.keep(pageA, a, a, forced = false, looks = 1))
        // Something moved after the page's sync: the page's mark stays, so the next check looks.
        assertEquals(PulseCore.Keep(pageA, 1), PulseCore.keep(pageA, b, a, forced = false, looks = 0))
        // A check that was asked for outright does not count as a look.
        assertEquals(PulseCore.Keep(pageA, 0), PulseCore.keep(pageA, b, a, forced = true, looks = 0))
        assertEquals(PulseCore.Keep(pageA, 1), PulseCore.keep(pageA, b, a, forced = true, looks = 1))
        // The second look in a row that does not end level: the whole answer, once.
        assertEquals(PulseCore.Keep(ProbeMark.whole(b), 0), PulseCore.keep(pageA, b, a, forced = false, looks = 1))
        // The shell could not ask again (the token is about to end): the page's word stands.
        assertEquals(PulseCore.Keep(pageA, 1), PulseCore.keep(pageA, null, a, forced = false, looks = 1))
    }

    @Test fun wakeRulesAndTheLogWord() {
        val v = Vault()
        val a = v.body()
        val mark = ProbeMark.fromPage(JSONObject(String(a)))
        assertFalse(PulseCore.wake(a, mark, stale = false, force = false))
        assertTrue("the 6 hour full look", PulseCore.wake(a, mark, stale = true, force = false))
        assertTrue("asked for outright", PulseCore.wake(a, mark, stale = false, force = true))
        assertTrue("no token to ask with: the page renews it", PulseCore.wake(null, mark, stale = false, force = false))
        assertTrue("nothing kept yet", PulseCore.wake(a, null, stale = false, force = false))
        v.records = 1
        assertTrue(PulseCore.wake(v.body(), mark, stale = false, force = false))
        assertEquals("token renewed", PulseCore.word(null, mark))
        assertEquals("change", PulseCore.word(v.body(), mark))
        assertEquals("asked", PulseCore.word(a, mark))
    }

    @Test fun theMarkIsThePartsThePageNamed() {
        val seen = JSONObject().put("r", "2026-12-11T21:03:57.028+00:00").put("rfp", "9f2c41d07a66b3e5").put("i", "5be0cd19137e2179").put("k", "c3ab8ff13720e8ad")
        val mark = ProbeMark.fromPage(seen)!!
        assertTrue(mark.startsWith("p1:i,k,r,rfp:"))
        assertEquals("a digest, not the values", 13 + 64, mark.length)
        // The server's answer in any order, with spaces, or with a part this build does not know: still the same.
        assertTrue(ProbeMark.same(mark, """{"rfp":"9f2c41d07a66b3e5","k":"c3ab8ff13720e8ad", "r":"2026-12-11T21:03:57.028+00:00","i":"5be0cd19137e2179","later":"x"}""".toByteArray()))
        // Any named part with another value, or missing, or empty: not the same.
        assertFalse(ProbeMark.same(mark, """{"rfp":"0000000000000000","k":"c3ab8ff13720e8ad","r":"2026-12-11T21:03:57.028+00:00","i":"5be0cd19137e2179"}""".toByteArray()))
        assertFalse(ProbeMark.same(mark, """{"rfp":"9f2c41d07a66b3e5","k":"c3ab8ff13720e8ad","r":"2026-12-11T21:03:57.028+00:00","i":null}""".toByteArray()))
        assertFalse(ProbeMark.same(mark, """{"rfp":"9f2c41d07a66b3e5","k":"c3ab8ff13720e8ad","r":"2026-12-11T21:03:57.028+00:00"}""".toByteArray()))
        assertFalse(ProbeMark.same(mark, "not json".toByteArray()))
        assertFalse(ProbeMark.same(null, "{}".toByteArray()))
        assertFalse(ProbeMark.same("p1::", "{}".toByteArray()))
        // What the page may name: short lower case names with text values, twelve at most. Anything else is dropped.
        assertNull(ProbeMark.fromPage(null))
        assertNull(ProbeMark.fromPage(JSONObject()))
        assertNull(ProbeMark.fromPage(JSONObject().put("r", JSONObject.NULL).put("n", 7).put("Bad Key", "x").put("e", "")))
        assertEquals(ProbeMark.fromPage(JSONObject().put("r", "a")), ProbeMark.fromPage(JSONObject().put("r", "a").put("n", 7).put("UPPER", "x")))
        val many = JSONObject().also { o -> for (i in 0 until 40) o.put("p%02d".format(i), "v") }
        assertEquals(12, ProbeMark.fromPage(many)!!.removePrefix("p1:").substringBefore(':').split(',').size)
    }

    /** Upgrade from 1.88: the pref holds the old whole hash. It still compares as it did, and the first check that wakes
     *  a 1.89 page replaces it with the page's mark. */
    @Test fun aKeptHashFromBeforeTheUpdateStillWorks() {
        val vault = Vault().apply { records = 1 }
        val phone = Phone(vault, namesProbe = true)
        phone.kept = ProbeMark.whole(vault.body())           // what 1.88 stored
        assertEquals(64, phone.kept!!.length)
        assertFalse("nothing changed: no wake after the update", phone.check())
        vault.records = 2
        assertTrue(phone.check())
        assertTrue(phone.kept!!.startsWith("p1:"))
    }
}
