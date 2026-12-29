#!/bin/bash
# Record Audio and Record Video beside Join (Master 1.90). Unit tests of the pure rule and the brain's start path with a fake controller, fake
# permissions and a fake capture (nothing records, no permission is asked, no window opens, no sound plays), then source wiring checks.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/screenrec-meeting-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/ScreenRecCore.swift" "$HERE/Sources/Protected.swift" "$HERE/Sources/ScreenRecIslandCore.swift" \
  "$HERE/Sources/IslandQueueCore.swift" "$HERE/Sources/ScreenRecMeetingCore.swift" "$OUT/main.swift" -o "$OUT/screenrec-meeting-test"
"$OUT/screenrec-meeting-test"

# ---- source wiring ----
n=0; bad=0
check() { n=$((n+1)); if eval "$2"; then echo "ok - $1"; else bad=$((bad+1)); echo "FAIL - $1"; fi; }
S="$HERE/Sources"
# the body of a Swift function: from its declaration to the next line that starts a declaration at the same indent
body() { awk -v start="$2" 'index($0, start) == 1 { on = 1; print; next } on && /^  (func|private func|var|static|@|\/\/\/|private var|let)/ { exit } on { print }' "$1"; }
row="$(body "$S/Island.swift" '  func meetRow(_ mode: String, _ mt: TMeet) -> some View {')"
big="$(body "$S/IslandTimers.swift" '  private func meetBig(_ mt: TMeet) -> some View {')"
calls="$(grep -n 'recordMeeting(' "$S"/*.swift | grep -v 'func recordMeeting(' | grep -v '^\S*:[0-9]*:\s*///' || true)"
check "recordMeeting is called from exactly two places" '[ "$(printf "%s\n" "$calls" | grep -c .)" = 2 ]'
check "one of them is the meeting row (Island.meetRow)" 'printf "%s" "$row" | grep -q "ScreenRecIsland.shared.recordMeeting("'
check "the other is the opened meeting (IslandTimers.meetBig)" 'printf "%s" "$big" | grep -q "ScreenRecIsland.shared.recordMeeting("'
check "both calls are inside the record buttons' action" 'printf "%s\n%s" "$row" "$big" | grep "recordMeeting(" | grep -q "SRMeetingRecordButtons" && [ "$(printf "%s\n%s" "$row" "$big" | grep "recordMeeting(" | grep -c "SRMeetingRecordButtons")" = 2 ]'
for f in openLink copyMeetingLink tapBubble; do
  fb="$(body "$S/IslandTimers.swift" "  func $f(")"
  check "$f never touches the recorder" '[ -n "$fb" ] && ! printf "%s" "$fb" | grep -q "ScreenRec\|SRMeeting\|recordMeeting"'
done
check "Join and Copy Link in the meeting row still call openLink and copyMeetingLink" 'printf "%s" "$row" | grep -q "IslandTimers.shared.openLink(l)" && printf "%s" "$row" | grep -q "IslandTimers.shared.copyMeetingLink(l)"'
check "Join and Copy Link in the opened meeting still call open and copyMeetingLink" 'printf "%s" "$big" | grep -q "Button(action: { open(l) })" && printf "%s" "$big" | grep -q "IslandTimers.shared.copyMeetingLink(l)"'
for f in ScreenRecMeeting.swift ScreenRecMeetingCore.swift; do
  check "$f never asks for a permission, switches the opt in or saves settings" '! grep -nE "requestScreen|requestMic|askScreen|askMic|setEnabled|\.update\(|CGRequestScreenCaptureAccess|requestAccess|tccutil|UserDefaults" "$S/$f"'
  check "$f never posts input events or plays a sound directly" '! grep -nE "CGEvent|Sfx\.|NSSound|AVAudioPlayer" "$S/$f"'
done
check "the folder Change reuses the existing chooseFolder op (a click only)" 'printf "%s" "$big" | grep -q "ScreenRec.shared.handle(\[\"op\": \"chooseFolder\"\])"'
# Master 1.90 integration: other 1.90 features (Tab consent, Timeline widgets, middle click) edit main.swift, so the check
# pins what this feature promised: Toast.swift's and main.swift's recorder lines exactly as at c82aa29. Master 1.90 one finished chat,
# one presentation (DoneOnceCore.swift) edits Toast.swift elsewhere, so Toast is pinned by its recorder lines, not as a whole.
check "Toast.swift and main.swift's recorder lines are untouched" '[ "$(git -C "$HERE" show c82aa29:Sources/Toast.swift | grep -E "sr:|onCardGone|func retractCard")" = "$(grep -E "sr:|onCardGone|func retractCard" "$S/Toast.swift")" ] && [ "$(git -C "$HERE" show c82aa29:Sources/main.swift | grep ScreenRec)" = "$(grep ScreenRec "$S/main.swift")" ]'
check "SRWords.all is untouched" '[ "$(git -C "$HERE" show c82aa29:Sources/ScreenRecIslandCore.swift | grep "static let all: \[String\] = \[askTitle")" = "$(grep "static let all: \[String\] = \[askTitle" "$S/ScreenRecIslandCore.swift")" ]'
check "the meeting card ids route through the existing sr: prefix (main.swift)" 'grep -q "if id.hasPrefix(\"sr:\") { ScreenRecIsland.shared.cardAction(id, action); return }" "$S/main.swift"'
check "cardAction sends our ids to meetingCardAction in one line at its top" 'body "$S/ScreenRecIsland.swift" "  func cardAction(_ id: String, _ action: String) {" | sed -n 2p | grep -q "if SRMeetingCards.owns(id) { meetingCardAction(id, action); return }"'
check "countIn keeps its body (only the access level changed)" '[ "$(git -C "$HERE" show c82aa29:Sources/ScreenRecIsland.swift | awk "/private func countIn\(_ n: Int\) \{/{on=1;next} on&&/^  }/{exit} on")" = "$(awk "/^  func countIn\(_ n: Int\) \{/{on=1;next} on&&/^  }/{exit} on" "$S/ScreenRecIsland.swift")" ]'
check "today's heights stay: meetRowH 38, bigBody 62" 'grep -q "static let meetRowH: CGFloat = 38" "$S/Island.swift" && grep -q "static let bigBody: CGFloat = 62" "$S/IslandTimers.swift"'
check "the meeting row and the opened meeting size from SRMeetingLayout while the buttons show" 'printf "%s" "$row" | grep -q "IslandModel.meetRowH(record:" && printf "%s" "$big" | grep -q "IslandTimerLayout.bigBody(record:"'
check "the record buttons carry their accessibility labels from SRMeetingWords" 'grep -q ".accessibilityLabel(SRMeetingWords.axLabel(k))" "$S/ScreenRecMeeting.swift"'
check "the reminder window (10 minutes before) gets no record button" '! grep -n "recordMeeting\|SRMeetingRecordButtons" "$S/MeetingReminderWindow.swift" "$S/MeetingReminders.swift"'
# No en or em dash (UTF-8 e2 80 93, e2 80 94), by bytes with perl (macOS grep has no -P). 0: clean, 1: a dash found,
# 2: a file it cannot read or a perl error. Any outcome but 0 fails the check below; the two checks before it prove it bites.
nodash() {
  for f in "$@"; do [ -r "$f" ] || { echo "cannot read $f"; return 2; }; done
  perl -ne 'if (/\xe2\x80[\x93\x94]/) { print "$ARGV:$.: $_"; $bad = 1 } close ARGV if eof; END { $? = $bad ? 1 : 0 }' "$@" || return $?
}
cp "$S/ScreenRecMeetingCore.swift" "$OUT/planted-en.swift"; printf '// a planted \xe2\x80\x93 dash\n' >> "$OUT/planted-en.swift"
cp "$S/ScreenRecMeeting.swift" "$OUT/planted-em.swift"; printf '// a planted \xe2\x80\x94 dash\n' >> "$OUT/planted-em.swift"
check "the dash check catches a planted en dash and an em dash in temp copies" 'nodash "$OUT/planted-en.swift" > /dev/null; a=$?; nodash "$OUT/planted-em.swift" > /dev/null; b=$?; [ "$a" = 1 ] && [ "$b" = 1 ]'
check "the dash check fails on a file it cannot read" 'nodash "$OUT/not-there.swift" > /dev/null; [ $? = 2 ]'
check "no dashes in the new code comments or words" 'nodash "$S/ScreenRecMeeting.swift" "$S/ScreenRecMeetingCore.swift" "$HERE/tests/screenrec-meeting-test.swift"'
echo "$((n - bad)) of $n wiring checks pass"
[ "$bad" = 0 ]
