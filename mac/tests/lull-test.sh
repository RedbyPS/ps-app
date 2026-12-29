#!/bin/bash
# Unit tests for Master 1.88 Lullaby on a Mac (Sources/LullCore.swift, the Lullaby part of Sources/AlarmOutputLease.swift)
# and, with the restart helper's own engine (Helper/RebootCore.swift, compiled as shipped), proof that a Lullaby sleep
# never makes the helper restart sooner than the person's own setting would, never while unlocked, never in Before First
# Unlock. No real output, power source, assertion, helper or Sentry mode is touched: safe while someone uses the Mac.
# PS_LULL_TS (optional): the page's src/core/lullaby.ts; its numbers and (with node) its rules' answers are compared.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
TS="${PS_LULL_TS:-$HERE/../web/src/core/lullaby.ts}"
if [ -f "$TS" ] && command -v node >/dev/null; then
  cat > "$OUT/ts.mjs" <<'JS'
const L = await import(process.argv[2]);
const H = 3600000, M = 60000, T0 = 1800000000000, rows = [];
for (const t of [0, 10, 60, 720, 1080, 4320]) for (const s of [1, 25, 600, 700, 1000, 4000, 4500]) for (const f of [10, 44, 45, 46, 300, 3000]) {
  const now = T0 + s * 7, until = now + s * M, first = now + f * M + 13000;
  const a = L.adjustedWake([{ start: first }], now);
  rows.push({ t, now, until, restart: L.restartMinutes(t, now, until), first, adjusted: a === null ? "none" : a });
}
console.log(JSON.stringify(rows));
JS
  node --experimental-strip-types --no-warnings "$OUT/ts.mjs" "$TS" > "$OUT/ts.json"
  export PS_LULL_TS="$TS" PS_LULL_TS_OUT="$OUT/ts.json"
fi
cp "$HERE/tests/lull-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/LullCore.swift" "$HERE/Sources/AlarmOutputLease.swift" "$HERE/Helper/RebootCore.swift" "$OUT/main.swift" -o "$OUT/lull-test"
PS_MAC_DIR="$HERE" "$OUT/lull-test"
