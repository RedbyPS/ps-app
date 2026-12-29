#!/bin/bash
# Unit tests for the Dynamic Orb's feed (Sources/OrbitFeedCore.swift, Master 1.88): the hook script run for real with made
# up events, the state machine, the installer on made up settings, the launch fallback's quoting and History's search.
# Temp folders only: the real ~/.claude, ~/.codex and ~/Library/PS are never touched, no window opens, nothing is sent,
# no Apple event goes to any app. Safe while someone uses the Mac.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/orbit-feed-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/AiDoneCore.swift" "$HERE/Sources/OrbitFeedCore.swift" "$OUT/main.swift" -o "$OUT/orbit-feed-test"
"$OUT/orbit-feed-test"
# Source checks. The pure part stays pure, and the one place a chat's words are read never logs or writes them.
C="$HERE/Sources/OrbitFeedCore.swift"; F="$HERE/Sources/OrbitFeed.swift"
fail() { echo "$1=FAIL"; exit 1; }
! grep -nE '^import (Cocoa|AppKit)' "$C" >/dev/null || fail core-is-pure
echo "core-is-pure=ok"
# OrbitSearchCore: no log call, no print, no file write, no network, no UserDefaults
awk '/^enum OrbitSearchCore/{on=1} on{print}' "$C" > "$OUT/search.swift"
[ -s "$OUT/search.swift" ] || fail search-core-found
! grep -nE 'masterLog|NSLog|print\(|os_log|Logger\(|\.write\(|createFile|FileHandle\(forWriting|UserDefaults|URLSession|NSPasteboard' "$OUT/search.swift" >/dev/null || fail search-writes-and-logs-nothing
echo "search-writes-and-logs-nothing=ok"
# the script reads nothing but the named fields: every plutil extraction in it is one of these
want="agent_id cwd hook_event_name notification_type reason session_id session_title source thread-id tool_name type"
got="$(awk '/static func hookScript/{on=1} on&&/"""#/{exit} on{print}' "$C" | grep -oE 'get [a-z_-]+' | awk '{print $2}' | sort -u | tr '\n' ' ' | sed 's/ $//')"
[ "$got" = "$want" ] || { echo "the script reads: $got"; fail script-reads-only-named-fields; }
echo "script-reads-only-named-fields=ok"
if [ -f "$F" ]; then
  # no log line in the feed carries a chat's name, a folder, a search or a snippet: only fixed words and counts
  ! grep -nE 'masterLog\(.*\\\((q|query|title|snippet|cwd|folder|text|name|hit|chat)' "$F" >/dev/null || fail feed-logs-no-names
  echo "feed-logs-no-names=ok"
  # search never runs while 1Password or Signal is in front, and the keyboard tap's counter checks it first
  grep -q 'guard !Protected.front' "$F" || fail feed-protected
  echo "feed-protected=ok"
  # Gate 2 (Astra 5): 1Password or Signal forward, the orb off, Master stopping and the hooks taken down each cancel every click
  # at work, and every app brought forward goes through the one checked step
  grep -q 'if Protected.front { cancelJobs();' "$F" && grep -q 'if !on { cancelJobs();' "$F" && [ "$(grep -c '^    cancelJobs()$' "$F")" = "2" ] || fail feed-cancels-clicks
  # round 2 finding 9: no activate script at all; the one native activation runs in the main block that checks the click
  [ "$(grep -c 'fx.activate(' "$F")" = "1" ] && ! grep -qE 'activateScript|to activate' "$F" "$C" || fail feed-one-checked-activate
  echo "feed-cancels-clicks=ok"
fi
# no em or en dashes anywhere in this stream's files (their UTF-8 bytes, so any grep can look)
dashes() { LC_ALL=C grep -n -e "$(printf '\342\200\223')" -e "$(printf '\342\200\224')" "$@"; }
printf 'a \342\200\224 b\n' > "$OUT/planted.txt"
dashes "$OUT/planted.txt" >/dev/null || fail dash-check-works
! dashes "$C" "$HERE/tests/orbit-feed-test.swift" "$HERE/tests/orbit-feed-test.sh" $( [ -f "$F" ] && echo "$F" ) >/dev/null || fail no-dashes
echo "no-dashes=ok"
# Q10 (1.88 orbfix): the permission text macOS shows is the proposed one, in the developer's later wording rule (the CLI app, never
# Terminal; the developer sees it at Gate 1)
want="Lets the AirPods button hand play, pause and volume back to Spotify or Music, and lets the Dynamic Orb bring a chat's tab in the CLI app forward or launch a closed chat in the CLI app. Only when you click."
[ "$(plutil -extract NSAppleEventsUsageDescription raw "$HERE/Info.plist")" = "$want" ] || fail q10-terminal-text
echo "q10-terminal-text=ok"
# Q11 (1.88 orbfix): nothing in Master turns the Orca plugin route on. The switch key is only ever READ (string(forKey:)),
# never set, and no other file names it.
SRC="$HERE/Sources"
[ "$(grep -rl 'orbit.orcaPlugin' "$SRC" | xargs -n1 basename | sort -u | tr '\n' ' ')" = "OrbitFeedCore.swift " ] || fail q11-key-named-once
! grep -rnE 'set\([^)]*OrbitOrcaPlugin\.switchKey|setValue\([^)]*OrbitOrcaPlugin\.switchKey|OrbitOrcaPlugin\.approvalToken' "$SRC" | grep -v 'OrbitFeedCore.swift' >/dev/null || fail q11-nothing-sets-it
[ "$(grep -rn 'OrbitOrcaPlugin.switchKey' "$SRC" | grep -v 'OrbitFeedCore.swift' | grep -c 'string(forKey: OrbitOrcaPlugin.switchKey)')" = "$(grep -rn 'OrbitOrcaPlugin.switchKey' "$SRC" | grep -vc 'OrbitFeedCore.swift')" ] || fail q11-only-read
grep -q 'if orcaPlugin { try? OrbitOrcaPlugin.write(paths) } else { OrbitOrcaPlugin.remove(paths) }' "$SRC/OrbitFeed.swift" || fail q11-written-only-when-on
echo "q11-off-by-default=ok"
