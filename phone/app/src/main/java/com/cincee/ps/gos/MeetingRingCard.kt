package com.cincee.ps.gos

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.PersistableBundle
import android.os.PowerManager
import android.view.Gravity
import android.view.View
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.lifecycle.Lifecycle
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Meeting mode of the existing gym and Priority 1 full-screen alarm activity. */
internal class MeetingRingCard(private val activity: GymRingActivity, private val card: MeetingReminders.Card) {
    companion object { val COLOR = Color.rgb(144, 226, 255) }
    val key get() = card.key
    private var closed = false
    private var pending: MeetingReminders.Action? = null
    private var shown = false
    private var breath: ObjectAnimator? = null
    private var timeText: TextView? = null
    private var linkButtons = emptyList<Button>()
    private var watchingScreen = false
    private val app = activity.applicationContext
    private val d = activity.resources.displayMetrics.density
    private val screen = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (i.action == Intent.ACTION_SCREEN_OFF) redact() else focused()
        }
    }

    fun open() {
        if (card.action == MeetingReminders.Action.STOP) {
            stop()
        } else if (card.action != MeetingReminders.Action.SHOW) {
            pending = card.action
            focused()
        } else {
            activity.registerReceiver(screen, IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_USER_PRESENT)
            }, Context.RECEIVER_NOT_EXPORTED)
            watchingScreen = true
            validate(card) { event -> render(event) }
        }
    }

    fun focused() {
        if (closed || !activity.hasWindowFocus()) return
        val action = pending
        if (action != null) {
            pending = null
            validate(card.copy(action = action)) { event -> useLink(action, event) }
        } else if (shown) {
            redact()
            if (WebHost.meetingLinksUnlocked) validate(card, ::updateDetails)
        }
    }

    private fun validate(request: MeetingReminders.Card, yes: (MeetingReminders.ViewData) -> Unit) {
        Work.post {
            val event = MeetingReminders.resolve(app, request)
            activity.runOnUiThread {
                if (closed || activity.isFinishing) return@runOnUiThread
                if (event == null) activity.finish() else yes(event)
            }
        }
    }

    private fun deviceLocked() = activity.getSystemService(KeyguardManager::class.java).isKeyguardLocked

    private fun canShowDetails(info: MeetingReminders.ViewData) = MeetingClock.showDetails(
        activity.hasWindowFocus() && activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED),
        activity.getSystemService(PowerManager::class.java).isInteractive,
        deviceLocked(), MeetingReminders.detailsAllowed(info),
    )

    fun redact() {
        timeText?.text = "Your meeting starts soon"
        linkButtons.forEach { it.visibility = View.GONE }
    }

    fun refreshPrivacy() { redact(); focused() }

    private fun updateDetails(info: MeetingReminders.ViewData) {
        if (!canShowDetails(info)) { redact(); return }
        val start = Instant.ofEpochMilli(info.start).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm"))
        timeText?.text = "Starts at $start"
        linkButtons.forEach { it.visibility = if (info.link != null) View.VISIBLE else View.GONE }
    }

    private fun useLink(action: MeetingReminders.Action, info: MeetingReminders.ViewData) {
        if (!activity.hasWindowFocus()) { pending = action; return }
        val link = info.link
        if (!canShowDetails(info) || link == null) {
            Toast.makeText(activity, "Open Master to use the meeting link.", Toast.LENGTH_SHORT).show()
            activity.startActivity(Intent(activity, MainActivity::class.java).putExtra("open", "plan"))
            activity.finish()
            return
        }
        val done = when (action) {
            MeetingReminders.Action.JOIN -> runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) }.isSuccess
            MeetingReminders.Action.COPY -> runCatching {
                val clip = ClipData.newPlainText("Meeting link", link)
                clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
                activity.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
            }.isSuccess
            else -> false
        }
        if (done && action == MeetingReminders.Action.JOIN) {
            MeetingReminders.cancelNotice(app, card)
            activity.finish()
        } else if (done && !shown) {
            activity.finish()
        } else if (!done) {
            Toast.makeText(activity, "Could not use the meeting link.", Toast.LENGTH_SHORT).show()
            if (!shown) activity.finish()
        }
    }

    private fun dp(n: Int) = (n * d).toInt()
    private fun bulb(color: Int, radius: Int, stroke: Int? = null) = GradientDrawable().apply {
        setColor(color); cornerRadius = dp(radius).toFloat(); if (stroke != null) setStroke(dp(1), stroke)
    }

    private fun render(info: MeetingReminders.ViewData) {
        val bg = Color.rgb(10, 19, 31)
        val ink = Color.rgb(237, 249, 255)
        val soft = Color.rgb(183, 205, 222)
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(dp(28), dp(44), dp(28), dp(44))
        }
        val halo = View(activity).apply {
            background = bulb(Color.TRANSPARENT, 90, Color.rgb(73, 133, 157))
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val icon = TextView(activity).apply {
            text = "◷"; textSize = 57f; gravity = Gravity.CENTER; setTextColor(COLOR)
            background = bulb(Color.rgb(20, 49, 67), 80)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val orb = FrameLayout(activity).apply {
            addView(halo, FrameLayout.LayoutParams(dp(122), dp(122), Gravity.CENTER))
            addView(icon, FrameLayout.LayoutParams(dp(98), dp(98), Gravity.CENTER))
        }
        root.addView(orb, LinearLayout.LayoutParams(dp(144), dp(144)))
        val words = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
        val heading = TextView(activity).apply {
            text = "Meeting alarm"; textSize = 32f; typeface = Typeface.DEFAULT_BOLD; gravity = Gravity.CENTER
            setTextColor(ink); setPadding(0, dp(18), 0, dp(8)); isAccessibilityHeading = true
        }
        val time = TextView(activity).apply {
            text = "Your meeting starts soon"
            textSize = 19f; gravity = Gravity.CENTER; setTextColor(soft); setPadding(0, 0, 0, dp(30))
        }
        timeText = time
        words.addView(heading); words.addView(time); root.addView(words)
        fun button(label: String, primary: Boolean, act: () -> Unit) = Button(activity).apply {
            text = label; isAllCaps = false; textSize = 18f; typeface = Typeface.DEFAULT_BOLD
            setTextColor(if (primary) bg else ink); stateListAnimator = null
            background = if (primary) bulb(COLOR, 99) else bulb(Color.TRANSPARENT, 99, soft)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(58)).apply { topMargin = dp(12) }
            setOnClickListener { act() }
        }
        root.addView(button("Dismiss alarm", true, ::stop))
        linkButtons = listOf(MeetingReminders.Action.JOIN to "Join", MeetingReminders.Action.COPY to "Copy link").map { (action, label) ->
            button(label, false) { validate(card.copy(action = action)) { useLink(action, it) } }.also {
                it.visibility = View.GONE
                root.addView(it)
            }
        }
        activity.setContentView(ScrollView(activity).apply { isFillViewport = true; setBackgroundColor(bg); addView(root) })
        shown = true
        updateDetails(info)
        root.postDelayed({ if (!closed) activity.finish() }, info.remaining)

        if (!ValueAnimator.areAnimatorsEnabled()) return
        orb.scaleX = .72f; orb.scaleY = .72f; orb.alpha = 0f
        orb.animate().scaleX(1f).scaleY(1f).alpha(1f).setDuration(510).setInterpolator(OvershootInterpolator(.85f)).start()
        words.alpha = 0f; words.translationY = dp(10).toFloat()
        words.animate().alpha(1f).translationY(0f).setStartDelay(90).setDuration(360).setInterpolator(DecelerateInterpolator()).start()
        breath = ObjectAnimator.ofFloat(halo, View.ALPHA, .35f, .9f).apply {
            startDelay = 510; duration = 920; repeatCount = ValueAnimator.INFINITE; repeatMode = ValueAnimator.REVERSE; start()
        }
    }

    private fun stop() {
        MeetingReminders.cancelNotice(app, card)
        Work.post { MeetingReminders.dismiss(app, card) }
        activity.finish()
    }
    fun dispose() {
        closed = true
        redact()
        if (watchingScreen) { activity.unregisterReceiver(screen); watchingScreen = false }
        breath?.cancel()
    }
}
