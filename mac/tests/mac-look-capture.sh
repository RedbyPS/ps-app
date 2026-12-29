#!/bin/bash
# The Dynamic Island in both Mac designs (2.00), drawn off screen into PNG files by a small test program (never the app).
#   bash tests/mac-look-capture.sh <out dir> <cache dir> <tree> [old|new ...]
# <tree>: this one, or an older one (8751118) for the before pictures. <cache dir> keeps the compiled pieces, one per tree.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"; B="$2"; SRC="$3"; shift 3
mkdir -p "$OUT" "$B"
cut=$(grep -n "^// Second Computer's Keychain items" "$SRC/Sources/main.swift" | head -1 | cut -d: -f1)
{ head -n $((cut - 1)) "$SRC/Sources/main.swift"; cat "$HERE/tests/mac-look-capture.swift"; } > "$B/main.next"
cmp -s "$B/main.next" "$B/main.swift" || cp "$B/main.next" "$B/main.swift"
srcs=(); for f in "$SRC"/Sources/*.swift; do [ "$(basename "$f")" = main.swift ] || srcs+=("$f"); done
srcs+=("$SRC/Helper/RebootXPC.swift" "$B/main.swift")
node -e 'const [b,...f]=process.argv.slice(1),p=require("path"),o={"":{"swift-dependencies":b+"/all.swiftdeps"}};for(const x of f){const n=b+"/"+p.basename(x,".swift");o[x]={object:n+".o","swift-dependencies":n+".swiftdeps"}}require("fs").writeFileSync(b+"/map.json",JSON.stringify(o))' "$B" "${srcs[@]}"
flag=(); [ -f "$SRC/Sources/MacLookIsland.swift" ] && flag=(-D MACLOOK)
swiftc -Onone -incremental -j "${CAP_JOBS:-3}" -module-name MasterCapture -output-file-map "$B/map.json" -target arm64-apple-macos13 ${flag[@]+"${flag[@]}"} "${srcs[@]}" -o "$B/capture" 2> "$B/swiftc.log" || { grep -n "error:" "$B/swiftc.log"; exit 1; }
for t in "$@"; do PS_SELFTEST=1 "$B/capture" "$OUT" "$t"; done
