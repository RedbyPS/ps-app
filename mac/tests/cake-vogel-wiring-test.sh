#!/bin/bash
# PS 1.91 Dr. Vogel: the start scene is chosen (1.92: by the version from 1.91 on, else the name) through the one selection (CakeCore.pick), wired to
# the real readiness hand off, shown only once its first frame is drawn, bounded by a short wait at every step, and its
# logo is the developer's file byte for byte. Reads the sources only (sips and shasum only read): nothing is built or started.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
n=0; bad=0
has() { n=$((n + 1)); if grep -qF -- "$2" "$HERE/$1"; then echo "ok - $3"; else bad=$((bad + 1)); echo "FAIL - $3 ($1: $2)"; fi; }
hasnt() { n=$((n + 1)); if grep -qF -- "$2" "$HERE/$1"; then bad=$((bad + 1)); echo "FAIL - $3 ($1: $2)"; else echo "ok - $3"; fi; }
check() { n=$((n + 1)); if eval "$1"; then echo "ok - $2"; else bad=$((bad + 1)); echo "FAIL - $2"; fi; }
cd "$HERE"

# The asset: the developer's logo exactly as supplied (v191/vogel-logo.png), never redrawn, recoloured or re-encoded.
LOGO_SHA=ea15fa3e82824568c1eac37b047f7d2af6ed859400ed871b1498c8a957116546
check "[ \"\$(shasum -a 256 ui/vogel-logo.png | cut -d' ' -f1)\" = $LOGO_SHA ]" "ui/vogel-logo.png is the developer's file byte for byte (sha256 $LOGO_SHA)"
check "[ \"\$(sips -g pixelWidth -g pixelHeight -g hasAlpha ui/vogel-logo.png | awk '/pixel|hasAlpha/ {print \$2}' | tr '\n' ' ')\" = '1254 1254 no ' ]" "1254 x 1254, no alpha"
has build.sh 'cp "$HERE/ui/vogel.html" "$HERE/ui/vogel-logo.png" "$APP/Contents/Resources/"' "the page and the logo are bundled"
check "[ \"\$(grep -c 'forResource: \"vogel-logo\"' Sources/*.swift | awk -F: '{s+=\$2} END {print s}')\" = 1 ]" "the logo is read in one place only"
has Sources/Cake.swift 'Bundle.main.url(forResource: "vogel-logo", withExtension: "png")' "Cake reads the bundled logo"
has ui/vogel.html "if (photo.naturalWidth !== dimensions.width || photo.naturalHeight !== dimensions.height) throw" "the page refuses a logo of any other size"

# The selection: by the version from 1.91 on (1.92), else the release name, from the running version's metadata, through the one pick.
has Sources/CakeCore.swift 'if isVogel(releaseName: releaseName, version: version) { return .vogel }' "1.91 and later (or the release named Dr. Vogel) picks Vogel"
has Sources/CakeCore.swift 'static let vogelRelease = "Dr. Vogel"' "the name it is chosen by"
check "[ \"\$(grep -c 'CakeCore.pick(' Sources/*.swift | awk -F: '{s+=\$2} END {print s}')\" = 1 ]" "one selection for every boot path"
has Sources/Cake.swift 'releaseName: CakeCore.headline(version), version: HatchCore.versionText(version))' "the selection reads the running version's name and number"
check "sed -n '/func pick(/,/^  }/p' Sources/CakeCore.swift | grep -n 'isNebula\|isVogel' | head -1 | grep -q isNebula" "1.90 Nebula is decided first (older release unchanged)"

# The page and the names it shows: all from the running copy, none typed into the page.
has Sources/Cake.swift 'else if kind == .boot(.vogel) { page = "vogel.html" }' "Vogel loads its own page"
has Sources/Cake.swift 'o["app"] = AppName.current' "the app's name: this copy's own (Vogel by default, a person's own name kept)"
has Sources/Cake.swift 'o["version"] = HatchCore.versionText(PSVersion.name)' "the version from the running version's metadata"
has Sources/Cake.swift '"headline": CakeCore.headline(version)' "the release name from the running version's metadata"
check "! sed -n '/<script>/,/<\/script>/p' ui/vogel.html | grep -v '^ *//' | grep -qE 'Vogel|1\.91'" "no name or version typed into the page's code"

# Never an empty or white window: ordered in only on the page's first drawn frame.
has Sources/Cake.swift 'if k == .boot(.vogel) { guardVogel(.loading) } else { present() }' "not ordered in at the start"
check "sed -n '/case \"shown\":/,/case \"built\"/p' Sources/Cake.swift | grep -q 'present()'" "ordered in on {type:\"shown\"}"
check "sed -n '/case \"shown\":/,/present()/p' Sources/Cake.swift | grep -q 'guard playing, !skipping, kind == .boot(.vogel) else { return }'" "only for a Vogel run still playing and not skipped"
has ui/vogel.html "paint(0);" "the first frame is drawn before the page says shown"
has ui/vogel.html 'html,body{width:100%;height:100%;overflow:hidden;background:transparent}' "the page itself is transparent"

# The short fallback: every step bounded, the end clean.
has Sources/Cake.swift 'DispatchQueue.main.asyncAfter(deadline: .now() + CakeCore.vogelWait(step, quiet: vogelQuiet), execute: w)' "a short wait per step"
check "sed -n '/case \"shown\":/,/case \"built\"/p' Sources/Cake.swift | grep -q 'guardVogel(.flying)'" "after shown: the flight must reach the ready question"
has Sources/Cake.swift 'guardVogel(nil)   // PS 1.91: the page asked; the wait for PS to be ready is bounded by holdMax (CakeCore.ending)' "the hold for PS is the existing rule (holdMax)"
check "sed -n '/private func land(/,/^  }/p' Sources/Cake.swift | grep -q 'guardVogel(.landed)'" "after the reveal: the page must finish"
has Sources/Cake.swift 'vogelGuard?.cancel(); vogelGuard = nil' "end() clears the wait"
has Sources/Cake.swift 'if k == .boot(.vogel) { sendVogelLogo() }   // last:' "the logo is asked for last, after the safety end is set"
has Sources/Cake.swift 'DispatchQueue.main.asyncAfter(deadline: .now() + CakeCore.maxSeconds(k), execute: w)' "the old safety end still applies"
check "sed -n '/private func end()/,/^  }/p' Sources/Cake.swift | grep -q 'releaseIsland()' && sed -n '/private func end()/,/^  }/p' Sources/Cake.swift | grep -q 'if wasBoot { pending?() }'" "a scene taken away still brings the island back and the start pop-up"

# Never block the main thread: the logo is read and encoded on a background queue.
check "sed -n '/func sendVogelLogo/,/^  }/p' Sources/Cake.swift | grep -q 'DispatchQueue.global(qos: .userInitiated).async'" "the logo is read off the main thread"
check "sed -n '/func sendVogelLogo/,/^  }/p' Sources/Cake.swift | awk '/DispatchQueue.global/{g=1} /DispatchQueue.main.async/{m=1} /Data\\(contentsOf/{ if (!g || m) bad=1 } END {exit bad}'" "Data(contentsOf:) only inside the background block"
check "sed -n '/func sendVogelLogo/,/^  }/p' Sources/Cake.swift | grep -q 'self.startedAt == run, self.kind == .boot(.vogel)'" "a late logo never reaches another run"

# Focus, keys, clicks, sign in, Touch ID, the Tab tap, 1Password and Signal: the window rules every scene keeps.
has Sources/Cake.swift 'override var canBecomeKey: Bool { false }' "never takes the keyboard"
has Sources/Cake.swift 'styleMask: [.borderless, .nonactivatingPanel]' "never activates PS"
has Sources/Cake.swift 'return e   // never swallowed (EscAlways.swift)' "Esc is only listened to, never swallowed"
check "sed -n '/private func exiting()/,/^  }/p' Sources/Cake.swift | grep -q 'win?.ignoresMouseEvents = true'" "from the reveal every click goes through (the sweep and the names never take one)"
has ui/vogel.html "if (!r.exited && readyAt !== undefined" "the page says exit at the reveal"
has Sources/Cake.swift 'guard let p = win, HatchCore.mayShow(protectedFront: Protected.front) else { return }' "never ordered in over 1Password or Signal"
has Sources/Cake.swift 'if Protected.front { stopEsc(); if playing { end() } }' "1Password or Signal to the front: the scene ends at once"
has Sources/Cake.swift 'p.collectionBehavior = IslandPlace.spaces' "the same desktops behaviour (Mission Control)"
hasnt ui/vogel.html 'sfx' "silent"

# A second start, a replay, an update restart
has Sources/Cake.swift 'guard kind == nil, CakeCore.playBoot(on: on, test: test, install: INSTALL_MODE) else { return false }' "a second start while one plays is refused"
has ui/vogel.html 'function play(o = {}) {
  stop();' "the page starts clean on every play"
has Sources/Cake.swift 'if CakeCore.remembers(scene) { d.set(scene.rawValue, forKey: lastKey) }' "Vogel leaves the last played keys alone"

# macOS 13: the same target, no new version gate, nothing newer than the WebKit of macOS 13 in the page.
check "! git diff --unified=0 \$(git merge-base HEAD rel/v191-vogel-mac 2>/dev/null || echo HEAD) -- Sources/Cake.swift Sources/CakeCore.swift | grep -q '#available'" "no new availability gate"
check "! grep -qE 'structuredClone|\\.at\\(|OffscreenCanvas|createImageBitmap|\\.findLast|Array\\.fromAsync|\\.toSorted|\\.with\\(' ui/vogel.html" "the page uses nothing newer than Safari 16 (macOS 13)"
has tests/cake-test.sh '-target arm64-apple-macos13' "the rules are built for macOS 13"

check "perl -CSD -ne 'exit 1 if /[\x{2013}\x{2014}]/' ui/vogel.html tests/cake-vogel-page-test.mjs tests/cake-vogel-flight-test.mjs tests/cake-vogel-wiring-test.sh Sources/Cake.swift Sources/CakeCore.swift" "no em or en dashes in the new files"

echo; echo "$((n - bad))/$n passed"
[ "$bad" = 0 ]
