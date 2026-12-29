#!/bin/bash
# 1.93 Grace closeout: after the running Master took a local build (build.sh), the update journal's final word. Prints
# "ok" only when the journal's phase is the string "ok" AND its "to" is the intended build (the new app started and the
# helper confirmed it). Otherwise prints why not: rolledBack, failed, unconfirmed (still swapped or healthy, or no
# readable journal) or another build. The caller treats anything but "ok" as a failure: no web install, no "Installed".
#   bash tools/local-install-journal.sh <journal.json> <intended build>
f="${1:-}"; want="${2:-}"
[ -n "$f" ] && [ -f "$f" ] || { echo unconfirmed; exit 0; }
phase="$(/usr/bin/plutil -extract phase raw -o - "$f" 2>/dev/null)"
to="$(/usr/bin/plutil -extract to raw -o - "$f" 2>/dev/null)"
case "$phase" in
  ok) if [ -n "$want" ] && [ "$to" = "$want" ]; then echo ok; else echo "another build"; fi ;;
  rolledBack) echo rolledBack ;;
  failed) echo failed ;;
  *) echo unconfirmed ;;
esac
