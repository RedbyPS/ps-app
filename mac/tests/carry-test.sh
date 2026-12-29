#!/bin/bash
# Unit tests for Master 1.88 carry187 (Sources/CarryCore.swift rules, Sources/Carry.swift with its folder, defaults and Trash
# handed in, Profile.layerName and build.sh's line writing Resources/build-layer.json). Silent: no window, no sound; it
# never lists, reads or moves anything in the real Downloads or Trash (a temporary folder and a stand in Trash only).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"; rm -f "$HOME"/Library/Preferences/ps.carry-test.*.plist' EXIT   # its own temporary defaults only
cp "$HERE/tests/carry-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/CarryCore.swift" "$HERE/Sources/Carry.swift" "$HERE/Sources/Profile.swift" \
  "$HERE/Sources/BuildRules.swift" "$OUT/main.swift" -o "$OUT/carry-test"
# build.sh's own line (the private tree branch) run on the developer's layer profile and on stand ins for other people's layers.
JS="$(node -e 'const s=require("fs").readFileSync(process.argv[1],"utf8"); const m=s.match(/node -e \x27(const f=require\("fs"\); const n=JSON\.parse[^\x27]*)\x27/); if (!m) process.exit(1); process.stdout.write(m[1])' "$HERE/build.sh")" \
  || { echo "FAIL build.sh has no line writing build-layer.json"; exit 1; }
grep -q '"$WEB/ps-layer/profile.json" "$APP/Contents/Resources/build-layer.json"' "$HERE/build.sh" || { echo "FAIL build.sh writes build-layer.json from the layer profile"; exit 1; }
grep -q 'forResource: "build-layer", withExtension: "json"' "$HERE/Sources/Profile.swift" || { echo "FAIL the app reads build-layer.json"; exit 1; }
# Master 1.89 keep189 (Astra r5 7): main.swift's carry routes carry the unlock that asked; the file is remembered only when the
# main page, in that unlock, says the import screen opened ("carry:opened"), never on the Tab list's taking it.
R="$(awk '/case "carry:look"/,/case "planTodaySaved"/' "$HERE/Sources/main.swift")"
grep -q 'if let sid = msg\["sid"\] as? String, CarryCore.validSid(sid) {' <<<"$R" && grep -q 'Carry.shared.look(sid: sid)' <<<"$R" \
  && grep -q 'case "carry:opened" where Carry.shared.enabled && message.webView === main && message.frameInfo.isMainFrame && vaultUnlocked && !selfTest:' <<<"$R" \
  && grep -q 'Carry.shared.delivered(h, sid: sid)' <<<"$R" && grep -q 'Carry.shared.done(h, sid: sid)' <<<"$R" \
  && [ "$(grep -c 'Carry.shared.delivered' <<<"$R")" = 1 ] || { echo "FAIL main.swift: the unlock travels with the offer, and only carry:opened remembers it"; exit 1; }
L="${PS_LAYER_PROFILE:-$HOME/Projects/ps/web/ps-layer/profile.json}"
[ -f "$L" ] || { L="$OUT/red-profile.json"; echo '{"schema":1,"name":"red"}' > "$L"; echo "layer-profile=stand in"; }
echo '{"schema":1,"name":"jan"}' > "$OUT/jan-profile.json"
echo '{"schema":1,"name":"Not A Name"}' > "$OUT/bad-profile.json"
node -e "$JS" "$L" "$OUT/red-layer.json"
node -e "$JS" "$OUT/jan-profile.json" "$OUT/jan-layer.json"
node -e "$JS" "$OUT/bad-profile.json" "$OUT/bad-layer.json"
"$OUT/carry-test" "$OUT/red-layer.json" "$OUT/jan-layer.json" "$OUT/bad-layer.json" "$OUT/work"
