// The page's own answers for tests/lull-island-test.swift (Master 1.88 Lullaby): runs web src/core/lullaby.ts (and
// sleepmode.ts nextAt through it) on a fixed set of cases and prints them as JSON. Pure: no network, no files written.
// Run by tests/lull-island-test.sh: node --experimental-strip-types tests/lull-island-page-numbers.mjs <web>/src/core/lullaby.ts
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const file = process.argv[2];
const L = await import(pathToFileURL(file).href);
const S = await import(pathToFileURL(join(dirname(file), "sleepmode.ts")).href);
const MIN = 60_000, H = 60 * MIN;
// A fixed set of moments (no clock): a winter night, an odd minute, a summer night across a DST change.
const bases = [1765480000000, 1765480000000 + 17 * MIN + 3_123, Date.UTC(2027, 2, 14, 4, 0), Date.UTC(2027, 9, 31, 1, 30)];

const inWindow = [], adjusted = [], restart = [], nextAt = [], durText = [];
for (const now of bases) {
  for (const d of [-1, 0, 1, 30 * MIN, 8 * H - 1, 8 * H, 8 * H + 1]) {
    inWindow.push({ start: now + d, now, until: now + 8 * H, out: L.inWindow({ start: now + d }, now, now + 8 * H) });
  }
  for (const starts of [[], [now + 40 * MIN], [now + 44 * MIN + 59_999], [now + 45 * MIN], [now + 45 * MIN + 1], [now + 3 * H + 17 * MIN],
    [now + 5 * H, now + 2 * H + 7 * MIN, now + 9 * H], [now + 23 * H + 59 * MIN]]) {
    const out = L.adjustedWake(starts.map((start) => ({ start })), now);
    adjusted.push({ starts, now, out });
  }
  for (const t of [0, 10, 60, 600, 720, 1080, 4320]) {
    for (const u of [20 * MIN, 8 * H, 10 * H, 10 * H + 30_001, 24 * H, 100 * H]) restart.push({ t, now, until: now + u, out: L.restartMinutes(t, now, now + u) });
  }
  for (const tz of ["Asia/Dubai", "Europe/London", "America/New_York", "Asia/Kathmandu", "Australia/Lord_Howe", "UTC"]) {
    for (const at of ["00:00", "02:30", "07:00", "07:05", "12:00", "23:59"]) nextAt.push({ at, now, tz, out: S.nextAt(at, now, tz) });
  }
}
for (const m of [0, 1, 5, 20, 45, 59, 60, 61, 90, 125, 480, 719, 720]) durText.push({ m, out: L.durText(m) });

process.stdout.write(JSON.stringify({
  const: { BUFFER_H: L.BUFFER_H, MAX_RESTART_H: L.MAX_RESTART_H, ADJUST_LEAD_MIN: L.ADJUST_LEAD_MIN, ADJUST_STEP_MIN: L.ADJUST_STEP_MIN,
    TOO_SOON_MIN: L.TOO_SOON_MIN, SKIP_MAX: L.SKIP_MAX, DURATIONS: [...L.DURATIONS] },
  words: L.LULL_WORDS, inWindow, adjusted, restart, nextAt, durText,
}));
