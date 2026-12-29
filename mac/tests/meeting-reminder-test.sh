#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
scratch=$(mktemp -d)
trap 'rm -r "$scratch"' EXIT
swiftc Sources/MeetingReminderCore.swift Sources/AlarmOutputLease.swift tests/meeting-reminder-test.swift -o "$scratch/test"
"$scratch/test"

# The native player and phone relay are unavailable in the fake backend test.
# Check that the real controller gates both on the scoped output and player result.
awk '
  /private func startPreparedRing/ { start = 1 }
  /private func failedAlarm/ { start = 0; fallback = 1 }
  /private func markAlarms/ { fallback = 0 }
  start && /AlarmOutputLease.shared.acquireIdleMeeting/ { acquire = NR }
  start && /guard output == \.ready, player\.play\(\), player\.isPlaying else/ { playback = NR }
  start && /self.failedAlarm\(current, plan: latest\)/ { retry = NR }
  start && /self.markAlarms\(current/ { mark = NR }
  start && /self.send\("meetingReminderFired"/ { fire = NR }
  fallback && /mark\(\.alarmUnavailable/ { unavailable = NR }
  fallback && /mark\(\.alarm,/ { exit 1 }
  END {
    if (!acquire || !(acquire < playback && playback < retry && retry < mark && mark < fire) || !unavailable) {
      print "FAIL: confirmed playback must precede marking and relaying a meeting alarm"
      exit 1
    }
    print "Route-to-fire source check passed"
  }
' Sources/MeetingReminders.swift

# Master 1.90 Builder B: a phone dismissal reaching the Mac closes what is up and stops its own audio, or keeps it from
# ever being raised. The controller needs AppKit and audio, so its wiring is checked in the source.
src=Sources/MeetingReminders.swift
main=Sources/main.swift
need() { grep -qF -- "$2" "$1" || { echo "FAIL: $3"; exit 1; }; }
body() { awk -v from="$2" -v to="$3" 'index($0, from) { on = 1 } on && index($0, to) && !index($0, from) { exit } on' "$1"; }
need "$main" 'case "meetingReminderDismiss" where message.webView === main && message.frameInfo.isMainFrame && meetingBridgeUnlocked:' "dismissals come only from the unlocked main page"
need "$main" 'MeetingReminders.shared.remoteDismiss(msg)' "the bridge hands dismissals to the controller"
need "$main" 'if justUnlocked {' "unlock is observed"
need "$main" 'sendToMain(#"{"type":"meetingReminderReady","version":1}"#)' "unlock and page ready ask the page to re-send plan and dismissals"
remote=$(body "$src" "func remoteDismiss" "private func applyDismiss")
echo "$remote" | grep -qF 'Rules.dismissEvent(message, plan: plan, now: now)' || { echo "FAIL: remote dismissals are matched by account, id and start"; exit 1; }
echo "$remote" | grep -qF 'applyDismiss(event, account: plan.account)' || { echo "FAIL: a remote dismissal applies like a local one"; exit 1; }
echo "$remote" | grep -qF 'evaluate()' || { echo "FAIL: a remote dismissal re-evaluates the card at once"; exit 1; }
apply=$(body "$src" "private func applyDismiss" "private func present")
for line in 'mark(.dismissed, event: event, account: account)' 'if ring?.key == event.key { stopRing() }' \
            'if idleCard?.key == event.key { idleCard = nil }' 'if chime?.key == event.key { stopChime() }' 'attempts[event.key] = nil'; do
  echo "$apply" | grep -qF -- "$line" || { echo "FAIL: applyDismiss lost: $line"; exit 1; }
done
stop=$(body "$src" "private func stopRing" "private func beginChime")
echo "$stop" | grep -qF 'current.player?.stop()' && echo "$stop" | grep -qF 'AlarmOutputLease.shared.release(token)' || { echo "FAIL: stopping the ring stops its own player and output"; exit 1; }
eval=$(body "$src" "private func evaluate()" "private func schedule(")
echo "$eval" | grep -qF 'let events = plan.events.filter { $0.end > now && !has(.dismissed, event: $0, account: plan.account) }' || { echo "FAIL: dismissed occurrences are dropped before ringing or showing"; exit 1; }
first=$(echo "$eval" | grep -nF 'let events = plan.events.filter' | cut -d: -f1)
for later in 'let early = events.filter' 'let near = screenLocked ? [] : events.filter' 'card.hide()'; do
  at=$(echo "$eval" | grep -nF -- "$later" | tail -1 | cut -d: -f1)
  [ -n "$at" ] && [ "$at" -gt "$first" ] || { echo "FAIL: '$later' must come after the dismissed filter"; exit 1; }
done
ring=$(body "$src" "private func startPreparedRing" "private func failedAlarm")
check=$(echo "$ring" | grep -nF '!self.has(.dismissed, event: current, account: latest.account) else {' | cut -d: -f1)
play=$(echo "$ring" | grep -nF 'guard output == .ready, player.play(), player.isPlaying else {' | cut -d: -f1)
[ -n "$check" ] && [ -n "$play" ] && [ "$check" -lt "$play" ] || { echo "FAIL: a dismissal landing while the output is acquired stops the ring before it plays"; exit 1; }
need "$src" 'private lazy var marks = test ? [:] : defaults.dictionary(forKey: marksKey) as? [String: Double] ?? [:]' "dismissed marks are read back after a restart"
need "$src" 'if !test { defaults.set(marks, forKey: marksKey) }' "dismissed marks are kept on disk (replay after restart or relock)"
need "$src" 'marks[digest(mark, event, account)] = max(event.end, event.start + Rules.activeLead)' "a mark lasts until the meeting ends"
need "$src" 'let components = [mark.rawValue, account, event.key.id, String(event.start)]' "a mark is per account, occurrence id and start"
need "$src" 'startNotBefore = received + 120' "a fresh plan waits for its already synced dismissals"
clear=$(body "$src" "  func clear() {" "func contextChanged")
echo "$clear" | grep -qF 'marks' && { echo "FAIL: clear() must keep dismissed marks"; exit 1; }
echo "Phone dismissal source checks passed"

# Master 1.90 C (Jan's missed alarm): the controller uses the 1.90 idle rule, once per occurrence, with privacy safe logs.
src=Sources/MeetingReminders.swift
need "$src" 'let handled = { (e: Event) in [Mark.alarm, .alarmUnavailable, .headsUp, .dismissed].contains { self.has($0, event: e, account: plan.account) } }' "once per occurrence: rang, unavailable, heads-up shown or dismissed"
need "$src" 'let event = Rules.idleCandidate(events, plan: plan, now: now, idleSeconds: idle, handled: handled) {' "the idle alarm starts through the pure candidate rule"
need "$src" 'guard Rules.planFresh(received: received, now: now) else {' "a stale plan rings nothing"
need "$src" 'guard let decidedAt = ring?.decidedAt, decidedAt <= deadline, !privateOrProtected, !sleeping, audioAllowed, now < event.start,' "the ring is judged at the moment it was chosen"
need "$src" 'Rules.idleEligible(current, plan: latest, now: decidedAt, idleSeconds: idle) else {' "input after the choice stops the ring before it plays"
need "$src" 'guard !self.has(.headsUp, event: current, account: latest.account),' "no idle ring once the heads-up showed"
need "$src" 'let reached = events.compactMap { handled($0) ? nil : Rules.idleReachedAt($0, plan: plan, now: now, idleSeconds: idle) }' "the timer wakes when the threshold will be reached"
need "$src" 'if audioAllowed, !justRang { beginChime(first, level: plan.volume) }' "no heads-up chime right after this meeting's idle alarm"
need "$src" 'if latest.linkedPhoneAlarm, Rules.relays(current, plan: latest, at: playingAt) {' "only an alarm near the lead is relayed"
need "$src" 'let held = privateOrProtected || sleeping || plan.alertHeld(at: now) || DND.shared.mutes("meetings")' "private mode, sleep and Do Not Disturb still hold everything"
need "$src" 'private var privateOrProtected: Bool { Protected.front || PrivateHold.shared.on || plan?.privateMode == true }' "private mode comes from the plan"
need "$src" 'return plan.sound && plan.volume > 0 && !plan.soundHeld(at: now) && !DND.shared.mutesMeetingSound' "sound gates unchanged (Lullaby sound hold included)"
need "$src" 'private func log(_ line: String) { if !test && !Protected.front { masterLog("Master meeting: \(line)") } }' "D2 log lines go to the Master log only, and none while 1Password or Signal is in front (Gate 2 round 3 finding 2)"
# D2: no title, calendar, attendee, link, account or occurrence id in any log line.
bad=$(grep -nE '(^|[^a-zA-Z])(log|note)\(' "$src" | grep -vE 'private func (log|note)' | grep -E '\.title|\.id\b|key\.id|\.link|account|calendar|attend' || true)
[ -z "$bad" ] || { echo "FAIL: a meeting log line names private data: $bad"; exit 1; }
[ "$(grep -cE '(^|[^a-zA-Z])note\(' "$src")" -ge 7 ] || { echo "FAIL: the reasons are logged"; exit 1; }
win=Sources/MeetingReminderWindow.swift
grep -qF 'Text(MeetingReminderRules.minutesLeftText(start: data.selected.start, now: context.date.timeIntervalSince1970 * 1000))' "$win" || { echo "FAIL: the idle card counts the real minutes left"; exit 1; }
grep -qF 'Text(MeetingReminderRules.inactiveText(minutes))' "$win" || { echo "FAIL: the idle card says the Mac was inactive"; exit 1; }
echo "Idle alarm source checks passed"
