package com.cincee.ps.gos

/**
 * Master 1.89 (gospush, the developer: notifications late and in batches, sometimes none for 4 hours): the one time question about
 * battery optimisation. GrapheneOS has no Google push, so Master app keeps its own quiet connection (LiveLink.kt). Without
 * the exception GrapheneOS still lets that connection look only now and then while the phone sleeps (LivePace: every 10
 * minutes); with it the connection is held and a card comes within seconds. GrapheneOS's own advice for apps like this
 * is a foreground service plus this optional exception (v189/gospush/RESEARCH.md).
 *
 * The card explains in plain words and opens GrapheneOS's own question ("Let app always run in background?", Deny or
 * Allow). It shows ONCE: the first time the vault is open with Instant notifications and Background checks on and no
 * exception yet. Whatever the person answers, and also when they close it with Back, it never comes again; the row in
 * Phone settings stays. With Background checks or Instant notifications off it does not show at all (nothing to gain).
 * No Android calls here, so a unit test runs it (BatteryHelpTest); MainActivity.askBattery draws it.
 */
object BatteryHelp {
    const val TITLE = "Notifications on time"
    const val OPEN = "Continue"
    const val LATER = "Not now"
    const val MESSAGE = "GrapheneOS puts apps to sleep to save battery. That can make Master tell you about a new client email or message late, sometimes hours late.\n\n" +
        "Let Master run in the background and they come within seconds, also while your phone sleeps. Master keeps one small, quiet connection open for this. It uses a little more battery.\n\n" +
        "Tap Continue, then Allow. You can change it later in Settings, Apps, Master, App battery usage."

    /**
     * Show the card now? liveOn and backgroundOn: the two switches the live link needs. exempt: Master app is already
     * excluded. asked: the card was shown before. unlocked: the vault is open (never over the sign in). islandOwed: the
     * island's own first time card has not been shown yet; it goes first, this one waits for a later open.
     */
    fun show(liveOn: Boolean, backgroundOn: Boolean, exempt: Boolean, asked: Boolean, unlocked: Boolean, islandOwed: Boolean): Boolean =
        liveOn && backgroundOn && !exempt && !asked && unlocked && !islandOwed
}
