#!/bin/bash
# Master 1.88: the phone's version.json (scripts/release.sh step 5) keeps all nine approved lines, and an earlier version
# with nine lines stays in its history (it used to be dropped at more than six). Runs only the note writer from
# release.sh, with fictional values; nothing is built, signed or sent.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
PROG="$(awk '/^node -e .const \[code,name,keyword,apk,sha,size,cert,notes,hist,by,shared,channel\]/{on=1} on{print} on&&/^  "\$CODE"/{exit}' "$HERE/scripts/release.sh" | sed -e '1s/^node -e .//' -e '/^  "\$CODE"/d' | sed -e '$ s/'"'"' \\$//')"
[ -n "$PROG" ] || { echo "release-notes: FAIL (note writer not found in release.sh)"; exit 1; }
NINE="$(printf 'Line %s.\n' 1 2 3 4 5 6 7 8 9)"
HIST='[{"version":"1.87","keyword":"T","notes":["1.","2.","3.","4.","5.","6.","7.","8.","9."]}]'
OUT="$(node -e "$PROG" 107 V1.88 Test ps-gos-1.88.apk 00 1 cert "$NINE" "$HIST" red true red)" || { echo "release-notes: FAIL (writer exit)"; exit 1; }
GOT="$(node -e 'const o=JSON.parse(process.argv[1]);process.stdout.write(o.notes.split("\n").length+","+(o.history||[]).map(h=>h.notes.length))' "$OUT")"
[ "$GOT" = "9,9" ] && echo "release-notes: all ok" || { echo "release-notes: FAIL (got $GOT, want 9,9)"; exit 1; }
