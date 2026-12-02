# Conventions

Rules that hold across every ZenNotes repository. Most were learned from a shipped bug or a
store rejection; the reason is given where it is not obvious.

## Working with the maintainer

- **Ask before every commit and every push.** An approval covers the work as it was when it
  was given. Releases, store submissions, publishing, deleting, and anything that costs
  money or speaks for the project are each their own yes.
- **Shared checkouts.** Several agents may work in one clone. Files you did not change are
  someone else's: never `git stash`, `git restore .`, `git clean` or `git add -A`; stage by
  path. Prefer a worktree, and remove it when done (after checking it holds nothing
  uncommitted).
- **Report faithfully.** A failed or skipped check is said plainly. "Flaky" without a named
  cause is a bug not yet found.

## Writing

- **Never write the long dash (U+2014)**, anywhere: code comments, commits, docs, UI copy,
  release notes, posts. Restructure with commas, colons or parentheses. The release kit's
  `dash-lint.py` checks files, diffs and commit messages.
- **UI copy is one line.** Details go in the in-app manual and the website docs.
- **Docs ship with the feature, in both places**: the in-app manual
  (`packages/app-core/src/lib/help.ts`) and the website docs.
- **Commit messages are narrative**: `Fix(scope): what the user gets back`, then a body
  saying what was wrong, why, what the fix chooses and what it deliberately does not do.
  Read `git log` first.
- Comments state constraints the code cannot show. Fix write-ups end with "how to test
  locally" steps.
- `docs/ideas/*.md` are design records, not manuals. When one ships, give it a status
  banner rather than rewriting its history.

## Product

- **Keyboard-first is the identity.** Every feature gets a Vim-style binding (leader flows
  live in VimNav). With Vim mode off, single-letter list shortcuts and key hints are off;
  only arrows, Enter and Escape stay universal. Key handlers bail when a modal or menu is
  open.
- **Design system.** Reuse `ui/Button` and `ui/Modal` and the token scales; no arbitrary
  Tailwind values (viewport caps excepted). The Tailwind config exists three times (root,
  desktop, web): change all three.
- **Restraint.** One menu for many options rather than many buttons; no hint sentences in
  toolbars.
- **Vocabulary ships on the surface**: if the docs name a thing, some visible UI carries
  that name.
- **Portable preferences**: every new toggle either joins `PORTABLE_PREF_KEYS` (so it lands
  in `config.toml`) or has a written reason not to.
- **Phones**: minimal, one surface per concept; the iPhone app is the reference. iPhone
  store text never names Android or Google Play.

## Architecture

- The renderer is untrusted: IPC handlers take the vault root from main-process state and
  validate every path.
- System folders are remappable: never join a literal folder name.
- File identity compares bigint device and inode (`fileIdentity()` / `isSameFile()`), never
  `stat().ino` as a number. 2.69.0 shipped renames that overwrote another note because of
  it.
- Workflows plan without the ability to write; the applier journals every file before
  writing it; regex matching stays on the linear-time engine (RE2-compatible on purpose).
- Pure-ESM main-process dependencies are bundled, never externalized; no named
  `manualChunks` rule for a lazily loaded stack; no phantom dependencies.
- The synced copies in [Shared contracts](./contracts.md) change together.

## Verification

Typecheck and unit tests are the floor, not the proof.

1. `npm run typecheck` and the relevant `test:run` suites.
2. **Drive the built app over CDP**: launch `electron apps/desktop/out/main/index.js
   --remote-debugging-port=<port>`, drive it with input events and the DOM, screenshot for
   proof. `tooling/scripts/perf-desktop-runtime.mjs` shows the pattern.
3. **Isolate both stores** or you will change the developer's real data:
   `ZENNOTES_USER_DATA_PATH=<tmp>` and `ZENNOTES_CONFIG_DIR=<tmp>`; for a packaged app also
   `ZEN_PERF=1`. Pass `--use-mock-keychain`, and never override `HOME` for an Electron
   launch (it sets off keychain prompts).
4. **One app instance at a time**, never left running; do not rebuild `out/` under a
   running dev app.
5. **Before a release, check the packaged artifact, not the checkout**: `npm run pack`,
   launch it, and require a CDP page target. Electron keeps a crashed app's process alive
   behind a dialog, so a live process proves nothing.
6. For a UI or runtime bug, reproduce it in the running app before changing code.

## Parked

Do not build these unless the maintainer reopens them: Windows code signing (#397; the
installer ships unsigned), Flathub, a plugin platform, a remote MCP connector for phones,
new task syntax (#1083), Cloud in the browser (paused), payments in China (#950).
