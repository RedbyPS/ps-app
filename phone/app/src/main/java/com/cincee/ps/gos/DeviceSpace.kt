package com.cincee.ps.gos

import org.json.JSONObject

/*
 * Capacity warnings (1.94 or later, followups/master-capacity design.md section 2 "Device disk", corrections-1 point 1):
 * the page asks {type:"capacity:device"} and gets the free and total space of THIS app's own files volume, in bytes.
 *  - One volume only: StatFs on the app's files folder (context.filesDir). No other path, no file is listed or opened,
 *    no permission, no manifest change, no network.
 *  - Unlocked only: the same "status" state the other vault bridge calls follow (WebHost.unlocked). A locked or signed
 *    out page gets {error:"locked"} and no numbers, and the volume is not read for it.
 *  - Read at most once every 30 minutes (a cached answer in between, same asOf), never on the main thread: the bridge
 *    thread takes the message (BridgeRoutes, not in MAIN) and the StatFs call runs on the work thread.
 *  - Device local: never written to disk, prefs or the vault. Process memory only.
 * The pure parts (the cache window, the reply shape, the guard) are plain JVM code, so DeviceSpaceTest runs them as is.
 */

/** One reading of the app's files volume: bytes free for the app, bytes in all, and when it was read (wall clock ms). */
data class SpaceReading(val available: Long, val total: Long, val asOf: Long)

object DeviceSpace {
    const val TYPE = "capacity:device"
    /** At most one real read in this window; asks inside it get the same reading. */
    const val WINDOW_MS = 30L * 60 * 1000

    /** The page may name its request so it can match the answer; same rule as the localkey req. */
    private val REQ = Regex("^[A-Za-z0-9_-]{4,40}$")
    fun okReq(req: String?): String? = req?.takeIf { REQ.matches(it) }

    /** A sane reading only: both numbers known, total above zero, free never above total. Anything else is unavailable. */
    fun valid(available: Long, total: Long): Boolean = total > 0 && available >= 0 && available <= total

    /** The answer to the page. Exactly {type, available, total, asOf} (plus req when the page sent a valid one). */
    fun reply(r: SpaceReading, req: String? = null): JSONObject =
        JSONObject().put("type", TYPE).put("available", r.available).put("total", r.total).put("asOf", r.asOf)
            .apply { okReq(req)?.let { put("req", it) } }

    /** No numbers: "locked" (no open vault) or "unavailable" (the read failed or made no sense). */
    fun refusal(error: String, req: String? = null): JSONObject =
        JSONObject().put("type", TYPE).put("error", error).apply { okReq(req)?.let { put("req", it) } }

    /**
     * The gate and the cache. [read] is the real volume read (StatFs on the phone; a fake in tests) and returns
     * (available, total) or null. [mono] is a clock that never goes back (elapsedRealtime) for the window; [wall] is
     * the wall clock for asOf. A failed read also counts as the read of its window, so a broken volume is never
     * asked again and again.
     */
    class Cache(
        private val read: () -> Pair<Long, Long>?,
        private val mono: () -> Long,
        private val wall: () -> Long,
        private val window: Long = WINDOW_MS,
    ) {
        private var last: SpaceReading? = null
        private var readAt: Long? = null
        /** How many real reads ran (tests). */
        var reads = 0; private set

        /** A fresh or cached reading, or null when the volume could not be read in this window. */
        @Synchronized fun get(): SpaceReading? {
            val now = mono()
            val at = readAt
            if (at != null && now >= at && now - at < window) return last
            readAt = now
            reads++
            val r = runCatching { read() }.getOrNull()
            last = if (r != null && valid(r.first, r.second)) SpaceReading(r.first, r.second, wall()) else null
            return last
        }
    }

    /**
     * Handles one ask. [unlocked] is read when the ask arrives and again before the answer goes out, so a lock in
     * between never gets numbers. [work] runs the read off the bridge thread; [post] sends to the page.
     */
    fun answer(cache: Cache, req: String?, unlocked: () -> Boolean, work: (() -> Unit) -> Unit, post: (JSONObject) -> Unit) {
        if (!unlocked()) { post(refusal("locked", req)); return }
        work {
            val r = cache.get()
            post(when {
                !unlocked() -> refusal("locked", req)
                r == null -> refusal("unavailable", req)
                else -> reply(r, req)
            })
        }
    }
}
