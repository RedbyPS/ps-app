#!/bin/bash
# Website rules (2.00): the rule, the words, the choices and the place, with made up titles, a made up clock and a made up app in front.
# No window opens, no title is read, no sound plays, the app is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
# The title matching is the app's own, cut out of AreYouSure.swift as it stands there.
python3 - "$HERE/Sources/AreYouSure.swift" > "$OUT/Match.swift" <<'P'
import sys
s = open(sys.argv[1], encoding="utf-8").read()
def cut(a, b): i = s.index(a); return s[i:s.index(b, i)]
print("import Foundation\nenum Match {")
print(cut("  static let browsers = [", "  static let meetingApps"))
print(cut("  static func isBrowser(", "\n\n"))
print(cut("  private static let separators", "  /// A Google Meet call"))
print("}")
P
cp "$HERE/tests/siterules-test.swift" "$OUT/main.swift"
swiftc -O -target arm64-apple-macos13 "$HERE/Sources/SiteRulesCore.swift" "$OUT/Match.swift" "$OUT/main.swift" -o "$OUT/t"
"$OUT/t"
