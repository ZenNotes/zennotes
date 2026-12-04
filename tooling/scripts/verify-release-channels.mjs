#!/usr/bin/env node
// Verify that every PUBLIC distribution channel is serving the latest ZenNotes
// release. External package channels (AUR, Homebrew tap) and the website live in
// separate places from the in-repo `packaging/` source of truth, and have been
// silently left stale across releases: this check makes that impossible to miss.
//
// Usage:
//   node tooling/scripts/verify-release-channels.mjs            # check against releases/latest
//   node tooling/scripts/verify-release-channels.mjs 2.13.1     # check against an explicit version
//   ZENNOTES_SITE=https://staging.zennotes.org node scripts/verify-release-channels.mjs
//
// Exit code is non-zero if any channel is STALE or errored (NA channels do not
// fail the run).

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SITE = process.env.ZENNOTES_SITE ?? 'https://zennotes.org'
const REPO = 'ZenNotes/zennotes'

// Website download routes that should 302 to a release asset carrying the
// current version. Keep in sync with DownloadController::PLATFORMS on the site.
const SITE_PLATFORMS = [
  'mac',
  'mac-intel',
  'windows',
  'windows-arm64',
  'linux-deb',
  'linux-pacman',
  'linux-appimage',
  'linux-rpm',
]

// Unauthenticated calls to api.github.com share a 60-an-hour limit per IP,
// and GitHub's hosted runners share IPs: the daily run failed on a 403 before
// checking any channel (2026-11-25, 12-02, 12-04). The workflow passes its own
// token; a local run uses GITHUB_TOKEN or GH_TOKEN when set and works without.
// The token goes to api.github.com only, never to the channels themselves.
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''

function githubApiHeaders() {
  return GITHUB_TOKEN ? { Authorization: `Bearer ${GITHUB_TOKEN}` } : {}
}

async function getJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'User-Agent': 'zennotes-verify-channels', ...(opts.headers ?? {}) },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return res.json()
}

async function getText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'zennotes-verify-channels' } })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return res.text()
}

// --- target version -------------------------------------------------------
async function resolveTargetVersion() {
  const arg = process.argv[2]?.replace(/^v/, '')
  if (arg) return arg
  const rel = await getJson(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: githubApiHeaders(),
  })
  return String(rel.tag_name).replace(/^v/, '')
}

// --- individual channel probes -------------------------------------------
// Each returns { found: string|null }: the version the channel currently
// serves, or null when the channel is not applicable yet (NA).
const CHANNELS = {
  async 'Homebrew tap'() {
    const rb = await getText(
      'https://raw.githubusercontent.com/ZenNotes/homebrew-tap/main/Casks/zennotes.rb',
    )
    const m = rb.match(/version\s+"([^"]+)"/)
    return { found: m?.[1] ?? null }
  },

  // Two sources, deliberately, because they disagree for a while after a push.
  // The RPC is a cached view and served the previous release for ~20 minutes
  // after 2.20.0 went out, while the package itself was already live: that is a
  // red check on every release day, at the one place where "it goes green on
  // its own later" is the most expensive habit to teach. So a disagreeing RPC
  // is not the answer, it is the question, and the tiebreaker is the .SRCINFO
  // in the package's own git repo, which is what `makepkg` actually builds.
  async 'AUR (zennotes-bin)'(target) {
    const j = await getJson(
      'https://aur.archlinux.org/rpc/v5/info?arg%5B%5D=zennotes-bin',
    )
    // AUR Version is "<pkgver>-<pkgrel>"; compare the pkgver part.
    const rpcVersion = j.results?.[0]?.Version?.split('-')[0] ?? null
    if (rpcVersion === target) return { found: rpcVersion }

    const srcinfo = await getText(
      'https://aur.archlinux.org/cgit/aur.git/plain/.SRCINFO?h=zennotes-bin',
    )
    const published = srcinfo.match(/^\s*pkgver\s*=\s*(\S+)/m)?.[1] ?? null
    if (published === target) {
      return { found: published, note: `RPC cache still says ${rpcVersion ?? 'nothing'}` }
    }
    // Both agree it is behind, so it is genuinely unpublished rather than cached.
    return { found: published ?? rpcVersion }
  },

  async Nix() {
    const data = JSON.parse(
      readFileSync(join(ROOT, 'packaging/nix/release-data.json'), 'utf8'),
    )
    return { found: data.version ?? null }
  },
}

// --- website redirect probes ---------------------------------------------
async function checkWebsite(target) {
  const rows = []
  for (const platform of SITE_PLATFORMS) {
    const url = `${SITE}/download/${platform}`
    try {
      const res = await fetch(url, { method: 'HEAD', redirect: 'manual' })
      const loc = res.headers.get('location') ?? ''
      const ok = loc.includes(`/v${target}/`) || loc.includes(`-${target}-`)
      rows.push({
        name: `website /download/${platform}`,
        found: loc ? loc.split('/').pop() : '(no redirect)',
        status: ok ? 'OK' : loc.includes('/releases/latest') ? 'NA' : 'STALE',
      })
    } catch (err) {
      rows.push({ name: `website /download/${platform}`, found: `error: ${err.message}`, status: 'ERROR' })
    }
  }
  return rows
}

// --- run ------------------------------------------------------------------
const target = await resolveTargetVersion()
console.log(`\nVerifying all public channels serve ZenNotes v${target}\n`)

const rows = []
for (const [name, probe] of Object.entries(CHANNELS)) {
  try {
    const { found, note } = await probe(target)
    if (found === null) rows.push({ name, found: '(not published yet)', status: 'NA' })
    else {
      const shown = note ? `${found}  (${note})` : found
      rows.push({ name, found: shown, status: found === target ? 'OK' : 'STALE' })
    }
  } catch (err) {
    rows.push({ name, found: `error: ${err.message}`, status: 'ERROR' })
  }
}
rows.push(...(await checkWebsite(target)))

const ICON = { OK: '✓ OK   ', STALE: '✗ STALE', NA: '- NA   ', ERROR: '! ERROR' }
const pad = Math.max(...rows.map((r) => r.name.length))
for (const r of rows) {
  console.log(`  ${ICON[r.status]}  ${r.name.padEnd(pad)}  ${r.found}`)
}

const bad = rows.filter((r) => r.status === 'STALE' || r.status === 'ERROR')
console.log('')
if (bad.length) {
  console.error(
    `${bad.length} channel(s) are not serving v${target}. ` +
      `Publish them (see packaging/PUBLISHING.md) and re-run.\n`,
  )
  process.exit(1)
}
console.log(`All applicable channels serve v${target}.\n`)
