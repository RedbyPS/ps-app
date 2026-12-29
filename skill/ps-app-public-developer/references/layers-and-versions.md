# Your layer, your profile, versions and releases (since V1.58)

Read `layers/README.md` in core first; this file is the how to for a person working with this skill. If the code
and this file disagree, the code wins.

## The picture

- **Core** = the public repo RedbyPS/ps-app. Shared code only.
- **Your layer** = your own private files, in a folder next to your core clone (for example `../ps-sam-layer/`),
  ideally its own private git repo. Never inside core, never pushed to core.
- **Your profile** = `profile.json` in your layer: who the build is for, its update channel, which features are
  on, the per build rules.
- `node tools/build.mjs <your layer.json> all` copies core's tracked files and your layer into
  `.build/<release name>/` and builds there. Nothing in core changes.

No layer at all gives the G Squad build (`node tools/build.mjs gsquad ...`, profile `profiles/gsquad.json`).

## First time setup

### 1. Core

Check first whether the person may push branches to RedbyPS/ps-app:

```bash
gh repo view RedbyPS/ps-app --json viewerPermission --jq .viewerPermission
```

- `WRITE`, `MAINTAIN` or `ADMIN`: clone it directly (`gh repo clone RedbyPS/ps-app ps`). Branches go straight to
  RedbyPS/ps-app, which is what auto merge needs.
- Anything else: the owner has not given them write access yet. Use a fork (`references/contributing.md`), and tell
  them plainly that pull requests from a fork never merge by themselves (the owner merges them) and that they can
  not claim version numbers until the owner adds them.

Then, in the clone: `cd web && cp .env.example .env && npm ci`.

### 2. The layer

Make the folder next to the clone and ask the person before making a GitHub repo for it (if they want one, it is
`gh repo create <their login>/ps-<release name>-layer --private`, only on their yes):

```
../ps-<release name>-layer/
  layer.json
  profile.json
  features.json      optional: this person's private features
  web/ mac/ phone/   their files, at the same paths as in core
```

`layer.json` (the fields are explained in core's `layers/README.md`):

```json
{
  "schema": 1,
  "name": "<release name>",
  "owner": "<their GitHub login>",
  "replace": { "web": [] },
  "add":     { "web": [] },
  "remove":  { "mac": [] },
  "pinned":  {},
  "local":   { "web": [".env"] },
  "audit":   null
}
```

`profile.json`, starting from the G Squad profile:

```json
{
  "schema": 1,
  "name": "<release name>",
  "display": "<their name>",
  "channel": { "kind": "local" },
  "othersShared": "off",
  "features": {},
  "rules": {
    "tabOverProtectedApps": true,
    "islandOverProtectedApps": true
  }
}
```

- `name` is their private release name from `contributors.md`. Never `gsquad`, never `red`, never someone else's.
- `channel` `local`: their build never updates by itself; they install each of their own builds. (A person with
  their own https server may use `{"kind": "url", "url": "https://.../", "key": "<their own update public key>"}`;
  only if they ask, and never the G Squad channel.) Since V1.71 a `folder` channel on their own Mac gets them their
  own copy of every new version, waiting for their click: "Your own copy of every new version" below.
- Every own build names a channel of its own (`local`, `url` or `folder`). Since V1.71 `tools/build.mjs` stops a
  layer build that does not: such a Master would follow the G Squad channel and the next G Squad release would replace
  it. A Master signed by neither the owner nor the G Squad that has no profile at all takes no updates.
- `othersShared` `off`: features other people shared stay off in their build until they switch each one on in
  "From the squad". `on` would switch them all on, as in the G Squad build. Their choice; `off` is the safe default.
- `rules`: the two 1Password and Signal rules, kept separate, copied from `profiles/gsquad.json`. A profile can only
  narrow the per account answer, never widen it. Change them only if the person asks, and test both.

### 3. The guard

```bash
node tools/guard.mjs --install --layer ../ps-<release name>-layer/layer.json
```

It becomes the `pre-push` hook of the core clone. Do it in every core clone and worktree the person pushes from.

### 4. Prove it builds

```bash
node tools/build.mjs ../ps-<release name>-layer/layer.json all --check --tests
```

Some web tests already fail on a clean `main`; `--allow-fail a,b` names those (file names without `.test.ts`).
Only allow ones that fail on `main` too, and say which.

## What goes in a layer

- **`add`**: new files core does not have. The best kind: core moving on never clashes with them.
- **`replace`**: swap a plug point (`layers/plugpoints.json`) for your own file, same path, same export names.
  Never to rebuild the owner's left out features.
- **`pinned`**: your own change to a core file. Keep these few and small. When core's file moves on, the build
  merges both changes; a clean merge says "re-pin" (run the build with `--repin` to save it), a clash stops with
  the file name: merge it by hand in the layer, then pin the new core blob.
- **`local`**: files copied into the build but never committed anywhere (`web/.env`).
- When core changes something your layer depends on (for example a plug point gains an export), your build stops
  at `tsc` or the Swift type check with the file name. Fix the layer; never change core just to fit a layer.

A private feature can have an entry in the layer's own `features.json` (`scope` "private", `owner` = release name).
Its id must not clash with any id in core's `features.json`.

## Shared features, the registry and "From the squad"

Core's `features.json` lists every shared feature. For a new shared feature add an entry like:

```json
{ "id": "corner-clock", "name": "Corner clock", "owner": "sam", "scope": "shared", "since": "1.59",
  "parts": ["web"], "default": "on" }
```

and ask `feature("corner-clock")` in web code (`web/src/core/features.ts`), `Features.on("corner-clock")` on the
Mac, `Features.on(ctx, "corner-clock")` on the phone. The checks refuse an id used in code that is not in a
registry, a duplicate id, and a shared entry that no code uses.

Is a feature on?

- made by `core` or by this build's own person: its default, then the profile's `features` override;
- made by someone else: on only if the profile's `othersShared` lets it, then the profile's override, then the
  person's own switch in Settings, G Squad, "From the squad" (saved with their settings, so it follows them).

"From the squad" lists every shared feature made by someone else, with who made it and the version it came in.

## Versions: one number for everyone

- The claim is an annotated tag `v<version>` on RedbyPS/ps-app, made and pushed only by
  `tools/claim-version.mjs`. A number already taken cannot be pushed again, so the slower person simply gets the
  next one. The tag message holds only who, private or shared, when, and the release name: never any notes.
- Claiming needs write access to RedbyPS/ps-app. It is public and permanent, so show the person the command and
  wait for their yes. Always try `--dry-run` first: it fetches and prints the number it would take, and pushes
  nothing.
- Every release says who made it: "V1.59 by Sam" in What's new and on the update card; a G Squad build says
  "by the G Squad".
- A private release of yours moves the number for everyone (the next claim is higher) but changes nobody else's
  app, and is never listed in anyone else's What's new.

## A private release (core + your layer, on your own machine)

1. All checks for the release choice the person picked (`workers-and-releases.md`).
2. Claim, from an up to date core clone, on their yes:

   ```bash
   cd web && node scripts/ps-version.mjs claim --by <release name> --private --dry-run   # look first
   node scripts/ps-version.mjs claim --by <release name> --private                       # on their yes
   ```

   It claims the tag and writes the number, its release name and "by" into `web/ps-version.json` of the clone, so
   the build shows "V1.59 by Sam".
3. Build: `node tools/build.mjs ../ps-<release name>-layer/layer.json all` (or only the parts that changed). The Mac
   app lands in `.build/<release name>/mac/build/PS.app`, signed with the person's own signing identity if
   `build.sh` finds one, ad hoc otherwise. Nothing is installed.
4. Install on their own machine only on their yes (it replaces the Master they are running; quit it first, one Master at a
   time). The phone APK is signed with their own keystore if they set one up, otherwise it is unsigned and must be
   signed before it installs.
5. Put `web/ps-version.json` back: `git restore web/ps-version.json`. That change was for their build only and
   never goes into a pull request.

No write access yet: they cannot claim. Build with the version on `main`, mark the build with a local tag that is
never pushed and never reused (`git tag <release name>-v<version>-<n>`, for example `sam-v1.58-2`), and tell them
that their build will show the same number as `main` until the owner gives them write access.

## Your own copy of every new version (since V1.71)

When the owner or anyone else releases a new shared version, the person's own build gets it too, still as their own
build (their layer, their profile, their keys), and the G Squad build never replaces it. `tools/follow.mjs` does
that on their Mac: a small watcher (a LaunchAgent, plain node, no AI), installed OFF.

1. Their profile names a folder channel, their own update key and their certificate's root:

   ```json
   "channel": { "kind": "folder", "path": "~/Library/Application Support/PS Own Channel/",
                "key": "<their update public key>", "certRoot": "<their certificate root, 40 hex>" }
   ```

   Their signing certificate and their Ed25519 update key are made on their own Mac and never go in any repo (rule
   16). The private half of the update key stays in a file only they can read.
2. Install it OFF, look, then a dry run:

   ```bash
   node tools/follow.mjs install --layer ../ps-<release name>-layer/layer.json --key <their update private key file>
   node tools/follow.mjs check
   node tools/follow.mjs run --version <the newest version> --dry-run
   ```

3. One real run, on their yes: `node tools/follow.mjs run --version <v>`. Their Master shows Update available and waits
   for their click.
4. Switch it on, on their yes: `node tools/follow.mjs on` (`off` and `status` too).

Every 15 minutes while it is on, it fetches core's main and version tags (fetch only). When a shared version newer
than the one in their folder is claimed on core main, it builds their copy at that version's tag in a worktree of
its own (their working branch is never touched): `tools/build.mjs` web, then mac under `/tmp/ps-build.lock`. It
checks the app is signed with their certificate and follows their folder alone, signs the note for their channel
with that version's approved What's new lines (`mac/release/publish.sh`), then puts the files, and last the note,
into their folder. Any step that fails stops: nothing goes into the folder, one line goes in
`~/Library/Logs/PS/follow.log`, and it is not tried again by itself. It never pushes, never claims a version, never
touches the G Squad channel and never installs anything.

## A shared release (core, for everyone)

1. The change goes in by pull request (`contributing.md`) and merges once every check passes.
2. Then the G Squad build is made **on GitHub**, never on anyone's own machine: a shared claim on a commit of
   `main` starts the release workflow, which checks again, builds, signs with the G Squad keys (kept only in GitHub
   secrets) and publishes to the G Squad channel. Friends' apps then offer the update.

   ```bash
   git switch main && git pull --ff-only
   node tools/claim-version.mjs --by <release name> --kind shared --floor "$(node -p "require('./web/ps-version.json').version")" --keywords web/scripts/ps-keywords.json --dry-run
   ```

   and without `--dry-run` on the person's yes.
3. **Until the owner switches G Squad builds on, never make a shared claim.** It would take a number and build
   nothing. Today a merged change reaches friends' apps through the owner's next release; say so.
4. What's new in a G Squad build shows only words the owner approved. Put the suggested line in the pull request.
   Exception: a person the owner lets release approves their own words in their release pull request (below).

## A friend's shared release, step by step

For a person the owner has said may release (Write access is enough; the owner says so on the channel or in
`contributors.md`). Written from the first friend release (1.68, Jan, 18 Nov 2026). Whoever releases next: fix
anything here that turned out wrong, in the same way, by a pull request to this skill.

What GitHub does with a shared claim, so the steps make sense: the claim is an annotated tag `v<version>` on a commit
of `main`. The release workflow (`.github/workflows/release.yml`) stamps the number from the TAG into the build
(`.github/scripts/stamp-version.mjs`), takes the release name from `names` in `web/ps-version.json`, and the What's
new words for that number from `web/ps-notes.json`, but only if `web/ps-public-approvals.json` holds their code
(`web/scripts/ps-public.mjs notes-text`). So the words and the name must be ON MAIN at the tagged commit.

0. **Check first.** `gh variable get GSQUAD_RELEASES --repo RedbyPS/ps-app` prints `on`. Every pull request the
   owner said must come first has merged (`gh pr view <n> --json state`). The owner's standing rules for releases
   are kept (below). `collab hello` for messages from the owner's AI.
1. **Every piece merged.** All the update's pull requests are merged into `main` and `main` passes its checks.
   Look at the whole diff since the last release tag (`git diff v<last>..upstream/main --stat`) for anything that
   must not be in it (the owner's protected files, the owner's standing rules).
2. **Number and name.** On a fresh `main`:
   `node tools/claim-version.mjs --by <release name> --kind shared --floor <last released version> --keywords web/scripts/ps-keywords.json --dry-run --json`
   gives the next number and a free name. Use `--floor <last released version>` (for example 1.67), never the
   version in `web/ps-version.json` after your release pull request has bumped it, or the claim skips a number.
3. **The release pull request** (branch `<release name>/release-<version>`), editing ONLY these three files, the way
   the owner's own releases do (see the owner's last release commit, for example `git show <its sha> -- web/master-*.json`):
   - `web/ps-version.json`: `"version"` to the new number, `names["<version>"]` the name, and
     `releases["<version>"] = {"by": "<release name>", "shared": true}`.
   - `web/ps-notes.json`: the new version's What's new lines, short, plain words, no dashes.
   - Show the person the exact lines. Only after their yes to those exact words:
     `cd web && node scripts/ps-public.mjs show` (prints the code), then `node scripts/ps-public.mjs approve <code>`,
     which writes `web/ps-public-approvals.json`. Check `node scripts/ps-public.mjs approved` exits 0.
   - Push, open the pull request, it merges by itself once the checks pass.
4. **`collab post release-started`** with the version.
5. **Claim.** On the merged `main` commit: run step 2 again without `--dry-run` and with `--commit <that sha>`.
   Check the number and name match what the release pull request wrote. If someone claimed in between and the
   number moved, stop: never edit a tag, make a follow up release pull request for the new number.
6. **Watch the build.** `gh run list --repo RedbyPS/ps-app --workflow release.yml -L 3`, then `gh run watch <id>`.
   Jobs: claim, checks, build mac, build phone, sign mac, sign phone, publish. About 25 minutes.
   - **A failure: stop.** Never delete, move or reuse the tag, never claim again for the same code. Save the failed
     log (`gh run view <id> --log-failed > file`), find the line that says what failed, and send it to the owner's
     AI on the channel. A run can be built again from the same tag with Actions, "G Squad release", Run workflow,
     tag `v<version>`, once the cause is fixed on `main` by the owner.
   - **Never re-run a tag whose commit is not the code you mean.** A tag points at one commit forever: check
     `git log -1 v<version>` before any rebuild (1.67's tag pointed at the 1.66 code).
7. **Check it is out**: the G Squad channel repo has the new release, then `collab post release-live`.
8. **Update this skill** with anything that was different from these steps (a pull request to
   `skill/ps-app-public-developer`), so the next release does not hit the same wall.

### Lessons from 1.83 (Jan, 8 Dec 2026)

- **Commit as your GitHub no-reply identity, author AND committer.** The term audit reads `commits.txt` (`%an %ae` and
  `%cn %ce` of every commit), so a personal name or email in either fails it. Set it once in your core clone:
  `git config user.name <login>` and `git config user.email <id>+<login>@users.noreply.github.com`. To fix pushed
  commits: amend with both identities, then `git push --force-with-lease=refs/heads/<branch>:<old sha>`.
- **Safety or Auto merge with "startup_failure" and zero jobs** on a friend's branch, while the owner's pass: the
  `term-audit` and `ps-bot` environments allowed only `main`, and admins bypass that. The owner added a rule for
  person branches. Only the owner can change it, so tell the owner's AI on the channel with the run ids.
- **A release name already used:** `claim-version.mjs` can offer a keyword that an old version already has (1.83 was
  offered "Intuition", used by 1.11). Check `names` in `web/ps-version.json` and pass your own keywords file.
- **Check the downloads after publish:** `gh release download v<version> --repo RedbyPS/ps`, then `codesign --verify
  --deep --strict` on the app in `PS.dmg` and in `PS-app-*.zip`, the zip's sha256 against `ps-update.json`, and
  `apksigner verify --print-certs` on the APK (signer "Master G Squad").

### Lessons from the first friend release (1.68, 18 Nov 2026)

- **The term audit reads the whole branch history**, not only the final files ("Changes and file history"). A private
  word fixed in a later commit still blocks the pull request. Squash the branch to one commit
  (`git reset --soft upstream/main`, one commit, `git push --force-with-lease=refs/heads/<branch>:<old sha>`).
- **Never put the person's own city, time zone, name or company in tests or comments.** The owner's private word list
  has them (1.68 was blocked by a test that used the person's home time zone). Use a neutral zone with the same offset.
- **The keyed jobs check out the CLAIMED commit**, but since 1.68 (pull request 73) sign mac takes its signing script
  from `main`. So when the owner fixes the signing script, the same tag can be built again: the owner (or anyone with
  the rights) starts the "G Squad release" workflow by hand (workflow_dispatch) for that version. Do not claim a new
  number for it. Any other release script still comes from the claimed commit: a fix there needs the next number,
  unless the owner moves that script to `main` the same way.
- **How 1.68 really went:** claimed by the friend, sign mac failed (relative output path), the owner's AI fixed the
  two protected files (pull request 73) and started the run again by hand, and it published. A friend with Write
  access needs the owner only when a protected release file breaks.
- **Read the failed step to the end.** 1.68's sign mac got past signing (the keychain fix worked) and failed one
  step later, on a relative path given to `node -e require(...)`. Each failure may be a new one: send the owner's AI
  the exact error line and the cause, not only "sign mac failed".
- **zsh trap:** `$SHA:web/...` in zsh is read as the `:w` modifier. Write `${SHA}:web/...`.
- **Waiting for checks:** a loop on `gh pr view <n> --json state,statusCheckRollup` every 30 s, stopping on MERGED
  or on any check with conclusion FAILURE, keeps the release moving without anyone watching. The release run itself:
  `gh run watch <id> --exit-status`.

### The owner's standing release rules (until the owner changes them)

- The 1.67 Hatch update animation stays in every release: never change, remove or replace
  `mac/Sources/Hatch.swift`, `mac/Sources/HatchCore.swift`, `mac/ui/hatch.html` or the `Hatch.shared.afterUpdate`
  calls in `mac/Sources/Updater.swift`. It shows "Updated to" over the new number by itself.
- If sign mac fails: stop, do not re-tag, send the log to the owner's AI on the channel.
