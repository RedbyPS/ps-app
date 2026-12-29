#!/bin/bash
# Builds PS.app from the SAME web code as the website (~/Projects/ps/web, --mode ps),
# installs it in /Applications and installs the web files Master reads.
# Signed with the developer's own "PS Local Signing" certificate (signing/, no Apple Developer account), so
# the Accessibility permission survives rebuilds. A running Master installs the new build itself and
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
# The translation model is NOT in the app: Master downloads it once, on the developer's click, into Application Support.
if ! bash "$HERE/tools/translate/build-helper.sh" "$APP/Contents/Resources/PSTranslate" > "$(dirname "$APP")/translate-build.log" 2>&1; then
  echo "WARNING: the translator helper did not build (see $(dirname "$APP")/translate-build.log); Minecraft mode says so"
  rm -f "$APP/Contents/Resources/PSTranslate"
fi
mkdir -p "$APP/Contents/Resources/translate"
cp "$HERE"/translate/*.txt.gz "$APP/Contents/Resources/translate/"
mkdir -p "$APP/Contents/Library/LaunchDaemons"
cp "$HERE/Helper/com.cincee.ps.rebootd.plist" "$APP/Contents/Library/LaunchDaemons/"
# Force Touch middle click: since Master 1.90 it runs inside Master itself (Sources/MiddleClick*.swift, under Master's own
# Accessibility permission). The old helper app is no longer built or bundled, and this build reads no separate middle
# click source folder. Info.plist says PSMiddleClickInProcess = true, which Jan's watcher and the export checks read
# instead of looking for the helper (tests/middleclick-inproc-package-test.sh keeps it so).
# Master 1.69: "Remote Screen.app", the remote screen's own Dock app (tools/remote-screen-app; Master copies it to ~/Applications
# only on the person's click). Signed below like the translator helper. A build without it still works (no Dock app button).
bash "$HERE/tools/remote-screen-app/build.sh" "$APP/Contents/Resources" || { echo "WARNING: the Remote Screen Dock app did not build"; rm -rf "$APP/Contents/Resources/Remote Screen.app"; }
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
# Finder, the Dock, Launchpad, Spotlight, the menu bar and notifications read the app's name from here:
# ui/InfoPlist.strings says Master. A fresh install is "Master.app"; a folder a person renamed keeps its own name.
# old name: Info.plist itself keeps "PS", so macOS shows Master for a PS.app folder; "PS app.app" and Vogel.app keep showing their folder name in Finder (never moved).
# The bundle id, the executable and the signature identity do not change.
mkdir -p "$APP/Contents/Resources/en.lproj"
cp "$HERE/ui/InfoPlist.strings" "$APP/Contents/Resources/en.lproj/InfoPlist.strings"
# The build number the updater compares (UTC yymmddHHMM, so a later build is always a bigger number).
BUILD="${PS_BUILD:-$(date -u +%y%m%d%H%M)}"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD" "$APP/Contents/Info.plist"
# The version the developer sees, one for the Mac and the phone (web/ps-version.json): "V1.07 · Wisdom".
PSV="$(node "$WEB/scripts/ps-version.mjs")"
# Master 1.88 (review finding 14): the web files carry that same record (dist-ps/ps-version.json) when the build that made them
# did not write it (the G Squad workflow, a friend's build): written once here, before the app takes its web files, so the
# app and the web zip match. A private release writes it itself first (release.sh write_psv) and it is kept.
[ -f "$WEB/dist-ps/ps-version.json" ] || printf '%s\n' "$PSV" > "$WEB/dist-ps/ps-version.json"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $(node -pe 'JSON.parse(process.argv[1]).version' "$PSV")" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Delete :PSKeyword" "$APP/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :PSKeyword string $(node -pe 'JSON.parse(process.argv[1]).keyword' "$PSV")" "$APP/Contents/Info.plist"
# 2.00: is the new Mac design in this build (Sources/MacDesignCore.swift)? By itself from version 1.94. The page's own flag for an
# earlier or later build (VITE_MASTER_MAC=1 or 0) goes into the app too, so the page and the app always agree.
/usr/libexec/PlistBuddy -c "Delete :MasterMacDesign" "$APP/Contents/Info.plist" 2>/dev/null || true
# The New Year start-up (Sources/NewYear.swift): by itself from version 1.94, or the page's own flag. MasterNewYearTry only in a build to try
# it before 1 January (NEW_YEAR_TRY=1). A release drops that wish first (web scripts/release.sh).
/usr/libexec/PlistBuddy -c "Delete :MasterNewYear" "$APP/Contents/Info.plist" 2>/dev/null || true
[ -z "${VITE_NEW_YEAR:-}" ] || /usr/libexec/PlistBuddy -c "Add :MasterNewYear string $VITE_NEW_YEAR" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Delete :MasterNewYearTry" "$APP/Contents/Info.plist" 2>/dev/null || true
[ "${NEW_YEAR_TRY:-0}" != 1 ] || /usr/libexec/PlistBuddy -c "Add :MasterNewYearTry string 1" "$APP/Contents/Info.plist"
[ -z "${VITE_MASTER_MAC:-}" ] || /usr/libexec/PlistBuddy -c "Add :MasterMacDesign string $VITE_MASTER_MAC" "$APP/Contents/Info.plist"
# 2.00: website rules (Sources/SiteRules.swift). By themselves from version 1.94; MASTER_SITE_RULES=1 or 0 for this build only. The page asks the app.
/usr/libexec/PlistBuddy -c "Delete :MasterSiteRules" "$APP/Contents/Info.plist" 2>/dev/null || true
[ -z "${MASTER_SITE_RULES:-}" ] || /usr/libexec/PlistBuddy -c "Add :MasterSiteRules string $MASTER_SITE_RULES" "$APP/Contents/Info.plist"
# The update card and install screen (Sources/UpdateUI.swift): built in, so they work without the web files.
cp "$HERE/ui/update.html" "$APP/Contents/Resources/update.html"
# The converter at the search bar (Sources/MoneyBar.swift): the web side's own reading, core/currency.ts, as one small script that
# macOS's JavaScriptCore runs in the app, and the table of rates the app starts with. A web tree without it builds as before.
if [ -f "$WEB/src/money-mac.ts" ]; then
  "$WEB/node_modules/.bin/esbuild" "$WEB/src/money-mac.ts" --bundle --minify --format=iife --target=safari16 --legal-comments=none --log-level=warning --outfile="$APP/Contents/Resources/money.js"
  cp "$WEB/src/core/money-rates.json" "$APP/Contents/Resources/money-rates.json"
fi
# "Connect your own Supabase" (Sources/ProjectSetup.swift): its window, and the kit it sets a project up with
# (core migrations and the sign in function from web supabase/ps-core.json, each with its SHA-256).
cp "$HERE/ui/supabase.html" "$APP/Contents/Resources/supabase.html"
# V1.49: the token guide's step card (Sources/SetupGuide.swift), docked beside the browser.
cp "$HERE/ui/guide.html" "$APP/Contents/Resources/guide.html"
# Master 1.67: the Hatch update and start scenes (Sources/Hatch.swift) and the icon they build (512 px is plenty on screen).
cp "$HERE/ui/hatch.html" "$APP/Contents/Resources/hatch.html"
# Master 1.72: from icon/hatch-1024.png, the app icon without Apple's margin (icon/make-icons.py), so the scene builds it
# as big as before; a tree without it uses the app icon itself.
HATCH_ICON="$HERE/icon/hatch-1024.png"; [ -f "$HATCH_ICON" ] || HATCH_ICON="$HERE/icon/icon-1024.png"
sips -Z 512 "$HATCH_ICON" --out "$APP/Contents/Resources/hatch-icon.png" >/dev/null
# Master Cake: the boot animation and the logo reveal (Sources/Cake.swift), their two icon pictures (the old white Master icon
# and the knight globe, as on the approved demo), and the Anton font with its licence (SIL Open Font License 1.1, which
# must travel with the font). The small version line is Menlo: VT323 carries its author's email, which the audit blocks.
cp "$HERE/ui/cake.html" "$HERE/ui/cake-old.webp" "$HERE/ui/cake-new.webp" "$HERE/ui/cake-anton.ttf" "$HERE/ui/cake-anton-OFL.txt" "$APP/Contents/Resources/"
cp "$HERE/ui/update-scenes.html" "$APP/Contents/Resources/"
# Master 1.90 Nebula: the one start scene of 1.90 (Cake.swift, CakeCore.isNebula).
cp "$HERE/ui/nebula.html" "$APP/Contents/Resources/"
# Master 1.91 Dr. Vogel: the start scene of the release named Dr. Vogel (Cake.swift, CakeCore.isMaster), with the developer's logo as supplied.
cp "$HERE/ui/master.html" "$HERE/ui/master-logo.png" "$APP/Contents/Resources/"
# The Master release: the snow scene (Cake.swift, CakeCore.isSnow), the developer's logo and where the M is in it.
cp "$HERE/ui/snow.html" "$HERE/ui/snow-logo.webp" "$HERE/ui/snow-matte.webp" "$APP/Contents/Resources/"
cp "$HERE/ui/newyear.html" "$APP/Contents/Resources/"   # the New Year scene, with the same two pictures (NewYear.swift)
# Master 1.91: the Claude widget connector's way in for Claude Desktop and Claude Code on this Mac, shipped unchanged inside the
# signed app so every install has it at a stable path: <the app>/Contents/Resources/ps-widget-mcp.mjs, run with node. It
# only passes lines to Master's private Unix socket (WidgetConn.swift); the connector stays off until it is switched on.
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
      || { echo "STOP: ps-layer/profile.json has no usable own update channel (https, ending in /), so this Master would follow the G Squad channel. Nothing was installed."; exit 1; }
    # Master 1.71 (the developer: the Tab list and the island over 1Password and Signal are two rules per BUILD): the layer profile's
    # two rules ALONE as Resources/build-rules.json (Sources/Profile.swift layerRules), so this build says them itself
    # for every account, also before anyone has signed in (the developer's: both false). Nothing else of the profile comes along.
    # A layer profile that cannot be read stops the build.
    node -e 'const fs=require("fs"); const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); const r={}; for (const k of ["tabOverProtectedApps","islandOverProtectedApps"]) if (p.rules && typeof p.rules[k]==="boolean") r[k]=p.rules[k]; if (Object.keys(r).length) fs.writeFileSync(process.argv[2], JSON.stringify(r)+"\n")' \
      "$WEB/ps-layer/profile.json" "$APP/Contents/Resources/build-rules.json" \
      || { echo "STOP: ps-layer/profile.json could not be read for its rules (Tab and the island over 1Password and Signal). Nothing was installed."; exit 1; }
    # Master 1.88 carry187 (Sources/CarryCore.swift allowed): the layer profile's name ALONE as Resources/build-layer.json, so the
    # build knows it is that person's private build (the developer's: "red"; only the developer's looks for a 1.87 backup in Downloads).
    node -e 'const f=require("fs"); const n=JSON.parse(f.readFileSync(process.argv[1],"utf8")).name; if (typeof n==="string" && /^[a-z][a-z0-9]{0,31}$/.test(n)) f.writeFileSync(process.argv[2], JSON.stringify({ name: n })+"\n")' \
      "$WEB/ps-layer/profile.json" "$APP/Contents/Resources/build-layer.json" \
      || { echo "STOP: ps-layer/profile.json could not be read for its name. Nothing was installed."; exit 1; }
  fi
fi

# Icon: to swap the logo, replace icon/master-source.png and run icon/make-master-icons.mjs (plain Node). It writes
# icon/icon-1024.png (the developer's picture, only resized), icon/icon-small-1024.png (the same picture cropped closer, for the
# 16 and 32 pixel entries, so the M stays readable) and icon/hatch-1024.png (rounded, for the update scenes).
# The older icon stays as icon/cake-icon-1024.png with its own maker, icon/make-icons.py.
# Master 1.72 (the developer: a new icon must show at once after the update): the icns is named after its own content,
# AppIcon-<first 10 of the SHA-256 of both pictures>, and Info.plist's CFBundleIconFile names it, so a new picture is a new file
# that Finder, the Dock and Launch Services have never cached. The same picture gives the same name every build.
ICON_NAME="AppIcon-$(cat "$HERE/icon/icon-1024.png" "$HERE/icon/icon-small-1024.png" | shasum -a 256 | cut -c1-10)"
ICONSET="$(dirname "$APP")/AppIcon.iconset"
rm -rf "$ICONSET"; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  d=$((s * 2)); one=icon-1024; two=icon-1024
  [ $s -gt 32 ] || one=icon-small-1024
  [ $d -gt 32 ] || two=icon-small-1024
  sips -z $s $s "$HERE/icon/$one.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $d $d "$HERE/icon/$two.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/$ICON_NAME.icns"
/usr/libexec/PlistBuddy -c "Set :CFBundleIconFile $ICON_NAME" "$APP/Contents/Info.plist"

ditto "$WEB/dist-ps" "$APP/Contents/Resources/web"
# Offline IP to country file for the network monitor (geo/README.md).
cp "$HERE/geo/ip-country.bin" "$APP/Contents/Resources/"
# Sign with the stable local identity "PS Local Signing" (self-signed, its own keychain in
# signing/, no Apple account, no admin). macOS then knows Master by "com.cincee.ps + this certificate",
# so the Accessibility permission survives rebuilds. Keychain items do NOT: with no Apple team the login
# Keychain ties each item to the exact build (a cdhash partition), so the update hands them over
# (UpdateHandoff.swift) and every Keychain call refuses to ask (KeychainQuiet.swift). Ad hoc only as a fallback.
KC="$SIGN/ps-signing.keychain-db"; ID=C0E302F2CE304D062A50D6EBDAFF97D5F7D4B6E6
if [ -f "$KC" ] && [ -f "$SIGN/.keychain-pass" ]; then
  security unlock-keychain -p "$(cat "$SIGN/.keychain-pass")" "$KC"
  # Hardened runtime (27 Oct 2026): no code can be injected into Master, so only the genuine Master can read its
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

codesign --verify --strict --deep "$APP"   # Master and everything inside it
if [ "${NO_INSTALL:-}" != 1 ]; then
  # A running Master that has the updater installs the new build itself: same atomic swap and roll back
  # as an update from Drive, and it hands its sign in to the new build (no new sign in for the developer).
  . "$HERE/tools/installed-app.sh"; INSTALLED="$(master_installed_app)"   # under any name (V1.36: Master can be renamed)
  SUPPORT="$HOME/Library/Application Support/PS/update"
  handed=0
  # PS_DIRECT_INSTALL=1: straight in, around the running Master's updater (release/direct-install.sh).
  if [ "${PS_DIRECT_INSTALL:-}" = 1 ]; then bash "$HERE/release/direct-install.sh" "$APP"; handed=1
  elif [ -f "$INSTALLED/Contents/Resources/update.html" ] && pgrep -qf "$INSTALLED/Contents/MacOS/PS"; then
    mkdir -p "$SUPPORT"; rm -f "$SUPPORT/local-result.json"
    printf '{"app":"%s","web":"%s"}' "$APP" "$WEB/dist-ps" > "$SUPPORT/local-request.json"
    swiftc -O "$HERE/tools/pstool.swift" -o "$HERE/build/pstool" 2>/dev/null
    "$HERE/build/pstool" notify com.cincee.ps.installLocal
    # 1.93 Grace round 3: the running Master answers only after its pages proved they saved at every step and the final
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
      if [ "$outcome" = ok ]; then handed=1; echo "Master installed the new build itself (sign in handed over)"
      else echo "STOP: the new build did not finish installing ($outcome). Nothing else was installed."; exit 1; fi
    else
      rm -f "$SUPPORT/local-request.json"
      echo "STOP: the running Master did not take the build ($(cat "$SUPPORT/local-result.json" 2>/dev/null || echo no answer in time)). Nothing else was installed."
      exit 1
    fi
  fi
  if [ "$handed" != 1 ]; then
    osascript -e 'tell application id "com.cincee.ps" to quit' >/dev/null 2>&1 || true
    # Wait until it is really gone: one Master at a time (a second one quits at once).
    for _ in $(seq 1 100); do pgrep -qf "$INSTALLED/Contents/MacOS/PS" || break; sleep 0.2; done
    # 1.93 Grace round 3: still running (its quit was refused, or it is slow): never replace it under itself.
    if pgrep -qf "$INSTALLED/Contents/MacOS/PS"; then echo "STOP: the running Master did not quit. Nothing was installed."; exit 1; fi
    if [ -d "$INSTALLED" ]; then mv "$INSTALLED" "$HOME/.Trash/Master-$(date +%Y%m%d-%H%M%S).app"; fi
    ditto "$APP" "$INSTALLED"
    open -g "$INSTALLED" || true
  fi
  bash "$HERE/install-web.sh" "$WEB/dist-ps"
  echo "Installed $INSTALLED (build $BUILD)"
fi
