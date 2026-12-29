#!/bin/bash
# Master 1.88 Gate 2 round 2 (Astra, review procedure): tests/fixture-emails-test.sh runs release/audit.py, which looks for
# secret values and private notes under the home folder (Claude's configuration, the phone signing folder, the private
# notes, the background videos) and next to itself (signing/). That test must never open any of them: its audit child
# runs with a home, a notes file and a copy of the audit of its own. Here it runs under a made up home with canary files
# in those places and a python3 that logs every path it opens or lists (an audit hook); no real file is read.
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
REAL_PY="$(command -v python3)"
F="$T/fake-home"   # stands in for the person's home folder
for p in ".ps-secrets/.drop-secret" ".ps-gos-signing/keystore.properties" \
         "Projects/web/ps-notes-private.json" "Library/Application Support/PS/backgrounds/canary.json"; do
  mkdir -p "$(dirname "$F/$p")"; printf 'CANARY-r2-not-to-be-read\n' > "$F/$p"
done
mkdir -p "$T/shim"
cat > "$T/shim/python3" <<'SH'
#!/bin/bash
# python3 -I <script> <args...>: the same, with every open and listing written to $OPEN_LOG
[ "$1" = "-I" ] && shift
exec "$REAL_PY" -I -c '
import os, sys, runpy
log = open(os.environ["OPEN_LOG"], "a")
def hook(ev, a):
    if ev in ("open", "os.listdir", "os.scandir") and a and isinstance(a[0], (str, bytes)):
        log.write(os.path.abspath(os.fsdecode(a[0])) + "\n"); log.flush()
sys.argv = sys.argv[1:]
sys.addaudithook(hook)
runpy.run_path(sys.argv[0], run_name="__main__")' "$@"
SH
chmod +x "$T/shim/python3"
: > "$T/opens.log"
OUT="$(HOME="$F" PATH="$T/shim:$PATH" REAL_PY="$REAL_PY" OPEN_LOG="$T/opens.log" bash "$HERE/tests/fixture-emails-test.sh" 2>&1)"; st=$?
pass=0; fail=0; ok() { if eval "$2"; then pass=$((pass+1)); echo "ok - $1"; else fail=$((fail+1)); echo "FAIL - $1"; fi; }
ok "the fixture test still passes" '[ $st -eq 0 ] && grep -q "4/4 passed" <<<"$OUT"'
ok "its audit child ran (and was watched)" '[ -s "$T/opens.log" ]'
ok "nothing under the home folder is opened or listed" '! grep -qF "$F/" "$T/opens.log"'
ok "nothing in the tree's signing folder is opened" '! grep -qF "$HERE/signing/" "$T/opens.log"'
ok "no canary reaches the output" '! grep -q CANARY <<<"$OUT"'
[ $fail -eq 0 ] || { echo "# opened:"; grep -F -e "$F/" -e "$HERE/signing/" "$T/opens.log" | sort -u | sed "s|$F|<home>|; s|$HERE|<tree>|"; }
echo "$pass/$((pass+fail)) passed"
[ $fail -eq 0 ]
