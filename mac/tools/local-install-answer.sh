#!/bin/bash
# 1.93 Grace round 3: the running Master's answer to a local install request (build.sh). Prints "ok" only when the file
# holds a JSON object whose "ok" is the boolean true; anything else (false, a string, a number, no key, no file, not
# JSON) prints "refused". The caller treats "refused" as the end of its run.
#   bash tools/local-install-answer.sh <local-result.json>
f="${1:-}"
if [ -n "$f" ] && [ -f "$f" ] && [ "$(/usr/bin/plutil -type ok "$f" 2>/dev/null)" = bool ] \
   && [ "$(/usr/bin/plutil -extract ok raw -o - "$f" 2>/dev/null)" = true ]; then echo ok; else echo refused; fi
