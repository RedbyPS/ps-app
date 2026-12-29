#!/bin/bash
# One command for both: the website (cincee.com/client, LIVE) and Master, the Mac app.
# Same source, so a change can never ship to one and not the other.
#   npm run release           build both, deploy the website, install the new Master files
#   npm run release -- --app  also rebuild the Master app itself (only needed when ~/Projects/ps/mac
#                             changes; one Little Snitch prompt for the new build)
#   add --wait                this Mac's Master is NOT updated straight away either: it shows "Update available"
#                             in the gear like every other Mac and waits for the developer's Update now (V1.33).
#                             Without --wait the Mac that runs the release installs it at once (the developer asked for
#                             that release himself); every other Mac and the phone always wait for the click.
# Both also put the update where Master looks for it (ps-mac/release/publish.sh): the public channel that
# every Master reads, the developer's Macs included (staged in ps-release/, only after ps-mac/release/audit.py found
# nothing of the developer's in it). Since V1.57 Master asks the public repo's newest GitHub release, never cincee.com
# (scripts/github-channel.mjs, right after the website deploy below); cincee.com/client/ps/ and
# the legacy /client/gos/ route keep compatible downloads for Master V1.56 and older. And
# your sync folder for builds older than the channel. web-only stays web-only; --app
# also refreshes PS.dmg. The download pages read release.json there: its patch notes are public
# copy, so they are in it only once the developer approved the exact words (scripts/ps-public.mjs).
# V1.69 (the developer, 18 Nov 2026, after the G Squad's V1.68 reached his Mac and macOS dropped Accessibility and Input
# Monitoring): a tree with a layer profile (the developer's: ps-layer/profile.json) has its OWN update channel, an unlisted folder
# on the website (scripts/own-channel.mjs). Its Mac build carries that channel alone (Resources/channel.json) and trusts
# only the developer's key and certificate. Its releases go ONLY there (ps-own-release/, signed for that channel): never to the
# G Squad channel on GitHub and never to the public download folder, so friends never get his build and his Macs never
# get theirs. The G Squad's builds come from the G Squad release workflow. No layer profile: everything as before.
# V1.71: the same for his phone. Its APK carries the layer profile and asks the same unlisted folder (gos-version.json
# beside the Mac's ps-update.json). The old generic /client/gos/ route serves the last compatible public build.
# The developer's PRIVATE notes for the version (ps-notes-private.json) are never in any build, the channel or the APK:
# the audit below refuses any of their words, and they are sealed to his own vault instead (scripts/ps-private.ts),
# where only his Master shows them, as "For you" under the public ones.
#   add --fast                (with --app --wait) the faster release: once the Master web build is done, the Mac app and
#                             the phone APK build and sign side by side, then the audit and the rest as always. It
#                             first checks free memory and other heavy builds (scripts/release-fast.mjs check) and
#                             falls back to one build after the other when the Mac is busy. If either build fails,
#                             nothing is published. Every release ends with each step's time and the total.
#   add --dry-run             runs the checks and prints every step instead of doing it: nothing is built, signed,
#                             installed, deployed or sent. Only a dry run reads the PS_DRY_* overrides below (tests).
set -euo pipefail
cd "$(dirname "$0")/.."
unset NEW_YEAR_TRY VITE_NEW_YEAR_TRY   # the way to try the New Year start-up early is never in a release (src/boot/newyear.ts)
SITE=YOUR_NETLIFY_SITE_ID
# An approved shared rollout starts with its reviewed core draft PR. PS_RELEASE_PR can select its number.
# Use PS_RELEASE_SCOPE=own only for an explicitly private-only rollout.
# Options first, so a mistyped one stops before anything is built.
APPFLAG=""; WAIT=""; FAST=""; DRY=""
for a in "$@"; do case "$a" in --app) APPFLAG=1;; --wait) WAIT=1;; --fast) FAST=1;; --dry-run) DRY=1;; *) echo "unknown option $a (use --app, --wait, --fast and/or --dry-run)"; exit 1;; esac; done
[ -z "$DRY" ] || echo "Dry run (app=${APPFLAG:-0} wait=${WAIT:-0} fast=${FAST:-0}): nothing is built, signed, installed, deployed or sent."

# Each step's time, printed at the end (also when a step stops the release), so the two modes can be compared.
T0=$SECONDS; TIMES=(); MODE=slower; [ -z "$FAST" ] || MODE=faster
exec 3>&1   # a dry run prints its steps here, past any >/dev/null on the step itself
step() {   # step <label> <command...>: runs it (a dry run only prints it) and keeps its time
  local label="$1"; shift
  local t0=$SECONDS rc=0
  if [ -n "$DRY" ]; then
    echo "DRY  [$label] $*" >&3
    [ -z "${PS_DRY_SLEEP:-}" ] || sleep "$PS_DRY_SLEEP"
    case ",${PS_DRY_FAIL:-}," in *",$label,"*) rc=1;; esac
  else
    "$@" || rc=$?
  fi
  TIMES+=("$label|$((SECONDS - t0))|$rc")
  return $rc
}
run() { if [ -n "$DRY" ]; then echo "DRY  $*" >&3; else "$@"; fi; }   # a small side effect, not timed
times_on_exit() {
  local rc=$?
  if [ ${#TIMES[@]} -gt 0 ]; then node scripts/release-fast.mjs summary "$MODE" "$((SECONDS - T0))" "$rc" "${DRY:+dry}" "${TIMES[@]}" || true; fi
  exit $rc
}
trap times_on_exit EXIT

# Every release carries a NEW version number, the same for the developer's Master and the public build (the developer, 7 Nov 2026,
# after two quick fixes went out as "1.36 to 1.36": "Do not let this happen again"). So this stops when the
# version in ps-version.json is the one already live, and when the live one cannot be read. No way around it.
VER_NOW="$(node -pe 'JSON.parse(require("fs").readFileSync("ps-version.json","utf8")).version')"
if [ -n "$DRY" ] && [ -n "${PS_DRY_LIVE_VERSION:-}" ]; then VER_LIVE="$PS_DRY_LIVE_VERSION"
else VER_LIVE="$(curl -s --max-time 20 https://cincee.com/client/ps/release.json | node -pe 'try{JSON.parse(require("fs").readFileSync(0,"utf8")).version||""}catch(e){""}')"; fi
if [ -z "$VER_LIVE" ]; then
  echo "STOP: could not read the live version (https://cincee.com/client/ps/release.json). Nothing was built."
  exit 1
fi
if [ "$VER_NOW" = "$VER_LIVE" ]; then
  echo "STOP: V$VER_NOW is already live. Every release needs a new number: node scripts/ps-version.mjs bump, commit ps-version.json, get the developer's yes on the What's new words, then release. Nothing was built."
  exit 1
fi

# V1.69: the own update channel (empty: none, the public channel as before). A layer profile whose channel cannot be
# used stops here: its build would follow the G Squad channel.
OWN_URL=""; OWN_NAME=""; SHARED_PR=""
# Managers prepare the reviewed draft export with the initial release approval.
# PS_RELEASE_SCOPE=own is for a release explicitly limited to the private channel.
case "${PS_RELEASE_SCOPE:-all}" in all|own) ;; *) echo "Unknown PS_RELEASE_SCOPE (all or own)"; exit 1;; esac
if [ -f scripts/gsquad-follow.mjs ] && [ ! -f ps-layer/profile.json ]; then
  echo "STOP: this private release tree is missing its layer profile."
  exit 1
fi
if [ -f ps-layer/profile.json ]; then
  OWN_URL="$(node scripts/own-channel.mjs url)" || { echo "STOP: ps-layer/profile.json has no usable own update channel (https, an unlisted folder under /client/ps/, ending in /). Nothing was built."; exit 1; }
  OWN_NAME="$(node scripts/own-channel.mjs name)"
  if [ -f scripts/gsquad-follow.mjs ] && { [ "$OWN_NAME" != red ] || [[ "$OWN_URL" != https://cincee.com/client/ps/* ]]; }; then
    echo "STOP: the private release requires the red profile on its own website."
    exit 1
  fi
  if [ "$OWN_NAME" = red ] && [ "${PS_RELEASE_SCOPE:-all}" = all ]; then
    if [ -n "$DRY" ]; then
      SHARED_PR=dry-run
      run node scripts/open-source/shared-release.mjs preflight "$VER_NOW"
    else
      SHARED_PR="$(node scripts/open-source/shared-release.mjs preflight "$VER_NOW")" || {
        echo "Prepare the reviewed core export as a draft PR using the words approved at release kickoff, then retry. PS_RELEASE_PR can select its number."
        exit 1
      }
    fi
  fi
  if [ -z "$DRY" ]; then
    # Friends get this same number as the G Squad build (scripts/gsquad-follow.mjs, after the export): it must still be
    # free on core, or already the developer's own shared claim.
    node scripts/gsquad-follow.mjs check "$VER_NOW" || { echo "Nothing was built."; exit 1; }
    VER_OWN="$(curl -s --max-time 20 "${OWN_URL}ps-update.json" | node scripts/own-channel.mjs note-version)"
    if [ -z "$VER_OWN" ]; then
      echo "STOP: could not read the current version on your own update channel."
      exit 1
    fi
    if [ "$VER_NOW" = "$VER_OWN" ]; then
      if [ -n "$SHARED_PR" ]; then
        echo "The private copy of V$VER_NOW is already published. Complete or verify this same rollout with: node scripts/open-source/shared-release.mjs finish $VER_NOW"
        exit 1
      fi
      echo "STOP: V$VER_NOW is already live on your own channel. Every release needs a new number: node scripts/ps-version.mjs bump, commit ps-version.json, get the developer's yes on the What's new words, then release. Nothing was built."
      exit 1
    fi
    # V1.70: the newest release on the developer's channel is his copy of Jan's version: this tree must carry it first. V1.71: and
    # every version someone else claimed on core main (Jan's 1.68 never reached this tree, so the website and the developer's
    # builds ran older shared code than the G Squad build and wiped pages on everyone's account).
  fi
fi

# V1.58 (multiple developers): this script makes the release everyone gets (the cincee.com pages and the G Squad channel
# on GitHub). A private release (ps-version.json "made" says shared: false) goes only to its maker's own channel, which
# is built with tools/build.mjs after the cut over, never here. So it stops before anything is built.
if [ "$(node -pe 'const v=JSON.parse(process.argv[1]); v.shared===false?"private":"shared"' "$(node scripts/ps-version.mjs)")" = private ]; then
  echo "STOP: V$VER_NOW is marked as a private release. This script makes shared releases only (cincee.com and the G Squad channel on GitHub). Nothing was built."
  exit 1
fi

# The developer's private notes: no long dashes or HTML, checked before anything is built. The audit reads the same file and
# refuses a public build or APK holding any of their words.
node scripts/ps-private.ts check || { echo "STOP: fix the private notes first (node scripts/ps-private.ts show). Nothing was built."; exit 1; }
export PS_PRIVATE_NOTES="$PWD/ps-notes-private.json"

# A personal Supabase project (supabase/ps-core.json) is set up and updated from the kit inside the signed
# Mac app only. So a release that changes the kit must carry the app, or Macs linked to their own project
# would run new web code against an old database.
if [ -z "$APPFLAG" ] && [ -d /Applications/PS.app ]; then
  KIT_NOW="$(node -e 'import("./scripts/ps-kit.mjs").then((m) => console.log(m.kit().kit))')"
  KIT_APP="$(node -pe 'try{require("/Applications/PS.app/Contents/Resources/project-kit/kit.json").kit}catch(e){""}')"
  if [ "$KIT_NOW" != "$KIT_APP" ]; then
    echo "STOP: the Supabase project kit changed (supabase/ps-core.json or a core migration or function). Release with the app: npm run release -- --app"
    exit 1
  fi
fi

# The phone app always carries the same version as the Mac (the developer, 27 Oct 2026), even with no phone
# changes: when the staged Master GOS build is not this version yet, build it first (signed, from
# committed code only) so this deploy publishes it on its own channel. PS_NOTES = its "What's new".
GOSV="$(node -pe 'JSON.parse(process.argv[1]).name' "$(node scripts/ps-version.mjs)")"
NEED_GOS=""
if [ -n "$OWN_URL" ] && [ -z "$DRY" ] && [ ! -f ../phone/scripts/release.sh ]; then
  echo "STOP: the private phone build needs the matching ps-gos sibling."
  exit 1
fi
if [ -x ../phone/scripts/release.sh ] || [ -f ../phone/scripts/release.sh ]; then
  if [ "$(node -pe 'try{require("./gos-release/version.json").versionName}catch(e){""}')" != "$GOSV" ]; then NEED_GOS=1; fi
fi
[ -z "$DRY" ] || [ -z "${PS_DRY_GOS:-}" ] || NEED_GOS="$PS_DRY_GOS"
# The phone's "What's new" is public too (everyone gets the same APK): the developer's approved notes or nothing.
# V1.71: with an own channel the phone build carries the layer profile and its note is made for that channel (ps-gos
# release.sh reads the committed profile and stops when it is not this channel's); without one, the G Squad channel.
gos_build() { PS_UPDATE_CHANNEL="${OWN_NAME:-gsquad}" bash ../phone/scripts/release.sh "${PS_NOTES:-$(node scripts/ps-public.mjs notes-text)}" --stage-only; }
# The version the developer sees in Master on the Mac and the phone (ps-version.json, bumped by the manager
# before a release with `node scripts/ps-version.mjs bump`): this script only reads it.
write_psv() { echo "$PSV" > dist-ps/ps-version.json; }
# This Mac's Master under whatever name it has (V1.36: Master can be renamed; /Applications/PS.app when there is none).
find_installed() {
  INSTALLED=/Applications/PS.app
  if [ -f ../mac/tools/installed-app.sh ]; then . ../mac/tools/installed-app.sh; INSTALLED="$(master_installed_app)"; fi
  if [ -n "$DRY" ] && [ -n "${PS_DRY_INSTALLED:-}" ]; then INSTALLED="$PS_DRY_INSTALLED"; fi
}

# V1.69: this Mac's Master must already follow the own channel to see this release there. One that does not yet (V1.68 and
# older, no Resources/channel.json) still follows the G Squad channel: this release must carry the app and install it
# here at once (no --wait), which moves this Mac over. Dry runs skip the look.
if [ -n "$OWN_URL" ] && [ -z "$DRY" ]; then
  find_installed
  if [ -d "$INSTALLED" ] && [ "$(node scripts/own-channel.mjs installed "$INSTALLED")" != "$OWN_URL" ] && { [ -z "$APPFLAG" ] || [ -n "$WAIT" ]; }; then
    echo "STOP: Master on this Mac ($INSTALLED) does not follow your own update channel yet, so it would never see this release there. Release this one with the app and without --wait (it installs here at once and moves this Mac over): npm run release -- --app. Nothing was built."
    exit 1
  fi
fi

# --fast: can the two builds run side by side at all? If not, say why in one line and release as normal.
if [ -n "$FAST" ]; then
  find_installed
  WHY_NOT="$(node -e 'import("./scripts/release-fast.mjs").then((m) => { const r = m.fastPossible({ needPhone: !!process.argv[1], needMac: !!process.argv[2], wait: !!process.argv[3], installed: process.argv[4] === "1" }); console.log(r.ok ? "" : r.why); })' "$NEED_GOS" "$APPFLAG" "$WAIT" "$([ -d "$INSTALLED" ] && echo 1 || echo 0)")"
  if [ -n "$WHY_NOT" ]; then echo "Faster release: $WHY_NOT; the normal order is used."; FAST=""; MODE="slower (asked for faster)"; fi
fi

if [ -z "$FAST" ]; then
  # The normal (slower) release: the phone app, the Master web files, then the Mac app, one after another.
  if [ -n "$NEED_GOS" ]; then step phone gos_build; fi

  step web npm run build:ps     # Master: dist-ps/ (To-do page only, same code)
  PSV="$(node scripts/ps-version.mjs)"
  run write_psv
  KIND=web
  find_installed
  if [ -n "$APPFLAG" ] || [ ! -d "$INSTALLED" ]; then
    KIND=app
    if [ -n "$WAIT" ]; then
      step mac env NO_INSTALL=1 SKIP_WEB=1 bash ../mac/build.sh   # builds build/PS.app only: this Mac's Master waits for the click too
    else
      step mac env SKIP_WEB=1 bash ../mac/build.sh   # builds and installs Master on this Mac
    fi
  fi
else
  # The faster release. Both builds need the Master web files first (the Mac app carries dist-ps/), so that goes alone.
  step web npm run build:ps
  PSV="$(node scripts/ps-version.mjs)"
  run write_psv
  KIND=app
  # Right before the heavy part: enough memory, and not too many other builds? Otherwise one after the other.
  CHECK=(node scripts/release-fast.mjs check)
  if [ -n "$DRY" ] && [ -n "${PS_DRY_MEMORY:-}" ]; then CHECK+=("--assume=$PS_DRY_MEMORY"); fi
  if ! "${CHECK[@]}"; then
    MODE="slower (fell back from faster)"
    step phone gos_build
    step mac env NO_INSTALL=1 SKIP_WEB=1 bash ../mac/build.sh   # --fast always has --wait: builds build/PS.app only
  else
    PAR="$(mktemp -d)"
    par() {   # par <label> <command...>: in the background, every line marked with its label, time and result kept
      local label="$1"; shift
      (
        t0=$SECONDS; rc=0
        if [ -n "$DRY" ]; then
          echo "[$label] DRY  $*"
          [ -z "${PS_DRY_SLEEP:-}" ] || sleep "$PS_DRY_SLEEP"
          case ",${PS_DRY_FAIL:-}," in *",$label,"*) rc=1;; esac
        else
          "$@" 2>&1 < /dev/null | while IFS= read -r l || [ -n "$l" ]; do printf '[%s] %s\n' "$label" "$l"; done || rc=$?
        fi
        echo "$label|$((SECONDS - t0))|$rc" > "$PAR/$label.time"
        exit $rc
      ) &
    }
    killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill -TERM "$1" 2>/dev/null || true; }
    TB=$SECONDS
    par phone gos_build; PID_PHONE=$!
    par mac env NO_INSTALL=1 SKIP_WEB=1 bash ../mac/build.sh; PID_MAC=$!   # builds build/PS.app only, never installs
    # Ctrl+C stops both builds (the shell does not pass it to background jobs by itself). Nothing is published.
    trap 'echo "Stopping both builds. Nothing was published."; killtree $PID_PHONE; killtree $PID_MAC; exit 130' INT TERM
    SAID=""; WARNED=""; TICK=0
    while [ ! -f "$PAR/phone.time" ] || [ ! -f "$PAR/mac.time" ]; do
      for l in phone mac; do
        if [ -f "$PAR/$l.time" ] && [ "${SAID#*$l}" = "$SAID" ]; then
          SAID="$SAID $l"
          NAME=phone; OTHER=mac; [ "$l" = phone ] || { NAME=Mac; OTHER=phone; }
          if [ "$(cut -d'|' -f3 "$PAR/$l.time")" != 0 ]; then
            if [ -f "$PAR/$OTHER.time" ]; then echo "The $NAME build FAILED. Nothing will be published."
            else echo "The $NAME build FAILED. Letting the other build finish so nothing is left half done; nothing will be published."; fi
          elif [ ! -f "$PAR/$OTHER.time" ]; then
            echo "The $NAME build is done; waiting for the other one."
          fi
        fi
      done
      TICK=$((TICK + 1))
      if [ -z "$DRY" ] && [ -z "$WARNED" ] && [ $((TICK % 8)) -eq 0 ] && [ "$(sysctl -n kern.memorystatus_vm_pressure_level 2>/dev/null || echo 1)" = 4 ]; then
        WARNED=1; echo "WARNING: macOS reports critical memory pressure. Ctrl+C stops both builds (nothing is published); release again without --fast."
      fi
      sleep 2
    done
    RC_PHONE=0; wait $PID_PHONE || RC_PHONE=$?
    RC_MAC=0; wait $PID_MAC || RC_MAC=$?
    trap - INT TERM
    TIMES+=("both|$((SECONDS - TB))|$(( RC_PHONE || RC_MAC ))" "$(cat "$PAR/phone.time")" "$(cat "$PAR/mac.time")")
    rm -rf "$PAR"
    if [ "$RC_PHONE" != 0 ] || [ "$RC_MAC" != 0 ]; then
      echo "STOP: the $([ "$RC_PHONE" != 0 ] && echo "phone")$([ "$RC_PHONE" != 0 ] && [ "$RC_MAC" != 0 ] && echo " and the ")$([ "$RC_MAC" != 0 ] && echo "Mac") build failed (see the lines marked [phone] and [mac] above). Nothing was published: no deploy, no channel, no notes."
      exit 1
    fi
  fi
fi

# V1.71: the developer's phone asks his own channel folder too (its APK carries his layer profile). The staged phone build must be
# this version and made for that channel, or postbuild.mjs would not put it there and his phone would never see it.
if [ -n "$OWN_URL" ] && { [ -n "$NEED_GOS" ] || [ -f ../phone/scripts/release.sh ]; }; then
  run node scripts/own-channel.mjs phone gos-release "$GOSV" || { echo "STOP: the phone build in gos-release/ cannot go to your own channel (above), so your phone would not see this release. Build it again: bash ../phone/scripts/release.sh with PS_UPDATE_CHANNEL=$OWN_NAME. Nothing was published."; exit 1; }
  if [ "$OWN_NAME" = red ]; then run bash ../phone/scripts/release.sh --verify-staged-red; fi
fi

# The channel, staged in a copy first: it replaces its folder only when the audit is clean. The public channel
# (ps-release/, cincee.com/client/ps/ and the G Squad channel on GitHub), or V1.69 with an own channel only that
# (ps-own-release/, signed for it alone; postbuild.mjs puts it in its unlisted folder).
CH=ps-release; [ -z "$OWN_URL" ] || CH=ps-own-release
run mkdir -p "$CH"
PUB="$(mktemp -d)/$CH"; run cp -R "$CH" "$PUB"
# The Mac's gear menu shows the developer's approved notes under the version (none until he approved them).
export PS_NOTES="$(node scripts/ps-public.mjs notes-text 2>/dev/null || true)"
# V1.52: and the earlier versions' approved notes (last 20), so an update across several versions shows every skipped one.
export PS_HISTORY="$(node scripts/ps-public.mjs history-json 2>/dev/null || echo '[]')"
if [ "$KIND" = app ]; then step stage env PS_RELEASE_OUT="$PUB" PS_UPDATE_CHANNEL="${OWN_NAME:-gsquad}" PS_FLAVOUR="$OWN_NAME" bash ../mac/release/publish.sh app dist-ps ../mac/build/PS.app
else step stage env PS_RELEASE_OUT="$PUB" PS_UPDATE_CHANNEL="${OWN_NAME:-gsquad}" PS_FLAVOUR="$OWN_NAME" bash ../mac/release/publish.sh web dist-ps; fi
# Stop before updating any destination if either staged artifact fails its audit.
GOSOK=""
if [ -n "$NEED_GOS" ] || [ -f gos-release/version.json ]; then
  step audit-apk python3 -I ../mac/release/audit.py gos-release
  GOSOK=gos-release
fi
step audit python3 -I ../mac/release/audit.py "$PUB"
swap_channel() {
  rm -rf "$CH.old" && mv "$CH" "$CH.old" || return 1
  if ! mv "$PUB" "$CH"; then mv "$CH.old" "$CH"; return 1; fi
  rm -rf "$CH.old" || return 1
  [ -n "$OWN_URL" ] || node scripts/ps-public.mjs stage ps-release $GOSOK
}
step channel swap_channel
node scripts/ps-public.mjs approved || echo "Public patch notes for this version are not approved by the developer yet: release.json has no notes (node scripts/ps-public.mjs show)."

# The build prompt page (cincee.com/client/build/<path>/): the newest prompt, encrypted again. A STOP
# here (the prompt holds something of the developer's) only keeps the page's last good version.
# The developer's private notes for this version go to his vault only, sealed to his key (only his Master opens them). His Master
# shows them next to the update in the gear and in the What's new panel. A failed drop never stops the release.
step notes node scripts/ps-private.ts drop || echo "The developer's private notes did not reach his vault: send them again with node scripts/ps-private.ts drop"
step site npm run build        # website: dist/ (strict CSP headers, version.json; copies client/gos and client/ps)
step deploy netlify deploy --prod --no-build --dir=dist --site "$SITE"   # Master 1.88: never let netlify-cli rebuild (the 1.87 deviation): deploy the built bytes
# V1.57: the same channel on GitHub, where Master V1.57 and newer look (no addresses for the developer there): a release v<version>
# with exactly the files the notes name, marked latest, then the website's web-version.json. After the deploy, so the
# website's note never points at a build that is not live yet. Only a clean channel goes up. A failure stops nothing
# that already happened; it says how to send it again.
if [ -n "$OWN_URL" ]; then
  echo "Your own release: it went to your own update channel only, never to the G Squad channel on GitHub, so friends' Master never gets your build and yours never gets theirs."
  if [ -n "$SHARED_PR" ]; then echo "Private channel published. Shared release is in progress."; fi
else
  step github node scripts/github-channel.mjs publish || { echo "STOP: the GitHub channel was not updated, so Master V1.57 and newer do not see this release yet. Send it again: node scripts/github-channel.mjs publish"; exit 1; }
fi

# Once the private deploy is live, a legacy Drive failure must not strand the shared rollout.
DRIVE_RC=0; PAGE_RC=0
if [ -n "$GOSOK" ] && [ -f ../phone/scripts/release.sh ]; then
  run bash ../phone/scripts/release.sh --copy-staged-to-drive || DRIVE_RC=$?
fi
if [ "$KIND" = app ]; then
  # Google Drive, for older builds. V1.69 hotfix: signed for the same channel as the release (the developer's own: "red"), so the
  # Drive copy is never labelled for the G Squad channel. Drive only: nothing here goes to GitHub.
  step drive env PS_UPDATE_CHANNEL="${OWN_NAME:-gsquad}" PS_FLAVOUR="$OWN_NAME" bash ../mac/release/publish.sh app dist-ps ../mac/build/PS.app || DRIVE_RC=$?
else
  # Without --wait: an open Master on this Mac reloads itself to it within about 20 s (the developer asked for this release).
  [ -n "$WAIT" ] || step install bash ../mac/install-web.sh dist-ps
  step drive env PS_UPDATE_CHANNEL="${OWN_NAME:-gsquad}" PS_FLAVOUR="$OWN_NAME" bash ../mac/release/publish.sh web dist-ps || DRIVE_RC=$?
fi
[ -z "$WAIT" ] || echo "Master on this Mac was left as it is: it shows Update available in the gear within 30 minutes (or on Check) and updates when the developer clicks Update now."
if [ -n "$SHARED_PR" ]; then
  step shared node scripts/open-source/shared-release.mjs finish "$VER_NOW" "$SHARED_PR" || {
    echo "Private channel published. Shared release incomplete. Resume with: node scripts/open-source/shared-release.mjs finish $VER_NOW"
    exit 1
  }
  # Master 1.89: the public pages (cincee.com/ps-app-mac and the vault's download buttons) read /client/ps/release.json. With
  # an own channel nothing wrote it after V1.67 (the stage line in swap_channel is skipped), so they kept offering 1.67.
  # It is written here, and only now: the G Squad build everyone can download is published and verified. The notes are
  # in it only with the developer's own yes on the exact words (ps-layer/site-approvals.json). A failure never undoes the release;
  # the pages keep their last good file and the line below says how to send it again.
  # Master 1.90: this is a second website deploy that has never run in a release yet, so it is off unless the developer approved it for
  # this release: PS_PUBLIC_PAGE=approved runs it. Anything else leaves the public pages exactly as they are.
  if [ "${PS_PUBLIC_PAGE:-}" = approved ]; then
    step page node scripts/public-page.mjs "$VER_NOW" || {
      PAGE_RC=$?
      echo "The public pages still show the last version. Send them again: node scripts/public-page.mjs $VER_NOW"
    }
  else
    echo "Public pages left as they are (the page step runs only with PS_PUBLIC_PAGE=approved)."
  fi
fi
if [ "$DRIVE_RC" -ne 0 ]; then echo "Legacy Drive copy needs a retry."; exit "$DRIVE_RC"; fi
if [ "$PAGE_RC" -ne 0 ]; then exit "$PAGE_RC"; fi
if [ -n "$DRY" ]; then echo "Dry run finished: nothing was built, signed, installed, deployed or sent."; exit 0; fi
if [ "$OWN_NAME" = red ] && [ "${PS_RELEASE_SCOPE:-all}" = own ]; then echo "Private-only rollout complete for V$VER_NOW."; exit 0; fi
echo "Released Master $(node -pe 'const v=JSON.parse(process.argv[1]); v.name+" · "+v.keyword' "$PSV"): website and Master are on the same code ($(cat dist-ps/version.json))."
