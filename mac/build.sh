#!/bin/bash
# Builds PS.app from the SAME web code as the website (~/Projects/ps/web, --mode ps),
# installs it in /Applications and installs the web files PS reads.
# Signed with the developer's own "PS Local Signing" certificate (signing/, no Apple Developer account), so
# the Accessibility permission survives rebuilds. A running PS installs the new build itself and
# hands over its sign in; each new build still gets one Little Snitch prompt.
# NO_INSTALL=1 only builds build/PS.app (self test copies). PS_BUILD=<n> sets the build number.
# PS_APP_OUT=<folder>/PS.app builds there instead (a staging build; implies NO_INSTALL=1).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WEB="$(cd "${PS_WEB_DIR:-$HERE/../web}" && pwd)"   # PS_WEB_DIR: a clean checkout (staging builds)
APP="${PS_APP_OUT:-$HERE/build/PS.app}"
[ -n "${PS_APP_OUT:-}" ] && NO_INSTALL=1
# PS_SIGNING_DIR: the signing folder of the main checkout, read where it is (a worktree has none; never copy it).
SIGN="${PS_SIGNING_DIR:-$HERE/signing}"

[ "${SKIP_WEB:-}" = 1 ] || (cd "$WEB" && npm run build:ps)

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -target arm64-apple-macos13 "$HERE"/Sources/*.swift "$HERE/Helper/RebootXPC.swift" -o "$APP/Contents/MacOS/PS"
# Restart helper (Helper/rebootd.swift): shipped inside the app, registered with SMAppService only
# when the developer clicks Set up, and run by macOS only after he switches it on in Login Items & Extensions.
# It stays in Resources: codesign --deep would re-sign anything in MacOS as com.cincee.ps.
# V1.45: the signed helper is the pinned one from Helper/pinned while its code is unchanged (macOS ties its approval
# to the helper's exact cdhash, so a rebuilt helper is switched off on every Mac; tools/helper-pin.sh says why).
bash "$HERE/tools/helper-pin.sh" "$APP/Contents/Resources/rebootd" "$SIGN"
# Minecraft mode (Sources/Minecraft.swift): the offline translator (tools/translate, CTranslate2 and SentencePiece
# built once into ~/Library/Caches/ps-build) and the Latin Georgian word lists.
# The translation model is NOT in the app: PS downloads it once, on the developer's click, into Application Support.
if ! bash "$HERE/tools/translate/build-helper.sh" "$APP/Contents/Resources/PSTranslate" > "$(dirname "$APP")/translate-build.log" 2>&1; then
  echo "WARNING: the translator helper did not build (see $(dirname "$APP")/translate-build.log); Minecraft mode says so"
  rm -f "$APP/Contents/Resources/PSTranslate"
fi
mkdir -p "$APP/Contents/Resources/translate"
cp "$HERE"/translate/*.txt.gz "$APP/Contents/Resources/translate/"
mkdir -p "$APP/Contents/Library/LaunchDaemons"
cp "$HERE/Helper/com.cincee.ps.rebootd.plist" "$APP/Contents/Library/LaunchDaemons/"
# Force Touch middle click: since PS 1.90 it runs inside PS itself (Sources/MiddleClick*.swift, under PS's own
# Accessibility permission). The old helper app is no longer built or bundled, and this build reads no separate middle
# click source folder. Info.plist says PSMiddleClickInProcess = true, which Jan's watcher and the export checks read
# instead of looking for the helper (tests/middleclick-inproc-package-test.sh keeps it so).
# PS 1.69: "Remote Screen.app", the remote screen's own Dock app (tools/remote-screen-app; PS copies it to ~/Applications
# only on the person's click). Signed below like the translator helper. A build without it still works (no Dock app button).
bash "$HERE/tools/remote-screen-app/build.sh" "$APP/Contents/Resources" || { echo "WARNING: the Remote Screen Dock app did not build"; rm -rf "$APP/Contents/Resources/Remote Screen.app"; }
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
# V1.49 (the developer, 12 Nov 2026: the app is called "PS app" for everyone): Finder, the Dock, Launchpad, Spotlight, the
# menu bar and notifications read the app's name from here. Info.plist keeps "PS" (it matches the folder PS.app
# older versions made, so macOS shows this name for it; a folder a person renamed keeps its own name, and a
# fresh install is already "PS app.app"). The bundle id, the executable and the signature identity do not change.
# 1.91 (Vogel): ui/InfoPlist.strings says Vogel. Info.plist still keeps "PS" so the PS.app folder shows Vogel; a
# fresh install is "Vogel.app"; a "PS app.app" folder keeps showing its folder name in Finder (it is never moved).
mkdir -p "$APP/Contents/Resources/en.lproj"
cp "$HERE/ui/InfoPlist.strings" "$APP/Contents/Resources/en.lproj/InfoPlist.strings"
# The build number the updater compares (UTC yymmddHHMM, so a later build is always a bigger number).
BUILD="${PS_BUILD:-$(date -u +%y%m%d%H%M)}"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD" "$APP/Contents/Info.plist"
# The version the developer sees, one for the Mac and the phone (web/ps-version.json): "V1.07 · Wisdom".
PSV="$(node "$WEB/scripts/ps-version.mjs")"
# PS 1.88 (review finding 14): the web files carry that same record (dist-ps/ps-version.json) when the build that made them
# did not write it (the G Squad workflow, a friend's build): written once here, before the app takes its web files, so the
# app and the web zip match. A private release writes it itself first (release.sh write_psv) and it is kept.
[ -f "$WEB/dist-ps/ps-version.json" ] || printf '%s\n' "$PSV" > "$WEB/dist-ps/ps-version.json"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $(node -pe 'JSON.parse(process.argv[1]).version' "$PSV")" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Delete :PSKeyword" "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :PSKeyword string $(node -pe 'JSON.parse(process.argv[1]).keyword' "$PSV")" "$APP/Contents/Info.plist"
# The update card and install screen (Sources/UpdateUI.swift): built in, so they work without the web files.
cp "$HERE/ui/update.html" "$APP/Contents/Resources/update.html"
# "Connect your own Supabase" (Sources/ProjectSetup.swift): its window, and the kit it sets a project up with
# (core migrations and the sign in function from web supabase/ps-core.json, each with its SHA-256).
cp "$HERE/ui/supabase.html" "$APP/Contents/Resources/supabase.html"
# V1.49: the token guide's step card (Sources/SetupGuide.swift), docked beside the browser.
cp "$HERE/ui/guide.html" "$APP/Contents/Resources/guide.html"
# PS 1.67: the Hatch update and start scenes (Sources/Hatch.swift) and the icon they build (512 px is plenty on screen).
cp "$HERE/ui/hatch.html" "$APP/Contents/Resources/hatch.html"
# PS 1.72: from icon/hatch-1024.png, the app icon without Apple's margin (icon/make-icons.py), so the scene builds it
# as big as before; a tree without it uses the app icon itself.
HATCH_ICON="$HERE/icon/hatch-1024.png"; [ -f "$HATCH_ICON" ] || HATCH_ICON="$HERE/icon/icon-1024.png"
sips -Z 512 "$HATCH_ICON" --out "$APP/Contents/Resources/hatch-icon.png" >/dev/null
# PS Cake: the boot animation and the logo reveal (Sources/Cake.swift), their two icon pictures (the old white PS icon
# and the knight globe, as on the approved demo), and the Anton font with its licence (SIL Open Font License 1.1, which
# must travel with the font). The small version line is Menlo: VT323 carries its author's email, which the audit blocks.
cp "$HERE/ui/cake.html" "$HERE/ui/cake-old.webp" "$HERE/ui/cake-new.webp" "$HERE/ui/cake-anton.ttf" "$HERE/ui/cake-anton-OFL.txt" "$APP/Contents/Resources/"
cp "$HERE/ui/update-scenes.html" "$APP/Contents/Resources/"
# PS 1.90 Nebula: the one start scene of 1.90 (Cake.swift, CakeCore.isNebula).
cp "$HERE/ui/nebula.html" "$APP/Contents/Resources/"
# PS 1.91 Dr. Vogel: the start scene of the release named Dr. Vogel (Cake.swift, CakeCore.isVogel), with the developer's logo as supplied.
cp "$HERE/ui/vogel.html" "$HERE/ui/vogel-logo.png" "$APP/Contents/Resources/"
# PS 1.91: the Claude widget connector's way in for Claude Desktop and Claude Code on this Mac, shipped unchanged inside the
# signed app so every install has it at a stable path: <the app>/Contents/Resources/ps-widget-mcp.mjs, run with node. It
# only passes lines to PS's private Unix socket (WidgetConn.swift); the connector stays off until it is switched on.
cp "$HERE/tools/ps-widget-mcp.mjs" "$APP/Contents/Resources/"
node "$WEB/scripts/ps-kit.mjs" "$APP/Contents/Resources/project-kit"

# V1.58 layers (core tools/assemble.mjs): an assembled tree has ps-build.json at its top (flavour, commits, the
# full profile). The app gets it and the profile as Resources/ps-build.json and Resources/profile.json. A build
# from the private tree as in V1.57 has no profile, and the app keeps its per account answers.
# V1.61: such a build still gets Resources/ps-build.json with core's feature list (tools/bundle-features.mjs), so
# Features.on knows every feature and core's defaults before the page loads. Before, it had no registry at all.
if [ -f "$HERE/../ps-build.json" ]; then
  cp "$HERE/../ps-build.json" "$APP/Contents/Resources/ps-build.json"
  node -e 'const b=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if(!b.profile) process.exit(0); require("fs").writeFileSync(process.argv[2], JSON.stringify(b.profile,null,2)+"\n")' "$HERE/../ps-build.json" "$APP/Contents/Resources/profile.json"
else
  node "$HERE/tools/bundle-features.mjs" "$WEB" "$APP/Contents/Resources/ps-build.json"
  # V1.69 (the developer, 18 Nov 2026: his Mac must get only his own releases): a private tree with a layer profile
  # (ps-layer/profile.json) gets that profile's update channel ALONE as Resources/channel.json (Sources/UpdateCore.swift,
  # UpdateRoute.resolve), so the build follows its maker's own channel and never the G Squad one. Nothing else of the
  # profile comes along. A layer profile without a usable own channel stops the build: such an app would follow the
  # G Squad channel. A tree with no layer profile (core, a friend's checkout) builds as before.
  if [ -f "$WEB/ps-layer/profile.json" ]; then
    node "$WEB/scripts/own-channel.mjs" app-file "$WEB/ps-layer/profile.json" "$APP/Contents/Resources/channel.json" \
      || { echo "STOP: ps-layer/profile.json has no usable own update channel (https, ending in /), so this PS would follow the G Squad channel. Nothing was installed."; exit 1; }
    # PS 1.71 (the developer: the Tab list and the island over 1Password and Signal are two rules per BUILD): the layer profile's
    # two rules ALONE as Resources/build-rules.json (Sources/Profile.swift layerRules), so this build says them itself
    # for every account, also before anyone has signed in (the developer's: both false). Nothing else of the profile comes along.
    # A layer profile that cannot be read stops the build.
    node -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); const r={}; for (const k of ["tabOverProtectedApps","islandOverProtectedApps"]) if (p.rules && typeof p.rules[k]==="boolean") r[k]=p.rules[k]; if (Object.keys(r).length) fs.writeFileSync(process.argv[2], JSON.stringify(r)+"\n")' \
      "$WEB/ps-layer/profile.json" "$APP/Contents/Resources/build-rules.json" \
      || { echo "STOP: ps-layer/profile.json could not be read for its rules (Tab and the island over 1Password and Signal). Nothing was installed."; exit 1; }
    # PS 1.88 carry187 (Sources/CarryCore.swift allowed): the layer profile's name ALONE as Resources/build-layer.json, so the
    # build knows it is that person's private build (the developer's: "red"; only the developer's looks for a 1.87 backup in Downloads).
    node -e 'const f=require("fs"); const n=JSON.parse(f.readFileSync(process.argv[1],"utf8")).name; if (typeof n==="string" && /^[a-z][a-z0-9]{0,31}$/.test(n)) f.writeFileSync(process.argv[2], JSON.stringify({ name: n })+"\n")' \
      "$WEB/ps-layer/profile.json" "$APP/Contents/Resources/build-layer.json" \
      || { echo "STOP: ps-layer/profile.json could not be read for its name. Nothing was installed."; exit 1; }
  fi
fi

# Icon: to swap the logo, replace icon/source.png and run icon/make-icons.py (it writes icon/icon-1024.png).
# 1.91 (Vogel): icon/icon-1024.png is the developer's Vogel logo (icon/vogel-source.png, 1254 x 1254, kept unchanged) resized to
# 1024 with sips, nothing else (make-icons.py is the Cake knight's generator: it needs Pillow and a round picture).
# The Cake icon it made stays as icon/cake-icon-1024.png; icon/hatch-1024.png (the Hatch scenes) is unchanged.
# PS 1.72 (the developer: a new icon must show at once after the update): the icns is named after its own content,
# AppIcon-<first 10 of its SHA-256>, and Info.plist's CFBundleIconFile names it, so a new picture is a new file
# that Finder, the Dock and Launch Services have never cached. The same picture gives the same name every build.
ICON_NAME="AppIcon-$(shasum -a 256 "$HERE/icon/icon-1024.png" | cut -c1-10)"
ICONSET="$(dirname "$APP")/AppIcon.iconset"
rm -rf "$ICONSET"; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$HERE/icon/icon-1024.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2)); sips -z $d $d "$HERE/icon/icon-1024.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/$ICON_NAME.icns"
/usr/libexec/PlistBuddy -c "Set :CFBundleIconFile $ICON_NAME" "$APP/Contents/Info.plist"

ditto "$WEB/dist-ps" "$APP/Contents/Resources/web"
# Offline IP to country file for the network monitor (geo/README.md).
cp "$HERE/geo/ip-country.bin" "$APP/Contents/Resources/"
# Sign with the stable local identity "PS Local Signing" (self-signed, its own keychain in
# signing/, no Apple account, no admin). macOS then knows PS by "com.cincee.ps + this certificate",
# so the Accessibility permission survives rebuilds. Keychain items do NOT: with no Apple team the login
# Keychain ties each item to the exact build (a cdhash partition), so the update hands them over
# (UpdateHandoff.swift) and every Keychain call refuses to ask (KeychainQuiet.swift). Ad hoc only as a fallback.
KC="$SIGN/ps-signing.keychain-db"; ID=C0E302F2CE304D062A50D6EBDAFF97D5F7D4B6E6
if [ -f "$KC" ] && [ -f "$SIGN/.keychain-pass" ]; then
  security unlock-keychain -p "$(cat "$SIGN/.keychain-pass")" "$KC"
  # Hardened runtime (27 Oct 2026): no code can be injected into PS, so only the genuine PS can read its
  # Keychain item or take the sign in hand over (UpdateHandoff.swift). ps.entitlements lists the exceptions.
  # rebootd is already signed (tools/helper-pin.sh): signing it again here would be fine for its cdhash, but it is
  # left exactly as pinned.
  [ -f "$APP/Contents/Resources/PSTranslate" ] && codesign --force --options runtime --keychain "$KC" --sign "$ID" --identifier com.cincee.ps.translate "$APP/Contents/Resources/PSTranslate"
  [ -d "$APP/Contents/Resources/Remote Screen.app" ] && codesign --force --options runtime --keychain "$KC" --sign "$ID" --identifier com.cincee.ps.screen "$APP/Contents/Resources/Remote Screen.app"
  # Not --deep: --deep with --identifier would sign every nested bundle again as com.cincee.ps (it once broke the old
  # middle click helper's own identity). The helpers above are signed as themselves; the outer signature seals them.
  codesign --force --options runtime --entitlements "$HERE/ps.entitlements" --keychain "$KC" --sign "$ID" --identifier com.cincee.ps "$APP"
else
  echo "WARNING: signing keychain missing, signing ad hoc (Accessibility will need granting again)"
  [ -f "$APP/Contents/Resources/PSTranslate" ] && codesign --force --sign - --identifier com.cincee.ps.translate "$APP/Contents/Resources/PSTranslate"
  [ -d "$APP/Contents/Resources/Remote Screen.app" ] && codesign --force --sign - --identifier com.cincee.ps.screen "$APP/Contents/Resources/Remote Screen.app"
  codesign --force --sign - --identifier com.cincee.ps "$APP"   # not --deep: the helpers above keep their own identifiers
fi

codesign --verify --strict --deep "$APP"   # PS and everything inside it
if [ "${NO_INSTALL:-}" != 1 ]; then
  # A running PS that has the updater installs the new build itself: same atomic swap and roll back
  # as an update from Drive, and it hands its sign in to the new build (no new sign in for the developer).
  . "$HERE/tools/installed-app.sh"; INSTALLED="$(ps_installed_app)"   # under any name (V1.36: PS can be renamed)
  SUPPORT="$HOME/Library/Application Support/PS/update"
  handed=0
  # PS_DIRECT_INSTALL=1: straight in, around the running PS's updater (release/direct-install.sh).
  if [ "${PS_DIRECT_INSTALL:-}" = 1 ]; then bash "$HERE/release/direct-install.sh" "$APP"; handed=1
  elif [ -f "$INSTALLED/Contents/Resources/update.html" ] && pgrep -qf "$INSTALLED/Contents/MacOS/PS"; then
    mkdir -p "$SUPPORT"; rm -f "$SUPPORT/local-result.json"
    printf '{"app":"%s","web":"%s"}' "$APP" "$WEB/dist-ps" > "$SUPPORT/local-request.json"
    swiftc -O "$HERE/tools/pstool.swift" -o "$HERE/build/pstool" 2>/dev/null
    "$HERE/build/pstool" notify com.cincee.ps.installLocal
    # 1.93 Grace round 3: the running Vogel answers only after its pages proved they saved at every step and the final
    # handoff (helper started, journal checked) is done, so this waits up to 2 minutes. An explicit ok:false, no answer
    # in time, or an answer that is not exactly ok:true ENDS this run: no old way install, no install-web.sh.
    for _ in $(seq 1 600); do [ -f "$SUPPORT/local-result.json" ] && break; sleep 0.2; done
    if [ "$(bash "$HERE/tools/local-install-answer.sh" "$SUPPORT/local-result.json")" = ok ]; then
      # 1.93 Grace closeout: the handoff is not the end. Only the journal's "ok" for THIS build (the new app started and
      # the helper confirmed it) counts; rolled back, failed, unconfirmed or another build is a failure: the old app and
      # its web files stay as they are, no web install, no "Installed".
      for _ in $(seq 1 "${PS_LOCAL_JOURNAL_TRIES:-150}"); do
        case "$(bash "$HERE/tools/local-install-journal.sh" "$SUPPORT/journal.json" "$BUILD")" in ok|rolledBack|failed|"another build") break ;; esac
        sleep 0.4
      done
      outcome="$(bash "$HERE/tools/local-install-journal.sh" "$SUPPORT/journal.json" "$BUILD")"
      if [ "$outcome" = ok ]; then handed=1; echo "PS installed the new build itself (sign in handed over)"
      else echo "STOP: the new build did not finish installing ($outcome). Nothing else was installed."; exit 1; fi
    else
      rm -f "$SUPPORT/local-request.json"
      echo "STOP: the running Vogel did not take the build ($(cat "$SUPPORT/local-result.json" 2>/dev/null || echo no answer in time)). Nothing else was installed."
      exit 1
    fi
  fi
  if [ "$handed" != 1 ]; then
    osascript -e 'tell application id "com.cincee.ps" to quit' >/dev/null 2>&1 || true
    # Wait until it is really gone: one PS at a time (a second one quits at once).
    for _ in $(seq 1 100); do pgrep -qf "$INSTALLED/Contents/MacOS/PS" || break; sleep 0.2; done
    # 1.93 Grace round 3: still running (its quit was refused, or it is slow): never replace it under itself.
    if pgrep -qf "$INSTALLED/Contents/MacOS/PS"; then echo "STOP: the running Vogel did not quit. Nothing was installed."; exit 1; fi
    if [ -d "$INSTALLED" ]; then mv "$INSTALLED" "$HOME/.Trash/PS-$(date +%Y%m%d-%H%M%S).app"; fi
    ditto "$APP" "$INSTALLED"
    open -g "$INSTALLED" || true
  fi
  bash "$HERE/install-web.sh" "$WEB/dist-ps"
  echo "Installed $INSTALLED (build $BUILD)"
fi
