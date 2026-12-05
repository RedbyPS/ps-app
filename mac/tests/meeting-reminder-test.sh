#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
scratch=$(mktemp -d)
trap 'rm -r "$scratch"' EXIT
swiftc Sources/MeetingReminderCore.swift Sources/AlarmOutputLease.swift tests/meeting-reminder-test.swift -o "$scratch/test"
"$scratch/test"

# The native player and phone relay are unavailable in the fake backend test.
# Check that the real controller gates both on the scoped output and player result.
awk '
  /private func startPreparedRing/ { start = 1 }
  /private func failedAlarm/ { start = 0; fallback = 1 }
  /private func markAlarms/ { fallback = 0 }
  start && /AlarmOutputLease.shared.acquireIdleMeeting/ { acquire = NR }
  start && /guard output == \.ready, player\.play\(\), player\.isPlaying else/ { playback = NR }
  start && /self.failedAlarm\(current, plan: latest\)/ { retry = NR }
  start && /self.markAlarms\(current/ { mark = NR }
  start && /self.send\("meetingReminderFired"/ { fire = NR }
  fallback && /mark\(\.alarmUnavailable/ { unavailable = NR }
  fallback && /mark\(\.alarm,/ { exit 1 }
  END {
    if (!acquire || !(acquire < playback && playback < retry && retry < mark && mark < fire) || !unavailable) {
      print "FAIL: confirmed playback must precede marking and relaying a meeting alarm"
      exit 1
    }
    print "Route-to-fire source check passed"
  }
' Sources/MeetingReminders.swift
