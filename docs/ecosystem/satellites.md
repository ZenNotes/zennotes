# Satellites

The smaller programs around the apps. Each section says where the code lives, how to build
and test it, and how it ships.

## Web Clipper: ZenNotes/web-clipper

A browser extension that saves a page (or a selection) into ZenNotes as Markdown. Public,
version 0.1.0, clone at `~/Developer/opensource/zennotes-web-clipper`.

- **Browsers.** Chrome, Edge, Brave and Arc (Manifest V3, Chrome 116 or later), Firefox
  (desktop and Android), and Safari on Mac, iPhone and iPad. One source;
  `scripts/manifest.mjs` writes each browser's manifest.
- **Stack.** React, Vite, Tailwind, Defuddle (page extraction), marked, DOMPurify.
- **Build and test.**
  ```bash
  npm install && npm run typecheck && npm test
  npm run build                 # dist/chrome, dist/firefox, dist/safari
  npm run zip                   # store zips
  npm run build:e2e && npm run e2e:chrome     # e2e; Firefox: FIREFOX_PATH=... npm run e2e:firefox
  npm run safari:sync           # refresh the Safari Xcode project in safari/
  ```
- **Handoff to the app.** The clipper opens a `zennotes://new?...` or
  `zennotes://daily?...` link. The note itself goes on the clipboard and the link carries
  its SHA-256, so the app files clipboard content only when the hash matches; if the
  clipboard write fails, `content=` carries the note (32 KiB at most). The contract is in
  this repo: [docs/web-clipper-link.md](../web-clipper-link.md) with
  `docs/web-clipper-link.fixtures.json`, parsed by
  `packages/shared-domain/src/clip-link.ts`. `npm run sync-fixtures` in the clipper copies
  the fixtures over. The e2e runs block the `zennotes://` scheme so no installed app
  receives their links.
- **Stores.** Listings and screenshots in `store/` (Chrome Web Store, Edge Add-ons, Firefox
  Add-ons; `store/SUBMITTING.md` has the steps) and `store/safari/` (App Store). The website
  page `/clipper` shows each store link once it is live.

## The agent skills plugin: ZenNotes/agent-skills

One plugin, `zennotes`, with six skills that teach an AI agent how a ZenNotes vault is
written: `zennotes-vault`, `zennotes-markdown`, `zennotes-tasks`, `zennotes-databases`,
`zennotes-workflows` and `zennotes-cli`. The public repo is a file-for-file mirror of
`packaging/agent-skills/repo` in this monorepo, versioned on its own (0.1.1).

- **Generated, not hand-written, where it matters.** The regions of each skill that state a
  format are generated from the code that defines that format
  (`apps/desktop/src/agent-skills/generate.ts`), and every example in a skill is parsed by
  the app's own parser in `agent-skills.test.ts`. `npm run skills:build` regenerates; a
  stale region fails `npm run test:run`. `npm run skills:eval` (opt-in, spends tokens)
  asks a real agent to do tasks and grades the result.
- **Manifests.** One per ecosystem: `.claude-plugin/` (Claude Code), `.agents/plugins/`
  (Codex), `.cursor-plugin/` (Cursor and Grok), `gemini-extension.json` (Gemini CLI), and a
  shared `plugins/zennotes/plugin.json` (agent-plugins.org format, with a `com.openai`
  block; Antigravity and Hermes read it too). `scripts/bump.sh` writes one version
  everywhere; `package-gemini.sh` and `package-openai.sh` build the release archive and the
  OpenAI upload.
- **Install.** From the app (Settings, Connectors, Agent skills: Install copies the skills
  into the agent's skills folder and keeps them current), or with each agent's own plugin
  command, listed in the repo's README and shown on the Settings row.
- **Releasing the plugin.** Validate (`claude plugin validate`, `agy plugin validate --strict`,
  `hermes plugins validate`, `gemini extensions validate`), copy `repo/` over the public
  repo as one commit, push, and publish a release tagged with the bare version (`0.1.1`);
  the release workflow attaches `zennotes-gemini.tar.gz` and refuses a tag that is not the
  manifest's version. Directory listings (Claude, Cursor with Grok, Hermes, Antigravity,
  Kiro, Gemini, OpenAI) are separate submissions, tracked in
  `packaging/agent-skills/LISTINGS.md`.
- **Never name the public repo `ZenNotes/skills`**: that name belongs to the private kit.

## zn-cloud

`apps/headless` in this monorepo: a command line that keeps a ZenNotes Cloud vault in sync
with a folder on a machine with no app, for an agent on a server. `npm install -g zn-cloud`;
sign in with a code approved in the browser, pick the vaults it may sync, read-only if you
like. It refuses encrypted vaults (the key stays on the user's devices) and refuses a folder
whose disk has gone away, so an empty mount never deletes a vault. The manual is at
zennotes.org/docs/cloud-cli. From 2.97.0 each version is staged by `zn-cloud-package.yml`
and approved on npmjs.com by the maintainer; see [Releasing](./releasing.md).

## Raycast extension

`integrations/raycast/`: one command, Search Notes, which shells out to `zn list --json` and
opens notes through `zennotes://open`. It ships inside the desktop app and installs from
Settings, CLI (not the Raycast Store). `ray develop` and `ray build -e dist` work on it
directly. Its README still calls the CLI `zen`; the code uses `zn` and falls back to `zen`.

## Quick Look and the Share extension (macOS)

- `apps/quicklook`: Finder's Space-bar preview of Markdown files, rendered with app-core's
  Preview inside a Swift Quick Look extension. Tests: `npm run test:run --workspace
  @zennotes/quicklook`.
- `apps/share-extension`: Share, ZenNotes from any Mac app. It writes a JSON capture into
  the app's Share Inbox folder, and `apps/desktop/src/main/share-inbox.ts` files it.

Both are built and signed in electron-builder's `afterPack` (`apps/desktop/build/after-pack.js`),
so only a Mac with Xcode tools can package the macOS app.
