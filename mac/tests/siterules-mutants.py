#!/usr/bin/env python3
"""Breaks the website rules in many places, one at a time, in copies, and says whether the two tests notice. siterules-mutants.py <log folder> [how many side by side] [part/parts] [words...]
Works in temporary folders only; the tree itself is not changed."""
import os, re, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
C, E, G, A, M, I = "SiteRulesCore.swift", "SiteRulesEngine.swift", "SiteRules.swift", "AreYouSure.swift", "main.swift", "Island.swift"
BREAK = [
  ("away only after eleven minutes", C, "static let away: TimeInterval = 10 * 60", "static let away: TimeInterval = 11 * 60"),
  ("four times instead of three", C, "static let offers = 3", "static let offers = 4"),
  ("a clock put back is not made good", C, "if let before = lastLook, now < before { shift(now - before) }", ""),
  ("the same card counts again", C, "guard var w = watches[site], due(w), !w.out else { return }", "guard var w = watches[site], due(w) else { return }"),
  ("anything is a yes for the rule", C, "guard SiteRulesWords.isYes(typed), var w", "guard var w"),
  ("sleep counts as watching", C, "if let f = front, !missed, var w", "if let f = front, var w"),
  ("coming back from another app is taken for sleep", C, "let missed = front != nil && lastLook", "let missed = lastLook"),
  ("not a moment after a call", C, "wasQuiet = false; holdUntil = now + SiteRulesCore.moment }", "wasQuiet = false }"),
  ("the box answers without a yes", C, "      guard SiteRulesWords.isYes(s) else { return [] }\n", ""),
  ("he leaves while typing and the keyboard stays", C, "case (.card(nil), .ask), (.card(nil), .typing): step = .hidden; return (typing ? [.giveKeys] : []) + [.close]", "case (.card(nil), .ask), (.card(nil), .typing): step = .hidden; return [.close]"),
  ("a waiting card is counted as seen", C, "case (.card(let c?), .hidden): site = c.site; offer = c.offer; step = .waiting; return [.queue]", "case (.card(let c?), .hidden): site = c.site; offer = c.offer; step = .waiting; return [.cameOut(c.site), .queue]"),
  ("off before is not carried over", C, "SiteRulesPrefs(on: old == false ? false : nil", "SiteRulesPrefs(on: nil"),
  ("on for friends too", C, "{ on ?? (red || asked || friends) }", "{ on ?? true }"),
  ("the film counts as watched", C, "watches[s] = l.watcher ? Watch(last: now) : w", "watches[s] = w"),
  ("titles are read while the Mac is locked", E, "if l.browser && !l.gone {", "if l.browser {"),
  ("the calendar's meeting is forgotten", E, "l.call = meeting || s.call", "l.call = s.call"),
  ("a Meet tab is no call", E, "if meet { l.call = true } else { l.site = site }", "l.site = meet ? nil : site"),
  ("sharing the screen is not asked", E, "if card != nil, sharingNow(now)", "if false, sharingNow(now)"),
  ("Watcher mode is not asked", E, "l.watcher = l.site != nil && eyes.watcher()", "l.watcher = false"),
  ("Master's own recording is not passed on", E, "    l.recording = s.recording\n", ""),
  ("the three times are not kept", E, "if core.times != prefs.times { prefs.times = core.times; save(prefs) }", "prefs.times = core.times"),
  ("a choice in Settings is not kept", E, "    guard prefs != old else { return }\n    save(prefs)\n", "    guard prefs != old else { return }\n"),
  ("switched on again it goes on where it was", E, "    if running != was { core.forget() }\n", ""),
  ("the free minutes do not reach the rule", E, "    if prefs.minutes != old.minutes { core.setFree(TimeInterval(prefs.minutes * 60)) }\n", ""),
  ("it runs together with the question at the start", E, "var running: Bool { prefs.runs(.after, red: red()) }", "var running: Bool { prefs.isOn(red: red()) }"),
  ("protected apps do not take the card away", G, "func protectedChanged() { if Protected.front { SiteRulesCard.shared.hideNow() } }", "func protectedChanged() {}"),
  ("the lock does not take it away", G, "        if on { SiteRulesCard.shared.hideNow() }\n", ""),
  ("Are you sure is not told", G, "AreYouSure.shared.obey {", "_ = {"),
  ("the island is not let go", G, "    IslandQueue.shared.finish(openId)\n  }\n}", "  }\n}"),
  ("titles are asked on the main thread", G, "self.q.async { e.tick(s) }", "e.tick(s)"),
  ("a card is not put on screen anew over full screen", G, "if Island.shared.fullScreenNow != full {", "if false {"),
  ("an old word of the rule counts after his yes", G, "    guard !deaf else { return }\n", ""),
  ("Are you sure runs on its own switch", A, "private var runs: Bool { rule?() ?? prefs.on }", "private var runs: Bool { prefs.on }"),
  ("main.swift forgets the meetings", M, "      SiteRules.shared.setMeeting(msg[\"on\"] as? Bool ?? false)\n", ""),
  ("main.swift forgets to start it", M, "    SiteRules.shared.start()\n", ""),
  ("the island opens under the mouse", I, "|| SiteRulesCard.shared.isOpen ||", "||"),
]
def build(d, t):
  """The test with this tree's engine and rule; only a break in those two needs a new one."""
  return subprocess.run(["bash", f"{d}/tests/{t}.sh"], capture_output=True, text=True, timeout=240)
def one(x):
  n, (name, f, a, b) = x
  d = tempfile.mkdtemp(prefix="sr-mut-")
  try:
    os.mkdir(f"{d}/tests"); shutil.copytree(f"{HERE}/Sources", f"{d}/Sources")
    for t in ("siterules-test", "siterules-wiring-test"):
      for e in (".sh", ".swift"): shutil.copy(f"{HERE}/tests/{t}{e}", f"{d}/tests/")
    p = f"{d}/Sources/{f}"; s = open(p, encoding="utf-8").read()
    if s.count(a) != 1: return name, None, f"the line is there {s.count(a)} times"
    open(p, "w", encoding="utf-8").write(s.replace(a, b))
    for t in (["siterules-test"] if f == C else []) + ["siterules-wiring-test"]:
      # The other files are only read by the wiring test, so the one built from the good tree does.
      r = build(d, t) if f in (C, E) else subprocess.run([GOOD, d], capture_output=True, text=True, timeout=240)
      open(f"{sys.argv[1]}/mutant-{n:02d}-{t}.log", "w").write(r.stdout + r.stderr)
      if re.search(r"\.swift:\d+:\d+: error:", r.stderr): return name, None, "does not compile: " + re.search(r"error:.*", r.stderr).group(0)
      if r.returncode: return name, True, ([l[7:110] for l in r.stdout.splitlines() if l.startswith("FAIL")] or ["it crashed: " + r.stderr[-200:]])[0]
    return name, False, ""
  finally: shutil.rmtree(d, ignore_errors=True)
os.makedirs(sys.argv[1], exist_ok=True)
GOOD = os.path.join(sys.argv[1], "wiring-test")
r = subprocess.run(["bash", f"{HERE}/tests/siterules-wiring-test.sh"], capture_output=True, text=True, env={**os.environ, "KEEP": GOOD})
if r.returncode: sys.exit("the tests do not pass without a break:\n" + r.stdout[-600:] + r.stderr[-600:])
part, parts = map(int, sys.argv[3].split("/")) if len(sys.argv) > 3 else (1, 1)
LIST = [x for x in enumerate(BREAK, 1) if x[0] % parts == part % parts and (len(sys.argv) < 5 or any(w in x[1][0] for w in sys.argv[4:]))]   # words after the part: only the breaks with one of them
with ThreadPoolExecutor(int(sys.argv[2]) if len(sys.argv) > 2 else 2) as ex: got = list(ex.map(one, LIST))
for name, seen, why in got: print({True: "noticed   ", False: "NOT SEEN  ", None: "NOT TRIED "}[seen] + name + (f": {why}" if why else ""))
bad = [g for g in got if not g[1]]
print(f"siterules-mutants: {len(got) - len(bad)} of {len(got)} noticed")
sys.exit(1 if bad else 0)
