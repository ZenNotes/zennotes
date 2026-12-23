# Development setup

How to get a new Mac (the maintainer's platform; Linux works for everything but the Apple
builds) to the point where every ZenNotes repo builds and tests. Accounts, signing keys and
other secrets are not covered here; the private `ZenNotes/skills` repo has that list and an
installer.

## 1. Tools

| Tool | Needed for | Notes |
| --- | --- | --- |
| Homebrew | everything below | |
| `git`, `gh` | every repo | `gh auth login`; the release and core-adoption scripts call `gh` |
| Node 22 (22.22 or later) and npm 10 | desktop, iPhone app, web clipper, website assets | `engines.node >=22.22`, `packageManager npm@10.9.2`. There is no `.nvmrc`; CI uses `node-version: 22`. Two things need Node 24: the Android app, whose Capacitor 9 command line refuses anything older, and the zn-cloud publish job (npm 11.15 or later, for `npm stage publish`) |
| Go (stable; 1.26 today) | znserver, tui | Not needed for desktop work: the desktop runs a pinned server binary |
| Xcode and its command-line tools | iPhone app, Quick Look and Share extensions in a desktop package, Safari clipper | Xcode 27.2 on the maintainer's Mac. The desktop's `afterPack` runs `xcrun swiftc` and `codesign` |
| CocoaPods (from Homebrew) | iPhone app | `pod install` in `ios/App`; run Ruby wiring scripts with `GEM_PATH` set to CocoaPods' `libexec` and `LANG=en_US.UTF-8` |
| JDK 21 and the Android SDK (API 37) | Android app | `brew install openjdk@21 android-commandlinetools`; `JAVA_HOME=/opt/homebrew/opt/openjdk@21`, `ANDROID_HOME=/opt/homebrew/share/android-commandlinetools`. Neither is on PATH by default, nor is `adb` |
| PHP 8.4, Composer, Laravel Herd | website and Cloud | Herd serves the site at `zennotes.test`. Docker runs the Postgres and MinIO concurrency suite |
| Docker | znserver image, website concurrency tests, Linux checks | |
| Python 3 | release scripts, the Homebrew formula updater in tui | |
| Google Chrome | headless CDP checks, the website's share-viewer browser test, the clipper's e2e run | |
| goreleaser | a local rehearsal of a `zn` release only | |
| `claude`, `codex`, `gemini`, `hermes`, `agy` CLIs | checking the agent skills plugin in each agent | optional |

Linux packaging of the desktop needs `libarchive-tools`, `rpm`, `ruby`, `build-essential`
and a gem-installed `fpm` (see `.github/workflows/release.yml`); in practice it runs in CI
or on a Linux box.

## 2. Where each repo goes

The maintainer's tools, scripts and agent memory expect these paths. Keep them on a new
machine: Claude Code finds a project's memory by the clone's absolute path.

```bash
gh repo clone ZenNotes/zennotes        ~/Developer/opensource/zennotes
gh repo clone ZenNotes/znserver        ~/Developer/opensource/znserver
gh repo clone ZenNotes/tui             ~/Developer/opensource/zennotescli
gh repo clone ZenNotes/zennotesios     ~/Developer/apps/zennotesiphone
gh repo clone ZenNotes/zennotesandroid ~/Developer/apps/zennotesandroid
gh repo clone ZenNotes/website         ~/Developer/Laravel/zennotes          # private
gh repo clone ZenNotes/web-clipper     ~/Developer/opensource/zennotes-web-clipper
gh repo clone ZenNotes/homebrew-tap    ~/Developer/opensource/homebrew-tap
git clone ssh://aur@aur.archlinux.org/zennotes-bin.git ~/Developer/opensource/zennotes-bin
gh repo clone ZenNotes/skills          ~/Developer/opensource/zennotes-skills  # private
```

`ZenNotes/agent-skills` needs no clone: its source of truth is
`packaging/agent-skills/repo` in the desktop repo. The nixpkgs fork is large; clone it
(`adibhanna/nixpkgs`, partial clone, `upstream` = NixOS/nixpkgs) only when a nixpkgs bump
is due.

Worktrees: the desktop repo's are kept in `~/Developer/opensource/zennotes-worktrees/`,
the website's in `~/Developer/Laravel/zennotes-worktrees/`. A worktree has no
`node_modules`, `vendor` or `.env` of its own until you install them (see each section).

## 3. First build and test of each repo

### Desktop monorepo

```bash
cd ~/Developer/opensource/zennotes
npm ci
npm run typecheck
npm run test:run          # not `npm test`, which is watch mode
npm run dev               # the Electron app, against your own data: see the warning below
```

Before you run the app for testing, isolate it from your real vault and settings:
`ZENNOTES_USER_DATA_PATH=<tmp>` and `ZENNOTES_CONFIG_DIR=<tmp>`. A packaged build ignores
the first unless `ZEN_PERF=1` is set. See [Conventions](./conventions.md#verification).

A real packaged app: `npm run pack` (electron-builder `--dir`, output in `dist/`). It needs
Xcode tools on a Mac and downloads the pinned `zn` binaries from GitHub.

### znserver

```bash
cd ~/Developer/opensource/znserver
go vet ./... && go test ./...
ZENNOTES_VAULT_PATH=/tmp/vault ZENNOTES_AUTH_TOKEN=dev-token go run ./cmd/zennotes-server   # API only
```

With the web client: `go run ./cmd/prepare-web -manifest web-artifact/manifest.json -output web/dist`,
then build with `-tags=embed_web`. Delete `web/dist` after a manifest bump.

### tui (`zn`)

```bash
cd ~/Developer/opensource/zennotescli
go test -race ./... && go vet ./...
bash scripts/sandbox.sh            # a throwaway vault and config; --server adds a real server
```

### iPhone

```bash
cd ~/Developer/apps/zennotesiphone
npm ci && npm run boundaries:check
npm run sync                       # vite build + cap sync ios
(cd ios/App && pod install)
npm run ios                        # opens Xcode; or xcodebuild with -scheme App
```

### Android

```bash
cd ~/Developer/apps/zennotesandroid
# With Node 24 first on PATH
npm ci && npm run boundaries:check && npm run sync
(cd android && ./gradlew assembleDebug)
```

### Website and Cloud (private repo)

```bash
cd ~/Developer/Laravel/zennotes
composer setup                     # install, .env from the example, key, migrate, npm build
php artisan db:seed                # a local user and demo content outside production
composer test                      # Pint check + the Pest suite
```

Herd serves `http://zennotes.test`. To point a client at it: the desktop (unpackaged) reads
`ZENNOTES_CLOUD_BASE_URL`, `zn-cloud` reads the same, and the phones and the Cloud web
client take `VITE_ZENNOTES_CLOUD_DEV_URL` at build time. The local billing driver gives a
plan without Stripe. Turn on `CLOUD_HEADLESS` and `CLOUD_E2EE` in `.env` to test zn-cloud
or encryption.

### Web clipper

```bash
cd ~/Developer/opensource/zennotes-web-clipper
npm install && npm run typecheck && npm test
npm run build                      # dist/chrome, dist/firefox, dist/safari
```

## 4. Agent setup

Agents work best with the maintainer's kit: the private `ZenNotes/skills` repo. Its
`install.sh` puts the ZenNotes skills in `~/.agents/skills` (linked for Claude
Code and Codex), restores Claude Code's memory for each repo, and places the local-only
`CLAUDE.md` files, with `AGENTS.md` linking to them, that the public repos keep out of git. It also
prints the secrets to move by hand. Run `./install.sh --dry-run` first,
and `./doctor.sh` afterwards to see what the machine is still missing.

Without it, read [Conventions](./conventions.md) before changing anything.
