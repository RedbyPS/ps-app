#!/bin/bash
# Master 1.90 packaging audit for the in process Force Touch middle click (source level; builds nothing, signs nothing,
# installs nothing). build.sh must no longer build, copy or sign the old helper app or read a middle click source
# folder; Info.plist must carry the in process marker that Jan's watcher and the export checks read; signing keeps
# its no --deep rule and its strict verify. With PS_APP=<path to a built PS.app> it also checks that app.
#   bash tests/middleclick-inproc-package-test.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
B="$HERE/build.sh"
fails=0
ok() { if eval "$2"; then echo "ok    $1"; else echo "FAIL  $1"; fails=$((fails + 1)); fi; }

ok "build.sh never names the old helper app"            '! grep -q "PS Middle Click" "$B"'
ok "build.sh reads no middle-click folder"               '! grep -qE "middle-click|PS_MIDDLECLICK_DIR|MCDIR" "$B"'
ok "build.sh makes no LoginItems folder"                 '! grep -q "LoginItems" "$B"'
ok "build.sh runs no other build.sh for a helper"        '! grep -qE "build\.sh\" helper|build\.sh helper" "$B"'
ok "Info.plist: PSMiddleClickInProcess is true"          '[ "$(plutil -extract PSMiddleClickInProcess raw -o - "$HERE/Info.plist" 2>/dev/null)" = true ]'
ok "build.sh copies that Info.plist into the app"        'grep -q "cp \"\$HERE/Info.plist\" \"\$APP/Contents/Info.plist\"" "$B"'
ok "build.sh never deletes or rewrites the marker"       '! grep -q "PSMiddleClickInProcess" <(grep -E "PlistBuddy|plutil" "$B")'
# Signing: Master itself is signed without --deep (both paths), then verified strictly and deeply.
CODE="$(sed 's/#.*//' "$B")"   # the commands without their comments
ok "Master signed without --deep (keychain path)"            'grep -E "codesign .*--identifier com.cincee.ps \"\\\$APP\"" <<<"$CODE" | grep -v -- "--deep" | grep -q -- "--keychain"'
ok "Master signed without --deep (ad hoc path)"              'grep -E "codesign --force --sign - --identifier com.cincee.ps \"\\\$APP\"" <<<"$CODE" | grep -v -- "--deep" | grep -q .'
ok "no codesign --force --deep anywhere"                 '! grep -E "codesign[^#]*--force[^#]*--deep|codesign[^#]*--deep[^#]*--force" "$B" | grep -q .'
ok "strict deep verify still runs"                       'grep -q "codesign --verify --strict --deep \"\$APP\"" "$B"'
# The sources: no helper is launched, registered or asked for; the helper sources are gone.
ok "no Sources file registers a login item for it"       '! grep -lE "loginItem\(identifier: [^)]*\)\.register|\.register\(\)" "$HERE"/Sources/MiddleClick*.swift | grep -q .'
ok "the heal core and its test are retired"              '[ ! -e "$HERE/Sources/MiddleClickHealCore.swift" ] && [ ! -e "$HERE/tests/middleclick-heal-test.sh" ]'
ok "no Sources file opens the old helper app"            '! grep -n "Library/LoginItems/PS Middle Click.app\")" "$HERE"/Sources/*.swift | grep -v "fileExists\|selfCheck\|let helper = " | grep -q .'

if [ -n "${PS_APP:-}" ]; then
  ok "built app: no LoginItems/PS Middle Click.app"      '[ ! -e "$PS_APP/Contents/Library/LoginItems/PS Middle Click.app" ]'
  ok "built app: marker true"                            '[ "$(plutil -extract PSMiddleClickInProcess raw -o - "$PS_APP/Contents/Info.plist" 2>/dev/null)" = true ]'
  ok "built app: signature verifies strictly and deeply" 'codesign --verify --strict --deep "$PS_APP" 2>/dev/null'
fi

[ "$fails" = 0 ] && echo "ALL OK" || echo "$fails FAILED"
exit $([ "$fails" = 0 ] && echo 0 || echo 1)
