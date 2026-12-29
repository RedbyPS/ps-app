#!/bin/bash
# The New Year lock: the shared list and random clocks. Set NY_WEB to the web tree to check the list is the same file there.
set -euo pipefail
cd "$(dirname "$0")/.."; out="$(mktemp -d)"; trap 'rm -rf "$out"' EXIT
if [ -n "${NY_WEB:-}" ]; then cmp tests/newyear-cases.tsv "$NY_WEB/tests/newyear-cases.tsv" && echo "ok - the list is the web app's, byte for byte"; fi
mkdir "$out/s"; cp tests/newyear-test.swift "$out/s/main.swift"
swiftc -Onone -target arm64-apple-macos13 -o "$out/t" Sources/NewYearCore.swift Sources/NewYearMarks.swift Sources/NewYearCake.swift Sources/MacDesignCore.swift \
  Sources/HatchCore.swift Sources/IslandPlace.swift Sources/IslandStartCore.swift Sources/CakeCore.swift "$out/s/main.swift"
"$out/t" tests/newyear-cases.tsv
