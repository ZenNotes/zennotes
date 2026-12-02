# ZenNotes Cloud and the website

Both live in one **private** repository, [ZenNotes/website](https://github.com/ZenNotes/website),
a Laravel application deployed to zennotes.org. This page describes it as the open-source
apps see it. Its internals, deployment and operations are documented in the private
operations guide (`ZenNotes/skills`) and in the repo itself.

## What it serves

- **The website**: home, pricing, the docs (which mirror the desktop's in-app manual), the
  `zn` manual (`/tui`, `/tui/docs`), the `zn-cloud` manual (`/docs/cloud-cli`), the
  Connectors page, the Web Clipper page, the release pages (`/releases` for the desktop,
  `/releases/{app}` for the others), the learning library, privacy and security pages, and
  `/download/{platform}` redirects to the latest GitHub release.
- **ZenNotes Cloud**: accounts (with two-factor sign-in and Google), subscriptions and a
  free trial, device management, vault sync, optional end-to-end encryption, shared and
  published notes, and backups.

## The Cloud API, as a client uses it

Everything is under `/api/v1` and returns errors as `{error: {code, message, details}}`.

- **Signing in a device.** Desktop and phones open the browser at `/app/connect` and
  exchange a code at `POST /api/v1/app/exchange` (the packaged desktop uses a loopback
  callback). A device without a browser, such as `zn-cloud`, uses a code flow:
  `POST /api/v1/app/device/start` returns a short code the user approves at `/app/device`,
  and the device polls `POST /api/v1/app/device/token`. Devices hold tokens with the
  abilities `sync:read`, `sync:write`, `share:manage` and `backup:manage`.
- **Sync.** List and create vaults, read a vault's manifest and change feed, fetch
  revisions, push mutations, upload large files in sessions. A push that conflicts comes
  back as `REVISION_CONFLICT`, `ITEM_DELETED` or `PATH_CONFLICT`; the client resolves
  conflicts. The client engine is `packages/shared-domain` (desktop, `zn-cloud`) and
  `packages/portable-vault` (phones, browser); znserver's offline-copy protocol mirrors it.
- **End-to-end encryption.** The server stores ciphertext only (format ZNE1, AES-256-GCM
  in 64 KiB chunks) and never holds keys. The specification and test vectors are public in
  this repo: [docs/specs/cloud-e2ee.md](../specs/cloud-e2ee.md) and
  `docs/specs/cloud-e2ee-vectors.json`. Conflict resolution is specified in
  [docs/specs/cloud-conflict-resolution.md](../specs/cloud-conflict-resolution.md).
- **Sharing.** `/api/v1/shares` creates shared notes, served at `/s/{slug}` and rendered by
  the share viewer built from `apps/share-viewer` here and pinned in the website by a
  hash-checked manifest. Published notes live at `/p/{slug}`.

## Working against a local Cloud

The website runs locally under Laravel Herd at `http://zennotes.test` (see
[Development setup](./dev-setup.md)). Point a client at it:

| Client | How |
| --- | --- |
| Desktop (unpackaged builds only) | `ZENNOTES_CLOUD_BASE_URL=http://zennotes.test` |
| `zn-cloud` | the same variable; it signs in as a browserless device, so local `CLOUD_HEADLESS` must not be `off` |
| iPhone, Android, Cloud web client | build with `VITE_ZENNOTES_CLOUD_DEV_URL=http://zennotes.test` |

## What the open-source repos owe the website

- **Docs mirror.** A user-facing feature updates the in-app manual
  (`packages/app-core/src/lib/help.ts`) and the website docs (`docs.blade.php` arrays and
  `docs-sections.json`) in the same release.
- **Release pages.** Each desktop release adds an entry to the website's `releases.json`
  (newest first) with its clips in `public/release-media/vX.Y.Z/`; the phones, `zn` and the
  server have their own `releases-*.json`.
- **The share viewer pin** moves when a new viewer artifact is published.
- **Connectors and Web Clipper pages** carry their own minimum app versions in config.
