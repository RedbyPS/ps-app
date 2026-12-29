package com.cincee.ps.gos

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** Master 1.80: the Stay signed in keys read while the page loads are handed over once, only while fresh and still allowed. */
class StartAheadTest {
    private var t = 1_000L
    private fun box() = Handoff<String>(30_000L) { t }

    @Test fun handedOverOnce() {
        val b = box()
        b.put(b.begin(), "keys")
        t += 900
        assertEquals("keys", b.take(allowed = true))
        assertNull("never twice", b.take(allowed = true))
    }

    @Test fun notAfterTheRuleChanged() {
        val b = box()
        b.put(b.begin(), "keys")
        assertNull("Stay signed in off or locked by hand when the page asks", b.take(allowed = false))
        assertFalse("and nothing is kept", b.holds())
    }

    @Test fun notWhenStale() {
        val b = box()
        b.put(b.begin(), "keys")
        t += 30_001
        assertNull(b.take(allowed = true))
        assertFalse(b.holds())
    }

    @Test fun aClockGoingBackIsNotFresh() {
        val b = box()
        b.put(b.begin(), "keys")
        t -= 5
        assertNull(b.take(allowed = true))
    }

    @Test fun dropBeforeAndDuringTheRead() {
        val b = box()
        b.put(b.begin(), "keys")
        b.drop()
        assertNull("a Lock after the read", b.take(allowed = true))
        val token = b.begin()
        b.drop()   // a Lock while the Keystore read was still running
        b.put(token, "keys")
        assertFalse("the late answer is not kept", b.holds())
        assertNull(b.take(allowed = true))
    }

    @Test fun nothingReadIsNothingKept() {
        val b = box()
        b.put(b.begin(), null)
        assertFalse(b.holds())
        assertNull(b.take(allowed = true))
    }
}
