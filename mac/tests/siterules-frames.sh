#!/bin/bash
# Pictures of the website rules' card, and that its time line does not jump: siterules-frames.sh <folder>. Drawn off screen, no window comes up,
# no sound, the app is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; mkdir -p "$1"; OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/siterules-frames.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/SiteRulesCore.swift" "$HERE/Sources/SiteRulesView.swift" "$OUT/main.swift" -o "$OUT/t"
"$OUT/t" "$1"
