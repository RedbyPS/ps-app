#!/bin/bash
# The phrase of "Are you sure" across the new name. Small and silent: compiles two files, opens nothing.   bash tests/ays-phrase-test.sh
set -euo pipefail; cd "$(dirname "$0")/.."; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
cp tests/ays-phrase-test.swift "$T/main.swift"; swiftc Sources/AysPhrase.swift "$T/main.swift" -o "$T/t"; "$T/t" "$PWD"
