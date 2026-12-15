#!/bin/bash
# Gate 2 round 2 finding 7: the audio editor's own privacy and protected app gate (Sources/AudioEditEngine.swift AEOpener), in both build
# profiles, with a late file inspection. Pure values: no file is read, no window opens, no sound plays. Then source checks of the wiring.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/audio-editor-gate-test.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/AudioEditCore.swift" "$HERE/Sources/AudioEditEngine.swift" "$HERE/Sources/BuildRules.swift" "$OUT/main.swift" -o "$OUT/audio-editor-gate-test"
"$OUT/audio-editor-gate-test"

S="$HERE/Sources"; W=0; F=0
check() { W=$((W+1)); if eval "$2"; then echo "ok - wiring: $1"; else echo "FAIL - wiring: $1"; F=$((F+1)); fi; }
open_fn() { awk '/  private func open\(_ url: URL, meeting: String\?, fromIsland: Bool, quietIfUnreadable: Bool\) \{/,/^  }$/' "$S/AudioEditorPanel.swift"; }
check "the editor never uses the island's build rules (no shared build exception for protected apps)" '! grep -q "IslandRules\|BuildRules" "$S/AudioEditorPanel.swift"'
check "the open after a save asks private mode and the protected front itself" 'grep -q "protectedFront: Protected.front) else { return }" "$S/AudioEditorPanel.swift" && grep -q "o.protectedFront = { Protected.front }" "$S/AudioEditorPanel.swift" && grep -q "o.privateOn = { PrivateHold.shared.on }" "$S/AudioEditorPanel.swift"'
check "every presentation goes through the opener: the one open function, the window shown only in its answer" \
  '[ "$(grep -c "w.show(fromIsland:" "$S/AudioEditorPanel.swift")" = 1 ] && open_fn | grep -q "guard opener.gateOpen else { return }" && open_fn | grep -q "opener.open(url, quietIfUnreadable: quietIfUnreadable)" && [ "$(open_fn | grep -c "opener.front { e.front() }")" = 2 ] && ! open_fn | grep -q "DispatchQueue" && [ "$(grep "[^.]open(.*fromIsland:" "$S/AudioEditorPanel.swift" | grep -vc "func open(")" = 2 ]'
check "the menu item only while the gate is open" 'grep -q "guard canEditLast, opener.gateOpen else { return }" "$S/AudioEditorPanel.swift"'
check "a closing gate cancels a waiting presentation: Protected.onChange and the private mode watcher tell the hub" \
  'awk "/Protected.onChange = \{/,/^    }$/" "$S/main.swift" | grep -q "AudioEditHub.shared.gateChanged()" && grep -q "PrivateHold.shared.watch {.*AudioEditHub.shared.gateChanged() }" "$S/ScreenRecIsland.swift"'
# Gate 2 round 3 finding 8
win_fn() { awk "/^final class AudioEditorWindow \{/,/^}$/" "$S/AudioEditorPanel.swift"; }
check "the hub hides the presented editor when the gate closes, and binds the morph's reveal to this presentation" \
  'grep -q "func gateChanged() { opener.gateChanged() }" "$S/AudioEditorPanel.swift" && open_fn | grep -q "self.opener.hideShown = { \[weak w\] in w?.hide() }" && open_fn | grep -q "w.show(fromIsland: fromIsland, mayReveal: { \[weak self\] in self?.opener.mayReveal(t) ?? false })" && grep -q "hideShown?()" "$S/AudioEditEngine.swift"'
check "the window's hide orders out the panel and the morph and keeps the model (no shutDown); the morph's end asks before revealing" \
  'win_fn | awk "/  func hide\(\) \{/,/^  }$/" | grep -q "morph?.orderOut(nil); morph?.close(); morph = nil" && win_fn | awk "/  func hide\(\) \{/,/^  }$/" | grep -q "panel?.alphaValue = 0; panel?.orderOut(nil)" && ! win_fn | awk "/  func hide\(\) \{/,/^  }$/" | grep -q "shutDown" && win_fn | grep -q "guard let self, self.morph === w, mayReveal() else { w.orderOut(nil); w.close(); return }"'
# Gate 2 round 4 finding 6
hide_fn() { win_fn | awk "/  func hide\(\) \{/,/^  }$/"; }
stop_fn() { awk "/^final class AEPlayer \{/,/^}$/" "$S/AudioEditEngine.swift" | awk "/  func stop\(\) \{/,/^  }$/"; }
check "a closing gate orders out the morph and the panel first (the morph invalidated), then silences playback" \
  '[ "$(hide_fn | grep -n "morph?.orderOut(nil); morph?.close(); morph = nil" | cut -d: -f1)" = 2 ] && [ "$(hide_fn | grep -n "panel?.alphaValue = 0; panel?.orderOut(nil)" | cut -d: -f1)" = 3 ] && [ "$(hide_fn | grep -n "model.stopPlayback()" | cut -d: -f1)" = 4 ]'
check "stopping playback never waits on the feed: its cleanup is queued there, then the node stops at once" \
  '[ "$(stop_fn | grep -c "feed.async { \[self\] in generation += 1; reader?.cancelReading(); reader = nil; output = nil; queued = 0; ended = false }")" = 1 ] && ! stop_fn | grep -q "feed.sync" && stop_fn | grep -q "node.stop(); playing = false" && grep -q "func stopPlayback() { tick?.invalidate(); tick = nil; player?.stop(); playing = false }" "$S/AudioEditorPanel.swift"'
# Gate 2 round 4 recheck finding 4
pos_fn() { awk "/^final class AEPlayer \{/,/^}$/" "$S/AudioEditEngine.swift" | awk "/  var position: Double \{/,/^  }$/"; }
check "the 50 ms position timer reads a locked snapshot, never the feed" \
  '[ -n "$(pos_fn)" ] && ! pos_fn | grep -q "feed" && pos_fn | grep -q "else { return startEdited }" && grep -q "get { startLock.lock(); defer { startLock.unlock() }; return startSnapshot }" "$S/AudioEditEngine.swift" && grep -q "self.m.setHead(self.m.originalTime(p.position))" "$S/AudioEditorPanel.swift"'
echo "$((W-F)) of $W wiring checks pass"
[ "$F" = 0 ]
