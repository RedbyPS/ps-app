package com.cincee.ps.gos

import android.content.Context
import org.json.JSONObject
import java.io.File

/**
 * Master 1.89 taps189: the one box of kept notification taps (TapBox.kt has the rules) and its wiring to the page.
 * Every call here does disk work: call it from a work thread (a receiver's goAsync with `work`, the bridge thread, or
 * the Gym, Remind and DayEnd threads), never the main one. Logs never carry a card, a reminder or an account.
 */
object Taps {
    private val ex = java.util.concurrent.Executors.newSingleThreadExecutor { r -> Thread(r, "master-taps") }
    @Volatile private var box: TapBox? = null
    private fun box(c: Context): TapBox = box ?: synchronized(this) {
        box ?: TapBox(FileTapDisk(File(c.applicationContext.filesDir, "kept-taps.json"))).also { box = it }
    }

    /** Off the main thread, in order. `done` runs after it (a receiver's goAsync). */
    fun work(done: (() -> Unit)? = null, f: () -> Unit) {
        ex.execute {
            try { runCatching(f).onFailure { Plog.i("taps: failed (${it.javaClass.simpleName})") } }
            finally { done?.invoke() }
        }
    }

    /**
     * A tap: on disk first (checked), then to the page if its owner's vault is open there now. True when it was kept;
     * false when it was not (full, or the disk refused): the caller leaves the notification up.
     */
    fun keep(c: Context, owner: String?, msg: JSONObject): Boolean = keepAll(c, owner, listOf(msg))

    /** fix2 (Astra High 5): every effect of one answer, kept in one checked write before this phone acts on it locally. */
    fun keepAll(c: Context, owner: String?, msgs: List<JSONObject>): Boolean {
        return when (val k = box(c).keepAll(owner, System.currentTimeMillis(), msgs)) {
            is TapBox.Kept.Yes -> {
                if (owner == null) Plog.i("taps: kept a tap from an older notification (no account, not sent)")
                else if (owner == WebHost.ownerAccount) k.taps.forEach { WebHost.post(box(c).page(it)) }
                else Plog.i("taps: kept for its own account, sent when that account opens")
                true
            }
            TapBox.Kept.Full -> { Plog.i("taps: ${TapBox.MAX} taps wait already, this one was not kept"); false }
            TapBox.Kept.DiskFailed -> { Plog.i("taps: the disk refused a tap or could not be read, not kept"); false }
        }
    }

    /** Everything kept for the open vault's account, to the page (again: the page's saves are idempotent). */
    fun send(c: Context, account: String?) {
        val list = box(c).release(account)
        if (list.isNotEmpty()) Plog.i("taps: ${list.size} sent to the page")
        list.forEach(WebHost::post)
    }

    /** The page of `account` has every part of `pid` saved. Only the open vault's own account can take a tap away. */
    fun ack(c: Context, pid: String, account: String?) {
        if (box(c).ack(pid, TapOwner.of(account), WebHost.ownerAccount)) Plog.i("taps: one done")
    }

    /** For logs and tests: how many wait on disk now. */
    fun waiting(c: Context): Int = box(c).size()
}
