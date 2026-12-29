#!/bin/bash
# Frame proofs for the Master 1.90 audio editor (tests/audio-editor-frames.swift), drawn OFFSCREEN only: an NSHostingView that is never put
# in a window, its picture taken with cacheDisplay. No window, no screen, no sound, Master never started. A short synthetic take is written
# to a temporary folder for its waveform and removed after. Usage: bash tests/audio-editor-frames.sh <out folder>
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
lift() {   # lift <file> <first line of the type>: that type, up to its closing brace at the margin
  local got
  got="$(awk -v start="$2" 'index($0, start) == 1 { on = 1 } on { print } on && /^}/ { exit }' "$HERE/$1")"
  [ -n "$got" ] || { echo "FAIL - could not find \"$2\" in $1"; exit 1; }
  printf '%s\n\n' "$got" >> "$OUT/lifted.swift"
}
printf 'import AppKit\nimport AVFoundation\nimport SwiftUI\nimport UniformTypeIdentifiers\n\n' > "$OUT/lifted.swift"
for t in "final class AEEditorModel: ObservableObject {" "struct AEEditorView: View {" "struct AEPill: ButtonStyle {" "struct AEWaveView: View {" "struct AEMiniView: View {"; do
  lift Sources/AudioEditorPanel.swift "$t"
done
cp "$HERE/tests/audio-editor-frames.swift" "$OUT/main.swift"
swiftc -O -target arm64-apple-macos13 "$HERE/Sources/AudioEditCore.swift" "$HERE/Sources/AudioEditEngine.swift" "$OUT/lifted.swift" "$OUT/main.swift" -o "$OUT/audio-editor-frames" 2>&1 | grep -E 'error' || true
mkdir -p "$OUT/take"
"$OUT/audio-editor-frames" "${1:?give an out folder}" "$OUT/take"
