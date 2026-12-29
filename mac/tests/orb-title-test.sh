#!/bin/bash
# Master 1.90 the Dynamic Orb's chat names (Sources/OrbitFeedCore.swift: OrbitFeedCore.title and OrbBook.apply). The real hook
# script runs in a temp home with made up events; OrbBook is fed those drops and hand made ones. Fictional chats only: the
# real ~/.claude, ~/.codex and ~/Library/PS are never touched, no window opens, nothing is sent, no PS_SELFTEST.
# `BEFORE=<the OrbitFeedCore.swift before the fix> bash tests/orb-title-test.sh cause` builds the same fixtures against it
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/orb-title-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
CORE="$HERE/Sources/OrbitFeedCore.swift"; FLAG="-D FIXED"
if [ "${1:-}" = cause ]; then CORE="${BEFORE:?set BEFORE to the OrbitFeedCore.swift before the fix}"; FLAG=""; fi
swiftc -Onone $FLAG -target arm64-apple-macos13 "$HERE/Sources/AiDoneCore.swift" "$CORE" "$OUT/main.swift" -o "$OUT/orb-title-test"
"$OUT/orb-title-test"
[ "${1:-}" = cause ] && exit 0
# Source checks: the names are never logged, and the fallback uses only the chat's start (no id, path or words).
C="$HERE/Sources/OrbitFeedCore.swift"
fail() { echo "$1=FAIL"; exit 1; }
! awk '/static func title\(custom:/{on=1} on{print} on&&/^  }$/{exit}' "$C" | grep -qE "masterLog|print\(|sessionId" || fail title-no-log-no-id
echo "title-no-log-no-id=ok"
grep -q 'if !d.title.isEmpty && d.at >= recs\[i\].titleAt { recs\[i\].customTitle = d.title; recs\[i\].titleAt = d.at }' "$C" || fail empty-never-blanks
echo "empty-never-blanks=ok"
! grep -q 'd.event == "SessionStart" || d.event == "UserPromptSubmit" || d.event == "Stop" { recs\[i\].customTitle' "$C" || fail old-blanking-gone
echo "old-blanking-gone=ok"
