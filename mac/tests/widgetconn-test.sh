#!/bin/bash
# Unit tests for the Claude widget connector's Mac side (Master 1.91): Sources/WidgetConnCore.swift and WidgetConnSocket.swift,
# with a real Unix socket in a scratch folder (removed afterwards), and source checks that the AI task API's 127.0.0.1
# listener and key are untouched. No network, no Keychain, no Master, no page, nothing outside the scratch folder.
# Then the stdio shim (tools/ps-widget-mcp.mjs) against a stand-in socket, when node is there.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"   # the scratch folder; the socket path in it stays under 104 bytes
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/widgetconn-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/WidgetConnCore.swift" "$HERE/Sources/WidgetConnSocket.swift" "$OUT/main.swift" -o "$OUT/widgetconn-test"
for f in Sources/WidgetConn.swift Sources/WidgetConnCore.swift Sources/WidgetConnSocket.swift Sources/TaskApi.swift Sources/TaskApiCore.swift Sources/main.swift; do
  printf '\n//@@FILE %s\n' "$f"; cat "$HERE/$f"
done > "$OUT/sources.txt"
mkdir -p "$OUT/s"
"$OUT/widgetconn-test" "$OUT/sources.txt" "$OUT/s"
# The task API's two files are exactly as on the 1.91 integration head (when that branch is here).
if git -C "$HERE" rev-parse -q --verify rel/v191-vogel-mac >/dev/null; then
  git -C "$HERE" diff --quiet rel/v191-vogel-mac -- Sources/TaskApi.swift Sources/TaskApiCore.swift && echo "OK - TaskApi.swift and TaskApiCore.swift unchanged from rel/v191-vogel-mac"
fi
if command -v node >/dev/null; then node "$HERE/tests/widget-stdio-test.mjs"; fi
