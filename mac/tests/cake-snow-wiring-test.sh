#!/bin/bash
# The Master release's snow scene: the page is one file with the shared drawing code in it, its pictures are bundled, it is silent, it
# comes in only on its first drawn frame, every step is bounded, and everything goes when it ends. Reads the sources only.
# SNOW_WEB=<the web tree> also checks the drawing code is the web app's own, byte for byte.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; cd "$HERE"; n=0; bad=0
check() { n=$((n + 1)); if eval "$1"; then echo "ok - $2"; else bad=$((bad + 1)); echo "FAIL - $2"; fi; }
has() { check "grep -qF -- \"\$(cat <<'X'
$2
X
)\" $1" "$3"; }
engine() { sed -n '/^\/\* scene:begin \*\/$/,/^\/\* scene:end \*\/$/p' ui/snow.html | sed '1d;$d'; }
has build.sh 'cp "$HERE/ui/snow.html" "$HERE/ui/snow-logo.webp" "$HERE/ui/snow-matte.webp" "$APP/Contents/Resources/"' "the page and its pictures are bundled"
check "[ \"\$(sips -g pixelWidth -g pixelHeight ui/snow-logo.webp | awk '/pixel/ {print \$2}' | tr '\n' ' ')\" = '1254 1254 ' ]" "the logo keeps its full 1254 x 1254"
check "engine | grep -q 'root.SnowScene = '" "the drawing code is in the page"
if [ -f "${SNOW_WEB:-/none}/src/boot/snow-scene.js" ]; then check "[ \"\$(engine | shasum)\" = \"\$(shasum < \"$SNOW_WEB/src/boot/snow-scene.js\")\" ]" "it is the web app's own code, byte for byte"; else echo "skip - the web tree (set SNOW_WEB)"; fi
has Sources/CakeCore.swift 'if isSnow(version: version) { return .snow }' "the version picks it, in the one selection"
has Sources/Cake.swift 'else if kind == .boot(.snow) { page = "snow.html" }' "it loads its own page"
has Sources/Cake.swift 'private var snowLike: Bool { kind == .boot(.snow) || kind == .boot(.newYear) }' "the snow and the New Year share one wiring"
has Sources/Cake.swift 'private var onFirstFrame: Bool { kind == .boot(.master) || snowLike }' "ordered in on the first drawn frame, like Master"
has ui/snow.html "shown: () => { post({ type: 'shown' })" "the page says when that is"
has Sources/Cake.swift 'if k == .boot(.snow) { sendSnowLogo() }' "its pictures are asked for last"
check "sed -n '/func sendSnowLogo/,/^  }/p' Sources/Cake.swift | awk '/DispatchQueue.global/{g=1} /DispatchQueue.main.async/{m=1} /Data\\(contentsOf/{ if (!g || m) bad=1 } END {exit bad || !g}'" "and read off the main thread"
has ui/snow.html "cover: r.cover, askAt: r.cover," "the app is asked as the gust can start, so the island is born then"
has ui/snow.html "clearing: mine(() => post({ type: 'exit' }))," "clicks go through from the gust on"
has Sources/Cake.swift 'o["cover"] = CakeCore.snowCoverSeconds' "the page is told how long to cover: one number, in CakeCore"
check "grep -q 'made: 2.3, clear: 1.3,' ui/snow.html && grep -q 'snowClearSeconds = 1.3' Sources/CakeCore.swift" "the page and the Mac agree on the gust"
check "! grep -qiE 'sfx|audio|\.play\(\).*sound|fetch\(|XMLHttp|WebSocket|https?:' ui/snow.html" "silent, and nothing from the network"
check "! sed -n '/<body>/,\$p' ui/snow.html | grep -v 'scene:' | grep -qE '>[^<]*(Master|Master|1\.9[0-9])[^<]*<'" "no name or version typed into the page"
has ui/snow.html "WEBGL_lose_context" "the graphics memory is given back at the end"
check "perl -CSD -ne 'exit 1 if /[\x{2013}\x{2014}]/' ui/snow.html tests/cake-snow-wiring-test.sh Sources/Cake.swift Sources/CakeCore.swift" "no em or en dashes"
echo; echo "$((n - bad))/$n passed"; [ "$bad" = 0 ]
