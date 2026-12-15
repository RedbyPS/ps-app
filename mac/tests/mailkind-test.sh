#!/bin/bash
# Unit tests for the human or automated email check (Sources/MailKindCore.swift, PS 1.89): the engine table, the bridge
# messages, the question and the answer, and a whole run with stubbed models (first answer wins, time limits, the rules
# when nothing answers, a client's email never leaving the Mac). No real model, no API, no Keychain, no program, no
# window, no sound. Fictional senders and mail only.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/mailkind-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/AssistCore.swift" "$HERE/Sources/AssistProvidersCore.swift" "$HERE/Sources/AssistIslandCore.swift" "$HERE/Sources/MailKindCore.swift" "$OUT/main.swift" -o "$OUT/mailkind-test"
"$OUT/mailkind-test"
