#!/bin/bash
# 1.93 Grace round 3: this Mac's own release (build.sh) and the running Master's answer. Reads files only: build.sh is
# never run, nothing is built, installed or signalled. The answer script runs on fixture files in a temporary folder.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d "${TMPDIR:-/tmp}/master-local-install.XXXXXX")"
trap 'rm -rf "$T"' EXIT
fails=0; n=0
ok() { n=$((n + 1)); if eval "$2"; then echo "ok    $1"; else echo "FAIL  $1"; fails=$((fails + 1)); fi; }
printf '%s' '{"ok":true,"why":"build 1 handed over","pid":1}' > "$T/yes.json"
printf '%s' '{"ok":false,"why":"a page could not prove its changes are saved"}' > "$T/no.json"
printf '%s' '{"ok":"true"}' > "$T/string.json"
printf '%s' '{"ok":1}' > "$T/one.json"
printf '%s' '{"why":"x"}' > "$T/nokey.json"
printf '%s' 'not json' > "$T/garbage.json"
ans() { bash "$HERE/tools/local-install-answer.sh" "$T/$1"; }

ok "ok:true (a JSON boolean) is the only yes"          '[ "$(ans yes.json)" = ok ]'
ok "an explicit ok:false ends the run"                  '[ "$(ans no.json)" = refused ]'
ok "the string \"true\" is not a yes"                   '[ "$(ans string.json)" = refused ]'
ok "1 is not a yes"                                     '[ "$(ans one.json)" = refused ]'
ok "no ok key is not a yes"                             '[ "$(ans nokey.json)" = refused ]'
ok "an unreadable answer is not a yes"                  '[ "$(ans garbage.json)" = refused ]'
ok "no answer file (a time out) is not a yes"           '[ "$(ans none.json)" = refused ]'

B="$HERE/build.sh"
BR="$(awk '/pstool" notify com.cincee.ps.installLocal/,/^  if \[ "\$handed" != 1 \]; then/' "$B")"
ok "build.sh decides with the answer script"            'grep -q "tools/local-install-answer.sh" <<<"$BR"'
ok "a refusal, a time out or an unknown answer exits"   'grep -A3 "^    else" <<<"$BR" | grep -q "exit 1"'
ok "no old way install message remains"                 '! grep -q "installing the old way" "$B"'
ok "it waits long enough for the guarded steps (2 min)" 'grep -q "seq 1 600" <<<"$BR"'
LEG="$(awk '/^  if \[ "\$handed" != 1 \]; then/,/^  fi$/' "$B")"
ok "the old way never replaces a Master still running"   'awk "/did not quit/{a=NR} /mv \"\\\$INSTALLED\"/{b=NR} END{exit !(a && b && a < b)}" <<<"$LEG"'
ok "install-web.sh is reached only after a handoff or the old way" 'awk "/exit 1/{e=NR} /install-web.sh/{w=NR} END{exit !(e && w && e < w)}" <<<"$(sed -n "/pstool\" notify/,/bash \"\$HERE\/install-web.sh\"/p" "$B")"'

U="$HERE/Sources/Updater.swift"
LOCAL="$(awk '/private func installLocalRequest\(\)/,/^}$/' "$U")"
ok "the responder says ok only on the handoff"          'grep -q "onHandoff = { answer(true" <<<"$LOCAL" && ! grep -q "afterWeb: { answer(true" <<<"$LOCAL"'
HELP="$(awk '/func launchHelper\(/,/func handoffCommitted\(/' "$U" | sed '$d')"
ok "the handoff is checked before the quit may go on"   'awk "/UpdateHandoffCheck.problem/{c=NR} /done\(true\)/{d=NR} END{exit !(c && d && c < d)}" <<<"$HELP"'
ok "launchHelper never answers the local caller"        '! grep -q "onHandoff" <<<"$HELP"'
ok "the local ok comes only from handoffCommitted"      'grep -q "func handoffCommitted()" "$U" && grep -q "committed: { Updater.shared.handoffCommitted() }" "$HERE/Sources/main.swift"'
ok "a partial put back never says Nothing was changed"  'grep -q "UpdateStopWords.sub(why, partial: partial)" "$U" && ! grep -q "Nothing was changed.\")" "$U"'
ok "the journal write throws there (try, not try?)"     'grep -q "let written = try j.write()" <<<"$HELP"'
ok "a journal is marked for putting back before it is written" 'awk "/undo.journalWritten = true/{m=NR} /try j.write\(\)/{w=NR} END{exit !(m && w && m < w)}" <<<"$HELP"'
ok "UpdateJournal.write throws"                         'grep -q "func write(_ url: URL = UpdatePaths.journal) throws -> Data" "$HERE/Sources/UpdateCore.swift"'
ok "undo goes through UpdateUndoRunner (nothing silently ignored)" 'grep -q "UpdateUndoRunner.run(plan" "$U" && ! grep -q "try? FileManager.default.removeItem(at: UpdatePaths.journal)" "$U"'
ok "a helper that ignores SIGTERM is killed, and reported if it still runs" 'grep -q "kill(h.processIdentifier, SIGKILL)" "$U" && grep -q "return !h.isRunning" "$U"'

# Closeout (native review round 3): the real decision branch of build.sh, run against fictional files with every
# install, launch and process action stubbed (nothing is installed, opened, moved or signalled).
H="$T/here"; mkdir -p "$H/tools" "$H/build" "$T/Installed.app/Contents/Resources"
cp "$HERE/tools/local-install-answer.sh" "$HERE/tools/local-install-journal.sh" "$H/tools/"
touch "$T/Installed.app/Contents/Resources/update.html"
printf '#!/bin/bash\necho web-install >> "%s/log"\n' "$T" > "$H/install-web.sh"
printf '#!/bin/bash\ncp "%s/fixture-result.json" "%s/support/local-result.json"; cp "%s/fixture-journal.json" "%s/support/journal.json" 2>/dev/null; exit 0\n' "$T" "$T" "$T" "$T" > "$H/build/pstool"
chmod +x "$H/build/pstool"
SNIP="$(awk '/^  if \[ "\$\{PS_DIRECT_INSTALL:-\}" = 1 \]; then/,/^  echo "Installed \$INSTALLED \(build \$BUILD\)"/' "$B")"
ok "the decision branch was found in build.sh"          '[ -n "$SNIP" ] && grep -q "local-install-journal.sh" <<<"$SNIP"'
cat > "$T/run.sh" <<RUN
#!/bin/bash
set -uo pipefail
swiftc() { :; }; osascript() { echo osascript >> "$T/log"; }; pgrep() { return 0; }
ditto() { echo ditto >> "$T/log"; }; open() { echo open >> "$T/log"; }; mv() { echo mv >> "$T/log"; }; sleep() { :; }
HERE="$H"; INSTALLED="$T/Installed.app"; APP="$T/New.app"; WEB="$T/web"; BUILD=2612200101; SUPPORT="$T/support"; handed=0
PS_LOCAL_JOURNAL_TRIES=3
$SNIP
RUN
F="$T/fx"; mkdir -p "$F"
printf '%s' '{"ok":true,"why":"handed over","pid":1}' > "$F/yes"
printf '%s' '{"ok":false}' > "$F/no"
printf '%s' '{"ok":"true"}' > "$F/strtrue"
printf '%s' '{"phase":"ok","to":2612200101}' > "$F/j-ok"
printf '%s' '{"phase":"rolledBack","to":2612200101}' > "$F/j-rolledback"
printf '%s' '{"phase":"failed","to":2612200101}' > "$F/j-failed"
printf '%s' '{"phase":"swapped","to":2612200101}' > "$F/j-swapped"
printf '%s' '{"phase":"healthy","to":2612200101}' > "$F/j-healthy"
printf '%s' '{"phase":"ok","to":2612190000}' > "$F/j-other"
run_case() {   # result fixture, journal fixture (or none): prints "exit=<n>,web=<0|1>,installed=<0|1>"
  rm -rf "$T/support" "$T/log" "$T/fixture-journal.json"; mkdir -p "$T/support"
  cp "$F/$1" "$T/fixture-result.json"
  [ "$2" = none ] || cp "$F/$2" "$T/fixture-journal.json"
  out="$(bash "$T/run.sh" 2>&1)"; code=$?
  web=0; grep -q web-install "$T/log" 2>/dev/null && web=1
  inst=0; grep -q "^Installed " <<<"$out" && inst=1
  cat "$T/log" >> "$T/alllog" 2>/dev/null
  echo "exit=$code,web=$web,installed=$inst"
}
ok "true, then the journal says ok for this build: web install and Installed" '[ "$(run_case yes j-ok)" = "exit=0,web=1,installed=1" ]'
ok "true, then rolledBack: failure, no web install, no Installed"     '[ "$(run_case yes j-rolledback)" = "exit=1,web=0,installed=0" ]'
ok "true, then failed: failure, no web install, no Installed"         '[ "$(run_case yes j-failed)" = "exit=1,web=0,installed=0" ]'
ok "true, then unconfirmed (still swapped): failure, nothing more"    '[ "$(run_case yes j-swapped)" = "exit=1,web=0,installed=0" ]'
ok "true, then unconfirmed (healthy, not ok): failure, nothing more"  '[ "$(run_case yes j-healthy)" = "exit=1,web=0,installed=0" ]'
ok "true, then no journal at all: failure, nothing more"             '[ "$(run_case yes none)" = "exit=1,web=0,installed=0" ]'
ok "true, then ok for ANOTHER build: failure, nothing more"           '[ "$(run_case yes j-other)" = "exit=1,web=0,installed=0" ]'
ok "false: failure before anything"                                   '[ "$(run_case no none)" = "exit=1,web=0,installed=0" ]'
ok "the string true: failure before anything"                         '[ "$(run_case strtrue none)" = "exit=1,web=0,installed=0" ]'
ok "no old way step ran in any case (no quit, move or copy)"          '[ -f "$T/alllog" ] && ! grep -q "osascript\|^mv\|ditto" "$T/alllog"'
ok "the web install ran exactly once, only for the confirmed build"   '[ "$(grep -c web-install "$T/alllog")" = 1 ]'

echo "$((n - fails)) passed, $fails failed"
exit $([ "$fails" = 0 ] && echo 0 || echo 1)
