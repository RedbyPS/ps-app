#!/bin/bash
# Unit tests for the meeting end check (Sources/ScreenRecEndCheckCore.swift, Master 1.90). Pure values, the real SRController with a fake
# capture and the real island queue core: nothing records, no window opens, no sound plays.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/screenrec-endcheck-test.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/ScreenRecCore.swift" "$HERE/Sources/Protected.swift" "$HERE/Sources/ScreenRecIslandCore.swift" "$HERE/Sources/ScreenRecMeetingCore.swift" "$HERE/Sources/IslandQueueCore.swift" "$HERE/Sources/ScreenRecEndCheckCore.swift" "$OUT/main.swift" -o "$OUT/screenrec-endcheck-test"
"$OUT/screenrec-endcheck-test"
rm -rf "$OUT"

# ---------- wiring: the entry points (source checks, the app itself is never launched) ----------
S="$HERE/Sources"; W=0; F=0
# Branch scoped checks run only on this feature's own branch (d6c242e plus its commits, no merges); in a merged tree they pass as skipped.
alone() { git -C "$HERE" cat-file -e d6c242e 2>/dev/null && git -C "$HERE" merge-base --is-ancestor d6c242e HEAD && [ -z "$(git -C "$HERE" rev-list --merges d6c242e..HEAD)" ]; }
check() { W=$((W+1)); if eval "$2"; then echo "ok - wiring: $1"; else echo "FAIL - wiring: $1"; F=$((F+1)); fi; }
check "Island.swift: the plan line where page state arrives" '[ "$(grep -c "ScreenRecEndCheck.shared.planSeen(s.meets)" "$S/Island.swift")" = 1 ]'
check "Island.swift: the Edit last recording line beside the recorder item" '[ "$(grep -c "AudioEditHub.shared.addMenuItem(menu, t)" "$S/Island.swift")" = 1 ]'
check "Island.swift: only those two lines were added here" '! alone || [ "$(git -C "$HERE" diff d6c242e -- Sources/Island.swift | grep -c "^[+-][^+-]")" = 2 ]'
check "deliberate stops are marked: orb panel, controls card, island menu, page button, end card Yes" \
  '[ "$(grep -c "SRStopIntent.mark" "$S/ScreenRecIsland.swift")" = 3 ] && grep -q "case \"stop\": SRStopIntent.mark(controller.snapshot.fileName); controller.stop()" "$S/ScreenRec.swift" && grep -q "run.markDeliberate = { SRStopIntent.mark(\$0) }" "$S/ScreenRecEndCheck.swift"'
check "automatic stops are never marked (Test recording, writer failure, disk stop, perf, gate)" \
  '! awk "/private func runTest\(\)/,/^  }/" "$S/ScreenRec.swift" | grep -q SRStopIntent && ! grep -q SRStopIntent "$S/ScreenRecIslandCore.swift" && ! grep -q SRStopIntent "$S/ScreenRecCore.swift"'
check "the end check never stops by itself: its only stop is SREndAct.stop" '! grep -q "controller.stop" "$S/ScreenRecEndCheck.swift" && [ "$(grep -c "controller.stop()" "$S/ScreenRecEndCheckCore.swift")" = 1 ]'
check "the end card times out in the glue (Toast.swift and the recorder router untouched)" 'grep -q "Timer.scheduledTimer(withTimeInterval: SREndWords.life" "$S/ScreenRecEndCheck.swift" && grep -q "static let normalLife: TimeInterval = 30$" "$S/ScreenRecIslandCore.swift" && grep -q "case SRCards.askId: return 120; case SRCards.perfId: return 60; default: return 300 }$" "$S/ScreenRecIslandCore.swift"'
check "the end card is checked again just before it is drawn" 'grep -q "c.id == SREndWords.cardId, !ScreenRecEndCheck.shared.mayShow()" "$S/ScreenRecIsland.swift"'
check "the editor opens only from the saved moment" '[ "$(grep -c "AudioEditHub.shared.saved(" "$S/ScreenRecIsland.swift")" = 1 ] && grep -q "if case .saved(let f) = m" "$S/ScreenRecIsland.swift"'
check "playing stops when a recording starts" 'grep -q "AudioEditHub.shared.recorderChanged(s)" "$S/ScreenRecIsland.swift" && grep -q "s == .starting || s == .recording { editor?.model.stopPlayback() }" "$S/AudioEditorPanel.swift"'
check "Save uses macOS's own Save dialog only" 'grep -q "NSSavePanel()" "$S/AudioEditorPanel.swift" && ! grep -q "NSOpenPanel\|fileImporter" "$S/AudioEditorPanel.swift"'
check "the engine never writes the original: the writer only ever gets the file inside the export's own workspace" '[ "$(grep -c "AVAssetWriter(outputURL:" "$S/AudioEditEngine.swift")" = 1 ] && grep -q "AVAssetWriter(outputURL: own.file" "$S/AudioEditEngine.swift" && grep -q "let own = try AEWork(beside: dest, env: env)" "$S/AudioEditEngine.swift"'
check "Gate 2 round 4 finding 5: the export removes nothing by name (no removeItem, no cancelWriting); its folder is made by mkdtemp" '! grep -v "^ *//" "$S/AudioEditEngine.swift" | grep -q "removeItem\|cancelWriting" && grep -q "mkdtemp(" "$S/AudioEditEngine.swift" && grep -q "if fd >= 0, isOurs { unlinkat(fd, AEWork.fileName, 0) }" "$S/AudioEditEngine.swift"'
check "Gate 2 round 4 recheck: the workspace is macOS's own new folder outside the chosen one (refused otherwise)" \
  'grep -q "FileManager.default.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: folder, create: true)" "$S/AudioEditEngine.swift" && grep -q "guard outside else { cleanUp(); throw AEError.failed(.other(\"workspace\")) }" "$S/AudioEditEngine.swift"'
check "Gate 2 round 4 recheck 2: the install is a no-replace clone of the checked open file, and nothing at the destination is renamed, moved or removed after" \
  'grep -q "let e = env.publishNoReplace(rfd, destFd, destName)" "$S/AudioEditEngine.swift" && grep -q "fclonefileat(src, toDir, name, 0) == 0 ? 0 : errno" "$S/AudioEditEngine.swift" && ! grep -v "^ *//" "$S/AudioEditEngine.swift" | grep -q "renamex_np(\|renameatx_np(\|renameat(\|rename(" && [ "$(grep -v "^ *//" "$S/AudioEditEngine.swift" | grep -c "destFd, destName")" = 1 ] && grep -q "if e == EEXIST { throw AEError.failed(.exists) }" "$S/AudioEditEngine.swift"'
check "capture names untouched: beginMeetingStart, startOrigin, countIn, the SRMeetingCards line" 'grep -q "func beginMeetingStart(name: String, key: String, choice: SRAskChoice) -> Next" "$S/ScreenRecIslandCore.swift" && grep -q "var startOrigin: SRStartOrigin?" "$S/ScreenRecIslandCore.swift" && grep -q "^  func countIn(_ n: Int) {" "$S/ScreenRecIsland.swift"'
check "no new MeetingReminders, MiddleClick, TimelineReminder change" '! alone || git -C "$HERE" diff --quiet d6c242e -- Sources/MeetingReminders.swift Sources/MeetingReminderCore.swift $(cd "$HERE" && ls Sources/MiddleClick*.swift Sources/TimelineReminder*.swift 2>/dev/null)'
check "queue facts in the test match the source where those files exist (Orb choice normal, done low, reminders high)" \
  '{ [ ! -f "$S/OrbChoice.swift" ] || grep -q "kind: \"orbChoice\", priority: .normal" "$S/OrbChoice.swift"; } && grep -q "case \"reminders\", \"helper\", \"tabblocked\", \"meeting-reminder\": return .high" "$S/IslandColumn.swift" && grep -q "default: return .low" "$S/IslandColumn.swift" && grep -q "kind: \"screenrec\", priority: .normal" "$S/ScreenRecIsland.swift"'
check "new words have no dashes" '! grep -nP "[\x{2013}\x{2014}]" "$S/ScreenRecEndCheckCore.swift" "$S/ScreenRecEndCheck.swift" "$S/AudioEditCore.swift" "$S/AudioEditEngine.swift" "$S/AudioEditorPanel.swift" >/dev/null'
# Gate 2 round 2: the production lines the test's section 8 stands for
check "the recorder's observer reaches the end check synchronously (ScreenRec onChange, ScreenRecIsland, the glue, SREndRun)" \
  'grep -q "self?.push(); ScreenRecIsland.shared.recorderChanged()" "$S/ScreenRec.swift" && grep -q "b.recorderChanged()" "$S/ScreenRecIsland.swift" && grep -q "ScreenRecEndCheck.shared.recorderChanged(); AudioEditHub.shared.recorderChanged(s)" "$S/ScreenRecIsland.swift" && grep -q "^    run.recorderChanged()$" "$S/ScreenRecEndCheck.swift"'
check "Yes: the core decides and is finished before the stop (no access to the core open across the recorder)" \
  '! grep -rq "SREndAct.yes(" "$S" && grep -q "guard let take = SREndAct.decideYes(&core, key: k, current: cur) else { return false }" "$S/ScreenRecEndCheckCore.swift" && grep -q "return SREndAct.stop(take, controller: b.controller, markDeliberate: markDeliberate)" "$S/ScreenRecEndCheckCore.swift" && ! grep -q "var core" "$S/ScreenRecEndCheck.swift"'
check "the bridge as the test replays it: Toast keeps ids to 40 and actions to 20, main.swift routes sr: ids, the end card goes straight to the end check" \
  'grep -q "onAction?(String(id.prefix(40)), String(action.prefix(20)))" "$S/Toast.swift" && grep -q "return \[\"id\": String(i.prefix(20)), \"label\": String(l.prefix(24))\]" "$S/Toast.swift" && grep -q "if id.hasPrefix(\"sr:\") { ScreenRecIsland.shared.cardAction(id, action); return }" "$S/main.swift" && grep -q "if id == SREndWords.cardId { ScreenRecEndCheck.shared.action(action); return }" "$S/ScreenRecIsland.swift" && grep -q "func action(_ action: String) { run.cardAction(action) }" "$S/ScreenRecEndCheck.swift"'
echo "$((W-F)) of $W wiring checks pass"
[ "$F" = 0 ]
