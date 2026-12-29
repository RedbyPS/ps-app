package com.cincee.ps.gos

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

/** V1.59 the live link's rules (LiveClock.kt): what a server frame means, the timings, and the websocket frames. */
class LiveClockTest {
    private val uid = "3f1c2b6e-1a2b-4c3d-8e9f-0123456789ab"
    private fun jwt(sub: String, exp: Long) = "eyJhbGciOiJIUzI1NiJ9." +
        Base64.getUrlEncoder().withoutPadding().encodeToString("""{"sub":"$sub","exp":$exp}""".toByteArray()) + ".sig"

    @Test fun signalsThatWakeThePage() {
        assertEquals(LiveClock.Heard.SIGNAL, LiveClock.heard("""{"topic":"realtime:inbox:$uid","event":"broadcast","payload":{"type":"broadcast","event":"inbox","payload":{}},"ref":null}"""))
        assertEquals(LiveClock.Heard.SIGNAL, LiveClock.heard("""{"topic":"realtime:second:$uid","event":"broadcast","payload":{"type":"broadcast","event":"poke","payload":{"k":"card"}},"ref":null}"""))
        // Other pokes (Fitness, the phone layout, the Second Computer's jobs) do not wake the page from here.
        assertEquals(LiveClock.Heard.NOTHING, LiveClock.heard("""{"topic":"realtime:second:$uid","event":"broadcast","payload":{"type":"broadcast","event":"poke","payload":{"k":"fit"}},"ref":null}"""))
        assertEquals(LiveClock.Heard.NOTHING, LiveClock.heard("not json"))
    }

    @Test fun joinsRefusalsAndClosing() {
        assertEquals(LiveClock.Heard.JOINED, LiveClock.heard("""{"topic":"realtime:second:$uid","event":"phx_reply","payload":{"status":"ok","response":{}},"ref":"1"}"""))
        // Master 1.89: the answer to a heartbeat is its own kind, it proves the socket is alive.
        assertEquals(LiveClock.Heard.BEAT, LiveClock.heard("""{"topic":"phoenix","event":"phx_reply","payload":{"status":"ok","response":{}},"ref":"7"}"""))
        assertEquals(LiveClock.Heard.REFUSED, LiveClock.heard("""{"topic":"realtime:inbox:$uid","event":"phx_reply","payload":{"status":"error","response":{"reason":"Unauthorized"}},"ref":"2"}"""))
        assertEquals(LiveClock.Heard.CLOSED, LiveClock.heard("""{"topic":"realtime:second:$uid","event":"system","payload":{"status":"error","message":"Token has expired"},"ref":null}"""))
    }

    @Test fun joinMessageIsPrivateWithTheToken() {
        val j = JSONObject(LiveClock.join("realtime:inbox:$uid", "tok", 3))
        assertEquals("phx_join", j.getString("event")); assertEquals("3", j.getString("ref"))
        assertTrue(j.getJSONObject("payload").getJSONObject("config").getBoolean("private"))
        assertEquals("tok", j.getJSONObject("payload").getString("access_token"))
        assertEquals(listOf("realtime:inbox:$uid", "realtime:second:$uid"), LiveClock.topics(uid))
    }

    @Test fun userIdAndExpiryFromTheToken() {
        assertEquals(uid, LiveClock.uid(jwt(uid, 1_900_000_000)))
        assertEquals(1_900_000_000_000L, LiveClock.exp(jwt(uid, 1_900_000_000)))
        assertNull(LiveClock.uid(jwt("not-an-id", 1)))
        assertNull(LiveClock.uid("garbage"))
        assertTrue(LiveClock.tokenDue(1_000_000, 1_000_000 - 60_000))
        assertTrue(!LiveClock.tokenDue(1_000_000, 1_000_000 - 600_000))
    }

    @Test fun backoffGrowsAndStops() {
        val waits = (0..8).map { LiveClock.backoff(it) }
        assertEquals(waits, waits.sorted())
        assertEquals(1_000L, waits[0]); assertEquals(300_000L, waits.last())
    }

    /** The measurement: how late a new card can be while the phone is awake, before and after V1.59. */
    @Test fun worstDelayBeforeAndAfter() {
        val before = LiveClock.worstDelay(linkUp = false)
        val after = LiveClock.worstDelay(linkUp = true)
        println("live: worst delay before V1.59 ${before / 1000} s (one background period), after ${after / 1000.0} s plus the page's sync")
        assertEquals(15 * 60_000L, before)
        assertTrue(after <= 5_000)
        // A burst of signals: the first wakes after the debounce, the next waits for the gap.
        assertEquals(10_300L, LiveClock.wakeAt(10_000, 0))
        assertEquals(14_000L, LiveClock.wakeAt(10_000, 10_000))
    }

    // ---------- Master 1.89 (gospush) ----------

    private fun phone(screenOn: Boolean = false, charging: Boolean = false, idle: Boolean = false, exempt: Boolean = false, quiet: Boolean = false) =
        LivePace.Phone(screenOn, charging, idle, exempt, quiet)

    /** How hard the link works, by what the phone is doing. */
    @Test fun paceByPhoneState() {
        // Screen on: hold, the documented 25 s, from the link's own timer.
        assertEquals(LivePace.Pace(true, 25_000, false, 0), LivePace.of(phone(screenOn = true)))
        assertEquals(LivePace.Pace(true, 25_000, false, 0), LivePace.of(phone(screenOn = true, quiet = true)))
        // Screen off with the battery exception, or on the charger: hold, 45 s, from the wake alarm. Also in deep Doze.
        assertEquals(LivePace.Pace(true, 45_000, true, 0), LivePace.of(phone(exempt = true)))
        assertEquals(LivePace.Pace(true, 45_000, true, 0), LivePace.of(phone(exempt = true, idle = true)))
        assertEquals(LivePace.Pace(true, 45_000, true, 0), LivePace.of(phone(charging = true)))
        // The server closed the slow heartbeat: the link's fallback cadence.
        assertEquals(LivePace.Pace(true, 25_000, true, 0), LivePace.of(phone(exempt = true), LiveClock.HEARTBEAT_MS))
        // Screen off without the exception: no hold, one look every 10 minutes.
        assertEquals(LivePace.Pace(false, 25_000, false, 10 * 60_000L), LivePace.of(phone()))
        assertEquals(LivePace.Pace(false, 25_000, false, 10 * 60_000L), LivePace.of(phone(idle = true)))
        // A Lullaby sleep is open: one look every 30 minutes, exception or not.
        assertEquals(LivePace.Pace(false, 25_000, false, 30 * 60_000L), LivePace.of(phone(exempt = true, quiet = true)))
        assertEquals(LivePace.Pace(false, 25_000, false, 30 * 60_000L), LivePace.of(phone(charging = true, quiet = true)))
    }

    /** The numbers the research fixed: each one has a reason that must keep holding. */
    @Test fun cadenceRespectsTheServerAndTheAlarmQuota() {
        // Supabase asks for a heartbeat at least every 25 s; Phoenix closes after 60 s without data.
        assertTrue(LiveClock.HEARTBEAT_MS <= 25_000)
        assertTrue(LiveClock.HEARTBEAT_ASLEEP_MS + LiveClock.REPLY_WAIT_MS < LiveClock.SERVER_QUIET_MS)
        // Without the battery exception GrapheneOS allows the app 72 while idle alarms an hour in deep Doze. The link's
        // looks must leave nearly all of them to the meeting, gym and reminder alarms.
        assertTrue(3_600_000L / LiveClock.LOOK_MS <= 6)
        // A held heartbeat would not fit (80 an hour), which is why the link does not hold without the exception.
        assertTrue(3_600_000L / LiveClock.HEARTBEAT_ASLEEP_MS > 72)
        // AlarmManager pushes an alarm less than 5 s ahead out to 5 s: anything shorter is held with the wake lock instead.
        assertTrue(LiveClock.SHORT_MS >= 5_000 && LiveClock.REPLY_WAIT_MS <= LiveClock.SHORT_MS)
        // The page renews a token only in its last 90 s (auth-js): the ask must fall inside that, with room to do it.
        assertTrue(LiveClock.TOKEN_EARLY_MS in 60_001..89_999)
        assertEquals(listOf(60_000L, 120_000L, 300_000L, 600_000L, 600_000L), (0..4).map { LiveClock.tokenRetry(it) })
    }

    /** The page's live:state, as the 1.89 contract writes it. */
    @Test fun liveStateShape() {
        val j = LiveState.json(true, 1_797_000_000_000L, 0L, "service")
        assertEquals(setOf("type", "up", "since", "lastEventAt", "mode"), j.keys().asSequence().toSet())
        assertEquals("live:state", j.getString("type")); assertEquals(true, j.get("up")); assertEquals(1_797_000_000_000L, j.get("since"))
        assertEquals(0L, j.get("lastEventAt")); assertEquals("service", j.getString("mode"))
        assertEquals("off", LiveState.mode(background = false, service = true, holding = true))
        assertEquals("service", LiveState.mode(background = true, service = true, holding = true))
        assertEquals("pulse", LiveState.mode(background = true, service = true, holding = false))   // only looking (no exception, screen off)
        assertEquals("pulse", LiveState.mode(background = true, service = false, holding = false))  // Instant notifications off, or the service refused
    }

    /** The service could not start from the background: an alarm tries in 6 s, and not again for 15 minutes after that. */
    @Test fun rescueIsNotALoop() {
        assertEquals(1_006_000L, LiveRescue.at(1_000_000, 0))
        assertEquals(1_000_000L + 15 * 60_000, LiveRescue.at(1_006_500, 1_000_000))
        assertEquals(2_000_000L + 6_000, LiveRescue.at(2_000_000, 1_000_000))
    }

    /** RFC 6455 section 5.7: "Hello" masked with 37 fa 21 3d. */
    @Test fun framesAsTheRfcSays() {
        val f = WsFrame.encode(WsFrame.TEXT, "Hello".toByteArray(), byteArrayOf(0x37, 0xfa.toByte(), 0x21, 0x3d))
        assertArrayEquals(byteArrayOf(0x81.toByte(), 0x85.toByte(), 0x37, 0xfa.toByte(), 0x21, 0x3d, 0x7f, 0x9f.toByte(), 0x4d, 0x51, 0x58), f)
        val long = WsFrame.encode(WsFrame.TEXT, ByteArray(300), ByteArray(4))
        assertEquals(0xfe, long[1].toInt() and 0xff); assertEquals(300, ((long[2].toInt() and 0xff) shl 8) or (long[3].toInt() and 0xff))
        // RFC 6455 section 1.3: the handshake's example key and answer.
        assertEquals("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", WsFrame.accept("dGhlIHNhbXBsZSBub25jZQ=="))
    }
}
