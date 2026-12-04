import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rm,
  rename,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const exec = promisify(execFile)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const versionPattern = /^[a-zA-Z0-9][a-zA-Z0-9.+-]{0,99}$/
const supported = (platform, arch) =>
  ['darwin', 'linux', 'win32'].includes(platform) &&
  ['x64', 'arm64'].includes(arch)

// Windows (#1141): the release archive is a zip holding `zn.exe`, and Go
// names the platform `windows` where Node says `win32`. The manifest keys
// stay Node's names, so `win32-x64` and `win32-arm64`.
export const terminalBinaryName = (platform) =>
  platform === 'win32' ? 'zn.exe' : 'zn'
const goPlatform = (platform) => (platform === 'win32' ? 'windows' : platform)
const archiveExtension = (platform) =>
  platform === 'win32' ? 'zip' : 'tar.gz'

/**
 * The tar that can read a release archive. On a Windows host that is the
 * bsdtar Windows ships in System32, named in full so a GNU tar earlier on
 * PATH (Git's, which cannot read zip) is never picked. bsdtar on macOS reads
 * both formats; GNU tar on Linux reads only the tarballs, and a Windows
 * package is never built there.
 */
export function archiveTar(host = process.platform) {
  return host === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar'
}

export function inspectTerminalBinary(bytes, platform, arch) {
  if (!supported(platform, arch))
    throw new Error(
      `Unsupported terminal platform/architecture: ${platform}/${arch}`,
    )
  if (bytes.length < 32)
    throw new Error('Terminal artifact is not a native executable.')
  if (platform === 'darwin') {
    if (bytes.readUInt32LE(0) !== 0xfeedfacf)
      throw new Error('Terminal artifact is not a Mach-O executable.')
    if (bytes.readUInt32LE(4) !== (arch === 'arm64' ? 0x0100000c : 0x01000007))
      throw new Error('Terminal architecture mismatch.')
  } else if (platform === 'win32') {
    // A PE image: `MZ`, then at the offset stored at 0x3c the `PE\0\0`
    // signature followed by the machine type.
    const peOffset = bytes.readUInt32LE(0x3c)
    if (
      bytes.readUInt16LE(0) !== 0x5a4d ||
      peOffset + 6 > bytes.length ||
      bytes.readUInt32LE(peOffset) !== 0x00004550
    )
      throw new Error('Terminal artifact is not a Windows executable.')
    if (bytes.readUInt16LE(peOffset + 4) !== (arch === 'arm64' ? 0xaa64 : 0x8664))
      throw new Error('Terminal architecture mismatch.')
  } else {
    if (
      !bytes.subarray(0, 6).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]))
    )
      throw new Error('Terminal artifact is not an ELF64 executable.')
    if (bytes.readUInt16LE(18) !== (arch === 'arm64' ? 183 : 62))
      throw new Error('Terminal architecture mismatch.')
  }
}

export function validateTerminalRelease(manifest, platform, arch) {
  if (manifest?.schemaVersion !== 1)
    throw new Error('Unsupported terminal release manifest.')
  if (manifest.release === null) return null
  const pin = manifest.release
  if (
    pin?.repository !== 'ZenNotes/tui' ||
    pin.protocol !== 1 ||
    typeof pin.version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(pin.version) ||
    !/^[a-f0-9]{40}$/.test(pin.commit ?? '')
  )
    throw new Error(
      'Terminal release requires a version, source commit, and integration protocol.',
    )
  const artifact = pin.artifacts?.[`${platform}-${arch}`]
  // A pin from before zn shipped Windows entries (0.20.1 and older) has no
  // win32 key. A Windows package then ships without a bundled zn, the way
  // every Windows build did before 2.97.0, instead of failing; Settings, CLI
  // says the CLI is unavailable. Pinning a zn with Windows entries is the fix.
  if (!artifact && platform === 'win32') return null
  if (!artifact || !/^[a-f0-9]{64}$/.test(artifact.sha256 ?? ''))
    throw new Error(
      `Missing verified terminal artifact for ${platform}-${arch}.`,
    )
  const goArch = arch === 'x64' ? 'amd64' : arch
  const expected = `https://github.com/ZenNotes/tui/releases/download/v${pin.version}/zn_${pin.version}_${goPlatform(platform)}_${goArch}.${archiveExtension(platform)}`
  if (artifact.url !== expected)
    throw new Error(
      'Terminal artifact URL must name the pinned GitHub release archive.',
    )
  return { ...pin, artifact }
}

const transientRenameCodes = new Set(['EPERM', 'EBUSY', 'EACCES'])

/**
 * A rename that rides out Windows holding a file open for a moment. The
 * integration probe runs `zn.exe` from the stage folder just before the
 * folder is renamed into place, and Windows can keep the exe open briefly
 * after the process exits (and an antivirus scan of a freshly written exe
 * holds it too). Renaming the folder then fails with EPERM, EBUSY or
 * EACCES; a windows-11-arm packaging run failed that way (2.97.0, the first
 * release bundling the Windows zn). On Windows those codes are retried with
 * a growing pause, about 4.5 seconds in all; anything else, and every error
 * elsewhere, is thrown at once.
 */
export async function renameRetryingOnWindows(
  from,
  to,
  {
    platform = process.platform,
    attempts = 10,
    delayMs = 100,
    renameImpl = rename,
    wait = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = {},
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await renameImpl(from, to)
    } catch (error) {
      if (
        platform !== 'win32' ||
        !transientRenameCodes.has(error?.code) ||
        attempt >= attempts
      )
        throw error
      await wait(delayMs * attempt)
    }
  }
}

async function checkProbe(binary, manifest) {
  const { stdout } = await exec(binary, ['--desktop-integration'], {
    timeout: 10000,
    maxBuffer: 65536,
  })
  let result
  try {
    result = JSON.parse(stdout)
  } catch {
    throw new Error('Terminal integration probe returned invalid JSON.')
  }
  if (result.protocol !== 1 || result.version !== manifest.version)
    throw new Error('Terminal integration probe does not match the artifact.')
}

async function installStage(output, bytes, license, manifest, probe) {
  inspectTerminalBinary(bytes, manifest.platform, manifest.arch)
  if (
    manifest.schemaVersion !== 1 ||
    manifest.protocol !== 1 ||
    !versionPattern.test(manifest.version ?? '')
  )
    throw new Error('Invalid terminal integration manifest.')
  await mkdir(dirname(output), { recursive: true })
  const stage = await mkdtemp(`${output}.stage-`)
  const retired = `${output}.retired-${randomUUID()}`
  let replaced = false
  try {
    const binary = join(stage, terminalBinaryName(manifest.platform))
    await writeFile(binary, bytes)
    await writeFile(join(stage, 'LICENSE'), license)
    await writeFile(
      join(stage, 'manifest.json'),
      JSON.stringify({ ...manifest, binarySha256: hash(bytes) }, null, 2) +
        '\n',
    )
    // The stage directory becomes the packaged `resources/zn-cli`, and the
    // Linux packages (deb, rpm, pacman, and the tarball the AUR repackages
    // with `cp -a`) install it root-owned with the mode it has here. mkdtemp
    // creates it 0700, which left every user but root unable to read the
    // manifest, so the app stayed on the legacy CLI (#869). Set every mode
    // explicitly: chmod is not narrowed by the builder's umask.
    await chmod(stage, 0o755)
    await chmod(binary, 0o755)
    await chmod(join(stage, 'LICENSE'), 0o644)
    await chmod(join(stage, 'manifest.json'), 0o644)
    if (
      probe &&
      manifest.platform === process.platform &&
      manifest.arch === process.arch
    )
      await checkProbe(binary, manifest)
    try {
      await renameRetryingOnWindows(output, retired)
      replaced = true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    try {
      await renameRetryingOnWindows(stage, output)
    } catch (error) {
      if (replaced) await renameRetryingOnWindows(retired, output)
      throw error
    }
    if (replaced) await rm(retired, { recursive: true, force: true })
    return manifest
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

export async function stageTerminalArtifact({
  platform = process.platform,
  arch = process.arch,
  manifestPath = join(root, 'apps/desktop/terminal-release.json'),
  output,
  localDirectory,
  allowLocal = false,
  probe = true,
  fetchImpl = fetch,
} = {}) {
  if (!supported(platform, arch))
    throw new Error(
      `Unsupported terminal platform/architecture: ${platform}/${arch}`,
    )
  if (!output)
    throw new Error('A terminal artifact output directory is required.')
  if (localDirectory) {
    if (!allowLocal)
      throw new Error('Local terminal artifacts require explicit opt-in.')
    const source = join(localDirectory, `${platform}-${arch}`)
    const manifest = JSON.parse(
      await readFile(join(source, 'manifest.json'), 'utf8'),
    )
    if (
      !manifest.local ||
      manifest.platform !== platform ||
      manifest.arch !== arch
    )
      throw new Error(
        'Local terminal artifact platform or architecture mismatch.',
      )
    const bytes = await readFile(join(source, terminalBinaryName(platform)))
    if (hash(bytes) !== manifest.binarySha256)
      throw new Error('Local terminal artifact checksum mismatch.')
    return installStage(
      output,
      bytes,
      await readFile(join(source, 'LICENSE')),
      manifest,
      probe,
    )
  }
  const pin = validateTerminalRelease(
    JSON.parse(await readFile(manifestPath, 'utf8')),
    platform,
    arch,
  )
  if (!pin) {
    // A reused packaging directory must not retain a development candidate.
    await rm(output, { recursive: true, force: true })
    return null
  }
  const response = await fetchImpl(pin.artifact.url, {
    signal: AbortSignal.timeout(120000),
  })
  if (!response.ok)
    throw new Error(
      `Terminal artifact download failed: HTTP ${response.status}.`,
    )
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 96 * 1024 * 1024)
      throw new Error('Terminal artifact exceeds the download limit.')
    chunks.push(chunk)
  }
  const archive = Buffer.concat(chunks)
  if (hash(archive) !== pin.artifact.sha256)
    throw new Error('Terminal release checksum mismatch.')
  const scratch = await mkdtemp(join(tmpdir(), 'zn-terminal-artifact-'))
  try {
    const archivePath = join(scratch, `release.${archiveExtension(platform)}`)
    await writeFile(archivePath, archive)
    // Read only the named files to stdout. Archive paths are never extracted
    // onto the build filesystem, including links or traversal entries.
    const unpack = async (name) =>
      (
        await exec(
          archiveTar(),
          [platform === 'win32' ? '-xOf' : '-xOzf', archivePath, name],
          {
            encoding: 'buffer',
            maxBuffer: 128 * 1024 * 1024,
          },
        )
      ).stdout
    const bytes = await unpack(terminalBinaryName(platform)),
      license = await unpack('LICENSE')
    return installStage(
      output,
      bytes,
      license,
      {
        schemaVersion: 1,
        protocol: pin.protocol,
        version: pin.version,
        platform,
        arch,
        source: { repository: pin.repository, commit: pin.commit },
        archiveSha256: pin.artifact.sha256,
        local: false,
      },
      probe,
    )
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

async function main() {
  const args = process.argv.slice(2)
  const option = (name) => {
    const i = args.indexOf(name)
    return i < 0 ? undefined : args[i + 1]
  }
  const platform = option('--platform') ?? process.platform,
    arch = option('--arch') ?? process.arch
  const output = resolve(
    option('--output') ??
      join(root, 'apps/desktop/build/terminal', `${platform}-${arch}`),
  )
  const binary = option('--local-binary')
  if (binary) {
    const license = option('--license')
    if (!license)
      throw new Error(
        'A local candidate requires --license from the TUI repository.',
      )
    if (platform !== process.platform || arch !== process.arch)
      throw new Error(
        'Local candidates must be staged on their native host for the integration probe.',
      )
    const bytes = await readFile(binary)
    inspectTerminalBinary(bytes, platform, arch)
    const { stdout } = await exec(binary, ['--desktop-integration'], {
      timeout: 10000,
    })
    const integration = JSON.parse(stdout)
    await installStage(
      output,
      bytes,
      await readFile(license),
      {
        schemaVersion: 1,
        protocol: integration.protocol,
        version: integration.version,
        platform,
        arch,
        local: true,
      },
      true,
    )
  } else {
    await stageTerminalArtifact({ platform, arch, output })
  }
  console.log(output)
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
