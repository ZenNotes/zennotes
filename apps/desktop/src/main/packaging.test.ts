import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseUpdateInfo } from 'electron-updater/out/providers/Provider'
import { PACKAGED_CLI_RUNTIME_PACKAGES } from '../../electron.vite.config'
import desktopPackage from '../../package.json'

const require = createRequire(import.meta.url)
const { stampFeed } = require('../../scripts/stamp-mac-feed.cjs') as {
  stampFeed: (feed: string) => string
}

interface ExtraResource {
  from: string
  to: string
  filter?: string[]
}

describe('desktop packaging', () => {
  it('uses Electron and electron-builder releases with the current security fixes', () => {
    expect(desktopPackage.devDependencies.electron).toBe('44.13.3')
    expect(desktopPackage.build.electronVersion).toBe('44.13.3')
    expect(desktopPackage.devDependencies['electron-builder']).toBe('26.18.0')
  })

  it('packs with an electron-builder whose dependency collection guards against cycles', () => {
    // Through 26.15.7 the module collector recursed until OOM on a cyclic
    // package graph, and ours has cycles, so the repo carried the guard as a
    // patch. Upstream ships it since 26.16.1 (electron-builder#10070) and the
    // patch is gone; this keeps a downgrade from bringing the crash back.
    const collector = readFileSync(
      require.resolve('app-builder-lib/out/node-module-collector/nodeModulesCollector.js'),
      'utf8'
    )
    expect(collector).toContain('if (child !== node)')
    expect(collector).toContain('if (ancestors.has(d))')
  })

  it('keeps Macs on macOS 12 from updating into an app that cannot open', () => {
    // Electron 44 needs macOS 13, which is Darwin 22. This reads the feed the
    // way the installed app's updater does.
    const feed = stampFeed('version: 9.9.9\nfiles: []\nreleaseDate: 2026-12-29T00:00:00.000Z\n')
    const info = parseUpdateInfo(feed, 'latest-mac.yml', new URL('https://example.com/latest-mac.yml'))
    expect(info).toMatchObject({ version: '9.9.9', minimumSystemVersion: '22.0.0' })
    expect(stampFeed(feed)).toBe(feed)
    expect(desktopPackage.scripts['dist:mac']).toMatch(/electron-builder .* && node scripts\/stamp-mac-feed\.cjs$/)
  })

  it('starts the AppImage without FUSE 2', () => {
    // #1179: electron-builder 26 still defaults to the legacy AppImage runtime,
    // which loads libfuse.so.2 at every launch. Its static runtime needs only a
    // fusermount binary.
    expect(desktopPackage.build.toolsets.appimage).toBe('1.0.3')
    // The static toolset also drops --no-sandbox from the desktop entry. An
    // integrated AppImage keeps the launch line it always had: where user
    // namespaces are restricted, Electron exits without it.
    expect(desktopPackage.build.appImage.executableArgs).toEqual(['--no-sandbox'])
  })

  it('finishes a Windows update whose old uninstaller was stopped halfway', () => {
    // The hooks are plain macro names: electron-builder ignores the ones it no
    // longer calls, so a renamed hook would bring the half-removed app back
    // without failing the build.
    const nsis = (file: string): string =>
      readFileSync(join(dirname(require.resolve('app-builder-lib')), '../templates/nsis', file), 'utf8')
    const hooks = readFileSync(new URL('../../build/installer.nsh', import.meta.url), 'utf8')

    expect(hooks).toContain('!macro customInit')
    // customInit counts the files in the folder that initMultiUser looks up.
    expect(nsis('installer.nsi')).toMatch(/!insertmacro initMultiUser\s[\s\S]*!insertmacro customInit\s/)
    expect(hooks).toContain('!macro customUnInstallCheck')
    expect(nsis('include/installUtil.nsh')).toMatch(/!insertmacro customUnInstallCheck\n/)
    expect(desktopPackage.build.directories.buildResources).toBe('build')
    // The hooks only know the per-user folder of the default installer.
    expect(desktopPackage.build).not.toHaveProperty('nsis')
  })

  it('ships the CLI chunks beside the unpacked CLI launcher', () => {
    const resources = desktopPackage.build.extraResources as ExtraResource[]

    expect(resources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: 'out/main/cli.js', to: 'cli.js' }),
        expect.objectContaining({ from: 'out/main/chunks', to: 'chunks' })
      ])
    )
  })

  it('bundles CLI-only package dependencies instead of resolving them from Resources', () => {
    expect(PACKAGED_CLI_RUNTIME_PACKAGES).toContain('@modelcontextprotocol/sdk')
  })

  // #524: shipped as an external in 2.20.2, so `zn` died on its first line with
  // `Cannot find module 'smol-toml'` for everyone. Resources/ has no
  // node_modules, so this list is the only thing keeping the CLI runnable. The
  // check that it is COMPLETE cannot live here, it needs the build output:
  // tooling/scripts/verify-packaged-cli.mjs runs the built CLI with nothing to
  // resolve from, and the desktop build gates on it.
  it('bundles the TOML parser the CLI reads config.toml with', () => {
    expect(PACKAGED_CLI_RUNTIME_PACKAGES).toContain('smol-toml')
  })

  it('ships the Raycast extension source without vendored dependencies', () => {
    const resources = desktopPackage.build.extraResources as ExtraResource[]
    const raycastResource = resources.find((resource) => resource.to === 'raycast/zennotes')

    expect(raycastResource).toMatchObject({
      from: '../../integrations/raycast',
      to: 'raycast/zennotes'
    })
    expect(raycastResource?.filter).toEqual(
      expect.arrayContaining(['package.json', 'package-lock.json', 'src/**', '!node_modules/**'])
    )
  })

  // electron-builder copies each workspace package whole, and turbo writes its
  // logs inside them. A log that grew while the app was being packed shifted
  // every file after it in the archive, and that app exited without a word.
  it('keeps build logs out of the archive', () => {
    expect(desktopPackage.build.files).toContain('!**/.turbo{,/**}')
  })
})
