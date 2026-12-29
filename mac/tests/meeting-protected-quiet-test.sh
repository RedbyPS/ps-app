#!/bin/bash
# Master 1.90 Gate 2 round 3 (finding 2): the real MeetingReminders logs nothing and remembers no reason while 1Password or
# Signal is in front. Offline: in-memory stand ins and an in-memory log sink; no app, window, sound or input is used.
#   bash tests/meeting-protected-quiet-test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
scratch=$(mktemp -d)
trap 'rm -r "$scratch"' EXIT
cp tests/meeting-protected-quiet-test.swift "$scratch/main.swift"
swiftc -swift-version 5 -target arm64-apple-macos13 Sources/MeetingReminders.swift Sources/MeetingReminderCore.swift Sources/AlarmOutputLease.swift \
  "$scratch/main.swift" -o "$scratch/test"
"$scratch/test"
# The activation callback in the app is the one this test replays.
grep -q 'MeetingReminders.shared.contextChanged()' <(sed -n '/Protected.onChange = {/,/^    }$/p' Sources/main.swift) \
  && echo "ok    main.swift's Protected.onChange calls MeetingReminders.shared.contextChanged()" \
  || { echo "FAIL  activation wiring"; exit 1; }
