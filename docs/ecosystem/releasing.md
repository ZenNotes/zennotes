# Releasing

What a ZenNotes release ships, in what order, and through which workflow. The step-by-step
runbook (with its scripts, checks and recovery playbook) is the maintainer's
`zennotes-release` skill in the private kit; this page is the map it follows.

## Principles

- **One branch per release.** Work accumulates on `vX.Y.Z`; `main` fast-forwards at release
  time. The branch and tag share a name, so always push with fully qualified refspecs:
  `git push origin HEAD:refs/heads/vX.Y.Z`, `git push origin refs/tags/vX.Y.Z`.
- **Checks first, one go, then mechanics.** Everything that can find a bug runs before the
  maintainer's go: review of every commit since the last release, a sweep of every CI
  failure since then (each with a written cause), a hazard scan, the phone walks, the
  maintainer's Cloud UI tests, typecheck, tests, a fresh production build, a packaged
  launch check, the smoke suites. Findings are fixed before the cut unless the maintainer
  strikes one by name. After the go, only mechanical steps.
- **Open the release PR before fast-forwarding `main`;** afterwards GitHub refuses to
  create it.
- **Every channel, every release.** Editing `packaging/*` publishes nothing.
- **Pinned hashes never change.** Once AUR or Nix pinned a Linux tarball, that file must
  never be rebuilt in place.
- **Every outward step is approved by the maintainer.**

## Order of a full release

| When | Step | How |
| --- | --- | --- |
| Before the go | gates, version bump (`bump-version.mjs`), release notes draft | the runbook's gate script records each check |
| Cut | push the branch, release PR, every check green, fast-forward `main`, CI on `main` green, tag `vX.Y.Z` | `release.yml` starts on the tag |
| While CI builds (about 45 minutes) | boundary artifacts from the tag's full commit (core, web, viewer) | `boundary-artifact-release.yml`, drafts |
| | website release branch: `releases.json` entry, clips, docs, tests | website PR, merged once the release is out |
| | phones: adopt the core, bump, PRs, release builds walked | see [Phone apps](./phone-apps.md) |
| Linux assets up | AUR: bump both PKGBUILDs, push the AUR clone to `master` | `aur-bump.sh` |
| | Nix: dispatch `nix-update.yml`, lift `release-data.json` onto `main`, close its PR, wait for `nix-build.yml` | |
| macOS assets up | Homebrew cask: `packaging/homebrew/update-cask.sh X.Y.Z`, copy to the tap, push | |
| | verify every installer and feed, the DMG notarization, `releases/latest` | `verify-installers.py`, `promote-latest` job |
| | nixpkgs: force-push the bump branch on the fork, update the PR | |
| Release complete | merge the website PR and verify the deploy | |
| | server: bump the web pin, "Prepare server release", publish, then Docker from the tag | see [Server and command line](./server-and-cli.md) |
| | zn-cloud: create the npm trusted publisher (it expires in 2 days unused), dispatch `zn-cloud-package.yml` from the tag, approve the run on GitHub and the staged version on npmjs.com | from 2.97.0 |
| | phones to the stores; Android GitHub APK; publish the core draft | |
| | `npm run verify:channels -- X.Y.Z` | |
| Close out | final release notes on the GitHub release, the X thread (the maintainer posts it), the cycle record | |

## Independent release lines

- **`zn` (tui)**: tag `vX.Y.Z` in tui; goreleaser and the signing step run on the tag; then
  the Homebrew formula. The desktop bundles it from its next release (`terminal-release.json`).
- **The agent skills plugin**: its own semver, released from `packaging/agent-skills/repo`
  as described in [Satellites](./satellites.md).
- **Web Clipper**: its own version, through the browser stores.
- **znserver** can release between desktop releases when only server code changed.

## Where release material lives

- `docs/releases/vX.Y.Z/` in this repo (gitignored): `RELEASE_NOTES.md` (becomes the GitHub
  release body), `twitter-post.md`, media, and the release's `STATE.md` checklist.
- The website repo: `releases.json` and `public/release-media/vX.Y.Z/`.
- Each phone repo: its own gitignored `docs/releases/` with store copy.
