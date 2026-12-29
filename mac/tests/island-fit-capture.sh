#!/bin/bash
# Offline frame captures of the open Dynamic Island (Master 1.88 islandfit): the island's own SwiftUI views drawn into PNG files
# by a small test executable (tests/island-fit-capture.swift appended to Sources/main.swift cut before its launch code).
# No window is shown, the app never runs, no network, nothing of the developer's is read. Takes the shared build lock.
#   bash tests/island-fit-capture.sh <out dir> <tag> [<ps-mac tree to build, default this one>]
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUTDIR="$1"; TAG="$2"; SRC="${3:-$HERE}"
mkdir -p "$OUTDIR"
B="$(mktemp -d)"
until mkdir /tmp/ps-build.lock 2>/dev/null; do echo "waiting for the build lock"; sleep 20; done
trap 'rmdir /tmp/ps-build.lock 2>/dev/null || true; rm -rf "$B"' EXIT
cut=$(grep -n "^// Second Computer's Keychain items" "$SRC/Sources/main.swift" | head -1 | cut -d: -f1)
head -n $((cut - 1)) "$SRC/Sources/main.swift" > "$B/main.swift"
cat "$HERE/tests/island-fit-capture.swift" >> "$B/main.swift"
srcs=(); for f in "$SRC"/Sources/*.swift; do [ "$(basename "$f")" = main.swift ] || srcs+=("$f"); done
swiftc -Onone -target arm64-apple-macos13 "${srcs[@]}" "$SRC/Helper/RebootXPC.swift" "$B/main.swift" -o "$B/island-capture"
rmdir /tmp/ps-build.lock; trap 'rm -rf "$B"' EXIT
PS_SELFTEST=1 "$B/island-capture" "$OUTDIR" "$TAG"
