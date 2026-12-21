// Feed electron-builder a private runtime with update information already in
// place. Patching the finished AppImage would invalidate its embedded block
// map and the SHA-512 in latest-linux*.yml used by the built-in updater.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Arch, Platform, build } = require('electron-builder')
const { getAppImageTools } = require('app-builder-lib/out/toolsets/linux')
const pkg = require('../package.json')

function appImageMetadata(arch, version = pkg.version) {
  const names = { x64: ['x86_64', 'x86_64'], arm64: ['arm64', 'aarch64'] }
  if (!Object.hasOwn(names, arch)) throw new Error('Unsupported Linux architecture: ' + arch)
  const [suffix, machine] = names[arch]
  const { owner, repo } = pkg.build.publish.find((provider) => provider.provider === 'github')
  const home = 'https://github.com/' + owner + '/' + repo
  const pattern = pkg.productName + '-*-linux-' + suffix + '.AppImage'
  return {
    entry: {
      'X-AppImage-Homepage': home,
      'X-AppImage-Name': pkg.productName,
      'X-AppImage-Version': version,
      'X-AppImage-Arch': machine,
      'X-AppImage-UpdateURL': home
    },
    update: ['gh-releases-zsync', owner, repo, 'latest', pattern + '.zsync'].join('|'),
    filename: pattern.replace('*', version)
  }
}

async function prepareTools(dir, arch, update) {
  // The same verified toolset electron-builder is configured to pack with.
  const tools = await getAppImageTools(pkg.build.toolsets.appimage, Arch[arch])
  const runtime = await fs.readFile(tools.runtime)
  const sections = execFileSync('readelf', ['-SW', tools.runtime], { encoding: 'utf8' })
  const match = sections.match(/\]\s+\.upd_info\s+PROGBITS\s+\S+\s+([0-9a-f]+)\s+([0-9a-f]+)\s/i)
  if (!match) throw new Error('Missing AppImage .upd_info section')
  const offset = parseInt(match[1], 16)
  const size = parseInt(match[2], 16)
  if (offset + size > runtime.length || Buffer.byteLength(update) >= size) {
    throw new Error('Invalid AppImage .upd_info size')
  }
  runtime.fill(0, offset, offset + size)
  runtime.write(update, offset)
  const runtimes = path.dirname(tools.runtime)
  const root = path.dirname(runtimes)
  await fs.mkdir(path.join(dir, path.basename(runtimes)))
  await fs.writeFile(path.join(dir, path.relative(root, tools.runtime)), runtime)
  // The rest is read-only input to the builder. mksquashfs is a wrapper that
  // finds its binary and libraries beside itself, so everything comes along.
  for (const name of await fs.readdir(root)) {
    if (name !== path.basename(runtimes)) await fs.symlink(path.join(root, name), path.join(dir, name))
  }
}

async function buildLinux(arch = process.arch, targets) {
  const { entry, update, filename } = appImageMetadata(arch)
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zennotes-appimage-'))
  const original = process.env.APPIMAGE_TOOLS_PATH
  try {
    await prepareTools(dir, arch, update)
    process.env.APPIMAGE_TOOLS_PATH = dir
    const artifacts = await build({
      targets: Platform.LINUX.createTarget(targets, Arch[arch]),
      publish: 'never',
      config: { appImage: { desktop: { entry } } }
    })
    const image = artifacts.find((file) => path.basename(file) === filename)
    if (!image) throw new Error('Expected AppImage release asset ' + filename)
    // A relative URL resolves alongside the control file on the same release.
    execFileSync('zsyncmake', ['-u', filename, '-o', filename + '.zsync', filename], {
      cwd: path.dirname(image), stdio: 'inherit'
    })
  } finally {
    if (original === undefined) delete process.env.APPIMAGE_TOOLS_PATH
    else process.env.APPIMAGE_TOOLS_PATH = original
    await fs.rm(dir, { recursive: true, force: true })
  }
}

module.exports = { appImageMetadata, buildLinux }
if (require.main === module) {
  buildLinux().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
