#!/bin/bash
# Website rules (2.00), the wiring: the app's own engine (SiteRulesEngine.swift) and the card's own steps (SiteRulesFlow) on a made up Mac, and
# source checks on the lines that join them to the app. No window opens, no title is read, no sound plays, the app is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
# What the engine asks of the app's other files, cut out of them as it stands there.
python3 - "$HERE/Sources" > "$OUT/Cut.swift" <<'P'
import sys
def cut(f, a, b): s = open(f"{sys.argv[1]}/{f}", encoding="utf-8").read(); i = s.index(a); return s[i:s.index(b, i)]
A = "AreYouSure.swift"
print("import Foundation\nenum AreYouSure {")
print(cut(A, "  static let browsers = [", "  static func isBrowser("))
print(cut(A, "  static func isBrowser(", "\n\n"))
print(cut(A, "  private static let separators", "  /// What he types, compared"))
print("}\nenum Protected {")
print(cut("Protected.swift", "  static func matches(_ bundleId: String?) -> Bool {", "  static func matches(_ app: NSRunningApplication?)"))
print("}")
P
cp "$HERE/tests/siterules-wiring-test.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/SiteRulesCore.swift" "$HERE/Sources/SiteRulesEngine.swift" "$OUT/Cut.swift" "$OUT/main.swift" -o "$OUT/t"
[ -z "${KEEP:-}" ] || cp "$OUT/t" "$KEEP"   # for siterules-mutants.py
"$OUT/t" "$HERE"
