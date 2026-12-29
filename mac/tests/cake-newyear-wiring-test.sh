#!/bin/bash
# The New Year scene on the Mac: it only ever takes the snow's place, one switch, one mark, one page made from the snow's, silent, every step
# bounded, and the island's moment keeps quiet when it should. Reads the sources only. NY_WEB=<the web tree> also checks the shared code.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; cd "$HERE"; n=0; bad=0
check() { n=$((n + 1)); if eval "$1"; then echo "ok - $2"; else bad=$((bad + 1)); echo "FAIL - $2"; fi; }
has() { check "grep -qF -- \"\$(cat <<'X'
$2
X
)\" $1" "$3"; }
part() { sed -n "/^\/\* $1:begin \*\/\$/,/^\/\* $1:end \*\/\$/p" "$2" | sed '1d;$d'; }
has Sources/NewYearCake.swift 'picked == .snow && year != .none ? .newYear : picked' "only ever in the snow's place"
has Sources/Cake.swift 'newYear = picked == .snow ? NewYear.shared.start(replay: replay) : .none' "asked only where the snow would play, so no mark is taken for nothing"
has Sources/Cake.swift 'if newYear == .full, !newYearShown { NewYear.shared.unseen() }' "a scene that never came on screen gives the mark back"
has Sources/Cake.swift 'playBoot(app: app, on: true, atStartup: false, replay: true)' "a replay from Settings changes no mark"
has Sources/NewYearMarks.swift 'guard exists else { return .none }' "without the switch: nothing"
has Sources/NewYear.swift 'guard marks.exists, !watching, marks.store != nil else { return }' "without the switch: no timer either, and none in a test copy"
check "awk '/func start\\(replay/{f=1} f&&/store\\?.set/{s=NR} f&&/return scene/{r=NR; f=0} END{exit !(s && r && s<r)}' Sources/NewYearMarks.swift" "the mark is written before the scene is shown"
for w in 'Protected.front' 'Mic.inUse' 'isRecording == true' 'IslandAwayCore.current' 'PrivateHold.shared.on' 'DND.shared.mutes("island")' 'IslandIntroCore.blocked' 'MacState.locked()' 'IslandQueue.shared.activeId'; do has Sources/NewYear.swift "$w" "the island keeps quiet: $w"; done
check "sed -n '/func newYear(_ words/,/^  }/p' Sources/SetupIsland.swift | grep -q . && ! sed -n '/func newYear(_ words/,/^  }/p' Sources/SetupIsland.swift | grep -qiE 'play\\(|chime|Sfx|sound'" "the moment on the island is silent"
has build.sh 'cp "$HERE/ui/newyear.html" "$APP/Contents/Resources/"' "the page is bundled"
has build.sh '[ "${NEW_YEAR_TRY:-0}" != 1 ] ||' "the way to try it early is only in a build that asks for it"
check "[ \"\$(part scene ui/newyear.html | shasum)\" = \"\$(part scene ui/snow.html | shasum)\" ]" "the player is the snow's own"
if [ -f "${NY_WEB:-/none}/src/boot/newyear-scene.js" ]; then
  check "[ \"\$(part newyear ui/newyear.html | shasum)\" = \"\$(shasum < \"$NY_WEB/src/boot/newyear-scene.js\")\" ]" "the drawing is the web app's own, byte for byte"
  check "t=\$(mktemp -d); mkdir \"\$t/ui\" \"\$t/tools\"; cp ui/snow.html \"\$t/ui/\"; cp tools/newyear-page.mjs \"\$t/tools/\"; node \"\$t/tools/newyear-page.mjs\" \"$NY_WEB/src/boot\" && cmp -s \"\$t/ui/newyear.html\" ui/newyear.html; r=\$?; rm -rf \"\$t\"; [ \$r = 0 ]" "the page is what its tool makes from today's snow page"
else echo "skip - the web tree (set NY_WEB)"; fi
check "[ \"\$(grep -c 'Happy New Year' ui/newyear.html)\" = 1 ] && ! sed -n '/<body>/,\$p' ui/newyear.html | grep -E '>[^<]*(Master|Master|2027|2\\.0)[^<]*<'" "its only words are Happy New Year"
check "! grep -qiE 'sfx|audio|fetch\\(|XMLHttp|WebSocket|https?:' ui/newyear.html" "silent, and nothing from the network"
check "perl -CSD -ne 'exit 1 if /[\\x{2013}\\x{2014}]/' ui/newyear.html Sources/NewYear.swift Sources/NewYearCore.swift Sources/NewYearMarks.swift Sources/NewYearCake.swift tests/newyear-cases.tsv tests/newyear-test.swift tests/cake-newyear-wiring-test.sh tools/newyear-page.mjs" "no em or en dashes"
echo; echo "$((n - bad))/$n passed"; [ "$bad" = 0 ]
