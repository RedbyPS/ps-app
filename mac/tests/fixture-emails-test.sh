#!/bin/bash
# Master 1.88 (review finding 15): every email address written in Sources (each one ends up in the app's binary) passes the
# release audit's build mode, which checks shipped files strictly (release/audit.py, unchanged). A self test or demo address
# must use a reserved domain (example.com, .example, .test). The open source export turns an address at a real mail provider
# into a numbered placeholder at that provider (person20@gmail.com), which the archive audit then blocks.
# Offline, reads Sources, writes only into a temporary folder. Gate 2 round 2: the audit also looks for secret values and
# private notes under the home folder and next to itself (signing/); here it runs as a copy in the temporary folder, with
# a home and an empty notes file of its own, so it never opens any of them (tests/fixture-emails-isolation-test.sh).
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/app" "$T/home" "$T/audit/release"
cp "$HERE/release/audit.py" "$T/audit/release/audit.py"; printf '{}\n' > "$T/notes.json"
audit() { HOME="$T/home" PS_PRIVATE_NOTES="$T/notes.json" python3 -I "$T/audit/release/audit.py" "$@"; }
grep -hoE '"[A-Za-z0-9._%+-]{2,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}"' "$HERE"/Sources/*.swift | tr -d '"' | sort -u > "$T/app/emails.txt"
pass=0; fail=0; ok() { if eval "$2"; then pass=$((pass+1)); echo "ok - $1"; else fail=$((fail+1)); echo "FAIL - $1"; fi; }
OUT="$(audit "$T/app" 2>&1)"; st=$?
ok "there are addresses to check ($(wc -l < "$T/app/emails.txt" | tr -d ' '))" '[ -s "$T/app/emails.txt" ]'
ok "every address in Sources passes the strict build audit" '[ $st -eq 0 ] || ! grep -qi "email" <<<"$OUT"'
[ $st -eq 0 ] || grep -i email <<<"$OUT" | head -5
# the audit itself is unchanged: a real provider address, or its exported placeholder, still blocks
printf 'person21@gmail.com\person13@gmail.com\n' > "$T/app/emails.txt"
OUT2="$(audit "$T/app" 2>&1)"; st2=$?
ok "the build audit still blocks an address at a real provider" '[ $st2 -eq 1 ] && grep -q "person21@gmail.com" <<<"$OUT2"'
ok "and the exported placeholder of one" 'grep -q "person20@gmail.com" <<<"$OUT2"'
echo "$pass/$((pass+fail)) passed"
[ $fail -eq 0 ]
