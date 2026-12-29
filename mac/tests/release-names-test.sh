#!/bin/bash
# 1.91 Master: the names inside a release. Offline: a FICTIONAL ad hoc signed app (bundle id com.example.release-names,
# never Master's), fictional web files and a throwaway key in a temp folder, run through release/publish.sh app. hdiutil is
# replaced by a stub on PATH that only writes down the folder it was handed, so no disk image is made or mounted.
#   bash tests/release-names-test.sh
# Checks: the update zip's root is PS.app (what the 1.90 updater takes, Updater.swift "PS.app"); the plain DMG holds
# Master.app on a volume named Master; the signed note names that zip; publishing an app folder not named PS.app stops
# with nothing written.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FAILS=0
check() { if [ "$2" = "$3" ]; then echo "$1=ok"; else echo "$1=FAIL (got $2, want $3)"; FAILS=$((FAILS + 1)); fi; }
TOOL="$HERE/build/pstool"
if [ ! -x "$TOOL" ] || [ "$HERE/tools/pstool.swift" -nt "$TOOL" ]; then mkdir -p "$HERE/build"; swiftc -O "$HERE/tools/pstool.swift" -o "$TOOL"; fi
"$TOOL" keygen "$T/key" >/dev/null

# The 1.90 updater's own words: it takes <unzipped>/PS.app (a guard against this line moving away silently).
grep -Fq 'let c = d.appendingPathComponent("PS.app", isDirectory: true)' "$HERE/Sources/Updater.swift"; check updater-takes-ps-app $? 0

mkdir -p "$T/web"; echo '{"src":"abcdef0123456789","built":"2026-12-17T12:00:00.000Z"}' > "$T/web/version.json"
echo '{"version":"1.91","name":"V1.91","keyword":"Test"}' > "$T/web/ps-version.json"; echo "<p>fictional</p>" > "$T/web/index.html"
app() {   # app <folder>: a fictional signed app bundle
  mkdir -p "$1/Contents/MacOS"
  printf '#!/bin/sh\nexit 0\n' > "$1/Contents/MacOS/PS"; chmod +x "$1/Contents/MacOS/PS"
  cat > "$1/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.release-names</string><key>CFBundleExecutable</key><string>PS</string>
<key>CFBundleName</key><string>PS</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>2612171200</string></dict></plist>
P
  codesign -s - --force "$1" >/dev/null 2>&1
}
app "$T/build/PS.app"
mkdir -p "$T/bin"; cat > "$T/bin/hdiutil" <<'S'
#!/bin/bash
# Stub: writes down the volume name and the folder's top level instead of making an image.
vol=""; src=""; out="${@: -1}"
while [ $# -gt 0 ]; do case "$1" in -volname) vol="$2"; shift;; -srcfolder) src="$2"; shift;; esac; shift; done
{ echo "volume=$vol"; ls -A "$src"; } > "$out"
S
chmod +x "$T/bin/hdiutil"

mkdir -p "$T/out"
env PATH="$T/bin:$PATH" PS_RELEASE_DRIVE="$T/out" PS_UPDATE_KEY="$T/key" bash "$HERE/release/publish.sh" app "$T/web" "$T/build/PS.app" > "$T/log" 2>&1
check publish-runs $? 0
ZIP="$(ls "$T/out/updates/"PS-app-*.zip 2>/dev/null | head -1)"
check app-zip-written "$([ -f "$ZIP" ] && echo yes)" yes
check app-zip-root-is-ps-app "$(zipinfo -1 "$ZIP" 2>/dev/null | cut -d/ -f1 | sort -u | tr '\n' ' ')" "PS.app "
check app-zip-has-executable "$(zipinfo -1 "$ZIP" 2>/dev/null | grep -c '^PS.app/Contents/MacOS/PS$')" 1
mkdir -p "$T/unzip"; ditto -x -k "$ZIP" "$T/unzip"
check unzipped-like-the-updater "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$T/unzip/PS.app/Contents/Info.plist" 2>/dev/null)" 2612171200
check unzipped-signature-good "$(codesign --verify --strict --deep "$T/unzip/PS.app" 2>/dev/null && echo good)" good
check note-names-the-zip "$(node -e 'const o=require(process.argv[1]);process.stdout.write(JSON.parse(Buffer.from(o.signed,"base64")).app.file)' "$T/out/ps-update.json")" "updates/$(basename "$ZIP")"
check dmg-volume-is-master "$(sed -n 's/^volume=//p' "$T/out/PS.dmg")" Master
check dmg-holds-master-app "$(grep -v '^volume=' "$T/out/PS.dmg" | tr '\n' ' ')" "Master.app "
check dmg-file-still-ps-dmg "$([ -f "$T/out/PS.dmg" ] && echo yes)" yes
check dmg-plain-no-picture "$(grep -c 'not approved by the developer yet' "$T/log")" 1

# An app folder under another name is refused before anything is written.
app "$T/build2/Master.app"; rm -rf "$T/out2"; mkdir -p "$T/out2"
env PATH="$T/bin:$PATH" PS_RELEASE_DRIVE="$T/out2" PS_UPDATE_KEY="$T/key" bash "$HERE/release/publish.sh" app "$T/web" "$T/build2/Master.app" > "$T/log2" 2>&1
check other-name-refused $? 1
check other-name-says-why "$(grep -c 'needs the build folder PS.app' "$T/log2")" 1
check other-name-nothing-written "$(find "$T/out2" -type f | wc -l | tr -d ' ')" 0

[ $FAILS = 0 ] && echo "release-names: all ok" || echo "release-names: $FAILS FAIL"
exit $FAILS
