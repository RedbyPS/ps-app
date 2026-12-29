#!/bin/bash
# Source check (Master 1.88, review finding 2): every key monitor in Master (addGlobalMonitorForEvents and addLocalMonitorForEvents
# that hear keyDown, in every Sources file) looks at 1Password or Signal being in front FIRST, before the key's code is read or
# the event is kept for later. Its first statement must be one of:
#   guard !Protected.front ...                         (key only monitors)
#   if Protected.front, e.type == .keyDown { return }  (monitors that also hear the mouse)
#   if !Protected.front ...                             (one line handlers)
# Then the same check on planted copies in the 1.87 shapes must fail, so the check itself works.
# Reads source files only, writes only into a temporary folder.
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
cat > "$T/check.py" <<'PY'
import os, re, sys
OPEN = re.compile(r"add(Global|Local)MonitorForEvents\(matching:\s*(\[[^\]]*\]|\.[A-Za-z]+)\s*(?:\)\s*|,\s*handler:\s*)\{([^\n]*?)\bin\b")
FIRST = re.compile(r"^(guard !Protected\.front\b|if Protected\.front, e\.type == \.keyDown \{ return e? ?\}|if !Protected\.front[ ,]|if Protected\.front \{ return e \})")
bad, seen = [], 0
paths = []
for a in sys.argv[1:]:
    if os.path.isdir(a): paths += [os.path.join(a, f) for f in sorted(os.listdir(a)) if f.endswith(".swift")]
    else: paths.append(a)
for path in paths:
    s = open(path, encoding="utf-8").read()
    for m in OPEN.finditer(s):
        if "keyDown" not in m.group(2): continue
        seen += 1
        line = s[:m.start()].count("\n") + 1
        first = s[m.end():].lstrip(" \t\n").split("\n")[0].strip()
        if not FIRST.match(first):
            bad.append(f"{os.path.basename(path)}:{line}: a {m.group(1).lower()} key monitor whose first statement is not the 1Password or Signal check: {first[:70]}")
for b in bad: print("FAIL -", b)
print(f"# key monitors seen: {seen}")
sys.exit(1 if bad or seen == 0 else 0)
PY
n=0; fails=0
t() { n=$((n+1)); if eval "$2"; then echo "ok - $1"; else echo "FAIL - $1"; fails=$((fails+1)); fi; }
t "every key monitor in Sources checks 1Password or Signal first" 'python3 "$T/check.py" "$HERE/Sources"'
t "the check covers at least the 31 key monitors (26 before; the Dynamic Orb: its History panel's one, and the Escape for its settings panel and for its chats list, each local and global)" '[ "$(python3 "$T/check.py" "$HERE/Sources" | sed -n "s/^# key monitors seen: //p")" -ge 31 ]'
# the 1.87 shapes must be caught
printf '    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in\n      DispatchQueue.main.async { key(e) }\n    })\n' > "$T/p1.swift"
printf '    if let m = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in if e.keyCode == 53 { self?.escape() } }) { monitors.append(m) }\n' > "$T/p2.swift"
printf '    NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in self?.lastKeyAt = Date(); return e }\n' > "$T/p3.swift"
printf '    if let l = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .keyDown], handler: { [weak self] e in\n      if e.type == .keyDown && e.keyCode == 53 { self?.escape() }\n' > "$T/p4.swift"
for p in p1 p2 p3 p4; do t "the check catches the planted 1.87 shape $p" '! python3 "$T/check.py" "$T/$p.swift" >/dev/null'; done
echo "$((n-fails))/$n passed"
[ $fails -eq 0 ]
