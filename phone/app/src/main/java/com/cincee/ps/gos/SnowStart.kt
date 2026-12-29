package com.cincee.ps.gos

/**
 * The hand over from Android's start screen to the snowy start-up scene (web src/boot/snow.ts), which opens on the same picture.
 * Android would take its start screen away as soon as the page's empty view is drawn, a moment before the page has anything on it,
 * and the M would blink. So it stays until the page says its first frame is up, or that it plays no scene, and never longer than
 * [MAX_MS]. Then [gone] tells the page, and only then does the scene start to move. The page loads underneath all along. Pure, so it is tested without a phone; everything here runs on the main thread.
 */
class SnowStart(private val gone: () -> Unit = {}, private val later: (Long, () -> Unit) -> Unit) {
    private var take: (() -> Unit)? = null
    private var told = false
    init { later(MAX_MS) { if (!told) done() } }   // from the screen's own start, so a page that never answers cannot add to it

    /** Android is ready to take its start screen away: [remove] does it. */
    fun leaving(remove: () -> Unit) {
        if (told) { remove(); gone(); return }
        take = remove
    }
    /** The page: the scene is up, or there is none. */
    fun done() {
        told = true
        val t = take; take = null
        t?.invoke(); gone()   // also with no start screen at all: the page must not wait for one
    }
    /** Only for a page that never answers. 2.5 s ended on an empty page on a slow start. */
    companion object { const val MAX_MS = 6000L }
}
