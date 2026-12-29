package com.cincee.ps.gos

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption
import java.security.MessageDigest

/**
 * Master 1.89 taps189: a tap on a notification action (Done on a reminder, the gym's Yes, an alarm's Acknowledge, the day
 * countdown's answers, Mark done, Dismiss and Remind me in on a mail, chat or G Squad card) is never lost and never lands
 * in the wrong account. 1.88 built this and took it back (Gate 2, Astra r5 findings 3, 4, 5); this is the rebuilt one.
 *
 *  - The owner: the account whose vault made the notification, captured when the notification is made and carried in its
 *    action's identity (TapOwner.uri, so two owners' notifications never share one PendingIntent) and its extras. Each
 *    kept tap carries it, and goes only to an open vault of that account.
 *  - On disk first: a tap is written to its own file with a checked, durable write (TapDisk.write: the whole text synced
 *    to the storage, renamed over the old file, the folder synced, then read back), off the main thread, BEFORE anything
 *    is posted to the page. A process that dies at any point keeps exactly the last complete file.
 *  - Off the disk only when that owner's vault says every part of it is saved ({type:"tap:ack", pid, account} from the
 *    page, web src/phonetaps.ts). An acknowledgement from any other account removes nothing.
 *  - Never evicted while unacknowledged: past MAX taps (or MAX_BYTES of them) a NEW tap is refused, the notification it
 *    came from stays up, and every tap already kept stays. A newer answer on the same card, reminder or day of the same
 *    owner replaces the older one (it is the same question answered again), never another owner's.
 *  - A tap with no owner (a notification made by a build before this one) is kept and never sent: it is never guessed
 *    into whichever account opens next (1.88 Gate 2 decision, kept by Astra r5).
 * Pure: no Android here (TapBoxTest runs it on a real folder). Taps.kt holds the one box and wires it to the page.
 */

/** The disk under the kept taps. write is true only once the whole text is on the storage and reads back the same.
 *  read: null when there is no file at all; it THROWS when a file is there but cannot be read (fix2, Astra High 4), so a
 *  read error is never taken for an empty queue. */
interface TapDisk {
    fun read(): String?
    fun write(text: String): Boolean
    /** A file that does not read as taps is moved aside (kept for a person to look at), never written over. */
    fun aside(): Boolean = false
}

/** One file, replaced whole: written next to it, synced, renamed over it (atomic on one file system), the folder synced.
 *  A folder that cannot be synced fails the write (fix2, Astra High 4): the rename is not known to be durable. */
class FileTapDisk(private val file: File, private val syncDir: (File) -> Unit = { d -> FileChannel.open(d.toPath(), StandardOpenOption.READ).use { it.force(true) } }) : TapDisk {
    override fun read(): String? = if (file.exists()) file.readText(Charsets.UTF_8) else null
    override fun write(text: String): Boolean = runCatching {
        val dir = file.absoluteFile.parentFile ?: return false
        if (!dir.isDirectory && !dir.mkdirs()) return false
        val bytes = text.toByteArray(Charsets.UTF_8)
        val tmp = File(dir, file.name + ".new")
        FileOutputStream(tmp).use { o -> o.write(bytes); o.flush(); o.fd.sync() }
        if (!tmp.renameTo(file)) { tmp.delete(); return false }
        syncDir(dir)   // the rename itself, on the storage (a failure here fails the write)
        file.readBytes().contentEquals(bytes)
    }.getOrDefault(false)
    override fun aside(): Boolean = runCatching { file.renameTo(File(file.absoluteFile.parentFile, file.name + ".bad-" + System.currentTimeMillis())) }.getOrDefault(false)
}

/** Owners: the vault's user id as the page sends it, and the short tag that goes in a PendingIntent's identity. */
object TapOwner {
    private val ID = Regex("^[A-Za-z0-9_-]{1,80}$")
    fun of(s: String?): String? = s?.takeIf { ID.matches(it) }
    /** A one way tag of the owner (never the id itself in the system's PendingIntent table). */
    fun tag(owner: String?): String {
        if (owner == null) return "none"
        val d = MessageDigest.getInstance("SHA-256").digest(owner.toByteArray(Charsets.UTF_8))
        return d.take(8).joinToString("") { "%02x".format(it) }
    }
    /** The identity part of a notification action: owner and target, so another owner's action is never the same one. */
    fun uri(owner: String?, what: String): String = "ps-tap://${tag(owner)}/" + java.net.URLEncoder.encode(what, "UTF-8")
    /** Local answers (a day acknowledged here, an end of day answered) belong to one owner: "<owner>|<key>". */
    fun scoped(owner: String?, key: String): String = if (owner == null) key else "$owner|$key"
    /** The keys of `owner` in a scoped set. An entry from before 1.89 taps189 (no owner) counts for no one. */
    /** fix2 (Astra M7): the local answers kept when a plan from `owner` arrives. Never rewritten to an owner: an entry with
     *  no owner (from before 1.89) stays as it was and counts for no one once an owner is known, so the first account to
     *  open never inherits another's answers. Entries `gone` says are past go, and this owner's own entries that the plan
     *  already holds (`held`) go too. */
    fun keepLocal(stored: Set<String>, owner: String?, gone: (String) -> Boolean, held: (String) -> Boolean = { false }): Set<String> =
        stored.filterNot { e -> val k = e.substringAfter('|'); gone(k) || (e.substringBefore('|', "") == (owner ?: "") && held(k)) }.toSet()
    fun keysOf(set: Set<String>, owner: String?): Set<String> =
        if (owner == null) emptySet() else set.mapNotNull { e -> e.substringBefore('|', "").takeIf { it == owner }?.let { e.substringAfter('|') } }.toSet()
}

/** fix2 (Astra M4): the logical tap a message is. Only a tap with the same key (the same answer to the same occurrence,
 *  the same card revision) replaces an older one of the same owner: a Done for one day and a snooze for another, or two
 *  different answers to one day, are independent and both kept. */
object TapKey {
    fun of(m: JSONObject): String = when (m.optString("type")) {
        "gymAck" -> "gym|${m.optString("day")}"
        "remAct" -> "rem|${m.optString("id")}|${m.optString("act")}|" + (if (m.optString("act") == "done") m.optString("day") else m.optLong("until").toString())
        "dayAct" -> "day|${m.optString("key")}|${m.optString("act")}"
        // Remind me in again on the same card revision ends later and does everything the earlier one did.
        "cardAction" -> "card|${m.optString("id")}|${m.optString("rev")}|${m.optString("action").substringBefore(':')}"
        else -> "msg|$m"
    }
}

class TapBox(private val disk: TapDisk, private val newId: () -> String = { java.util.UUID.randomUUID().toString() }) {
    /** One kept tap: its durable id, its owner (null: unknown, never sent), when it was made here (ms) and the message. */
    data class Tap(val pid: String, val owner: String?, val at: Long, val msg: JSONObject)
    sealed class Kept {
        data class Yes(val taps: List<Tap>) : Kept() { val tap get() = taps.first() }
        /** At the limit: not kept, nothing else touched. */
        object Full : Kept()
        /** The disk refused the write, or the queue could not be read: not kept (the caller must not post it as if it were). */
        object DiskFailed : Kept()
    }
    companion object {
        const val MAX = 500
        const val MAX_BYTES = 512 * 1024
        fun parse(s: String?): List<Tap>? {
            if (s == null) return emptyList()
            val a = runCatching { val t = s.trim(); if (t.startsWith("[")) JSONArray(t) else JSONObject(t).getJSONArray("taps") }.getOrNull() ?: return null
            return (0 until a.length()).mapNotNull { i ->
                val o = a.optJSONObject(i) ?: return@mapNotNull null
                val pid = o.optString("pid").takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                val msg = o.optJSONObject("msg") ?: return@mapNotNull null
                Tap(pid, TapOwner.of(if (o.isNull("owner")) null else o.optString("owner")), o.optLong("at"), msg)
            }
        }
        fun json(list: List<Tap>): String = JSONObject().put("v", 1).put("taps", JSONArray().apply {
            list.forEach { t -> put(JSONObject().put("pid", t.pid).put("owner", t.owner ?: JSONObject.NULL).put("at", t.at).put("msg", t.msg)) }
        }).toString()
    }

    /** fix2 (Astra High 4): the queue on disk, or null when it cannot be known (a read error, or a file that does not read
     *  and could not be set aside). No file is an empty queue; a file that does not read is set aside first, so nothing
     *  is ever written over it. Null refuses every change: the file stays exactly as it is. */
    private fun load(): List<Tap>? {
        val text = try { disk.read() } catch (e: Exception) { return null }
        return parse(text) ?: if (disk.aside()) emptyList() else null
    }
    /** What is on the disk now (nothing while it cannot be read: nothing is sent then). */
    @Synchronized fun list(): List<Tap> = load() ?: emptyList()

    /** A new tap, on the disk before anything else happens with it. An older tap of the same owner and the same TapKey is
     *  the same answer given again and is replaced. */
    @Synchronized fun keep(owner: String?, at: Long, msg: JSONObject): Kept = keepAll(owner, at, listOf(msg))

    /** fix2 (Astra High 5): every effect of one answer (an alarm's Acknowledge for several tasks) in ONE checked write:
     *  all kept, or none. */
    @Synchronized fun keepAll(owner: String?, at: Long, msgs: List<JSONObject>): Kept {
        if (msgs.isEmpty()) return Kept.Yes(emptyList())
        val before = load() ?: return Kept.DiskFailed
        val taps = msgs.map { Tap(newId(), owner, at, it) }
        val keys = msgs.map { TapKey.of(it) }.toSet()
        val next = before.filterNot { it.owner == owner && TapKey.of(it.msg) in keys } + taps
        if (next.size > MAX) return Kept.Full
        val text = json(next)
        if (text.length > MAX_BYTES) return Kept.Full
        return if (disk.write(text)) Kept.Yes(taps) else Kept.DiskFailed
    }

    /** The messages for an open vault of `open`: that owner's taps only, each with its id, owner and time. */
    @Synchronized fun release(open: String?): List<JSONObject> = if (open == null) emptyList()
        else list().filter { it.owner == open }.map { page(it) }

    /** The page of `account` says every part of `pid` is saved. Only that account's own open vault can take it off. */
    @Synchronized fun ack(pid: String, account: String?, open: String?): Boolean {
        if (account == null || account != open) return false
        val before = load() ?: return false   // fix2: never written from a queue that could not be read
        val after = before.filterNot { it.pid == pid && it.owner == account }
        if (after.size == before.size) return false
        return disk.write(json(after))
    }

    fun size(): Int = list().size

    /** The message for the page: the tap's own message with its id, owner and time. */
    fun page(t: Tap): JSONObject = JSONObject(t.msg.toString()).put("pid", t.pid).put("account", t.owner).put("tapAt", t.at)
}
