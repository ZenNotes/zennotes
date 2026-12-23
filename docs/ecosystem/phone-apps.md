# The phone apps

Two public repositories, one per platform. Each is a Capacitor shell around the shared
ZenNotes core from this monorepo, plus the native code that only a phone needs. The iPhone
app is the reference; Android follows its behaviour.

| | iPhone and iPad | Android |
| --- | --- | --- |
| Repository | [ZenNotes/zennotesios](https://github.com/ZenNotes/zennotesios) | [ZenNotes/zennotesandroid](https://github.com/ZenNotes/zennotesandroid) |
| Clone path | `~/Developer/apps/zennotesiphone` | `~/Developer/apps/zennotesandroid` |
| Capacitor | 7 | 9 |
| App id | `md.zennotes` (team Lumary Labs LLC) | `md.zennotes` |
| Minimum OS | iOS 15.0 (set in ten build settings, the Podfile and a script; all must match) | Android 8.0 (minSdk 26), target SDK 36, compile SDK 37 |
| Native code | Swift plugins in `ios/App/App/`; a Share extension; four widgets (`ZenWidgets`) | Java plugins in `android/app/src/main/java/md/zennotes/`; four widgets; share by intent filter |
| Store | App Store Connect | Google Play, plus a GitHub release carrying Play's universal APK |

## How the core gets in

Both apps vendor four tarballs in `vendor/zennotes/`: `@zennotes/app-core`,
`bridge-contract`, `shared-domain` and `portable-vault`, pinned in `package.json` as `file:`
dependencies and described in `vendor/zennotes/manifest.json` (versions, hashes, source
commit, toolchain).

```bash
npm run core:adopt -- core-2.96.0-core.hdf2edb031478093c --source <full 40-hex commit>
npm run boundaries:check
```

`core:adopt` (`tooling/adopt-core.mjs`, slightly different in each repo) downloads the core
release with `gh` (drafts need a signed-in `gh`), checks every hash and that all four
tarballs come from one clean commit, rewrites the vendor folder, manifest, dependencies and
README sentence, and runs `npm install` and the boundary check. It runs no git command:
stage `package.json`, `package-lock.json`, `vendor/zennotes` and `README.md` yourself.

`boundaries:check` refuses a core built from a dirty tree unless
`ZEN_ALLOW_DIRTY_CORE=1`, which is for local trials only. To try an unreleased fix: in the
desktop repo `node tooling/scripts/prepare-boundary-release.mjs core --allow-dirty`, then
in the phone repo `ZEN_ALLOW_DIRTY_CORE=1 npm run core:adopt -- --from <dir>`. Never
commit that.

After adopting a core, check by hand: new bridge-contract methods (`mobile-bridge.ts`;
typecheck fails until they exist), Settings sections the shell hides by label, new actions
that need a drawer or note-sheet row, and desktop-only palette commands for the hide list.
Run every adoption in both apps.

What stays in each phone repo: `src/bridge/` (the host bridge, native file access,
background sync, widgets), `src/ui-mobile/` (shell, drawer, note actions, deep links), and
all native code. Vault and Cloud logic come from the core (`@zennotes/portable-vault`).

## Development

**iPhone.** Xcode, CocoaPods, Node 22, an iPhone 17 Pro simulator.

```bash
npm ci && npm run boundaries:check
npm run sync && (cd ios/App && pod install)
npm run ios
xcodebuild -workspace ios/App/App.xcworkspace -scheme App \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build
```

`npm run dev` serves the UI in a browser on port 5183 for layout only (no native plugins).

**Android.** Node 24, JDK 21 and SDK 37 (see [Development setup](./dev-setup.md)). Capacitor 9's
command line refuses to run on Node 22, so `npm run sync` stops there.

```bash
npm ci && npm run boundaries:check && npm run sync
(cd android && ./gradlew assembleDebug)
$ANDROID_HOME/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Emulator: `$ANDROID_HOME/emulator/emulator -avd <name> -no-window -no-audio -no-boot-anim`.
Emulators are expensive on the maintainer's machine: boot one at a time with
`-gpu host -cores 2 -memory 2048`, and stop it when done.

**Pointing at a Cloud or a server.** Production is `https://zennotes.org` by default. Build
with `VITE_ZENNOTES_CLOUD_DEV_URL=http://zennotes.test` (or a `127.0.0.1` fake) for a local
Cloud; on Android add `adb reverse`. Rebuild without it before any release archive, and
check the bundle no longer contains the dev address. Self-hosted servers are added in the
app. Both apps allow plain HTTP for self-hosted servers (mesh VPN addresses) and keep
`zennotes.org` HTTPS-only; tests guard both rules.

## Tests and CI

- Unit: `npm test` (`node --test`), `npm run typecheck`, `npm run upstream`.
- iPhone UI tests in `ios/App/AppUITests/`. The Cloud UI tests
  (`npm run test:ui:cloud`) sign in as a QA account whose password comes from the macOS
  Keychain; the maintainer runs them. Their result bundles record the password: never
  share one.
- Android JVM tests in `app/src/test`, instrumented tests in `app/src/androidTest`.
- CI: iPhone on `macos-latest` (tests, sync, `build-for-testing` with signing off);
  Android on `ubuntu-latest` (tests, Gradle unit tests, lint, debug build, then an emulator
  smoke job of about twenty minutes). A weekly Cloud upload check runs in both when its
  secrets are set.
- Dependabot weekly; merge its PRs before cutting a release branch, not after.

## Release

Both apps release with every desktop release that changes the core.

1. `release/X.Y.Z` branch: adopt the core, bump the version, open a PR, wait for CI.
2. Walk the release build on a simulator and an emulator, end to end, recording the store
   clips from that walk, before any store step.
3. **iPhone**: bump `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in all six build
   configurations (build numbers only go up). Archive with `xcodebuild ... -scheme App
   -configuration Release archive`, upload with `-exportArchive` to App Store Connect, add
   the build to a new version, paste the texts, submit. Done when the page reads "Waiting
   for Review". `main` is fast-forwarded to the archived commit. No git tags.
4. **Android**: bump `versionCode` and `versionName` (`android/app/build.gradle`), the
   `package.json` version, and the fallback version in `src/bridge/host.ts`.
   `./gradlew bundleRelease` signs with the upload keystore (`android/upload-keystore.jks`
   and `android/keystore.properties`, both gitignored; Play App Signing holds the app key).
   The maintainer drops the AAB into the Play Console; send for review. Merge the PR with a
   merge commit and tag `vX.Y.Z`.
5. **Android GitHub release**: download Play's signed universal APK, verify its signer,
   attach it as `zennotes-X.Y.Z-universal.apk`. Never attach a locally built APK: it
   carries the upload key, and sideloaded installs could then no longer update from Play.
6. Once both apps have shipped on the core, the maintainer publishes the core draft
   release.

Store copy lives in each repo's gitignored `docs/releases/vX.Y.Z/`. **iPhone store text
must never name Android or Google Play**: version 1.17.0 was rejected for one mention.
Play limits: 30, 80, 4000 and 500 characters (name, short description, description,
release notes). Store screenshots live in `appstore/`.

## Pitfalls

- Local clones may lag `main` or sit on a feature branch; pull first.
- iPhone: on a fresh clone, Pods and `ios/App/App/public` exist only after `npm run sync`.
  CI's Xcode is older than the maintainer's, so newer-SDK symbols need
  `#if compiler(>=6.4)`. Never accept Xcode's "Update to recommended settings".
- iOS never fires `contextmenu`: every right-click menu needs a long-press surface
  (`LONG_PRESS_SURFACES`). Android does fire it, so an Android-only walk misses this.
- Android: the vault lives in `Directory.External` (falling back to `Directory.Data`),
  never `Directory.Documents`. Without `keystore.properties`, `bundleRelease` makes an
  unsigned bundle.
- Both: React and CodeMirror must resolve to one copy (`resolve.dedupe`); the
  `attachements` spelling is intentional.
- The phone repos keep their agent instructions (`CLAUDE.md`, with `AGENTS.md`
  linking to it) out of git; they are in the private kit.
