#!/bin/bash
# The wider list of websites (Sources/SiteListCore.swift, not switched on), with made up names. No network, no window, the app is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
# The pack as tools/site-pack.py makes it, from made up names in the three ways public lists are written.
printf '# a list\n0.0.0.0 blue-lamp.example\n||night.velvet.test^\nwww.xn--bcher-kva.example\npictures.blue-lamp.example\nmaple.shops.test\nshops.test\nnot a host!\n192.168.0.1\n' > "$OUT/list.txt"
printf 'maple.shops.test\n' > "$OUT/never.txt"
said="$(python3 "$HERE/tools/site-pack.py" "$OUT/list.txt" "$OUT/never.txt" "$OUT/made.msl" 20261224)"
echo "$said"; case "$said" in *"2 taken out by never.txt, 1 covered by a shorter one, 3 packed"*) echo "ok - the tool drops what must never be hit, and what lies above it";; *) echo "FAIL - the tool"; exit 1;; esac
cp "$HERE/tests/sitelist-test.swift" "$OUT/main.swift"
swiftc -O -target arm64-apple-macos13 "$HERE/Sources/SiteListCore.swift" "$OUT/main.swift" -o "$OUT/t"
"$OUT/t" "$OUT/made.msl"
# Not switched on: no other source file names it.
if grep -lE "\bSite(List|Pack|Hit|Address|Apps)\b" "$HERE"/Sources/*.swift | grep -v "/SiteListCore.swift$"; then echo "FAIL - the list is used by the app already"; exit 1; else echo "ok - no other file of the app uses it"; fi
